#include "config.h"

#include <windows.h>

#include <algorithm>
#include <cstdio>
#include <mutex>
#include <vector>

namespace island {

namespace {

std::mutex g_logMutex;
std::wstring g_logPath;

std::wstring GetEnvWide(const wchar_t* name) {
  DWORD needed = GetEnvironmentVariableW(name, nullptr, 0);
  if (needed == 0) return L"";
  std::wstring buf(needed, L'\0');
  DWORD written = GetEnvironmentVariableW(name, buf.data(), needed);
  if (written == 0) return L"";
  buf.resize(written);
  return buf;
}

std::wstring GetSystemTempDir() {
  wchar_t buf[MAX_PATH + 1]{};
  DWORD len = GetTempPathW(MAX_PATH, buf);
  if (len == 0 || len > MAX_PATH) {
    return L"C:\\Windows\\Temp\\";
  }
  return std::wstring(buf, len);
}

bool IsAsciiAlpha(wchar_t c) {
  return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z');
}

bool HasIllegalWinPathChars(std::wstring_view p) {
  for (size_t i = 0; i < p.size(); ++i) {
    wchar_t c = p[i];
    if (c <= 0x1F || c == 0x7F) return true;
    if (c == L'<' || c == L'>' || c == L'"' || c == L'|' || c == L'?' || c == L'*') return true;
    if (c == L':' && i != 1) return true;
  }
  return false;
}

bool HasDotDotSegment(std::wstring_view p) {
  size_t pos = 0;
  while (pos < p.size()) {
    size_t next = p.find_first_of(L"\\/", pos);
    size_t end = (next == std::wstring_view::npos) ? p.size() : next;
    std::wstring_view seg = p.substr(pos, end - pos);
    if (seg == L"..") return true;
    if (next == std::wstring_view::npos) break;
    pos = next + 1;
  }
  return false;
}

bool IsSafeRootedLocalPath(std::wstring_view p) {
  if (p.empty() || p.size() > 512) return false;
  if (HasIllegalWinPathChars(p)) return false;
  if (p.size() >= 2 && ((p[0] == L'\\' && p[1] == L'\\') || (p[0] == L'/' && p[1] == L'/'))) {
    return false; // Reject UNC / device paths
  }
  if (p.size() < 3 || !IsAsciiAlpha(p[0]) || p[1] != L':' || (p[2] != L'\\' && p[2] != L'/')) {
    return false; // Require explicit drive-rooted path
  }
  if (HasDotDotSegment(p)) return false;
  return true;
}

void EnsureParentDirectories(const std::wstring& filePath) {
  size_t lastSlash = filePath.find_last_of(L"\\/");
  if (lastSlash == std::wstring::npos || lastSlash < 3) return;
  std::wstring dir = filePath.substr(0, lastSlash);
  for (size_t i = 3; i <= dir.size(); ++i) {
    if (i == dir.size() || dir[i] == L'\\' || dir[i] == L'/') {
      std::wstring sub = dir.substr(0, i);
      if (!sub.empty()) {
        CreateDirectoryW(sub.c_str(), nullptr);
      }
    }
  }
}

bool IsValidPalette(std::string_view p) {
  return p == "macaron" || p == "sakura" || p == "unit00" || p == "kairos" ||
         p == "pandora" || p == "echo3" || p == "candy" || p == "classic";
}

} // namespace

std::wstring Utf8ToWide(std::string_view utf8) {
  if (utf8.empty()) return L"";
  int needed = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (needed <= 0) return L"";
  std::wstring out(static_cast<size_t>(needed), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), needed);
  return out;
}

