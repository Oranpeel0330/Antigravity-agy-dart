#include "net_client.h"

#include "config.h"

#include <algorithm>
#include <cstdio>

namespace island {

namespace {
constexpr size_t kMaxResponseBytes = 2u * 1024u * 1024u;
}

void CALLBACK NetClient::WinHttpStatusCallback(
    HINTERNET /*hInternet*/,
    DWORD_PTR dwContext,
    DWORD dwInternetStatus,
    LPVOID lpvStatusInformation,
    DWORD dwStatusInformationLength) {
  auto* slot = reinterpret_cast<ActiveHttpSlot*>(dwContext);
  if (!slot) return;

  if (dwInternetStatus == WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING) {
    if (slot->closingEvent) {
      SetEvent(slot->closingEvent);
    }
    return;
  }

  switch (dwInternetStatus) {
    case WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE:
    case WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE:
    case WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE:
    case WINHTTP_CALLBACK_STATUS_READ_COMPLETE:
    case WINHTTP_CALLBACK_STATUS_REQUEST_ERROR: {
      DWORD bytes = 0;
      DWORD err = 0;
      if (dwInternetStatus == WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE) {
        if (lpvStatusInformation && dwStatusInformationLength >= sizeof(DWORD)) {
          bytes = *static_cast<const DWORD*>(lpvStatusInformation);
        }
      } else if (dwInternetStatus == WINHTTP_CALLBACK_STATUS_READ_COMPLETE) {
        bytes = dwStatusInformationLength;
      } else if (dwInternetStatus == WINHTTP_CALLBACK_STATUS_REQUEST_ERROR) {
        if (lpvStatusInformation && dwStatusInformationLength >= sizeof(WINHTTP_ASYNC_RESULT)) {
          const auto* res = static_cast<const WINHTTP_ASYNC_RESULT*>(lpvStatusInformation);
          err = res->dwError;
        } else {
          err = ERROR_WINHTTP_OPERATION_CANCELLED;
        }
      }
      {
        std::lock_guard<std::mutex> lock(slot->mu);
        slot->opStatus = dwInternetStatus;
        slot->opBytes = bytes;
        slot->opError = err;
      }
      if (slot->opEvent) {
        SetEvent(slot->opEvent);
      }
      break;
    }
    default:
      break;
  }
}

std::shared_ptr<NetClient::ActiveHttpSlot> NetClient::CreateAsyncSlot(HINTERNET hConn, HINTERNET hReq) {
  auto slot = std::make_shared<ActiveHttpSlot>();
  slot->abortEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  slot->opEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  slot->closingEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!slot->abortEvent || !slot->opEvent || !slot->closingEvent) {
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    return nullptr;
  }

  DWORD_PTR ctxVal = reinterpret_cast<DWORD_PTR>(slot.get());
  if (!WinHttpSetOption(hReq, WINHTTP_OPTION_CONTEXT_VALUE, &ctxVal, sizeof(ctxVal))) {
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    return nullptr;
  }

  WINHTTP_STATUS_CALLBACK prevCb = WinHttpSetStatusCallback(
    hReq,
    &NetClient::WinHttpStatusCallback,
    WINHTTP_CALLBACK_FLAG_ALL_COMPLETIONS | WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING,
    0);
  if (prevCb == WINHTTP_INVALID_STATUS_CALLBACK) {
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    return nullptr;
  }

  slot->hConn = hConn;
  slot->hReq = hReq;
  slot->callbackRegistered = true;
  return slot;
}

void NetClient::CloseSlotHandlesOwned(
    const std::shared_ptr<ActiveHttpSlot>& slot,
    HINTERNET hReq,
    HINTERNET hConn,
    bool callbackRegistered) {
  if (hReq) {
    BOOL closedOk = WinHttpCloseHandle(hReq);
    if (closedOk && callbackRegistered && slot && slot->closingEvent) {
      WaitForSingleObject(slot->closingEvent, INFINITE);
    }
  }
  if (hConn) {
    WinHttpCloseHandle(hConn);
  }
}

