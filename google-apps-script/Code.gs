/**
 * Google Apps Script สำหรับระบบจัดเก็บข้อมูลพิกัดส่งหมาย (Summons Location Tracking System)
 * ศาลจังหวัดอุดรธานี
 * 
 * Google Drive Folder ID: 1ArsWIsoIIYeQY3o_dPrsTpBXy4pEXQuQ
 * Google Sheet ID: 1fGlWXNMBNfieDdm_jp7eAfK4RgEB2lYRsichFrloQRo
 */

const FOLDER_ID = "1ArsWIsoIIYeQY3o_dPrsTpBXy4pEXQuQ";
const SPREADSHEET_ID = "1fGlWXNMBNfieDdm_jp7eAfK4RgEB2lYRsichFrloQRo";
const SHEET_NAME = "บันทึกการส่งหมาย";
const USERS_SHEET_NAME = "users";
const HANDOFF_SHEET_NAME = "device_handoff";

/**
 * ฟังก์ชันสำหรับรับคำขอแบบ POST จากเว็บแอป
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(30000);

  try {
    let data;
    if (e.postData && e.postData.contents) {
      data = JSON.parse(e.postData.contents);
    } else if (e.parameter) {
      data = e.parameter;
    } else {
      throw new Error("No data received");
    }

    // ==========================================
    // v2.0: ล็อกการเข้าถึงด้วย BRIDGE_SECRET (Script Properties)
    // เมื่อตั้งค่าแล้ว จะรับคำขอเฉพาะจากเซิร์ฟเวอร์ /api ของระบบ (ที่รู้ secret) เท่านั้น
    // ==========================================
    if (!isBridgeAuthorized(data)) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "unauthorized: ระบบย้ายไปใช้ API ใหม่แล้ว กรุณาอัปเดตแอป"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    let folder;
    try {
      folder = DriveApp.getFolderById(FOLDER_ID);
    } catch (fe) {
      folder = DriveApp.getRootFolder();
    }

    // ==========================================
    // v2.0 ACTION: DRIVE_UPLOAD / DRIVE_TRASH (สะพานเก็บไฟล์ภาพสำหรับ API บน Vercel + Neon)
    // ==========================================
    // ==========================================
    // v3 (SLTS v2.19): ไฟล์ภาพเข้ารหัส + ไฟล์ส่วนตัวเท่านั้น
    //  - bridge_info : แจ้งรุ่นของสะพาน (เซิร์ฟเวอร์จะเข้ารหัสภาพเมื่อ version >= 3)
    //  - drive_get   : อ่านไฟล์ (เฉพาะไฟล์ในโฟลเดอร์ภาพของระบบ) ส่งกลับเป็น base64 ให้เซิร์ฟเวอร์ถอดรหัส
    //  - drive_lockdown : ยกเลิกการแชร์ "ทุกคนที่มีลิงก์" ของไฟล์ในโฟลเดอร์ (ทำทีละชุด)
    // ==========================================
    if (data.action === "bridge_info") {
      return ContentService.createTextOutput(JSON.stringify({ status: "success", version: 3 })).setMimeType(ContentService.MimeType.JSON);
    }
    if (data.action === "drive_get") {
      const f = DriveApp.getFileById(String(data.fileId || ""));
      if (!isInPhotoFolder_(f, folder)) throw new Error("file is not in the SLTS photo folder");
      const bytes = f.getBlob().getBytes();
      if (bytes.length > 8 * 1024 * 1024) throw new Error("file too large");
      return ContentService.createTextOutput(JSON.stringify({ status: "success", base64: Utilities.base64Encode(bytes), size: bytes.length }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (data.action === "drive_lockdown") {
      const r = lockdownPhotoFolder_(folder, Number(data.limit) || 400);
      return ContentService.createTextOutput(JSON.stringify(Object.assign({ status: "success" }, r))).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "drive_upload") {
      if (!data.imageBase64 || !data.fileName) throw new Error("imageBase64 and fileName are required");
      let b64 = String(data.imageBase64);
      if (b64.indexOf("base64,") !== -1) b64 = b64.split("base64,")[1];
      const safeName = String(data.fileName).replace(/[\\\/:*?"<>|]/g, "_").slice(0, 180);
      const mime = data.mimeType === "application/octet-stream" ? "application/octet-stream" : "image/jpeg";
      const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, safeName);
      const created = folder.createFile(blob);
      // v3: ไม่เปิดแชร์สาธารณะอีกต่อไป — ทุกภาพเปิดดูผ่านเว็บของระบบ (/api/photo) เท่านั้น
      try { created.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (se) {}
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        fileId: created.getId(),
        fileUrl: created.getUrl()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "drive_trash") {
      let trashed = false;
      try {
        DriveApp.getFileById(String(data.fileId || "")).setTrashed(true);
        trashed = true;
      } catch (te) {}
      return ContentService.createTextOutput(JSON.stringify({ status: "success", trashed: trashed }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const spreadsheet = getTargetSpreadsheetFile(folder);

    // ==========================================
    // ACTION: DEVICE_HANDOFF & SHARE_ROUTE (ส่งข้อมูลพิกัดและแชร์เส้นทางข้ามอุปกรณ์ / ข้ามบุคคล)
    // ==========================================
    if (data.action === "send_handoff" || data.action === "share_route") {
      const handoffSheet = getHandoffSheet(spreadsheet);
      let targetUserIds = [];
      if (Array.isArray(data.target_user_ids) && data.target_user_ids.length > 0) {
        targetUserIds = data.target_user_ids.map(function(u) { return String(u || '').trim().toLowerCase(); }).filter(Boolean);
      } else if (data.target_user_id || data.user_id || data.username) {
        targetUserIds = [String(data.target_user_id || data.user_id || data.username).trim().toLowerCase()];
      } else {
        targetUserIds = ['anonymous'];
      }

      const fromUserId = String(data.from_user_id || data.sender_username || '').trim().toLowerCase();
      const fromUserName = String(data.from_user_name || data.sender_name || fromUserId).trim();
      const handoffType = String(data.type || (data.action === "share_route" ? 'share_route' : 'handoff')).trim();
      const timestamp = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
      const hData = handoffSheet.getDataRange().getValues();

      const stopsJsonStr = safeHandoffJsonStringify(data.stops || []);
      const startJsonStr = safeHandoffJsonStringify(data.startLocation || '');
      const endJsonStr = safeHandoffJsonStringify(data.endLocation || '');
      const payloadJsonStr = safeHandoffJsonStringify(data);

      targetUserIds.forEach(function(targetUserId) {
        let foundRow = -1;
        for (let i = hData.length - 1; i >= 1; i--) {
          if (String(hData[i][0] || '').trim().toLowerCase() === targetUserId) {
            foundRow = i + 1;
            break;
          }
        }

        const rowValues = [
          targetUserId,
          String(data.queryString || ''),
          String(data.fullAddress || ''),
          String(data.caseNumber || ''),
          stopsJsonStr,
          String(data.lat || ''),
          String(data.lng || ''),
          "pending",
          timestamp,
          timestamp,
          fromUserId,
          fromUserName,
          handoffType,
          startJsonStr,
          endJsonStr,
          payloadJsonStr
        ];

        if (foundRow !== -1) {
          handoffSheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
        } else {
          handoffSheet.appendRow(rowValues);
        }
      });

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: handoffType === 'share_route' ? "Shared route sent to " + targetUserIds.length + " users" : "Handoff payload sent to pending state",
        recipients_count: targetUserIds.length,
        recipients: targetUserIds,
        from_user_id: fromUserId,
        from_user_name: fromUserName,
        type: handoffType,
        timestamp: timestamp
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: SAVE_USER_ROUTE (บันทึกข้อมูลเส้นทางการส่งหมายบน Server เพื่อใช้งานได้จากทุกที่)
    // ==========================================
    if (data.action === "save_user_route") {
      const handoffSheet = getHandoffSheet(spreadsheet);
      const targetUserId = String(data.user_id || data.target_user_id || data.username || 'anonymous').trim().toLowerCase();
      const timestamp = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
      const hData = handoffSheet.getDataRange().getValues();

      let foundRow = -1;
      let existingStatus = "";
      for (let i = hData.length - 1; i >= 1; i--) {
        if (String(hData[i][0] || '').trim().toLowerCase() === targetUserId) {
          foundRow = i + 1;
          existingStatus = String(hData[i][7] || '').trim().toLowerCase();
          break;
        }
      }

      const stopsJsonStr = safeHandoffJsonStringify(data.stops || []);
      const startJsonStr = safeHandoffJsonStringify(data.startLocation || '');
      const endJsonStr = safeHandoffJsonStringify(data.endLocation || '');
      const payloadJsonStr = safeHandoffJsonStringify(data);

      // หากสถานะเดิมเป็น pending (กำลังส่ง Handoff ไปยังมือถือ) ให้คงสถานะ pending ไว้เพื่อไม่ให้ตัดหน้าการแจ้งเตือน
      const newStatus = (existingStatus === "pending") ? "pending" : "active_route";

      const rowValues = [
        targetUserId,
        String(data.queryString || ''),
        String(data.fullAddress || ''),
        String(data.caseNumber || ''),
        stopsJsonStr,
        String(data.lat || ''),
        String(data.lng || ''),
        newStatus,
        timestamp,
        timestamp,
        targetUserId,
        String(data.userName || data.name || targetUserId),
        "user_saved_route",
        startJsonStr,
        endJsonStr,
        payloadJsonStr
      ];

      if (foundRow !== -1) {
        handoffSheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
      } else {
        handoffSheet.appendRow(rowValues);
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Route saved to server successfully",
        user_id: targetUserId,
        timestamp: timestamp
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "get_pending_handoff" || data.action === "get_user_route" || data.action === "get_latest_handoff") {
      const handoffSheet = getHandoffSheet(spreadsheet);
      const targetUserId = String(data.target_user_id || data.user_id || data.username || '').trim().toLowerCase();
      const hData = handoffSheet.getDataRange().getValues();

      let matchedItem = null;
      for (let i = hData.length - 1; i >= 1; i--) {
        const uId = String(hData[i][0] || '').trim().toLowerCase();
        const status = String(hData[i][7] || '').trim().toLowerCase();
        
        const isUserMatch = Boolean(targetUserId && uId === targetUserId);
        if (isUserMatch) {
          if (status === "cleared") {
            // หยุดการค้นหาทันที! เนื่องจากเส้นทางล่าสุดของผู้ใช้นี้ถูกสั่งล้างแล้ว ห้ามวนลูปย้อนกลับไปหยิบเอาเส้นทางเก่าในอดีตมาแสดงเด็ดขาด
            break;
          }
          if (data.action === "get_pending_handoff" && status !== "pending") {
            continue;
          }

          let fullPayload = null;
          if (hData[i][15]) {
            try { fullPayload = JSON.parse(hData[i][15]); } catch (pe) {}
          }

          let parsedStops = [];
          if (fullPayload && fullPayload.stops) {
            parsedStops = fullPayload.stops;
          } else {
            try { parsedStops = JSON.parse(hData[i][4] || '[]'); } catch (pe) { parsedStops = []; }
          }

          let parsedStart = null;
          if (fullPayload && fullPayload.startLocation) {
            parsedStart = fullPayload.startLocation;
          } else if (hData[i][13]) {
            try { parsedStart = JSON.parse(hData[i][13]); } catch (pe) {}
          }

          let parsedEnd = null;
          if (fullPayload && fullPayload.endLocation) {
            parsedEnd = fullPayload.endLocation;
          } else if (hData[i][14]) {
            try { parsedEnd = JSON.parse(hData[i][14]); } catch (pe) {}
          }

          matchedItem = {
            user_id: hData[i][0],
            target_user_id: hData[i][0],
            queryString: hData[i][1],
            fullAddress: hData[i][2],
            caseNumber: hData[i][3],
            stops: parsedStops,
            lat: hData[i][5] ? parseFloat(hData[i][5]) : null,
            lng: hData[i][6] ? parseFloat(hData[i][6]) : null,
            status: hData[i][7],
            timestamp: hData[i][8] instanceof Date ? Utilities.formatDate(hData[i][8], "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss") : String(hData[i][8] || ''),
            updated_at: hData[i][9] instanceof Date ? Utilities.formatDate(hData[i][9], "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss") : String(hData[i][9] || ''),
            from_user_id: hData[i][10] || (fullPayload ? fullPayload.from_user_id : ''),
            from_user_name: hData[i][11] || (fullPayload ? fullPayload.from_user_name : ''),
            type: hData[i][12] || (fullPayload ? fullPayload.type : 'handoff'),
            startLocation: parsedStart,
            endLocation: parsedEnd,
            isRoundTrip: fullPayload ? Boolean(fullPayload.isRoundTrip) : false,
            routeRoadPolyline: fullPayload ? fullPayload.routeRoadPolyline : null,
            totalDistanceKm: fullPayload ? fullPayload.totalDistanceKm : null,
            note: fullPayload ? fullPayload.note : ''
          };
          break;
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        hasPending: Boolean(matchedItem && matchedItem.status === "pending"),
        hasRoute: Boolean(matchedItem && matchedItem.status !== "cleared"),
        handoff: matchedItem,
        route: matchedItem
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "ack_handoff") {
      const handoffSheet = getHandoffSheet(spreadsheet);
      const targetUserId = String(data.target_user_id || data.user_id || data.username || '').trim().toLowerCase();
      const timestamp = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
      const hData = handoffSheet.getDataRange().getValues();

      let updated = false;
      for (let i = hData.length - 1; i >= 1; i--) {
        const uId = String(hData[i][0] || '').trim().toLowerCase();
        if (uId === targetUserId) {
          const prevType = String(hData[i][12] || '').trim();
          // หากเป็นการแชร์มาจากผู้อื่น ให้คงสถานะเป็น shared_active เพื่อให้เปิดใช้งานได้จนกว่าจะกดล้างเอง
          const newStatus = (prevType === 'share_route') ? "shared_active" : "received";
          handoffSheet.getRange(i + 1, 8).setValue(newStatus);
          handoffSheet.getRange(i + 1, 10).setValue(timestamp);
          updated = true;
          break;
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: updated ? "Handoff status updated" : "User record not found",
        updated: updated,
        timestamp: timestamp
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: CLEAR_USER_ROUTE / DISMISS_HANDOFF (ล้างข้อมูลเส้นทางส่งหมายเมื่อผู้ใช้กดล้างด้วยตนเอง)
    // ==========================================
    if (data.action === "clear_user_route" || data.action === "dismiss_handoff") {
      const handoffSheet = getHandoffSheet(spreadsheet);
      const targetUserId = String(data.target_user_id || data.user_id || data.username || '').trim().toLowerCase();
      const timestamp = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
      const hData = handoffSheet.getDataRange().getValues();

      let cleared = false;
      for (let i = hData.length - 1; i >= 1; i--) {
        const uId = String(hData[i][0] || '').trim().toLowerCase();
        if (uId === targetUserId) {
          handoffSheet.getRange(i + 1, 8).setValue("cleared");
          handoffSheet.getRange(i + 1, 10).setValue(timestamp);
          cleared = true;
        }
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: cleared ? "User route marked as cleared" : "User record not found",
        cleared: cleared,
        timestamp: timestamp
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: SEARCH_PLACE / GEOCODE (ค้นหาสถานที่และพิกัดผ่าน Google Maps Geocoder)
    // ==========================================
    if (data.action === "search_place" || data.action === "geocode") {
      const query = String(data.q || data.query || '').trim();
      const results = [];
      if (query) {
        try {
          const geocoder = Maps.newGeocoder().setLanguage('th');
          const response = geocoder.geocode(query);
          if (response && response.status === 'OK' && response.results) {
            for (let i = 0; i < response.results.length; i++) {
              const r = response.results[i];
              results.push({
                name: r.formatted_address ? r.formatted_address.split(',')[0].trim() : query,
                formatted_address: r.formatted_address || '',
                lat: r.geometry && r.geometry.location ? r.geometry.location.lat : null,
                lng: r.geometry && r.geometry.location ? r.geometry.location.lng : null
              });
            }
          }
        } catch (geoErr) {
          // fallback
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        results: results
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: LOG_ACTIVITY (บันทึกประวัติการนำเข้าและใช้งานแผนที่ลงไฟล์ Log บน Google Drive)
    // ==========================================
    if (data.action === "log_activity" || data.action === "log_map_action") {
      const logFileName = "map_activity_logs.log";
      const files = folder.getFilesByName(logFileName);
      let logFile;
      if (files.hasNext()) {
        logFile = files.next();
      } else {
        logFile = folder.createFile(logFileName, "=== ระบบบันทึกประวัติการใช้งานแผนที่และหมุด (SLTS Audit Logs) ===\n\n");
      }

      const timestamp = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
      const user = data.user || {};
      const username = user.username || data.username || "anonymous";
      const name = user.name || data.name || username;
      const role = user.role || data.role || "user";
      const actionType = data.actionType || data.activity || "MAP_ACTION";
      const details = data.details || data.message || "-";
      const extra = data.extra ? ` | DATA: ${JSON.stringify(data.extra)}` : "";

      const logEntry = `[${timestamp}] [USER: ${name} (@${username}) | ROLE: ${role}] [ACTION: ${actionType}] [DETAILS: ${details}]${extra}\n`;

      // ต่อท้ายเนื้อหาไฟล์ Log
      const existingContent = logFile.getBlob().getDataAsString();
      logFile.setContent(existingContent + logEntry);

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "Logged successfully",
        timestamp: timestamp
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: GET_DATA (ดึงข้อมูลบันทึกการส่งหมายทั้งหมด)
    // ==========================================
    if (data.action === "get_data" || data.action === "get_summons") {
      const sheet = getSummonsSheet(spreadsheet);
      const sData = sheet.getDataRange().getValues();
      const rows = [];
      if (sData.length > 1) {
        const headers = sData[0];
        for (let i = 1; i < sData.length; i++) {
          if (!sData[i][0] && !sData[i][1]) continue;
          const rowObj = {};
          for (let j = 0; j < headers.length; j++) {
            const h = String(headers[j] || '').trim();
            let val = sData[i][j];
            if (val instanceof Date) {
              val = Utilities.formatDate(val, "Asia/Bangkok", "dd/MM/yyyy HH:mm:ss");
            }
            rowObj[h] = val !== undefined && val !== null ? String(val) : '';
          }
          rows.push(rowObj);
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        data: rows
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: USER MANAGEMENT (จัดการผู้ใช้งานใน Sheet 'users')
    // ==========================================
    if (data.action === "get_users") {
      const usersSheet = getUsersSheet(spreadsheet);
      const uData = usersSheet.getDataRange().getValues();
      const usersList = [];
      // v2.0: ส่งรหัสผ่านกลับเฉพาะสคริปต์ย้ายข้อมูล (มี secret ถูกต้อง + includePasswords) เท่านั้น
      const allowPasswords = Boolean(getBridgeSecret() && data.secret === getBridgeSecret() && data.includePasswords);
      for (let i = 1; i < uData.length; i++) {
        if (uData[i][0]) {
          const courtCat = String(uData[i][5] || 'ศาลจังหวัด').trim();
          let courtName = String(uData[i][6] || '').trim();
          const prov = String(uData[i][7] || 'อุดรธานี').trim();
          if (!courtName) {
            if (courtCat === 'ศาลไม่สังกัดภาค') courtName = 'ศาลแพ่ง';
            else if (courtCat === 'ศาลแขวง') courtName = 'ศาลแขวง' + prov;
            else if (courtCat === 'ศาลเยาวชนและครอบครัว') courtName = 'ศาลเยาวชนและครอบครัวจังหวัด' + prov;
            else courtName = 'ศาลจังหวัด' + prov;
          }
          usersList.push({
            username: String(uData[i][0] || '').trim(),
            password: allowPasswords ? String(uData[i][1] || '').trim() : undefined,
            role: String(uData[i][2] || 'user').trim(),
            name: String(uData[i][3] || uData[i][0]).trim(),
            createdAt: String(uData[i][4] || '').trim(),
            courtCategory: courtCat,
            assignedCourt: courtName,
            assignedProvince: prov,
            'ประเภทศาล': courtCat,
            'ศาลที่สังกัด': courtName,
            'จังหวัดที่ส่งหมาย': prov
          });
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        users: usersList
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "save_user" || data.action === "update_user_password" || data.action === "update_user_profile") {
      const usersSheet = getUsersSheet(spreadsheet);
      const uData = usersSheet.getDataRange().getValues();
      const targetUsername = String(data.username || '').trim();
      if (!targetUsername) {
        throw new Error("ไม่พบชื่อผู้ใช้งาน (Username is required)");
      }

      let foundRow = -1;
      for (let i = 1; i < uData.length; i++) {
        if (String(uData[i][0] || '').trim().toLowerCase() === targetUsername.toLowerCase()) {
          foundRow = i + 1;
          break;
        }
      }

      const dateNow = data.createdAt || Utilities.formatDate(new Date(), "Asia/Bangkok", "dd/MM/yyyy");
      const courtCat = String(data.courtCategory || data['ประเภทศาล'] || 'ศาลจังหวัด').trim();
      const courtName = String(data.assignedCourt || data['ศาลที่สังกัด'] || data['ชื่อศาล'] || '').trim();
      const prov = String(data.assignedProvince || data['จังหวัดที่ส่งหมาย'] || data['จังหวัดรับผิดชอบ'] || data['จังหวัด'] || 'อุดรธานี').trim();

      if (foundRow !== -1) {
        // อัปเดตข้อมูลผู้ใช้เดิม
        if (data.password) usersSheet.getRange(foundRow, 2).setValue(String(data.password));
        if (data.role && targetUsername !== 'admin') usersSheet.getRange(foundRow, 3).setValue(String(data.role));
        if (data.name) usersSheet.getRange(foundRow, 4).setValue(String(data.name));
        if (courtCat) usersSheet.getRange(foundRow, 6).setValue(courtCat);
        if (courtName) usersSheet.getRange(foundRow, 7).setValue(courtName);
        if (prov) usersSheet.getRange(foundRow, 8).setValue(prov);
      } else {
        // เพิ่มผู้ใช้ใหม่
        usersSheet.appendRow([
          targetUsername,
          String(data.password || '123456'),
          String(data.role || 'user'),
          String(data.name || targetUsername),
          dateNow,
          courtCat,
          courtName || (prov ? `ศาลจังหวัด${prov}` : 'ศาลจังหวัดอุดรธานี'),
          prov
        ]);
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: `บันทึกข้อมูลผู้ใช้ @${targetUsername} ใน Google Sheet สำเร็จ`
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "delete_user") {
      const usersSheet = getUsersSheet(spreadsheet);
      const targetUsername = String(data.username || '').trim();
      if (targetUsername.toLowerCase() === 'admin') {
        throw new Error("ไม่สามารถลบผู้ดูแลระบบหลัก (admin) ได้");
      }

      const uData = usersSheet.getDataRange().getValues();
      let foundRow = -1;
      for (let i = 1; i < uData.length; i++) {
        if (String(uData[i][0] || '').trim().toLowerCase() === targetUsername.toLowerCase()) {
          foundRow = i + 1;
          break;
        }
      }

      if (foundRow > 1) {
        usersSheet.deleteRow(foundRow);
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: `ลบผู้ใช้ @${targetUsername} ออกจาก Google Sheet เรียบร้อยแล้ว`
        })).setMimeType(ContentService.MimeType.JSON);
      } else {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: `ไม่พบผู้ใช้ @${targetUsername} ใน Google Sheet`
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (data.action === "sync_all_users" && Array.isArray(data.users)) {
      const usersSheet = getUsersSheet(spreadsheet);
      const uData = usersSheet.getDataRange().getValues();
      const existingUserMap = new Map();
      for (let i = 1; i < uData.length; i++) {
        existingUserMap.set(String(uData[i][0] || '').trim().toLowerCase(), i + 1);
      }

      data.users.forEach(u => {
        const uName = String(u.username || '').trim();
        if (!uName) return;
        const prov = String(u.assignedProvince || u['จังหวัดที่ส่งหมาย'] || u['จังหวัดรับผิดชอบ'] || u['จังหวัด'] || 'อุดรธานี').trim();
        const courtCat = String(u.courtCategory || u['ประเภทศาล'] || 'ศาลจังหวัด').trim();
        const courtName = String(u.assignedCourt || u['ศาลที่สังกัด'] || (prov ? `ศาลจังหวัด${prov}` : 'ศาลจังหวัดอุดรธานี')).trim();

        if (!existingUserMap.has(uName.toLowerCase())) {
          usersSheet.appendRow([
            uName,
            String(u.password || '123456'),
            String(u.role || 'user'),
            String(u.name || uName),
            String(u.createdAt || Utilities.formatDate(new Date(), "Asia/Bangkok", "dd/MM/yyyy")),
            courtCat,
            courtName,
            prov
          ]);
        } else {
          const rowIdx = existingUserMap.get(uName.toLowerCase());
          if (courtCat) usersSheet.getRange(rowIdx, 6).setValue(courtCat);
          if (courtName) usersSheet.getRange(rowIdx, 7).setValue(courtName);
          if (prov) usersSheet.getRange(rowIdx, 8).setValue(prov);
        }
      });

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "ซิงค์รายชื่อผู้ใช้งานและคอลัมน์ศาล/จังหวัดกับ Google Sheet สำเร็จ"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION 1: DELETE (ลบเฉพาะ 1 แถวเป้าหมายที่ระบุใน Google Sheet และลบไฟล์ใน Google Drive)
    // ป้องกันการลบแถวทั้งหมด 100% โดยอ้างอิง Row Index และ Drive File ID ที่ยืนยันแล้วเท่านั้น
    // ==========================================
    if (data.action === "delete") {
      const sheet = getSummonsSheet(spreadsheet);
      let deletedRows = 0;
      let deletedFiles = 0;

      // 1. ลบไฟล์ใน Google Drive โดยอ้างอิงจาก Drive File ID โดยตรง
      if (data.fileId && typeof data.fileId === 'string' && data.fileId.trim() !== '') {
        try {
          const file = DriveApp.getFileById(data.fileId.trim());
          file.setTrashed(true);
          deletedFiles++;
        } catch (err) {
          console.warn("Delete file by ID error:", err);
        }
      }

      // 2. ตรวจสอบและค้นหาตำแหน่งแถวเป้าหมายใน Google Sheet (Exact Targeted Row)
      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: "ไม่มีแถวข้อมูลใน Google Sheet ให้ลบ",
          deletedRows: 0,
          deletedFiles: deletedFiles
        })).setMimeType(ContentService.MimeType.JSON);
      }

      const sheetData = sheet.getDataRange().getValues();
      let targetRowIndex = -1; // 1-indexed row number in Google Sheet (ห้ามเป็น row 1 ที่เป็นหัวตาราง)

      // 2.1 ตรวจสอบความถูกต้องของ rowIndex ที่ส่งมาจาก Client ก่อน (ถ้ามี)
      if (data.rowIndex && Number(data.rowIndex) > 1 && Number(data.rowIndex) <= lastRow) {
        const checkIdx = Number(data.rowIndex) - 1;
        const row = sheetData[checkIdx];
        if (row) {
          const rowTimestamp = String(row[0] || '').trim();
          const rowCaseNumber = String(row[1] || '').trim();
          const rowFileId = String(row[13] || '').trim();

          // ยืนยันว่าแถวที่ระบุตรงกับข้อมูลที่ต้องการลบจริง (อย่างน้อย 1 เงื่อนไขเพื่อความปลอดภัย)
          if ((data.fileId && data.fileId.trim() !== '' && rowFileId === data.fileId.trim()) ||
              (data.caseNumber && data.caseNumber.trim() !== '' && rowCaseNumber === data.caseNumber.trim()) ||
              (data.timestamp && data.timestamp.trim() !== '' && rowTimestamp === data.timestamp.trim())) {
            targetRowIndex = Number(data.rowIndex);
          }
        }
      }

      // 2.2 หาก rowIndex ไม่ตรง หรือไม่ได้ส่งมา ให้ค้นหาเฉพาะ 1 แถวที่ตรงกับ Drive File ID หรือ (Timestamp + เลขคดี)
      if (targetRowIndex === -1) {
        for (let i = 1; i < sheetData.length; i++) {
          const row = sheetData[i];
          const rowTimestamp = String(row[0] || '').trim();
          const rowCaseNumber = String(row[1] || '').trim();
          const rowFileId = String(row[13] || '').trim();

          let match = false;
          if (data.fileId && data.fileId.trim() !== '' && rowFileId === data.fileId.trim()) {
            match = true;
          } else if (data.caseNumber && data.caseNumber.trim() !== '' && data.timestamp && data.timestamp.trim() !== '' &&
                     rowCaseNumber === data.caseNumber.trim() && rowTimestamp === data.timestamp.trim()) {
            match = true;
          }

          if (match) {
            targetRowIndex = i + 1;
            break; // ลบเฉพาะ 1 แถวที่พบเท่านั้น! ไม่วนลบต่อ
          }
        }
      }

      // 2.3 ดำเนินการลบเฉพาะ 1 แถวเป้าหมายเท่านั้น (และต้องไม่ใช่หัวตาราง Row 1)
      if (targetRowIndex > 1 && targetRowIndex <= lastRow) {
        sheet.deleteRow(targetRowIndex);
        deletedRows = 1;
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: deletedRows > 0 
          ? `ลบรายการแถวที่ ${targetRowIndex} ใน Google Sheet และลบไฟล์ใน Google Drive เรียบร้อยแล้ว` 
          : `ไม่พบแถวที่ตรงกับเงื่อนไขใน Google Sheet (ลบไฟล์ใน Drive: ${deletedFiles} ไฟล์)`,
        deletedRows: deletedRows,
        deletedFiles: deletedFiles,
        targetRowIndex: targetRowIndex
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION: EDIT_RECORD / UPDATE_RECORD (แก้ไขข้อมูลส่งหมายใน Google Sheet และอัปเดตไฟล์ใน Google Drive)
    // ==========================================
    if (data.action === "edit_record" || data.action === "update_record") {
      const sheet = getSummonsSheet(spreadsheet);
      const sheetData = sheet.getDataRange().getValues();
      let targetRowIndex = -1;

      if (data.rowIndex && Number(data.rowIndex) > 1 && Number(data.rowIndex) <= sheetData.length) {
        targetRowIndex = Number(data.rowIndex);
      } else if (data.oldFileId) {
        for (let i = sheetData.length - 1; i >= 1; i--) {
          if (String(sheetData[i][13] || '').trim() === String(data.oldFileId).trim()) {
            targetRowIndex = i + 1;
            break;
          }
        }
      } else if (data.caseNumber && data.timestamp) {
        for (let i = sheetData.length - 1; i >= 1; i--) {
          const rowTs = String(sheetData[i][0] || '').trim();
          const rowCase = String(sheetData[i][1] || '').trim();
          if (rowCase === String(data.caseNumber).trim() && rowTs === String(data.timestamp).trim()) {
            targetRowIndex = i + 1;
            break;
          }
        }
      }

      let fileUrl = data.fileUrl || "";
      let fileId = data.fileId || "";

      // หากมีการอัปโหลดรูปภาพใหม่เพื่อทับไฟล์เดิม
      if (data.imageBase64 && data.fileName) {
        if (data.oldFileId) {
          try {
            const oldFile = DriveApp.getFileById(data.oldFileId);
            oldFile.setTrashed(true);
          } catch (err) {
            console.warn("Trash old file error on edit:", err);
          }
        }

        let base64String = data.imageBase64;
        if (base64String.indexOf("base64,") !== -1) {
          base64String = base64String.split("base64,")[1];
        }
        const decodedBytes = Utilities.base64Decode(base64String);
        const blob = Utilities.newBlob(decodedBytes, "image/jpeg", data.fileName);
        const createdFile = folder.createFile(blob);
        fileId = createdFile.getId();
        fileUrl = createdFile.getUrl();
      }

      // ตรวจสอบสิทธิ์การแก้ไข (Permission Check):
      // อนุญาตเฉพาะ Admin หรือผู้ที่บันทึกข้อมูลนั้นๆ เท่านั้น
      const currentEditingUser = String(data.uploader || data.username || data.user_id || '').trim().toLowerCase();
      const currentRole = String(data.role || data.uploaderRole || '').trim().toLowerCase();

      if (targetRowIndex > 1 && targetRowIndex <= sheetData.length) {
        const rowUploader = String(sheetData[targetRowIndex - 1][14] || '').trim().toLowerCase();
        if (currentRole !== 'admin' && rowUploader && currentEditingUser && rowUploader !== currentEditingUser) {
          return ContentService.createTextOutput(JSON.stringify({
            status: "error",
            message: `ท่านไม่มีสิทธิ์แก้ไขข้อมูลนี้ (สามารถแก้ไขได้เฉพาะผู้บันทึก @${rowUploader} หรือผู้ดูแลระบบเท่านั้น)`
          })).setMimeType(ContentService.MimeType.JSON);
        }

        if (data.caseNumber) sheet.getRange(targetRowIndex, 2).setValue(data.caseNumber);
        if (data.courtType) sheet.getRange(targetRowIndex, 3).setValue(data.courtType);
        if (data.district) sheet.getRange(targetRowIndex, 4).setValue(data.district);
        if (data.subdistrict) sheet.getRange(targetRowIndex, 5).setValue(data.subdistrict);
        if (data.locationType) sheet.getRange(targetRowIndex, 6).setValue(data.locationType);
        if (data.locationText) sheet.getRange(targetRowIndex, 7).setValue(data.locationText);
        if (data.lat) sheet.getRange(targetRowIndex, 8).setValue(Number(data.lat));
        if (data.lng) sheet.getRange(targetRowIndex, 9).setValue(Number(data.lng));
        if (data.heading !== undefined) sheet.getRange(targetRowIndex, 10).setValue(data.heading);

        if (fileUrl && fileId) {
          sheet.getRange(targetRowIndex, 11).setValue(data.fileName || "");
          sheet.getRange(targetRowIndex, 12).setValue(fileUrl);
          sheet.getRange(targetRowIndex, 14).setValue(fileId);
        }

        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: `แก้ไขข้อมูลเลขคดี ${data.caseNumber} เรียบร้อยแล้ว`,
          targetRowIndex: targetRowIndex,
          fileUrl: fileUrl,
          fileId: fileId
        })).setMimeType(ContentService.MimeType.JSON);
      } else {
        // หากไม่พบแถวเดิม ให้ append เข้าไปใหม่
        sheet.appendRow([
          data.dateTime || Utilities.formatDate(new Date(), "Asia/Bangkok", "dd/MM/yyyy HH:mm:ss"),
          data.caseNumber || "",
          data.courtType || "",
          data.district || "",
          data.subdistrict || "",
          data.locationType || "",
          data.locationText || "",
          data.lat ? Number(data.lat) : "",
          data.lng ? Number(data.lng) : "",
          data.heading !== undefined ? data.heading : "",
          data.fileName || "",
          fileUrl || "",
          "",
          fileId || "",
          data.uploader || data.username || data.uploadedBy || ""
        ]);
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: `บันทึกข้อมูลแก้ไขเข้า Google Sheet สำเร็จ`,
          fileUrl: fileUrl,
          fileId: fileId
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // ==========================================
    // ACTION: UPLOAD_ROUTE_REFERENCE_IMAGE (อัปโหลดรูปภาพประกอบการวางแผนเส้นทางลง Google Drive ชั่วคราวเพื่อให้เปิดดูบนมือถือได้)
    // ==========================================
    if (data.action === "upload_route_reference_image") {
      let fileUrl = "";
      let fileId = "";
      let directUrl = "";

      if (data.imageBase64) {
        let base64String = data.imageBase64;
        if (base64String.indexOf("base64,") !== -1) {
          base64String = base64String.split("base64,")[1];
        }
        
        const fileName = (data.fileName || `route_ref_${data.caseNumber || 'stop'}_${Date.now()}.jpg`).replace(/[^\w\.\-]/g, '_');
        const decodedBytes = Utilities.base64Decode(base64String);
        const blob = Utilities.newBlob(decodedBytes, "image/jpeg", fileName);
        const createdFile = folder.createFile(blob);
        
        // กำหนดสิทธิ์ให้เปิดดูผ่านลิงก์ได้สำหรับแสดงผลบนมือถือ
        try {
          createdFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); // v3: ไม่แชร์สาธารณะ
        } catch (shareErr) {
          console.warn("Set sharing error:", shareErr);
        }

        fileId = createdFile.getId();
        fileUrl = createdFile.getUrl();
        directUrl = `https://lh3.googleusercontent.com/d/${fileId}`;
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "อัปโหลดรูปภาพประกอบการวางแผนเส้นทางสำเร็จ",
        fileId: fileId,
        fileUrl: fileUrl,
        imageUrl: directUrl || fileUrl
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // ==========================================
    // ACTION 2: UPLOAD_IMAGE (อัปโหลดรูปภาพลง Google Drive และบันทึกข้อมูลเข้า Google Sheet ในขั้นตอนเดียว)
    // ==========================================
    if (data.action === "upload_image" || !data.action) {
      const sheet = getSummonsSheet(spreadsheet);
      let fileUrl = "";
      let fileId = "";

      // หากเป็นการแทนที่ไฟล์เดิม (Overwrite) และมี oldFileId ให้ย้ายไฟล์เดิมใน Drive ไปยังถังขยะ
      if (data.overwrite && data.oldFileId) {
        try {
          const oldFile = DriveApp.getFileById(data.oldFileId);
          oldFile.setTrashed(true);
        } catch (err) {
          console.warn("Trash old file error:", err);
        }
      }

      // บันทึกรูปภาพ (Base64) ลงใน Google Drive Folder (เร็วสูงสุด)
      if (data.imageBase64 && data.fileName) {
        let base64String = data.imageBase64;
        if (base64String.indexOf("base64,") !== -1) {
          base64String = base64String.split("base64,")[1];
        }
        
        const decodedBytes = Utilities.base64Decode(base64String);
        const blob = Utilities.newBlob(decodedBytes, "image/jpeg", data.fileName);
        const createdFile = folder.createFile(blob);
        
        fileId = createdFile.getId();
        fileUrl = createdFile.getUrl();
      }

      // 1. ถ้าเป็นการแทนที่แถวเดิม (Overwrite หรือ Manual Upload ที่มีอยู่แล้ว) -> ค้นหาและอัปเดตแถวเป้าหมาย
      const sheetData = sheet.getDataRange().getValues();
      let targetRowIndex = -1;

      if (data.overwrite || data.isManualUpload || data.forceUpdate) {
        if (data.rowIndex && Number(data.rowIndex) > 1 && Number(data.rowIndex) <= sheetData.length) {
          targetRowIndex = Number(data.rowIndex);
        } else if (data.oldFileId) {
          for (let i = sheetData.length - 1; i >= 1; i--) {
            if (String(sheetData[i][13] || '').trim() === String(data.oldFileId).trim()) {
              targetRowIndex = i + 1;
              break;
            }
          }
        }
        
        // หากยังไม่เจอแถว ให้ค้นหาจากเลขคดี (Case Number) ในชีต
        if (targetRowIndex === -1 && data.caseNumber) {
          const targetCase = String(data.caseNumber).trim().toLowerCase();
          for (let i = sheetData.length - 1; i >= 1; i--) {
            const rowCase = String(sheetData[i][1] || '').trim().toLowerCase();
            if (rowCase && (rowCase === targetCase || rowCase.replace(/\s+/g, '') === targetCase.replace(/\s+/g, ''))) {
              targetRowIndex = i + 1;
              break;
            }
          }
        }
      }

      const timestamp = new Date();
      const thaiDateStr = data.dateTime || Utilities.formatDate(timestamp, "Asia/Bangkok", "dd/MM/yyyy HH:mm:ss");
      const uploaderUser = data.uploader || data.username || data.uploadedBy || data.user_id || "";

      if (targetRowIndex > 1) {
        // อัปเดตแถวเดิมใน Google Sheet ครบทุกฟิลด์สำคัญ
        if (thaiDateStr) sheet.getRange(targetRowIndex, 1).setValue(thaiDateStr);
        if (data.courtType) sheet.getRange(targetRowIndex, 3).setValue(data.courtType);
        if (data.district) sheet.getRange(targetRowIndex, 4).setValue(data.district);
        if (data.subdistrict) sheet.getRange(targetRowIndex, 5).setValue(data.subdistrict);
        if (data.locationType) sheet.getRange(targetRowIndex, 6).setValue(data.locationType);
        if (data.locationText) sheet.getRange(targetRowIndex, 7).setValue(data.locationText);
        if (data.lat) sheet.getRange(targetRowIndex, 8).setValue(Number(data.lat));
        if (data.lng) sheet.getRange(targetRowIndex, 9).setValue(Number(data.lng));
        if (data.heading !== undefined) sheet.getRange(targetRowIndex, 10).setValue(data.heading);
        sheet.getRange(targetRowIndex, 11).setValue(data.fileName || "");
        sheet.getRange(targetRowIndex, 12).setValue(fileUrl);
        sheet.getRange(targetRowIndex, 14).setValue(fileId);
        if (uploaderUser) sheet.getRange(targetRowIndex, 15).setValue(uploaderUser);
        if (data.province) sheet.getRange(targetRowIndex, 16).setValue(data.province);
      } else {
        // 2. การเพิ่มข้อมูลใหม่ (New Row) -> appendRow
        // ตรวจสอบเพื่อป้องกันการส่งซ้ำระดับวินาทีเดียวกันจากการกดรัวซ้ำ (Double Submit Check)
        const lastRow = sheet.getLastRow();
        let isDuplicateRow = false;
        if (!data.forceUpdate && !data.isManualUpload && lastRow > 1) {
          const startCheckRow = Math.max(2, lastRow - 9);
          const numCheckRows = lastRow - startCheckRow + 1;
          const recentData = sheet.getRange(startCheckRow, 1, numCheckRows, 11).getValues();
          for (let r = recentData.length - 1; r >= 0; r--) {
            const rTime = String(recentData[r][0] || '').trim();
            const rCase = String(recentData[r][1] || '').trim();
            const rFile = String(recentData[r][10] || '').trim();

            if (rCase === String(data.caseNumber || '').trim()) {
              if (
                data.fileName && rFile === String(data.fileName).trim() &&
                rTime === String(thaiDateStr).trim()
              ) {
                isDuplicateRow = true;
                break;
              }
            }
          }
        }

        if (isDuplicateRow) {
          if (fileId) {
            try {
              DriveApp.getFileById(fileId).setTrashed(true);
            } catch (trashErr) {
              console.warn("Trash duplicate file error:", trashErr);
            }
          }
          return ContentService.createTextOutput(JSON.stringify({
            status: "success",
            message: "ตรวจพบรายการส่งซ้ำ ข้อมูลถูกบันทึกลงใน Google Sheet แล้ว",
            fileUrl: fileUrl,
            fileId: fileId,
            duplicateIgnored: true
          })).setMimeType(ContentService.MimeType.JSON);
        }

        sheet.appendRow([
          thaiDateStr,
          data.caseNumber || "",
          data.courtType || "",
          data.district || "",
          data.subdistrict || "",
          data.locationType || "",
          data.locationText || "",
          data.lat ? Number(data.lat) : "",
          data.lng ? Number(data.lng) : "",
          data.heading !== undefined ? data.heading : "",
          data.fileName || "",
          fileUrl || "",
          "",
          fileId || "",
          uploaderUser,
          data.province || ""
        ]);
      }

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: data.overwrite ? "แทนที่รูปภาพเดิมใน Google Drive & Sheet เรียบร้อยแล้ว" : "บันทึกรูปภาพลง Google Drive & Sheet สำเร็จ",
        fileUrl: fileUrl,
        fileId: fileId,
        caseNumber: data.caseNumber,
        isOverwrite: !!data.overwrite
      })).setMimeType(ContentService.MimeType.JSON);
    }

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: error.toString()
    })).setMimeType(ContentService.MimeType.JSON);

  } finally {
    lock.releaseLock();
  }
}

/** v3: ไฟล์อยู่ในโฟลเดอร์ภาพของระบบ (หรือโฟลเดอร์ย่อย 1 ชั้น) หรือไม่ */
function isInPhotoFolder_(file, folder) {
  const target = folder.getId();
  const parents = file.getParents();
  while (parents.hasNext()) {
    const p = parents.next();
    if (p.getId() === target) return true;
    const gp = p.getParents();
    while (gp.hasNext()) { if (gp.next().getId() === target) return true; }
  }
  return false;
}

