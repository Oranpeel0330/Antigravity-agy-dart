import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const STYLES_PATH = path.join(REPO_ROOT, "sidecars", "dashboard", "ui", "styles.css");
const NATIVE_THEMES_PATH = path.join(REPO_ROOT, "native", "island-win", "src", "themes.cpp");
const NATIVE_RENDERER_PATH = path.join(REPO_ROOT, "native", "island-win", "src", "renderer.cpp");
const WPF_ISLAND_PATH = path.join(REPO_ROOT, "sidecars", "dashboard", "popout-island-win.ps1");

const FORBIDDEN_FONT_REGEXES = [
  ["Micro", "soft YaHei"],
  ["微软", "雅黑"],
  ["Ping", "Fang"],
  ["Sim", "Sun"],
  ["Sim", "Hei"],
  ["Bahn", "schrift"],
  ["Con", "solas"],
  ["Segoe", " UI"],
  ["Ari", "al"],
  ["Helve", "tica"],
  ["SF ", "Pro"],
  ["Men", "lo"],
  ["Mon", "aco"]
].map(([a, b]) => new RegExp(`${a}${b}`, "i"));

const EXPECTED_BORDERLANDS_TOKENS = {
  "kairos:light": {
    "--bg-canvas": "#E9EDF3",
    "--shell-bg": "#F2F5F9",
    "--bg-panel": "#FFFFFF",
    "--accent": "#FFB900",
    "--accent-fg": "#12161E",
    "--accent-text": "#8A5A00",
    "--selection-bg": "#FFB900",
    "--selection-fg": "#12161E",
    "--card-shadow": "4px 4px 0 #12161E",
    "--shadow-xs": "2.5px 2.5px 0 #12161E",
    "--bl-header-bg": "#E4EAF2",
    "--bl-strip-default": "#007DA8",
    "--bl-scanline": "rgba(0, 125, 168, 0.025)",
    "--bl-grid": "rgba(18, 22, 30, 0.055)"
  },
  "kairos:mocha": {
    "--bg-canvas": "#0E1117",
    "--shell-bg": "#131720",
    "--bg-panel": "#191F2B",
    "--accent": "#FFB900",
    "--accent-fg": "#121214",
    "--accent-text": "#FFB900",
    "--selection-bg": "#FFB900",
    "--selection-fg": "#121214",
    "--card-shadow": "4px 4px 0 #050609",
    "--shadow-xs": "2.5px 2.5px 0 #050609",
    "--bl-header-bg": "#202838",
    "--bl-strip-default": "#00D2FF",
    "--bl-scanline": "rgba(0, 210, 255, 0.038)"
  },
  "pandora:light": {
    "--bg-canvas": "#EDE1C5",
    "--shell-bg": "#F5ECDA",
    "--bg-panel": "#FCF7EC",
    "--accent": "#FFCC00",
    "--accent-fg": "#141414",
    "--accent-text": "#7A5200",
    "--selection-bg": "#FFCC00",
    "--selection-fg": "#141414",
    "--card-shadow": "4px 4px 0 #141414",
    "--shadow-xs": "2.5px 2.5px 0 #141414",
    "--bl-header-bg": "#E7D6B1",
    "--bl-strip-default": "#E7820B",
    "--bl-scanline": "rgba(20, 20, 20, 0.025)"
  },
  "pandora:mocha": {
    "--bg-canvas": "#14171D",
    "--shell-bg": "#1A1F27",
    "--bg-panel": "#222933",
    "--accent": "#FFCC00",
    "--accent-fg": "#141414",
    "--accent-text": "#FFCC00",
    "--selection-bg": "#FFCC00",
    "--selection-fg": "#141414",
    "--card-shadow": "4px 4px 0 #08090C",
    "--shadow-xs": "2.5px 2.5px 0 #08090C",
    "--bl-header-bg": "#262E39",
    "--bl-strip-default": "#FCB100",
    "--bl-scanline": "rgba(17, 204, 207, 0.045)"
  },
  "echo3:light": {
    "--bg-canvas": "#E4EEF6",
    "--shell-bg": "#EDF4FA",
    "--bg-panel": "#FFFFFF",
    "--accent": "#0FB6BD",
    "--accent-fg": "#07191C",
    "--accent-text": "#00737A",
    "--selection-bg": "#0FB6BD",
    "--selection-fg": "#07191C",
    "--card-shadow": "4px 4px 0 #101929",
    "--shadow-xs": "2.5px 2.5px 0 #101929",
    "--bl-header-bg": "#DCEAF5",
    "--bl-strip-default": "#0FB6BD",
    "--bl-scanline": "rgba(15, 182, 189, 0.035)",
    "--bl-grid": "rgba(35, 87, 137, 0.075)"
  },
  "echo3:mocha": {
    "--bg-canvas": "#0A0B1E",
    "--shell-bg": "#0E1028",
    "--bg-panel": "#151C36",
    "--accent": "#11CCCF",
    "--accent-fg": "#07161B",
    "--accent-text": "#11CCCF",
    "--selection-bg": "#11CCCF",
    "--selection-fg": "#07161B",
    "--card-shadow": "4px 4px 0 #04050F",
    "--shadow-xs": "2.5px 2.5px 0 #04050F",
    "--bl-header-bg": "#1C2545",
    "--bl-strip-default": "#11CCCF",
    "--bl-scanline": "rgba(17, 204, 207, 0.06)"
  }
};

