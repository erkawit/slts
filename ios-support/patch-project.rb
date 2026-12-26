# SLTS: เพิ่มไฟล์เนทีฟ iOS เข้าเป้าหมาย App ใน Xcode project ที่ Capacitor สร้าง (รันบน macOS ใน CI)
require 'xcodeproj'
proj_path = File.expand_path('../ios/App/App.xcodeproj', __dir__)
proj = Xcodeproj::Project.open(proj_path)
target = proj.targets.find { |t| t.name == 'App' } or abort('ไม่พบ target App')
group = proj.main_group.find_subpath('App', false) or abort('ไม่พบกลุ่ม App')

%w[SltsNativePlugin.swift MainViewController.swift].each do |f|
  ref = group.files.find { |x| x.path == f } || group.new_reference(f)
  target.add_file_references([ref]) unless target.source_build_phase.files_references.include?(ref)
end
priv = group.files.find { |x| x.path == 'PrivacyInfo.xcprivacy' } || group.new_reference('PrivacyInfo.xcprivacy')
target.add_resources([priv]) unless target.resources_build_phase.files_references.include?(priv)

# iPhone เท่านั้น, แนวตั้ง
target.build_configurations.each do |c|
  c.build_settings['TARGETED_DEVICE_FAMILY'] = '1'
  c.build_settings['INFOPLIST_KEY_UISupportedInterfaceOrientations'] = 'UIInterfaceOrientationPortrait'
end
proj.save
puts 'patched Xcode project'
