#include "win32_host.h"

#include <commctrl.h>
#include <windowsx.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace island {

namespace {

constexpr wchar_t kWndClassName[] = L"AgyDartDynamicIslandHostWnd";

constexpr UINT_PTR kTimerAnim = 1;
constexpr UINT_PTR kTimerUiTick = 2;
constexpr UINT_PTR kTimerHiddenLiveness = 3;
constexpr UINT_PTR kTimerExpand = 4;
constexpr UINT_PTR kTimerCollapse = 5;
constexpr UINT_PTR kTimerExpandedGuard = 6;
constexpr UINT_PTR kTimerHostHide = 7;
constexpr UINT_PTR kTimerBtnFeedback = 8;
constexpr UINT_PTR kTimerSmokeExit = 9;
constexpr UINT_PTR kTimerIdleHibernate = 10;
constexpr UINT_PTR kTimerCopyDeadline = 11;

constexpr UINT kCmdModeDynamic = 1001;
constexpr UINT kCmdModePinned = 1002;
constexpr UINT kCmdModePillOnly = 1003;
constexpr UINT kCmdToggleHostOnly = 1004;
constexpr UINT kCmdToggleAutoLaunch = 1005;
constexpr UINT kCmdToggleTopmost = 1006;
constexpr UINT kCmdToggleShowQuota = 1007;
constexpr UINT kCmdToggleLang = 1008;
constexpr UINT kCmdDockCenter = 1009;
constexpr UINT kCmdDockRight = 1010;
constexpr UINT kCmdClose = 1011;
constexpr UINT kCmdPaletteBase = 2000; // 2000..2007
constexpr UINT kCmdModeBase = 2100;    // 2100..2101

std::wstring GetProcessImagePathByPid(DWORD pid) {
  if (pid == 0) return L"";
  HANDLE hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!hProc) return L"";
  wchar_t buf[1024]{};
  DWORD cap = static_cast<DWORD>(std::size(buf));
  std::wstring out;
  if (QueryFullProcessImageNameW(hProc, 0, buf, &cap) && cap > 0) {
    out.assign(buf, cap);
  }
  CloseHandle(hProc);
  return out;
}

UINT QueryDpiCompat(HWND hwnd) {
  using GetDpiForWindowFn = UINT(WINAPI*)(HWND);
  static GetDpiForWindowFn fn = reinterpret_cast<GetDpiForWindowFn>(
    GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetDpiForWindow"));
  if (fn && hwnd) {
    UINT d = fn(hwnd);
    if (d >= 72 && d <= 480) return d;
  }
  HDC dc = GetDC(hwnd);
  UINT d = 96;
  if (dc) {
    int logPixels = GetDeviceCaps(dc, LOGPIXELSX);
    if (logPixels >= 72 && logPixels <= 480) d = static_cast<UINT>(logPixels);
    ReleaseDC(hwnd, dc);
  }
  return d;
}

} // namespace

struct MixedDpiDragState {
  UINT dpi = 96;
  double winLeftDip = 0.0;
  double winTopDip = 0.0;
  bool dragPending = false;
  bool dragMoved = false;
  POINT dragStartScreenPt{};
  double dragStartWinLeftDip = 0.0;
  double dragStartWinTopDip = 0.0;

  int DipToPx(double dip) const {
    return static_cast<int>(std::llround(dip * static_cast<double>(dpi) / 96.0));
  }

  double PxToDip(int px) const {
    return static_cast<double>(px) * 96.0 / static_cast<double>(dpi);
  }
};

inline void BeginMixedDpiDrag(MixedDpiDragState& s, POINT cursorScreenPt, const RECT* currentWinRect) {
  if (currentWinRect) {
    s.winLeftDip = s.PxToDip(currentWinRect->left);
    s.winTopDip = s.PxToDip(currentWinRect->top);
  }
  s.dragPending = true;
  s.dragMoved = false;
  s.dragStartScreenPt = cursorScreenPt;
  s.dragStartWinLeftDip = s.winLeftDip;
  s.dragStartWinTopDip = s.winTopDip;
}

inline bool StepMixedDpiDragMove(MixedDpiDragState& s, POINT cursorScreenPt, POINT& outTargetPx) {
  if (!s.dragPending) return false;
  const int dxPx = cursorScreenPt.x - s.dragStartScreenPt.x;
  const int dyPx = cursorScreenPt.y - s.dragStartScreenPt.y;
  const double dxDip = s.PxToDip(dxPx);
  const double dyDip = s.PxToDip(dyPx);
  if (!s.dragMoved && (std::abs(dxDip) > 3.0 || std::abs(dyDip) > 3.0)) {
    s.dragMoved = true;
  }
  if (!s.dragMoved) return false;
  const int startPxX = s.DipToPx(s.dragStartWinLeftDip);
  const int startPxY = s.DipToPx(s.dragStartWinTopDip);
  outTargetPx.x = startPxX + dxPx;
  outTargetPx.y = startPxY + dyPx;
  s.winLeftDip = s.PxToDip(outTargetPx.x);
  s.winTopDip = s.PxToDip(outTargetPx.y);
  return true;
}

inline bool ApplyMixedDpiChange(MixedDpiDragState& s, UINT newDpi, const RECT* suggested) {
  if (newDpi < 72 || newDpi > 480 || newDpi == s.dpi) return false;
  const UINT oldDpi = s.dpi;
  const double oldWinLeftPx = s.winLeftDip * static_cast<double>(oldDpi) / 96.0;
  const double oldWinTopPx = s.winTopDip * static_cast<double>(oldDpi) / 96.0;
  const double oldDragStartLeftPx = s.dragStartWinLeftDip * static_cast<double>(oldDpi) / 96.0;
  const double oldDragStartTopPx = s.dragStartWinTopDip * static_cast<double>(oldDpi) / 96.0;
  s.dpi = newDpi;

  if (s.dragPending && s.dragMoved) {
    // Keep active drag anchored in physical screen pixels across mixed-DPI monitor boundaries
    // so WM_DPICHANGED never applies old-DPI origin in new-DPI space or teleports the island.
    s.winLeftDip = oldWinLeftPx * 96.0 / static_cast<double>(s.dpi);
    s.winTopDip = oldWinTopPx * 96.0 / static_cast<double>(s.dpi);
    s.dragStartWinLeftDip = oldDragStartLeftPx * 96.0 / static_cast<double>(s.dpi);
    s.dragStartWinTopDip = oldDragStartTopPx * 96.0 / static_cast<double>(s.dpi);
  } else {
    if (suggested) {
      s.winLeftDip = s.PxToDip(suggested->left);
      s.winTopDip = s.PxToDip(suggested->top);
    } else {
      s.winLeftDip = oldWinLeftPx * 96.0 / static_cast<double>(s.dpi);
      s.winTopDip = oldWinTopPx * 96.0 / static_cast<double>(s.dpi);
    }
    if (s.dragPending) {
      s.dragStartWinLeftDip = s.winLeftDip;
      s.dragStartWinTopDip = s.winTopDip;
    }
  }
  return true;
}

IslandHost* IslandHost::s_activeHost = nullptr;
std::atomic<bool> IslandHost::s_fgNotifyQueued{false};

IslandHost::IslandHost(const IslandConfig& cfg) : cfg_(cfg) {
  state_.InitFromConfig(cfg_, NowUtcMs());
}

IslandHost::~IslandHost() {
  ShutdownAll();
}

bool IslandHost::IsProcessAlive(uint32_t pid) {
  if (pid <= 1) return true;
  HANDLE hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (hProc) {
    DWORD exitCode = 0;
    BOOL ok = GetExitCodeProcess(hProc, &exitCode);
    CloseHandle(hProc);
    if (!ok) return true;
    return exitCode == STILL_ACTIVE;
  }
  DWORD err = GetLastError();
  if (err == ERROR_ACCESS_DENIED) return true;
  if (err == ERROR_INVALID_PARAMETER) return false;
  return true;
}

UINT IslandHost::QueryWindowDpi(HWND hwnd) const {
  return QueryDpiCompat(hwnd);
}

int IslandHost::DipToPx(double dip) const {
  return static_cast<int>(std::llround(dip * static_cast<double>(dpi_) / 96.0));
}

double IslandHost::PxToDip(int px) const {
  return static_cast<double>(px) * 96.0 / static_cast<double>(dpi_);
}

IslandHost::WorkAreaDip IslandHost::GetWorkAreaDip() const {
  WorkAreaDip wa{};
  HMONITOR mon = hwnd_ ? MonitorFromWindow(hwnd_, MONITOR_DEFAULTTONEAREST)
                       : MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (mon && GetMonitorInfoW(mon, &mi)) {
    wa.left = PxToDip(mi.rcWork.left);
    wa.top = PxToDip(mi.rcWork.top);
    wa.right = PxToDip(mi.rcWork.right);
    wa.bottom = PxToDip(mi.rcWork.bottom);
    if (wa.Width() > 200.0 && wa.Height() > 150.0) {
      return wa;
    }
  }
  RECT rc{};
  if (SystemParametersInfoW(SPI_GETWORKAREA, 0, &rc, 0)) {
    wa.left = PxToDip(rc.left);
    wa.top = PxToDip(rc.top);
    wa.right = PxToDip(rc.right);
    wa.bottom = PxToDip(rc.bottom);
  }
  return wa;
}

void IslandHost::EnsureAnimTimer() {
  if (!hwnd_ || closed_ || state_.hostHidden) return;
  if (!spring_.NeedsAnimationLoop()) {
    StopAnimTimer();
    return;
  }
  bool pulseOnly = spring_.IsPulseOnlyActive();
  UINT interval = pulseOnly ? 62u : 15u;
  if (!animTimerActive_ || animTimerPulseMode_ != pulseOnly) {
    if (!animTimerActive_) {
      spring_.ResetClock(NowMonotonicSec());
    }
    SetTimer(hwnd_, kTimerAnim, interval, nullptr);
    animTimerActive_ = true;
    animTimerPulseMode_ = pulseOnly;
  }
}

void IslandHost::StopAnimTimer() {
  if (animTimerActive_ && hwnd_) {
    KillTimer(hwnd_, kTimerAnim);
  }
  animTimerActive_ = false;
  animTimerPulseMode_ = false;
  if (!state_.expanded && !spring_.IsAnySpringActive()) {
    if (renderer_.StageDipHeight() > IslandRenderer::kCompactPillStageH) {
      RenderAndPresent(); // shrink surface back to compact pill height if just finished collapsing
    }
    ScheduleIdleHibernate();
  }
}

