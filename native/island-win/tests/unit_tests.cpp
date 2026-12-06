#include <objbase.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

#include "config.h"
#include "json.h"
#include "net_client.h"
#include "renderer.h"
#include "spring.h"
#include "state.h"
#include "themes.h"

namespace {

int g_total = 0;
int g_failed = 0;

void Check(bool cond, const char* expr, const char* file, int line) {
  ++g_total;
  if (!cond) {
    ++g_failed;
    std::fprintf(stderr, "FAIL [%s:%d]: %s\n", file, line, expr);
  }
}

#define EXPECT(expr) Check((expr), #expr, __FILE__, __LINE__)

void TestLoopbackValidation() {
  std::wstring host;
  uint16_t port = 0;

  EXPECT(island::ParseSafeLoopbackBase("http://127.0.0.1:18765", host, port));
  EXPECT(host == L"127.0.0.1" && port == 18765);

  EXPECT(island::ParseSafeLoopbackBase("http://127.0.0.1:8080/", host, port));
  EXPECT(host == L"127.0.0.1" && port == 8080);

  EXPECT(island::ParseSafeLoopbackBase("http://LOCALHOST:3000", host, port));
  EXPECT(host == L"localhost" && port == 3000);

  EXPECT(island::ParseSafeLoopbackBase("http://[::1]:65535", host, port));
  EXPECT(host == L"::1" && port == 65535);

  // Must reject invalid schemes, non-loopback hosts, missing/out-of-range ports, paths, userinfo
  EXPECT(!island::ParseSafeLoopbackBase("", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("https://127.0.0.1:8080", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("https://evil.example:443", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.2:8080", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1.evil.com:8080", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1:0", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1:65536", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://user@127.0.0.1:8080", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1:8080/api", host, port));
  EXPECT(!island::ParseSafeLoopbackBase("http://127.0.0.1:8080?x=1", host, port));
}

void TestLogAndDirPathValidation() {
  std::wstring fbDir = L"C:\\TempFallback";
  std::wstring fbExpected = L"C:\\TempFallback\\agy-dart-island-crash.log";

  EXPECT(island::ResolveSafeCrashLogPath(L"", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"\\\\server\\share\\x.log", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"//server/share/x.log", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"C:\\safe\\..\\escape.log", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"relative\\crash.log", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"C:\\dir\\bad\n.log", fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(std::wstring(600, L'a'), fbDir) == fbExpected);
  EXPECT(island::ResolveSafeCrashLogPath(L"C:\\Users\\test\\island.log", fbDir) == L"C:\\Users\\test\\island.log");

  std::wstring dirOut;
  EXPECT(island::ValidateSafeLocalDirPath(L"C:\\Temp\\dump_dir\\", dirOut));
  EXPECT(dirOut == L"C:\\Temp\\dump_dir");
  EXPECT(!island::ValidateSafeLocalDirPath(L"\\\\unc\\share", dirOut));
  EXPECT(!island::ValidateSafeLocalDirPath(L"C:\\Temp\\..\\evil", dirOut));
  EXPECT(!island::ValidateSafeLocalDirPath(L"relative\\dir", dirOut));

  EXPECT(island::ParseSmokeExitMs(L"1200") == 1200);
  EXPECT(island::ParseSmokeExitMs(L"200") == 200);
  EXPECT(island::ParseSmokeExitMs(L"30000") == 30000);
  EXPECT(island::ParseSmokeExitMs(L"199") == 0);
  EXPECT(island::ParseSmokeExitMs(L"30001") == 0);
  EXPECT(island::ParseSmokeExitMs(L"abc") == 0);

  // Mutex suffix sanitization (^[A-Za-z0-9_-]{1,32}$)
  EXPECT(island::SanitizeMutexSuffix(L"bench_01") == L"bench_01");
  EXPECT(island::SanitizeMutexSuffix(L"  ci-Run_9  ") == L"ci-Run_9");
  EXPECT(island::SanitizeMutexSuffix(std::wstring(32, L'x')).size() == 32);
  EXPECT(island::SanitizeMutexSuffix(std::wstring(33, L'x')).empty());
  EXPECT(island::SanitizeMutexSuffix(L"").empty());
  EXPECT(island::SanitizeMutexSuffix(L"   ").empty());
  EXPECT(island::SanitizeMutexSuffix(L"..").empty());
  EXPECT(island::SanitizeMutexSuffix(L"a\\b").empty());
  EXPECT(island::SanitizeMutexSuffix(L"a/b").empty());
  EXPECT(island::SanitizeMutexSuffix(L"Global\\x").empty());
  EXPECT(island::SanitizeMutexSuffix(L"bad space").empty());
  EXPECT(island::SanitizeMutexSuffix(L"semi;col").empty());

  EXPECT(island::BuildSingleInstanceMutexName(false, L"") == L"Local\\AgyDartCompanionIsland");
  EXPECT(island::BuildSingleInstanceMutexName(true, L"") == L"Local\\AgyDartCompanionIslandDemo");
  EXPECT(island::BuildSingleInstanceMutexName(false, L"stress_1") == L"Local\\AgyDartCompanionIsland_stress_1");
  EXPECT(island::BuildSingleInstanceMutexName(true, L"stress-2") == L"Local\\AgyDartCompanionIslandDemo_stress-2");
  EXPECT(island::BuildSingleInstanceMutexName(false, L"..\\evil") == L"Local\\AgyDartCompanionIsland");
  EXPECT(island::BuildSingleInstanceMutexName(true, std::wstring(33, L'z')) == L"Local\\AgyDartCompanionIslandDemo");
}

void TestHostProcessImagePath() {
  EXPECT(island::IsHostProcessImagePath(L"C:\\Program Files\\Antigravity\\Antigravity.exe"));
  EXPECT(island::IsHostProcessImagePath(L"C:/Apps/Antigravity IDE.exe"));
  EXPECT(island::IsHostProcessImagePath(L"D:\\Bin\\antigravity-ide.exe"));
  EXPECT(island::IsHostProcessImagePath(L"D:\\Bin\\antigravity-desktop.exe"));
  EXPECT(island::IsHostProcessImagePath(L"C:\\Users\\x\\AppData\\Local\\Antigravity\\electron.exe"));
  EXPECT(island::IsHostProcessImagePath(L"C:\\Program Files\\Antigravity IDE\\Electron.exe"));

  EXPECT(!island::IsHostProcessImagePath(L""));
  EXPECT(!island::IsHostProcessImagePath(L"C:\\Program Files\\OtherApp\\electron.exe"));
  EXPECT(!island::IsHostProcessImagePath(L"C:\\Windows\\System32\\notepad.exe"));
  EXPECT(!island::IsHostProcessImagePath(L"C:\\Program Files\\Code\\Code.exe"));
}

void TestJsonParserAndSerializer() {
  island::JsonValue v;
  std::string err;

  // Surrogate pair U+1F680 (rocket) = \uD83D\uDE80 -> F0 9F 9A 80
  EXPECT(island::ParseJson("{\"ok\":true,\"n\":42,\"f\":3.5,\"s\":\"\\u4e2d\\u6587\\uD83D\\uDE80\",\"arr\":[1,null,false]}", v, &err));
  EXPECT(v.IsObject());
  EXPECT(v.Get("ok") && v.Get("ok")->AsBool() == true);
  EXPECT(v.Get("n") && v.Get("n")->AsInt64() == 42);
  EXPECT(v.Get("f") && std::abs(v.Get("f")->AsDouble() - 3.5) < 1e-9);
  EXPECT(v.Get("arr") && v.Get("arr")->IsArray() && v.Get("arr")->arrVal.size() == 3);
  std::string expectedUtf8 = "\xE4\xB8\xAD\xE6\x96\x87\xF0\x9F\x9A\x80";
  EXPECT(v.Get("s") && v.Get("s")->AsString() == expectedUtf8);

  // Round-trip serialization
  std::string serialized = island::SerializeJson(v);
  island::JsonValue v2;
  EXPECT(island::ParseJson(serialized, v2, &err));
  EXPECT(v2.Get("s") && v2.Get("s")->AsString() == expectedUtf8);

  // Reject lone surrogate
  EXPECT(!island::ParseJson("\"\\uD83D\"", v, &err));
  EXPECT(!island::ParseJson("\"\\uDE80\"", v, &err));

  // Reject depth > 32
  std::string deep(40, '[');
  deep.append(40, ']');
  EXPECT(!island::ParseJson(deep, v, &err));

  // Reject > 1 MiB
  std::string huge = "\"";
  huge.append(island::kMaxJsonBytes + 16, 'a');
  huge.push_back('"');
  EXPECT(!island::ParseJson(huge, v, &err));
}

void TestThemesAndFormatters() {
  const auto& all = island::GetAllThemes();
  EXPECT(all.size() == 16);
  EXPECT(island::GetPaletteMenuDefs().size() == 8);
  EXPECT(island::HasThemeKey("macaron:light"));
  EXPECT(island::HasThemeKey("candy:light"));
  EXPECT(island::HasThemeKey("candy:mocha"));
  EXPECT(island::HasThemeKey("kairos:mocha"));
  EXPECT(island::HasThemeKey("pandora:light"));
  EXPECT(island::HasThemeKey("echo3:mocha"));
  EXPECT(!island::HasThemeKey("unknown:light"));

  const auto& kairosMocha = island::FindThemeByKey("kairos:mocha");
  EXPECT(kairosMocha.isComic && kairosMocha.isMocha);
  EXPECT(kairosMocha.ComicInkColor() == 0xFF050608u);
  EXPECT(kairosMocha.HasComicSecondaryShadow());
  EXPECT(kairosMocha.ComicSecondaryShadowColor() == 0xFFFFB900u);
  EXPECT(std::abs(kairosMocha.borderThick - 2.0) < 1e-6);

  const auto& pandoraLight = island::FindThemeByKey("pandora:light");
  EXPECT(pandoraLight.isComic && !pandoraLight.isMocha);
  EXPECT(pandoraLight.ComicInkColor() == 0xFF141414u);
  EXPECT(!pandoraLight.HasComicSecondaryShadow());

  const auto& candyLight = island::FindThemeByKey("candy:light");
  EXPECT(!candyLight.isComic && candyLight.accentBg == 0xFF98F5FFu);
  EXPECT(std::abs(candyLight.borderThick - 1.8) < 1e-6);

  EXPECT(island::FormatCompactTokens(0) == L"0");
  EXPECT(island::FormatCompactTokens(850) == L"850");
  EXPECT(island::FormatCompactTokens(86400) == L"86.4k");
  EXPECT(island::FormatCompactTokens(125400) == L"125k");

  EXPECT(island::FormatTtl(0) == L"00:00");
  EXPECT(island::FormatTtl(222) == L"03:42");

  int64_t now = 1700000000000LL;
  EXPECT(island::FormatQuotaCountdown(0, 100, now, true) == L"满额");
  EXPECT(island::FormatQuotaCountdown(0, 100, now, false) == L"Full");
  EXPECT(island::FormatQuotaCountdown(now - 5000, 50, now, false) == L"Soon");
  EXPECT(island::FormatQuotaCountdown(now + 45000, 50, now, false) == L"<1m");
  EXPECT(island::FormatQuotaCountdown(now + 90000, 50, now, false) == L"2m");
  EXPECT(island::FormatQuotaCountdown(now + (3 * 3600 + 6 * 60) * 1000LL, 50, now, false) == L"3h06m");
  EXPECT(island::FormatQuotaCountdown(now + (2 * 86400 + 19 * 3600) * 1000LL, 50, now, false) == L"2d19h");

  // BuildPromptFromHandoff
  island::JsonValue hSnap;
  EXPECT(island::ParseJson(
    "{\"anchors\":{\"confirmed\":true,\"conversationId\":\"conv-123\",\"workspace\":\"e:/work\",\"branch\":\"main\",\"gitHead\":\"abc1234\",\"gitDirtyEntries\":2,\"nextTasks\":[\"T1\",\"T2\"],\"modifiedFiles\":[\"a.cpp\"]}}",
    hSnap));
  std::wstring promptEn = island::BuildPromptFromHandoff(hSnap, false);
  EXPECT(promptEn.find(L"conv-123") != std::wstring::npos);
  EXPECT(promptEn.find(L"`a.cpp`") != std::wstring::npos);
  EXPECT(promptEn.find(L"T1; T2") != std::wstring::npos);
}

void TestSpringPhysics() {
  island::SpringEngine sp;
  sp.ResetClock(0.0);
  EXPECT(!sp.NeedsAnimationLoop());
  EXPECT(std::abs(sp.Frame().shellW - 276.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().pillOpacity - 1.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().expOpacity - 0.0) < 1e-6);

  // Peek breath
  sp.SetPeek(true);
  EXPECT(sp.NeedsAnimationLoop());
  double t = 0.0;
  for (int i = 0; i < 120; ++i) {
    t += 0.016;
    sp.Step(t);
  }
  EXPECT(!sp.NeedsAnimationLoop());
  EXPECT(std::abs(sp.Frame().shellW - 284.0) < 1e-6); // pillW + 8

  // Expand to full card and settle with zero residual
  sp.SetExpanded(true);
  EXPECT(sp.NeedsAnimationLoop());
  for (int i = 0; i < 150; ++i) {
    t += 0.016;
    sp.Step(t);
  }
  EXPECT(!sp.NeedsAnimationLoop());
  EXPECT(std::abs(sp.Frame().shellW - 350.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().shellH - 196.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().shellR - 22.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().pillOpacity - 0.0) < 1e-6);
  EXPECT(std::abs(sp.Frame().expOpacity - 1.0) < 1e-6);

  // Busy pulse throttle check (0.055s cap: throttles <55ms, never drops frames at 60-65ms Win32 timer steps)
  sp.SnapShell(false);
  sp.SetBusyPulse(true);
  EXPECT(sp.IsPulseOnlyActive());
  t += 0.01;
  auto r1 = sp.Step(t); // first pulse emits immediately
  EXPECT(r1.visualChanged && r1.pulseOnlyMode);
  t += 0.01;
  auto r2 = sp.Step(t); // throttled (10ms < 55ms)
  EXPECT(!r2.visualChanged && r2.stillActive);
  t += 0.04;
  auto r2b = sp.Step(t); // still throttled (50ms < 55ms)
  EXPECT(!r2b.visualChanged && r2b.stillActive);
  t += 0.01;
  auto r3 = sp.Step(t); // 60ms >= 55ms fires without dropping
  EXPECT(r3.visualChanged && r3.stillActive);

  // Consecutive 60ms, 62.5ms (4x15.625ms), and 65ms ticks must all emit frames cleanly
  const double winSteps[] = {0.060, 0.0625, 0.0625, 0.065, 0.060, 0.0625};
  for (double stepSec : winSteps) {
    t += stepSec;
    auto rStep = sp.Step(t);
    EXPECT(rStep.visualChanged && rStep.stillActive && rStep.pulseOnlyMode);
  }

  sp.SetBusyPulse(false);
  EXPECT(!sp.NeedsAnimationLoop());
  EXPECT(std::abs(sp.Frame().haloOpacity) < 1e-6);
}

void TestStateMachineAndSse() {
  island::IslandState st;
  island::IslandConfig cfg;
  cfg.initTheme = "light";
  cfg.initPalette = "macaron";
  cfg.initLang = "zh";
  cfg.initShowQuota = true;
  cfg.initHostOnly = true;
  int64_t now = 1700000000000LL;
  st.InitFromConfig(cfg, now);
  st.hasGaugeRendered = true;

  // Snapshot 1: initial prefsSeq=5, focusSeq=1, warn watermark -> triggers nudge
  std::string snap1 =
    "{\"ok\":true,\"status\":{\"alwaysOnTop\":false,\"prefsSeq\":5,\"focusSeq\":1,\"showQuota\":false,\"hostOnly\":true,\"palette\":\"kairos\",\"theme\":\"mocha\",\"lang\":\"en\"},"
    "\"activeConversationId\":\"c1\",\"activeConversationTitle\":\"Fix\\r\\nBug\",\"activePhase\":\"LLM_INFLIGHT\",\"isBusy\":true,"
    "\"hasUsage\":true,\"contextTokens\":120000,\"windowTokens\":200000,\"contextPct\":60,\"watermark\":\"warn\",\"ttlRemainingSec\":180,\"ttlMaxSec\":300,"
    "\"keepalive\":{\"enabled\":true,\"usedCount\":1,\"maxCount\":5},"
    "\"quota\":{\"available\":true,\"fetchedAt\":1699999900000,\"gemini\":{\"fiveHour\":{\"remainingPct\":80,\"resetAtMs\":1700000000000,\"level\":\"ok\"},\"weekly\":{\"remainingPct\":40,\"resetAtMs\":1700090000000,\"level\":\"warn\"}}}}";
  auto oc1 = st.ApplySnapshotJson(snap1, now);
  EXPECT(oc1.applied);
  EXPECT(oc1.topmostChanged && !st.topmost);
  EXPECT(oc1.showQuotaChanged && !st.showQuota);
  EXPECT(!oc1.themeChanged && st.themeKey == "macaron:light"); // first prefsSeq sync does not overwrite initial palette/lang
  EXPECT(!oc1.focusRequested); // first focusSeq does not trigger focus pop
  EXPECT(oc1.nudgeImpulse > 200.0); // ok -> warn escalated while collapsed
  EXPECT(st.SanitizedConvTitle() == L"Fix Bug");
  EXPECT(st.quotaAvailable && st.quota5hPct == 80 && st.quotaWkPct == 40);

  // Stale prefsSeq=4 must be ignored; prefsSeq=6 applies theme + lang; focusSeq=2 triggers focus
  std::string snap2 =
    "{\"ok\":true,\"status\":{\"prefsSeq\":6,\"focusSeq\":2,\"palette\":\"kairos\",\"theme\":\"mocha\",\"lang\":\"en\"},"
    "\"hasUsage\":true,\"contextTokens\":160000,\"windowTokens\":200000,\"contextPct\":80,\"watermark\":\"critical\",\"ttlRemainingSec\":100,\"ttlMaxSec\":300}";
  auto oc2 = st.ApplySnapshotJson(snap2, now + 1000);
  EXPECT(oc2.applied && oc2.themeChanged && oc2.langChanged && oc2.focusRequested);
  EXPECT(st.themeKey == "kairos:mocha");
  EXPECT(st.lang == "en");

  // Single-flight bool persist queue
  island::SingleFlightBoolPersist pq;
  auto p1 = pq.RequestPersist(false);
  EXPECT(p1.has_value() && *p1 == false);
  auto p2 = pq.RequestPersist(true);
  EXPECT(!p2.has_value()); // queued while in-flight
  auto p3 = pq.RequestPersist(false);
  EXPECT(!p3.has_value()); // coalesced latest
  auto next = pq.CompleteAndNext();
  EXPECT(next.has_value() && *next == false);
  auto done = pq.CompleteAndNext();
  EXPECT(!done.has_value() && !pq.HasPendingOrInFlight());

  // SSE parser & dedupe
  island::SseParser sse;
  std::vector<std::string> events;
  sse.FeedBytes(": keepalive\r\ndata: {\"ok\":true", events);
  EXPECT(events.empty());
  sse.FeedBytes("}\r\n\r\ndata: line1\ndata: line2\n\n", events);
  EXPECT(events.size() == 2);
  EXPECT(events[0] == "{\"ok\":true}");
  EXPECT(events[1] == "line1\nline2");

  island::SnapshotDeduplicator dedupe;
  EXPECT(dedupe.ShouldDispatch("{\"a\":1}", false));
  EXPECT(!dedupe.ShouldDispatch("{\"a\":1}", false));
  EXPECT(dedupe.ShouldDispatch("{\"a\":1}", true)); // force bypasses dedupe
  EXPECT(dedupe.ShouldDispatch("{\"a\":2}", false));
  dedupe.Reset();
  EXPECT(dedupe.ShouldDispatch("{\"a\":2}", false));
}

void TestRendererBusyHaloAndHibernate() {
  HRESULT comHr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  island::IslandRenderer renderer;
  EXPECT(renderer.Initialize());

  island::IslandConfig cfg;
  cfg.isDemoMode = true;
  int64_t nowMs = 1700000000000LL;
  island::IslandState st;
  st.InitFromConfig(cfg, nowMs);
  st.isBusy = true;

  island::SpringEngine sp;
  sp.SnapShell(false);
  sp.SetBusyPulse(true);
  sp.ResetClock(0.0);
  sp.Step(0.062);

  // Verify RenderBusyHaloOnly interior background matches RenderFrame within <= 1/255 across light & mocha themes
  const char* testThemes[] = {"macaron:light", "macaron:mocha", "kairos:mocha", "sakura:light"};
  for (const char* tk : testThemes) {
    st.themeKey = tk;
    EXPECT(renderer.EnsureSurface(410, island::IslandRenderer::kCompactPillStageH, 192));
    EXPECT(renderer.RenderFrame(st, sp.Frame(), nowMs, island::HitId::None, island::HitId::None));
    EXPECT(renderer.CanRenderBusyHaloOnly(410, island::IslandRenderer::kCompactPillStageH, 192));

    // Sample pixel inside pill interior right near dot edge (dip x=76, y=30 -> px x=152, y=60 at 192 DPI)
    const uint8_t* px = renderer.DibPixels();
    EXPECT(px != nullptr);
    size_t idx = (static_cast<size_t>(60) * static_cast<size_t>(renderer.PixelWidth()) + 152u) * 4u;
    uint8_t d2dB = px[idx + 0];
    uint8_t d2dG = px[idx + 1];
    uint8_t d2dR = px[idx + 2];
    uint8_t d2dA = px[idx + 3];

    island::PremulRgba calc = island::ComputePillInteriorBg(island::FindThemeByKey(tk));
    int calcB = static_cast<int>(std::llround(calc.b * 255.0f));
    int calcG = static_cast<int>(std::llround(calc.g * 255.0f));
    int calcR = static_cast<int>(std::llround(calc.r * 255.0f));
    int calcA = static_cast<int>(std::llround(calc.a * 255.0f));

    EXPECT(std::abs(static_cast<int>(d2dB) - calcB) <= 1);
    EXPECT(std::abs(static_cast<int>(d2dG) - calcG) <= 1);
    EXPECT(std::abs(static_cast<int>(d2dR) - calcR) <= 1);
    EXPECT(std::abs(static_cast<int>(d2dA) - calcA) <= 1);

    // Run fast halo patch right over existing DIB
    EXPECT(renderer.RenderBusyHaloOnly(st, sp.Frame()));
    // Corner pixel of patch (x=154, y=42 -> distance ~25px > haloR) must match D2D bg within <= 1/255
    size_t edgeIdx = (static_cast<size_t>(42) * static_cast<size_t>(renderer.PixelWidth()) + 154u) * 4u;
    EXPECT(std::abs(static_cast<int>(px[edgeIdx + 0]) - static_cast<int>(d2dB)) <= 1);
    EXPECT(std::abs(static_cast<int>(px[edgeIdx + 1]) - static_cast<int>(d2dG)) <= 1);
    EXPECT(std::abs(static_cast<int>(px[edgeIdx + 2]) - static_cast<int>(d2dR)) <= 1);
    EXPECT(std::abs(static_cast<int>(px[edgeIdx + 3]) - static_cast<int>(d2dA)) <= 1);
  }

  // Verify HibernateD2D (releasing D2D + WIC + DirectWrite) keeps fast halo working AND cleanly recovers on next RenderFrame
  renderer.HibernateD2D();
  EXPECT(renderer.CanRenderBusyHaloOnly(410, island::IslandRenderer::kCompactPillStageH, 192));
  EXPECT(renderer.RenderBusyHaloOnly(st, sp.Frame()));

  // Recover full D2D + DWrite rendering (including comic outline theme) after hibernation
  st.themeKey = "kairos:mocha";
  st.expanded = true;
  sp.SnapShell(true);
  EXPECT(renderer.EnsureSurface(410, 281, 192));
  EXPECT(renderer.RenderFrame(st, sp.Frame(), nowMs, island::HitId::None, island::HitId::None));
  // And shrink back to compact pill triggers automatic HibernateD2D + clean pill render
  st.expanded = false;
  sp.SnapShell(false);
  EXPECT(renderer.EnsureSurface(410, island::IslandRenderer::kCompactPillStageH, 192));
  EXPECT(renderer.RenderFrame(st, sp.Frame(), nowMs, island::HitId::None, island::HitId::None));
  EXPECT(renderer.CanRenderBusyHaloOnly(410, island::IslandRenderer::kCompactPillStageH, 192));

  renderer.Shutdown();
  if (SUCCEEDED(comHr)) CoUninitialize();
}

} // namespace

int main() {
  TestLoopbackValidation();
  TestLogAndDirPathValidation();
  TestHostProcessImagePath();
  TestJsonParserAndSerializer();
  TestThemesAndFormatters();
  TestSpringPhysics();
  TestStateMachineAndSse();
  TestRendererBusyHaloAndHibernate();

  std::printf("[island_unit_tests] total=%d passed=%d failed=%d\n", g_total, g_total - g_failed, g_failed);
  return g_failed == 0 ? 0 : 1;
}