void NetClient::AbortHttpSlot(const std::shared_ptr<ActiveHttpSlot>& slot) {
  if (!slot) return;
  HANDLE evt = nullptr;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.RequestAbort()) {
      evt = slot->abortEvent;
    }
  }
  if (evt) {
    SetEvent(evt);
  }
}

void NetClient::CloseHttpSlotOnExit(const std::shared_ptr<ActiveHttpSlot>& slot) {
  if (!slot) return;
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  bool cbReg = false;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.Finish()) {
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      cbReg = slot->callbackRegistered;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
      slot->callbackRegistered = false;
    }
  }
  CloseSlotHandlesOwned(slot, closeReq, closeConn, cbReg);
}

template <typename Fn>
bool NetClient::InvokeWinHttpSync(const std::shared_ptr<ActiveHttpSlot>& slot, Fn&& fn) {
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (!slot->state.BeginCall()) return false;
  }
  bool ok = fn();
  bool closedNow = false;
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  bool cbReg = false;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.EndCall()) {
      closedNow = true;
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      cbReg = slot->callbackRegistered;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
      slot->callbackRegistered = false;
    }
  }
  if (closedNow) {
    CloseSlotHandlesOwned(slot, closeReq, closeConn, cbReg);
    return false;
  }
  return ok;
}

template <typename StartFn>
bool NetClient::InvokeWinHttpAsync(
    const std::shared_ptr<ActiveHttpSlot>& slot,
    DWORD expectedStatus,
    DWORD waitTimeoutMs,
    DWORD* outBytes,
    StartFn&& startFn) {
  if (outBytes) *outBytes = 0;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (!slot->state.BeginCall()) return false;
    slot->opStatus = 0;
    slot->opBytes = 0;
    slot->opError = 0;
  }
  ResetEvent(slot->opEvent);

  bool ok = false;
  if (startFn()) {
    HANDLE waits[2] = { slot->abortEvent, slot->opEvent };
    DWORD wr = WaitForMultipleObjects(2, waits, FALSE, waitTimeoutMs);
    if (wr == WAIT_OBJECT_0 + 1) {
      std::lock_guard<std::mutex> lock(slot->mu);
      if (!slot->state.abortRequested && slot->opStatus == expectedStatus) {
        if (outBytes) *outBytes = slot->opBytes;
        ok = true;
      }
    }
  }

  bool closedNow = false;
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  bool cbReg = false;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.EndCall()) {
      closedNow = true;
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      cbReg = slot->callbackRegistered;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
      slot->callbackRegistered = false;
    }
  }
  if (closedNow) {
    CloseSlotHandlesOwned(slot, closeReq, closeConn, cbReg);
    return false;
  }
  return ok;
}

std::string UrlEncodeComponent(std::string_view raw) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  std::string out;
  out.reserve(raw.size() + 16);
  for (unsigned char c : raw) {
    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
        (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') {
      out.push_back(static_cast<char>(c));
    } else {
      out.push_back('%');
      out.push_back(kHex[(c >> 4) & 0x0Fu]);
      out.push_back(kHex[c & 0x0Fu]);
    }
  }
  return out;
}

void SseParser::Reset() {
  lineBuf_.clear();
  dataBuf_.clear();
  hasData_ = false;
}

void SseParser::ProcessLine(std::string_view line, std::vector<std::string>& outEvents) {
  if (!line.empty() && line.back() == '\r') {
    line.remove_suffix(1);
  }
  if (line.empty()) {
    if (hasData_) {
      outEvents.push_back(std::move(dataBuf_));
      dataBuf_.clear();
      hasData_ = false;
    }
    return;
  }
  if (line.size() >= 5 && line.substr(0, 5) == "data:") {
    std::string_view part = line.substr(5);
    if (!part.empty() && part.front() == ' ') {
      part.remove_prefix(1);
    }
    const size_t sepBytes = hasData_ ? 1u : 0u;
    if (dataBuf_.size() + sepBytes + part.size() <= kMaxResponseBytes) {
      if (hasData_) {
        dataBuf_.push_back('\n');
      }
      dataBuf_.append(part.data(), part.size());
    }
    hasData_ = true;
  }
}

