import type { HandoffBriefDTO, UILocale } from '../generated/api-contract';

export const HANDOFF_GREETING_STORAGE_KEY = 'agy-dart-handoff-greeting';
export const HANDOFF_GREETING_MODES = ['baby', 'partner', 'wingman', 'none', 'custom'] as const;
export type HandoffGreetingMode = (typeof HANDOFF_GREETING_MODES)[number];
export const HANDOFF_GREETING_CUSTOM_MAX_CHARS = 24;

export interface HandoffGreetingPref {
  mode: HandoffGreetingMode;
  custom: string;
}

const HANDOFF_GREETING_PRESETS: Record<'baby' | 'partner' | 'wingman', { zh: string; en: string }> = {
  baby: { zh: '宝宝', en: 'Sweetie' },
  partner: { zh: '伙伴', en: 'Partner' },
  wingman: { zh: '战友', en: 'Wingman' },
};

const EDGE_PUNCT_RE = /^[\s,，、:：!！?？。.\-—~～]+|[\s,，、:：!！?？。.\-—~～]+$/g;

const SECRET_RULES: ReadonlyArray<{ re: RegExp; replacement: string }> = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED:ANTHROPIC_KEY]' },
  { re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED:OPENAI_KEY]' },
  { re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g, replacement: '[REDACTED:STRIPE_KEY]' },
  { re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g, replacement: '[REDACTED:GITHUB_TOKEN]' },
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, replacement: '[REDACTED:GOOGLE_API_KEY]' },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED:AWS_ACCESS_KEY]' },
  { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, replacement: '[REDACTED:SLACK_TOKEN]' },
  { re: /\bhf_[A-Za-z0-9]{25,}\b/g, replacement: '[REDACTED:HF_TOKEN]' },
  { re: /\bnpm_[A-Za-z0-9]{30,}\b/g, replacement: '[REDACTED:NPM_TOKEN]' },
  { re: /\bpypi-[A-Za-z0-9_-]{30,}\b/g, replacement: '[REDACTED:PYPI_TOKEN]' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: '[REDACTED:JWT]' },
];

export function sanitizeHandoffGreetingCustom(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/["'`「」『』<>]/g, '')
    .replace(/\s+/g, ' ')
    .replace(EDGE_PUNCT_RE, '');
  if (!cleaned) return '';
  return Array.from(cleaned)
    .slice(0, HANDOFF_GREETING_CUSTOM_MAX_CHARS)
    .join('')
    .replace(EDGE_PUNCT_RE, '');
}

export function normalizeHandoffGreetingPref(raw: unknown): HandoffGreetingPref {
  const defaults: HandoffGreetingPref = { mode: 'baby', custom: '' };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return defaults;
      try {
        return normalizeHandoffGreetingPref(JSON.parse(trimmed));
      } catch {
        const lower = trimmed.toLowerCase();
        if ((HANDOFF_GREETING_MODES as readonly string[]).includes(lower)) {
          return { mode: lower as HandoffGreetingMode, custom: '' };
        }
        return defaults;
      }
    }
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const rawMode = typeof obj.mode === 'string' ? obj.mode.trim().toLowerCase() : '';
  const mode = (HANDOFF_GREETING_MODES as readonly string[]).includes(rawMode)
    ? (rawMode as HandoffGreetingMode)
    : 'baby';
  const custom = typeof obj.custom === 'string' ? sanitizeHandoffGreetingCustom(obj.custom) : '';
  return { mode, custom };
}

export function readStoredHandoffGreetingPref(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): HandoffGreetingPref {
  try {
    const raw = storage?.getItem(HANDOFF_GREETING_STORAGE_KEY);
    if (raw) return normalizeHandoffGreetingPref(raw);
  } catch {
    // ignore storage failures
  }
  return { mode: 'baby', custom: '' };
}

export function persistHandoffGreetingPref(
  pref: HandoffGreetingPref,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): HandoffGreetingPref {
  const norm = normalizeHandoffGreetingPref(pref);
  try {
    storage?.setItem(HANDOFF_GREETING_STORAGE_KEY, JSON.stringify(norm));
  } catch {
    // ignore storage failures
  }
  return norm;
}

export function resolveHandoffGreetingText(pref: HandoffGreetingPref, lang: UILocale): string {
  const norm = normalizeHandoffGreetingPref(pref);
  if (norm.mode === 'none') return '';
  if (norm.mode === 'custom') return norm.custom;
  const preset = HANDOFF_GREETING_PRESETS[norm.mode];
  return lang === 'zh' ? preset.zh : preset.en;
}

function redactDisplayAnchor(val: string): string {
  let out = val;
  for (const rule of SECRET_RULES) {
    out = out.replace(rule.re, rule.replacement);
  }
  return out;
}

