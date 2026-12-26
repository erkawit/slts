package com.udoncourt.summonstracker;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.provider.Settings;
import android.content.ContentValues;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * ปลั๊กอินเนทีฟของแอป SLTS (เรียกจากหน้าเว็บผ่าน Capacitor.Plugins.SltsNative)
 *  - saveImage    บันทึกภาพลงคลังภาพของโทรศัพท์ (Pictures/SLTS)
 *  - openGallery  เปิดภาพในแอปคลังภาพ (หรือเปิดแอปคลังภาพ)
 *  - downloadUpdate / installUpdate  อัปเดตแอปจากในแอป (APK จาก branch apk-release)
 *  - googleSignIn เข้าสู่ระบบด้วยบัญชี Google (Credential Manager) → ID token ให้เซิร์ฟเวอร์ตรวจสอบ
 */
@CapacitorPlugin(name = "SltsNative")
public class SltsNativePlugin extends Plugin {

    @PluginMethod
    public void saveImage(PluginCall call) {
        final String b64 = call.getString("base64");
        String name = call.getString("fileName");
        if (name == null || name.trim().isEmpty()) name = "SLTS_" + System.currentTimeMillis() + ".jpg";
        if (!name.toLowerCase().endsWith(".jpg") && !name.toLowerCase().endsWith(".jpeg")) name = name + ".jpg";
        final String fileName = name.replaceAll("[\\\\/:*?\"<>|]+", "-");
        if (b64 == null || b64.isEmpty()) {
            call.reject("ไม่มีข้อมูลภาพ");
            return;
        }
        new Thread(() -> {
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                Uri uri;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = getContext().getContentResolver();
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
                    v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                    v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/SLTS");
                    v.put(MediaStore.Images.Media.IS_PENDING, 1);
                    uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IOException("สร้างไฟล์ในคลังภาพไม่ได้");
                    try (OutputStream os = cr.openOutputStream(uri)) {
                        if (os == null) throw new IOException("เปิดไฟล์ไม่ได้");
                        os.write(bytes);
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Images.Media.IS_PENDING, 0);
                    cr.update(uri, done, null, null);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "SLTS");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("สร้างโฟลเดอร์ไม่ได้");
                    File f = new File(dir, fileName);
                    try (FileOutputStream fo = new FileOutputStream(f)) {
                        fo.write(bytes);
                    }
                    MediaScannerConnection.scanFile(getContext(), new String[] { f.getAbsolutePath() }, new String[] { "image/jpeg" }, null);
                    uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                }
                JSObject ret = new JSObject();
                ret.put("uri", uri.toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("บันทึกภาพลงคลังภาพไม่สำเร็จ: " + e.getMessage(), e);
            }
        }).start();
    }

    // ---------------------------------------------------------------
    // v2.8.3: สิทธิ์ของแอป (กล้อง / ตำแหน่ง / คลังภาพ)
    // ---------------------------------------------------------------
    private boolean granted(String p) {
        return ContextCompat.checkSelfPermission(getContext(), p) == PackageManager.PERMISSION_GRANTED;
    }

    /** สถานะสิทธิ์ + บริการตำแหน่งของเครื่องเปิดอยู่หรือไม่ */
    @PluginMethod
    public void permissionStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("camera", granted(Manifest.permission.CAMERA));
        r.put("location", granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION));
        r.put("preciseLocation", granted(Manifest.permission.ACCESS_FINE_LOCATION));
        boolean photos = Build.VERSION.SDK_INT >= 33
            ? (granted(Manifest.permission.READ_MEDIA_IMAGES) || (Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)))
            : granted(Manifest.permission.READ_EXTERNAL_STORAGE);
        r.put("photos", photos);
        boolean svc = true;
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            svc = lm != null && (lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
        } catch (Exception ignored) { }
        r.put("locationService", svc);
        call.resolve(r);
    }

    /** ขอสิทธิ์ที่ยังขาดอีกครั้ง (ถ้าผู้ใช้เคยเลือก "ไม่อนุญาต" ถาวร ระบบจะไม่ถาม → ใช้ openAppSettings) */
    @PluginMethod
    public void requestAppPermissions(PluginCall call) {
        if (getActivity() instanceof MainActivity) {
            ((MainActivity) getActivity()).runOnUiThread(() -> {
                MainActivity a = (MainActivity) getActivity();
                a.requestCoreRuntimePermissions();
                a.runAfterPermissions(() -> permissionStatus(call));
            });
        } else permissionStatus(call);
    }

    /** เปิดหน้าตั้งค่าของแอปนี้ (เปิดสิทธิ์ที่ถูกปฏิเสธไว้ถาวร) */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("เปิดหน้าตั้งค่าไม่ได้", e); }
    }

    /** เปิดหน้าตั้งค่าตำแหน่ง (GPS) ของเครื่อง */
    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("เปิดหน้าตั้งค่าไม่ได้", e); }
    }

    @PluginMethod
    public void openGallery(PluginCall call) {
        String u = call.getString("uri", "");
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            if (u != null && u.startsWith("content://")) {
                i.setDataAndType(Uri.parse(u), "image/*");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                i.setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*");
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent g = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_GALLERY);
                g.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(g);
                call.resolve();
            } catch (Exception e2) {
                call.reject("ไม่พบแอปคลังภาพในเครื่อง", e2);
            }
        }
    }

    @PluginMethod
    public void googleSignIn(PluginCall call) {
        String clientId = call.getString("serverClientId", "");
        if (clientId == null || clientId.isEmpty()) {
            call.reject("ยังไม่ได้ตั้งค่า Google Client ID");
            return;
        }
        try {
            GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(clientId).build();
            GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
            CredentialManager cm = CredentialManager.Companion.create(getContext());
            cm.getCredentialAsync(
                getActivity(),
                request,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(getContext()),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        Credential c = result.getCredential();
                        if (c instanceof CustomCredential
                            && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                            try {
                                GoogleIdTokenCredential g = GoogleIdTokenCredential.Companion.createFrom(c.getData());
                                JSObject ret = new JSObject();
                                ret.put("idToken", g.getIdToken());
                                ret.put("email", g.getId());
                                ret.put("name", g.getDisplayName());
                                call.resolve(ret);
                            } catch (Exception e) {
                                call.reject("อ่านข้อมูลบัญชี Google ไม่สำเร็จ", e);
                            }
                        } else {
                            call.reject("ไม่ได้รับข้อมูลบัญชี Google");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) {
                            call.reject("cancelled", "CANCELLED");
                        } else if (e instanceof NoCredentialException) {
                            call.reject("ไม่พบบัญชี Google ในเครื่อง — เพิ่มบัญชีในการตั้งค่าโทรศัพท์ก่อน", "NO_ACCOUNT");
                        } else {
                            call.reject("เข้าสู่ระบบด้วย Google ไม่สำเร็จ: " + e.getMessage(), "GOOGLE_ERROR");
                        }
                    }
                }
            );
        } catch (Exception e) {
            call.reject("เปิดหน้าต่าง Google ไม่ได้: " + e.getMessage(), e);
        }
    }

    // ---------------------------------------------------------------
    // v2.20.1: อัปเดตแอปจากในแอป — ดาวน์โหลด → ตรวจ SHA-256/ชื่อแพ็กเกจ/รุ่น → เปิดหน้าติดตั้งของระบบ
    // (Android ตรวจลายเซ็นให้อีกชั้น: APK ที่ลงนามด้วยกุญแจอื่นติดตั้งทับไม่ได้)
    // ---------------------------------------------------------------
    private static final String UPDATE_URL_PREFIX = "https://raw.githubusercontent.com/erkawit/slts/apk-release/";
    private static final long UPDATE_MAX_BYTES = 200L * 1024 * 1024;
    private final AtomicBoolean updating = new AtomicBoolean(false);

    private File updateDir() { return new File(getContext().getCacheDir(), "updates"); }
    private File updateFile() { return new File(updateDir(), "slts-update.apk"); }

    @Override
    public void load() {
        // ลบไฟล์ติดตั้งที่ใช้ไปแล้ว (รุ่นไม่ใหม่กว่าแอปที่ติดตั้งอยู่)
        new Thread(() -> {
            File f = updateFile();
            if (f.exists() && !updating.get() && !isNewerBuild(f)) f.delete();
        }).start();
    }

    @SuppressWarnings("deprecation")
    private static long codeOf(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }

    /** เป็น APK ของแอปนี้ และ versionCode สูงกว่าที่ติดตั้งอยู่ */
    private boolean isNewerBuild(File apk) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            PackageInfo next = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
            return next != null && pkg.equals(next.packageName) && codeOf(next) > codeOf(pm.getPackageInfo(pkg, 0));
        } catch (Exception e) { return false; }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        final String url = call.getString("url", "");
        final String want = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        final long size = call.getData().optLong("size", 0);
        if (!url.startsWith(UPDATE_URL_PREFIX) || !want.matches("[0-9a-f]{64}")) {
            call.reject("ข้อมูลไฟล์อัปเดตไม่ถูกต้อง");
            return;
        }
        if (!updating.compareAndSet(false, true)) {
            call.reject("กำลังดาวน์โหลดอยู่แล้ว");
            return;
        }
        new Thread(() -> {
            File dst = updateFile();
            File part = new File(updateDir(), "slts-update.part");
            try {
                // ดาวน์โหลดไว้ครบแล้ว (เช่น ไปเปิดสิทธิ์แล้วกลับมา) ไม่ต้องโหลดซ้ำ
                if (!(dst.exists() && want.equals(sha256(dst)))) {
                    if (!updateDir().exists() && !updateDir().mkdirs()) throw new IOException("สร้างโฟลเดอร์ไม่ได้");
                    fetchTo(url, part, size);
                    if (!want.equals(sha256(part))) throw new IOException("ไฟล์ที่ดาวน์โหลดไม่สมบูรณ์ ลองใหม่อีกครั้ง");
                    if (dst.exists() && !dst.delete()) throw new IOException("ลบไฟล์เดิมไม่ได้");
                    if (!part.renameTo(dst)) throw new IOException("บันทึกไฟล์ไม่ได้");
                }
                if (!isNewerBuild(dst)) throw new IOException("ไฟล์นี้ไม่ใช่รุ่นที่ใหม่กว่าแอปที่ติดตั้งอยู่");
                call.resolve();
            } catch (Exception e) {
                part.delete();
                call.reject("ดาวน์โหลดไม่สำเร็จ: " + e.getMessage(), e);
            } finally {
                updating.set(false);
            }
        }).start();
    }

    private void fetchTo(String url, File out, long size) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) throw new IOException("เซิร์ฟเวอร์ตอบกลับ " + c.getResponseCode());
            long total = size > 0 ? size : c.getContentLength();
            long got = 0;
            long lastTick = 0;
            try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(out)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) {
                    os.write(buf, 0, n);
                    got += n;
                    if (got > UPDATE_MAX_BYTES) throw new IOException("ไฟล์ใหญ่ผิดปกติ");
                    long now = System.currentTimeMillis();
                    if (now - lastTick >= 200 || got == total) {
                        lastTick = now;
                        JSObject p = new JSObject();
                        p.put("received", got);
                        p.put("total", total);
                        notifyListeners("updateProgress", p);
                    }
                }
            }
        } finally {
            c.disconnect();
        }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }
    private void resolveCanInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", canInstall());
        call.resolve(r);
    }

    @PluginMethod
    public void canInstallUpdate(PluginCall call) { resolveCanInstall(call); }

    /** เปิดหน้า "ติดตั้งแอปที่ไม่รู้จัก" ของแอปนี้ แล้วคืนผลเมื่อผู้ใช้กดย้อนกลับ */
    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        if (canInstall()) { resolveCanInstall(call); return; }
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", getContext().getPackageName(), null));
            startActivityForResult(call, i, "installPermissionResult");
        } catch (Exception e) { call.reject("เปิดหน้าตั้งค่าไม่ได้", e); }
    }

    @ActivityCallback
    private void installPermissionResult(PluginCall call, ActivityResult result) {
        if (call != null) resolveCanInstall(call);
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        try {
            File f = updateFile();
            if (!f.exists()) { call.reject("ไม่พบไฟล์อัปเดต ลองดาวน์โหลดใหม่"); return; }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("เปิดหน้าติดตั้งไม่ได้: " + e.getMessage(), e); }
    }

    /** ทางสำรอง: ดาวน์โหลดด้วยเบราว์เซอร์ของเครื่อง */
    @PluginMethod
    public void openUpdateInBrowser(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith(UPDATE_URL_PREFIX)) { call.reject("ลิงก์ไม่ถูกต้อง"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("เปิดเบราว์เซอร์ไม่ได้", e); }
    }
}
