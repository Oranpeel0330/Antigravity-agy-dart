#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace island {

struct IslandConfig {
  std::string apiBase;
  std::wstring apiHost;
  uint16_t apiPort = 0;
  std::string apiToken;
  std::string initTheme = "light";
  std::string initPalette = "macaron";
  std::string initLang = "zh";
  bool initPin = true;
  bool initShowQuota = true;
  bool initHostOnly = true;
  bool initAutoLaunch = false;
  std::string initConvId;
  uint32_t parentPid = 0;
  std::wstring crashLogPath;
  bool isDemoMode = false;
  std::string dockPosition = "top-center";
  int smokeExitMs = 0;
  std::wstring demoDumpDir;
  std::wstring mutexSuffix;
};

std::wstring Utf8ToWide(std::string_view utf8);
std::string WideToUtf8(std::wstring_view wide);
std::string TrimAscii(std::string_view s);
std::wstring TrimWide(std::wstring_view s);
std::string ToLowerAscii(std::string_view s);
std::wstring ToLowerAsciiWide(std::wstring_view s);

bool ParseSafeLoopbackBase(std::string_view raw, std::wstring& outHost, uint16_t& outPort);
std::wstring ResolveSafeCrashLogPath(std::wstring_view raw, std::wstring_view fallbackDir = L"");
bool ValidateSafeLocalDirPath(std::wstring_view raw, std::wstring& outNormalized);
int ParseSmokeExitMs(std::wstring_view raw);
std::wstring SanitizeMutexSuffix(std::wstring_view raw);
std::wstring BuildSingleInstanceMutexName(bool isDemoMode, std::wstring_view suffix);
bool IsHostProcessImagePath(std::wstring_view fullPath);

IslandConfig LoadConfigFromEnv(int argc, const wchar_t* const* argv);

class CrashLog {
public:
  static constexpr uint64_t kMaxBytes = 131072ULL; // 128 KiB rolling log

  static void Configure(std::wstring_view path);
  static std::wstring GetPath();
  static void Log(std::string_view source, std::string_view detail);
};

} // namespace island
