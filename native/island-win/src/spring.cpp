#include "spring.h"

#include <algorithm>
#include <cmath>

namespace island {

namespace {
constexpr double kTwoPi = 6.28318530717958647692;
}

SpringChannel::SpringChannel(double initial, double stiff, double damp, double prec)
    : value(initial),
      target(initial),
      velocity(0.0),
      stiffness(stiff),
      damping(damp),
      precision(prec),
      active(false) {}

void SpringChannel::Snap(double val) {
  value = val;
  target = val;
  velocity = 0.0;
  active = false;
}

void SpringChannel::Retarget(double newTarget, double stiff, double damp) {
  target = newTarget;
  stiffness = stiff;
  damping = damp;
  if (std::abs(value - target) >= precision || std::abs(velocity) >= precision * 4.0) {
    active = true;
  } else {
    value = target;
    velocity = 0.0;
    active = false;
  }
}

void SpringChannel::AddImpulse(double dv) {
  velocity += dv;
  active = true;
}

bool SpringChannel::Step(double dt) {
  if (!active) return false;
  int steps = dt > 0.012 ? 2 : 1;
  double h = dt / static_cast<double>(steps);
  for (int i = 0; i < steps; ++i) {
    double disp = value - target;
    double acc = -stiffness * disp - damping * velocity;
    velocity += acc * h;
    value += velocity * h;
  }
  if (std::abs(velocity) < precision * 6.0 && std::abs(value - target) < precision) {
    value = target;
    velocity = 0.0;
    active = false;
    return true; // emit final exact-target frame with 0 sub-pixel residual
  }
  return true;
}

SpringEngine::SpringEngine()
    : w_(kPillW, 290.0, 32.5, 0.08),
      h_(kPillH, 290.0, 32.5, 0.08),
      r_(18.0, 290.0, 32.5, 0.04),
      pillFillW_(4.0, 190.0, 26.0, 0.15),
      heroFillW_(8.0, 190.0, 26.0, 0.15),
      ttlFillW_(4.0, 190.0, 26.0, 0.15),
      winLeft_(0.0, 290.0, 32.0, 0.20),
      winTop_(0.0, 290.0, 32.0, 0.20) {
  RefreshDerivedFrame();
}

bool SpringEngine::IsLocalPointInside(double x, double y, double pad) const {
  double cw = std::max(140.0, w_.value);
  double ch = std::max(28.0, h_.value);
  double left = (stageW_ - cw) * 0.5;
  double top = baseTopMargin_;
  return x >= (left - pad) && x <= (left + cw + pad) && y >= (top - pad) && y <= (top + ch + pad);
}

void SpringEngine::SetDimensions(double pillW, double pillH, double cardW, double cardH) {
  pillW_ = pillW;
  pillH_ = pillH;
  cardW_ = cardW;
  cardH_ = cardH;
  RefreshDerivedFrame();
}

void SpringEngine::SnapShell(bool expanded) {
  targetExpanded_ = expanded;
  w_.Snap(expanded ? cardW_ : pillW_);
  h_.Snap(expanded ? cardH_ : pillH_);
  r_.Snap(expanded ? 22.0 : 18.0);
  RefreshDerivedFrame();
}

void SpringEngine::SetExpanded(bool expanded) {
  targetExpanded_ = expanded;
  if (expanded) {
    // Velvet near-critically damped spring (zeta ~ 0.954)
    w_.Retarget(cardW_, 290.0, 32.5);
    h_.Retarget(cardH_, 290.0, 32.5);
    r_.Retarget(22.0, 290.0, 32.5);
  } else {
    // Crisp critically damped tuck-in (zeta ~ 0.975)
    w_.Retarget(pillW_, 360.0, 37.0);
    h_.Retarget(pillH_, 360.0, 37.0);
    r_.Retarget(18.0, 360.0, 37.0);
  }
  RefreshDerivedFrame();
}

void SpringEngine::SetPeek(bool peek) {
  if (targetExpanded_) return;
  if (peek) {
    w_.Retarget(pillW_ + 8.0, 400.0, 39.0);
    h_.Retarget(pillH_, 400.0, 39.0);
    r_.Retarget(18.0, 400.0, 39.0);
  } else {
    w_.Retarget(pillW_, 400.0, 39.0);
    h_.Retarget(pillH_, 400.0, 39.0);
    r_.Retarget(18.0, 400.0, 39.0);
  }
}

void SpringEngine::PulseNudge(double impulseVel) {
  w_.AddImpulse(impulseVel);
}

void SpringEngine::SetGaugeTargets(double pillW, double heroW, double ttlW, bool snap, bool includeExpanded) {
  if (snap) {
    pillFillW_.Snap(pillW);
    frame_.pillFillW = std::max(0.0, pillW);
    if (includeExpanded) {
      heroFillW_.Snap(heroW);
      ttlFillW_.Snap(ttlW);
      frame_.heroFillW = std::max(0.0, heroW);
      frame_.ttlFillW = std::max(0.0, ttlW);
    }
    return;
  }
  pillFillW_.Retarget(pillW, 190.0, 26.0);
  if (includeExpanded) {
    heroFillW_.Retarget(heroW, 190.0, 26.0);
    ttlFillW_.Retarget(ttlW, 190.0, 26.0);
  }
}

void SpringEngine::PauseGaugeSprings() {
  pillFillW_.active = false;
  pillFillW_.velocity = 0.0;
  heroFillW_.active = false;
  heroFillW_.velocity = 0.0;
  ttlFillW_.active = false;
  ttlFillW_.velocity = 0.0;
}

void SpringEngine::SnapWindowTo(double curLeft, double curTop, double targetLeft, double targetTop, bool animate) {
  if (!animate) {
    winLeft_.Snap(targetLeft);
    winTop_.Snap(targetTop);
    frame_.winLeft = targetLeft;
    frame_.winTop = targetTop;
    return;
  }
  winLeft_.value = curLeft;
  winTop_.value = curTop;
  winLeft_.Retarget(targetLeft, 290.0, 32.0);
  winTop_.Retarget(targetTop, 290.0, 32.0);
  frame_.winLeft = winLeft_.value;
  frame_.winTop = winTop_.value;
}

void SpringEngine::SetWindowPositionImmediate(double left, double top) {
  winLeft_.Snap(left);
  winTop_.Snap(top);
  frame_.winLeft = left;
  frame_.winTop = top;
}

void SpringEngine::CancelWindowSnap() {
  winLeft_.active = false;
  winTop_.active = false;
  winLeft_.velocity = 0.0;
  winTop_.velocity = 0.0;
}

void SpringEngine::SetBusyPulse(bool busy) {
  if (busyPulse_ == busy) return;
  busyPulse_ = busy;
  lastPulseSec_ = -1.0;
  if (!busy) {
    pulsePhase_ = 0.0;
    frame_.haloOpacity = 0.0;
    frame_.haloScale = 1.0;
  }
}

bool SpringEngine::IsAnySpringActive() const {
  return w_.active || h_.active || r_.active ||
         pillFillW_.active || heroFillW_.active || ttlFillW_.active ||
         winLeft_.active || winTop_.active;
}

bool SpringEngine::NeedsAnimationLoop() const {
  if (IsAnySpringActive()) return true;
  return busyPulse_ && frame_.pillOpacity > 0.25;
}

bool SpringEngine::IsPulseOnlyActive() const {
  return !IsAnySpringActive() && busyPulse_ && frame_.pillOpacity > 0.25;
}

void SpringEngine::ResetClock(double nowSec) {
  lastTimeSec_ = nowSec;
  lastPulseSec_ = -1.0;
}

SpringStepResult SpringEngine::Step(double nowSec) {
  SpringStepResult res{};
  if (lastTimeSec_ < 0.0) {
    lastTimeSec_ = nowSec;
  }
  double dt = nowSec - lastTimeSec_;
  if (dt <= 0.0005) {
    res.stillActive = NeedsAnimationLoop();
    res.pulseOnlyMode = IsPulseOnlyActive();
    return res;
  }
  lastTimeSec_ = nowSec;
  if (dt > 0.033) dt = 0.033;

  bool anySpringBefore = IsAnySpringActive();
  if (!anySpringBefore && busyPulse_ && frame_.pillOpacity > 0.25) {
    if (lastPulseSec_ >= 0.0 && (nowSec - lastPulseSec_) < kPulseMinIntervalSec) {
      res.stillActive = true;
      res.pulseOnlyMode = true;
      return res;
    }
  }

  bool shellMoved = false;
  if (w_.Step(dt)) shellMoved = true;
  if (h_.Step(dt)) shellMoved = true;
  if (r_.Step(dt)) shellMoved = true;
  if (shellMoved || w_.active || h_.active || r_.active) {
    RefreshDerivedFrame();
    res.visualChanged = true;
  }

  bool gaugesMoved = false;
  if (pillFillW_.Step(dt)) {
    frame_.pillFillW = std::max(0.0, pillFillW_.value);
    gaugesMoved = true;
  }
  if (heroFillW_.Step(dt)) {
    frame_.heroFillW = std::max(0.0, heroFillW_.value);
    gaugesMoved = true;
  }
  if (ttlFillW_.Step(dt)) {
    frame_.ttlFillW = std::max(0.0, ttlFillW_.value);
    gaugesMoved = true;
  }
  if (gaugesMoved) res.visualChanged = true;

  bool winMoved = false;
  if (winLeft_.Step(dt)) {
    frame_.winLeft = winLeft_.value;
    winMoved = true;
  }
  if (winTop_.Step(dt)) {
    frame_.winTop = winTop_.value;
    winMoved = true;
  }
  res.windowMoved = winMoved;

  bool pulseActive = false;
  if (busyPulse_ && frame_.pillOpacity > 0.25) {
    double pulseDt = (lastPulseSec_ < 0.0) ? dt : (nowSec - lastPulseSec_);
    if (pulseDt < 0.0) pulseDt = dt;
    if (pulseDt > 0.15) pulseDt = 0.15;
    lastPulseSec_ = nowSec;
    pulsePhase_ += pulseDt * 3.8;
    if (pulsePhase_ > kTwoPi) pulsePhase_ -= kTwoPi;
    double wave = 0.5 - 0.5 * std::cos(pulsePhase_);
    double sc = 0.90 + wave * 0.72;
    frame_.haloScale = sc;
    frame_.haloOpacity = 0.44 * (1.0 - wave * 0.80);
    pulseActive = true;
    res.visualChanged = true;
  } else {
    lastPulseSec_ = -1.0;
    if (frame_.haloOpacity > 0.0) {
      frame_.haloOpacity = 0.0;
      frame_.haloScale = 1.0;
      res.visualChanged = true;
    }
  }

  bool anyActive = shellMoved || gaugesMoved || winMoved || pulseActive || IsAnySpringActive();
  if (!anyActive) {
    RefreshDerivedFrame();
  }
  res.stillActive = NeedsAnimationLoop();
  res.pulseOnlyMode = IsPulseOnlyActive();
  return res;
}

void SpringEngine::RefreshDerivedFrame() {
  double cw = std::max(140.0, w_.value);
  double ch = std::max(28.0, h_.value);
  double cr = std::max(8.0, std::min(r_.value, ch * 0.5));
  frame_.shellW = cw;
  frame_.shellH = ch;
  frame_.shellR = cr;
  frame_.shellLeft = (stageW_ - cw) * 0.5;
  frame_.shellTop = baseTopMargin_;

  double span = std::max(1.0, cardH_ - pillH_);
  double t = (h_.value - pillH_) / span;
  if (t < 0.0) t = 0.0;
  if (t > 1.0) t = 1.0;

  double pillOp = 0.0;
  double expOp = 0.0;
  if (targetExpanded_) {
    pillOp = (t >= 0.26) ? 0.0 : (1.0 - t / 0.26);
    expOp = (t <= 0.20) ? 0.0 : std::min(1.0, (t - 0.20) / 0.68);
  } else {
    expOp = (t <= 0.58) ? 0.0 : std::min(1.0, (t - 0.58) / 0.42);
    pillOp = (t >= 0.64) ? 0.0 : std::min(1.0, (0.64 - t) / 0.54);
  }

  frame_.pillOpacity = pillOp;
  frame_.pillHitVisible = pillOp > 0.35;
  frame_.pillScale = 0.98 + 0.02 * pillOp;

  frame_.expOpacity = expOp;
  frame_.expHitVisible = expOp > 0.35;
  frame_.expScale = 0.985 + 0.015 * expOp;
  frame_.expTranslateY = -4.0 * (1.0 - expOp);
}

} // namespace island
