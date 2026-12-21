#!/usr/bin/env node
/**
 * Transparent CLI output filter runner for agy-dart PreToolUse.overwrite.
 * Runs the decoded command, preserves exact exit code, compacts noisy output
 * to <= 8.8 KB total inline budget, and indexes raw output into SQLite FTS5.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { enableVersionedCompileCache, isSameFilePath } from "./compile-cache.mjs";

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024; // 2 MB cap per stream to prevent OOM
const MAX_OVERFLOW_TAIL_BYTES = 64 * 1024; // 64 KiB bounded tail ring buffer for >2 MiB streams
const WINDOWS_STDIO_DRAIN_MS = 500;

function decodePayload(encoded) {
  if (!encoded) return "";
  if (encoded.startsWith("b:")) {
    return Buffer.from(encoded.slice(2), "base64url").toString("utf8");
  }
  return Buffer.from(encoded, "base64").toString("utf8");
}

function parseCliArgs(argv) {
  let ruleId = "";
  let cmdB64 = "";
  let origB64 = "";
  let sessionId = process.env.ANTIGRAVITY_CONVERSATION_ID || "default";
  let noteB64 = "";

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--rule" && i + 1 < argv.length) {
      ruleId = argv[++i];
    } else if (a === "--b64" && i + 1 < argv.length) {
      cmdB64 = argv[++i];
    } else if (a === "--orig-b64" && i + 1 < argv.length) {
      origB64 = argv[++i];
    } else if (a === "--session" && i + 1 < argv.length) {
      sessionId = decodePayload(argv[++i]) || sessionId;
    } else if (a === "--note" && i + 1 < argv.length) {
      noteB64 = argv[++i];
    }
  }

  const command = decodePayload(cmdB64);
  const originalCommand = origB64 ? decodePayload(origB64) : command;
  const note = decodePayload(noteB64);
  return { ruleId, command, originalCommand, sessionId, note };
}

function expandHomePrefix(dirPath) {
  if (dirPath === "~") return os.homedir();
  if (dirPath.startsWith("~/") || dirPath.startsWith("~\\")) {
    return path.join(os.homedir(), dirPath.slice(2));
  }
  return dirPath;
}

function decodeUtf8TrimIncomplete(chunks, trimTrailingIncomplete = false) {
  let buf = Buffer.concat(chunks);
  if (trimTrailingIncomplete && buf.length > 0) {
    let start = buf.length - 1;
    while (start > 0 && (buf[start] & 0xc0) === 0x80) {
      start -= 1;
    }
    const lead = buf[start];
    let expectedLen = 1;
    if ((lead & 0xe0) === 0xc0) expectedLen = 2;
    else if ((lead & 0xf0) === 0xe0) expectedLen = 3;
    else if ((lead & 0xf8) === 0xf0) expectedLen = 4;
    if (buf.length - start < expectedLen) {
      buf = buf.subarray(0, start);
    }
  }
  return buf.toString("utf8");
}

function createBoundedTailBuffer(maxBytes = MAX_OVERFLOW_TAIL_BYTES) {
  const chunks = [];
  let totalBytes = 0;
  let droppedLeadingBytes = false;
  let lastDroppedByte = -1;
  return {
    push(chunk) {
      if (!chunk || chunk.length === 0 || maxBytes <= 0) return;
      if (chunk.length >= maxBytes) {
        if (chunk.length > maxBytes) {
          droppedLeadingBytes = true;
          lastDroppedByte = chunk[chunk.length - maxBytes - 1];
        } else if (totalBytes > 0) {
          droppedLeadingBytes = true;
          const prevLastChunk = chunks[chunks.length - 1];
          lastDroppedByte = prevLastChunk[prevLastChunk.length - 1];
        }
        chunks.length = 0;
        chunks.push(Buffer.from(chunk.subarray(chunk.length - maxBytes)));
        totalBytes = maxBytes;
        return;
      }
      chunks.push(Buffer.from(chunk));
      totalBytes += chunk.length;
      while (totalBytes > maxBytes && chunks.length > 0) {
        droppedLeadingBytes = true;
        const overflow = totalBytes - maxBytes;
        if (chunks[0].length <= overflow) {
          lastDroppedByte = chunks[0][chunks[0].length - 1];
          totalBytes -= chunks[0].length;
          chunks.shift();
        } else {
          lastDroppedByte = chunks[0][overflow - 1];
          chunks[0] = chunks[0].subarray(overflow);
          totalBytes -= overflow;
        }
      }
    },
    hasData() {
      return totalBytes > 0;
    },
    lastBytes(count) {
      return Buffer.concat(chunks, totalBytes).subarray(totalBytes - count);
    },
    markDroppedLeading(prevByte = -1) {
      droppedLeadingBytes = true;
      lastDroppedByte = Number.isInteger(prevByte) && prevByte >= 0 && prevByte <= 0xff ? prevByte : -1;
    },
    decodeUtf8(cut) {
      if (totalBytes === 0) return "";
      let buf = Buffer.concat(chunks, totalBytes);
      if (droppedLeadingBytes && lastDroppedByte !== 0x0a) {
        const firstNl = buf.indexOf(0x0a);
        if (firstNl < 0 || firstNl + 1 >= buf.length) {
          return "";
        }
        buf = buf.subarray(firstNl + 1);
      }
      let start = 0;
      while (start < buf.length && (buf[start] & 0xc0) === 0x80) {
        start += 1;
      }
      if (start > 0) {
        buf = buf.subarray(start);
      }
      return cut ? decodeUtf8TrimIncomplete([buf], true) : buf.toString("utf8");
    }
  };
}

function createStreamCapture() {
  const head = [];
  const tail = createBoundedTailBuffer();
  let total = 0;
  let lastByte = -1;
  return {
    append(chunk) {
      if (!chunk.length) return;
      const remaining = MAX_CAPTURE_BYTES - total;
      if (remaining > 0) head.push(chunk.length <= remaining ? chunk : chunk.subarray(0, remaining));
      if (chunk.length > remaining - MAX_OVERFLOW_TAIL_BYTES) {
        if (total && !tail.hasData()) tail.markDroppedLeading(lastByte);
        tail.push(chunk);
      }
      total += chunk.length;
      lastByte = chunk[chunk.length - 1];
    },
    finish(cut) {
      // Join overlapping windows as raw bytes before decoding or redaction.
      const overflow = total - MAX_CAPTURE_BYTES;
      const gap = overflow > MAX_OVERFLOW_TAIL_BYTES;
      const chunks = overflow > 0 && !gap ? [...head, tail.lastBytes(overflow)] : head;
      return { text: decodeUtf8TrimIncomplete(chunks, cut || gap), tail: gap ? tail.decodeUtf8(cut) : "", gap, total };
    }
  };
}

export function normalizePowerShellExecCommand(execCmd) {
  const trimmed = String(execCmd || "").trim();
  if (!trimmed) return trimmed;
  // In PowerShell, a command starting with a quoted executable path (`"./scripts/build.cmd"` or
  // `'./scripts/build.cmd' arg`) evaluates as a string literal (printing the path and exiting 0)
  // or fails to parse arguments unless invoked with the call operator `& `.
  if (/^(?:"[^"\r\n]+"|'[^'\r\n]+')(?:\s|$)/.test(trimmed)) {
    return `& ${trimmed}`;
  }
  return trimmed;
}

function runCommandCaptured(command, unwrapFn = null, helpers = {}) {
  const resolveWinExe = helpers.resolveWindowsExeOnPath;
  const resolveWinSysExe = helpers.resolveWindowsSystemExecutable;
  const parseSimple = helpers.tryParseSimpleCommand;
  return new Promise((resolve) => {
    const parts = typeof unwrapFn === "function" ? unwrapFn(command) : null;
    let execCwd = process.cwd();
    let execCmd = command;
    let mergeStderrToStdout = false;

    if (parts) {
      execCmd = parts.innerCommand;
      mergeStderrToStdout = Boolean(parts.hasStderrRedirect);
      if (parts.cdPath) {
        execCwd = path.resolve(process.cwd(), expandHomePrefix(parts.cdPath));
        try {
          if (!fs.statSync(execCwd).isDirectory()) {
            resolve({
              stdout: "",
              stderr: `cd: not a directory: ${parts.cdPath}\n`,
              exitCode: 1,
              outTruncated: false,
              errTruncated: false,
              truncatedCapture: false,
              execCwd: process.cwd(),
              innerCommand: execCmd
            });
            return;
          }
        } catch {
          resolve({
            stdout: "",
            stderr: `cd: no such file or directory: ${parts.cdPath}\n`,
            exitCode: 1,
            outTruncated: false,
            errTruncated: false,
            truncatedCapture: false,
            execCwd: process.cwd(),
            innerCommand: execCmd
          });
          return;
        }
      }
    }

    // On Windows, ALWAYS attempt direct `shell: false` spawn via pure %PATH% `.exe` resolution first
    // (eliminating both cmd.exe CWD binary/script hijacking and shell startup overhead). For `.cmd`/`.bat`/`.ps1`
    // shims (`npm`/`npx`/`vitest`) or commands not resolved to a native `.exe`, invoke absolute `%SystemRoot%`
    // `powershell.exe` (`shell: false`) instead of `cmd.exe` (`shell: true`) so PowerShell refuses bare CWD
    // binary planting and matches Antigravity's native Windows PowerShell 5.1 semantics with UTF-8 fidelity.
    let directWinExe = null;
    let directWinArgs = null;
    if (process.platform === "win32" && typeof parseSimple === "function" && typeof resolveWinExe === "function") {
      const parsedSimple = parseSimple(execCmd);
      if (parsedSimple) {
        const exePath = resolveWinExe(parsedSimple.bin, execCwd, process.env);
        if (exePath) {
          directWinExe = exePath;
          directWinArgs = parsedSimple.args;
        }
      }
    }

    const usePowerShell = process.platform === "win32" && !directWinExe;
    const winPowerShellExe =
      usePowerShell && typeof resolveWinSysExe === "function"
        ? resolveWinSysExe("System32\\WindowsPowerShell\\v1.0\\powershell.exe", "powershell.exe", {
            env: process.env,
            existsSync: fs.existsSync
          })
        : "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const psExecCmd = normalizePowerShellExecCommand(execCmd);
    const psCommand = usePowerShell
      ? `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::InputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8\n${psExecCmd}\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }\nif (-not $?) { exit 1 }\nexit 0`
      : null;

    const child = directWinExe
      ? spawn(directWinExe, directWinArgs, {
          shell: false,
          cwd: execCwd,
          env: process.env,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"]
        })
      : usePowerShell
        ? spawn(
            winPowerShellExe,
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psCommand],
            {
              shell: false,
              cwd: execCwd,
              env: process.env,
              windowsHide: true,
              stdio: ["ignore", "pipe", "pipe"]
            }
          )
        : spawn(execCmd, {
            shell: true,
            detached: process.platform !== "win32",
            cwd: execCwd,
            env: process.env,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"]
          });

    const out = createStreamCapture();
    const err = createStreamCapture();
    // Keep 2>&1 in event order for display. Verification after a timeout needs
    // the original streams: a newline on one pipe cannot finish the other.
    const separateOut = mergeStderrToStdout && process.platform === "win32" ? createStreamCapture() : null;
    child.stdout.on("data", (chunk) => {
      out.append(chunk);
      separateOut?.append(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (mergeStderrToStdout) out.append(chunk);
      err.append(chunk);
    });

    let childClosed = false;
    let terminatingSignal = null;
    let stdoutCut = false;
    let stderrCut = false;
    if (process.platform === "win32") {
      // A daemon may keep either write handle open after the command exits.
      // Bound only that drain, leaving 'close' as the single completion point.
      child.once("exit", () => {
        const timer = setTimeout(() => {
          if (childClosed || terminatingSignal) return;
          stdoutCut = child.stdout.readable;
          stderrCut = child.stderr.readable;
          if (stdoutCut) child.stdout.destroy();
          if (stderrCut) child.stderr.destroy();
        }, WINDOWS_STDIO_DRAIN_MS);
        timer.unref();
        child.once("close", () => clearTimeout(timer));
      });
    }
    const killChildProcessTree = (sig) => {
      const pid = child.pid;
      const fallback = () => {
        try {
          child.kill(sig);
        } catch {}
      };
      if (!pid) {
        fallback();
        return;
      }
      if (process.platform === "win32") {
        try {
          const sysRoot = process.env.SystemRoot || process.env.WINDIR;
          const taskkillBin = sysRoot ? path.join(sysRoot, "System32", "taskkill.exe") : "taskkill";
          const killer = spawn(taskkillBin, ["/F", "/T", "/PID", String(pid)], {
            stdio: "ignore",
            windowsHide: true
          });
          killer.on("error", fallback);
          killer.on("close", (kCode) => {
            if (kCode !== 0 && !childClosed) fallback();
          });
          killer.unref();
        } catch {
          fallback();
        }
      } else {
        try {
          process.kill(-pid, sig);
        } catch {
          fallback();
        }
      }
    };
    const onSignal = (sig) => {
      if (terminatingSignal) return;
      terminatingSignal = sig;
      const sigExitCode = sig === "SIGINT" ? 130 : sig === "SIGTERM" ? 143 : 1;
      if (process.platform !== "win32" || (child.exitCode === null && child.signalCode === null)) {
        killChildProcessTree(sig);
      }
      const forceExitTimer = setTimeout(() => {
        if (process.platform !== "win32" && child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
        }
        try {
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {}
        process.exit(sigExitCode);
      }, 400);
      forceExitTimer.unref?.();
      child.once("close", () => {
        clearTimeout(forceExitTimer);
        process.exit(sigExitCode);
      });
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    child.on("error", (err) => {
      childClosed = true;
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolve({
        stdout: "",
        stderr: `Failed to execute command: ${err.message}`,
        exitCode: 1,
        outTruncated: false,
        errTruncated: false,
        truncatedCapture: false,
        execCwd,
        innerCommand: execCmd
      });
    });

    child.on("close", (code, signal) => {
      if (childClosed) return;
      childClosed = true;
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      const stdout = out.finish(stdoutCut || (mergeStderrToStdout && stderrCut));
      const stderr = err.finish(stderrCut);
      resolve({
        stdout: stdout.text,
        stderr: mergeStderrToStdout ? "" : stderr.text,
        capturedStderr: mergeStderrToStdout ? stderr.text : "",
        mergedStderr: mergeStderrToStdout,
        stdoutCut,
        stderrCut,
        separateOut: separateOut && (stdoutCut || stderrCut) ? separateOut.finish(stdoutCut) : null,
        stdoutOverflowTail: stdout.tail,
        stderrOverflowTail: stderr.tail,
        outTruncated: stdout.gap,
        errTruncated: stderr.gap,
        outTotalBytes: stdout.total,
        errTotalBytes: stderr.total,
        exitCode: code !== null && code !== undefined ? code : signal ? 1 : 0,
        truncatedCapture: stdout.gap || (!mergeStderrToStdout && stderr.gap),
        execCwd,
        innerCommand: execCmd
      });
    });
  });
}

function assembleStreamWithOverflowTail(headText, tailText, wasTruncated, totalBytes = 0) {
  if (!wasTruncated) return headText || "";
  if (!tailText) return (headText || "") + "\n[... capture incomplete; trailing window contained no complete line ...]\n";
  const completeHead = stripTrailingTruncatedLine(headText || "", true);
  const headBytes = Buffer.byteLength(completeHead, "utf8");
  const tailBytes = Buffer.byteLength(tailText, "utf8");
  const effectiveTotal = Math.max(totalBytes || 0, headBytes + tailBytes);
  const omittedBytes = Math.max(0, effectiveTotal - headBytes - tailBytes);
  const sep = completeHead && !completeHead.endsWith("\n") ? "\n" : "";
  const marker =
    omittedBytes > 0
      ? `${sep}[... agy-dart omitted ~${omittedBytes} bytes between captured 2 MiB head and trailing ${tailBytes} B tail (total stream ${effectiveTotal} B) ...]\n`
      : `${sep}[... agy-dart 2 MiB capture boundary (trailing ${tailBytes} B preserved below) ...]\n`;
  return `${completeHead}${marker}${tailText}`;
}

function stripTrailingTruncatedLine(text, wasTruncated) {
  if (!text || !wasTruncated) return text || "";
  if (text.endsWith("\n")) return text;
  const lastNl = text.lastIndexOf("\n");
  return lastNl >= 0 ? text.slice(0, lastNl + 1) : "";
}

function normalizeWindowForAnchorMatch(text, stripAnsiFn) {
  if (!text) return "";
  const stripped = typeof stripAnsiFn === "function" ? stripAnsiFn(text) : text;
  return stripped
    .split("\n")
    .map((line) => line.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, " ").replace(/\t+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function selectStreamFailureExcerpt(prefixText, wasTruncated, tailText, extractFn, stripAnsiFn = null) {
  const completePrefix = stripTrailingTruncatedLine(prefixText, wasTruncated);
  const prefixEx = completePrefix ? extractFn(completePrefix) : "";
  const tailEx = tailText ? extractFn(tailText) : "";
  if (!prefixEx) {
    return tailEx || "";
  }
  if (wasTruncated && tailEx) {
    const prefixLines = prefixEx.split("\n");
    const tailLines = tailEx.split("\n");
    const rawTailWindow = completePrefix.length > 8192 ? completePrefix.slice(-8192) : completePrefix;
    const normalizedTailWindow = normalizeWindowForAnchorMatch(rawTailWindow, stripAnsiFn);
    const sharedAnchorLine = prefixLines.find(
      (pl) => pl && tailLines.some((tl) => tl === pl || tl.startsWith(pl))
    );
    const anchorMatchBody = sharedAnchorLine
      ? sharedAnchorLine.replace(/^(?:error|message)\s*:\s*/i, "")
      : "";
    const nearBoundary = Boolean(
      sharedAnchorLine &&
        (normalizedTailWindow.includes(sharedAnchorLine) ||
          (anchorMatchBody && normalizedTailWindow.includes(anchorMatchBody)))
    );
    if (nearBoundary) {
      const prefixAnchorIdx = prefixLines.indexOf(sharedAnchorLine);
      const tailAnchorIdx = tailLines.findIndex(
        (tl) => tl === sharedAnchorLine || tl.startsWith(sharedAnchorLine)
      );
      const prefixAfterAnchor = prefixLines.slice(prefixAnchorIdx);
      const tailAfterAnchor = tailLines.slice(tailAnchorIdx);
      const prefixAfterBytes = Buffer.byteLength(prefixAfterAnchor.join("\n"), "utf8");
      const tailAfterBytes = Buffer.byteLength(tailAfterAnchor.join("\n"), "utf8");
      if (tailAfterAnchor.length > prefixAfterAnchor.length || tailAfterBytes > prefixAfterBytes) {
        return tailEx;
      }
    }
  }
  return prefixEx;
}

