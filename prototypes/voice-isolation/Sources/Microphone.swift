import AVFoundation
import SwiftUI

// The audio tap only copies PCM. Conversion and inference stay on one worker.
private final class StreamWorker {
    let queue = DispatchQueue(label: "here.isolation", qos: .userInitiated)
    private let converter: AVAudioConverter
    private let outputFormat = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
    private let engine: Isolator
    private let profile: Data?
    private var input = PCM(), output = PCM(), consumed = 0
    private var finished = false
    var completion: ((Result<(Data?,Comparison?), Error>) -> Void)?

    init(format: AVAudioFormat, profile: Data?) throws {
        guard let converter = AVAudioConverter(from: format, to: outputFormat) else { throw Failure.audio }
        self.converter = converter
        self.profile = profile
        engine = try model()
    }

    func push(_ buffer: AVAudioPCMBuffer) {
        if finished { return }
        do {
            let capacity = ceil(Double(buffer.frameLength)*16000/buffer.format.sampleRate)+256
            guard let dest = AVAudioPCMBuffer(pcmFormat: outputFormat,frameCapacity: UInt32(capacity)) else { throw Failure.audio }
            var used = false
            var error: NSError?
            let status = converter.convert(to: dest, error: &error) { _, state in
                if used { state.pointee = .noDataNow; return nil }
                used = true; state.pointee = .haveData; return buffer
            }
            guard status != .error, let samples = dest.floatChannelData else { throw Failure.audio }
            input.append(contentsOf: UnsafeBufferPointer(start: samples[0], count: Int(dest.frameLength)))
            if let profile {
                while input.count-consumed >= 800 {
                    let block = Array(input[consumed..<consumed+800])
                    output += PCM(try engine.process(block.bytes, profile:profile))
                    consumed += 800
                }
                if consumed >= 160000 {
                    finished = true
                    let original = Array(input.prefix(160000-latencySamples))
                    let clean = Array(output[latencySamples..<160000])
                    completion?(.success((nil,Comparison(title:"내 녹음",original:original,result:clean,details:"이 화면을 떠나면 녹음이 삭제돼요."))))
                }
            } else if input.count >= 96000 {
                let vector = try engine.enroll(Array(input.prefix(96000)).bytes)
                finished = true
                completion?(.success((vector,nil)))
            }
        } catch { finished = true; completion?(.failure(error)) }
    }
}

private enum Failure: LocalizedError {
    case audio
    var errorDescription: String? { "마이크 입력을 확인해 주세요." }
}

@MainActor final class Lab: ObservableObject {
    @Published var recording = false
    @Published var registered = false
    @Published var status = ""
    @Published var personal: Comparison?
    @Published var playing = ""
    private var profile: Data?
    private var sessionID = UUID()
    private var timeout: Task<Void,Never>?
    private var capture: AVAudioEngine?
    private var playback: AVAudioEngine?
    private var player: AVAudioPlayerNode?

    func stop() {
        sessionID = UUID()
        timeout?.cancel()
        capture?.inputNode.removeTap(onBus: 0)
        capture?.stop(); capture = nil
        player?.stop(); playback?.stop(); playback = nil; player = nil
        recording = false; playing = ""; status = ""
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }

    func clear() { stop(); profile = nil; registered = false; personal = nil }

    func record() async {
        stop()
        let id = sessionID
        guard await AVAudioApplication.requestRecordPermission() else {
            status = "설정에서 마이크 접근을 허용해 주세요."; return
        }
        guard id == sessionID, UIApplication.shared.applicationState == .active else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord,mode:.default,options:[.defaultToSpeaker])
            try session.setActive(true)
            let mic = AVAudioEngine()
            let node = mic.inputNode
            let format = node.outputFormat(forBus:0)
            guard format.sampleRate > 0, format.channelCount > 0, format.commonFormat == .pcmFormatFloat32,
                  !format.isInterleaved else { throw Failure.audio }
            let worker = try StreamWorker(format:format, profile:profile)
            worker.completion = { [weak self] result in
                DispatchQueue.main.async {
                    guard let self, id == self.sessionID else { return }
                    self.stop()
                    switch result {
                    case .success(let (vector, pair)):
                        if let vector { self.profile = vector; self.registered = true }
                        self.personal = pair
                    case .failure(let error): self.status = error.localizedDescription
                    }
                }
            }
            node.installTap(onBus:0,bufferSize:1024,format:format) { buffer, _ in
                guard let copy = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:buffer.frameLength),
                      let dst = copy.floatChannelData, let src = buffer.floatChannelData else { return }
                copy.frameLength = buffer.frameLength
                for c in 0..<Int(format.channelCount) { dst[c].update(from:src[c],count:Int(buffer.frameLength)) }
                worker.queue.async { worker.push(copy) }
            }
            capture = mic
            try mic.start()
            recording = true
            let duration = registered ? 10 : 6
            timeout = Task { [weak self] in
                for t in stride(from:duration,through:1,by:-1) {
                    guard self?.sessionID == id else { return }
                    self?.status = "녹음 중 · 남은 시간 약 " + String(t) + "초"
                    try? await Task.sleep(for:.seconds(1))
                }
                guard self?.sessionID == id else { return }
                self?.status = "처리 중"
                try? await Task.sleep(for:.seconds(4))
                if self?.sessionID == id { self?.stop(); self?.status = "녹음을 완료하지 못했어요. 다시 시도해 주세요." }
            }
        } catch { stop(); status = error.localizedDescription }
    }

    func play(_ samples: PCM, key: String) {
        let toggle = key == playing
        stop()
        if toggle { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback)
            try session.setActive(true)
            let engine = AVAudioEngine(), source = AVAudioPlayerNode()
            let format = AVAudioFormat(standardFormatWithSampleRate:16000,channels:1)!
            guard let buffer = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:UInt32(samples.count)) else { throw Failure.audio }
            buffer.frameLength = buffer.frameCapacity
            samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from:$0.baseAddress!,count:samples.count) }
            engine.attach(source)
            engine.connect(source,to:engine.mainMixerNode,format:format)
            playback = engine; player = source
            try engine.start()
            let id = sessionID
            source.scheduleBuffer(buffer,completionCallbackType:.dataPlayedBack) { [weak self] _ in
                DispatchQueue.main.async { if self?.sessionID == id { self?.stop() } }
            }
            playing = key; source.play()
        } catch { stop(); status = error.localizedDescription }
    }
}
