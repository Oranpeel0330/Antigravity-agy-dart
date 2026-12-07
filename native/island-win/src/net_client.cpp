#include "net_client.h"

#include "config.h"

#include <algorithm>
#include <cstdio>

namespace island {

namespace {
constexpr size_t kMaxResponseBytes = 2u * 1024u * 1024u;

template <typename SlotPtr, typename Fn>
bool InvokeWinHttp(const SlotPtr& slot, Fn&& fn) {
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (!slot->state.BeginCall()) return false;
  }
  bool ok = fn();
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.EndCall()) {
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
    }
  }
  if (closeReq) WinHttpCloseHandle(closeReq);
  if (closeConn) WinHttpCloseHandle(closeConn);
  return ok;
}

template <typename SlotPtr>
void AbortHttpSlot(const SlotPtr& slot) {
  if (!slot) return;
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.RequestAbortImmediateClose()) {
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
    }
  }
  if (closeReq) WinHttpCloseHandle(closeReq);
  if (closeConn) WinHttpCloseHandle(closeConn);
}

template <typename SlotPtr>
void CloseHttpSlotOnExit(const SlotPtr& slot) {
  if (!slot) return;
  HINTERNET closeReq = nullptr;
  HINTERNET closeConn = nullptr;
  {
    std::lock_guard<std::mutex> lock(slot->mu);
    if (slot->state.Finish()) {
      closeReq = slot->hReq;
      closeConn = slot->hConn;
      slot->hReq = nullptr;
      slot->hConn = nullptr;
    }
  }
  if (closeReq) WinHttpCloseHandle(closeReq);
  if (closeConn) WinHttpCloseHandle(closeConn);
}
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
      0);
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

  auto slot = std::make_shared<ActiveHttpSlot>();
  slot->hConn = hConn;
  slot->hReq = hReq;
  RegisterWorkerSlot(slot);
  if (stopped_.load()) {
    UnregisterWorkerSlot(slot);
    CloseHttpSlotOnExit(slot);
    return false;
  }

  InvokeWinHttp(slot, [&]() {
    return WinHttpSetTimeouts(hReq, effTimeout, effTimeout, effTimeout, effTimeout) != FALSE;
  });

  std::wstring headers = tokenHeader_;
  if (postBody != nullptr) {
    headers.append(L"Content-Type: application/json; charset=utf-8\r\n");
  }
  if (!headers.empty()) {
    InvokeWinHttp(slot, [&]() {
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

  bool ok = false;
  const bool sentAndReceived =
    InvokeWinHttp(slot, [&]() {
      return WinHttpSendRequest(
        hReq,
        WINHTTP_NO_ADDITIONAL_HEADERS,
        0,
        const_cast<void*>(bodyPtr),
        bodyLen,
        bodyLen,
        0) != FALSE;
    }) &&
    InvokeWinHttp(slot, [&]() {
      return WinHttpReceiveResponse(hReq, nullptr) != FALSE;
    });

  if (sentAndReceived) {
    DWORD status = 0;
    DWORD statusSize = sizeof(status);
    if (InvokeWinHttp(slot, [&]() {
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

    char buf[8192];
    while (!stopped_.load()) {
      DWORD avail = 0;
      if (!InvokeWinHttp(slot, [&]() { return WinHttpQueryDataAvailable(hReq, &avail) != FALSE; })) {
        break;
      }
      if (avail == 0) {
        ok = (outStatus >= 200 && outStatus < 300);
        break;
      }
      DWORD toRead = std::min<DWORD>(avail, static_cast<DWORD>(sizeof(buf)));
      DWORD readBytes = 0;
      if (!InvokeWinHttp(slot, [&]() { return WinHttpReadData(hReq, buf, toRead, &readBytes) != FALSE; }) ||
          readBytes == 0) {
        break;
      }
      if (outBody.size() + readBytes <= kMaxResponseBytes) {
        outBody.append(buf, readBytes);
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
      auto slot = std::make_shared<ActiveHttpSlot>();
      slot->hConn = hConn;
      slot->hReq = hReq;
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

      InvokeWinHttp(slot, [&]() {
        return WinHttpSetTimeouts(hReq, 5000, 5000, 5000, 35000) != FALSE;
      });
      std::wstring headers = tokenHeader_ + L"Accept: text/event-stream\r\n";
      InvokeWinHttp(slot, [&]() {
        return WinHttpAddRequestHeaders(
          hReq,
          headers.c_str(),
          static_cast<DWORD>(headers.size()),
          WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE) != FALSE;
      });

      const bool streamOpened =
        InvokeWinHttp(slot, [&]() {
          return WinHttpSendRequest(
            hReq,
            WINHTTP_NO_ADDITIONAL_HEADERS,
            0,
            WINHTTP_NO_REQUEST_DATA,
            0,
            0,
            0) != FALSE;
        }) &&
        InvokeWinHttp(slot, [&]() {
          return WinHttpReceiveResponse(hReq, nullptr) != FALSE;
        });

      if (streamOpened) {
        DWORD status = 0;
        DWORD statusSize = sizeof(status);
        InvokeWinHttp(slot, [&]() {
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
          char buf[4096];
          while (!stopped_.load() && streamGen_.load() == myGen) {
            DWORD avail = 0;
            if (!InvokeWinHttp(slot, [&]() { return WinHttpQueryDataAvailable(hReq, &avail) != FALSE; })) {
              if (!stopped_.load() && streamGen_.load() == myGen) {
                hadError = true;
              }
              break;
            }
            if (avail == 0) {
              break;
            }
            DWORD toRead = std::min<DWORD>(avail, static_cast<DWORD>(sizeof(buf)));
            DWORD readBytes = 0;
            if (!InvokeWinHttp(slot, [&]() { return WinHttpReadData(hReq, buf, toRead, &readBytes) != FALSE; })) {
              if (!stopped_.load() && streamGen_.load() == myGen) {
                hadError = true;
              }
              break;
            }
            if (readBytes == 0) {
              break;
            }
            events.clear();
            parser.FeedBytes(std::string_view(buf, readBytes), events);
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