void SseParser::FeedBytes(std::string_view chunk, std::vector<std::string>& outEvents) {
  for (char c : chunk) {
    if (c == '\n') {
      ProcessLine(lineBuf_, outEvents);
      lineBuf_.clear();
    } else if (lineBuf_.size() < kMaxResponseBytes) {
      lineBuf_.push_back(c);
    }
  }
}

bool SnapshotDeduplicator::ShouldDispatch(const std::string& rawJson, bool force) {
  if (rawJson.empty()) return false;
  std::lock_guard<std::mutex> lock(mu_);
  if (!force && hasLast_ && lastJson_ == rawJson) {
    return false;
  }
  lastJson_ = rawJson;
  hasLast_ = true;
  return true;
}

void SnapshotDeduplicator::Reset() {
  std::lock_guard<std::mutex> lock(mu_);
  hasLast_ = false;
  lastJson_.clear();
}

NetClient::NetClient(std::wstring host, uint16_t port, std::string token, HWND targetHwnd)
    : host_(std::move(host)),
      port_(port),
      targetHwnd_(targetHwnd) {
  if (!token.empty()) {
    tokenHeader_ = L"X-Agy-Dart-Token: " + Utf8ToWide(token) + L"\r\n";
  }
  wakeEvent_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  if (!host_.empty() && port_ > 0) {
    hSession_ = WinHttpOpen(
      L"agy-dart-island/1.0",
      WINHTTP_ACCESS_TYPE_NO_PROXY,
      WINHTTP_NO_PROXY_NAME,
      WINHTTP_NO_PROXY_BYPASS,
      WINHTTP_FLAG_ASYNC);
  }
}

NetClient::~NetClient() {
  Stop();
  if (hSession_) {
    WinHttpCloseHandle(hSession_);
    hSession_ = nullptr;
  }
  if (wakeEvent_) {
    CloseHandle(wakeEvent_);
    wakeEvent_ = nullptr;
  }
}

std::wstring NetClient::BuildStatePath(std::wstring_view route, bool autoFollow, const std::string& lockedConvId) const {
  std::wstring p(route);
  p.append(L"?autoFollow=");
  p.append(autoFollow ? L"1" : L"0");
  if (!autoFollow && !lockedConvId.empty()) {
    p.append(L"&conversationId=");
    p.append(Utf8ToWide(UrlEncodeComponent(lockedConvId)));
  }
  return p;
}

void NetClient::PushEvent(NetEvent ev) {
  if (stopped_.load()) return;
  {
    std::lock_guard<std::mutex> lock(eventMu_);
    eventQueue_.push_back(std::move(ev));
  }
  if (targetHwnd_ && IsWindow(targetHwnd_)) {
    PostMessageW(targetHwnd_, kWmAppNetEvent, 0, 0);
  }
}

std::vector<NetEvent> NetClient::DrainEvents() {
  std::vector<NetEvent> out;
  std::lock_guard<std::mutex> lock(eventMu_);
  out.reserve(eventQueue_.size());
  while (!eventQueue_.empty()) {
    out.push_back(std::move(eventQueue_.front()));
    eventQueue_.pop_front();
  }
  return out;
}

void NetClient::EnsureWorkersStarted() {
  std::lock_guard<std::mutex> lock(workMu_);
  if (workersStarted_ || stopped_.load()) return;
  workersStarted_ = true;
  for (int i = 0; i < 3; ++i) {
    workers_.emplace_back(&NetClient::WorkerLoop, this);
  }
}

void NetClient::EnqueueWork(std::function<void()> fn) {
  if (stopped_.load()) return;
  EnsureWorkersStarted();
  {
    std::lock_guard<std::mutex> lock(workMu_);
    if (stopped_.load()) return;
    workQueue_.push_back(WorkItem{std::move(fn)});
  }
  workCv_.notify_one();
}

void NetClient::WorkerLoop() {
  while (true) {
    WorkItem item;
    {
      std::unique_lock<std::mutex> lock(workMu_);
      workCv_.wait(lock, [this]() { return stopped_.load() || !workQueue_.empty(); });
      if (stopped_.load() && workQueue_.empty()) return;
      if (stopped_.load()) return;
      item = std::move(workQueue_.front());
      workQueue_.pop_front();
    }
    if (item.fn && !stopped_.load()) {
      try {
        item.fn();
      } catch (...) {
        CrashLog::Log("NetClient.Worker", "Unhandled exception in worker task");
      }
    }
  }
}

