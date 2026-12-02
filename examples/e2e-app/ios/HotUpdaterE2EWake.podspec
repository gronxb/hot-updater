Pod::Spec.new do |s|
  s.name = "HotUpdaterE2EWake"
  s.version = "0.0.0"
  s.summary = "Background URLSession fixture for the iOS OTA example apps."
  s.homepage = "https://github.com/gronxb/hot-updater"
  s.license = "MIT"
  s.authors = "Hot Updater"
  s.platforms = { :ios => "15.1" }
  s.source = { :path => "." }
  s.swift_version = "5.9"
  s.source_files = "E2EBackgroundTransfer.swift"
end