function wrapInlineCode(text: string): string {
  const s = text.replace(/[\r\n]+/g, ' ').trim();
  const runs = s.match(/`+/g) ?? [];
  const maxRun = runs.reduce((m, r) => Math.max(m, r.length), 0);
  const delim = '`'.repeat(maxRun + 1);
  const needsPad =
    s.startsWith('`') || s.endsWith('`') || (s.startsWith(' ') && s.endsWith(' ') && s.trim().length > 0);
  return needsPad ? `${delim} ${s} ${delim}` : `${delim}${s}${delim}`;
}

export function buildSemanticHandoffPrompt(
  brief: HandoffBriefDTO,
  lang: UILocale,
  greetingPref: HandoffGreetingPref
): string {
  const isZh = lang === 'zh';
  const greeting = resolveHandoffGreetingText(greetingPref, lang);
  const anchors: string[] = [];

  if (brief.sessionId) {
    const cleanId = redactDisplayAnchor(brief.sessionId);
    anchors.push(isZh ? `- 检查点 Session：${wrapInlineCode(cleanId)}` : `- Checkpoint Session: ${wrapInlineCode(cleanId)}`);
  }
  if (brief.workspace) {
    anchors.push(isZh ? `- 工作区：${wrapInlineCode(brief.workspace)}` : `- Workspace: ${wrapInlineCode(brief.workspace)}`);
  }
  if (brief.branch) {
    anchors.push(isZh ? `- Git 分支：${wrapInlineCode(brief.branch)}` : `- Git Branch: ${wrapInlineCode(brief.branch)}`);
  }
  if (brief.checkpoint?.modifiedFiles?.length) {
    const files = brief.checkpoint.modifiedFiles.slice(0, 12).map((f) => wrapInlineCode(redactDisplayAnchor(f))).join(', ');
    anchors.push(
      isZh
        ? `- 本轮已改文件（${brief.checkpoint.modifiedFileCount} 个）：${files}`
        : `- Modified Files (${brief.checkpoint.modifiedFileCount}): ${files}`
    );
  }
  if (brief.recentSources?.length) {
    const srcList = brief.recentSources.slice(0, 6).map((s) => `${wrapInlineCode(s.id)} (${s.label})`).join(', ');
    anchors.push(isZh ? `- 索引句柄：${srcList}` : `- FTS5 Handles: ${srcList}`);
  }
  if (brief.openTasks?.length) {
    anchors.push(
      isZh
        ? `- 待办任务：${brief.openTasks.slice(0, 5).join('；')}`
        : `- Next Open Tasks: ${brief.openTasks.slice(0, 5).join('; ')}`
    );
  }

  const header = isZh
    ? greeting
      ? `${greeting}，请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），第一句直接以「${greeting}，」开头，保留下方事实锚点。`
      : '请为新窗口写一份可直接使用的 Markdown 交接单，控制在 800 字以内。仅输出交接单正文（不要寒暄或解释），保留下方事实锚点。'
    : greeting
      ? `${greeting}, please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, starting the first sentence with "${greeting},", and preserve the factual anchors below.`
      : 'Please write a ready-to-use Markdown handoff brief for a fresh window in under 800 words. Output only the brief itself, and preserve the factual anchors below.';

  if (anchors.length === 0) return header;
  const sectionLabel = isZh ? '事实锚点与恢复指令：' : 'Factual Anchors & Resume Commands:';
  return `${header}\n\n${sectionLabel}\n${anchors.join('\n')}`;
}

export function buildCompactCommand(brief: HandoffBriefDTO, lang: UILocale): string {
  const parts: string[] = [];
  if (brief.branch) parts.push(`branch=${brief.branch}`);
  if (brief.checkpoint?.modifiedFiles?.length) {
    parts.push(`files=${brief.checkpoint.modifiedFiles.slice(0, 6).join(',')}`);
  }
  if (brief.checkpoint?.lastTest && !brief.checkpoint.lastTest.ok) {
    parts.push(`failingTest=${brief.checkpoint.lastTest.command}`);
  }
  if (brief.checkpoint?.lastBuild && !brief.checkpoint.lastBuild.ok) {
    parts.push(`failingBuild=${brief.checkpoint.lastBuild.command}`);
  }
  if (brief.sessionId) {
    parts.push(`ctx_resume(${brief.sessionId})`);
  }
  const suffix = parts.length > 0 ? ` [${parts.join(' | ')}]` : '';
  return lang === 'zh'
    ? `/compact 保留红线约束、已改文件、失败报错与待办，压缩后使用 ctx_resume 恢复${suffix}`
    : `/compact preserve constraints, modified files, failing checks & open tasks, then recover via ctx_resume${suffix}`;
}