void NetClient::RegisterWorkerSlot(const std::shared_ptr<ActiveHttpSlot>& slot) {
  if (!slot) return;
  std::lock_guard<std::mutex> lock(workerHandleMu_);
  activeWorkerSlots_.push_back(slot);
}

void NetClient::UnregisterWorkerSlot(const std::shared_ptr<ActiveHttpSlot>& slot) {
  if (!slot) return;
  std::lock_guard<std::mutex> lock(workerHandleMu_);
  auto it = std::find(activeWorkerSlots_.begin(), activeWorkerSlots_.end(), slot);
  if (it != activeWorkerSlots_.end()) {
    activeWorkerSlots_.erase(it);
  }
}

void NetClient::AbortAllWorkerHandles() {
  std::vector<std::shared_ptr<ActiveHttpSlot>> toAbort;
  {
    std::lock_guard<std::mutex> lock(workerHandleMu_);
    toAbort.swap(activeWorkerSlots_);
  }
  for (const auto& slot : toAbort) {
    AbortHttpSlot(slot);
  }
}

void NetClient::AbortActiveStream() {
  std::shared_ptr<ActiveHttpSlot> slot;
  {
    std::lock_guard<std::mutex> lock(streamHandleMu_);
    slot = std::move(activeStreamSlot_);
  }
  AbortHttpSlot(slot);
}

bool NetClient::HttpRequestSync(
    const wchar_t* method,
    const std::wstring& path,
    const std::string* postBody,
    int timeoutMs,
    DWORD& outStatus,
    std::string& outBody) {
  outStatus = 0;
  outBody.clear();
  if (stopped_.load() || !hSession_ || host_.empty() || port_ == 0) return false;

  int effTimeout = (timeoutMs >= 500) ? timeoutMs : 2500;
  HINTERNET hConn = WinHttpConnect(hSession_, host_.c_str(), port_, 0);
  if (!hConn) return false;

  HINTERNET hReq = WinHttpOpenRequest(
    hConn,
    method,
    path.c_str(),
    nullptr,
    WINHTTP_NO_REFERER,
    WINHTTP_DEFAULT_ACCEPT_TYPES,
    0);
  if (!hReq) {
    WinHttpCloseHandle(hConn);
    return false;
  }

  auto slot = CreateAsyncSlot(hConn, hReq);
  if (!slot) return false;
  RegisterWorkerSlot(slot);
  if (stopped_.load()) {
    UnregisterWorkerSlot(slot);
    CloseHttpSlotOnExit(slot);
    return false;
  }

  InvokeWinHttpSync(slot, [&]() {
    return WinHttpSetTimeouts(hReq, effTimeout, effTimeout, effTimeout, effTimeout) != FALSE;
  });

  std::wstring headers = tokenHeader_;
  if (postBody != nullptr) {
    headers.append(L"Content-Type: application/json; charset=utf-8\r\n");
  }
  if (!headers.empty()) {
    InvokeWinHttpSync(slot, [&]() {
      return WinHttpAddRequestHeaders(
        hReq,
        headers.c_str(),
        static_cast<DWORD>(headers.size()),
        WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE) != FALSE;
    });
  }

  const void* bodyPtr = WINHTTP_NO_REQUEST_DATA;
  DWORD bodyLen = 0;
  if (postBody != nullptr && !postBody->empty()) {
    bodyPtr = postBody->data();
    bodyLen = static_cast<DWORD>(postBody->size());
  }

  const DWORD waitMs = static_cast<DWORD>(effTimeout) + 500u;
  const DWORD_PTR ctxVal = reinterpret_cast<DWORD_PTR>(slot.get());
  bool ok = false;
  const bool sentAndReceived =
    InvokeWinHttpAsync(
      slot,
      WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE,
      waitMs,
      nullptr,
      [&]() {
        return WinHttpSendRequest(
          hReq,
          WINHTTP_NO_ADDITIONAL_HEADERS,
          0,
          const_cast<void*>(bodyPtr),
          bodyLen,
          bodyLen,
          ctxVal) != FALSE;
      }) &&
    InvokeWinHttpAsync(
      slot,
      WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE,
      waitMs,
      nullptr,
      [&]() {
        return WinHttpReceiveResponse(hReq, nullptr) != FALSE;
      });

  if (sentAndReceived) {
    DWORD status = 0;
    DWORD statusSize = sizeof(status);
    if (InvokeWinHttpSync(slot, [&]() {
          return WinHttpQueryHeaders(
            hReq,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status,
            &statusSize,
            WINHTTP_NO_HEADER_INDEX) != FALSE;
        })) {
      outStatus = status;
    }

    while (!stopped_.load()) {
      DWORD avail = 0;
      if (!InvokeWinHttpAsync(
            slot,
            WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE,
            waitMs,
            &avail,
            [&]() { return WinHttpQueryDataAvailable(hReq, nullptr) != FALSE; })) {
        break;
      }
      if (avail == 0) {
        ok = (outStatus >= 200 && outStatus < 300);
        break;
      }
      DWORD toRead = std::min<DWORD>(avail, static_cast<DWORD>(sizeof(slot->readBuf)));
      DWORD readBytes = 0;
      if (!InvokeWinHttpAsync(
            slot,
            WINHTTP_CALLBACK_STATUS_READ_COMPLETE,
            waitMs,
            &readBytes,
            [&]() { return WinHttpReadData(hReq, slot->readBuf, toRead, nullptr) != FALSE; }) ||
          readBytes == 0) {
        break;
      }
      if (outBody.size() + readBytes <= kMaxResponseBytes) {
        outBody.append(slot->readBuf, readBytes);
      } else {
        break;
      }
    }
  }

  UnregisterWorkerSlot(slot);
  CloseHttpSlotOnExit(slot);
  return ok;
}