/** v3: ยกเลิกการแชร์สาธารณะของไฟล์ในโฟลเดอร์ภาพ — ทำได้สูงสุด limit ไฟล์ต่อครั้ง (เรียกซ้ำจนกว่า remaining = 0) */
function lockdownPhotoFolder_(folder, limit) {
  let changed = 0; let checked = 0; let more = false;
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    let access;
    try { access = f.getSharingAccess(); } catch (e) { continue; }
    if (access === DriveApp.Access.PRIVATE) continue;
    if (/\.(gsheet|xlsx?)$/i.test(f.getName()) || f.getMimeType() === MimeType.GOOGLE_SHEETS) continue; // ไม่แตะไฟล์ชีต
    checked++;
    try { f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); changed++; } catch (e) {}
    if (checked >= limit) { more = true; break; }
  }
  return { changed: changed, more: more };
}

/** รันเองจากหน้า Apps Script (เลือกฟังก์ชันนี้แล้วกด Run) — ยกเลิกแชร์สาธารณะของภาพทั้งหมดในครั้งเดียว */
function lockdownAllPhotos() {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  let total = 0; let r;
  do { r = lockdownPhotoFolder_(folder, 400); total += r.changed; } while (r.more && total < 20000);
  Logger.log('ยกเลิกการแชร์สาธารณะแล้ว ' + total + ' ไฟล์');
}

