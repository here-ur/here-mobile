import Foundation

private final class GlowBundleToken {}
extension Bundle {
  // Equivalent to SwiftPM's Bundle.module for the pinned, unmodified upstream sources.
  static let module: Bundle = {
    let owner = Bundle(for: GlowBundleToken.self)
    guard let url = owner.url(forResource: "HereVoiceGlow", withExtension: "bundle"),
          let bundle = Bundle(url: url) else { return owner }
    return bundle
  }()
}