bool NetClient::DoFetchSnapshotSync(bool dedupe, bool autoFollow, const std::string& lockedConvId) {
  std::wstring path = BuildStatePath(L"/api/island-state", autoFollow, lockedConvId);
  DWORD status = 0;
  std::string payload;
  bool ok = HttpRequestSync(L"GET", path, nullptr, 2500, status, payload);
  if (stopped_.load()) return false;
  if (ok && !payload.empty()) {
    if (dedupe_.ShouldDispatch(payload, !dedupe)) {
      PushEvent(NetEvent{NetEvent::Kind::Snapshot, 0, true, std::move(payload)});
    }
    return true;
  }
  if (status == 404 || status == 405) {
    PushEvent(NetEvent{NetEvent::Kind::LegacyFallback, 0, false, ""});
    return false;
  }
  dedupe_.Reset();
  PushEvent(NetEvent{NetEvent::Kind::Error, 0, false, ""});
  return false;
}

void NetClient::PostJsonTaggedAsync(int reqId, std::string route, std::string jsonBody, int timeoutMs) {
  if (stopped_.load() || !hSession_ || host_.empty() || port_ == 0) {
    if (reqId > 0 && !stopped_.load()) {
      PushEvent(NetEvent{NetEvent::Kind::PostResult, reqId, false, ""});
    }
    return;
  }
  std::string body = jsonBody.empty() ? "{}" : std::move(jsonBody);
  std::wstring wRoute = Utf8ToWide(route);
  EnqueueWork([this, reqId, wRoute = std::move(wRoute), body = std::move(body), timeoutMs]() {
    DWORD status = 0;
    std::string resp;
    bool ok = HttpRequestSync(L"POST", wRoute, &body, timeoutMs, status, resp);
    if (reqId > 0 && !stopped_.load()) {
      PushEvent(NetEvent{NetEvent::Kind::PostResult, reqId, ok, ok ? std::move(resp) : ""});
    }
  });
}

void NetClient::FetchSnapshotNowAsync(bool dedupe) {
  if (stopped_.load() || !hSession_ || host_.empty() || port_ == 0) return;
  bool af = true;
  std::string locked;
  {
    std::lock_guard<std::mutex> lock(targetMu_);
    af = autoFollow_;
    locked = lockedConvId_;
  }
  EnqueueWork([this, dedupe, af, locked = std::move(locked)]() {
    DoFetchSnapshotSync(dedupe, af, locked);
  });
}