function extractCompactVerdict(
  filteredText,
  exitCode,
  { stripAnsiFn = null, stripTapDirectivesFn = null, isFailureAnchorFn = null, isPassingNoiseFn = null, requireFailureAnchor = false } = {}
) {
  let cleanedText = typeof stripAnsiFn === "function" ? stripAnsiFn(String(filteredText || "")) : String(filteredText || "");
  if (exitCode !== 0 && typeof stripTapDirectivesFn === "function") {
    cleanedText = stripTapDirectivesFn(cleanedText);
  }
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("[agy-dart cli-filter:"));
  if (lines.length === 0) return exitCode === 0 ? "passed (exit 0)" : `failed (exit ${exitCode})`;
  if (exitCode !== 0) {
    const fallbackPriorityRe = /(?:FAIL|ERROR|ERR!|AssertionError|✖|not ok|\b[1-9]\d*\s+failed\b|exit\s+[1-9])/i;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (typeof isPassingNoiseFn === "function" && isPassingNoiseFn(line)) continue;
      const isAnchor =
        typeof isFailureAnchorFn === "function"
          ? isFailureAnchorFn(line, { includeTimeout: true }) || /\bexit\s+[1-9]\d*\b/i.test(line)
          : fallbackPriorityRe.test(line);
      if (isAnchor) return line.slice(0, 200);
    }
    if (requireFailureAnchor) {
      return `failed (exit ${exitCode})`;
    }
    return lines[lines.length - 1].slice(0, 200);
  }
  const passPriorityRe = /(?:pass|passed|tests\s+\d+|ok\b|built|compiled|0\s+errors|succeeded|build\s+successful|actionable\s+tasks|done)/i;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (passPriorityRe.test(lines[i])) return lines[i].slice(0, 200);
  }
  return lines[lines.length - 1].slice(0, 200);
}