test("1. Dashboard CSS aligns Kairos BL4, Pandora BL2, and ECHO-3 BL3 with borderlands-ui.css design system", () => {
  const css = fs.readFileSync(STYLES_PATH, "utf8");

  for (const [key, expected] of Object.entries(EXPECTED_BORDERLANDS_TOKENS)) {
    const [pal, mode] = key.split(":");
    const rootBlockMatch = css.match(
      new RegExp(`:root\\[data-palette="${pal}"\\]\\[data-theme="${mode}"\\]\\s*\\{([\\s\\S]*?)\\}`)
    );
    assert.ok(rootBlockMatch, `Missing :root block for ${key}`);
    const auxBlockMatch = css.match(
      new RegExp(`(?<!:root)\\[data-palette="${pal}"\\]\\[data-theme="${mode}"\\]\\s*\\{([\\s\\S]*?)\\}`)
    );
    assert.ok(auxBlockMatch, `Missing Borderlands auxiliary token block for ${key}`);
    const combined = `${rootBlockMatch[1]}\n${auxBlockMatch[1]}`;

    for (const [prop, val] of Object.entries(expected)) {
      const escapedVal = val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.match(
        combined,
        new RegExp(`${prop}:\\s*${escapedVal};`),
        `${key} must align ${prop} to ${val}`
      );
    }

    if (key === "pandora:light") {
      assert.equal(
        /--bl-grid\s*:/.test(auxBlockMatch[1]),
        false,
        "Pandora BL2 light wasteland parchment must not define a blueprint --bl-grid"
      );
    }
  }

  // Light-mode section titles & nav tooltips must bind high-contrast --text-primary (fixes yellow/cyan-on-white bug)
  assert.match(
    css,
    /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.band-title,[\s\S]*?#savings-breakdown-card\s+\.progress-label\s*\{[^}]*color:\s*var\(--text-primary\);/s
  );
  assert.match(
    css,
    /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.section-jump-chip::after\s*\{[^}]*color:\s*var\(--text-primary\);/s
  );

  // ECHO horizontal scanlines, solid topbar (no blur), -8deg skewed .app-title badge, 45deg chamfered cards, full-bleed header + 4px rarity strip, unboxed hero pct
  assert.match(css, /:not\(\[data-popout="1"\]\)\s*body::after\s*\{[^}]*var\(--bl-scanline\)/s);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.topbar\s*\{[^}]*background:\s*var\(--bg-panel\);[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /:not\(\[data-popout="1"\]\)\s*\.app-title\s*\{[^}]*background:\s*var\(--accent\);[^}]*transform:\s*skewX\(-8deg\);/s);
  assert.match(css, /:not\(\[data-popout="1"\]\)\s*#kv-cache-card\.band-context-first::after\s*\{[^}]*clip-path:\s*polygon\(/s);
  assert.match(css, /:not\(\[data-popout="1"\]\)\s*\.ctx-overview-box,[\s\S]*?details\.accordion-band\s*\{[^}]*clip-path:\s*polygon\(/s);
  assert.match(css, /details\.accordion-band\s*>\s*summary\.accordion-summary\s*\{[^}]*background-color:\s*var\(--bl-header-bg\);/s);
  assert.match(css, /details\.accordion-band\s*>\s*summary\.accordion-summary::after\s*\{[^}]*height:\s*4px;[^}]*box-shadow:\s*0 0 10px/s);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.ctx-hero-pct\s*\{[^}]*background:\s*transparent;[^}]*border:\s*none;/s);
  assert.match(css, /:is\(\[data-palette="kairos"\],\s*\[data-palette="pandora"\],\s*\[data-palette="echo3"\]\)\s*\.guidance-bar\s*\{[^}]*border:\s*var\(--bl-bw\)\s*solid\s*var\(--border-strong\);[^}]*box-shadow:\s*var\(--shadow-xs\);/s);
});

