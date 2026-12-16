import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const PANEL_ENTRY = "sidecar://agy-dart/dashboard/";
const ICON = "/ui/favicon.svg";
const HEADER = "x-agy-dart-instance";
const MAX_PORTS = 16;

function registry(root, home) {
  const dir = fs.realpathSync.native(root);
  const key = createHash("sha256").update(process.platform === "win32" ? dir.toLowerCase() : dir).digest("hex");
  return path.join(home, ".agy-dart", "dashboards", key);
}

// A marker is only a hint. Its public nonce proves which server responded
// when a port or process ID is reused. Never persist an API or host token.
function* registrations(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const parts = entry.isFile() && /^([1-9]\d{0,9})-([1-9]\d{0,4})-([a-f0-9]{32})\.live$/.exec(entry.name);
    if (!parts || +parts[1] > 0x7fffffff || +parts[2] > 65535) continue;
    let stale = false;
    try { process.kill(+parts[1], 0); } catch (error) { stale = error.code === "ESRCH"; }
    yield { stale, file: path.join(dir, entry.name), port: +parts[2], nonce: parts[3] };
  }
}

export function dashboardInstance(mode) {
  const nonce = randomBytes(16).toString("hex");
  return {
    headers: route => route === ICON ? { [HEADER]: mode + "/" + nonce } : {},
    register(root, port, home = os.homedir()) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;
      try {
        const dir = registry(root, home);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        for (const { file, stale } of registrations(dir)) {
          if (stale) try { fs.unlinkSync(file); } catch {}
        }
        const file = path.join(dir, [process.pid, port, nonce].join("-") + ".live");
        fs.writeFileSync(file, "", { mode: 0o600, flag: "wx" });
        function unregister() {
          process.off("exit", unregister);
          try { fs.unlinkSync(file); } catch {}
        }
        process.once("exit", unregister);
        return unregister;
      } catch { /* Read-only homes can still serve the dashboard. */ }
    }
  };
}

function verifyPort([port, owners]) {
  return new Promise(resolve => {
    const request = http.get({
      host: "127.0.0.1", port, path: ICON, signal: AbortSignal.timeout(600), agent: false
    }, response => {
      response.destroy();
      const match = /^(standalone|hosted)\/([a-f0-9]{32})$/.exec(response.headers[HEADER]);
      if (response.statusCode !== 200 || !match || !owners.has(match[2])) return resolve(null);
      const mode = match[1];
      const cli = owners.get(match[2]) === "cli";
      if (cli && mode !== "standalone") return resolve(null);
      const url = mode === "hosted" ? PANEL_ENTRY : "http://127.0.0.1:" + port + "/";
      resolve({ mode, port, url, ...(cli && { source: "cli" }) });
    });
    request.on("error", () => resolve(null));
  });
}

export async function inspectDashboardRuntime(targetDir, home = os.homedir(), cliDir = null) {
  const visited = new Set(), ports = new Map();
  let unreadable = false;
  for (const [root, source] of [[targetDir, "plugin"], [cliDir, "cli"]]) {
    if (!root) continue;
    try {
      const dir = registry(root, home);
      if (visited.has(dir)) continue;
      visited.add(dir);
      for (const { port, nonce, stale } of registrations(dir)) {
        if (stale) continue;
        if (!ports.has(port)) ports.set(port, new Map());
        ports.get(port).set(nonce, source);
      }
    } catch (error) {
      if (error.code !== "ENOENT") unreadable = true;
    }
  }
  const results = await Promise.all([...ports].slice(0, MAX_PORTS).map(verifyPort));
  const instances = results.filter(Boolean);
  const status = instances.length ? "running" : ports.size || unreadable ? "unverified" : "not_detected";
  return { status, instances, ...(ports.size > MAX_PORTS && { truncated: true }) };
}