async function main() {
  enableVersionedCompileCache();

  const { ruleId, command, originalCommand, sessionId, note } = parseCliArgs(process.argv);
  if (!command) {
    process.stderr.write("agy-dart cli-filter: missing --b64 command\n");
    process.exit(2);
  }

  const {
    applyFilterRule,
    extractFailureExcerpt,
    isFailureAnchorLine,
    isPassingNoiseLine,
    stripAnsiAndProgress,
    stripTapDirectiveBlocks,
    MAX_FILTERED_OUTPUT_BYTES,
    unwrapSafeCompoundCommand,
    resolveWindowsExeOnPath,
    resolveWindowsSystemExecutable,
    tryParseSimpleCommand
  } = await import("./filter-rules.mjs");
  const [res, { ContextModeStore }, { redactSecrets }] = await Promise.all([
    runCommandCaptured(command, unwrapSafeCompoundCommand, {
      resolveWindowsExeOnPath,
      resolveWindowsSystemExecutable,
      tryParseSimpleCommand
    }),
    import("../context/lib/store.js"),
    import("../context/lib/security.js")
  ]);

  const redOut = redactSecrets(res.stdout || "");
  const redErr = redactSecrets(res.stderr || "");
  const safeOriginalCommand = redactSecrets(originalCommand || "").text;
  const safeStderr = redErr.text;
  const safeCapturedStderr = res.capturedStderr ? redactSecrets(res.capturedStderr).text : "";
  const redOutTail = res.stdoutOverflowTail ? redactSecrets(res.stdoutOverflowTail) : { text: "", redactedCount: 0 };
  const redErrTail = res.stderrOverflowTail ? redactSecrets(res.stderrOverflowTail) : { text: "", redactedCount: 0 };
  const effectiveStdout = assembleStreamWithOverflowTail(
    redOut.text,
    redOutTail.text,
    Boolean(res.outTruncated),
    res.outTotalBytes
  );
  const effectiveStderr = res.mergedStderr ? "" : assembleStreamWithOverflowTail(
    safeStderr,
    redErrTail.text,
    Boolean(res.errTruncated),
    res.errTotalBytes
  );
  const effectiveCapturedStderr = safeCapturedStderr
    ? assembleStreamWithOverflowTail(safeCapturedStderr, redErrTail.text, Boolean(res.errTruncated), res.errTotalBytes)
    : "";

  const rawCombined =
    effectiveStdout +
    (effectiveStderr ? (effectiveStdout && !effectiveStdout.endsWith("\n") ? "\n" : "") + effectiveStderr : "");
  const rawBytes = Buffer.byteLength(rawCombined, "utf8");
  const drainWarning = res.stdoutCut || res.stderrCut ? "later output may be missing" : "";
  const drainNote = drainWarning ? `output pipe still open after command exit, ${drainWarning}` : "";
  // Handoff summaries are byte-limited. Keep the warning next to the start of the verdict.
  const capturePrefix = drainWarning ? `[${drainWarning}] ` : "";

  let sourceId = null;
  let store = null;
  let effectiveSessionId = sessionId;
  const effectiveCwd = res.execCwd || process.cwd();

  // Index redacted output (head + omitted-middle marker + trailing 64 KiB tail when >2 MiB) into SQLite FTS5
  if (rawBytes >= 2048 || (res.exitCode !== 0 && rawBytes >= 1024)) {
    try {
      store = new ContextModeStore({ hookMode: true });
      if (typeof store.resolveRootSessionId === "function") {
        effectiveSessionId = store.resolveRootSessionId(sessionId);
      }
      const indexed = store.indexContent({
        sessionId: effectiveSessionId,
        worktree: effectiveCwd,
        agent: "antigravity",
        kind: "tool_output",
        label: `cli:${ruleId || "cmd"} ${capturePrefix}${safeOriginalCommand.slice(0, 60)}`,
        content: drainNote ? `${rawCombined}\n[agy-dart cli-filter: ${drainNote}]` : rawCombined,
        dedup: true
      });
      sourceId = indexed.sourceId;
    } catch {
      // Fail-open: never break command output on DB error
    }
  }

  const totalRedacted = redOut.redactedCount + redErr.redactedCount + redOutTail.redactedCount + redErrTail.redactedCount;
  const missingTail = (res.outTruncated && !redOutTail.text) || (!res.mergedStderr && res.errTruncated && !redErrTail.text);
  const effectiveNote = [
    note,
    drainNote,
    res.truncatedCapture ? "capture incomplete; rerun with output to a file for the omitted bytes" : "",
    totalRedacted > 0 ? `redacted ${totalRedacted} secret(s)` : ""
  ]
    .filter(Boolean)
    .join("; ");

  const filtered = applyFilterRule(ruleId, effectiveStdout, effectiveStderr, res.exitCode, {
    cwd: effectiveCwd,
    fallbackCwd: process.cwd(),
    command: res.innerCommand || command,
    capturedStderr: effectiveCapturedStderr,
    maxBytes: MAX_FILTERED_OUTPUT_BYTES,
    note: effectiveNote || null,
    truncatedCapture: Boolean(res.truncatedCapture),
    missingTail: Boolean(missingTail || drainNote),
    sourceId
  });
  const text = filtered.filteredText;
  const output = text && !text.endsWith("\n") ? text + "\n" : text;
  // Directory and spawn errors have a diagnostic but no child output.
  const { outTotalBytes = 0, errTotalBytes = 0 } = res;
  const emittedBytes = outTotalBytes + (res.mergedStderr ? 0 : errTotalBytes);

  // Record telemetry & session verification checkpoint for Sidecar dashboard, ctx_stats & ctx_resume
  try {
    if (!store) {
      store = new ContextModeStore({ hookMode: true });
      if (typeof store.resolveRootSessionId === "function") {
        effectiveSessionId = store.resolveRootSessionId(sessionId);
      }
    }
    store.recordEvent({
      sessionId: effectiveSessionId,
      worktree: effectiveCwd,
      agent: "antigravity",
      kind: "cli_filter",
      tool: "run_command",
      key: ruleId || "generic",
      path: safeOriginalCommand.slice(0, 120),
      ok: res.exitCode === 0 ? 1 : 0,
      exitCode: res.exitCode,
      bytes: emittedBytes,
      body: filtered.filteredText.slice(0, 500),
      // A missing middle or a cut pipe is not a recoverable reduction.
      sandboxBytes: res.truncatedCapture || drainWarning ? 0 : emittedBytes,
      returnedBytes: Buffer.byteLength(output)
    });
    if (
      ruleId === "test-runner" ||
      ruleId === "playwright" ||
      ruleId === "build-lint" ||
      ruleId === "docker-build" ||
      ruleId === "gradle"
    ) {
      const outTruncated = Boolean((res.separateOut?.gap ?? res.outTruncated) || res.stdoutCut);
      const errTruncated = Boolean(res.errTruncated || res.stderrCut);
      const safeStdout = res.separateOut ? redactSecrets(res.separateOut.text).text : redOut.text;
      const outTail = res.separateOut ? redactSecrets(res.separateOut.tail).text : redOutTail.text;
      const safeOutTail = stripTrailingTruncatedLine(outTail, res.stdoutCut);
      const safeErrTail = stripTrailingTruncatedLine(redErrTail.text, res.stderrCut);
      const anyTruncated = outTruncated || errTruncated;
      const completeStdout = stripTrailingTruncatedLine(safeStdout, outTruncated);
      const completeStderr = stripTrailingTruncatedLine(safeStderr, errTruncated);
      const completeCapturedStderr = safeCapturedStderr
        ? stripTrailingTruncatedLine(safeCapturedStderr, errTruncated)
        : "";
      const completeRawCombined =
        completeStdout +
        (completeStderr ? (completeStdout && !completeStdout.endsWith("\n") ? "\n" : "") + completeStderr : "");
      let failureExcerpt = "";
      if (res.exitCode !== 0) {
        const outEx = selectStreamFailureExcerpt(
          safeStdout,
          outTruncated,
          safeOutTail,
          extractFailureExcerpt,
          stripAnsiAndProgress
        );
        const errEx = selectStreamFailureExcerpt(
          safeStderr,
          errTruncated,
          safeErrTail,
          extractFailureExcerpt,
          stripAnsiAndProgress
        );
        const capErrEx = safeCapturedStderr
          ? selectStreamFailureExcerpt(
              safeCapturedStderr,
              errTruncated,
              safeErrTail,
              extractFailureExcerpt,
              stripAnsiAndProgress
            )
          : "";
        failureExcerpt =
          outEx ||
          errEx ||
          capErrEx ||
          (completeRawCombined ? extractFailureExcerpt(completeRawCombined) : "") ||
          (!anyTruncated ? extractFailureExcerpt(filtered.filteredText) : "");
      }
      let verdictSource = filtered.filteredText;
      let requireFailureAnchor = false;
      if (anyTruncated) {
        if (res.exitCode !== 0 && failureExcerpt) {
          verdictSource = failureExcerpt;
        } else {
          // Use bounded complete tail lines (stripping ANSI/progress) so truncated runs never
          // leak half-lines, raw ANSI sequences, or passing-test false positives into summary.
          const boundedCompleteTail = (text) => {
            if (!text) return "";
            if (text.length <= 8192) return text;
            const tail = text.slice(-8192);
            const firstNl = tail.indexOf("\n");
            return firstNl >= 0 && firstNl + 1 < tail.length ? tail.slice(firstNl + 1) : "";
          };
          verdictSource = [
            safeOutTail || boundedCompleteTail(completeStdout),
            safeErrTail || boundedCompleteTail(completeStderr || completeCapturedStderr)
          ]
            .filter(Boolean)
            .join("\n");
          requireFailureAnchor = res.exitCode !== 0;
        }
      }
      const gradleTaskArgs = (() => {
        if (ruleId !== "gradle") return "";
        const raw = String(safeOriginalCommand || res.innerCommand || "").trim();
        const unwrapped = typeof unwrapSafeCompoundCommand === "function" ? unwrapSafeCompoundCommand(raw) : null;
        const inner = unwrapped ? unwrapped.innerCommand : raw;
        return inner
          .replace(/^(?:\.[\\/])?(?:gradlew|gradle)(?:\.bat|\.cmd|\.exe)?(?:\s+|$)/i, "")
          .replace(/(?:^|\s)(?:-p|--project-dir)(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/g, " ");
      })();
      const isGradleTest =
        ruleId === "gradle" &&
        /(?:^|\s|:)(?!(?:compile|assemble|bundle|package|process|generate|merge|kapt|ksp))[a-z0-9_-]*tests?[a-z0-9_-]*(?=\s|$)|(?:^|\s|:)check(?=\s|$)/i.test(
          gradleTaskArgs
        );
      store.recordVerificationResult(effectiveSessionId, {
        kind: ruleId === "test-runner" || ruleId === "playwright" || isGradleTest ? "test" : "build",
        command: safeOriginalCommand,
        ruleId,
        exitCode: res.exitCode,
        passed: res.exitCode === 0,
        summary: capturePrefix + extractCompactVerdict(verdictSource, res.exitCode, {
          stripAnsiFn: stripAnsiAndProgress,
          stripTapDirectivesFn: stripTapDirectiveBlocks,
          isFailureAnchorFn: isFailureAnchorLine,
          isPassingNoiseFn: isPassingNoiseLine,
          requireFailureAnchor
        }),
        failureExcerpt,
        sourceId,
        worktree: effectiveCwd
      });
    }
  } catch {
    // Fail-open
  } finally {
    if (store) {
      try {
        store.close();
      } catch {}
    }
  }

  if (output) process.stdout.write(output);
  process.exit(res.exitCode);
}

const __selfPath = path.resolve(fileURLToPath(import.meta.url));
const isDirectRun = Boolean(process.argv[1] && isSameFilePath(process.argv[1], __selfPath));
if (isDirectRun) {
  main().catch((err) => {
    process.stderr.write(`agy-dart cli-filter error: ${err?.message || err}\n`);
    process.exit(1);
  });
}
