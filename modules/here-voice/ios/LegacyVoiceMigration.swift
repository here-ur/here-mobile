import Foundation
import CryptoKit
import Security

// One-way reader for the initial iOS prototype. New writes use the shared SQLCipher store.
enum LegacyVoiceMigration {
  private static func location(_ scope: String) -> (String, URL, String) {
    let id = SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
    let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("VoiceOutbox/" + id + ".sealed")
    let split = scope.lastIndex(of: "/")!
    return (id, file, "here.pending-call.\(scope[..<split]).\(scope[scope.index(after: split)...])")
  }
  static func read(scope: String) throws -> [String: Any] {
    let (id, file, pendingKey) = location(scope); var batches: [[String: Any]] = []
    if FileManager.default.fileExists(atPath: file.path) {
      let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "here.voice.outbox", kSecAttrAccount as String: id, kSecReturnData as String: true]
      var result: CFTypeRef?
      guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let bytes = result as? Data else { throw NSError(domain: "HereVoice", code: 2, userInfo: [NSLocalizedDescriptionKey: "기존 기록을 열려면 기기 잠금을 해제해 주세요."]) }
      let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(contentsOf: file)), using: SymmetricKey(data: bytes))
      guard let decoded = try JSONSerialization.jsonObject(with: plain) as? [[String: Any]] else { throw NSError(domain: "HereVoice", code: 3) }
      batches = decoded
    }
    var value: [String: Any] = ["batches": batches]
    if let callId = UserDefaults.standard.string(forKey: pendingKey) {
      value["pending"] = ["id": callId, "uncertain": UserDefaults.standard.bool(forKey: pendingKey + ".uncertain." + callId)]
    }
    return value
  }
  static func finish(scope: String, callId: String) throws {
    let (_, file, key) = location(scope)
    if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    if !callId.isEmpty && UserDefaults.standard.string(forKey: key) == callId {
      UserDefaults.standard.removeObject(forKey: key); UserDefaults.standard.removeObject(forKey: key + ".uncertain." + callId)
    }
  }
}
