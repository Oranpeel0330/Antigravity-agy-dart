#pragma once

#include <windows.h>

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

#include "config.h"
#include "net_client.h"
#include "renderer.h"
#include "spring.h"
#include "state.h"

namespace island {

class IslandHost {
public:
  explicit IslandHost(const IslandConfig& cfg);
  ~IslandHost();

  IslandHost(const IslandHost&) = delete;
  IslandHost& operator=(const IslandHost&) = delete;

  int Run(HINSTANCE hInstance);

  static bool IsProcessAlive(uint32_t pid);

private:
  struct PendingPost {
    std::function<void(const JsonValue*)> cb;
  };

  struct WorkAreaDip {
    double left = 0.0;
    double top = 0.0;
    double right = 1920.0;
    double bottom = 1040.0;
    double Width() const { return right - left; }
    double Height() const { return bottom - top; }
  };

  static LRESULT CALLBACK StaticWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
  LRESULT WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);

  static void CALLBACK StaticWinEventProc(
    HWINEVENTHOOK hWinEventHook,
    DWORD event,
    HWND hwnd,
    LONG idObject,
    LONG idChild,
    DWORD dwEventThread,
    DWORD dwmsEventTime);

  bool CreateHostWindow(HINSTANCE hInstance);
  void CreateTooltipWindow(HINSTANCE hInstance);
  void DestroyTooltipWindow();
  void RebuildPaletteBitmaps();
  void DestroyPaletteBitmaps();

  UINT QueryWindowDpi(HWND hwnd) const;
  WorkAreaDip GetWorkAreaDip() const;
  int DipToPx(double dip) const;
  double PxToDip(int px) const;

  void EnsureAnimTimer();
  void StopAnimTimer();
  void StartCollapseTimer();
  void StopCollapseTimer();
  void StartHostHideTimer();
  void StopHostHideTimer();
  void SyncUiTickTimerState();

  int ActiveSurfaceHeightDip() const;
  void ScheduleIdleHibernate();
  void CancelIdleHibernate();
  void RenderAndPresent();
  void RecalibrateCardHeight(bool skipRetarget = false);
  void UpdateGaugeTargets(bool snapGauge);
  void PositionWindow(std::string_view pos, bool animate);
  void TryMagneticEdgeSnap();

  bool TestPointerInsideShell() const;
  void ScheduleCollapseIfPointerOutside();
  void SetIslandExpanded(bool expand);

  bool IsHostForegroundActive() const;
  void AttachForegroundWatcher();
  void DetachForegroundWatcher();
  void HideIslandForBackground();
  void SyncHostVisibility(bool immediate);
  bool TestParentProcessLiveness();

  void FlushShowQuotaPersist();
  void SetIslandShowQuota(bool enabled, bool persist);
  void FlushHostOnlyPersist();
  void SetIslandHostOnly(bool enabled, bool persist);
  void FlushAutoLaunchPersist();
  void SetIslandAutoLaunch(bool enabled, bool persist);

  void SelectIslandPalette(std::string_view paletteId);
  void SelectIslandMode(std::string_view modeId);

  void HandleNetEvents();
  void HandleNetError();
  void PollLegacyTelemetryAsync();
  void RequestQuotaRefreshAsync(std::string_view reason = "manual");
  void PostApiAsync(std::string route, const JsonValue& payload, std::function<void(const JsonValue*)> cb = nullptr, int timeoutMs = 2500);

  void HandleControlClick(HitId id);
  void ApplyCopyUiEffect(const CopyUiEffect& eff);
  void FlashButton(FlashButtonId btn, std::wstring text);
  bool CopyTextToClipboard(std::wstring_view text) const;
  void ClearTooltip();
  void UpdateTooltip(HitId hit);
  void RefreshHoverAndTooltip();

  void ShowThemeDropdownMenu();
  void ShowContextMenu(POINT screenPt);
  void PopulateThemeSubmenu(HMENU menu, UINT basePalCmd, UINT baseModeCmd);
  void HandleMenuCommand(UINT cmd);

  void ShutdownAll(bool fromWmDestroy = false);

  static IslandHost* s_activeHost;
  static std::atomic<bool> s_fgNotifyQueued;

  IslandConfig cfg_;
  IslandState state_;
  SpringEngine spring_;
  IslandRenderer renderer_;
  std::unique_ptr<NetClient> net_;

  HINSTANCE hInstance_ = nullptr;
  HWND hwnd_ = nullptr;
  HWND tooltipHwnd_ = nullptr;
  HWINEVENTHOOK fgHook_ = nullptr;
  HWINEVENTHOOK minHook_ = nullptr;

  UINT dpi_ = 96;
  int stageDipW_ = 410;
  int stageDipH_ = 256;
  double winLeftDip_ = 0.0;
  double winTopDip_ = 0.0;

  bool allowActivation_ = false;
  bool animTimerActive_ = false;
  bool animTimerPulseMode_ = false;
  bool uiTickActive_ = false;
  bool hiddenLivenessActive_ = false;
  bool expandedGuardActive_ = false;
  bool collapseTimerActive_ = false;
  bool hostHideTimerActive_ = false;
  bool trackingMouseLeave_ = false;
  bool pointerInsideShell_ = false;

  HitId hoveredId_ = HitId::None;
  HitId pressedId_ = HitId::None;
  HitId lastTooltipHit_ = HitId::None;
  std::wstring lastTooltipText_;
  CopyActionController copyCtrl_;
  int copyDeadlineOpSeq_ = 0;

  bool dragPending_ = false;
  bool dragMoved_ = false;
  POINT dragStartScreenPt_{};
  double dragStartWinLeftDip_ = 0.0;
  double dragStartWinTopDip_ = 0.0;

  int nextPostId_ = 0;
  std::unordered_map<int, PendingPost> pendingPosts_;
  int legacyPollGen_ = 0;

  std::vector<HBITMAP> paletteDotBitmaps_;
  bool appliedTopmost_ = true;
  int lastRenderedLiveTtl_ = -999;
  bool closed_ = false;
};

} // namespace island
