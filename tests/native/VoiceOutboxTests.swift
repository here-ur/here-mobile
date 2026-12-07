import Foundation
import CryptoKit

@main struct VoiceOutboxTests {
  static func main() throws {
    let fm = FileManager.default
    let directory = fm.temporaryDirectory.appendingPathComponent("here-outbox-test-" + UUID().uuidString)
    try fm.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: directory) }
    let file = directory.appendingPathComponent("test.sealed")
    let key = SymmetricKey(size: .bits256)
    let store = try VoiceOutbox(file: file, key: key)
    let now = Date().timeIntervalSince1970 * 1000
    let text = "비공개 음성 기록: 오늘은 산책했어."
    try store.append(text: text, role: "user", at: now)
    let id = store.batches[0]["id"] as! String
    let encrypted = try Data(contentsOf: file)
    precondition(encrypted.range(of: Data(text.utf8)) == nil, "plaintext leaked")
    let reopened = try VoiceOutbox(file: file, key: key)
    precondition(reopened.batches[0]["id"] as? String == id, "retry identity changed")
    try reopened.append(text: "未配信の応答", role: "assistant", at: now)
    precondition(reopened.batches.count == 1, "unverified assistant output was queued")
    try reopened.removeFirst(id: "different-account-or-request")
    precondition(reopened.batches.count == 1, "wrong acknowledgment deleted a batch")

    // Simulate unavailable storage. Failed writes must not mutate the in-memory queue.
    try fm.removeItem(at: directory)
    do { try reopened.removeFirst(id: id); fatalError("write should fail") } catch { }
    precondition(reopened.batches.count == 1, "failed acknowledgment lost the retry")
    do { try reopened.append(text: "새 발언", role: "user", at: now); fatalError("write should fail") } catch { }
    precondition(reopened.batches.count == 1, "failed append was reported as persisted")
    try fm.createDirectory(at: directory, withIntermediateDirectories: true)
    try reopened.removeFirst(id: id)
    let empty = try VoiceOutbox(file: file, key: key)
    precondition(empty.batches.isEmpty)

    try Data("corrupted".utf8).write(to: file)
    do { _ = try VoiceOutbox(file: file, key: key); fatalError("corruption must fail closed") } catch { }
    let corrupt = try Data(contentsOf: file)
    precondition(corrupt == Data("corrupted".utf8), "corruption was silently overwritten")
    print("VoiceOutbox: encrypted persistence, stable retry IDs, delivery exclusion, write failure recovery and corruption checks passed")
  }
}