/**
 * v2.0: secret สำหรับให้เฉพาะเซิร์ฟเวอร์ /api เรียกใช้ Apps Script ได้
 * ตั้งค่าที่ Project Settings > Script Properties > BRIDGE_SECRET (ค่าเดียวกับ GAS_BRIDGE_SECRET บน Vercel)
 */
function getBridgeSecret() {
  try {
    return PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET") || "";
  } catch (e) {
    return "";
  }
}

function isBridgeAuthorized(data) {
  const secret = getBridgeSecret();
  if (!secret) return true; // ยังไม่ล็อก (ช่วงย้ายระบบ) — ควรตั้งค่าโดยเร็ว
  return Boolean(data && data.secret && String(data.secret) === secret);
}

/**
 * ดึง Google Spreadsheet Object ตาม Spreadsheet ID
 */
function getTargetSpreadsheetFile(folder) {
  let spreadsheet;

  try {
    spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  } catch (err) {
    const files = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
    if (files.hasNext()) {
      spreadsheet = SpreadsheetApp.open(files.next());
    } else {
      spreadsheet = SpreadsheetApp.create("ข้อมูลการส่งหมาย_ศาลจังหวัดอุดรธานี");
      const ssFile = DriveApp.getFileById(spreadsheet.getId());
      folder.addFile(ssFile);
      DriveApp.getRootFolder().removeFile(ssFile);
    }
  }
  return spreadsheet;
}

