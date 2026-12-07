import Foundation
import AVFoundation
import UIKit
import WebRTC

// All mutable state is confined to the main queue. WebRTC callbacks hop to main.
final class VoiceEngine: NSObject {
  static let shared = VoiceEngine()
  var onChange: (([String: Any]) -> Void)?
  private(set) var visualLevel = 0.0
  private var phase = "idle", message = "", caption = "", captionRole = "", warning = ""
  private var callId = "", user = "", base = "", token = ""
  private var muted = false, started = false, closing = false, creating = false, memory = false
  private var generation = UUID(), revision = 0
  private var connectedAt: TimeInterval = 0, deadline: TimeInterval = 0
  private var peer: RTCPeerConnection?, channel: RTCDataChannel?, mic: RTCAudioTrack?, output: RTCAudioTrack?
  private var clock: Timer?, startupTimeout: Timer?, credentialsTimeout: Timer?
  private var work: Task<Void, Never>?, debounce: Task<Void, Never>?, flushing = false
  private var polling = false, lastPoll = Date.distantPast, quietAt = ProcessInfo.processInfo.systemUptime
  private var gate = false, delegation: String?, seen = Set<String>()
  private var messages: [[String: Any]] = [], partial: [String: String] = [:]
  private var segmentTimers: [String: Timer] = [:]
  private var acknowledgments: [String: (Result<Void, Error>) -> Void] = [:]
  private var outbox: VoiceOutbox?
  private var nextUpload = Date.distantPast
  private var requestedDelegations = Set<String>()
  private var seenDelegations = Set<String>()
  private var maximumDuration = 0.0
  private let factory: RTCPeerConnectionFactory = { RTCInitializeSSL(); return RTCPeerConnectionFactory() }()

