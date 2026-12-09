import fs from "node:fs";
import path from "node:path";

let cachedPathKey = null;
let cachedResolution = null;

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutableFile(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveScoopShimTarget(exePath) {
  if (typeof exePath !== "string" || !exePath.toLowerCase().endsWith(".exe")) return null;
  const shimPath = `${exePath.slice(0, -4)}.shim`;
  let st;
  try {
    st = fs.statSync(shimPath);
  } catch {
    return null;
  }
  if (!st.isFile() || st.size === 0 || st.size > 4096) return null;
  let content;
  try {
    content = fs.readFileSync(shimPath, "utf8");
  } catch {
    return null;
  }
  let target = "";
  let extraArgs = "";
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith("\"") && val.endsWith("\"")) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (key === "path") target = val;
    else if (key === "args") extraArgs = val;
  }
  if (!target || extraArgs) return null;
  const resolved = path.isAbsolute(target) ? target : path.resolve(path.dirname(shimPath), target);
  return isRegularFile(resolved) ? resolved : null;
}

export function resolveRgBinary(env = process.env, platform = process.platform) {
  const pathKey =
    platform === "win32"
      ? String(env?.PATH ?? env?.Path ?? env?.path ?? "")
      : String(env?.PATH ?? "");
  const cacheKey = `${platform}\0${pathKey}`;
  if (env === process.env && platform === process.platform && cachedPathKey === cacheKey && cachedResolution) {
    return cachedResolution;
  }
  let result = { bin: "rg", found: false, unshimmed: false, pathKey: cacheKey };
  const sep = platform === "win32" ? ";" : ":";
  const dirs = pathKey.split(sep);
  for (const rawDir of dirs) {
    let dir = rawDir.trim();
    if (!dir) continue;
    if (dir.startsWith("\"") && dir.endsWith("\"")) dir = dir.slice(1, -1).trim();
    if (!dir) continue;
    if (platform === "win32") {
      const exeCand = path.join(dir, "rg.exe");
      if (isRegularFile(exeCand)) {
        const directTarget = resolveScoopShimTarget(exeCand);
        result = directTarget
          ? { bin: directTarget, found: true, unshimmed: true, pathKey: cacheKey }
          : { bin: exeCand, found: true, unshimmed: false, pathKey: cacheKey };
        break;
      }
      if (isRegularFile(path.join(dir, "rg.cmd")) || isRegularFile(path.join(dir, "rg.bat"))) {
        result = { bin: "rg", found: true, unshimmed: false, pathKey: cacheKey };
        break;
      }
    } else {
      const cand = path.join(dir, "rg");
      if (isExecutableFile(cand)) {
        result = { bin: cand, found: true, unshimmed: false, pathKey: cacheKey };
        break;
      }
    }
  }
  if (env === process.env && platform === process.platform) {
    cachedPathKey = cacheKey;
    cachedResolution = result;
  }
  return result;
}

export function resolveRgCommand(env = process.env, platform = process.platform) {
  return resolveRgBinary(env, platform).bin;
}
