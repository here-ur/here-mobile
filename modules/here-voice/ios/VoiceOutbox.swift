import Foundation
import CryptoKit
import Security

// Native-only writer. Voice-test outbox, not the full conversation database.
final class VoiceOutbox {
  private let file: URL
  private let key: SymmetricKey
  private(set) var batches: [[String: Any]] = []

  convenience init(scope: String) throws {
    let id = SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "here.voice.outbox", kSecAttrAccount as String: id]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { _, new in new } as CFDictionary, &result)
    let bytes: Data
    if status == errSecSuccess, let data = result as? Data { bytes = data }
    else if status == errSecItemNotFound {
      bytes = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
      let add = query.merging([kSecValueData as String: bytes,
        kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { _, new in new }
      guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw VoiceFailure("암호화 저장소를 열지 못했어요.") }
    } else { throw VoiceFailure("기기 잠금을 해제하고 다시 시작해 주세요.") }
    let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("VoiceOutbox", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try self.init(file: directory.appendingPathComponent(id + ".sealed"), key: SymmetricKey(data: bytes))
  }

  // File/key injection keeps persistence tests isolated from the user's Keychain.
  init(file: URL, key: SymmetricKey) throws {
    self.file = file; self.key = key
    var directory = file.deletingLastPathComponent()
    var excluded = URLResourceValues(); excluded.isExcludedFromBackup = true
    try directory.setResourceValues(excluded)
    if FileManager.default.fileExists(atPath: file.path) {
      let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(contentsOf: file)), using: key)
      guard let stored = try JSONSerialization.jsonObject(with: plain) as? [[String: Any]] else { throw VoiceFailure("저장된 기록을 확인하지 못했어요.") }
      batches = stored
    }
    let cutoff = Date().timeIntervalSince1970 * 1000 - 30 * 86400 * 1000
    batches.removeAll { batch in
      guard let messages = batch["messages"] as? [[String: Any]] else { return true }
      return messages.contains { ($0["at"] as? Double ?? 0) <= cutoff }
    }
    try persist()
  }
  func append(text: String, role: String, at: Double) throws {
    // Only user transcripts are uploaded until the server supports delivery metadata.
    guard role == "user", !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    var remainder = text
    var next = batches
    while !remainder.isEmpty {
      let part = String(remainder.prefix(4000))
      remainder.removeFirst(part.count)
      next.append(["id": UUID().uuidString, "messages": [["id": UUID().uuidString, "role": role, "content": part, "at": at]]])
    }
    try persist(next)
    batches = next
  }
  func removeFirst(id: String) throws {
    guard batches.first?["id"] as? String == id else { return }
    let next = Array(batches.dropFirst())
    try persist(next)
    batches = next
  }
  private func persist(_ next: [[String: Any]]? = nil) throws {
    let data = try JSONSerialization.data(withJSONObject: next ?? batches)
    guard let sealed = try AES.GCM.seal(data, using: key).combined else { throw VoiceFailure("임시 기록을 암호화하지 못했어요.") }
    #if os(iOS)
    try sealed.write(to: file, options: [.atomic, .completeFileProtectionUnlessOpen])
    #else
    try sealed.write(to: file, options: .atomic)
    #endif
  }
}

struct VoiceFailure: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}
