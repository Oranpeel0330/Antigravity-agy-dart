import type { UILocale } from '../generated/api-contract';

export type Locale = UILocale;

export const LANG_STORAGE_KEY = 'agy-dart-ui-lang';

export const MESSAGES = {
  en: {
    appTitle: 'agy-dart Context Guard',
    themeModeAuto: 'Auto (System)',
    themeModeLight: 'Light',
    themeModeMocha: 'Mocha Dark',
    paletteMacaron: 'Macaron',
    paletteSakura: 'Sakura Snow',
    paletteUnit00: 'Unit-00',
    paletteKairos: 'Kairos (BL4)',
    palettePandora: 'Pandora (BL2)',
    paletteEcho3: 'ECHO-3 (BL3)',
    paletteCandy: 'Candy Window',
    paletteClassic: 'Classic',
    refreshBtn: 'Refresh',
    refreshingBtn: 'Refreshing…',
    disconnected: 'Disconnected',
    updating: 'Updating...',
    updatedAt: 'Updated {t}',
    errorPrefix: 'Error: {msg}',
    diagConnecting: 'Connecting to agy-dart diagnostics…',
    diagLoading: 'Loading agy-dart diagnostics…',
    diagCancelled: 'Diagnostic request cancelled.',
    diagTitle: 'agy-dart Diagnostics',
    diagStatsTitle: 'agy-dart Context Stats',
    diagHealthTitle: 'agy-dart Runtime Health',
    diagHealthy: 'Healthy',
    diagCheckFailed: 'Check Failed',
  },
  zh: {
    appTitle: 'agy-dart 上下文守护',
    themeModeAuto: '跟随系统',
    themeModeLight: '浅色',
    themeModeMocha: '摩卡暗色',
    paletteMacaron: '马卡龙',
    paletteSakura: '樱雪',
    paletteUnit00: '零号机',
    paletteKairos: '凯洛斯 (BL4)',
    palettePandora: '潘多拉 (BL2)',
    paletteEcho3: 'ECHO-3 (BL3)',
    paletteCandy: '糖果橱窗',
    paletteClassic: '经典',
    refreshBtn: '刷新',
    refreshingBtn: '刷新中…',
    disconnected: '已断开',
    updating: '更新中...',
    updatedAt: '更新于 {t}',
    errorPrefix: '错误：{msg}',
    diagConnecting: '正在连接 agy-dart 诊断…',
    diagLoading: '正在加载 agy-dart 诊断…',
    diagCancelled: '诊断请求已取消。',
    diagTitle: 'agy-dart 诊断',
    diagStatsTitle: 'agy-dart 上下文统计',
    diagHealthTitle: 'agy-dart 运行时健康',
    diagHealthy: '健康',
    diagCheckFailed: '检查异常',
  },
} as const;

export type I18nKey = keyof typeof MESSAGES.en;

// Compile-time key parity enforcement between zh and en dictionaries.
const _enCoversZh: Record<keyof typeof MESSAGES.zh, string> = MESSAGES.en;
const _zhCoversEn: Record<keyof typeof MESSAGES.en, string> = MESSAGES.zh;
void _enCoversZh;
void _zhCoversEn;

export function normalizeLocale(raw: string | null | undefined): Locale | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'zh' || v === 'en') return v;
  return null;
}

export interface DetectLocaleOptions {
  search?: string;
  storage?: Pick<Storage, 'getItem'> | null;
  navigatorLanguage?: string;
}

export function detectInitialLocale(opts: DetectLocaleOptions = {}): Locale {
  try {
    const search =
      opts.search ?? (typeof window !== 'undefined' ? window.location?.search ?? '' : '');
    const params = new URLSearchParams(search);
    const fromQuery = normalizeLocale(params.get('lang'));
    if (fromQuery) return fromQuery;
  } catch {
    // ignore malformed URL query strings
  }

  try {
    const storage =
      opts.storage !== undefined
        ? opts.storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;
    if (storage) {
      const saved = normalizeLocale(storage.getItem(LANG_STORAGE_KEY));
      if (saved) return saved;
    }
  } catch {
    // ignore storage access errors in restricted frames
  }

  try {
    const navLang =
      opts.navigatorLanguage ??
      (typeof navigator !== 'undefined' ? navigator.language ?? '' : '');
    if (navLang.trim().toLowerCase().startsWith('zh')) {
      return 'zh';
    }
  } catch {
    // ignore
  }

  return 'en';
}

export function saveLocale(
  locale: Locale,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): void {
  try {
    storage?.setItem(LANG_STORAGE_KEY, locale);
  } catch {
    // ignore storage access errors
  }
}

export type I18nVars = Record<string, string | number | boolean | null | undefined>;

export function formatMessage(template: string, vars?: I18nVars): string {
  if (!vars) return template;
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v ?? ''));
  }
  return out;
}

export function t(locale: Locale, key: I18nKey, vars?: I18nVars): string {
  const dict = MESSAGES[locale] ?? MESSAGES.en;
  const template = dict[key] ?? MESSAGES.en[key] ?? key;
  return formatMessage(template, vars);
}

export function createTranslator(locale: Locale): (key: I18nKey, vars?: I18nVars) => string {
  return (key, vars) => t(locale, key, vars);
}