/**
 * ดึงหรือสร้าง Sheet 'บันทึกการส่งหมาย'
 */
function getSummonsSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    const headers = [
      "วัน-เวลาบันทึก",
      "เลขคดี",
      "ประเภทศาล",
      "อำเภอ",
      "ตำบล",
      "ประเภทสถานที่",
      "ที่ตั้งส่งหมาย (เต็ม)",
      "ละติจูด (Lat)",
      "ลองจิจูด (Lng)",
      "ทิศองศา",
      "ชื่อไฟล์รูปภาพ",
      "ลิงก์รูปภาพใน Google Drive",
      "ลิงก์ Text File ใน Google Drive",
      "Drive File ID",
      "ผู้บันทึก"
    ];

    sheet.appendRow(headers);
    
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#2563eb");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    headerRange.setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  } else {
    // ถ้ามี Sheet อยู่แล้ว แต่ยังไม่มีคอลัมน์ผู้บันทึก (คอลัมน์ที่ 15) ให้เพิ่มหัวคอลัมน์
    const lastCol = sheet.getLastColumn();
    if (lastCol < 15) {
      sheet.getRange(1, 15).setValue("ผู้บันทึก");
      sheet.getRange(1, 15).setBackground("#2563eb").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
    }
  }

  return sheet;
}