void NetClient::StartStream(bool autoFollow, std::string lockedConvId) {
  if (stopped_.load() || !hSession_ || host_.empty() || port_ == 0) return;
  {
    std::lock_guard<std::mutex> lock(targetMu_);
    autoFollow_ = autoFollow;
    lockedConvId_ = std::move(lockedConvId);
  }
  dedupe_.Reset();
  streamGen_.fetch_add(1);
  AbortActiveStream();
  if (wakeEvent_) SetEvent(wakeEvent_);
  if (!streamStarted_) {
    streamStarted_ = true;
    streamThread_ = std::thread(&NetClient::StreamThreadLoop, this);
  }
}

void NetClient::UpdateStreamTarget(bool autoFollow, std::string lockedConvId) {
  bool changed = false;
  {
    std::lock_guard<std::mutex> lock(targetMu_);
    if (autoFollow_ != autoFollow || lockedConvId_ != lockedConvId) {
      autoFollow_ = autoFollow;
      lockedConvId_ = std::move(lockedConvId);
      changed = true;
    }
  }
  if (changed && !stopped_.load()) {
    dedupe_.Reset();
    streamGen_.fetch_add(1);
    AbortActiveStream();
    if (wakeEvent_) SetEvent(wakeEvent_);
    if (!streamStarted_ && hSession_ && !host_.empty() && port_ > 0) {
      streamStarted_ = true;
      streamThread_ = std::thread(&NetClient::StreamThreadLoop, this);
    }
  }
}

