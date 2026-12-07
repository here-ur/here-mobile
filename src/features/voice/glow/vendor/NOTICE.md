# Voice glow attribution

Adapted from Libraries.dev Voice / VoiceGlowKit (MIT), upstream revision
`a1b5bde2fb00fcecc4143f0f1d516f3bb5e5759a`, https://libraries.dev/voice.
The original MIT license is included alongside this notice.

This is Here's React Native/Skia adaptation, not an official React Native release.
The dark colorful palette, seven-lobe geometry, mobile preset, breathing,
attack/release envelope and chromatic band follow the upstream design.
The GPU shader uses smooth radial profiles in place of the platform-specific
SwiftUI blur stack. No DOM, SwiftUI view or microphone capture runs in this renderer.