/**
 * ดึงหรือสร้าง Sheet 'users' สำหรับเก็บรายชื่อผู้ใช้งาน
 */
function getUsersSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(USERS_SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    const headers = ["username", "password", "role", "name", "createdAt", "ประเภทศาล", "ศาลที่สังกัด", "จังหวัดที่ส่งหมาย"];
    sheet.appendRow(headers);
    
    // สร้างผู้ดูแลระบบตั้งต้น: รหัสผ่านสุ่ม (ดูได้ในชีต แล้วเปลี่ยนทันที) — ห้ามฝังรหัสผ่านจริงในซอร์สโค้ด
    sheet.appendRow(["admin", Utilities.getUuid().slice(0, 12), "admin", "ผู้ดูแลระบบ (Admin)", "25/08/2569", "ศาลจังหวัด", "ศาลจังหวัดอุดรธานี", "อุดรธานี"]);

    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#7c3aed");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    headerRange.setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  } else {
    // อัปเกรดหัวตารางอัตโนมัติหากยังไม่มีคอลัมน์ศาลและจังหวัด
    ensureUsersSheetHeaders(sheet);
  }

  return sheet;
}

function ensureUsersSheetHeaders(sheet) {
  try {
    const lastCol = sheet.getLastColumn();
    const headers = lastCol > 0 ? sheet.getRange(1, 1, 1, Math.max(lastCol, 8)).getValues()[0].map(h => String(h || '').trim()) : [];
    
    let changed = false;
    // คอลัมน์ 6: ประเภทศาล
    if (headers.length < 6 || !headers[5] || headers[5] === 'courtCategory') {
      sheet.getRange(1, 6).setValue("ประเภทศาล");
      changed = true;
    }
    // คอลัมน์ 7: ศาลที่สังกัด
    if (headers.length < 7 || !headers[6] || headers[6] === 'assignedCourt') {
      sheet.getRange(1, 7).setValue("ศาลที่สังกัด");
      changed = true;
    }
    // คอลัมน์ 8: จังหวัดที่ส่งหมาย
    if (headers.length < 8 || !headers[7] || headers[7] === 'assignedProvince') {
      sheet.getRange(1, 8).setValue("จังหวัดที่ส่งหมาย");
      changed = true;
    }

    if (changed) {
      const headerRange = sheet.getRange(1, 1, 1, 8);
      headerRange.setBackground("#7c3aed");
      headerRange.setFontColor("#ffffff");
      headerRange.setFontWeight("bold");
      headerRange.setHorizontalAlignment("center");
    }

    // เติมข้อมูลตั้งต้นให้ผู้ใช้เดิมในชีต หากคอลัมน์ 6, 7, 8 ยังว่างอยู่
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
      for (let i = 0; i < rows.length; i++) {
        const uName = String(rows[i][0] || '').trim().toLowerCase();
        let cat = String(rows[i][5] || '').trim();
        let court = String(rows[i][6] || '').trim();
        let prov = String(rows[i][7] || '').trim();

        if (!cat) {
          cat = 'ศาลจังหวัด';
          sheet.getRange(i + 2, 6).setValue(cat);
        }
        if (!prov) {
          prov = (uName === 'artorn') ? 'ขอนแก่น' : 'อุดรธานี';
          sheet.getRange(i + 2, 8).setValue(prov);
        }
        if (!court) {
          court = (cat === 'ศาลไม่สังกัดภาค') ? 'ศาลแพ่ง' : (cat === 'ศาลแขวง' ? ('ศาลแขวง' + prov) : (cat === 'ศาลเยาวชนและครอบครัว' ? ('ศาลเยาวชนและครอบครัวจังหวัด' + prov) : ('ศาลจังหวัด' + prov)));
          sheet.getRange(i + 2, 7).setValue(court);
        }
      }
    }
  } catch (err) {
    Logger.log("ensureUsersSheetHeaders error: " + err);
  }
}

