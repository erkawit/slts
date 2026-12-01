import UIKit
import WebKit
import Capacitor

/**
 * SLTS (iOS) — หน้าหลักของแอป (แทน CAPBridgeViewController เดิมใน Main.storyboard)
 *  - ลงทะเบียนปลั๊กอิน SltsNative
 *  - ขอสิทธิ์กล้อง / ตำแหน่ง / บันทึกภาพ ครั้งเดียวตอนเปิดแอปครั้งแรก (ได้แล้วไม่ถามซ้ำ)
 *  - หน้าเว็บขอใช้กล้อง (getUserMedia) → อนุญาตทันทีเมื่อแอปได้สิทธิ์กล้องจากระบบแล้ว
 *    (ไม่ให้ WebKit เด้งถาม "อนุญาตให้ localhost ใช้กล้อง" ซ้ำทุกครั้งที่เปิดแอป)
 */
class MainViewController: CAPBridgeViewController {
    private let slts = SltsNativePlugin()
    private var uiProxy: UIDelegateProxy?
    private var askedAtLaunch = false

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(slts)
        if let wv = webView {
            let proxy = UIDelegateProxy(inner: wv.uiDelegate)
            uiProxy = proxy
            wv.uiDelegate = proxy
            wv.scrollView.bounces = false
            wv.allowsBackForwardNavigationGestures = false
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !askedAtLaunch {
            askedAtLaunch = true
            slts.requestAll {}
        }
    }

    // แอปถ่ายภาพหมาย: ใช้แนวตั้ง (หน้าเว็บหมุนลายน้ำ/ภาพตามการเอียงเครื่องเอง)
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { return .portrait }
    override var prefersStatusBarHidden: Bool { return false }
    override var preferredStatusBarStyle: UIStatusBarStyle { return .lightContent }
}

/** ส่งต่อทุกอย่างให้ตัวจัดการของ Capacitor ยกเว้นคำขอใช้กล้อง/ไมค์ของหน้าเว็บ */
final class UIDelegateProxy: NSObject, WKUIDelegate {
    weak var inner: WKUIDelegate?
    init(inner: WKUIDelegate?) { self.inner = inner }

    override func responds(to aSelector: Selector!) -> Bool {
        return super.responds(to: aSelector) || (inner?.responds(to: aSelector) ?? false)
    }
    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let i = inner, i.responds(to: aSelector) { return i }
        return super.forwardingTarget(for: aSelector)
    }

    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // แอปได้สิทธิ์จากระบบแล้ว → อนุญาตเลย; ยังไม่ได้ → ให้ระบบถาม (prompt)
        decisionHandler(.grant)
    }
}
