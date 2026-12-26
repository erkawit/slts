# ทำแอป Android (APK) และ iOS ด้วย Capacitor

โปรเจกต์มี Capacitor 8 และโฟลเดอร์ `android/` อยู่แล้ว (appId `com.udoncourt.summonstracker`)
แอปจะห่อหน้าเว็บในโฟลเดอร์ `public/` แล้วเรียก API บน Vercel

## 0) ตั้งค่าให้แอปรู้ที่อยู่เซิร์ฟเวอร์ (ต้องทำก่อน build)

แก้ `js/config.js`:

```js
window.SLTS_CONFIG = Object.assign({
  API_BASE: 'https://<โดเมน-vercel-ของคุณ>',       // เช่น https://slts.vercel.app
  PUBLIC_WEB_URL: 'https://<โดเมน-vercel-ของคุณ>', // ลิงก์ที่ฝังใน QR แชร์เส้นทาง
  ...
```

> บนเว็บ (Vercel) ปล่อยว่างได้ แต่ในแอปต้องใส่ เพราะไฟล์หน้าเว็บอยู่ในเครื่อง
> แอดมินแก้ภายหลังได้ที่ เมนู → ศูนย์ผู้ดูแลระบบ → สถานะระบบ → ที่อยู่เซิร์ฟเวอร์

ติดตั้งปลั๊กอินบันทึกไฟล์ (ให้ภาพถ่ายถูกบันทึกลงโฟลเดอร์ Documents/SLTS ในเครื่องด้วย):

```bash
npm i @capacitor/filesystem
```

## 1) Android → APK

ต้องมี: Android Studio (มี JDK 17+ และ Android SDK มาให้)

```bash
npm run cap:android          # build หน้าเว็บ → sync → เปิด Android Studio
```

ใน Android Studio:
- **ทดสอบเร็ว (Debug APK):** Build → Build App Bundle(s)/APK(s) → Build APK(s)
  ไฟล์อยู่ที่ `android/app/build/outputs/apk/debug/app-debug.apk` → ส่งไฟล์ให้เครื่องอื่นติดตั้งได้ (ต้องเปิด "ติดตั้งจากแหล่งที่ไม่รู้จัก")
- หรือใช้คำสั่ง: `npm run build:apk` (macOS/Linux) / `npm run build:apk:win` (Windows)

**APK สำหรับใช้งานจริง (Release, เซ็นชื่อ):**
1. Build → Generate Signed Bundle / APK → APK → Create new keystore (เก็บไฟล์ `.jks` และรหัสไว้ให้ดี — หายแล้วอัปเดตแอปเดิมไม่ได้)
2. เลือก `release` → ได้ `app-release.apk`
3. ถ้าจะลง Google Play ให้เลือก **Android App Bundle (.aab)** แทน และสมัคร Google Play Console (ค่าสมัคร 25 USD ครั้งเดียว)

**เลขเวอร์ชันแอป:** `npm run version:bump -- patch "รายละเอียด"` จะอัปเดต `versionName`/`versionCode` ใน `android/app/build.gradle` ให้อัตโนมัติ (versionCode = MAJOR×10000 + MINOR×100 + PATCH)

สิทธิ์ที่ประกาศไว้แล้วใน `AndroidManifest.xml`: INTERNET, CAMERA, ACCESS_FINE/COARSE_LOCATION

## 2) iOS

ต้องมี: Mac + Xcode (จาก App Store) + CocoaPods (`sudo gem install cocoapods` หรือ `brew install cocoapods`)

```bash
npm i @capacitor/ios
npx cap add ios              # สร้างโฟลเดอร์ ios/ (ครั้งแรกครั้งเดียว)
npm run cap:ios              # build → sync → เปิด Xcode
```

ใน Xcode → `App` target:
1. **Signing & Capabilities:** เลือก Team (Apple ID ฟรีติดตั้งลงเครื่องตัวเองได้ 7 วัน; ใช้งานจริง/แจกจ่ายต้องสมัคร Apple Developer Program 99 USD/ปี)
2. **Info.plist** เพิ่มคำอธิบายสิทธิ์ (ถ้าไม่มี แอปจะถูกปิดทันทีเมื่อขอสิทธิ์):
   - `NSCameraUsageDescription` = ใช้กล้องถ่ายภาพหลักฐานการส่งหมายและสแกน QR เส้นทาง
   - `NSLocationWhenInUseUsageDescription` = ใช้พิกัด GPS ระบุตำแหน่งที่ส่งหมาย
   - `NSPhotoLibraryAddUsageDescription` = บันทึกภาพส่งหมายลงคลังภาพในเครื่อง
3. เสียบ iPhone → Run ▶︎ (หรือ Product → Archive → Distribute: TestFlight / Ad Hoc / Enterprise)

## 3) ลิงก์ QR เปิดแอปโดยตรง (ไม่บังคับ)

ตอนนี้ QR เป็นลิงก์ `https://<โดเมน>/?share=รหัส` — สแกนด้วยกล้องมือถือปกติจะเปิดเว็บและนำเข้าเส้นทางให้
ถ้าต้องการให้เปิด "แอป" แทนเว็บ ให้ตั้ง Android App Links (`assetlinks.json`) และ iOS Universal Links (`apple-app-site-association`) บนโดเมน Vercel
แล้วเพิ่ม `@capacitor/app` เพื่อรับ event `appUrlOpen` และเรียก `SLTSUI.importShareCode(url)`
(ปุ่ม "สแกน QR" ในแอปใช้งานได้เลยโดยไม่ต้องตั้งค่านี้)

## 4) อัปเดตแอปหลังแก้โค้ด