void NetClient::StreamThreadLoop() {
  int backoffMs = 350;
  while (!stopped_.load()) {
    int myGen = streamGen_.load();
    bool af = true;
    std::string locked;
    {
      std::lock_guard<std::mutex> lock(targetMu_);
      af = autoFollow_;
      locked = lockedConvId_;
    }

    bool streamSupported = true;
    bool hadError = false;
    std::wstring path = BuildStatePath(L"/api/island-stream", af, locked);

    HINTERNET hConn = WinHttpConnect(hSession_, host_.c_str(), port_, 0);
    HINTERNET hReq = nullptr;
    if (hConn) {
      hReq = WinHttpOpenRequest(
        hConn,
        L"GET",
        path.c_str(),
        nullptr,
        WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,
        0);
    }

    if (!hConn || !hReq) {
      if (hReq) WinHttpCloseHandle(hReq);
      if (hConn) WinHttpCloseHandle(hConn);
      hadError = true;
    } else {
      auto slot = CreateAsyncSlot(hConn, hReq);
      if (!slot) {
        hadError = true;
      } else {
        bool abortedBeforeSend = false;
        {
          std::lock_guard<std::mutex> lock(streamHandleMu_);
          if (stopped_.load() || streamGen_.load() != myGen) {
            abortedBeforeSend = true;
          } else {
            activeStreamSlot_ = slot;
          }
        }

        if (abortedBeforeSend) {
          CloseHttpSlotOnExit(slot);
          continue;
        }

        InvokeWinHttpSync(slot, [&]() {
          return WinHttpSetTimeouts(hReq, 5000, 5000, 5000, 35000) != FALSE;
        });
        std::wstring headers = tokenHeader_ + L"Accept: text/event-stream\r\n";
        InvokeWinHttpSync(slot, [&]() {
          return WinHttpAddRequestHeaders(
            hReq,
            headers.c_str(),
            static_cast<DWORD>(headers.size()),
            WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE) != FALSE;
        });

        const DWORD_PTR ctxVal = reinterpret_cast<DWORD_PTR>(slot.get());
        const bool streamOpened =
          InvokeWinHttpAsync(
            slot,
            WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE,
            5500u,
            nullptr,
            [&]() {
              return WinHttpSendRequest(
                hReq,
                WINHTTP_NO_ADDITIONAL_HEADERS,
                0,
                WINHTTP_NO_REQUEST_DATA,
                0,
                0,
                ctxVal) != FALSE;
            }) &&
          InvokeWinHttpAsync(
            slot,
            WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE,
            35500u,
            nullptr,
            [&]() {
              return WinHttpReceiveResponse(hReq, nullptr) != FALSE;
            });

        if (streamOpened) {
          DWORD status = 0;
          DWORD statusSize = sizeof(status);
          InvokeWinHttpSync(slot, [&]() {
            return WinHttpQueryHeaders(
              hReq,
              WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
              WINHTTP_HEADER_NAME_BY_INDEX,
              &status,
              &statusSize,
              WINHTTP_NO_HEADER_INDEX) != FALSE;
          });

          if (status == 404 || status == 405) {
            streamSupported = false;
          } else if (status >= 200 && status < 300) {
            backoffMs = 350;
            SseParser parser;
            std::vector<std::string> events;
            while (!stopped_.load() && streamGen_.load() == myGen) {
              DWORD avail = 0;
              if (!InvokeWinHttpAsync(
                    slot,
                    WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE,
                    35500u,
                    &avail,
                    [&]() { return WinHttpQueryDataAvailable(hReq, nullptr) != FALSE; })) {
                if (!stopped_.load() && streamGen_.load() == myGen) {
                  hadError = true;
                }
                break;
              }
              if (avail == 0) {
                break;
              }
              DWORD toRead = std::min<DWORD>(avail, 4096u);
              DWORD readBytes = 0;
              if (!InvokeWinHttpAsync(
                    slot,
                    WINHTTP_CALLBACK_STATUS_READ_COMPLETE,
                    35500u,
                    &readBytes,
                    [&]() { return WinHttpReadData(hReq, slot->readBuf, toRead, nullptr) != FALSE; })) {
                if (!stopped_.load() && streamGen_.load() == myGen) {
                  hadError = true;
                }
                break;
              }
              if (readBytes == 0) {
                break;
              }
              events.clear();
              parser.FeedBytes(std::string_view(slot->readBuf, readBytes), events);
              for (std::string& evJson : events) {
                if (stopped_.load() || streamGen_.load() != myGen) break;
                if (dedupe_.ShouldDispatch(evJson, false)) {
                  PushEvent(NetEvent{NetEvent::Kind::Snapshot, 0, true, std::move(evJson)});
                }
              }
            }
          } else if (!stopped_.load() && streamGen_.load() == myGen) {
            hadError = true;
          }
        } else {
          if (!stopped_.load() && streamGen_.load() == myGen) {
            hadError = true;
          }
        }

        {
          std::lock_guard<std::mutex> lock(streamHandleMu_);
          if (activeStreamSlot_ == slot) {
            activeStreamSlot_.reset();
          }
        }
        CloseHttpSlotOnExit(slot);
      }
    }

    if (stopped_.load()) break;
    if (streamGen_.load() != myGen) {
      backoffMs = 350;
      continue;
    }

    if (!streamSupported) {
      dedupe_.Reset();
      while (!stopped_.load() && streamGen_.load() == myGen) {
        DoFetchSnapshotSync(true, af, locked);
        if (stopped_.load() || streamGen_.load() != myGen) break;
        if (wakeEvent_) {
          WaitForSingleObject(wakeEvent_, 1500);
        } else {
          Sleep(1500);
        }
      }
      backoffMs = 350;
      continue;
    }

    if (hadError) {
      dedupe_.Reset();
      PushEvent(NetEvent{NetEvent::Kind::Error, 0, false, ""});
    }

    if (wakeEvent_) {
      WaitForSingleObject(wakeEvent_, static_cast<DWORD>(backoffMs));
    } else {
      Sleep(static_cast<DWORD>(backoffMs));
    }
    if (streamGen_.load() == myGen) {
      backoffMs = std::min(5000, backoffMs + 400);
    } else {
      backoffMs = 350;
    }
  }
}

void NetClient::Stop() {
  bool wasStopped = stopped_.exchange(true);
  if (wasStopped) return;

  streamGen_.fetch_add(1);
  AbortActiveStream();
  AbortAllWorkerHandles();
  if (wakeEvent_) SetEvent(wakeEvent_);
  workCv_.notify_all();

  if (streamThread_.joinable()) {
    streamThread_.join();
  }
  for (auto& w : workers_) {
    if (w.joinable()) w.join();
  }
  workers_.clear();
}

} // namespace island
