#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

#include "json.h"

namespace island {

struct ThemeDef {
  const char* key;
  const char* palette;
  const char* theme;
  bool isMocha;
  bool isComic;

  uint32_t shellBg;
  uint32_t shellBorder;
  uint32_t shadowColor;
  double shadowOpacity;

  uint32_t heroBg;
  uint32_t heroBorderOk;
  uint32_t heroBorderWarn;
  uint32_t heroBorderCrit;

  uint32_t textPrimary;
  uint32_t textMuted;
  uint32_t divider;

  uint32_t trackBg;
  uint32_t trackBorder;

  uint32_t tickNormal;
  uint32_t tickWarn;
  uint32_t tickCrit;

  uint32_t fillOk1;
  uint32_t fillOk2;
  uint32_t fillWarn1;
  uint32_t fillWarn2;
  uint32_t fillCrit1;
  uint32_t fillCrit2;

  uint32_t okColor;
  uint32_t okBg;
  uint32_t okBorder;

  uint32_t warnColor;
  uint32_t warnBg;
  uint32_t warnBorder;

  uint32_t critColor;
  uint32_t critBg;
  uint32_t critBorder;

  uint32_t accentBg;
  uint32_t accentFg;
  uint32_t accentBorder;

  uint32_t chipOnBg;
  uint32_t chipOnFg;
  uint32_t chipOnBorder;

  uint32_t chipLockBg;
  uint32_t chipLockFg;
  uint32_t chipLockBorder;

  uint32_t keepOnBg;
  uint32_t keepOnFg;
  uint32_t keepOnBorder;

  uint32_t keepOffBg;
  uint32_t keepOffFg;
  uint32_t keepOffBorder;

  uint32_t iconBg;
  uint32_t iconFg;
  uint32_t iconBorder;

  uint32_t secBtnBg;
  uint32_t secBtnFg;
  uint32_t secBtnBorder;

  uint32_t ttlOk;
  uint32_t ttlWarn;
  uint32_t ttlCrit;

  uint32_t ttlBarOk;
  uint32_t ttlBarWarn;
  uint32_t ttlBarCrit;

  double borderThick;

  uint32_t ComicInkColor() const;
  uint32_t ComicShellInkBorder() const;
  uint32_t ComicStripeColorA() const;
  uint32_t ComicStripeColorB() const;
  uint32_t ComicHeroFillColor() const;
  bool HasComicSecondaryShadow() const;
  uint32_t ComicSecondaryShadowColor() const;
};

struct PaletteMenuDef {
  const char* id;
  const wchar_t* zh;
  const wchar_t* en;
  uint32_t fillArgb;
  uint32_t strokeArgb;
};

struct ModeMenuDef {
  const char* id;
  const wchar_t* zh;
  const wchar_t* en;
};

static constexpr size_t kThemeCount = 16;
static constexpr size_t kPaletteCount = 8;
static constexpr size_t kModeCount = 2;

const std::array<ThemeDef, kThemeCount>& GetAllThemes();
const ThemeDef& FindThemeByKey(std::string_view key);
bool HasThemeKey(std::string_view key);

const std::array<PaletteMenuDef, kPaletteCount>& GetPaletteMenuDefs();
const std::array<ModeMenuDef, kModeCount>& GetModeMenuDefs();

std::wstring GetUiText(std::string_view key, bool isZh);
std::wstring FormatCompactTokens(int tok);
std::wstring FormatTtl(int sec);
std::wstring FormatQuotaCountdown(int64_t resetAtMs, int pct, int64_t nowMs, bool isZh);
std::wstring WrapInlineCodeWide(std::wstring_view text);
std::wstring SanitizePromptPlainTextWide(std::wstring_view text);

enum class PromptResolveStatus {
  ServerPrompt = 0,
  LegacyCompatPrompt,
  Unconfirmed,
  InvalidOrMissing
};

struct PromptResolveResult {
  PromptResolveStatus status = PromptResolveStatus::InvalidOrMissing;
  std::wstring text;
};

PromptResolveResult ResolvePromptFromHandoff(
  const JsonValue& snap,
  std::string_view expectedConvId,
  bool isZh);
std::wstring BuildPromptFromHandoff(const JsonValue& snap, bool isZh);

} // namespace island
