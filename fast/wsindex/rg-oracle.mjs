import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveRgCommand } from "../rg-bin.mjs";
import { BOUNDS, RG_IGNORE_NAMES, isWinDeletedWatchName, normalizeRel, rgSelectionArgs } from "./codec.mjs";

const CASE_INSENSITIVE_FS = process.platform === "win32";

export class RgOracle {
  constructor(host) {
    this.host = host;
    this.gen = 0;
    this.trusted = true;
    this.scopes = new Map();
    this.controlWatchers = [];
    this.controlFileStats = [];
    this.controlDirty = false;
    this.controlErrors = 0;
    this.activeChildren = new Set();
  }

  bumpGen({ controlDirty = false } = {}) {
    this.gen += 1;
    if (controlDirty) this.controlDirty = true;
  }

  clearScopes() {
    this.scopes = new Map();
  }

  killChildren() {
    for (const child of this.activeChildren) {
      try {
        child.kill();
      } catch {}
    }
    this.activeChildren.clear();
  }

  closeWatchers() {
    for (const w of this.controlWatchers) {
      try {
        w.close();
      } catch {}
    }
    this.controlWatchers = [];
  }

  pendingScopePromises() {
    const out = [];
    for (const scope of this.scopes.values()) {
      if (scope.state === "pending" && scope.done) out.push(scope.done);
    }
    return out;
  }

  scopeSpec(searchRootAbs, typeGlobs, glob) {
    const ignore = this.host.ignore;
    // Only pass --ignore-file to rg when negation rules exist; otherwise filter in JS so rg never
    // needs cwd=this.host.root (which locks the directory against fs.rmSync on Windows).
    const passIgnoreToRg = Boolean(ignore.hasRules && ignore.ignoreFilePath && this.host.ignoreHasNegation);
    const ignoreFilePath = passIgnoreToRg ? ignore.ignoreFilePath : null;
    const needsRootCwd = Boolean(ignoreFilePath || (glob && glob.includes("/")));
    return {
      key: JSON.stringify([
        searchRootAbs,
        ignore.hasRules ? ignore.fingerprint : null,
        typeGlobs ?? null,
        glob ?? null
      ]),
      args: rgSelectionArgs({
        ignoreFilePath,
        typeGlobs,
        glob,
        searchRootPosix: searchRootAbs.split(path.sep).join("/")
      }),
      needsRootCwd
    };
  }

