import ExpoModulesCore
import AVFoundation
import UIKit
import WebRTC

// OS adapter only: no account, HTTP, transcript, prompt, turn or persistence policy.
public final class HereVoiceHostModule: Module {
  private var pulse: Timer?
  private var deadline: Timer?
  private var cleanupDeadline: Timer?
  private var observers: [NSObjectProtocol] = []
  private var cleanup: UIBackgroundTaskIdentifier = .invalid
  private var active = false

  public func definition() -> ModuleDefinition {
    Name("HereVoiceHost")
    Events("onPulse", "onStop")
    OnCreate { DispatchQueue.main.async { self.observe() } }
    OnDestroy { DispatchQueue.main.async { self.finish(); self.observers.forEach(NotificationCenter.default.removeObserver) } }
    AsyncFunction("requestMicrophone") { (promise: Promise) in
      AVAudioApplication.requestRecordPermission { promise.resolve($0) }
    }
    AsyncFunction("begin") { try self.begin() }.runOnQueue(.main)
    AsyncFunction("beginCleanup") { self.beginCleanup() }.runOnQueue(.main)
    AsyncFunction("finish") { self.finish() }.runOnQueue(.main)
    Function("armDeadline") { (seconds: Double) in
      DispatchQueue.main.async {
        guard self.active else { return }; self.deadline?.invalidate()
        self.deadline = Timer.scheduledTimer(withTimeInterval: max(0.01, seconds), repeats: false) { [weak self] _ in self?.stopMedia("음성 이용 시간이 끝났어요.") }
      }
    }
    Function("setInputTracks") { (_: [String], _: Int) in }
    Function("setOutputTrack") { (_: Int, _: String) in }
    AsyncFunction("protectDatabase") { (path: String) in
      var directory = URL(fileURLWithPath: path).deletingLastPathComponent()
      var values = URLResourceValues(); values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
    }
    AsyncFunction("readLegacy") { (scope: String) in try LegacyVoiceMigration.read(scope: scope) }
    AsyncFunction("finishLegacy") { (scope: String, callId: String) in try LegacyVoiceMigration.finish(scope: scope, callId: callId) }
  }
  private func begin() throws {
    guard UIApplication.shared.applicationState == .active, UIApplication.shared.isProtectedDataAvailable else {
      throw NSError(domain: "HereVoice", code: 1, userInfo: [NSLocalizedDescriptionKey: "기기 잠금을 해제하고 앱에서 다시 시작해 주세요."])
    }
    endCleanup()
    let audio = RTCAudioSession.sharedInstance(); audio.lockForConfiguration(); defer { audio.unlockForConfiguration() }
    let config = RTCAudioSessionConfiguration.webRTC()
    config.category = AVAudioSession.Category.playAndRecord.rawValue
    config.mode = AVAudioSession.Mode.voiceChat.rawValue
    config.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
    audio.useManualAudio = true
    try audio.setConfiguration(config, active: true); audio.isAudioEnabled = true
    active = true; pulse?.invalidate()
    pulse = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.sendEvent("onPulse", [:]) }
  }
  private func beginCleanup() {
    releaseAudio()
    deadline?.invalidate()
    guard cleanup == .invalid else { return }
    cleanupDeadline = Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { [weak self] _ in self?.finish() }
    cleanup = UIApplication.shared.beginBackgroundTask(withName: "Finish voice session") { [weak self] in self?.finish() }
  }
  private func endCleanup() {
    cleanupDeadline?.invalidate(); cleanupDeadline = nil
    if cleanup != .invalid { UIApplication.shared.endBackgroundTask(cleanup); cleanup = .invalid }
  }
  private func releaseAudio() {
    guard active else { return }
    active = false
    let audio = RTCAudioSession.sharedInstance(); audio.lockForConfiguration(); defer { audio.unlockForConfiguration() }
    audio.isAudioEnabled = false; try? audio.setActive(false)
  }
  private func finish() {
    releaseAudio()
    pulse?.invalidate(); pulse = nil; deadline?.invalidate(); deadline = nil; endCleanup()
  }
  private func stopMedia(_ reason: String) {
    guard active else { return }
    // Mute natively before notifying JS; a busy JS thread cannot postpone the OS stop.
    beginCleanup(); sendEvent("onStop", ["reason": reason])
  }
  private func observe() {
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main) { [weak self] _ in self?.stopMedia("화면이 잠겨 대화를 마쳤어요.") })
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] event in
      if let value = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, value == AVAudioSession.InterruptionType.began.rawValue { self?.stopMedia("다른 오디오가 시작되어 대화를 마쳤어요.") }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] event in
      if let value = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt, value == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { self?.stopMedia("오디오 기기 연결이 해제되어 대화를 마쳤어요.") }
    })
  }
}
