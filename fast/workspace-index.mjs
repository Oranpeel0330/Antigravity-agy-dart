// Watch-coherent workspace index: the public face of fast/wsindex/.
//
// acquireWorkspace(root).view() resolves to a view once every file change made before the call is
// reflected in it, or to null when that cannot be guaranteed. A view answers synchronously and is
// only valid until its holder next yields to the event loop. Each of its methods returns null when
// it cannot prove its answer equals what ripgrep or the Node file walker would produce; callers
// then run their existing code path, so the index never changes a result, only how fast it arrives.
import { lineText } from "../context/lib/line-table.js";
import {
  fuzzyMatches,
  recogniseGlob,
  resolveSearchDir,
  searchLines,
  sensitiveInfo,
  textFileAt,
  walkMatches
} from "./wsindex/query.mjs";
import { BOUNDS, Workspace } from "./wsindex/workspace.mjs";

/** @type {Map<string, {ws: Workspace, handle: object}>} least recently used first */
const workspaces = new Map();
let lastEvictionAt = 0;
let searchBusy = false;
const isSearchBusy = () => searchBusy;

function makeView(ws) {
  return Object.freeze({
    root: ws.root,
    /** The workspace's parsed .antigravityignore matcher. */
    ignore: () => ws.ignore,
    searchDir: (searchRootAbs) => resolveSearchDir(ws, searchRootAbs),
    searchLines: (request) => searchLines(ws, request),
    recogniseGlob: (normalizedPattern) => recogniseGlob(ws, normalizedPattern),
    walkMatches: (dir, test, limit, candidates) => walkMatches(ws, dir, test, limit, candidates),
    fuzzyMatches: (dir, pattern, matchesType, maxResults, limit) =>
      fuzzyMatches(ws, dir, pattern, matchesType, maxResults, limit),
    textFile: (absPath) => textFileAt(ws, absPath),
    /** Text of 1-based line `n` of a text file, without its terminator. */
    lineText: (rec, n) => lineText(rec.buf, rec.table, n),
    sensitiveInfo
  });
}

/**
 * @param {string} root absolute workspace directory, exactly as the tool resolved it
 * @param {{walkIgnoreDirs: Set<string>, peek?: false | "live" | "known", waitForBuild?: boolean}} deps directory names the Node file walker never enters
 * @returns {{view: () => Promise<object | null>, settled: () => Promise<void>, state: () => string} | null}
 */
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
  const ws = new Workspace(root, walkIgnoreDirs, isSearchBusy);
  // When roots are being cycled faster than they can be indexed, waiting for each build would be
  // slower than the code path the index replaces.
  ws.start({ waitForBuild: waitForBuild && Date.now() - lastEvictionAt > 60000 });
  const view = makeView(ws);
  const handle = Object.freeze({
    view: async (opts) => ((await ws.view(opts)) ? view : null),
    /** Resolves once no build, reconcile, background stage-2 token build, or ripgrep file listing is in flight. */
    settled: async () => {
      const keepAlive = setInterval(() => {}, 1000);
      ws._settledWaiters += 1;
      try {
        for (;;) {
          if (ws._waitingPass2) ws.nudgePass2();
          if (ws.stage2Promise) ws.nudgeStage2();
          const pending = [...ws.rgScopes.values()].filter((scope) => scope.state === "pending");
          if (!ws.busy && !ws.stage2Promise && pending.length === 0) return;
          await Promise.all([
            ws.busy ? ws.buildPromise : null,
            ws.stage2Promise,
            ...pending.map((scope) => scope.done)
          ]);
        }
      } finally {
        ws._settledWaiters -= 1;
        clearInterval(keepAlive);
      }
    },
    state: () => ws.state,
    isSmallBuilding: () => ws.state === "building" && ws.smallPass1Ok,
    stats: () => ({
      ...ws.stats,
      files: ws.files.size,
      tokens: ws.flatStage2 ? ws.flatStage2.tokenCount : ws.tokens.length,
      reason: ws.deadReason
    })
  });
  workspaces.set(root, { ws, handle });
  return handle;
}

/** Tells every workspace that this process just wrote, replaced or removed these paths. */
export function noteWritten(absPaths) {
  for (const { ws } of workspaces.values()) {
    for (const absPath of absPaths) ws.noteWritten(absPath);
  }
}

export function closeAllWorkspaces() {
  for (const { ws } of workspaces.values()) ws.dispose();
  workspaces.clear();
}

function resumePendingLargeBuilds() {
  for (const { ws } of workspaces.values()) {
    if (ws._waitingPass2) ws.nudgePass2();
  }
}

acquireWorkspace.setSearchBusy = (busy) => {
  searchBusy = Boolean(busy);
  if (!searchBusy) resumePendingLargeBuilds();
};
acquireWorkspace.resumePendingLargeBuilds = resumePendingLargeBuilds;