void IslandHost::StartCollapseTimer() {
  if (!hwnd_ || closed_ || collapseTimerActive_) return;
  SetTimer(hwnd_, kTimerCollapse, 260, nullptr);
  collapseTimerActive_ = true;
}

void IslandHost::StopCollapseTimer() {
  if (collapseTimerActive_ && hwnd_) {
    KillTimer(hwnd_, kTimerCollapse);
  }
  collapseTimerActive_ = false;
}

void IslandHost::StartHostHideTimer() {
  if (!hwnd_ || closed_ || hostHideTimerActive_) return;
  SetTimer(hwnd_, kTimerHostHide, 90, nullptr);
  hostHideTimerActive_ = true;
}

void IslandHost::StopHostHideTimer() {
  if (hostHideTimerActive_ && hwnd_) {
    KillTimer(hwnd_, kTimerHostHide);
  }
  hostHideTimerActive_ = false;
}

void IslandHost::SyncUiTickTimerState() {
  if (!hwnd_ || closed_) return;
  if (state_.hostHidden) {
    if (uiTickActive_) {
      KillTimer(hwnd_, kTimerUiTick);
      uiTickActive_ = false;
    }
    if (!hiddenLivenessActive_) {
      SetTimer(hwnd_, kTimerHiddenLiveness, 5000, nullptr);
      hiddenLivenessActive_ = true;
    }
  } else {
    if (hiddenLivenessActive_) {
      KillTimer(hwnd_, kTimerHiddenLiveness);
      hiddenLivenessActive_ = false;
    }
    if (!uiTickActive_) {
      SetTimer(hwnd_, kTimerUiTick, 1000, nullptr);
      uiTickActive_ = true;
    }
  }
}

int IslandHost::ActiveSurfaceHeightDip() const {
  if (state_.expanded || spring_.TargetExpanded() || spring_.Frame().shellH > 42.0) {
    return stageDipH_;
  }
  return IslandRenderer::kCompactPillStageH;
}

void IslandHost::ScheduleIdleHibernate() {
  if (!hwnd_ || closed_) return;
  if (!state_.expanded && !spring_.IsAnySpringActive()) {
    SetTimer(hwnd_, kTimerIdleHibernate, 1500, nullptr);
  }
}

void IslandHost::CancelIdleHibernate() {
  if (hwnd_) {
    KillTimer(hwnd_, kTimerIdleHibernate);
  }
}

void IslandHost::RenderAndPresent() {
  if (!hwnd_ || closed_) return;
  CancelIdleHibernate();
  int surfH = ActiveSurfaceHeightDip();
  if (!renderer_.EnsureSurface(stageDipW_, surfH, dpi_)) return;
  if (renderer_.RenderFrame(state_, spring_.Frame(), NowUtcMs(), hoveredId_, pressedId_)) {
    renderer_.PresentToLayeredWindow(hwnd_, DipToPx(winLeftDip_), DipToPx(winTopDip_));
  }
  if (!state_.expanded && !spring_.IsAnySpringActive()) {
    ScheduleIdleHibernate();
  }
}

void IslandHost::RecalibrateCardHeight(bool skipRetarget) {
  LayoutMetrics m = renderer_.ComputeLayoutMetrics(state_);
  double prevCardH = spring_.CardH();
  int neededWinH = static_cast<int>(std::ceil(m.minWinH));
  if (neededWinH > stageDipH_) {
    stageDipH_ = neededWinH;
  }
  spring_.SetDimensions(SpringEngine::kPillW, SpringEngine::kPillH, SpringEngine::kCardW, m.cardH);
  if (!skipRetarget && state_.expanded && std::abs(m.cardH - prevCardH) >= 0.5) {
    spring_.SetExpanded(true);
    EnsureAnimTimer();
  }
}

void IslandHost::UpdateGaugeTargets(bool snapGauge) {
  if (state_.hostHidden && !snapGauge) return;

  int64_t nowMs = NowUtcMs();
  int liveTtl = state_.ComputeLiveTtl(nowMs);
  double ttlRatio = (liveTtl > 0 && state_.ttlMax > 0)
    ? std::clamp(static_cast<double>(liveTtl) / static_cast<double>(state_.ttlMax), 0.0, 1.0)
    : 0.0;

  int pct = std::clamp(state_.contextPct, 0, 100);
  double pillTubeW = renderer_.LastPillTubeInnerW();
  double pillTargetW = state_.hasUsage
    ? std::max(4.0, std::round(pillTubeW * static_cast<double>(pct) / 100.0))
    : 4.0;

  bool doSnap = snapGauge || !state_.hasGaugeRendered;
  bool includeExpanded = (state_.expanded && !state_.hostHidden);
  if (includeExpanded) {
    LayoutMetrics m = renderer_.ComputeLayoutMetrics(state_);
    double heroTargetW = state_.hasUsage
      ? std::max(8.0, std::round(m.heroTubeInnerW * static_cast<double>(pct) / 100.0))
      : 6.0;
    double ttlTargetW = (liveTtl > 0)
      ? std::max(4.0, std::round(m.ttlTrackInnerW * ttlRatio))
      : 0.0;
    spring_.SetGaugeTargets(pillTargetW, heroTargetW, ttlTargetW, doSnap, true);
  } else {
    spring_.SetGaugeTargets(pillTargetW, 0.0, 0.0, doSnap, false);
  }
  state_.hasGaugeRendered = true;
  if (spring_.NeedsAnimationLoop()) {
    EnsureAnimTimer();
  }
}

void IslandHost::PositionWindow(std::string_view pos, bool animate) {
  WorkAreaDip wa = GetWorkAreaDip();
  double tx = 0.0;
  double ty = 0.0;
  if (pos == "top-right") {
    tx = std::max(wa.left, wa.right - static_cast<double>(stageDipW_) - 6.0);
    ty = wa.top + 4.0;
  } else {
    tx = wa.left + ((wa.Width() - static_cast<double>(stageDipW_)) * 0.5);
    ty = wa.top + 2.0;
  }
  if (!animate) {
    winLeftDip_ = tx;
    winTopDip_ = ty;
    spring_.SnapWindowTo(tx, ty, tx, ty, false);
    if (hwnd_) {
      SetWindowPos(hwnd_, nullptr, DipToPx(winLeftDip_), DipToPx(winTopDip_), 0, 0,
                   SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
  } else {
    spring_.SnapWindowTo(winLeftDip_, winTopDip_, tx, ty, true);
    EnsureAnimTimer();
  }
}

void IslandHost::TryMagneticEdgeSnap() {
  WorkAreaDip wa = GetWorkAreaDip();
  double topDist = std::abs(winTopDip_ - (wa.top + 2.0));
  if (topDist > 54.0) return;
  double centerLeft = wa.left + ((wa.Width() - static_cast<double>(stageDipW_)) * 0.5);
  double rightLeft = std::max(wa.left, wa.right - static_cast<double>(stageDipW_) - 6.0);
  if (std::abs(winLeftDip_ - centerLeft) <= 76.0) {
    spring_.SnapWindowTo(winLeftDip_, winTopDip_, centerLeft, wa.top + 2.0, true);
    EnsureAnimTimer();
  } else if (std::abs(winLeftDip_ - rightLeft) <= 76.0) {
    spring_.SnapWindowTo(winLeftDip_, winTopDip_, rightLeft, wa.top + 4.0, true);
    EnsureAnimTimer();
  }
}

bool IslandHost::TestPointerInsideShell() const {
  if (!hwnd_ || state_.hostHidden || !IsWindowVisible(hwnd_)) return false;
  POINT pt{};
  if (!GetCursorPos(&pt)) return false;
  ScreenToClient(hwnd_, &pt);
  return spring_.IsLocalPointInside(PxToDip(pt.x), PxToDip(pt.y), 8.0);
}

void IslandHost::ScheduleCollapseIfPointerOutside() {
  if (!state_.expanded || state_.lockedOpen || state_.contextOpen || copyCtrl_.IsPending()) return;
  if (NowUtcMs() < state_.focusHoldUntilMs) return;
  if (!TestPointerInsideShell()) {
    StartCollapseTimer();
  }
}

void IslandHost::SetIslandExpanded(bool expand) {
  if (expand && state_.pillOnly && !state_.lockedOpen) return;
  if (state_.expanded == expand) return;

  ClearTooltip();
  state_.expanded = expand;
  state_.peeking = false;
  if (!expand) {
    hoveredId_ = HitId::None;
    state_.focusHoldUntilMs = 0;
    StopCollapseTimer();
    if (expandedGuardActive_) {
      KillTimer(hwnd_, kTimerExpandedGuard);
      expandedGuardActive_ = false;
    }
  } else {
    if (!state_.lockedOpen && !expandedGuardActive_) {
      SetTimer(hwnd_, kTimerExpandedGuard, 120, nullptr);
      expandedGuardActive_ = true;
    }
    UpdateGaugeTargets(true);
    RecalibrateCardHeight(true);
  }
  spring_.SetExpanded(expand);
  EnsureAnimTimer();
  RenderAndPresent();
  if (expand) {
    RefreshHoverAndTooltip();
  }
}

bool IslandHost::IsHostForegroundActive() const {
  HWND fg = GetForegroundWindow();
  if (!fg) return false;
  if (hwnd_ && fg == hwnd_) return true;
  DWORD pid = 0;
  GetWindowThreadProcessId(fg, &pid);
  if (pid == 0) return false;
  if (pid == GetCurrentProcessId()) return true;
  if (IsIconic(fg)) return false;
  std::wstring imgPath = GetProcessImagePathByPid(pid);
  return IsHostProcessImagePath(imgPath);
}

void CALLBACK IslandHost::StaticWinEventProc(
    HWINEVENTHOOK, DWORD, HWND, LONG, LONG, DWORD, DWORD) {
  IslandHost* host = s_activeHost;
  if (!host || !host->hwnd_ || host->closed_) return;
  bool expected = false;
  if (s_fgNotifyQueued.compare_exchange_strong(expected, true)) {
    PostMessageW(host->hwnd_, kWmAppHostFgChanged, 0, 0);
  }
}

void IslandHost::AttachForegroundWatcher() {
  DetachForegroundWatcher();
  DWORD flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
  fgHook_ = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, nullptr, StaticWinEventProc, 0, 0, flags);
  minHook_ = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, nullptr, StaticWinEventProc, 0, 0, flags);
}