std::string WideToUtf8(std::wstring_view wide) {
  if (wide.empty()) return "";
  int needed = WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return "";
  std::string out(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

std::string TrimAscii(std::string_view s) {
  size_t b = 0;
  while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n')) ++b;
  size_t e = s.size();
  while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n')) --e;
  return std::string(s.substr(b, e - b));
}

std::wstring TrimWide(std::wstring_view s) {
  size_t b = 0;
  while (b < s.size() && (s[b] == L' ' || s[b] == L'\t' || s[b] == L'\r' || s[b] == L'\n')) ++b;
  size_t e = s.size();
  while (e > b && (s[e - 1] == L' ' || s[e - 1] == L'\t' || s[e - 1] == L'\r' || s[e - 1] == L'\n')) --e;
  return std::wstring(s.substr(b, e - b));
}

std::string ToLowerAscii(std::string_view s) {
  std::string out;
  out.reserve(s.size());
  for (char c : s) {
    if (c >= 'A' && c <= 'Z') out.push_back(static_cast<char>(c - 'A' + 'a'));
    else out.push_back(c);
  }
  return out;
}

std::wstring ToLowerAsciiWide(std::wstring_view s) {
  std::wstring out;
  out.reserve(s.size());
  for (wchar_t c : s) {
    if (c >= L'A' && c <= L'Z') out.push_back(static_cast<wchar_t>(c - L'A' + L'a'));
    else out.push_back(c);
  }
  return out;
}

bool ParseSafeLoopbackBase(std::string_view raw, std::wstring& outHost, uint16_t& outPort) {
  outHost.clear();
  outPort = 0;
  std::string s = TrimAscii(raw);
  while (!s.empty() && s.back() == '/') s.pop_back();
  if (s.size() < 10 || s.size() > 256) return false;

  // Reject any control chars, whitespace, userinfo, query, fragment, backslash
  for (char c : s) {
    unsigned char uc = static_cast<unsigned char>(c);
    if (uc <= 0x20 || uc == 0x7F || c == '@' || c == '?' || c == '#' || c == '\\') return false;
  }

  std::string lowerPrefix = ToLowerAscii(std::string_view(s).substr(0, 7));
  if (lowerPrefix != "http://") return false;

  std::string_view authority = std::string_view(s).substr(7);
  if (authority.empty() || authority.find('/') != std::string_view::npos) return false;

  std::string host;
  std::string_view portStr;

  if (authority.front() == '[') {
    size_t closeBracket = authority.find(']');
    if (closeBracket == std::string_view::npos) return false;
    host = ToLowerAscii(authority.substr(1, closeBracket - 1));
    if (host != "::1") return false;
    if (closeBracket + 1 >= authority.size() || authority[closeBracket + 1] != ':') return false;
    portStr = authority.substr(closeBracket + 2);
  } else {
    size_t colon = authority.find(':');
    if (colon == std::string_view::npos) return false;
    host = ToLowerAscii(authority.substr(0, colon));
    if (host != "127.0.0.1" && host != "localhost") return false;
    portStr = authority.substr(colon + 1);
  }

  if (portStr.empty() || portStr.size() > 5) return false;
  uint32_t port = 0;
  for (char c : portStr) {
    if (c < '0' || c > '9') return false;
    port = port * 10u + static_cast<uint32_t>(c - '0');
  }
  if (port < 1u || port > 65535u) return false;

  outHost = Utf8ToWide(host);
  outPort = static_cast<uint16_t>(port);
  return true;
}

std::wstring ResolveSafeCrashLogPath(std::wstring_view raw, std::wstring_view fallbackDir) {
  std::wstring baseDir = fallbackDir.empty() ? GetSystemTempDir() : std::wstring(fallbackDir);
  if (!baseDir.empty() && baseDir.back() != L'\\' && baseDir.back() != L'/') {
    baseDir.push_back(L'\\');
  }
  std::wstring fallback = baseDir + L"agy-dart-island-crash.log";

  std::wstring p = TrimWide(raw);
  if (!IsSafeRootedLocalPath(p)) return fallback;
  // Reject trailing directory separator for a log file path
  if (p.back() == L'\\' || p.back() == L'/') return fallback;
  return p;
}

bool ValidateSafeLocalDirPath(std::wstring_view raw, std::wstring& outNormalized) {
  outNormalized.clear();
  std::wstring p = TrimWide(raw);
  if (!IsSafeRootedLocalPath(p)) return false;
  while (p.size() > 3 && (p.back() == L'\\' || p.back() == L'/')) {
    p.pop_back();
  }
  outNormalized = p;
  return true;
}

int ParseSmokeExitMs(std::wstring_view raw) {
  std::wstring s = TrimWide(raw);
  if (s.empty() || s.size() > 6) return 0;
  int val = 0;
  for (wchar_t c : s) {
    if (c < L'0' || c > L'9') return 0;
    val = val * 10 + static_cast<int>(c - L'0');
  }
  if (val < 200 || val > 30000) return 0;
  return val;
}

std::wstring SanitizeMutexSuffix(std::wstring_view raw) {
  std::wstring s = TrimWide(raw);
  if (s.empty() || s.size() > 32) return L"";
  for (wchar_t c : s) {
    bool ok = (c >= L'A' && c <= L'Z') ||
              (c >= L'a' && c <= L'z') ||
              (c >= L'0' && c <= L'9') ||
              c == L'_' || c == L'-';
    if (!ok) return L"";
  }
  return s;
}

std::wstring BuildSingleInstanceMutexName(bool isDemoMode, std::wstring_view suffix) {
  std::wstring name = isDemoMode
    ? L"Local\\AgyDartCompanionIslandDemo"
    : L"Local\\AgyDartCompanionIsland";
  std::wstring clean = SanitizeMutexSuffix(suffix);
  if (!clean.empty()) {
    name.push_back(L'_');
    name.append(clean);
  }
  return name;
}

bool IsHostProcessImagePath(std::wstring_view fullPath) {
  std::wstring trimmed = TrimWide(fullPath);
  if (trimmed.empty()) return false;

  std::wstring norm = trimmed;
  std::replace(norm.begin(), norm.end(), L'/', L'\\');
  size_t slash = norm.find_last_of(L'\\');
  std::wstring fileName = (slash != std::wstring::npos) ? norm.substr(slash + 1) : norm;
  std::wstring lowerFile = ToLowerAsciiWide(fileName);
  if (lowerFile.size() >= 4 && lowerFile.compare(lowerFile.size() - 4, 4, L".exe") == 0) {
    lowerFile.resize(lowerFile.size() - 4);
  }
  if (lowerFile == L"antigravity" ||
      lowerFile == L"antigravity ide" ||
      lowerFile == L"antigravity-ide" ||
      lowerFile == L"antigravity-desktop") {
    return true;
  }
  if (lowerFile == L"electron") {
    std::wstring lowerPath = ToLowerAsciiWide(norm);
    if (lowerPath.find(L"\\antigravity\\") != std::wstring::npos ||
        lowerPath.find(L"\\antigravity ide\\") != std::wstring::npos) {
      return true;
    }
  }
  return false;
}

IslandConfig LoadConfigFromEnv(int argc, const wchar_t* const* argv) {
  IslandConfig cfg;

  std::string rawApiBase = TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_API_BASE")));
  while (!rawApiBase.empty() && rawApiBase.back() == '/') rawApiBase.pop_back();
  cfg.apiBase = rawApiBase;
  ParseSafeLoopbackBase(cfg.apiBase, cfg.apiHost, cfg.apiPort);

  cfg.apiToken = TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_TOKEN")));

  std::string theme = ToLowerAscii(TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_THEME"))));
  cfg.initTheme = (theme == "mocha") ? "mocha" : "light";

  std::string palette = ToLowerAscii(TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_PALETTE"))));
  cfg.initPalette = IsValidPalette(palette) ? palette : "macaron";

  std::string lang = ToLowerAscii(TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_LANG"))));
  cfg.initLang = (lang == "en") ? "en" : "zh";

  cfg.initPin = (TrimWide(GetEnvWide(L"AGY_DART_ISLAND_PIN")) != L"0");
  cfg.initShowQuota = (TrimWide(GetEnvWide(L"AGY_DART_ISLAND_SHOW_QUOTA")) != L"0");
  cfg.initHostOnly = (TrimWide(GetEnvWide(L"AGY_DART_ISLAND_HOST_ONLY")) != L"0");
  cfg.initAutoLaunch = (TrimWide(GetEnvWide(L"AGY_DART_ISLAND_AUTO_LAUNCH")) == L"1");

  cfg.initConvId = TrimAscii(WideToUtf8(GetEnvWide(L"AGY_DART_ISLAND_CONV_ID")));
  if (cfg.initConvId.size() > 128) cfg.initConvId.resize(128);

  cfg.isDemoMode = (TrimWide(GetEnvWide(L"AGY_DART_ISLAND_DEMO")) == L"1");

  std::wstring rawPid = TrimWide(GetEnvWide(L"AGY_DART_ISLAND_PARENT_PID"));
  if (!rawPid.empty() && rawPid.size() <= 10) {
    uint64_t parsed = 0;
    bool ok = true;
    for (wchar_t c : rawPid) {
      if (c < L'0' || c > L'9') { ok = false; break; }
      parsed = parsed * 10ULL + static_cast<uint64_t>(c - L'0');
    }
    if (ok && parsed > 1ULL && parsed <= 0xFFFFFFFFULL) {
      cfg.parentPid = static_cast<uint32_t>(parsed);
    }
  }

  cfg.crashLogPath = ResolveSafeCrashLogPath(GetEnvWide(L"AGY_DART_ISLAND_LOG_PATH"));
  cfg.mutexSuffix = SanitizeMutexSuffix(GetEnvWide(L"AGY_DART_ISLAND_MUTEX_SUFFIX"));

  // Demo-only test hooks (strictly ignored unless AGY_DART_ISLAND_DEMO=1)
  if (cfg.isDemoMode) {
    cfg.smokeExitMs = ParseSmokeExitMs(GetEnvWide(L"AGY_DART_ISLAND_SMOKE_EXIT_MS"));
    std::wstring dumpDir;
    if (ValidateSafeLocalDirPath(GetEnvWide(L"AGY_DART_ISLAND_DEMO_DUMP_DIR"), dumpDir)) {
      cfg.demoDumpDir = dumpDir;
    }
  }

  // Only allow safe --dock=top-center|top-right CLI flag (never token/URL)
  for (int i = 1; i < argc && argv != nullptr; ++i) {
    if (!argv[i]) continue;
    std::wstring arg = ToLowerAsciiWide(TrimWide(argv[i]));
    if (arg == L"--dock=top-right") {
      cfg.dockPosition = "top-right";
    } else if (arg == L"--dock=top-center") {
      cfg.dockPosition = "top-center";
    }
  }

  return cfg;
}

void CrashLog::Configure(std::wstring_view path) {
  std::lock_guard<std::mutex> lock(g_logMutex);
  std::wstring p = TrimWide(path);
  if (!p.empty()) {
    g_logPath = p;
  }
}

std::wstring CrashLog::GetPath() {
  std::lock_guard<std::mutex> lock(g_logMutex);
  return g_logPath;
}

void CrashLog::Log(std::string_view source, std::string_view detail) {
  std::lock_guard<std::mutex> lock(g_logMutex);
  if (g_logPath.empty()) return;

  SYSTEMTIME st{};
  GetSystemTime(&st);
  char ts[40]{};
  std::snprintf(
    ts,
    sizeof(ts),
    "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ",
    static_cast<unsigned>(st.wYear),
    static_cast<unsigned>(st.wMonth),
    static_cast<unsigned>(st.wDay),
    static_cast<unsigned>(st.wHour),
    static_cast<unsigned>(st.wMinute),
    static_cast<unsigned>(st.wSecond),
    static_cast<unsigned>(st.wMilliseconds));

  std::string line;
  line.reserve(64 + source.size() + detail.size());
  line.append(ts);
  line.append(" [");
  line.append(source.empty() ? "unknown" : source);
  line.append("] ");
  line.append(detail);
  line.append("\r\n");

  EnsureParentDirectories(g_logPath);

  bool truncate = false;
  WIN32_FILE_ATTRIBUTE_DATA fad{};
  if (GetFileAttributesExW(g_logPath.c_str(), GetFileExInfoStandard, &fad)) {
    uint64_t size = (static_cast<uint64_t>(fad.nFileSizeHigh) << 32) | static_cast<uint64_t>(fad.nFileSizeLow);
    if (size >= kMaxBytes) {
      truncate = true;
    }
  }

  HANDLE hFile = CreateFileW(
    g_logPath.c_str(),
    FILE_GENERIC_WRITE,
    FILE_SHARE_READ | FILE_SHARE_WRITE,
    nullptr,
    truncate ? CREATE_ALWAYS : OPEN_ALWAYS,
    FILE_ATTRIBUTE_NORMAL,
    nullptr);
  if (hFile == INVALID_HANDLE_VALUE) return;

  if (!truncate) {
    SetFilePointerEx(hFile, LARGE_INTEGER{}, nullptr, FILE_END);
  }
  DWORD written = 0;
  WriteFile(hFile, line.data(), static_cast<DWORD>(line.size()), &written, nullptr);
  CloseHandle(hFile);
}

} // namespace island
