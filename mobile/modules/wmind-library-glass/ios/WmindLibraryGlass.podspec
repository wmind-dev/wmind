Pod::Spec.new do |s|
  s.name           = 'WmindLibraryGlass'
  s.version        = '1.0.0'
  s.summary        = 'Soft scroll edge for the Wmind native library'
  s.homepage       = 'https://github.com/wmind-dev/wmind'
  s.license        = { :type => 'MIT' }
  s.author         = 'Wmind'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => 'https://github.com/wmind-dev/wmind.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
end
