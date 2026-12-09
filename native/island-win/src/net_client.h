#pragma once

#include <windows.h>
#include <winhttp.h>

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace island {

static constexpr UINT kWmAppNetEvent = WM_APP + 101;
static constexpr UINT kWmAppHostFgChanged = WM_APP + 102;

std::string UrlEncodeComponent(std::string_view raw);

class SseParser {
public:
  void FeedBytes(std::string_view chunk, std::vector<std::string>& outEvents);
  void Reset();

private:
  void ProcessLine(std::string_view line, std::vector<std::string>& outEvents);

  std::string lineBuf_;
  std::string dataBuf_;
  bool hasData_ = false;
};

class SnapshotDeduplicator {
public:
  bool ShouldDispatch(const std::string& rawJson, bool force);
  void Reset();

private:
  std::mutex mu_;
  bool hasLast_ = false;
  std::string lastJson_;
};

struct WinHttpSlotState {
  bool inCall = false;
  bool abortRequested = false;
  bool closed = false;

  bool BeginCall() {
    if (abortRequested || closed) return false;
    inCall = true;
    return true;
  }

  bool EndCall() {
    inCall = false;
    if (abortRequested && !closed) {
      closed = true;
      return true;
    }
    return false;
  }

  // Requests cancellation without closing handles cross-thread.
  // Handles are always closed exclusively by the owning thread in EndCall() or Finish().
  bool RequestAbort() {
    if (abortRequested || closed) return false;
    abortRequested = true;
    return true;
  }

  bool Finish() {
    if (closed) return false;
    closed = true;
    return true;
  }
};

struct NetEvent {
  enum class Kind {
    Snapshot,
    LegacyFallback,
    Error,
    PostResult
  };
  Kind kind = Kind::Error;
  int reqId = 0;
  bool ok = false;
  std::string payload;
};

class NetClient {
public:
  NetClient(std::wstring host, uint16_t port, std::string token, HWND targetHwnd);
  ~NetClient();

  NetClient(const NetClient&) = delete;
  NetClient& operator=(const NetClient&) = delete;

  void StartStream(bool autoFollow, std::string lockedConvId);
  void UpdateStreamTarget(bool autoFollow, std::string lockedConvId);
  void FetchSnapshotNowAsync(bool dedupe = false);
  void PostJsonTaggedAsync(int reqId, std::string route, std::string jsonBody, int timeoutMs = 2500);
  void Stop();

  std::vector<NetEvent> DrainEvents();

private:
  struct WorkItem {
    std::function<void()> fn;
  };

  struct ActiveHttpSlot {
    std::mutex mu;
    HINTERNET hConn = nullptr;
    HINTERNET hReq = nullptr;
    HANDLE abortEvent = nullptr;
    HANDLE opEvent = nullptr;
    HANDLE closingEvent = nullptr;
    bool callbackRegistered = false;
    DWORD opStatus = 0;
    DWORD opBytes = 0;
    DWORD opError = 0;
    WinHttpSlotState state;
    char readBuf[8192]{};

    ActiveHttpSlot() = default;
    ActiveHttpSlot(const ActiveHttpSlot&) = delete;
    ActiveHttpSlot& operator=(const ActiveHttpSlot&) = delete;
    ~ActiveHttpSlot() {
      if (closingEvent) CloseHandle(closingEvent);
      if (opEvent) CloseHandle(opEvent);
      if (abortEvent) CloseHandle(abortEvent);
    }
  };

  static void CALLBACK WinHttpStatusCallback(
    HINTERNET hInternet,
    DWORD_PTR dwContext,
    DWORD dwInternetStatus,
    LPVOID lpvStatusInformation,
    DWORD dwStatusInformationLength);
  static std::shared_ptr<ActiveHttpSlot> CreateAsyncSlot(HINTERNET hConn, HINTERNET hReq);
  static void CloseSlotHandlesOwned(
    const std::shared_ptr<ActiveHttpSlot>& slot,
    HINTERNET hReq,
    HINTERNET hConn,
    bool callbackRegistered);
  static void AbortHttpSlot(const std::shared_ptr<ActiveHttpSlot>& slot);
  static void CloseHttpSlotOnExit(const std::shared_ptr<ActiveHttpSlot>& slot);
  template <typename Fn>
  static bool InvokeWinHttpSync(const std::shared_ptr<ActiveHttpSlot>& slot, Fn&& fn);
  template <typename StartFn>
  static bool InvokeWinHttpAsync(
    const std::shared_ptr<ActiveHttpSlot>& slot,
    DWORD expectedStatus,
    DWORD waitTimeoutMs,
    DWORD* outBytes,
    StartFn&& startFn);

  std::wstring BuildStatePath(std::wstring_view route, bool autoFollow, const std::string& lockedConvId) const;
  void PushEvent(NetEvent ev);
  void EnsureWorkersStarted();
  void EnqueueWork(std::function<void()> fn);
  void WorkerLoop();
  void StreamThreadLoop();
  void AbortActiveStream();
  void AbortAllWorkerHandles();
  void RegisterWorkerSlot(const std::shared_ptr<ActiveHttpSlot>& slot);
  void UnregisterWorkerSlot(const std::shared_ptr<ActiveHttpSlot>& slot);
  bool HttpRequestSync(
    const wchar_t* method,
    const std::wstring& path,
    const std::string* postBody,
    int timeoutMs,
    DWORD& outStatus,
    std::string& outBody);
  bool DoFetchSnapshotSync(bool dedupe, bool autoFollow, const std::string& lockedConvId);

  std::wstring host_;
  uint16_t port_ = 0;
  std::wstring tokenHeader_;
  HWND targetHwnd_ = nullptr;

  HINTERNET hSession_ = nullptr;
  HANDLE wakeEvent_ = nullptr;

  std::atomic<bool> stopped_{false};
  std::atomic<int> streamGen_{0};

  std::mutex targetMu_;
  bool autoFollow_ = true;
  std::string lockedConvId_;

  SnapshotDeduplicator dedupe_;

  std::mutex streamHandleMu_;
  std::shared_ptr<ActiveHttpSlot> activeStreamSlot_;
  bool streamStarted_ = false;
  std::thread streamThread_;

  std::mutex workerHandleMu_;
  std::vector<std::shared_ptr<ActiveHttpSlot>> activeWorkerSlots_;

  std::mutex workMu_;
  std::condition_variable workCv_;
  std::deque<WorkItem> workQueue_;
  bool workersStarted_ = false;
  std::vector<std::thread> workers_;

  std::mutex eventMu_;
  std::deque<NetEvent> eventQueue_;
};

} // namespace island