  async waitForRootScope(waitRgMs) {
    if (waitRgMs <= 0 || this.scopes.size === 0) return;
    const defSpec = this.scopeSpec(this.host.root, null, undefined);
    const pending = this.scopes.get(defSpec.key);
    if (!pending || pending.gen !== this.gen || pending.state !== "pending" || !pending.done) return;
    // Keep the bounded wait timer ref'd while a caller is awaiting view(); pending.done only
    // observes unref'd background handles (rg child), so unref'ing this timer too
    // would let Node's event loop drain mid-request on stdin EOF or standalone calls.
    let timer;
    try {
      await Promise.race([
        pending.done,
        new Promise((resolve) => {
          timer = setTimeout(resolve, waitRgMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  startRootPrefetch(dataReady = null) {
    const spec = this.scopeSpec(this.host.root, null, undefined);
    this.rgScope(spec.key, spec.args, this.host.root, dataReady, spec.needsRootCwd);
    return this.scopes.get(spec.key) ?? null;
  }

  async awaitRootPrefetch(existingScope = null) {
    if (existingScope && existingScope.gen === this.gen && existingScope.done) {
      await existingScope.done;
    }
    if (this.host.state !== "live" || !this.trusted || this.host.hasUtf16Files()) return;
    const spec = this.scopeSpec(this.host.root, null, undefined);
    const cur = this.scopes.get(spec.key);
    if (!cur || cur.gen !== this.gen || cur.state === "failed") {
      this.rgScope(spec.key, spec.args, this.host.root, null, spec.needsRootCwd);
      const next = this.scopes.get(spec.key);
      if (next?.done) await next.done;
    }
  }

  rgScope(key, args, searchRootAbs, dataReady = null, needsRootCwd = true) {
    if (!this.trusted || this.host.hasUtf16Files()) return null;
    const have = this.scopes.get(key);
    if (have && have.gen === this.gen) {
      if (have.state !== "ready") return null;
      this.scopes.delete(key);
      this.scopes.set(key, have);
      return have.members;
    }
    if (this.scopes.size >= BOUNDS.maxRgScopes && !have) {
      this.scopes.delete(this.scopes.keys().next().value);
    }
    const scope = { gen: this.gen, state: "pending", members: null, done: null };
    this.scopes.set(key, scope);
    const listPromise = dataReady
      ? Promise.all([this.listRgFiles(args, searchRootAbs, needsRootCwd), dataReady]).then(([paths]) => paths)
      : this.listRgFiles(args, searchRootAbs, needsRootCwd);
    scope.done = listPromise.then((paths) => {
      if (this.scopes.get(key) !== scope) return;
      const index = this.host.index;
      if (!paths || !index || scope.gen !== this.gen || !this.trusted || this.host.hasUtf16Files()) {
        scope.state = "failed";
        return;
      }
      const bits = new Uint32Array(Math.ceil(index.fileCount / 32));
      let added = null;
      let count = 0;
      const { root, rootPrefix, rootPrefixLower } = this.host;
      for (const rawPath of paths) {
        const abs = path.isAbsolute(rawPath) ? rawPath : path.resolve(root, rawPath);
        let rel;
        if (CASE_INSENSITIVE_FS) {
          if (!abs.toLowerCase().startsWith(rootPrefixLower)) {
            scope.state = "failed";
            return;
          }
          rel = normalizeRel(abs.slice(rootPrefix.length));
        } else {
          if (!abs.startsWith(rootPrefix)) {
            scope.state = "failed";
            return;
          }
          rel = abs.slice(rootPrefix.length);
        }
        if (this.host.isIgnoredRel(rel)) continue;
        const fid = index.findFidByRelInsensitive(rel);
        if (fid !== -1 && !index.deletedFids.has(fid)) {
          bits[fid >>> 5] |= 1 << (fid & 31);
          count += 1;
          continue;
        }
        const addedRel = index.findAddedRelInsensitive(rel);
        if (addedRel !== null) {
          if (!added) added = new Set();
          added.add(addedRel);
          count += 1;
          continue;
        }
        scope.state = "failed";
        return;
      }
      scope.members = { bits, added, count };
      scope.state = "ready";
    });
    return null;
  }

  listRgFiles(args, searchRootAbs, needsRootCwd = true) {
    return new Promise((resolve) => {
      let child;
      try {
        // Avoid pinning this.host.root as child CWD on Windows when rg does not need CWD anchoring.
        const childCwd = needsRootCwd ? this.host.root : os.tmpdir();
        child = spawn(resolveRgCommand(), [...args, "--files", "--null", "--", searchRootAbs], {
          cwd: childCwd,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
      } catch {
        resolve(null);
        return;
      }
      const chunks = [];
      let bytes = 0;
      let settled = false;
      this.activeChildren.add(child);
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeChildren.delete(child);
        resolve(value);
      };
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        finish(null);
      }, BOUNDS.rgTimeoutMs);
      timer.unref();
      child.unref();
      child.stdout.unref?.();
      child.stdout.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > BOUNDS.rgListBytes) {
          try {
            child.kill();
          } catch {}
          finish(null);
          return;
        }
        chunks.push(chunk);
      });
      child.on("error", () => finish(null));
      child.on("close", (code) => {
        if (code !== 0 && code !== 1) return finish(null);
        const out = Buffer.concat(chunks).toString("utf8");
        finish(out ? out.split("\0").filter(Boolean) : []);
      });
    });
  }

  armControlWatchers(gitPointerDirs) {
    this.closeWatchers();
    this.controlFileStats = [];
    this.controlDirty = false;
    if (this.controlErrors > BOUNDS.maxControlErrors) {
      this.trusted = false;
      return;
    }
    let trusted = true;
    const bump = () => {
      this.host.noteControlChange();
      this.gen += 1;
      this.controlDirty = true;
    };
    const failed = () => {
      this.controlErrors += 1;
      bump();
    };
    const watchDir = (dir, names) => {
      try {
        const w = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          const name = filename === null || filename === undefined ? null : String(filename);
          if (name !== null && CASE_INSENSITIVE_FS && isWinDeletedWatchName(name)) {
            try {
              w.close();
            } catch {}
            bump();
          } else if (name === null || names.has(name.toLowerCase())) {
            bump();
          }
        });
        w.on("error", failed);
        w.unref();
        this.controlWatchers.push(w);
      } catch (err) {
        if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") trusted = false;
      }
    };
    const watchGitDir = (gitDir) => {
      watchDir(gitDir, new Set(["info", "commondir"]));
      watchDir(path.join(gitDir, "info"), new Set(["exclude"]));
      try {
        const common = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
        if (common) {
          const commonDir = path.resolve(gitDir, common);
          watchDir(commonDir, new Set(["info"]));
          watchDir(path.join(commonDir, "info"), new Set(["exclude"]));
        }
      } catch {}
    };
    const followGitPointer = (dir) => {
      const dotGit = path.join(dir, ".git");
      const st = fs.statSync(dotGit, { throwIfNoEntry: false });
      if (!st) return;
      if (st.isDirectory()) {
        const insideRoot = CASE_INSENSITIVE_FS
          ? dotGit.toLowerCase().startsWith(this.host.rootPrefixLower)
          : dotGit.startsWith(this.host.rootPrefix);
        if (!insideRoot) watchGitDir(dotGit);
        return;
      }
      try {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, "utf8"));
        if (m) watchGitDir(path.resolve(dir, m[1]));
        else trusted = false;
      } catch {
        trusted = false;
      }
    };
    try {
      const parentNames = new Set([...RG_IGNORE_NAMES, ".git"]);
      followGitPointer(this.host.root);
      for (
        let dir = path.dirname(this.host.root), prev = this.host.root;
        dir !== prev;
        prev = dir, dir = path.dirname(dir)
      ) {
        watchDir(dir, parentNames);
        followGitPointer(dir);
      }
      for (const dir of gitPointerDirs) followGitPointer(dir);
      const home = os.homedir();
      const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
      const snapStat = (filePath) => {
        const st = fs.statSync(filePath, { throwIfNoEntry: false });
        return st ? `${st.size}:${st.mtimeMs}` : "ENOENT";
      };
      watchDir(home, new Set([".gitconfig", ".config"]));
      watchDir(configHome, new Set(["git"]));
      watchDir(path.join(configHome, "git"), new Set(["config", "ignore"]));
      const trackedControlFiles = [path.join(home, ".gitconfig"), path.join(configHome, "git", "config")];
      for (const configFile of trackedControlFiles) {
        this.controlFileStats.push([configFile, snapStat(configFile)]);
        let text;
        try {
          text = fs.readFileSync(configFile, "utf8");
        } catch {
          continue;
        }
        const m = /^[ \t]*excludesfile[ \t]*=[ \t]*"?[ \t]*(\S+?)[ \t]*"?[ \t]*$/im.exec(text);
        if (!m) continue;
        const target = m[1].startsWith("~/") ? path.join(home, m[1].slice(2)) : path.resolve(m[1]);
        this.controlFileStats.push([target, snapStat(target)]);
        const targetDir = path.dirname(target);
        if (!fs.statSync(targetDir, { throwIfNoEntry: false })) trusted = false;
        else watchDir(targetDir, new Set([path.basename(target).toLowerCase()]));
      }
    } catch {
      trusted = false;
    }
    this.trusted = trusted;
  }

  checkControlFileStats() {
    const entries = this.controlFileStats;
    if (!entries || entries.length === 0) return false;
    for (let i = 0; i < entries.length; i++) {
      const [filePath, prev] = entries[i];
      const st = fs.statSync(filePath, { throwIfNoEntry: false });
      const cur = st ? `${st.size}:${st.mtimeMs}` : "ENOENT";
      if (cur !== prev) return true;
    }
    return false;
  }
}
