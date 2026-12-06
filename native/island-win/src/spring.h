#pragma once

namespace island {

struct SpringChannel {
  double value = 0.0;
  double target = 0.0;
  double velocity = 0.0;
  double stiffness = 290.0;
  double damping = 32.5;
  double precision = 0.08;
  bool active = false;

  SpringChannel() = default;
  SpringChannel(double initial, double stiff, double damp, double prec);

  void Snap(double val);
  void Retarget(double newTarget, double stiff, double damp);
  void AddImpulse(double dv);
  bool Step(double dt);
};

struct MorphFrame {
  double shellLeft = 0.0;
  double shellTop = 12.0;
  double shellW = 276.0;
  double shellH = 36.0;
  double shellR = 18.0;

  double pillOpacity = 1.0;
  double pillScale = 1.0;
  bool pillHitVisible = true;

  double expOpacity = 0.0;
  double expScale = 0.985;
  double expTranslateY = -4.0;
  bool expHitVisible = false;

  double pillFillW = 4.0;
  double heroFillW = 8.0;
  double ttlFillW = 4.0;

  double haloScale = 1.0;
  double haloOpacity = 0.0;

  double winLeft = 0.0;
  double winTop = 0.0;
};

struct SpringStepResult {
  bool visualChanged = false;
  bool windowMoved = false;
  bool stillActive = false;
  bool pulseOnlyMode = false;
};

class SpringEngine {
public:
  static constexpr double kStageW = 410.0;
  static constexpr double kPillW = 276.0;
  static constexpr double kPillH = 36.0;
  static constexpr double kCardW = 350.0;
  static constexpr double kDefaultCardH = 196.0;
  static constexpr double kBaseTopMargin = 12.0;
  static constexpr double kPulseMinIntervalSec = 0.055; // ~16 Hz cap when only busy halo pulse is active (aligned w/ 62ms Win32 timer)

  SpringEngine();

  bool IsLocalPointInside(double x, double y, double pad) const;
  void SetDimensions(double pillW, double pillH, double cardW, double cardH);
  void SnapShell(bool expanded);
  void SetExpanded(bool expanded);
  void SetPeek(bool peek);
  void PulseNudge(double impulseVel);
  void SetGaugeTargets(double pillW, double heroW, double ttlW, bool snap, bool includeExpanded = true);
  void PauseGaugeSprings();
  void SnapWindowTo(double curLeft, double curTop, double targetLeft, double targetTop, bool animate);
  void SetWindowPositionImmediate(double left, double top);
  void CancelWindowSnap();
  void SetBusyPulse(bool busy);

  bool IsAnySpringActive() const;
  bool NeedsAnimationLoop() const;
  bool IsPulseOnlyActive() const;

  void ResetClock(double nowSec);
  SpringStepResult Step(double nowSec);

  const MorphFrame& Frame() const { return frame_; }
  double PillW() const { return pillW_; }
  double PillH() const { return pillH_; }
  double CardW() const { return cardW_; }
  double CardH() const { return cardH_; }
  bool TargetExpanded() const { return targetExpanded_; }
  bool BusyPulse() const { return busyPulse_; }

private:
  void RefreshDerivedFrame();

  SpringChannel w_;
  SpringChannel h_;
  SpringChannel r_;
  SpringChannel pillFillW_;
  SpringChannel heroFillW_;
  SpringChannel ttlFillW_;
  SpringChannel winLeft_;
  SpringChannel winTop_;

  double stageW_ = kStageW;
  double pillW_ = kPillW;
  double pillH_ = kPillH;
  double cardW_ = kCardW;
  double cardH_ = kDefaultCardH;
  double baseTopMargin_ = kBaseTopMargin;

  bool targetExpanded_ = false;
  bool busyPulse_ = false;
  double pulsePhase_ = 0.0;
  double lastPulseSec_ = -1.0;
  double lastTimeSec_ = -1.0;

  MorphFrame frame_{};
};

} // namespace island
