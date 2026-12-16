import SwiftUI

@main struct HereVoiceLab: App {
    var body: some Scene { WindowGroup { LabView().preferredColorScheme(.dark) } }
}

struct LabView: View {
    @StateObject private var lab = Lab()
    @State private var examples: [Comparison] = []
    @State private var error = ""
    @State private var personal = false
    @Environment(\.scenePhase) private var phase
    private let orange = Color(red:1, green:0.49, blue:0.15)

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:20) {
                Label("HERE   /   VOICE LAB",systemImage:"waveform").font(.caption.bold()).tracking(1.1).foregroundStyle(orange)
                Text("목소리 분리").font(.largeTitle.bold())
                Picker("테스트 방식",selection:$personal) {
                    Text("샘플 비교").tag(false)
                    Text("내 목소리").tag(true)
                }.pickerStyle(.segmented).onChange(of:personal) { lab.clear() }
                if personal {
                    Text(lab.registered ? "두 사람이 함께 말해 보세요." : "먼저 조용한 곳에서 혼자 말해 주세요.").font(.title3.bold())
                    Text(lab.registered ? "다른 사람의 동의를 받고 10초 동안 함께 말해 보세요. 녹음이 끝나면 원본과 분리한 소리를 비교할 수 있어요." : "아래 버튼을 누르면 6초 동안 목소리를 등록해요. 녹음과 목소리 특징은 이 기기의 메모리에서만 처리하고, 탭을 바꾸거나 앱이 백그라운드로 가면 지워요.")
                        .foregroundStyle(.secondary).lineSpacing(5)
                    if !lab.registered {
                        Text("오늘은 바람이 살짝 불어서 걷기 좋았어. 내일도 날씨가 좋으면 산책하러 갈까?").font(.title3).lineSpacing(6).padding().background(.white.opacity(0.07),in:RoundedRectangle(cornerRadius:18))
                    }
                    Button {
                        if lab.recording { lab.stop() } else { Task { await lab.record() } }
                    } label: {
                        Label(lab.recording ? "녹음 취소" : lab.registered ? "비교 녹음 시작" : "동의하고 목소리 등록",systemImage:lab.recording ? "stop.fill" : "mic.fill")
                            .font(.headline).frame(maxWidth:.infinity).padding(.vertical,16).foregroundStyle(.black).background(orange,in:Capsule())
                    }
                    if let pair = lab.personal { row(pair) }
                    if lab.registered { Button("등록 정보와 녹음 삭제") { lab.clear() }.foregroundStyle(.secondary).frame(maxWidth:.infinity) }
                } else {
                    Text("같은 녹음에서 두 목소리를 번갈아 분리했어요. 원본과 분리 후의 소리를 들어 보세요.").foregroundStyle(.secondary).lineSpacing(4)
                    if !error.isEmpty { Text(error) }
                    else if examples.isEmpty { ProgressView("기기에서 샘플 분리 중") }
                    ForEach(examples,id:\.title) { row($0) }
                    Text("한국어 합성 음성으로 테스트했어요. SI-SDR은 원래 목소리와 얼마나 비슷한지 보여 줘요. 수치가 높을수록 더 비슷해요. p95는 50ms 분량을 처리한 시간의 95번째 백분위수예요.").font(.footnote).foregroundStyle(.secondary)
                }
                if !lab.status.isEmpty { Text(lab.status).foregroundStyle(orange) }
            }.padding(22).frame(maxWidth:.infinity,alignment:.leading)
        }.background(Color(white:0.075)).tint(orange)
        .onChange(of:phase) { if phase == .background { lab.clear() } }
        .task {
            do {
                let rows = try await Task.detached { try Benchmark.run() }.value
                examples = rows
                if CommandLine.arguments.contains("--benchmark") {
                    let report = rows.map { $0.title + " " + $0.details }.joined(separator:"\n")
                    try report.write(to:URL.documentsDirectory.appending(path:"report.txt"),atomically:true,encoding:.utf8)
                    for (i,row) in rows.enumerated() {
                        try row.result.bytes.write(to: URL.documentsDirectory.appending(path:"sample-\(i).f32"))
                    }
                }
            } catch { self.error = error.localizedDescription }
        }
    }

    private func row(_ pair: Comparison) -> some View {
        VStack(alignment:.leading, spacing:10) {
            Text(pair.title).font(.headline)
            Text(pair.details).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            HStack {
                ForEach(["원본","분리 후"],id:\.self) { option in
                    let key = pair.title + option
                    let active = key == lab.playing
                    Button { lab.play(option == "원본" ? pair.original : pair.result,key:key) } label: {
                        Label(active ? "정지" : option,systemImage:active ? "stop.fill" : "play.fill")
                            .font(.subheadline.bold()).frame(maxWidth:.infinity,minHeight:44)
                            .background(option == "원본" ? Color.white.opacity(0.09) : orange,in:Capsule())
                            .foregroundStyle(option == "원본" ? Color.white : .black)
                    }.disabled(lab.recording)
                }
            }.padding(.top,4)
        }.padding(16).background(Color(white:0.135),in:RoundedRectangle(cornerRadius:20))
    }
}
