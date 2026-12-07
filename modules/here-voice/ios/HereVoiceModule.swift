import ExpoModulesCore
import SwiftUI

public final class HereVoiceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HereVoice")
    Events("onState")
    OnCreate {
      DispatchQueue.main.async {
        VoiceEngine.shared.onChange = { [weak self] state in self?.sendEvent("onState", state) }
      }
    }
    AsyncFunction("snapshot") { VoiceEngine.shared.snapshot() }.runOnQueue(.main)
    AsyncFunction("start") { (base: String, token: String, user: String, expires: Double) in
      try VoiceEngine.shared.start(base: base, token: token, user: user, expires: expires)
    }.runOnQueue(.main)
    AsyncFunction("stop") { VoiceEngine.shared.stop(reason: "대화를 마쳤어요.") }.runOnQueue(.main)
    AsyncFunction("reset") { try VoiceEngine.shared.reset() }.runOnQueue(.main)
    AsyncFunction("setMuted") { (muted: Bool) in VoiceEngine.shared.setMuted(muted) }.runOnQueue(.main)
    AsyncFunction("recover") { (base: String, token: String, user: String) in
      VoiceEngine.shared.recover(base: base, token: token, user: user)
    }.runOnQueue(.main)
    AsyncFunction("refreshCredentials") { (base: String, token: String, user: String, expires: Double) in
      VoiceEngine.shared.refreshCredentials(base: base, token: token, user: user, expires: expires)
    }.runOnQueue(.main)
    View(HereGlowView.self) {
      Prop("active") { (view: HereGlowView, active: Bool) in view.model.active = active }
    }
  }
}

final class GlowModel: ObservableObject {
  @Published var active = true
}

struct GlowRoot: View {
  @ObservedObject var model: GlowModel
  var body: some View {
    VoiceGlow(type: .mobile, levelProvider: { VoiceEngine.shared.visualLevel },
              active: model.active, theme: .dark, cornerRadius: 0) {
      Color.clear
    }
    .preferredColorScheme(.dark)
  }
}

final class HereGlowView: ExpoView {
  let model = GlowModel()
  private var host: UIHostingController<GlowRoot>!
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    host = UIHostingController(rootView: GlowRoot(model: model))
    host.view.backgroundColor = .clear
    host.view.isUserInteractionEnabled = false
    addSubview(host.view)
    clipsToBounds = false
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    host.view.frame = bounds
  }
}