test("2. Native C++20 Floating Island & PowerShell WPF fallback align all 6 Borderlands presets while preserving non-comic themes", () => {
  const nativeThemes = fs.readFileSync(NATIVE_THEMES_PATH, "utf8");
  const nativeRenderer = fs.readFileSync(NATIVE_RENDERER_PATH, "utf8");
  const wpfRaw = fs.readFileSync(WPF_ISLAND_PATH);
  const wpfPs1 = wpfRaw.toString("utf8");

  // Windows PowerShell 5.1 UTF-8 BOM requirement
  assert.equal(wpfRaw[0], 0xef);
  assert.equal(wpfRaw[1], 0xbb);
  assert.equal(wpfRaw[2], 0xbf);

  // Native C++20 theme table: 6 comic presets with exact --bl-shell hexes and 2.5 DIP ink borders
  const expectedNativeComicShells = [
    ["kairos:light", "0xFFF2F5F9u"],
    ["kairos:mocha", "0xFF131720u"],
    ["pandora:light", "0xFFF5ECDAu"],
    ["pandora:mocha", "0xFF1A1F27u"],
    ["echo3:light", "0xFFEDF4FAu"],
    ["echo3:mocha", "0xFF0E1028u"]
  ];
  for (const [id, shellHex] of expectedNativeComicShells) {
    assert.match(
      nativeThemes,
      new RegExp(`"${id}"[^;]*?true,\\s*\\n\\s*${shellHex}[\\s\\S]*?\\n\\s*2\\.5\\s*\\n\\s*\\}`, "s"),
      `Native theme ${id} must set isComic=true, shellBg=${shellHex}, and borderThick=2.5`
    );
  }
  for (const nonComicId of ["macaron:light", "sakura:mocha", "unit00:light", "candy:light", "classic:mocha"]) {
    assert.match(
      nativeThemes,
      new RegExp(`"${nonComicId}"[^\\n]*false\\s*,`),
      `Non-comic native theme ${nonComicId} must remain isComic=false`
    );
  }

  assert.match(nativeThemes, /ThemeDef::ComicShellInkBorder\(\)/);
  assert.match(nativeThemes, /ThemeDef::ComicStripeColorA\(\)/);
  assert.match(nativeThemes, /ThemeDef::ComicStripeColorB\(\)/);

  // Native D2D renderer: 45deg chamfer geometry, clipped hazard bar, diamond shield beacon, segmented HUD bars
  assert.match(nativeRenderer, /BuildChamferedGeometry\(/);
  assert.match(nativeRenderer, /DrawComicHazardStripe\(/);
  assert.match(nativeRenderer, /DrawDiamond\(/);
  assert.match(nativeRenderer, /Source Han Sans CN/);

  // WPF fallback: chamfered shell & shadow visuals, sharp 3px comic button templates, diamond beacon, Source Han Sans CN
  assert.match(wpfPs1, /BuildChamferGeometry\(/);
  assert.match(wpfPs1, /SetComicShadow\(/);
  assert.match(wpfPs1, /SetComicAppearance\(/);
  assert.match(wpfPs1, /x:Key="ComicMicroBtn"/);
  assert.match(wpfPs1, /x:Key="ComicIconBtn"/);
  assert.match(wpfPs1, /x:Key="ComicActionBtn"/);
  assert.match(wpfPs1, /PillComicDiamond/);
  assert.match(wpfPs1, /#FFF2F5F9/i);
  assert.match(wpfPs1, /#FF131720/i);
  assert.match(wpfPs1, /#FFF5ECDA/i);
  assert.match(wpfPs1, /#FF1A1F27/i);
  assert.match(wpfPs1, /#FFEDF4FA/i);
  assert.match(wpfPs1, /#FF0E1028/i);
  assert.match(wpfPs1, /Source Han Sans CN/);

  // Open-source font hard compliance across Dashboard CSS, Native C++, and WPF script
  const stylesCss = fs.readFileSync(STYLES_PATH, "utf8");
  for (const [label, content] of [
    ["styles.css", stylesCss],
    ["themes.cpp", nativeThemes],
    ["renderer.cpp", nativeRenderer],
    ["popout-island-win.ps1", wpfPs1]
  ]) {
    for (const re of FORBIDDEN_FONT_REGEXES) {
      assert.equal(re.test(content), false, `${label} must not reference forbidden commercial/system font ${re}`);
    }
  }
});

test("3. Dashboard CSS matches preview.html + borderlands-ui.css 1:1 card layering (outer 5px hatch shadow, solid 3-tier surfaces, full 72%x85% halftone & 18x3px KPI bars)", () => {
  const css = fs.readFileSync(STYLES_PATH, "utf8");

  // 1) ECHO scanlines remain at z-index: 4, and full-strength --bl-halftone-opacity (0.13 light / 0.11 mocha) & --bl-hatch-line stay intact
  assert.match(
    css,
    /:not\(\[data-popout="1"\]\)\s*body::after\s*\{[^}]*z-index:\s*4;[^}]*var\(--bl-scanline\)/s,
    "ECHO horizontal scanlines must remain at z-index: 4"
  );
  assert.match(css, /--bl-halftone-opacity:\s*0\.13;/);
  assert.match(css, /--bl-halftone-opacity:\s*0\.11;/);

  // 2) Cross-hatch drop shadow stays strictly outside card interiors (.ctx-overview-box::after replaced by 6px Ben-Day halftone; .band::after clipped to outer 5px L-overhang with no isolation:isolate)
  assert.equal(
    /\.ctx-overview-box::after[\s\S]{0,160}repeating-linear-gradient\(-45deg/.test(css),
    false,
    ".ctx-overview-box::after must never render interior -45deg cross-hatch stripes"
  );
  const bandBlock = css.match(/:not\(\[data-popout="1"\]\)\s*\.band:not\(\.band-context-first\)\s*\{([^}]*)\}/s);
  assert.ok(bandBlock, "Missing .band:not(.band-context-first) rule");
  assert.equal(/isolation\s*:\s*isolate/.test(bandBlock[1]), false, ".band:not(.band-context-first) must not trap ::after with isolation:isolate");
  assert.match(bandBlock[1], /background-color:\s*var\(--bg-panel\);/);
  assert.match(
    css,
    /\.band:not\(\.band-context-first\)::after,[\s\S]*?\.star-banner::after\s*\{[^}]*calc\(100%\s*-\s*5px\)\s*9px,\s*100%\s*14px,/s,
    ".band::after must clip strictly to the 45deg-chamfered 5px outer bottom-right overhang"
  );

  // 3) Both .ctx-overview-box::after and details.accordion-band > .accordion-body::before carry full 72%x85% 6px graduated Ben-Day halftone over opaque --bg-panel
  assert.match(
    css,
    /\.ctx-overview-box::after,\s*:is\([^)]+\):not\(\[data-popout="1"\]\)\s*details\.accordion-band\s*>\s*\.accordion-body::before\s*\{[^}]*width:\s*72%;[^}]*height:\s*85%;[^}]*6px 6px/s,
    "Both main overview card and accordion bodies must render 72%x85% 6px graduated Ben-Day halftone corner dots"
  );

  // 4) 1:1 3-tier solid interior hierarchy: .ctx-spotlight-box (--bg-inset + 5px left edge) + .kpi-strip (10px gap) + .kpi-cell (--bg-subtle + 18x3px ::before accent bar)
  assert.match(
    css,
    /:not\(\[data-popout="1"\]\)\s*\.ctx-spotlight-box\s*\{[^}]*background-color:\s*var\(--bg-inset\);[^}]*border-left:\s*5px solid var\(--edge-ctx\);/s
  );
  assert.match(
    css,
    /:not\(\[data-popout="1"\]\)\s*\.kpi-strip\s*\{[^}]*background:\s*transparent;[^}]*gap:\s*10px;/s
  );
  assert.match(
    css,
    /:not\(\[data-popout="1"\]\)\s*\.kpi-cell\s*\{[^}]*background:\s*var\(--bg-subtle\);[^}]*border:\s*1\.5px solid var\(--border-strong\);[^}]*box-shadow:\s*inset 0 0 0 1px var\(--border\);/s
  );
  assert.match(
    css,
    /:not\(\[data-popout="1"\]\)\s*\.kpi-cell::before\s*\{[^}]*width:\s*18px;[^}]*height:\s*3px;/s
  );

  // 5) Light-mode hero numerals & comic-inked secondary buttons match borderlands-ui.css L546 & L637 & L720
  assert.match(
    css,
    /\[data-theme="light"\]\s*\.ctx-hero-tokens,\s*:is\([^)]+\)\[data-theme="light"\]\s*\.ctx-hero-pct\s*\{\s*color:\s*var\(--accent\);\s*\}/s
  );
  assert.match(
    css,
    /\.btn-secondary,[\s\S]*?\.appearance-mode-btn\.is-active\s*\{[^}]*-webkit-text-stroke:\s*2\.2px var\(--bl-ink-stroke\);[^}]*text-shadow:\s*1\.4px 1\.4px 0 var\(--bl-ink-stroke\);/s
  );
});
