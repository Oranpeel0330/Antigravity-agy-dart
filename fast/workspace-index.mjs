import { BOUNDS } from "./wsindex/codec.mjs";
import {
  fuzzyMatches,
  readLineRange,
  recogniseGlob,
  resolveSearchDir,
  searchLines,
  sensitiveInfo,
  textFileAt,
  walkMatches
} from "./wsindex/query.mjs";
import { Workspace } from "./wsindex/workspace.mjs";

const workspaces = new Map();
let lastEvictionAt = 0;

function makeView(ws) {
  return Object.freeze({
    root: ws.root,
    ignore: () => ws.ignore,
    searchDir: (searchRootAbs) => resolveSearchDir(ws, searchRootAbs),
    searchLines: (request) => searchLines(ws, request),
    recogniseGlob: (normalizedPattern) => recogniseGlob(ws, normalizedPattern),
    walkMatches: (dir, test, limit, candidates) => walkMatches(ws, dir, test, limit, candidates),
    fuzzyMatches: (dir, pattern, matchesType, maxResults, limit) =>
      fuzzyMatches(ws, dir, pattern, matchesType, maxResults, limit),
    textFile: (absPath) => textFileAt(ws, absPath),
    readLineRange,
    sensitiveInfo
  });
}

export function acquireWorkspace(root, { walkIgnoreDirs, peek = false, waitForBuild = true }) {
  const known = workspaces.get(root);
  if (known) {
    if (peek === "live" && known.ws.state !== "live") return null;
    workspaces.delete(root);
    workspaces.set(root, known);
    return known.handle;
  }
  if (peek) return null;
  while (workspaces.size >= BOUNDS.maxWorkspaces) {
    const [oldestRoot, oldest] = workspaces.entries().next().value;
    workspaces.delete(oldestRoot);
    oldest.ws.dispose();
    lastEvictionAt = Date.now();
  }
  const ws = new Workspace(root, walkIgnoreDirs);
  ws.start({ waitForBuild: waitForBuild && Date.now() - lastEvictionAt > BOUNDS.evictionCooldownMs });
  const view = makeView(ws);
  const handle = Object.freeze({
    view: async (opts) => ((await ws.view(opts)) ? view : null),
    settled: () => ws.settled(),
    state: () => ws.state,
    stats: () => ws.snapshotStats()
  });
  workspaces.set(root, { ws, handle });
  return handle;
}

export function noteWritten(absPaths) {
  for (const { ws } of workspaces.values()) {
    for (const absPath of absPaths) ws.noteWritten(absPath);
  }
}

export function closeAllWorkspaces() {
  for (const { ws } of workspaces.values()) ws.dispose();
  workspaces.clear();
}
