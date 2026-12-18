#!/bin/bash
# SLTS: ตั้งค่าโปรเจกต์ iOS ที่ Capacitor สร้าง (รันใน CI บน macOS หลัง `npx cap add ios`)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/ios/App/App"
PB=/usr/libexec/PlistBuddy
PLIST="$APP/Info.plist"

cp "$ROOT/ios-support/App/"*.swift "$APP/"
cp "$ROOT/ios-support/App/PrivacyInfo.xcprivacy" "$APP/"

# หน้าหลักใช้ MainViewController (ลงทะเบียนปลั๊กอิน + ขอสิทธิ์ครั้งเดียว)
sed -i '' -E 's/customClass="CAPBridgeViewController" customModule="Capacitor"/customClass="MainViewController" customModule="App" customModuleProvider="target"/' "$APP/Base.lproj/Main.storyboard"
grep -q 'customClass="MainViewController"' "$APP/Base.lproj/Main.storyboard" || { echo "แก้ Main.storyboard ไม่สำเร็จ"; exit 1; }

setp() { # key type value
  $PB -c "Delete :$1" "$PLIST" >/dev/null 2>&1 || true
  $PB -c "Add :$1 $2 $3" "$PLIST"
}
setp CFBundleDisplayName string "ส่งหมาย อุดร"
setp NSCameraUsageDescription string "ใช้กล้องถ่ายภาพสถานที่ส่งหมายพร้อมลายน้ำวันเวลาและพิกัด เพื่อเป็นหลักฐานการส่งหมายของศาล"
setp NSLocationWhenInUseUsageDescription string "ใช้ตำแหน่ง (GPS) ระหว่างเปิดแอป เพื่อบันทึกพิกัดสถานที่ส่งหมายลงในภาพและรายงานผลการส่งหมาย"
setp NSPhotoLibraryAddUsageDescription string "บันทึกภาพถ่ายการส่งหมายลงในแอปรูปภาพของเครื่อง เพื่อสำรองภาพไว้"
setp NSPhotoLibraryUsageDescription string "เลือกภาพจากเครื่องเพื่อแนบเป็นภาพส่งหมาย และอ่านพิกัดที่บันทึกไว้ในภาพ"
setp ITSAppUsesNonExemptEncryption bool false
setp UIRequiresFullScreen bool true
setp UIStatusBarStyle string UIStatusBarStyleLightContent
$PB -c "Delete :UISupportedInterfaceOrientations" "$PLIST" >/dev/null 2>&1 || true
$PB -c "Add :UISupportedInterfaceOrientations array" "$PLIST"
$PB -c "Add :UISupportedInterfaceOrientations:0 string UIInterfaceOrientationPortrait" "$PLIST"
$PB -c "Delete :UISupportedInterfaceOrientations~ipad" "$PLIST" >/dev/null 2>&1 || true
# เปิดแอปรูปภาพ (photos-redirect://)
$PB -c "Delete :LSApplicationQueriesSchemes" "$PLIST" >/dev/null 2>&1 || true
$PB -c "Add :LSApplicationQueriesSchemes array" "$PLIST"
$PB -c "Add :LSApplicationQueriesSchemes:0 string photos-redirect" "$PLIST"

# ไอคอนแอป 1024 (ไม่มีพื้นโปร่งใส ตามข้อกำหนด App Store)
ICON_DIR="$APP/Assets.xcassets/AppIcon.appiconset"
if [ -d "$ICON_DIR" ]; then
  for f in "$ICON_DIR"/*.png; do cp "$ROOT/ios-support/AppIcon-1024.png" "$f"; done
fi

ruby "$ROOT/ios-support/patch-project.rb"
echo "iOS project configured"