```bash
npm run version:bump -- patch "แก้ไข ..."
npm run cap:sync               # คัดลอกไฟล์เว็บล่าสุดเข้าแอป
# แล้ว build APK / Archive ใหม่
```

เว็บบน Vercel อัปเดตทันทีเมื่อ deploy (มือถือที่เปิดเว็บจะเห็นแจ้งเตือน "มีอัปเดตระบบ")
ส่วนแอปที่ติดตั้งแล้วจะแจ้ง "โปรดอัปเดตแอป" เมื่อเวอร์ชันบนเซิร์ฟเวอร์ใหม่กว่า

## สร้าง APK ด้วย GitHub Actions (v2.3.3+)

1. GitHub → แท็บ **Actions** → **Android APK** → **Run workflow**
   (ค่า `api_base` ค่าเริ่มต้นคือ `https://slts-ochre.vercel.app`)
2. เมื่อเสร็จ ดาวน์โหลดไฟล์จาก **Artifacts → slts-android-apk** ของรอบนั้น

**การลงนามแอป (สำคัญ):** ต้องลงนามด้วยกุญแจเดิมทุกครั้ง มิฉะนั้นจะติดตั้งทับของเดิมไม่ได้
(ต้องถอนแอปก่อน และข้อมูลที่ค้างในเครื่อง เช่น ภาพที่ยังไม่ได้ส่ง จะหาย)
ตั้งค่าครั้งเดียวที่ GitHub → Settings → Secrets and variables → Actions → New repository secret:

| ชื่อ Secret | ค่า |
|---|---|
| `SLTS_KEYSTORE_BASE64` | เนื้อหาไฟล์ `slts-release.jks.base64.txt` |
| `SLTS_KEYSTORE_PASSWORD` | รหัสผ่านกุญแจ |
| `SLTS_KEY_PASSWORD` | รหัสผ่านกุญแจ (ค่าเดียวกัน) |
| `SLTS_KEY_ALIAS` | `slts` |

เมื่อตั้งครบ workflow จะได้ `SLTS-vX.Y.Z.apk` ที่ลงนามแล้วพร้อมติดตั้ง
ถ้ายังไม่ตั้ง จะได้ไฟล์ `-unsigned.apk` + `tools/` (apksigner/zipalign) สำหรับลงนามเองด้วยคำสั่ง:

```bash
LD_LIBRARY_PATH=tools/lib64 tools/zipalign -p -f 4 SLTS-vX.Y.Z-unsigned.apk aligned.apk
java -jar tools/apksigner.jar sign --ks slts-release.jks --ks-key-alias slts --out SLTS-vX.Y.Z.apk aligned.apk
```

**หมายเหตุ:** แอปฝังไฟล์หน้าเว็บไว้ในเครื่อง (เปิดใช้ออฟไลน์ได้ทันที) — แก้ไขหน้าเว็บแล้วต้องสร้าง APK ใหม่
แอปจะแจ้ง "มีอัปเดตระบบ" เมื่อเซิร์ฟเวอร์มีเวอร์ชันใหม่กว่า ส่วนข้อมูล/เซิร์ฟเวอร์อัปเดตทันทีโดยไม่ต้องติดตั้งใหม่

## ออกแอปรุ่นใหม่ให้ผู้ใช้อัปเดตจากในแอปได้ (v2.20.1+)

1. ตั้ง Secrets ตามตารางด้านบน (ครั้งเดียว)
2. Actions → **Android APK** → **Run workflow** โดยติ๊ก `publish_release` → ได้ `SLTS-vX.Y.Z.apk` ที่ลงนามแล้วใน branch `apk-release`
3. ดาวน์โหลดไฟล์นั้นมา แล้วรัน `node scripts/set-apk.js path/to/SLTS-vX.Y.Z.apk` (บันทึกรุ่น ขนาด และ SHA-256 ลง `version.json`)
4. commit แล้ว deploy เว็บ → เว็บแจ้งดาวน์โหลด และแอปที่ติดตั้งอยู่จะแจ้ง "มีแอปรุ่นใหม่" พร้อมปุ่ม "อัปเดตทันที"

แอปเทียบกับ `version.json` → `apk.version` เท่านั้น ดังนั้นการอัปเดตเฉพาะเว็บจะไม่รบกวนผู้ใช้แอป
แอปรุ่น 2.20.0 ลงไปลงนามด้วยกุญแจเดิมที่หายไปแล้ว ติดตั้ง 2.20.1 ทับไม่ได้: ส่งภาพที่ค้างให้ครบ → ถอนแอปเดิม → ติดตั้งใหม่ (ครั้งเดียว)
`version.json` → `apk.reinstallBefore` ทำให้เว็บแสดงขั้นตอนนี้ ลบค่านี้ออกได้เมื่อทุกเครื่องใช้ 2.20.1 ขึ้นไปแล้ว

**เก็บกุญแจ:** สำรอง `slts-release.jks` และรหัสผ่านไว้อย่างน้อย 2 ที่นอก repo (GitHub Secrets อ่านค่ากลับออกมาไม่ได้ จึงไม่นับเป็นที่สำรอง) ห้าม commit เพราะ repo นี้เป็นสาธารณะ
ถ้าเปิดใช้เข้าสู่ระบบด้วย Google ในแอป ต้องเพิ่ม SHA-1 ของกุญแจใหม่ (`apk.certSha1`) ใน Google Cloud → Credentials → OAuth client แบบ Android
ถ้าจะนำแอปขึ้น Google Play ต้องเอาสิทธิ์ `REQUEST_INSTALL_PACKAGES` และระบบอัปเดตในแอปออกก่อน (นโยบาย Play)