  private override init() {
    super.init()
    NotificationCenter.default.addObserver(self, selector: #selector(protectedDataLost), name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
  }

  func snapshot() -> [String: Any] {
    let now = ProcessInfo.processInfo.systemUptime
    return ["phase": phase, "muted": muted, "message": message, "caption": caption, "captionRole": captionRole,
      "elapsed": connectedAt > 0 ? Int(now - connectedAt) : 0,
      "remaining": deadline > 0 ? max(0, Int(deadline - now)) : 0, "callId": callId, "storageWarning": warning]
  }
  private func emit() { onChange?(snapshot()) }
  func reset() throws {
    guard peer == nil, !creating, !closing, phase != "preparing" else { throw VoiceFailure("통화가 종료된 뒤 로그아웃해 주세요.") }
    generation = UUID(); clock?.invalidate(); work?.cancel(); debounce?.cancel()
    token = ""; user = ""; outbox = nil; caption = ""; captionRole = ""; messages = []; partial = [:]
    polling = false; nextUpload = .distantPast
    phase = "idle"; message = ""; warning = ""; emit()
  }
  private func pendingKey(_ account: String, _ host: String) -> String { "here.pending-call.\(host).\(account)" }
  private var uncertainKey: String { pendingKey(user, base) + ".uncertain." + callId }

  func refreshCredentials(base: String, token: String, user: String, expires: Double) {
    guard self.base == base, self.user == user, !token.isEmpty, expires > Date().timeIntervalSince1970 + 30 else { return }
    self.token = token
    if closing { pollClose(); return }
    guard peer != nil || phase == "preparing" else { return }
    credentialsTimeout?.invalidate()
    credentialsTimeout = Timer.scheduledTimer(withTimeInterval: expires - Date().timeIntervalSince1970 - 30, repeats: false) { [weak self] _ in
      self?.stop(reason: "로그인 갱신을 위해 대화를 마쳤어요. 다시 시작할 수 있어요.")
    }
  }

  func start(base: String, token: String, user: String, expires: Double) throws {
    guard ["idle", "ended", "error"].contains(phase), !creating, peer == nil else { throw VoiceFailure("이전 통화를 정리하고 있어요.") }
    guard let url = URL(string: base), url.scheme == "https", !token.isEmpty, !user.isEmpty else { throw VoiceFailure("로그인을 다시 확인해 주세요.") }
    guard expires - Date().timeIntervalSince1970 > 90 else { throw VoiceFailure("로그인 상태를 갱신한 뒤 다시 시작해 주세요.") }
    if UserDefaults.standard.string(forKey: pendingKey(user, base)) != nil {
      recover(base: base, token: token, user: user)
      throw VoiceFailure("이전 연결 종료를 확인하고 있어요. 잠시 뒤 다시 시작해 주세요.")
    }
    self.base = base; self.token = token; self.user = user
    outbox = try VoiceOutbox(scope: base + "/" + user)
    generation = UUID(); let epoch = generation
    callId = UUID().uuidString; phase = "preparing"; message = ""; warning = ""
    caption = ""; captionRole = ""; started = false; closing = false; muted = false
    connectedAt = 0; deadline = 0; gate = false; revision = 0; messages = []; partial = [:]; seen = []; delegation = nil
    requestedDelegations = []; seenDelegations = []; nextUpload = .distantPast; maximumDuration = 0
    emit()
    AVAudioApplication.requestRecordPermission { allowed in
      DispatchQueue.main.async {
        guard epoch == self.generation, !self.closing else { return }
        guard allowed else { self.finish(message: "설정에서 마이크 접근을 허용해 주세요.", error: true); return }
        Task { @MainActor in
          do {
            let consent = try await self.request("/api/memory-consent")
            guard epoch == self.generation, !self.closing else { return }
            guard consent["required"] as? Bool == false else { throw VoiceFailure("대화 이용 동의를 확인해 주세요.") }
            let quota = try await self.request("/api/quota")
            guard epoch == self.generation, !self.closing else { return }
            guard let voice = quota["voice"] as? [String: Any], let limit = voice["call_limit_seconds"] as? Double, limit.isFinite, limit > 0 else { throw VoiceFailure("음성 이용 시간을 확인하지 못했어요.") }
            if voice["active_call"] as? Bool == true { throw VoiceFailure("다른 음성 연결이 아직 종료되지 않았어요.") }
            self.maximumDuration = limit
            try await self.connect(epoch: epoch)
          } catch {
            guard epoch == self.generation else { return }
            self.stop(reason: error.localizedDescription)
          }
        }
      }
    }
    credentialsTimeout?.invalidate()
    credentialsTimeout = Timer.scheduledTimer(withTimeInterval: max(1, expires - Date().timeIntervalSince1970 - 30), repeats: false) { [weak self] _ in
      self?.stop(reason: "로그인 갱신을 위해 대화를 마쳤어요. 다시 시작할 수 있어요.")
    }
  }

  @MainActor private func connect(epoch: UUID) async throws {
    let audio = RTCAudioSession.sharedInstance()
    audio.lockForConfiguration()
    let audioConfig = RTCAudioSessionConfiguration.webRTC()
    audioConfig.category = AVAudioSession.Category.playAndRecord.rawValue
    audioConfig.mode = AVAudioSession.Mode.voiceChat.rawValue
    audioConfig.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
    do { try audio.setConfiguration(audioConfig, active: true) }
    catch { audio.unlockForConfiguration(); throw error }
    audio.unlockForConfiguration()
    let config = RTCConfiguration(); config.sdpSemantics = .unifiedPlan
    guard let connection = factory.peerConnection(with: config, constraints: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil), delegate: self) else { throw VoiceFailure("음성 연결을 만들지 못했어요.") }
    peer = connection
    let source = factory.audioSource(with: RTCMediaConstraints(mandatoryConstraints: ["googEchoCancellation": "true", "googNoiseSuppression": "true"], optionalConstraints: nil))
    mic = factory.audioTrack(with: source, trackId: "here-microphone")
    mic?.isEnabled = false
    if let mic { connection.add(mic, streamIds: ["here-audio"]) }
    let channelConfig = RTCDataChannelConfiguration(); channelConfig.isNegotiated = true; channelConfig.channelId = 4
    channel = connection.dataChannel(forLabel: "live-events", configuration: channelConfig); channel?.delegate = self
    let offer: RTCSessionDescription = try await withCheckedThrowingContinuation { next in
      connection.offer(for: RTCMediaConstraints(mandatoryConstraints: ["OfferToReceiveAudio": "true"], optionalConstraints: nil)) { sdp, error in
        if let sdp { next.resume(returning: sdp) } else { next.resume(throwing: error ?? VoiceFailure("음성 연결 정보를 만들지 못했어요.")) }
      }
    }
    try await withCheckedThrowingContinuation { (next: CheckedContinuation<Void, Error>) in
      connection.setLocalDescription(offer) { error in if let error { next.resume(throwing: error) } else { next.resume() } }
    }
    // Gather host candidates before posting the complete offer. No fabricated TURN credentials.
    for _ in 0..<50 {
      if connection.iceGatheringState == .complete { break }
      try await Task.sleep(nanoseconds: 100_000_000)
      guard epoch == generation, !closing else { throw CancellationError() }
    }
    guard epoch == generation, !closing else { throw CancellationError() }
    UserDefaults.standard.set(callId, forKey: pendingKey(user, base))
    UserDefaults.standard.set(true, forKey: uncertainKey)
    creating = true
    defer { creating = false }
    let result = try await request("/api/live", body: ["sdp": connection.localDescription?.sdp ?? offer.sdp, "dcid": 4, "callId": callId, "meteringVersion": 2], timeout: 65)
    guard epoch == generation else { return }
    if closing { try? await closeRemote(); return }
    guard let sdp = result["sdp"] as? String, sdp.hasPrefix("v=0") else { throw VoiceFailure("서버의 음성 연결 정보를 확인하지 못했어요.") }
    memory = result["memory"] as? Bool ?? false
    try await withCheckedThrowingContinuation { (next: CheckedContinuation<Void, Error>) in
      connection.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp)) { error in if let error { next.resume(throwing: error) } else { next.resume() } }
    }
    guard epoch == generation, !closing else { return }
    if !started { startupTimeout = Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { [weak self] _ in self?.stop(reason: "음성 연결이 지연돼 종료했어요. 다시 시도해 주세요.") } }
    startClock()
  }

  private func startClock() {
    clock?.invalidate()
    clock = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.tick() }
  }
  private func tick() {
    if closing {
      if Date().timeIntervalSince(lastPoll) > 2 { lastPoll = Date(); pollClose() }
      return
    }
    let epoch = generation
    peer?.statistics { [weak self] report in
      DispatchQueue.main.async {
        guard let self, self.generation == epoch, !self.closing else { return }
        var input = 0.0, remote = 0.0
        for stat in report.statistics.values {
          let level = (stat.values["audioLevel"] as? NSNumber)?.doubleValue ?? 0
          if stat.type == "media-source" { input = max(input, level) }
          if stat.type == "inbound-rtp" { remote = max(remote, level) }
        }
        // Transport audio level drives a decoration, never claims exact heard-word alignment.
        self.visualLevel = min(1, max(self.muted ? 0 : input, self.gate ? 0 : remote) * 3)
        if remote > 0.015 { self.quietAt = ProcessInfo.processInfo.systemUptime }
        if self.started && !self.gate {
          self.phase = remote > 0.015 ? "speaking" : "listening"
        }
      }
    }
    if deadline > 0 && ProcessInfo.processInfo.systemUptime >= deadline { stop(reason: "음성 이용 시간이 끝났어요."); return }
    if Date().timeIntervalSince(lastPoll) >= 1 {
      lastPoll = Date(); emit()
      if started && !polling { pollStatus() }
      flushOutbox()
    }
  }

  func setMuted(_ value: Bool) {
    muted = value; mic?.isEnabled = started && !closing && !value
    send(["type": value ? "session.input_audio.mute" : "session.input_audio.unmute"]); emit()
  }
  func stop(reason: String) {
    guard !["idle", "ended"].contains(phase) else { return }
    closing = true; phase = "ending"; message = reason; visualLevel = 0
    mic?.isEnabled = false; output?.isEnabled = false
    revision += 1; work?.cancel(); debounce?.cancel(); startupTimeout?.invalidate(); credentialsTimeout?.invalidate()
    for role in Array(partial.keys) { settle(role) }
    send(["type": "session.close"])
    emit()
    if UserDefaults.standard.string(forKey: pendingKey(user, base)) == nil && !creating { finish(message: reason); return }
    startClock(); pollClose()
  }

  func recover(base: String, token: String, user: String) {
    guard !creating, peer == nil, phase != "preparing", !token.isEmpty else { return }
    if closing && (self.user != user || self.base != base) { return }
    if self.user != user || self.base != base {
      generation = UUID(); polling = false; outbox = nil; caption = ""; captionRole = ""
      messages = []; partial = [:]; nextUpload = .distantPast
    }
    self.base = base; self.token = token; self.user = user
    if outbox == nil { outbox = try? VoiceOutbox(scope: base + "/" + user) }
    flushOutbox()
    guard let pending = UserDefaults.standard.string(forKey: pendingKey(user, base)) else { return }
    callId = pending; closing = true; phase = "ending"; message = "이전 연결을 정리하고 있어요."
    emit(); startClock(); pollClose()
  }
  private func pollClose() {
    guard !polling else { return }; polling = true
    let epoch = generation
    Task { @MainActor in
      defer { if epoch == self.generation { self.polling = false } }
      try? await self.closeRemote()
      guard epoch == self.generation, !self.creating else { return }
      do {
        if UserDefaults.standard.bool(forKey: self.uncertainKey) {
          // A lost POST response is not proof that the server never received it.
          // Require this call's ledger row before allowing an empty account lock to finish recovery.
          let known = try await self.request("/api/live/status?callId=\(self.callId)", timeout: 5)
          guard epoch == self.generation, self.closing, known["closed"] is Bool else { return }
          UserDefaults.standard.removeObject(forKey: self.uncertainKey)
        }
        let quota = try await self.request("/api/quota")
        guard epoch == self.generation, self.closing, !self.creating else { return }
        if let voice = quota["voice"] as? [String: Any], voice["active_call"] as? Bool == false {
          self.finish(message: self.message)
        }
      } catch {
        guard epoch == self.generation, self.closing else { return }
        self.message = "마이크는 꺼졌어요. 서버의 종료 확인을 기다리고 있어요."
        self.emit()
      }
    }
  }
  @MainActor private func closeRemote() async throws { _ = try await request("/api/live/close", body: ["callId": callId], timeout: 8) }

  private func finish(message: String, error: Bool = false) {
    generation = UUID(); polling = false
    clock?.invalidate(); startupTimeout?.invalidate(); credentialsTimeout?.invalidate()
    work?.cancel(); debounce?.cancel()
    for timer in segmentTimers.values { timer.invalidate() }; segmentTimers = [:]
    let waits = acknowledgments; acknowledgments = [:]
    for done in waits.values { done(.failure(CancellationError())) }
    mic?.isEnabled = false; output?.isEnabled = false
    channel?.delegate = nil; peer?.delegate = nil; channel?.close(); peer?.close()
    channel = nil; peer = nil; mic = nil; output = nil
    if !creating {
      UserDefaults.standard.removeObject(forKey: pendingKey(user, base))
      UserDefaults.standard.removeObject(forKey: uncertainKey)
    }
    flushOutbox()
    phase = error ? "error" : "ended"; self.message = message
    visualLevel = 0; closing = false; started = false; gate = false
    let audio = RTCAudioSession.sharedInstance(); audio.lockForConfiguration()
    try? audio.setActive(false); audio.unlockForConfiguration()
    emit()
  }

  private func pollStatus() {
    polling = true; let epoch = generation
    Task { @MainActor in
      defer { if epoch == self.generation { self.polling = false } }
      do {
        let before = ProcessInfo.processInfo.systemUptime
        let result = try await self.request("/api/live/status?callId=\(self.callId)", timeout: 5)
        guard epoch == self.generation, !self.closing else { return }
        if result["closed"] as? Bool == true { self.stop(reason: "음성 대화가 종료됐어요."); return }
        if result["started"] as? Bool == true, let end = result["deadline_at"] as? Double, let server = result["server_now"] as? Double {
          self.deadline = before + max(0, end - server)
        }
      } catch { /* Server watcher remains authoritative. Retry while native deadline bounds the call. */ }
    }
  }

  @MainActor private func request(_ path: String, body: [String: Any]? = nil, timeout: Double = 15) async throws -> [String: Any] {
    let createMarker = path == "/api/live" ? uncertainKey : nil
    guard let url = URL(string: base + path) else { throw VoiceFailure("서버 주소를 확인해 주세요.") }
    var req = URLRequest(url: url, timeoutInterval: timeout)
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.cachePolicy = .reloadIgnoringLocalCacheData
    if let body { req.httpMethod = "POST"; req.httpBody = try JSONSerialization.data(withJSONObject: body) }
    if path.contains("delegate") || path.contains("context") { req.setValue(callId, forHTTPHeaderField: "x-here-voice-call") }
    let (data, response) = try await URLSession.shared.data(for: req)
    guard data.count < 1_000_000, let http = response as? HTTPURLResponse,
          let result = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { throw VoiceFailure("서버 응답을 확인하지 못했어요.") }
    if let createMarker, http.statusCode < 500 { UserDefaults.standard.removeObject(forKey: createMarker) }
    guard (200..<300).contains(http.statusCode) else { throw VoiceFailure(result["error"] as? String ?? "음성 요청을 처리하지 못했어요.") }
    return result
  }

  private func send(_ event: [String: Any]) {
    guard let channel, channel.readyState == .open, let data = try? JSONSerialization.data(withJSONObject: event) else { return }
    channel.sendData(RTCDataBuffer(data: data, isBinary: false))
  }
  private func accept(_ event: [String: Any]) {
    if let id = event["event_id"] as? String {
      guard seen.insert(id).inserted else { return }
      if seen.count > 2048 { seen = [id] }
    }
    let type = event["type"] as? String ?? ""
    if type == "session.thinking.appended", let id = event["client_event_id"] as? String {
      acknowledgments.removeValue(forKey: id)?(.success(())); return
    }
    if type == "session.closed" {
      for role in Array(partial.keys) { settle(role) }
      // A provider event confirms transport closure; quota polling confirms the account lock is released.
      stop(reason: message.isEmpty ? "대화를 마쳤어요." : message); return
    }
    guard !closing else { return }
    if type == "session.started" && !started {
      started = true; startupTimeout?.invalidate(); connectedAt = ProcessInfo.processInfo.systemUptime
      deadline = connectedAt + maximumDuration
      phase = "listening"; setMuted(muted); pollStatus(); startClock(); return
    }
    if type == "error" { stop(reason: "음성 연결에 문제가 생겼어요. 다시 시작해 주세요."); return }
    if type == "session.delegation.created", let d = event["delegation"] as? [String: Any], d["target"] as? String == "client", let id = d["id"] as? String {
      guard !seenDelegations.contains(id), id.count <= 200 else { return }
      seenDelegations.insert(id)
      delegation = id
      if !contextMessages().isEmpty { gate = true; output?.isEnabled = false; phase = "thinking" }
      scheduleReply(); return
    }
    let role = type == "session.input_transcript.delta" ? "user" : type == "session.output_transcript.delta" ? "assistant" : ""
    guard !role.isEmpty, let delta = event["delta"] as? String, !delta.isEmpty, delta.count < 8000 else { return }
    if role == "assistant" && gate { return }
    if role == "user" {
      revision += 1; work?.cancel(); gate = true; output?.isEnabled = false; phase = "thinking"
      send(["type": "session.instructions.append", "delegation_id": NSNull(), "content": "사용자 맥락을 조회하는 동안 말하지 말고 기다리세요."])
    }
    partial[role, default: ""] += delta
    if (partial[role]?.count ?? 0) > 7000 { settle(role) }
    caption = partial[role] ?? delta; captionRole = role; emit()
    segmentTimers[role]?.invalidate()
    segmentTimers[role] = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: false) { [weak self] _ in self?.settle(role) }
    if role == "user" { scheduleReply() }
  }

  private func settle(_ role: String) {
    segmentTimers[role]?.invalidate(); segmentTimers[role] = nil
    guard let text = partial.removeValue(forKey: role), !text.isEmpty else { return }
    messages.append(["role": role, "content": text]); if messages.count > 24 { messages.removeFirst() }
    if memory && role == "user" {
      do { try outbox?.append(text: text, role: role, at: Date().timeIntervalSince1970 * 1000) }
      catch { warning = "이번 발언을 기기에 저장하지 못했어요."; emit() }
    }
  }
  private func contextMessages() -> [[String: Any]] {
    var list = messages
    if let text = partial["user"], !text.isEmpty { list.append(["role": "user", "content": text]) }
    guard let last = list.lastIndex(where: { $0["role"] as? String == "user" }) else { return [] }
    return Array(list[...last].suffix(16)).map { ["role": $0["role"]!, "content": String(($0["content"] as? String ?? "").suffix(1600))] }
  }
  private func scheduleReply() {
    debounce?.cancel()
    debounce = Task { @MainActor in
      do { try await Task.sleep(nanoseconds: 400_000_000); try Task.checkCancellation() } catch { return }
      self.runReply()
    }
  }
  private func runReply() {
    guard started, !closing, gate else { return }
    let input = contextMessages(); guard !input.isEmpty else { return }
    let version = revision, epoch = generation, delegationId = delegation
    work?.cancel()
    work = Task { @MainActor in
      do {
        if self.memory {
          let result = try await self.request("/api/live/context", body: ["messages": input], timeout: 15)
          try Task.checkCancellation()
          guard let context = result["context"] else { throw VoiceFailure("대화 맥락을 확인하지 못했어요.") }
          let data = try JSONSerialization.data(withJSONObject: ["backend_context": context])
          let content = String(decoding: data, as: UTF8.self)
          for chunk in Self.chunks(content) { try await self.appendContext(chunk) }
        }
        try Task.checkCancellation()
        guard epoch == self.generation, version == self.revision, !self.closing else { return }
        var reply: String?
        if let id = delegationId {
          let requestKey = "\(id):\(version)"
          guard !self.requestedDelegations.contains(requestKey) else { throw VoiceFailure("답변 요청이 중단됐어요. 다시 연결해 주세요.") }
          // The current server has no request ledger. Never replay an uncertain paid request.
          self.requestedDelegations.insert(requestKey)
          let result = try await self.request("/api/live/delegate", body: ["messages": input], timeout: 110)
          try Task.checkCancellation()
          guard let text = result["reply"] as? String, !text.isEmpty else { throw VoiceFailure("답변을 받지 못했어요.") }
          reply = text
          if self.delegation == id { self.delegation = nil }
        }
        // Check the media boundary after all awaited work, immediately before opening playback.
        let until = ProcessInfo.processInfo.systemUptime + 8
        self.quietAt = ProcessInfo.processInfo.systemUptime
        while ProcessInfo.processInfo.systemUptime - self.quietAt < 0.3 {
          try await Task.sleep(nanoseconds: 50_000_000); try Task.checkCancellation()
          if ProcessInfo.processInfo.systemUptime > until { throw VoiceFailure("이전 음성을 정리하지 못했어요. 다시 연결해 주세요.") }
        }
        guard epoch == self.generation, version == self.revision, !self.closing else { return }
        self.gate = false; self.output?.isEnabled = true; self.phase = "listening"
        self.send(["type": "session.instructions.append", "delegation_id": NSNull(), "content": "지금 전달된 최신 사용자 맥락을 바탕으로 마지막 사용자 발언에 답하세요."])
        if let reply, let id = delegationId { self.send(["type": "session.commentary.append", "delegation_id": id, "content": reply]) }
        self.emit()
      } catch is CancellationError { }
      catch {
        if epoch == self.generation && version == self.revision && !self.closing { self.stop(reason: error.localizedDescription) }
      }
    }
  }
  static func chunks(_ text: String) -> [String] {
    var chunks: [String] = [], chunk = ""
    for scalar in text.unicodeScalars {
      let next = String(scalar)
      if (chunk + next).utf8.count > 440 { chunks.append(chunk); chunk = "" }
      chunk += next
    }
    if !chunk.isEmpty { chunks.append(chunk) }; return chunks
  }
  @MainActor private func appendContext(_ text: String) async throws {
    let id = UUID().uuidString
    try await withCheckedThrowingContinuation { (next: CheckedContinuation<Void, Error>) in
      acknowledgments[id] = { next.resume(with: $0) }
      send(["type": "session.thinking.append", "delegation_id": NSNull(), "content": text, "event_id": id])
      DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
        self?.acknowledgments.removeValue(forKey: id)?(.failure(VoiceFailure("대화 맥락 전달이 지연됐어요.")))
      }
    }
  }
  private func flushOutbox() {
    guard !flushing, Date() >= nextUpload, let store = outbox, let batch = store.batches.first, let id = batch["id"] as? String else { return }
    flushing = true
    let epoch = generation
    Task { @MainActor in
      defer { self.flushing = false }
      do {
        let result = try await self.request("/api/conversations", body: batch)
        guard epoch == self.generation, result["saved"] as? Bool == true else { return }
        try store.removeFirst(id: id); self.warning = ""
        // Continue after the request's defer releases the single-writer guard, even when idle.
        DispatchQueue.main.async { [weak self] in
          guard let self, epoch == self.generation else { return }; self.flushOutbox()
        }
      } catch { if epoch == self.generation { self.nextUpload = Date().addingTimeInterval(30); self.warning = "기록 저장을 기다리고 있어요. 기기의 암호화된 기록은 유지돼요." } }
      if epoch == self.generation { self.emit() }
    }
  }

  @objc private func protectedDataLost() {
    DispatchQueue.main.async { if self.peer != nil || self.creating || self.phase == "preparing" { self.stop(reason: "화면이 잠겨 대화를 마쳤어요.") } }
  }
  @objc private func audioInterrupted(_ event: Notification) {
    if let value = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
       value == AVAudioSession.InterruptionType.began.rawValue {
      DispatchQueue.main.async { if self.peer != nil { self.stop(reason: "다른 오디오가 시작되어 대화를 마쳤어요.") } }
    }
  }
  @objc private func routeChanged(_ event: Notification) {
    if let value = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
       value == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
      DispatchQueue.main.async { if self.peer != nil { self.stop(reason: "오디오 기기 연결이 해제되어 대화를 마쳤어요.") } }
    }
  }
}

extension VoiceEngine: RTCPeerConnectionDelegate, RTCDataChannelDelegate {
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
    DispatchQueue.main.async { if peerConnection === self.peer { self.output = stream.audioTracks.first; self.output?.isEnabled = !self.gate && !self.closing } }
  }
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
  func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
    DispatchQueue.main.async { if peerConnection === self.peer && newState == .failed { self.stop(reason: "네트워크 연결이 끊겨 대화를 마쳤어요.") } }
  }
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams: [RTCMediaStream]) {
    DispatchQueue.main.async { if peerConnection === self.peer { self.output = rtpReceiver.track as? RTCAudioTrack; self.output?.isEnabled = !self.gate && !self.closing } }
  }
  func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
    DispatchQueue.main.async { if dataChannel === self.channel && dataChannel.readyState == .closed && !self.closing { self.stop(reason: "음성 연결이 종료됐어요.") } }
  }
  func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
    guard buffer.data.count < 256_000, let event = (try? JSONSerialization.jsonObject(with: buffer.data)) as? [String: Any] else { return }
    DispatchQueue.main.async { if dataChannel === self.channel { self.accept(event) } }
  }
}
