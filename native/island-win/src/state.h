#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>

#include "config.h"
#include "json.h"
#include "themes.h"

namespace island {

enum class FlashButtonId {
  None = 0,
  CopyPrompt,
  CopyBrief,
  CopyCompact
};

struct SingleFlightBoolPersist {
  bool localTouched = false;
  bool inFlight = false;
  std::optional<bool> pendingValue;

  std::optional<bool> RequestPersist(bool val) {
    localTouched = true;
    if (inFlight) {
      pendingValue = val;
      return std::nullopt;
    }
    inFlight = true;
    return val;
  }

  std::optional<bool> CompleteAndNext() {
    inFlight = false;
    if (pendingValue.has_value()) {
      bool next = *pendingValue;
      pendingValue.reset();
      inFlight = true;
      return next;
    }
    return std::nullopt;
  }

  bool HasPendingOrInFlight() const {
    return inFlight || pendingValue.has_value();
  }
};

struct SnapshotApplyOutcome {
  bool applied = false;
  bool topmostChanged = false;
  bool showQuotaChanged = false;
  bool hostOnlyChanged = false;
  bool autoLaunchChanged = false;
  bool themeChanged = false;
  bool langChanged = false;
  bool targetConvChanged = false;
  bool titleChanged = false;
  bool focusRequested = false;
  double nudgeImpulse = 0.0;
};

bool IsValidTargetConvId(std::string_view raw);

struct CopyRequestSpec {
  int opSeq = 0;
  FlashButtonId btn = FlashButtonId::None;
  std::string route = "/api/handoff";
  JsonValue payload;
  int timeoutMs = 12000;
};

struct CopyUiEffect {
  bool hasFlash = false;
  FlashButtonId flashBtn = FlashButtonId::None;
  std::wstring flashText;
  bool isBusyFlash = false;
  bool clearFlash = false;
  bool startDeadlineTimer = false;
  int deadlineMs = 12000;
  bool stopDeadlineTimer = false;
  bool stopCollapseTimer = false;
  bool scheduleCollapseCheck = false;
  int64_t focusHoldMs = 0;
  bool startRequest = false;
  CopyRequestSpec request;
};

struct IslandState;

class CopyActionController {
public:
  using ClipboardWriteFn = std::function<bool(std::wstring_view)>;

  static constexpr int kHandoffTimeoutMs = 12000;
  static constexpr int64_t kFeedbackHoldMs = 1700;

  bool IsPending() const { return pending_; }
  int ActiveOpSeq() const { return pending_ ? activeOpSeq_ : 0; }
  uint64_t TargetEpoch() const { return targetEpoch_; }
  FlashButtonId PendingBtn() const { return pending_ ? activeBtn_ : FlashButtonId::None; }

  CopyUiEffect OnContextChanged(const IslandState& state);
  CopyUiEffect CancelAll();

  CopyUiEffect Trigger(
    FlashButtonId btn,
    const IslandState& state,
    bool hasNetClient,
    const ClipboardWriteFn& writeClipboard);

  CopyUiEffect OnHttpResponse(
    int opSeq,
    const JsonValue* snap,
    const IslandState& state,
    const ClipboardWriteFn& writeClipboard);

  CopyUiEffect OnDeadlineTimeout(
    int opSeq,
    const IslandState& state,
    const ClipboardWriteFn& writeClipboard);

private:
  int nextOpSeq_ = 0;
  uint64_t targetEpoch_ = 1;
  bool pending_ = false;
  int activeOpSeq_ = 0;
  FlashButtonId activeBtn_ = FlashButtonId::None;
  std::string activeConvId_;
  bool activeIsZh_ = true;
  uint64_t activeEpoch_ = 0;
  std::wstring activeCompactFallback_;
};

struct WatchdogPickResult {
  std::string bestId;
  std::string bestTitle;
  std::string activePhase = "IDLE";
};

int64_t NowUtcMs();
double NowMonotonicSec();

struct IslandState {
  bool isDemoMode = false;
  std::string themeKey = "macaron:light";
  std::string lang = "zh";
  bool expanded = false;
  bool peeking = false;
  bool lockedOpen = false;
  bool pillOnly = false;
  bool topmost = true;

  bool autoFollow = true;
  std::string activeConvId;
  std::string activeConvTitle;
  std::string lockedConvId;
  std::string activePhase = "IDLE";
  bool isBusy = false;

  int64_t lastPrefsSeq = -1;
  int64_t lastFocusSeq = -1;

  bool keepaliveOn = false;
  int keepaliveUsed = 0;
  int keepaliveMax = 1;

  bool hasUsage = false;
  int contextTokens = 0;
  int windowTokens = 200000;
  int contextPct = 0;
  std::string watermark = "ok";

  int ttlRem = -1;
  int ttlMax = 300;
  int64_t ttlSyncedAtMs = 0;

  bool quotaAvailable = false;
  bool quotaRefreshing = false;
  bool quotaStale = false;
  int64_t quotaFetchedAt = 0;
  int quota5hPct = -1;
  int64_t quota5hResetAtMs = 0;
  std::string quota5hLevel = "ok";
  int quotaWkPct = -1;
  int64_t quotaWkResetAtMs = 0;
  std::string quotaWkLevel = "ok";

  bool showQuota = true;
  SingleFlightBoolPersist showQuotaPersist;

  bool hostOnly = true;
  bool hostHidden = false;
  bool isDragging = false;
  SingleFlightBoolPersist hostOnlyPersist;

  bool autoLaunch = false;
  SingleFlightBoolPersist autoLaunchPersist;

  int64_t lastQuotaResetTriggerMs = 0;
  bool contextOpen = false;
  int64_t focusHoldUntilMs = 0;

  int consecutiveErrors = 0;
  std::string closeReason = "user";
  int parentDeadStreak = 0;
  bool hasGaugeRendered = false;

  FlashButtonId flashedBtn = FlashButtonId::None;
  std::wstring flashText;

  bool IsZh() const { return lang != "en"; }
  const ThemeDef& CurrentTheme() const { return FindThemeByKey(themeKey); }

  void InitFromConfig(const IslandConfig& cfg, int64_t nowMs);
  void ApplyDemoSeed(int64_t nowMs);

  std::string ResolveTargetConvId() const;
  int ComputeLiveTtl(int64_t nowMs) const;
  bool ShouldShowQuotaRow() const;
  std::wstring SanitizedConvTitle() const;
  bool HasVisibleSubtitle() const;
  std::wstring FormatSubtitleText() const;
  std::wstring FormatConvTipLabel() const;

  void ApplyQuotaJson(const JsonValue* q);
  bool CheckQuotaResetCrossed(int64_t nowMs);
  SnapshotApplyOutcome ApplySnapshotJson(std::string_view rawJson, int64_t nowMs);

  WatchdogPickResult PickConversationFromWatchdog(const JsonValue* wd, const JsonValue* status) const;
  JsonValue BuildLegacyMergedSnapshot(
    const JsonValue* status,
    const WatchdogPickResult& pick,
    const JsonValue* kv) const;
};

} // namespace island
