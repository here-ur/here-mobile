import Foundation

typealias PCM = [Float]
let latencySamples = 160 + 1600 // STFT analysis + short-word pre-roll at 16 kHz
extension Array where Element == Float {
    var bytes: Data { withUnsafeBytes { Data($0) } }
    init(_ data: Data) {
        self = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    }
    var energy: Double { reduce(0.0) { $0 + Double($1)*Double($1) } }
    var normalized: PCM {
        let gain = Float(0.055 / sqrt(Swift.max(1e-12, energy / Double(count))))
        return map { $0 * gain }
    }
}

func model() throws -> Isolator {
    try Isolator(models: Bundle.main.resourcePath!)
}

struct Comparison {
    let title: String
    let original: PCM
    let result: PCM
    let details: String
}

enum Benchmark {
    static func fixture(_ name: String) throws -> PCM {
        guard let url = Bundle.main.url(forResource: name, withExtension: "f32") else { throw CocoaError(.fileNoSuchFile) }
        return PCM(try Data(contentsOf: url)).normalized
    }
    static func ratio(_ a: Double, _ b: Double) -> Double {
        10 * log10(max(1e-12,a) / max(1e-12,b))
    }
    static func score(_ estimate: PCM, _ target: PCM) -> Double {
        let dot = zip(estimate, target).reduce(0.0) { $0 + Double($1.0)*Double($1.1) }
        let aligned = dot*dot / max(target.energy, 1e-12)
        return ratio(aligned, estimate.energy-aligned)
    }

    static func run() throws -> [Comparison] {
        let reference = try model()
        let a = try reference.enroll(fixture("a").bytes)
        let b = try reference.enroll(fixture("b").bytes)
        let x = try fixture("x"), y = try fixture("y")
        let n = max(x.count,y.count)
        func fit(_ v: PCM, at offset: Int = 0) -> PCM {
            PCM(repeating: 0,count: offset) + v + PCM(repeating: 0,count: n-offset-v.count)
        }
        let first = fit(x), second = fit(y)
        let both = zip(first,second).map(+)
        let yes = try fit(fixture("yes"), at: 24000)
        let uh = try fit(fixture("uh"), at: 44000)
        let cases: [(String,Data,PCM,PCM)] = [
            ("목소리 A",a,both,first), ("목소리 B",b,both,second),
            ("옆 사람만 말할 때",a,second,[]),
            ("짧은 대답 · 응",a,zip(yes,second).map(+),yes),
            ("짧은 대답 · 어",a,zip(uh,second).map(+),uh),
            ("혼자 말할 때",a,first,first)
        ]
        var comparisons: [Comparison] = []
        for (name, profile, input, target) in cases {
            let engine = try model()
            var output = PCM(), times = [Double]()
            let padded = input + PCM(repeating:0,count:latencySamples+800)
            for i in stride(from:0,to:n+latencySamples,by:800) {
                let start = ProcessInfo.processInfo.systemUptime
                output += PCM(try engine.process(Array(padded[i..<i+800]).bytes, profile:profile))
                times.append((ProcessInfo.processInfo.systemUptime-start)*1000)
            }
            let aligned = Array(output[latencySamples..<latencySamples+n])
            let speed = times.sorted()[Int(Double(times.count)*0.95)]
            let details: String
            if aligned.energy == 0 { details = "분리 후 무음" } else if name == "혼자 말할 때" {
                details = String(format:"분리 후 SI-SDR %.1f dB", score(aligned,target))
            } else if target.isEmpty {
                details = String(format:"잔여 음량 %+.1f dB",ratio(aligned.energy,input.energy))
            } else {
                details = String(format:"SI-SDR %.1f → %.1f dB",score(input,target),score(aligned,target))
            }
            comparisons.append(Comparison(title:name,original:input,result:aligned,
                details:details+String(format:"  ·  p95 %.1f ms",speed)))
        }
        return comparisons
    }
}
