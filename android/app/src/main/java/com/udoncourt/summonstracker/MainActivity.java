package com.udoncourt.summonstracker;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

import java.util.ArrayList;
import java.util.List;

import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

/**
 * v2.3.4: แสดงผลเต็มหน้าจอแบบแอปเต็มจอ (Immersive)
 * - ซ่อนแถบแจ้งเตือน (Notification/Status bar) และแถบนำทางด้านล่าง
 *   ปัดจากขอบจอเพื่อเรียกแถบขึ้นมาชั่วคราวได้ แล้วจะซ่อนเองอีกครั้ง
 * - เว้นพื้นที่ให้รอยบาก/รูกล้องหน้า (display cutout) และแป้นพิมพ์ เพื่อไม่ให้เมนู/ช่องกรอกถูกบัง
 *   (Android 15+ บังคับวาดเต็มขอบจอ ทำให้เดิมเมนูไปซ้อนอยู่ใต้แถบแจ้งเตือน)
 */
public class MainActivity extends BridgeActivity {

    // v2.8.3: ขอสิทธิ์ทั้งหมดครั้งเดียวตอนเปิดแอป — คำขอจากหน้าเว็บระหว่างนั้นรอผลชุดนี้ (ไม่เด้งถามซ้อนกัน)
    private ActivityResultLauncher<String[]> permLauncher;
    private boolean permsPending = false;
    private final List<Runnable> afterPerms = new ArrayList<>();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // v2.7: ปลั๊กอินเนทีฟของแอป (คลังภาพ / เข้าสู่ระบบด้วย Google) — ต้องลงทะเบียนก่อน super.onCreate
        registerPlugin(SltsNativePlugin.class);
        permLauncher = registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), result -> {
            permsPending = false;
            List<Runnable> q = new ArrayList<>(afterPerms);
            afterPerms.clear();
            for (Runnable r : q) { try { r.run(); } catch (Exception ignored) { } }
        });
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            // แถบระบบที่ซ่อนอยู่จะคืนค่า 0 → เหลือเฉพาะรอยบากกล้อง/แป้นพิมพ์ที่ต้องเว้น
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        hideSystemBars();
        enableHardwareCameraInWebView();
        installPermissionAwareChromeClient();
        requestCoreRuntimePermissions();
        registerBackHandler();
    }

    /**
     * v2.8.0: ปุ่มย้อนกลับของเครื่อง → ให้หน้าเว็บปิดหน้าต่าง/หน้าเต็มจอทีละชั้นก่อน (window.sltsHandleBack)
     * ถ้าไม่มีอะไรให้ย้อนแล้ว จึงทำงานแบบปกติของระบบ (ออกจากแอป) — เดิมกดย้อนกลับแล้วแอปปิดทันที
     */
    private void registerBackHandler() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv == null) { fallback(); return; }
                wv.evaluateJavascript("(function(){try{return (window.sltsHandleBack&&window.sltsHandleBack())?'1':'0'}catch(e){return '0'}})()", value -> {
                    if (value == null || !value.contains("1")) fallback();
                });
            }
            private void fallback() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    /**
     * v2.3.5: กล้องในแอปเคยขึ้นเป็นไอคอน "เครื่องเล่นวีดีโอ" เพราะ WebView บล็อกการเล่นสื่ออัตโนมัติ
     * (ภาพสดจากกล้องเป็น <video>) จนกว่าผู้ใช้จะแตะ → อนุญาตให้เล่นได้ทันทีเหมือนแอปกล้องทั่วไป
     */
    private void enableHardwareCameraInWebView() {
        try {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv != null) {
                wv.getSettings().setMediaPlaybackRequiresUserGesture(false);
                // v2.8.3: เลิกใช้ setOffscreenPreRaster (v2.8.1) — ใช้หน่วยความจำ/GPU เพิ่มโดยไม่จำเป็น (WebView อยู่บนจอตลอด)
                // ไม่แสดงเงาเด้งเมื่อเลื่อนสุดขอบ (ให้ความรู้สึกแบบแอปเนทีฟ)
                wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
            }
        } catch (Exception ignored) { }
    }

    /** สิทธิ์ที่แอปใช้: กล้อง, ตำแหน่ง (GPS), คลังภาพ (เลือกภาพ + อ่านพิกัดในภาพ) */
    static String[] corePermissions() {
        List<String> p = new ArrayList<>();
        p.add(Manifest.permission.CAMERA);
        p.add(Manifest.permission.ACCESS_FINE_LOCATION);
        p.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) {
            p.add(Manifest.permission.READ_MEDIA_IMAGES);
        } else {
            p.add(Manifest.permission.READ_EXTERNAL_STORAGE);
        }
        if (Build.VERSION.SDK_INT >= 34) p.add(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
        if (Build.VERSION.SDK_INT >= 29) p.add(Manifest.permission.ACCESS_MEDIA_LOCATION);
        if (Build.VERSION.SDK_INT <= 28) p.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        return p.toArray(new String[0]);
    }

    boolean has(String perm) {
        return ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED;
    }
    boolean hasLocation() {
        return has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    /** ขอสิทธิ์ที่ยังไม่ได้ทั้งหมดในคราวเดียว (ระบบถามครั้งแรกครั้งเดียว ครั้งต่อไปไม่ถามอีก) */
    void requestCoreRuntimePermissions() {
        List<String> need = new ArrayList<>();
        for (String p : corePermissions()) if (!has(p)) need.add(p);
        // READ_MEDIA_VISUAL_USER_SELECTED: ผู้ใช้เลือก "เลือกภาพบางส่วน" ถือว่าได้สิทธิ์คลังภาพแล้ว ไม่ต้องถามซ้ำ
        if (Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) {
            need.remove(Manifest.permission.READ_MEDIA_IMAGES);
            need.remove(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
        }
        // ได้ตำแหน่งแบบคร่าว ๆ แล้ว (ผู้ใช้เลือกไม่ให้ตำแหน่งแม่นยำ) → ไม่ถามซ้ำทุกครั้ง
        if (has(Manifest.permission.ACCESS_COARSE_LOCATION)) need.remove(Manifest.permission.ACCESS_FINE_LOCATION);
        if (need.isEmpty() || permsPending) return;
        permsPending = true;
        try { permLauncher.launch(need.toArray(new String[0])); } catch (Exception e) { permsPending = false; }
    }

    /** ทำงานหลังได้คำตอบเรื่องสิทธิ์ตอนเปิดแอปแล้ว (ถ้าไม่ได้รออยู่ ทำทันที) */
    void runAfterPermissions(Runnable r) {
        if (permsPending) afterPerms.add(r); else r.run();
    }

    /**
     * หน้าเว็บขอใช้กล้อง/ตำแหน่ง:
     *  - ได้สิทธิ์จากระบบแล้ว → อนุญาตทันที และจำไว้ (ไม่ถามซ้ำ)
     *  - กำลังรอคำตอบตอนเปิดแอป → รอคำตอบชุดนั้น ไม่เด้งถามซ้อน
     *  - ยังไม่ได้สิทธิ์ → ให้ Capacitor ถามระบบตามปกติ (ครั้งเดียวต่อการใช้งานจริง)
     */
    private void installPermissionAwareChromeClient() {
        try {
            Bridge bridge = getBridge();
            if (bridge == null || bridge.getWebView() == null) return;
            bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> runAfterPermissions(() -> {
                        List<String> grant = new ArrayList<>();
                        boolean missing = false;
                        for (String res : request.getResources()) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                if (has(Manifest.permission.CAMERA)) grant.add(res); else missing = true;
                            } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                missing = true;
                            }
                        }
                        if (!missing && !grant.isEmpty()) request.grant(grant.toArray(new String[0]));
                        else super.onPermissionRequest(request);
                    }));
                }

                @Override
                public void onGeolocationPermissionsShowPrompt(final String origin, final GeolocationPermissions.Callback callback) {
                    runOnUiThread(() -> runAfterPermissions(() -> {
                        if (hasLocation()) callback.invoke(origin, true, true);
                        else super.onGeolocationPermissionsShowPrompt(origin, callback);
                    }));
                }
            });
        } catch (Exception ignored) { }
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public void onResume() {
        super.onResume();
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // กลับจากหน้าขออนุญาต/เลือกไฟล์/แอปอื่น → ซ่อนแถบอีกครั้ง
        if (hasFocus) hideSystemBars();
    }
}
