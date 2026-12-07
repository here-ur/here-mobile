Pod::Spec.new do |s|
  s.name = 'HereVoice'
  s.version = '0.1.0'
  s.summary = 'Here OS audio lifecycle adapter'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Here'
  s.homepage = 'https://github.com/chanjun1994/here-mobile'
  s.platforms = { :ios => '17.0' }
  s.source = { :git => 'https://github.com/chanjun1994/here-mobile.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'JitsiWebRTC', '155.0.0'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