void IslandHost::DetachForegroundWatcher() {
  if (fgHook_) {
    UnhookWinEvent(fgHook_);
    fgHook_ = nullptr;
  }
  if (minHook_) {
    UnhookWinEvent(minHook_);
    minHook_ = nullptr;
  }
  s_fgNotifyQueued.store(false);
}

void IslandHost::HideIslandForBackground() {
  if (state_.isDemoMode || !state_.hostOnly || state_.contextOpen || state_.isDragging) return;
  if (IsHostForegroundActive()) return;

  KillTimer(hwnd_, kTimerExpand);
  StopCollapseTimer();
  hoveredId_ = HitId::None;
  ClearTooltip();
  if (state_.peeking) {
    state_.peeking = false;
    spring_.SetPeek(false);
  }
  if (state_.expanded && !state_.lockedOpen) {
    SetIslandExpanded(false);
    spring_.SnapShell(false);
  }
  spring_.SetBusyPulse(false);
  spring_.PauseGaugeSprings();
  StopAnimTimer();
  CancelIdleHibernate();
  renderer_.HibernateD2D();
  state_.hostHidden = true;
  SyncUiTickTimerState();
  ShowWindow(hwnd_, SW_HIDE);
}

void IslandHost::SyncHostVisibility(bool immediate) {
  if (state_.isDemoMode) {
    StopHostHideTimer();
    state_.hostHidden = false;
    SyncUiTickTimerState();
    return;
  }
  if (!state_.hostOnly) {
    StopHostHideTimer();
    bool wantTop = state_.topmost;
    HWND insertAfter = wantTop ? HWND_TOPMOST : HWND_NOTOPMOST;
    if (state_.hostHidden) {
      state_.hostHidden = false;
      ShowWindow(hwnd_, SW_SHOWNA);
      SetWindowPos(hwnd_, insertAfter, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      appliedTopmost_ = wantTop;
      SyncUiTickTimerState();
      UpdateGaugeTargets(true);
      spring_.SetBusyPulse(state_.isBusy);
      RenderAndPresent();
      EnsureAnimTimer();
    } else if (appliedTopmost_ != wantTop) {
      SetWindowPos(hwnd_, insertAfter, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      appliedTopmost_ = wantTop;
    }
    return;
  }

  bool hostActive = state_.contextOpen || state_.isDragging || IsHostForegroundActive();
  if (hostActive) {
    StopHostHideTimer();
    if (state_.hostHidden) {
      state_.hostHidden = false;
      ShowWindow(hwnd_, SW_SHOWNA);
      SetWindowPos(hwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      appliedTopmost_ = true;
      SyncUiTickTimerState();
      UpdateGaugeTargets(true);
      spring_.SetBusyPulse(state_.isBusy);
      RenderAndPresent();
      EnsureAnimTimer();
    } else if (!appliedTopmost_) {
      SetWindowPos(hwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      appliedTopmost_ = true;
    }
  } else {
    if (state_.hostHidden) return;
    if (immediate) {
      StopHostHideTimer();
      HideIslandForBackground();
    } else {
      StartHostHideTimer();
    }
  }
}

bool IslandHost::TestParentProcessLiveness() {
  if (!state_.isDemoMode && cfg_.parentPid > 1) {
    if (!IsProcessAlive(cfg_.parentPid)) {
      state_.parentDeadStreak++;
      if (state_.parentDeadStreak >= 2) {
        state_.closeReason = "parent_gone";
        DestroyWindow(hwnd_);
        return false;
      }
    } else {
      state_.parentDeadStreak = 0;
    }
  }
  return true;
}

void IslandHost::PostApiAsync(
    std::string route,
    const JsonValue& payload,
    std::function<void(const JsonValue*)> cb,
    int timeoutMs) {
  if (state_.isDemoMode || !net_) {
    if (cb) cb(nullptr);
    return;
  }
  std::string body = SerializeJson(payload);
  if (cb) {
    int reqId = ++nextPostId_;
    pendingPosts_[reqId] = PendingPost{std::move(cb)};
    net_->PostJsonTaggedAsync(reqId, std::move(route), std::move(body), timeoutMs);
  } else {
    net_->PostJsonTaggedAsync(0, std::move(route), std::move(body), timeoutMs);
  }
}

void IslandHost::FlushShowQuotaPersist() {
  if (state_.isDemoMode) return;
  auto next = state_.showQuotaPersist.CompleteAndNext();
  if (!next.has_value()) return;
  JsonValue body = JsonValue::MakeObject();
  body.Set("action", JsonValue::MakeString("setShowQuota"));
  body.Set("enabled", JsonValue::MakeBool(*next));
  PostApiAsync("/api/popout", body, [this](const JsonValue*) {
    FlushShowQuotaPersist();
  });
}

void IslandHost::SetIslandShowQuota(bool enabled, bool persist) {
  bool changed = (state_.showQuota != enabled);
  state_.showQuota = enabled;
  RecalibrateCardHeight();
  if (persist && !state_.isDemoMode) {
    auto immediate = state_.showQuotaPersist.RequestPersist(enabled);
    if (immediate.has_value()) {
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setShowQuota"));
      body.Set("enabled", JsonValue::MakeBool(*immediate));
      PostApiAsync("/api/popout", body, [this](const JsonValue*) {
        FlushShowQuotaPersist();
      });
    }
  }
  if (changed && !state_.hostHidden) {
    spring_.PulseNudge(70.0);
    EnsureAnimTimer();
  }
  RenderAndPresent();
}

void IslandHost::FlushHostOnlyPersist() {
  if (state_.isDemoMode) return;
  auto next = state_.hostOnlyPersist.CompleteAndNext();
  if (!next.has_value()) return;
  JsonValue body = JsonValue::MakeObject();
  body.Set("action", JsonValue::MakeString("setHostOnly"));
  body.Set("enabled", JsonValue::MakeBool(*next));
  PostApiAsync("/api/popout", body, [this](const JsonValue*) {
    FlushHostOnlyPersist();
  });
}

void IslandHost::SetIslandHostOnly(bool enabled, bool persist) {
  bool changed = (state_.hostOnly != enabled);
  state_.hostOnly = enabled;
  SyncHostVisibility(true);
  if (persist && !state_.isDemoMode) {
    auto immediate = state_.hostOnlyPersist.RequestPersist(enabled);
    if (immediate.has_value()) {
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setHostOnly"));
      body.Set("enabled", JsonValue::MakeBool(*immediate));
      PostApiAsync("/api/popout", body, [this](const JsonValue*) {
        FlushHostOnlyPersist();
      });
    }
  }
  if (changed && !state_.hostHidden) {
    spring_.PulseNudge(70.0);
    EnsureAnimTimer();
  }
  RenderAndPresent();
}

void IslandHost::FlushAutoLaunchPersist() {
  if (state_.isDemoMode) return;
  auto next = state_.autoLaunchPersist.CompleteAndNext();
  if (!next.has_value()) return;
  JsonValue body = JsonValue::MakeObject();
  body.Set("action", JsonValue::MakeString("setAutoLaunch"));
  body.Set("enabled", JsonValue::MakeBool(*next));
  PostApiAsync("/api/popout", body, [this](const JsonValue* snap) {
    if (state_.autoLaunchPersist.pendingValue.has_value()) {
      FlushAutoLaunchPersist();
    } else {
      state_.autoLaunchPersist.inFlight = false;
      if (snap && snap->IsObject() &&
          snap->Get("ok") && snap->Get("ok")->AsBool(false) &&
          snap->Get("autoLaunch") && snap->Get("autoLaunch")->IsBool()) {
        state_.autoLaunch = snap->Get("autoLaunch")->AsBool(state_.autoLaunch);
      }
    }
  });
}

void IslandHost::SetIslandAutoLaunch(bool enabled, bool persist) {
  bool changed = (state_.autoLaunch != enabled);
  state_.autoLaunch = enabled;
  if (persist && !state_.isDemoMode) {
    auto immediate = state_.autoLaunchPersist.RequestPersist(enabled);
    if (immediate.has_value()) {
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setAutoLaunch"));
      body.Set("enabled", JsonValue::MakeBool(*immediate));
      PostApiAsync("/api/popout", body, [this](const JsonValue* snap) {
        if (state_.autoLaunchPersist.pendingValue.has_value()) {
          FlushAutoLaunchPersist();
        } else {
          state_.autoLaunchPersist.inFlight = false;
          if (snap && snap->IsObject() &&
              snap->Get("ok") && snap->Get("ok")->AsBool(false) &&
              snap->Get("autoLaunch") && snap->Get("autoLaunch")->IsBool()) {
            state_.autoLaunch = snap->Get("autoLaunch")->AsBool(state_.autoLaunch);
          }
        }
      });
    }
  }
  if (changed && !state_.hostHidden) {
    spring_.PulseNudge(60.0);
    EnsureAnimTimer();
  }
}

void IslandHost::SelectIslandPalette(std::string_view paletteId) {
  const ThemeDef& cur = state_.CurrentTheme();
  std::string mode = cur.isMocha ? "mocha" : "light";
  std::string nextKey = std::string(paletteId) + ":" + mode;
  if (!HasThemeKey(nextKey)) return;
  state_.themeKey = nextKey;
  RecalibrateCardHeight();
  RenderAndPresent();
  JsonValue body = JsonValue::MakeObject();
  body.Set("action", JsonValue::MakeString("setTheme"));
  body.Set("theme", JsonValue::MakeString(mode));
  body.Set("palette", JsonValue::MakeString(std::string(paletteId)));
  PostApiAsync("/api/popout", body);
}

void IslandHost::SelectIslandMode(std::string_view modeId) {
  std::string safeMode = (modeId == "mocha") ? "mocha" : "light";
  const ThemeDef& cur = state_.CurrentTheme();
  std::string pal = cur.palette;
  std::string nextKey = pal + ":" + safeMode;
  if (!HasThemeKey(nextKey)) return;
  state_.themeKey = nextKey;
  RecalibrateCardHeight();
  RenderAndPresent();
  JsonValue body = JsonValue::MakeObject();
  body.Set("action", JsonValue::MakeString("setTheme"));
  body.Set("theme", JsonValue::MakeString(safeMode));
  body.Set("palette", JsonValue::MakeString(pal));
  PostApiAsync("/api/popout", body);
}

void IslandHost::RequestQuotaRefreshAsync(std::string_view reason) {
  if (state_.isDemoMode || !net_ || state_.quotaRefreshing) return;
  std::string reqReason = (reason == "reset_crossed") ? "reset_crossed" : "manual";
  state_.quotaRefreshing = true;
  RenderAndPresent();
  JsonValue body = JsonValue::MakeObject();
  body.Set("refresh", JsonValue::MakeBool(true));
  body.Set("reason", JsonValue::MakeString(reqReason));
  PostApiAsync("/api/quota", body, [this](const JsonValue* res) {
    state_.quotaRefreshing = false;
    if (res && res->IsObject() && res->Get("ok") && res->Get("ok")->AsBool(false) && res->Has("quota")) {
      state_.ApplyQuotaJson(res->Get("quota"));
      RecalibrateCardHeight();
    }
    RenderAndPresent();
  }, 18000);
}

void IslandHost::PollLegacyTelemetryAsync() {
  if (state_.isDemoMode || !net_) return;
  int gen = ++legacyPollGen_;
  JsonValue step1Body = JsonValue::MakeObject();
  step1Body.Set("action", JsonValue::MakeString("status"));
  PostApiAsync("/api/popout", step1Body, [this, gen](const JsonValue* status) {
    if (gen != legacyPollGen_) return;
    if (!status || !status->IsObject() || !status->Get("ok") || !status->Get("ok")->AsBool(false)) {
      HandleNetError();
      return;
    }
    JsonValue statusCopy = *status;
    JsonValue wdBody = JsonValue::MakeObject();
    wdBody.Set("scope", JsonValue::MakeString("conversation"));
    std::string curTarget = state_.ResolveTargetConvId();
    if (!curTarget.empty()) wdBody.Set("conversationId", JsonValue::MakeString(curTarget));

    PostApiAsync("/api/watchdog", wdBody, [this, gen, statusCopy = std::move(statusCopy)](const JsonValue* wd) {
      if (gen != legacyPollGen_) return;
      WatchdogPickResult pick = state_.PickConversationFromWatchdog(wd, &statusCopy);
      JsonValue diagBody = JsonValue::MakeObject();
      diagBody.Set("scope", JsonValue::MakeString("conversation"));
      if (!pick.bestId.empty()) diagBody.Set("conversationId", JsonValue::MakeString(pick.bestId));

      PostApiAsync("/api/cache-diag", diagBody, [this, gen, statusCopy, pick](const JsonValue* kv) {
        if (gen != legacyPollGen_) return;
        JsonValue merged = state_.BuildLegacyMergedSnapshot(&statusCopy, pick, kv);
        std::string mergedJson = SerializeJson(merged);
        SnapshotApplyOutcome oc = state_.ApplySnapshotJson(mergedJson, NowUtcMs());
        if (oc.applied) {
          if (oc.targetConvChanged || oc.langChanged) {
            ApplyCopyUiEffect(copyCtrl_.OnContextChanged(state_));
          }
          if (oc.themeChanged || oc.langChanged || oc.showQuotaChanged) RecalibrateCardHeight();
          if (oc.hostOnlyChanged) SyncHostVisibility(true);
          if (oc.nudgeImpulse > 0.0) spring_.PulseNudge(oc.nudgeImpulse);
          spring_.SetBusyPulse(state_.isBusy && !state_.hostHidden);
          UpdateGaugeTargets(false);
          RenderAndPresent();
          if (oc.targetConvChanged || oc.titleChanged || oc.langChanged || oc.showQuotaChanged) {
            RefreshHoverAndTooltip();
          }
          EnsureAnimTimer();
        }
      });
    });
  });
}

void IslandHost::HandleNetError() {
  state_.consecutiveErrors++;
  if (cfg_.parentPid > 1) {
    if (!IsProcessAlive(cfg_.parentPid)) {
      state_.parentDeadStreak++;
      if (state_.parentDeadStreak >= 2) {
        state_.closeReason = "parent_gone";
        DestroyWindow(hwnd_);
      }
    } else {
      state_.parentDeadStreak = 0;
    }
  } else if (state_.consecutiveErrors >= 12) {
    state_.closeReason = "net_gone";
    DestroyWindow(hwnd_);
  }
}

void IslandHost::HandleNetEvents() {
  if (!net_ || closed_) return;
  std::vector<NetEvent> events = net_->DrainEvents();
  for (const NetEvent& ev : events) {
    if (closed_) break;
    switch (ev.kind) {
      case NetEvent::Kind::Snapshot: {
        bool prevSub = state_.HasVisibleSubtitle();
        bool prevQuota = state_.ShouldShowQuotaRow();
        int64_t nowMs = NowUtcMs();
        SnapshotApplyOutcome oc = state_.ApplySnapshotJson(ev.payload, nowMs);
        if (!oc.applied) break;

        if (oc.targetConvChanged || oc.langChanged) {
          ApplyCopyUiEffect(copyCtrl_.OnContextChanged(state_));
        }

        if (oc.topmostChanged && !state_.hostOnly) {
          SetWindowPos(hwnd_, state_.topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
                       0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
          appliedTopmost_ = state_.topmost;
        }
        if (oc.hostOnlyChanged) {
          SyncHostVisibility(true);
        }
        if (oc.focusRequested) {
          StopHostHideTimer();
          StopCollapseTimer();
          if (state_.hostHidden) {
            state_.hostHidden = false;
            ShowWindow(hwnd_, SW_SHOWNA);
            SyncUiTickTimerState();
          }
          // Non-activating Z-order raise (never steals IDE focus or wakes Windows IME/TSF)
          SetWindowPos(hwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
          bool wantTopmost = (state_.hostOnly || state_.topmost);
          HWND restoreAfter = wantTopmost ? HWND_TOPMOST : HWND_NOTOPMOST;
          if (restoreAfter != HWND_TOPMOST) {
            SetWindowPos(hwnd_, restoreAfter, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
          }
          appliedTopmost_ = wantTopmost;
          state_.focusHoldUntilMs = nowMs + 2500LL;
          SetIslandExpanded(true);
        }
        if (oc.themeChanged || oc.langChanged || oc.showQuotaChanged ||
            prevSub != state_.HasVisibleSubtitle() || prevQuota != state_.ShouldShowQuotaRow()) {
          RecalibrateCardHeight();
        }
        if (oc.nudgeImpulse > 0.0) {
          spring_.PulseNudge(oc.nudgeImpulse);
        }
        spring_.SetBusyPulse(state_.isBusy && !state_.hostHidden);
        UpdateGaugeTargets(oc.langChanged);
        if (state_.CheckQuotaResetCrossed(nowMs)) {
          RequestQuotaRefreshAsync("reset_crossed");
        }
        if (!state_.hostHidden) {
          RenderAndPresent();
          if (oc.targetConvChanged || oc.titleChanged || oc.langChanged || oc.showQuotaChanged ||
              prevSub != state_.HasVisibleSubtitle() || prevQuota != state_.ShouldShowQuotaRow()) {
            RefreshHoverAndTooltip();
          }
          EnsureAnimTimer();
        }
        break;
      }
      case NetEvent::Kind::LegacyFallback:
        PollLegacyTelemetryAsync();
        break;
      case NetEvent::Kind::Error:
        HandleNetError();
        break;
      case NetEvent::Kind::PostResult: {
        auto it = pendingPosts_.find(ev.reqId);
        if (it != pendingPosts_.end()) {
          auto cb = std::move(it->second.cb);
          pendingPosts_.erase(it);
          JsonValue parsed;
          const JsonValue* arg = nullptr;
          if (ev.ok && !ev.payload.empty() && ParseJson(ev.payload, parsed)) {
            arg = &parsed;
          }
          if (cb) cb(arg);
        }
        break;
      }
    }
  }
}

void IslandHost::ApplyCopyUiEffect(const CopyUiEffect& eff) {
  if (!hwnd_ || closed_) return;
  if (eff.stopDeadlineTimer) {
    KillTimer(hwnd_, kTimerCopyDeadline);
    copyDeadlineOpSeq_ = 0;
  }
  if (eff.stopCollapseTimer) {
    StopCollapseTimer();
  }
  bool needRender = false;
  if (eff.clearFlash) {
    KillTimer(hwnd_, kTimerBtnFeedback);
    if (state_.flashedBtn != FlashButtonId::None || !state_.flashText.empty()) {
      state_.flashedBtn = FlashButtonId::None;
      state_.flashText.clear();
      needRender = true;
    }
  }
  if (eff.hasFlash) {
    state_.flashedBtn = eff.flashBtn;
    state_.flashText = eff.flashText;
    if (eff.isBusyFlash) {
      KillTimer(hwnd_, kTimerBtnFeedback);
    } else {
      SetTimer(hwnd_, kTimerBtnFeedback, 1600, nullptr);
    }
    if (eff.focusHoldMs > 0) {
      int64_t nextHold = NowUtcMs() + eff.focusHoldMs;
      if (nextHold > state_.focusHoldUntilMs) {
        state_.focusHoldUntilMs = nextHold;
      }
    }
    needRender = true;
  }
  if (needRender) {
    RenderAndPresent();
  }
  if (eff.startDeadlineTimer && eff.request.opSeq > 0) {
    copyDeadlineOpSeq_ = eff.request.opSeq;
    SetTimer(hwnd_, kTimerCopyDeadline, static_cast<UINT>(std::max(500, eff.deadlineMs)), nullptr);
  }
  if (eff.startRequest) {
    int opSeq = eff.request.opSeq;
    PostApiAsync(
      eff.request.route,
      eff.request.payload,
      [this, opSeq](const JsonValue* snap) {
        if (closed_) return;
        CopyUiEffect resEff = copyCtrl_.OnHttpResponse(
          opSeq,
          snap,
          state_,
          [this](std::wstring_view text) { return CopyTextToClipboard(text); });
        ApplyCopyUiEffect(resEff);
      },
      eff.request.timeoutMs);
  }
  if (eff.scheduleCollapseCheck) {
    ScheduleCollapseIfPointerOutside();
  }
}

void IslandHost::FlashButton(FlashButtonId btn, std::wstring text) {
  state_.flashedBtn = btn;
  state_.flashText = std::move(text);
  SetTimer(hwnd_, kTimerBtnFeedback, 1600, nullptr);
  RenderAndPresent();
}

bool IslandHost::CopyTextToClipboard(std::wstring_view text) const {
  if (text.empty()) return false;
  for (int attempt = 0; attempt < 5; ++attempt) {
    if (OpenClipboard(hwnd_)) {
      EmptyClipboard();
      size_t bytes = (text.size() + 1) * sizeof(wchar_t);
      HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
      bool ok = false;
      if (hMem) {
        void* dst = GlobalLock(hMem);
        if (dst) {
          std::memcpy(dst, text.data(), text.size() * sizeof(wchar_t));
          static_cast<wchar_t*>(dst)[text.size()] = L'\0';
          GlobalUnlock(hMem);
          if (SetClipboardData(CF_UNICODETEXT, hMem)) {
            ok = true;
          } else {
            GlobalFree(hMem);
          }
        } else {
          GlobalFree(hMem);
        }
      }
      CloseClipboard();
      return ok;
    }
    Sleep(10);
  }
  return false;
}

void IslandHost::HandleControlClick(HitId id) {
  switch (id) {
    case HitId::AutoFollowBtn: {
      std::string prevTarget = state_.ResolveTargetConvId();
      if (state_.autoFollow) {
        state_.autoFollow = false;
        state_.lockedConvId = IsValidTargetConvId(state_.activeConvId) ? TrimAscii(state_.activeConvId) : "";
      } else {
        state_.autoFollow = true;
        state_.lockedConvId.clear();
      }
      if (state_.ResolveTargetConvId() != prevTarget) {
        ApplyCopyUiEffect(copyCtrl_.OnContextChanged(state_));
      }
      RenderAndPresent();
      RefreshHoverAndTooltip();
      if (!state_.isDemoMode && net_) {
        net_->UpdateStreamTarget(state_.autoFollow, state_.lockedConvId);
      }
      break;
    }
    case HitId::KeepaliveToggleBtn: {
      state_.keepaliveOn = !state_.keepaliveOn;
      RenderAndPresent();
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setTtlKeepalive"));
      body.Set("enabled", JsonValue::MakeBool(state_.keepaliveOn));
      std::string cid = state_.ResolveTargetConvId();
      if (!cid.empty()) body.Set("conversationId", JsonValue::MakeString(cid));
      PostApiAsync("/api/watchdog/action", body);
      break;
    }
    case HitId::KeepaliveMinusBtn: {
      if (state_.keepaliveMax > 1) {
        state_.keepaliveMax--;
        state_.keepaliveOn = true;
        RenderAndPresent();
        JsonValue body = JsonValue::MakeObject();
        body.Set("action", JsonValue::MakeString("setTtlKeepalive"));
        body.Set("maxCount", JsonValue::MakeInt(state_.keepaliveMax));
        std::string cid = state_.ResolveTargetConvId();
        if (!cid.empty()) body.Set("conversationId", JsonValue::MakeString(cid));
        PostApiAsync("/api/watchdog/action", body);
      }
      break;
    }
    case HitId::KeepalivePlusBtn: {
      if (state_.keepaliveMax < 20) {
        state_.keepaliveMax++;
        state_.keepaliveOn = true;
        RenderAndPresent();
        JsonValue body = JsonValue::MakeObject();
        body.Set("action", JsonValue::MakeString("setTtlKeepalive"));
        body.Set("maxCount", JsonValue::MakeInt(state_.keepaliveMax));
        std::string cid = state_.ResolveTargetConvId();
        if (!cid.empty()) body.Set("conversationId", JsonValue::MakeString(cid));
        PostApiAsync("/api/watchdog/action", body);
      }
      break;
    }
    case HitId::QuotaToggleBtn:
      SetIslandShowQuota(!state_.showQuota, true);
      break;
    case HitId::HostOnlyBtn:
      SetIslandHostOnly(!state_.hostOnly, true);
      break;
    case HitId::LockExpandBtn: {
      state_.lockedOpen = !state_.lockedOpen;
      if (state_.lockedOpen) {
        state_.pillOnly = false;
        if (expandedGuardActive_) {
          KillTimer(hwnd_, kTimerExpandedGuard);
          expandedGuardActive_ = false;
        }
      } else {
        if (state_.expanded && !expandedGuardActive_) {
          SetTimer(hwnd_, kTimerExpandedGuard, 120, nullptr);
          expandedGuardActive_ = true;
        }
        ScheduleCollapseIfPointerOutside();
      }
      RenderAndPresent();
      break;
    }
    case HitId::ThemeBtn:
      ShowThemeDropdownMenu();
      break;
    case HitId::RefreshBtn: {
      if (!state_.isDemoMode && net_) {
        net_->FetchSnapshotNowAsync(false);
        if (state_.showQuota && state_.quotaAvailable) {
          RequestQuotaRefreshAsync("manual");
        }
      }
      spring_.PulseNudge(120.0);
      EnsureAnimTimer();
      break;
    }
    case HitId::CloseBtn:
      DestroyWindow(hwnd_);
      break;
    case HitId::QuotaRow: {
      if (!state_.isDemoMode) {
        RequestQuotaRefreshAsync("manual");
      }
      spring_.PulseNudge(90.0);
      EnsureAnimTimer();
      break;
    }
    case HitId::CopyPromptBtn: {
      CopyUiEffect eff = copyCtrl_.Trigger(
        FlashButtonId::CopyPrompt,
        state_,
        net_ != nullptr,
        [this](std::wstring_view text) { return CopyTextToClipboard(text); });
      ApplyCopyUiEffect(eff);
      break;
    }
    case HitId::CopyBriefBtn: {
      CopyUiEffect eff = copyCtrl_.Trigger(
        FlashButtonId::CopyBrief,
        state_,
        net_ != nullptr,
        [this](std::wstring_view text) { return CopyTextToClipboard(text); });
      ApplyCopyUiEffect(eff);
      break;
    }
    case HitId::CopyCompactBtn: {
      CopyUiEffect eff = copyCtrl_.Trigger(
        FlashButtonId::CopyCompact,
        state_,
        net_ != nullptr,
        [this](std::wstring_view text) { return CopyTextToClipboard(text); });
      ApplyCopyUiEffect(eff);
      break;
    }
    default:
      break;
  }
}

void IslandHost::DestroyPaletteBitmaps() {
  for (HBITMAP b : paletteDotBitmaps_) {
    if (b) DeleteObject(b);
  }
  paletteDotBitmaps_.clear();
}

void IslandHost::RebuildPaletteBitmaps() {
  DestroyPaletteBitmaps();
  int px = std::max(10, static_cast<int>(std::llround(10.0 * static_cast<double>(dpi_) / 96.0)));
  const auto& defs = GetPaletteMenuDefs();
  paletteDotBitmaps_.reserve(defs.size());
  for (const auto& d : defs) {
    paletteDotBitmaps_.push_back(renderer_.CreatePaletteDotBitmap(d.fillArgb, d.strokeArgb, px));
  }
}

void IslandHost::PopulateThemeSubmenu(HMENU menu, UINT basePalCmd, UINT baseModeCmd) {
  const ThemeDef& cur = state_.CurrentTheme();
  bool isZh = state_.IsZh();
  const auto& palDefs = GetPaletteMenuDefs();
  if (paletteDotBitmaps_.size() != palDefs.size()) {
    RebuildPaletteBitmaps();
  }

  for (size_t i = 0; i < palDefs.size(); ++i) {
    const auto& p = palDefs[i];
    bool isCur = (std::string_view(cur.palette) == p.id);
    std::wstring label = isZh ? p.zh : p.en;
    if (isCur) {
      label = L"\u2713 " + label;
    }
    MENUITEMINFOW mii{};
    mii.cbSize = sizeof(mii);
    mii.fMask = MIIM_ID | MIIM_STRING | MIIM_STATE | MIIM_BITMAP;
    mii.wID = basePalCmd + static_cast<UINT>(i);
    mii.fState = isCur ? MFS_CHECKED : MFS_UNCHECKED;
    mii.dwTypeData = label.data();
    mii.hbmpItem = (i < paletteDotBitmaps_.size()) ? paletteDotBitmaps_[i] : nullptr;
    InsertMenuItemW(menu, static_cast<UINT>(i), TRUE, &mii);
  }
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  const auto& modeDefs = GetModeMenuDefs();
  for (size_t i = 0; i < modeDefs.size(); ++i) {
    const auto& m = modeDefs[i];
    bool isCur = (std::string_view(cur.theme) == m.id);
    UINT flags = MF_STRING | (isCur ? MF_CHECKED : MF_UNCHECKED);
    AppendMenuW(menu, flags, baseModeCmd + static_cast<UINT>(i), isZh ? m.zh : m.en);
  }
}

void IslandHost::HandleMenuCommand(UINT cmd) {
  if (cmd == 0) return;
  if (cmd >= kCmdPaletteBase && cmd < kCmdPaletteBase + kPaletteCount) {
    SelectIslandPalette(GetPaletteMenuDefs()[cmd - kCmdPaletteBase].id);
    return;
  }
  if (cmd >= kCmdModeBase && cmd < kCmdModeBase + kModeCount) {
    SelectIslandMode(GetModeMenuDefs()[cmd - kCmdModeBase].id);
    return;
  }
  switch (cmd) {
    case kCmdModeDynamic:
      state_.lockedOpen = false;
      state_.pillOnly = false;
      SetIslandExpanded(false);
      RenderAndPresent();
      break;
    case kCmdModePinned:
      state_.lockedOpen = true;
      state_.pillOnly = false;
      SetIslandExpanded(true);
      RenderAndPresent();
      break;
    case kCmdModePillOnly:
      state_.lockedOpen = false;
      state_.pillOnly = true;
      SetIslandExpanded(false);
      RenderAndPresent();
      break;
    case kCmdToggleHostOnly:
      SetIslandHostOnly(!state_.hostOnly, true);
      break;
    case kCmdToggleAutoLaunch:
      SetIslandAutoLaunch(!state_.autoLaunch, true);
      break;
    case kCmdToggleTopmost: {
      state_.topmost = !state_.topmost;
      if (!state_.hostOnly) {
        SetWindowPos(hwnd_, state_.topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
                     0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        appliedTopmost_ = state_.topmost;
      }
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setAlwaysOnTop"));
      body.Set("enabled", JsonValue::MakeBool(state_.topmost));
      PostApiAsync("/api/popout", body);
      break;
    }
    case kCmdToggleShowQuota:
      SetIslandShowQuota(!state_.showQuota, true);
      break;
    case kCmdToggleLang: {
      state_.lang = state_.IsZh() ? "en" : "zh";
      ApplyCopyUiEffect(copyCtrl_.OnContextChanged(state_));
      RecalibrateCardHeight();
      RenderAndPresent();
      RefreshHoverAndTooltip();
      JsonValue body = JsonValue::MakeObject();
      body.Set("action", JsonValue::MakeString("setUiLang"));
      body.Set("lang", JsonValue::MakeString(state_.lang));
      PostApiAsync("/api/watchdog/action", body);
      break;
    }
    case kCmdDockCenter:
      PositionWindow("top-center", true);
      break;
    case kCmdDockRight:
      PositionWindow("top-right", true);
      break;
    case kCmdClose:
      DestroyWindow(hwnd_);
      break;
    default:
      break;
  }
}

void IslandHost::ShowThemeDropdownMenu() {
  if (closed_ || !hwnd_) return;
  HMENU menu = CreatePopupMenu();
  if (!menu) return;
  PopulateThemeSubmenu(menu, kCmdPaletteBase, kCmdModeBase);

  POINT pt{};
  D2D1_RECT_F rc{};
  if (renderer_.GetControlRect(HitId::ThemeBtn, rc)) {
    pt.x = DipToPx(rc.left);
    pt.y = DipToPx(rc.bottom + 4.0);
    ClientToScreen(hwnd_, &pt);
  } else {
    GetCursorPos(&pt);
  }

  state_.contextOpen = true;
  ClearTooltip();
  StopCollapseTimer();
  StopHostHideTimer();
  allowActivation_ = true;
  SetForegroundWindow(hwnd_);
  UINT cmd = static_cast<UINT>(TrackPopupMenuEx(menu, TPM_RETURNCMD | TPM_LEFTALIGN | TPM_TOPALIGN | TPM_RIGHTBUTTON, pt.x, pt.y, hwnd_, nullptr));
  allowActivation_ = false;
  state_.contextOpen = false;
  DestroyMenu(menu);
  if (closed_ || !hwnd_) return;
  PostMessageW(hwnd_, WM_NULL, 0, 0);

  HandleMenuCommand(cmd);
  if (closed_ || !hwnd_) return;
  ScheduleCollapseIfPointerOutside();
  SyncHostVisibility(false);
}

void IslandHost::ShowContextMenu(POINT screenPt) {
  if (closed_ || !hwnd_) return;
  HMENU menu = CreatePopupMenu();
  if (!menu) return;
  bool isZh = state_.IsZh();

  AppendMenuW(menu, MF_STRING | ((!state_.lockedOpen && !state_.pillOnly) ? MF_CHECKED : 0),
              kCmdModeDynamic, isZh ? L"灵动岛模式（悬停展开 / 移开收起）" : L"Dynamic Island (Hover Expand)");
  AppendMenuW(menu, MF_STRING | (state_.lockedOpen ? MF_CHECKED : 0),
              kCmdModePinned, isZh ? L"固定展开卡片（不自动收起）" : L"Pin Expanded Card");
  AppendMenuW(menu, MF_STRING | (state_.pillOnly ? MF_CHECKED : 0),
              kCmdModePillOnly, isZh ? L"仅显示极简胶囊（悬停不展开）" : L"Minimal Pill Only");
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);

  AppendMenuW(menu, MF_STRING | (state_.hostOnly ? MF_CHECKED : 0),
              kCmdToggleHostOnly, GetUiText("menuHostOnly", isZh).c_str());
  AppendMenuW(menu, MF_STRING | (state_.autoLaunch ? MF_CHECKED : 0),
              kCmdToggleAutoLaunch, GetUiText("menuAutoLaunch", isZh).c_str());
  AppendMenuW(menu, MF_STRING | (state_.topmost ? MF_CHECKED : 0),
              kCmdToggleTopmost, isZh ? L"切换置顶显示 (Always on Top)" : L"Toggle Always on Top");
  AppendMenuW(menu, MF_STRING | (state_.showQuota ? MF_CHECKED : 0),
              kCmdToggleShowQuota, GetUiText("menuShowQuota", isZh).c_str());
  AppendMenuW(menu, MF_STRING, kCmdToggleLang, isZh ? L"切换语言：中文 / EN" : L"Language: 中文 / EN");
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);

  HMENU themeSub = CreatePopupMenu();
  if (themeSub) {
    PopulateThemeSubmenu(themeSub, kCmdPaletteBase, kCmdModeBase);
    AppendMenuW(menu, MF_POPUP, reinterpret_cast<UINT_PTR>(themeSub), GetUiText("menuThemeSub", isZh).c_str());
  }

  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(menu, MF_STRING, kCmdDockCenter, isZh ? L"归位：屏幕顶部居中" : L"Dock: Top Center");
  AppendMenuW(menu, MF_STRING, kCmdDockRight, isZh ? L"归位：屏幕右上角" : L"Dock: Top Right");
  AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
  AppendMenuW(menu, MF_STRING, kCmdClose, isZh ? L"关闭灵动岛小窗" : L"Close Companion Island");

  state_.contextOpen = true;
  ClearTooltip();
  StopCollapseTimer();
  StopHostHideTimer();
  allowActivation_ = true;
  SetForegroundWindow(hwnd_);
  UINT cmd = static_cast<UINT>(TrackPopupMenuEx(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, screenPt.x, screenPt.y, hwnd_, nullptr));
  allowActivation_ = false;
  state_.contextOpen = false;
  DestroyMenu(menu);
  if (closed_ || !hwnd_) return;
  PostMessageW(hwnd_, WM_NULL, 0, 0);

  HandleMenuCommand(cmd);
  if (closed_ || !hwnd_) return;
  ScheduleCollapseIfPointerOutside();
  SyncHostVisibility(false);
}

void IslandHost::CreateTooltipWindow(HINSTANCE hInstance) {
  if (tooltipHwnd_ || !hwnd_) return;
  HMODULE hComCtl = LoadLibraryW(L"comctl32.dll");
  if (hComCtl) {
    using InitCCFn = BOOL(WINAPI*)(const INITCOMMONCONTROLSEX*);
    if (auto fn = reinterpret_cast<InitCCFn>(GetProcAddress(hComCtl, "InitCommonControlsEx"))) {
      INITCOMMONCONTROLSEX icc{sizeof(icc), ICC_WIN95_CLASSES};
      fn(&icc);
    }
  }

  tooltipHwnd_ = CreateWindowExW(
    WS_EX_TOPMOST | WS_EX_NOACTIVATE,
    TOOLTIPS_CLASSW,
    nullptr,
    WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP,
    CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT,
    hwnd_,
    nullptr,
    hInstance,
    nullptr);
  if (!tooltipHwnd_) return;

  SetWindowPos(tooltipHwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  SendMessageW(tooltipHwnd_, TTM_SETMAXTIPWIDTH, 0, 340);

  TOOLINFOW ti{};
  ti.cbSize = sizeof(ti);
  ti.uFlags = TTF_IDISHWND | TTF_SUBCLASS;
  ti.hwnd = hwnd_;
  ti.uId = reinterpret_cast<UINT_PTR>(hwnd_);
  ti.lpszText = const_cast<wchar_t*>(L"");
  SendMessageW(tooltipHwnd_, TTM_ADDTOOLW, 0, reinterpret_cast<LPARAM>(&ti));
}

void IslandHost::DestroyTooltipWindow() {
  if (tooltipHwnd_) {
    DestroyWindow(tooltipHwnd_);
    tooltipHwnd_ = nullptr;
  }
}

void IslandHost::ClearTooltip() {
  bool hadAny = (lastTooltipHit_ != HitId::None) || !lastTooltipText_.empty();
  lastTooltipHit_ = HitId::None;
  lastTooltipText_.clear();
  if (!tooltipHwnd_ || !hadAny) return;
  SendMessageW(tooltipHwnd_, TTM_POP, 0, 0);
  TOOLINFOW ti{};
  ti.cbSize = sizeof(ti);
  ti.uFlags = TTF_IDISHWND | TTF_SUBCLASS;
  ti.hwnd = hwnd_;
  ti.uId = reinterpret_cast<UINT_PTR>(hwnd_);
  ti.lpszText = const_cast<wchar_t*>(L"");
  SendMessageW(tooltipHwnd_, TTM_UPDATETIPTEXTW, 0, reinterpret_cast<LPARAM>(&ti));
}

void IslandHost::UpdateTooltip(HitId hit) {
  std::wstring nextText = renderer_.GetTooltipText(hit, state_);
  if (hit == lastTooltipHit_ && nextText == lastTooltipText_) return;
  if (!tooltipHwnd_) {
    if (nextText.empty()) {
      lastTooltipHit_ = hit;
      lastTooltipText_.clear();
      return;
    }
    CreateTooltipWindow(hInstance_);
    if (!tooltipHwnd_) return;
  }
  bool switchingControl = (hit != lastTooltipHit_) && !lastTooltipText_.empty();
  if (switchingControl || nextText.empty()) {
    SendMessageW(tooltipHwnd_, TTM_POP, 0, 0);
  }
  lastTooltipHit_ = hit;
  lastTooltipText_ = std::move(nextText);

  TOOLINFOW ti{};
  ti.cbSize = sizeof(ti);
  ti.uFlags = TTF_IDISHWND | TTF_SUBCLASS;
  ti.hwnd = hwnd_;
  ti.uId = reinterpret_cast<UINT_PTR>(hwnd_);
  ti.lpszText = lastTooltipText_.empty() ? const_cast<wchar_t*>(L"") : lastTooltipText_.data();
  SendMessageW(tooltipHwnd_, TTM_UPDATETIPTEXTW, 0, reinterpret_cast<LPARAM>(&ti));
  if (lastTooltipText_.empty()) {
    SendMessageW(tooltipHwnd_, TTM_POP, 0, 0);
  }
}

void IslandHost::RefreshHoverAndTooltip() {
  if (!hwnd_ || closed_ || state_.hostHidden || !IsWindowVisible(hwnd_)) {
    if (hoveredId_ != HitId::None) hoveredId_ = HitId::None;
    ClearTooltip();
    return;
  }
  POINT pt{};
  if (!GetCursorPos(&pt)) return;
  ScreenToClient(hwnd_, &pt);
  HitId hit = renderer_.HitTest(static_cast<float>(PxToDip(pt.x)), static_cast<float>(PxToDip(pt.y)), spring_.Frame());
  bool changed = (hit != hoveredId_);
  hoveredId_ = hit;
  if (hit == HitId::None) {
    ClearTooltip();
  } else {
    UpdateTooltip(hit);
  }
  if (changed) {
    RenderAndPresent();
  }
}

bool IslandHost::CreateHostWindow(HINSTANCE hInstance) {
  hInstance_ = hInstance;
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.style = CS_DBLCLKS;
  wc.lpfnWndProc = StaticWndProc;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWndClassName;
  RegisterClassExW(&wc);

  bool wantTopmost = state_.hostOnly ? true : state_.topmost;
  DWORD exStyle = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | (wantTopmost ? WS_EX_TOPMOST : 0u);

  hwnd_ = CreateWindowExW(
    exStyle,
    kWndClassName,
    L"agy-dart Companion",
    WS_POPUP,
    0, 0, stageDipW_, stageDipH_,
    nullptr,
    nullptr,
    hInstance,
    this);
  if (!hwnd_) return false;

  dpi_ = QueryWindowDpi(hwnd_);
  return true;
}

LRESULT CALLBACK IslandHost::StaticWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  IslandHost* self = nullptr;
  if (msg == WM_NCCREATE) {
    auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
    self = static_cast<IslandHost*>(cs->lpCreateParams);
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    self->hwnd_ = hwnd;
  } else {
    self = reinterpret_cast<IslandHost*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  }
  if (self) {
    return self->WndProc(hwnd, msg, wParam, lParam);
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

LRESULT IslandHost::WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_MOUSEACTIVATE: {
      if (!allowActivation_) {
        UINT mouseMsg = HIWORD(lParam);
        if (mouseMsg != WM_RBUTTONDOWN && mouseMsg != WM_RBUTTONUP) {
          return MA_NOACTIVATE;
        }
      }
      return MA_ACTIVATE;
    }

    case WM_SETCURSOR: {
      if (LOWORD(lParam) == HTCLIENT) {
        HCURSOR cur = renderer_.IsHandCursorHit(hoveredId_)
          ? LoadCursorW(nullptr, IDC_HAND)
          : LoadCursorW(nullptr, IDC_SIZEALL);
        SetCursor(cur);
        return TRUE;
      }
      break;
    }

    case WM_MOUSEMOVE: {
      if (!trackingMouseLeave_) {
        TRACKMOUSEEVENT tme{sizeof(tme), TME_LEAVE, hwnd, 0};
        TrackMouseEvent(&tme);
        trackingMouseLeave_ = true;
      }

      if (dragPending_) {
        POINT curPt{};
        GetCursorPos(&curPt);
        MixedDpiDragState drag{
          dpi_, winLeftDip_, winTopDip_, dragPending_, dragMoved_,
          dragStartScreenPt_, dragStartWinLeftDip_, dragStartWinTopDip_
        };
        POINT targetPx{};
        if (StepMixedDpiDragMove(drag, curPt, targetPx)) {
          dragMoved_ = drag.dragMoved;
          state_.isDragging = true;
          winLeftDip_ = drag.winLeftDip;
          winTopDip_ = drag.winTopDip;
          spring_.SetWindowPositionImmediate(winLeftDip_, winTopDip_);
          SetWindowPos(hwnd, nullptr, targetPx.x, targetPx.y, 0, 0,
                       SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        return 0;
      }

      int mx = GET_X_LPARAM(lParam);
      int my = GET_Y_LPARAM(lParam);
      float dipX = static_cast<float>(PxToDip(mx));
      float dipY = static_cast<float>(PxToDip(my));
      HitId hit = renderer_.HitTest(dipX, dipY, spring_.Frame());

      bool nowInside = (hit != HitId::None);
      if (nowInside && !pointerInsideShell_) {
        pointerInsideShell_ = true;
        StopCollapseTimer();
        state_.focusHoldUntilMs = 0;
        if (!state_.expanded && !state_.pillOnly) {
          state_.peeking = true;
          spring_.SetPeek(true);
          EnsureAnimTimer();
          SetTimer(hwnd, kTimerExpand, 115, nullptr);
        }
      } else if (!nowInside && pointerInsideShell_) {
        pointerInsideShell_ = false;
        KillTimer(hwnd, kTimerExpand);
        if (!state_.expanded && state_.peeking) {
          state_.peeking = false;
          spring_.SetPeek(false);
          EnsureAnimTimer();
        }
        if (state_.expanded && !state_.lockedOpen && !state_.contextOpen && !copyCtrl_.IsPending()) {
          StartCollapseTimer();
        }
      }

      if (hit != hoveredId_) {
        hoveredId_ = hit;
        UpdateTooltip(hit);
        RenderAndPresent();
      }
      return 0;
    }

    case WM_MOUSELEAVE: {
      trackingMouseLeave_ = false;
      pointerInsideShell_ = false;
      KillTimer(hwnd, kTimerExpand);
      if (!state_.expanded && state_.peeking) {
        state_.peeking = false;
        spring_.SetPeek(false);
        EnsureAnimTimer();
      }
      if (state_.expanded && !state_.lockedOpen && !state_.contextOpen && !copyCtrl_.IsPending()) {
        StartCollapseTimer();
      }
      bool hadHover = (hoveredId_ != HitId::None);
      hoveredId_ = HitId::None;
      ClearTooltip();
      if (hadHover) {
        RenderAndPresent();
      }
      return 0;
    }

    case WM_LBUTTONDBLCLK: {
      int mx = GET_X_LPARAM(lParam);
      int my = GET_Y_LPARAM(lParam);
      HitId hit = renderer_.HitTest(static_cast<float>(PxToDip(mx)), static_cast<float>(PxToDip(my)), spring_.Frame());
      if (hit == HitId::Shell || hit == HitId::Subtitle) {
        KillTimer(hwnd, kTimerExpand);
        StopCollapseTimer();
        state_.lockedOpen = !state_.lockedOpen;
        if (state_.lockedOpen) {
          state_.pillOnly = false;
          if (expandedGuardActive_) {
            KillTimer(hwnd, kTimerExpandedGuard);
            expandedGuardActive_ = false;
          }
          SetIslandExpanded(true);
        } else {
          if (state_.expanded && !expandedGuardActive_) {
            SetTimer(hwnd, kTimerExpandedGuard, 120, nullptr);
            expandedGuardActive_ = true;
          }
          ScheduleCollapseIfPointerOutside();
        }
        RenderAndPresent();
      } else if (hit == HitId::KeepaliveMinusBtn || hit == HitId::KeepalivePlusBtn ||
                 hit == HitId::CopyPromptBtn || hit == HitId::CopyBriefBtn ||
                 hit == HitId::CopyCompactBtn || hit == HitId::RefreshBtn ||
                 hit == HitId::QuotaRow) {
        // Repeatable/action controls honor rapid double-clicks; copy ops coalesce in-flight duplicates
        SetCapture(hwnd);
        pressedId_ = hit;
        RenderAndPresent();
      }
      // Toggle/menu/close controls ignore WM_LBUTTONDBLCLK to prevent accidental double-flip
      return 0;
    }

    case WM_LBUTTONDOWN: {
      int mx = GET_X_LPARAM(lParam);
      int my = GET_Y_LPARAM(lParam);
      HitId hit = renderer_.HitTest(static_cast<float>(PxToDip(mx)), static_cast<float>(PxToDip(my)), spring_.Frame());
      if (hit == HitId::None) return 0;

      SetCapture(hwnd);
      if (hit != HitId::Shell && hit != HitId::Subtitle) {
        pressedId_ = hit;
        RenderAndPresent();
        return 0;
      }

      // Shell / subtitle click/drag
      ClearTooltip();
      KillTimer(hwnd, kTimerExpand);
      StopCollapseTimer();
      if (!state_.expanded && state_.peeking) {
        state_.peeking = false;
        spring_.SetPeek(false);
        EnsureAnimTimer();
      }
      spring_.CancelWindowSnap();
      POINT startPt{};
      GetCursorPos(&startPt);
      RECT winRect{};
      const RECT* curRectPtr = GetWindowRect(hwnd, &winRect) ? &winRect : nullptr;
      MixedDpiDragState drag{
        dpi_, winLeftDip_, winTopDip_, dragPending_, dragMoved_,
        dragStartScreenPt_, dragStartWinLeftDip_, dragStartWinTopDip_
      };
      BeginMixedDpiDrag(drag, startPt, curRectPtr);
      winLeftDip_ = drag.winLeftDip;
      winTopDip_ = drag.winTopDip;
      dragPending_ = drag.dragPending;
      dragMoved_ = drag.dragMoved;
      dragStartScreenPt_ = drag.dragStartScreenPt;
      dragStartWinLeftDip_ = drag.dragStartWinLeftDip;
      dragStartWinTopDip_ = drag.dragStartWinTopDip;
      if (curRectPtr) {
        spring_.SetWindowPositionImmediate(winLeftDip_, winTopDip_);
      }
      return 0;
    }

    case WM_LBUTTONUP: {
      HitId clicked = pressedId_;
      pressedId_ = HitId::None;
      bool wasDragPending = dragPending_;
      bool moved = dragMoved_;
      dragPending_ = false;
      dragMoved_ = false;
      if (wasDragPending) {
        state_.isDragging = false;
      }
      if (GetCapture() == hwnd) {
        ReleaseCapture();
      }
      if (clicked != HitId::None) {
        int mx = GET_X_LPARAM(lParam);
        int my = GET_Y_LPARAM(lParam);
        HitId releaseHit = renderer_.HitTest(static_cast<float>(PxToDip(mx)), static_cast<float>(PxToDip(my)), spring_.Frame());
        RenderAndPresent();
        if (releaseHit == clicked) {
          HandleControlClick(clicked);
        }
        return 0;
      }
      if (wasDragPending) {
        SyncHostVisibility(false);
        if (moved) {
          TryMagneticEdgeSnap();
        }
        if (!moved && !state_.expanded) {
          state_.pillOnly = false;
          SetIslandExpanded(true);
        } else if (state_.expanded) {
          ScheduleCollapseIfPointerOutside();
        }
        return 0;
      }
      return 0;
    }

    case WM_CAPTURECHANGED: {
      if (dragPending_) {
        dragPending_ = false;
        dragMoved_ = false;
        state_.isDragging = false;
        SyncHostVisibility(false);
      }
      if (pressedId_ != HitId::None) {
        pressedId_ = HitId::None;
        RenderAndPresent();
      }
      return 0;
    }

    case WM_RBUTTONUP: {
      int mx = GET_X_LPARAM(lParam);
      int my = GET_Y_LPARAM(lParam);
      HitId hit = renderer_.HitTest(static_cast<float>(PxToDip(mx)), static_cast<float>(PxToDip(my)), spring_.Frame());
      if (hit != HitId::None) {
        POINT pt{mx, my};
        ClientToScreen(hwnd, &pt);
        ShowContextMenu(pt);
      }
      return 0;
    }

    case WM_ACTIVATE: {
      if (LOWORD(wParam) == WA_INACTIVE) {
        KillTimer(hwnd, kTimerExpand);
        if (!state_.expanded && state_.peeking) {
          state_.peeking = false;
          spring_.SetPeek(false);
          EnsureAnimTimer();
        }
        ScheduleCollapseIfPointerOutside();
      }
      return 0;
    }

    case WM_DPICHANGED: {
      UINT newDpi = HIWORD(wParam);
      MixedDpiDragState drag{
        dpi_, winLeftDip_, winTopDip_, dragPending_, dragMoved_,
        dragStartScreenPt_, dragStartWinLeftDip_, dragStartWinTopDip_
      };
      const RECT* suggested = reinterpret_cast<const RECT*>(lParam);
      if (ApplyMixedDpiChange(drag, newDpi, suggested)) {
        dpi_ = drag.dpi;
        winLeftDip_ = drag.winLeftDip;
        winTopDip_ = drag.winTopDip;
        dragStartWinLeftDip_ = drag.dragStartWinLeftDip;
        dragStartWinTopDip_ = drag.dragStartWinTopDip;
        spring_.SetWindowPositionImmediate(winLeftDip_, winTopDip_);
        RebuildPaletteBitmaps();
        renderer_.EnsureSurface(stageDipW_, ActiveSurfaceHeightDip(), dpi_);
        RenderAndPresent();
      }
      return 0;
    }

    case WM_TIMER: {
      switch (wParam) {
        case kTimerAnim: {
          SpringStepResult step = spring_.Step(NowMonotonicSec());
          if (step.windowMoved) {
            winLeftDip_ = spring_.Frame().winLeft;
            winTopDip_ = spring_.Frame().winTop;
            if (!step.visualChanged) {
              SetWindowPos(hwnd, nullptr, DipToPx(winLeftDip_), DipToPx(winTopDip_), 0, 0,
                           SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
          }
          if (step.visualChanged) {
            const MorphFrame& mf = spring_.Frame();
            bool canFastHalo =
              step.pulseOnlyMode && !step.windowMoved &&
              !state_.expanded && mf.pillOpacity >= 0.995 && mf.expOpacity <= 0.005 &&
              renderer_.CanRenderBusyHaloOnly(stageDipW_, IslandRenderer::kCompactPillStageH, dpi_);
            if (canFastHalo) {
              if (renderer_.RenderBusyHaloOnly(state_, mf)) {
                renderer_.PresentToLayeredWindow(hwnd_, DipToPx(winLeftDip_), DipToPx(winTopDip_));
              }
            } else {
              RenderAndPresent();
            }
          }
          if (!step.stillActive) {
            StopAnimTimer();
            if (state_.expanded) {
              RefreshHoverAndTooltip();
            }
          } else if (step.pulseOnlyMode != animTimerPulseMode_) {
            EnsureAnimTimer();
            if (step.pulseOnlyMode && !state_.expanded) {
              ScheduleIdleHibernate();
            }
          }
          return 0;
        }
        case kTimerUiTick: {
          if (!TestParentProcessLiveness()) return 0;
          if (state_.hostHidden) {
            SyncUiTickTimerState();
            return 0;
          }
          if (state_.isDemoMode && state_.ttlRem > 0) {
            state_.ttlRem--;
            if (state_.ttlRem <= 0) state_.ttlRem = state_.ttlMax;
          }
          int64_t nowMs = NowUtcMs();
          int liveTtl = state_.ComputeLiveTtl(nowMs);
          bool ttlChanged = (liveTtl != lastRenderedLiveTtl_);
          if (ttlChanged) {
            lastRenderedLiveTtl_ = liveTtl;
            UpdateGaugeTargets(false);
          }
          bool quotaTick = state_.expanded && state_.ShouldShowQuotaRow();
          if (quotaTick) {
            if (state_.CheckQuotaResetCrossed(nowMs)) {
              RequestQuotaRefreshAsync("reset_crossed");
            }
          }
          if (ttlChanged || quotaTick) {
            RenderAndPresent();
          }
          ScheduleCollapseIfPointerOutside();
          SyncHostVisibility(false);
          return 0;
        }
        case kTimerHiddenLiveness: {
          if (!TestParentProcessLiveness()) return 0;
          SyncHostVisibility(false);
          if (!state_.hostHidden) {
            SyncUiTickTimerState();
          }
          return 0;
        }
        case kTimerExpand: {
          KillTimer(hwnd, kTimerExpand);
          if (TestPointerInsideShell() && !state_.pillOnly) {
            SetIslandExpanded(true);
          } else if (state_.peeking && !state_.expanded) {
            state_.peeking = false;
            spring_.SetPeek(false);
            EnsureAnimTimer();
          }
          return 0;
        }
        case kTimerCollapse: {
          StopCollapseTimer();
          if (!state_.lockedOpen && !state_.contextOpen && !copyCtrl_.IsPending() && !TestPointerInsideShell()) {
            SetIslandExpanded(false);
          }
          return 0;
        }
        case kTimerExpandedGuard: {
          if (!state_.expanded || state_.lockedOpen) {
            KillTimer(hwnd, kTimerExpandedGuard);
            expandedGuardActive_ = false;
            return 0;
          }
          ScheduleCollapseIfPointerOutside();
          return 0;
        }
        case kTimerHostHide: {
          StopHostHideTimer();
          HideIslandForBackground();
          return 0;
        }
        case kTimerBtnFeedback: {
          KillTimer(hwnd, kTimerBtnFeedback);
          if (!copyCtrl_.IsPending()) {
            state_.flashedBtn = FlashButtonId::None;
            state_.flashText.clear();
            RenderAndPresent();
            ScheduleCollapseIfPointerOutside();
          }
          return 0;
        }
        case kTimerCopyDeadline: {
          KillTimer(hwnd, kTimerCopyDeadline);
          int opSeq = copyDeadlineOpSeq_;
          copyDeadlineOpSeq_ = 0;
          CopyUiEffect eff = copyCtrl_.OnDeadlineTimeout(
            opSeq,
            state_,
            [this](std::wstring_view text) { return CopyTextToClipboard(text); });
          ApplyCopyUiEffect(eff);
          return 0;
        }
        case kTimerSmokeExit: {
          KillTimer(hwnd, kTimerSmokeExit);
          PostMessageW(hwnd, WM_CLOSE, 0, 0);
          return 0;
        }
        case kTimerIdleHibernate: {
          KillTimer(hwnd, kTimerIdleHibernate);
          if (!state_.expanded && !spring_.IsAnySpringActive()) {
            renderer_.HibernateD2D();
          }
          return 0;
        }
        default:
          break;
      }
      return 0;
    }

    case kWmAppNetEvent:
      HandleNetEvents();
      return 0;

    case kWmAppHostFgChanged:
      s_fgNotifyQueued.store(false);
      SyncHostVisibility(false);
      return 0;

    case WM_CLOSE:
      DestroyWindow(hwnd);
      return 0;

    case WM_DESTROY:
      ShutdownAll(true);
      PostQuitMessage(0);
      return 0;

    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void IslandHost::ShutdownAll(bool fromWmDestroy) {
  if (closed_) return;
  closed_ = true;
  copyCtrl_.CancelAll();
  copyDeadlineOpSeq_ = 0;
  pendingPosts_.clear();
  if (s_activeHost == this) {
    s_activeHost = nullptr;
  }
  DetachForegroundWatcher();
  if (hwnd_) {
    for (UINT_PTR id = kTimerAnim; id <= kTimerCopyDeadline; ++id) {
      KillTimer(hwnd_, id);
    }
  }
  animTimerActive_ = false;
  uiTickActive_ = false;
  hiddenLivenessActive_ = false;
  expandedGuardActive_ = false;
  collapseTimerActive_ = false;
  hostHideTimerActive_ = false;
  if (net_) {
    net_->Stop();
    net_.reset();
  }
  DestroyTooltipWindow();
  DestroyPaletteBitmaps();
  renderer_.Shutdown();
  if (hwnd_) {
    HWND h = hwnd_;
    hwnd_ = nullptr;
    SetWindowLongPtrW(h, GWLP_USERDATA, 0);
    if (!fromWmDestroy && IsWindow(h)) {
      DestroyWindow(h);
    }
  }
}

int IslandHost::Run(HINSTANCE hInstance) {
  if (!renderer_.Initialize()) {
    CrashLog::Log("Host.Init", "Direct2D/DirectWrite/WIC initialization failed");
    return 1;
  }
  if (!CreateHostWindow(hInstance)) {
    CrashLog::Log("Host.Init", "CreateWindowExW failed");
    return 1;
  }

  s_activeHost = this;

  // Start in compact pill surface (410x68 DIP) for ultra-low Working Set & Private Bytes
  spring_.SnapShell(false);
  PositionWindow(cfg_.dockPosition, false);

  // Render once to calibrate PillTubeInnerW, snap gauges, then present first frame
  if (!renderer_.EnsureSurface(stageDipW_, IslandRenderer::kCompactPillStageH, dpi_)) {
    CrashLog::Log("Host.Init", "EnsureSurface failed");
    ShutdownAll(false);
    return 1;
  }
  UpdateGaugeTargets(true);
  RenderAndPresent();
  UpdateGaugeTargets(true);
  RenderAndPresent();

  // Defeat STARTF_USESHOWWINDOW=SW_HIDE from Node windowsHide:true
  bool wantTopmost = state_.hostOnly ? true : state_.topmost;
  appliedTopmost_ = wantTopmost;
  HWND insertAfter = wantTopmost ? HWND_TOPMOST : HWND_NOTOPMOST;
  SetWindowPos(
    hwnd_,
    insertAfter,
    DipToPx(winLeftDip_),
    DipToPx(winTopDip_),
    renderer_.PixelWidth(),
    renderer_.PixelHeight(),
    SWP_SHOWWINDOW | SWP_NOACTIVATE);
  if (!IsWindowVisible(hwnd_)) {
    ShowWindow(hwnd_, SW_SHOWNA);
  }

  if (!state_.isDemoMode) {
    AttachForegroundWatcher();
    SyncHostVisibility(true);
    net_ = std::make_unique<NetClient>(cfg_.apiHost, cfg_.apiPort, cfg_.apiToken, hwnd_);
    net_->StartStream(state_.autoFollow, state_.lockedConvId);
  } else {
    spring_.SetBusyPulse(state_.isBusy);
    EnsureAnimTimer();
    if (cfg_.smokeExitMs > 0) {
      SetTimer(hwnd_, kTimerSmokeExit, static_cast<UINT>(cfg_.smokeExitMs), nullptr);
    }
  }

  SyncUiTickTimerState();

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }

  if (state_.closeReason == "parent_gone") return 10;
  if (state_.closeReason == "fatal") return 1;
  return 0;
}

} // namespace island