/**
 * ป้องกันปัญหาตัวอักษรเกิน 50,000 ตัวอักษรต่อเซลล์ใน Google Sheets
 */
function safeHandoffJsonStringify(obj, maxLen) {
  if (!obj) return '';
  maxLen = maxLen || 45000;

  const sanitizeItem = function(item) {
    if (!item || typeof item !== 'object') return;
    const imgKeys = ['imageUrl', 'planImageUrl', 'customRoutePlanImg', 'capturedPhotoUrl', 'photo', 'dataUrl', 'previewUrl'];
    for (let k = 0; k < imgKeys.length; k++) {
      const prop = imgKeys[k];
      if (item[prop] && typeof item[prop] === 'string' && (item[prop].indexOf('data:image/') === 0 || item[prop].length > 300)) {
        delete item[prop];
      }
    }
    if (item.matchedRow) delete item.matchedRow;
  };

  try {
    let copy = (typeof obj === 'object') ? JSON.parse(JSON.stringify(obj)) : obj;
    if (Array.isArray(copy)) {
      copy.forEach(sanitizeItem);
    } else if (copy && typeof copy === 'object') {
      if (copy.stops && Array.isArray(copy.stops)) {
        copy.stops.forEach(sanitizeItem);
      }
      if (copy.routeRoadPolyline && Array.isArray(copy.routeRoadPolyline) && copy.routeRoadPolyline.length > 50) {
        const step = Math.ceil(copy.routeRoadPolyline.length / 50);
        copy.routeRoadPolyline = copy.routeRoadPolyline.filter(function(_, idx) { return idx % step === 0; });
      }
    }

    let str = JSON.stringify(copy);
    if (str.length > maxLen && copy && typeof copy === 'object') {
      // หากยังเกิน ให้ตัดเส้นทาง polyline ออก เพื่อรักษาข้อมูล stops และจุดหมายไว้ครบถ้วน
      if (copy.routeRoadPolyline) {
        delete copy.routeRoadPolyline;
        str = JSON.stringify(copy);
      }
    }
    return str;
  } catch (e) {
    try {
      return JSON.stringify(obj);
    } catch (err2) {
      return '';
    }
  }
}

