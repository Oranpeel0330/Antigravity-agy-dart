import path from "node:path";

// An unbound release command works globally. Updaters can fill this slot without
// replacing a newer release's command, arguments, or resolution logic.
const INSTALL_ROOT_SLOT = "0/*agy-dart-install-root*/";

function pinnedRootExpression(root) {
  if (root.includes("\0")) throw new Error("Invalid pinnedRoot for hook bootstrap: contains NUL byte");
  return `Buffer.from(/${Buffer.from(path.resolve(root), "utf8").toString("hex")}/.source,/hex/.source).toString(/utf8/.source)`;
}

export function bindHookInstallRoot(command, targetDir) {
  if (typeof command !== "string" || !command.includes(INSTALL_ROOT_SLOT)) return command;
  return command.replace(INSTALL_ROOT_SLOT, pinnedRootExpression(targetDir));
}

export function buildHookBootstrapCommand(pluginName = "agy-dart", relScriptPath = "", { pinnedRoot = "" } = {}) {
  const safePlugin = String(pluginName || "").trim();
  if (!/^[A-Za-z0-9._-]+$/.test(safePlugin) || safePlugin === "." || safePlugin === "..") {
    throw new Error(`Invalid plugin name for hook bootstrap: '${pluginName}'`);
  }
  const cleanRel = String(relScriptPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
  const parts = cleanRel.split("/").filter(Boolean);
  if (
    parts.length !== 2 ||
    parts[0] === "." ||
    parts[0] === ".." ||
    !/^[A-Za-z0-9_.-]+$/.test(parts[0]) ||
    !/^[A-Za-z0-9_.-]+\.(?:m?js|cjs)$/.test(parts[1]) ||
    cleanRel.includes("..")
  ) {
    throw new Error(`Invalid relative hook script path: '${relScriptPath}'`);
  }
  const rawPinned = typeof pinnedRoot === "string" ? pinnedRoot.trim() : "";
  const pinnedExpr = rawPinned ? pinnedRootExpression(rawPinned) : INSTALL_ROOT_SLOT;
  const isStopHook = parts[1].toLowerCase() === "stop.mjs";
  const importFallbackExpr = isStopHook ? "{decision:/allow/.source}" : "{}";
  // Universal polyglot JS bootstrapper (`node -e /\''/;...;//'`):
  // - Zero double quotes, zero spaces, zero &, |, <, >, $, `, %, !
  // - Executes identically under POSIX `sh -c`, Windows `cmd /d /s /c` (`shell: true`),
  //   AND non-verbatim `spawnSync("cmd", ["/c", cmd])` without `windowsVerbatimArguments`.
  // - Never scans untrusted `process.cwd()` or ancestor `.agents/plugins/*`; resolves only
  //   trusted env/config roots (plus hex-encoded `pinnedRoot` for explicit --project/--target).
  // - Verifies `realpathSync(script)` & `realpathSync(plugin.json)` stay inside `realpathSync(root)`
  //   and are regular files before dynamic `import()`, failing open cleanly on missing/invalid files
  //   (Stop hook emits `{"decision":"allow"}` on import failure).
  const js =
    `Promise.all([import(/node:fs/.source),import(/node:path/.source),import(/node:os/.source),import(/node:url/.source)])` +
    `.then(function(a,f,p,o,u,e,n,s0,s1,g,cg,pl,h,cs,ok,tg){` +
    `f=a[0];p=a[1];o=a[2];u=a[3];e=process.env;n=/${safePlugin}/.source;s0=/${parts[0]}/.source;s1=/${parts[1]}/.source;` +
    `g=/.gemini/.source;cg=/config/.source;pl=/plugins/.source;` +
    `h=process.platform===/win32/.source?(e.USERPROFILE?e.USERPROFILE:e.HOME?e.HOME:o.homedir()):(e.HOME?e.HOME:e.USERPROFILE?e.USERPROFILE:o.homedir());` +
    `cs=[e.PLUGIN_ROOT,e.AGY_PLUGIN_ROOT,${pinnedExpr},` +
    `e.ANTIGRAVITY_CONFIG_DIR?p.join(e.ANTIGRAVITY_CONFIG_DIR,pl,n):0,` +
    `e.GEMINI_CONFIG_DIR?p.join(e.GEMINI_CONFIG_DIR,pl,n):0,` +
    `e.GEMINI_HOME?p.join(e.GEMINI_HOME,g,cg,pl,n):0,` +
    `e.GEMINI_HOME?p.join(e.GEMINI_HOME,cg,pl,n):0,` +
    `h?p.join(h,g,cg,pl,n):0];` +
    `ok=function(a,b,r){r=p.relative(a,b);return(r?r===/../.source?0:r.startsWith(/../.source+p.sep)?0:p.isAbsolute(r)?0:f.statSync(b).isFile():0)};` +
    `cs.forEach(function(c,d,s,m,rd,rs,rm){if(tg){}else{if(c){d=p.resolve(c);s=p.join(d,s0,s1);m=p.join(d,/plugin.json/.source);` +
    `try{if(f.existsSync(s)){if(f.existsSync(m)){rd=f.realpathSync(d);rs=f.realpathSync(s);rm=f.realpathSync(m);` +
    `if(ok(rd,rs)){if(ok(rd,rm)){if(JSON.parse(f.readFileSync(rm,/utf8/.source).trim()).name===n){tg=rs}}}}}}catch{}}}});` +
    `tg?(process.argv[1]=tg,import(u.pathToFileURL(tg).href).catch(function(){console.log(JSON.stringify(${importFallbackExpr}))})):console.log(JSON.stringify({}))` +
    `}).catch(function(){console.log(JSON.stringify(${importFallbackExpr}))})`;
  return `node -e /\\''/;${js};//'`;
}
