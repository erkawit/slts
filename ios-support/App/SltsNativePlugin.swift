import Foundation
import UIKit
import Capacitor
import Photos
import AVFoundation
import CoreLocation

/**
 * SLTS (iOS) — ปลั๊กอินเนทีฟ ชื่อเดียวกับ Android ("SltsNative") คำสั่งเดียวกัน หน้าเว็บจึงใช้โค้ดเดียว
 *  - saveImage        บันทึกภาพลงแอป "รูปภาพ" (ขอสิทธิ์แบบเพิ่มภาพอย่างเดียว)
 *  - openGallery      เปิดแอปรูปภาพ
 *  - permissionStatus / requestAppPermissions / openAppSettings / openLocationSettings
 *  - getPosition / startLocation / stopLocation (+ เหตุการณ์ "position", "locationError")
 *      GPS ผ่าน CoreLocation โดยตรง — ไม่ใช้ระบบตำแหน่งของ WebView (ซึ่งเด้งถามสิทธิ์ซ้ำทุกครั้งที่เปิดแอป)
 *  - googleSignIn     ไม่รองรับบน iOS (ซ่อนปุ่มในหน้าเว็บ) → ใช้ชื่อผู้ใช้/รหัสผ่าน
 */
@objc(SltsNativePlugin)
public class SltsNativePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "SltsNativePlugin"
    public let jsName = "SltsNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openGallery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "permissionStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAppPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openLocationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPosition", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startLocation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopLocation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "googleSignIn", returnType: CAPPluginReturnPromise),
    ]

    private var lm: CLLocationManager?
    private var watching = false
    private var pendingPositions: [CAPPluginCall] = []
    private var authWaiters: [() -> Void] = []

    // MARK: - คลังภาพ

    @objc func saveImage(_ call: CAPPluginCall) {
        guard let b64 = call.getString("base64"), !b64.isEmpty,
              let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            call.reject("ไม่มีข้อมูลภาพ"); return
        }
        var name = call.getString("fileName") ?? "SLTS_\(Int(Date().timeIntervalSince1970)).jpg"
        if !name.lowercased().hasSuffix(".jpg") && !name.lowercased().hasSuffix(".jpeg") { name += ".jpg" }
        let write = {
            PHPhotoLibrary.shared().performChanges({
                let opts = PHAssetResourceCreationOptions()
                opts.originalFilename = name
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: opts)
            }, completionHandler: { ok, err in
                if ok { call.resolve(["uri": "saved"]) }
                else { call.reject("บันทึกภาพลงคลังภาพไม่สำเร็จ: \(err?.localizedDescription ?? "")") }
            })
        }
        let st = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        if st == .authorized || st == .limited { write(); return }
        if st == .notDetermined {
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { s in
                if s == .authorized || s == .limited { write() } else { call.reject("ไม่ได้รับสิทธิ์บันทึกภาพ") }
            }
            return
        }
        call.reject("ไม่ได้รับสิทธิ์บันทึกภาพ")
    }

    @objc func openGallery(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let u = URL(string: "photos-redirect://"), UIApplication.shared.canOpenURL(u) {
                UIApplication.shared.open(u); call.resolve()
            } else { call.reject("เปิดแอปรูปภาพไม่ได้") }
        }
    }

    // MARK: - สิทธิ์

    private func manager() -> CLLocationManager {
        if let m = lm { return m }
        let m = CLLocationManager()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBest
        m.distanceFilter = kCLDistanceFilterNone
        m.pausesLocationUpdatesAutomatically = true
        lm = m
        return m
    }

    private func locationAuth() -> CLAuthorizationStatus { return manager().authorizationStatus }

    func statusObject() -> [String: Any] {
        let loc = locationAuth()
        let locOk = loc == .authorizedWhenInUse || loc == .authorizedAlways
        let photos = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        return [
            "camera": AVCaptureDevice.authorizationStatus(for: .video) == .authorized,
            "location": locOk,
            "preciseLocation": locOk && manager().accuracyAuthorization == .fullAccuracy,
            "photos": photos == .authorized || photos == .limited,
            "locationService": CLLocationManager.locationServicesEnabled(),
        ]
    }

    @objc func permissionStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.statusObject()) }
    }

    /** ขอสิทธิ์ที่ยังไม่เคยถามทีละรายการ (iOS แสดงได้ทีละหน้าต่าง): กล้อง → ตำแหน่ง → คลังภาพ */
    func requestAll(_ done: @escaping () -> Void) {
        DispatchQueue.main.async {
            self.askCamera {
                self.askLocation {
                    self.askPhotos { DispatchQueue.main.async { done() } }
                }
            }
        }
    }
    private func askCamera(_ next: @escaping () -> Void) {
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { _ in DispatchQueue.main.async { next() } }
        } else { next() }
    }
    private func askLocation(_ next: @escaping () -> Void) {
        if locationAuth() == .notDetermined {
            authWaiters.append(next)
            manager().requestWhenInUseAuthorization()
        } else { next() }
    }
    private func askPhotos(_ next: @escaping () -> Void) {
        if PHPhotoLibrary.authorizationStatus(for: .addOnly) == .notDetermined {
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { _ in next() }
        } else { next() }
    }

    @objc func requestAppPermissions(_ call: CAPPluginCall) {
        requestAll { call.resolve(self.statusObject()) }
    }

    /** iOS ไม่อนุญาตให้แอปเปิดหน้าตั้งค่าตำแหน่งของระบบโดยตรง → เปิดหน้าตั้งค่าของแอปนี้ */
    @objc func openAppSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
            call.resolve()
        }
    }
    @objc func openLocationSettings(_ call: CAPPluginCall) { openAppSettings(call) }

    // MARK: - ตำแหน่ง (GPS)

    private func posObject(_ l: CLLocation) -> [String: Any] {
        var o: [String: Any] = [
            "latitude": l.coordinate.latitude,
            "longitude": l.coordinate.longitude,
            "accuracy": l.horizontalAccuracy,
            "altitude": l.altitude,
            "altitudeAccuracy": l.verticalAccuracy,
            "timestamp": l.timestamp.timeIntervalSince1970 * 1000,
        ]
        if l.course >= 0 { o["heading"] = l.course }
        if l.speed >= 0 { o["speed"] = l.speed }
        return o
    }

    @objc func getPosition(_ call: CAPPluginCall) {
        let maxAge = call.getDouble("maximumAge") ?? 0
        let timeout = call.getDouble("timeout") ?? 15000
        DispatchQueue.main.async {
            let st = self.locationAuth()
            if st == .denied || st == .restricted { call.reject("ไม่ได้รับสิทธิ์ตำแหน่ง", "1"); return }
            let start = {
                if let l = self.manager().location, maxAge > 0, Date().timeIntervalSince(l.timestamp) * 1000 <= maxAge {
                    call.resolve(self.posObject(l)); return
                }
                call.keepAlive = true
                self.pendingPositions.append(call)
                self.manager().requestLocation()
                DispatchQueue.main.asyncAfter(deadline: .now() + timeout / 1000) {
                    if let i = self.pendingPositions.firstIndex(where: { $0.callbackId == call.callbackId }) {
                        self.pendingPositions.remove(at: i)
                        call.keepAlive = false
                        call.reject("หมดเวลารอสัญญาณ GPS", "3")
                        self.bridge?.releaseCall(call)
                    }
                }
            }
            if st == .notDetermined { self.askLocation(start) } else { start() }
        }
    }

    @objc func startLocation(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let go = {
                self.watching = true
                self.manager().startUpdatingLocation()
                call.resolve()
            }
            if self.locationAuth() == .notDetermined { self.askLocation(go) } else { go() }
        }
    }

    @objc func stopLocation(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.watching = false
            self.lm?.stopUpdatingLocation()
            call.resolve()
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        let o = posObject(l)
        let calls = pendingPositions
        pendingPositions.removeAll()
        for c in calls { c.keepAlive = false; c.resolve(o); bridge?.releaseCall(c) }
        if watching { notifyListeners("position", data: o) }
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let denied = (error as? CLError)?.code == .denied
        let code = denied ? "1" : "2"
        // ระหว่างติดตามต่อเนื่อง ข้อผิดพลาดชั่วคราว (ยังหาไม่เจอ) ไม่ต้องหยุด
        if (error as? CLError)?.code == .locationUnknown && pendingPositions.isEmpty { return }
        let calls = pendingPositions
        pendingPositions.removeAll()
        for c in calls { c.keepAlive = false; c.reject(error.localizedDescription, code); bridge?.releaseCall(c) }
        if watching { notifyListeners("locationError", data: ["code": Int(code) ?? 2, "message": error.localizedDescription]) }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .notDetermined { return }
        let w = authWaiters
        authWaiters.removeAll()
        w.forEach { $0() }
    }

    // MARK: - อื่น ๆ

    @objc func googleSignIn(_ call: CAPPluginCall) {
        call.unavailable("การเข้าสู่ระบบด้วย Google ยังไม่รองรับบน iOS")
    }
}