/**
 * ดึงหรือสร้าง Sheet 'device_handoff' สำหรับเก็บข้อมูลพิกัดและเส้นทางส่งข้ามอุปกรณ์
 */
function getHandoffSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(HANDOFF_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(HANDOFF_SHEET_NAME);
  }

  const headers = [
    "user_id",
    "queryString",
    "fullAddress",
    "caseNumber",
    "stopsJson",
    "lat",
    "lng",
    "status",
    "timestamp",
    "updated_at",
    "from_user_id",
    "from_user_name",
    "type",
    "startLocationJson",
    "endLocationJson",
    "payloadJson"
  ];

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);

    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#059669");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    headerRange.setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  } else {
    // ป้องกัน Exception: The number of columns in the range exceeds the number of columns in the sheet
    if (sheet.getMaxColumns() < headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    }
  }

  return sheet;
}

function getTargetSpreadsheet(folder) {
  const ss = getTargetSpreadsheetFile(folder);
  return getSummonsSheet(ss);
}

/**
 * ฟังก์ชันทดสอบการทำงานผ่าน Browser (GET)
 */
function doGet(e) {
  // v2.0: เมื่อตั้ง BRIDGE_SECRET แล้ว ปิด GET ทั้งหมด (ข้อมูลอ่านผ่าน /api ของระบบใหม่เท่านั้น)
  if (getBridgeSecret()) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "unauthorized: ระบบย้ายไปใช้ API ใหม่แล้ว กรุณาอัปเดตแอป"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  if (e && e.parameter) {
    if (e.parameter.action === "get_users" || e.parameter.sheet === "users") {
      try {
        const folder = DriveApp.getFolderById(FOLDER_ID);
        const ss = getTargetSpreadsheetFile(folder);
        const uSheet = getUsersSheet(ss);
        const uData = uSheet.getDataRange().getValues();
        const usersList = [];
        for (let i = 1; i < uData.length; i++) {
          if (uData[i][0]) {
            const courtCat = String(uData[i][5] || 'ศาลจังหวัด').trim();
            let courtName = String(uData[i][6] || '').trim();
            const prov = String(uData[i][7] || 'อุดรธานี').trim();
            if (!courtName) {
              if (courtCat === 'ศาลไม่สังกัดภาค') courtName = 'ศาลแพ่ง';
              else if (courtCat === 'ศาลแขวง') courtName = 'ศาลแขวง' + prov;
              else if (courtCat === 'ศาลเยาวชนและครอบครัว') courtName = 'ศาลเยาวชนและครอบครัวจังหวัด' + prov;
              else courtName = 'ศาลจังหวัด' + prov;
            }
            usersList.push({
              username: String(uData[i][0] || '').trim(),
              // v2.0: ไม่ส่งรหัสผ่านออกผ่าน GET อีกต่อไป
              role: String(uData[i][2] || 'user').trim(),
              name: String(uData[i][3] || uData[i][0]).trim(),
              createdAt: String(uData[i][4] || '').trim(),
              courtCategory: courtCat,
              assignedCourt: courtName,
              assignedProvince: prov,
              'ประเภทศาล': courtCat,
              'ศาลที่สังกัด': courtName,
              'จังหวัดที่ส่งหมาย': prov
            });
          }
        }
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          users: usersList
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: err.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (e.parameter.action === "sync_all_users" || e.parameter.action === "sync_users_structure") {
      try {
        const folder = DriveApp.getFolderById(FOLDER_ID);
        const ss = getTargetSpreadsheetFile(folder);
        const uSheet = getUsersSheet(ss);
        ensureUsersSheetHeaders(uSheet);
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: "ซิงค์โครงสร้างคอลัมน์ศาลและจังหวัดในแท็บชีต users สำเร็จเรียบร้อยแล้ว"
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: err.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (e.parameter.action === "get_pending_handoff" || e.parameter.action === "get_latest_handoff" || e.parameter.action === "get_user_route") {
      try {
        const folder = DriveApp.getFolderById(FOLDER_ID);
        const ss = getTargetSpreadsheetFile(folder);
        const hSheet = getHandoffSheet(ss);
        const targetUserId = String(e.parameter.user_id || e.parameter.username || '').trim().toLowerCase();
        const hData = hSheet.getDataRange().getValues();

        let latestItem = null;
        // Search backwards from the newest row to find the most recent matching record
        for (let i = hData.length - 1; i >= 1; i--) {
          const uId = String(hData[i][0] || '').trim().toLowerCase();
          const status = String(hData[i][7] || '').trim().toLowerCase();
          
          // Match strictly when targetUserId is specified and matches
          const isUserMatch = Boolean(targetUserId && uId === targetUserId);
          if (isUserMatch) {
            if (status === "cleared") {
              // หยุดการค้นหาทันที! เนื่องจากเส้นทางล่าสุดของผู้ใช้นี้ถูกสั่งล้างแล้ว
              // ห้ามวนลูปย้อนกลับไปหยิบเอาเส้นทางเก่าในอดีตมาแสดงเด็ดขาด
              break;
            }
            if (e.parameter.action === "get_pending_handoff" && status !== "pending") {
              continue;
            }

            let fullPayload = null;
            if (hData[i][15]) {
              try { fullPayload = JSON.parse(hData[i][15]); } catch (pe) {}
            }

            let parsedStops = [];
            if (fullPayload && fullPayload.stops) {
              parsedStops = fullPayload.stops;
            } else {
              try { parsedStops = JSON.parse(hData[i][4] || '[]'); } catch (pe) { parsedStops = []; }
            }

            let parsedStart = null;
            if (fullPayload && fullPayload.startLocation) {
              parsedStart = fullPayload.startLocation;
            } else if (hData[i][13]) {
              try { parsedStart = JSON.parse(hData[i][13]); } catch (pe) {}
            }

            let parsedEnd = null;
            if (fullPayload && fullPayload.endLocation) {
              parsedEnd = fullPayload.endLocation;
            } else if (hData[i][14]) {
              try { parsedEnd = JSON.parse(hData[i][14]); } catch (pe) {}
            }

            latestItem = {
              user_id: hData[i][0],
              target_user_id: hData[i][0],
              queryString: hData[i][1],
              fullAddress: hData[i][2],
              caseNumber: hData[i][3],
              stops: parsedStops,
              lat: hData[i][5] ? parseFloat(hData[i][5]) : null,
              lng: hData[i][6] ? parseFloat(hData[i][6]) : null,
              status: hData[i][7],
              timestamp: hData[i][8] instanceof Date ? Utilities.formatDate(hData[i][8], "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss") : String(hData[i][8] || ''),
              updated_at: hData[i][9] instanceof Date ? Utilities.formatDate(hData[i][9], "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss") : String(hData[i][9] || ''),
              from_user_id: hData[i][10] || (fullPayload ? fullPayload.from_user_id : ''),
              from_user_name: hData[i][11] || (fullPayload ? fullPayload.from_user_name : ''),
              type: hData[i][12] || (fullPayload ? fullPayload.type : 'handoff'),
              startLocation: parsedStart,
              endLocation: parsedEnd,
              isRoundTrip: fullPayload ? Boolean(fullPayload.isRoundTrip) : false,
              routeRoadPolyline: fullPayload ? fullPayload.routeRoadPolyline : null,
              totalDistanceKm: fullPayload ? fullPayload.totalDistanceKm : null,
              note: fullPayload ? fullPayload.note : ''
            };
            break;
          }
        }

        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          hasPending: Boolean(latestItem && latestItem.status === "pending"),
          hasRoute: Boolean(latestItem && latestItem.status !== "cleared"),
          hasData: Boolean(latestItem),
          handoff: latestItem,
          route: latestItem
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: err.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (e.parameter.action === "get_data" || e.parameter.action === "get_summons") {
      try {
        const folder = DriveApp.getFolderById(FOLDER_ID);
        const ss = getTargetSpreadsheetFile(folder);
        const sheet = getSummonsSheet(ss);
        const data = sheet.getDataRange().getValues();
        if (data.length <= 1) {
          return ContentService.createTextOutput(JSON.stringify({
            status: "success",
            data: []
          })).setMimeType(ContentService.MimeType.JSON);
        }
        const headers = data[0];
        const rows = [];
        for (let i = 1; i < data.length; i++) {
          if (!data[i][0] && !data[i][1]) continue;
          const rowObj = {};
          for (let j = 0; j < headers.length; j++) {
            const h = String(headers[j] || '').trim();
            let val = data[i][j];
            if (val instanceof Date) {
              val = Utilities.formatDate(val, "Asia/Bangkok", "dd/MM/yyyy HH:mm:ss");
            }
            rowObj[h] = val !== undefined && val !== null ? String(val) : '';
          }
          rows.push(rowObj);
        }
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          data: rows
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: err.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (e.parameter.action === "search_place" || e.parameter.action === "geocode") {
      try {
        const query = String(e.parameter.q || e.parameter.query || '').trim();
        const results = [];
        if (query) {
          const geocoder = Maps.newGeocoder().setLanguage('th');
          const response = geocoder.geocode(query);
          if (response && response.status === 'OK' && response.results) {
            for (let i = 0; i < response.results.length; i++) {
              const r = response.results[i];
              results.push({
                name: r.formatted_address ? r.formatted_address.split(',')[0].trim() : query,
                formatted_address: r.formatted_address || '',
                lat: r.geometry && r.geometry.location ? r.geometry.location.lat : null,
                lng: r.geometry && r.geometry.location ? r.geometry.location.lng : null
              });
            }
          }
        }
        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          results: results
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (err) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: err.toString()
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "online",
    message: "Summons Location Tracking API is running.",
    folderId: FOLDER_ID,
    spreadsheetId: SPREADSHEET_ID
  })).setMimeType(ContentService.MimeType.JSON);
}
