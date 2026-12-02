// 自動產生（tools/build.py），請改 gas/*.gs 後重新建置，不要直接改這個檔
window.DaidiaoGas = (function ({ SpreadsheetApp, Utilities, Session, LockService, PropertiesService, MailApp, ScriptApp, ContentService, UrlFetchApp, HtmlService, MimeType }) {

// ===== Code.gs =====
// ============================================================
// Code.gs — 全域常數（薄後端）
// 大修後的分工：
//   GitHub（public/）＝所有畫面與商業邏輯（驗證、小幫手、經費分類、統計、通知內容、課表疊加…）
//   GAS（gas/）       ＝只負責「依標題讀寫試算表」、寄信、登入/權限、鎖定與版本號
//   → 之後改功能大多只要改 GitHub；GAS 只有在「權限規則 / 新工作表」改變時才需要重新部署。
// ============================================================
const SHEET_NAME = "教師課表";
const CONFIG_SHEET_NAME = "系統設定";
const EMAIL_SHEET_NAME = "教師email";
const APP_SHEET_NAME = "調課申請";
const SUB_SHEET_NAME = "代課申請";
const SWAP_RECORD_SHEET_NAME = "調課紀錄";
const SUB_RECORD_SHEET_NAME = "代課紀錄";
const WEEK_SHEET_NAME = "週次設定";
const EDIT_LOG_SHEET_ = "修改紀錄";

/** 直接開 GAS 網址時，導向 GitHub Pages 前端 */
function doGet(e) {
  const url = PropertiesService.getScriptProperties().getProperty('FRONTEND_URL') || cfg_('systemUrl');
  const html = url ? `<p>代調課系統已搬到：<a href="${url}" target="_top">${url}</a></p><script>window.top.location.href=${JSON.stringify(url)}</script>`
                   : '<p>這是代調課系統的 API（doPost）。前端網址尚未設定（Script Property FRONTEND_URL 或 系統設定「代調課系統網址」）。</p>';
  return HtmlService.createHtmlOutput(html);
}

// ===== Setup.gs =====
// ============================================================
// Setup.gs — 試算表結構 (Schema)、初始化、標題改名 (migrateHeaders)
// 依「代調課系統.xlsx」實際結構整理。程式一律「依標題」讀寫（見 Db.gs），
// 所以下面的順序只用在「自動建立新工作表」時；既有工作表的欄位順序可以自由調整、可以插入新欄。
// ============================================================

const DAYS_ZH_ = ["一", "二", "三", "四", "五"];

function buildTimetableHeader_() {
  const h = ["代碼", "教師", "職稱", "基本鐘點", "已配鐘點", "超鐘點", "輔導", "實支", "教師(對照)"];
  for (let d = 0; d < 5; d++) for (let p = 1; p <= 8; p++) {
    const k = `${DAYS_ZH_[d]}${p}`;
    h.push(k, `${k}班級`, `${k}屬性`);
  }
  return h;
}

const MAIL_COLS_SWAP_ = ["寄信_申請人", "收件人_申請人", "寄信_調課教師", "收件人_調課教師", "寄信_被調課教師", "收件人_被調課教師"];
const MAIL_COLS_SUB_ = ["寄信_申請人", "收件人_申請人", "寄信_原授課教師", "收件人_原授課教師", "寄信_代課教師", "收件人_代課教師"];
const FUND_COLS_ = ["經費別", "公文確認", "公文文號", "公文附件"];   // [需求#4][需求#7] 新增欄位
const PAID_MARK_COL_ = "已登錄";   // 代課費統計：此筆已記入帳冊；申請表與紀錄表都有，取消封存／編輯時才不會掉

const SCHEMA = {
  '教師課表': buildTimetableHeader_(),
  '教師email': ["教師", "email", "畫面風格"],
  '調課申請': ["流水號", "申請時間", "申請人", "調課師", "原日期", "原星期", "原節次", "原班級", "原課程",
              "被調師", "被調日期", "被調星期", "被調節次", "被調班級", "被調課程", "備註", "狀態",
              "審核通過", "審核未過", "審核未過原因"].concat(MAIL_COLS_SWAP_, ["封存"]),
  // 調課紀錄沿用實際試算表的標題（調日期…、審核結果）；程式兩種寫法都認得
  '調課紀錄': ["流水號", "申請時間", "申請人", "調課師", "原日期", "原星期", "原節次", "原班級", "原課程",
              "被調師", "調日期", "調星期", "調節次", "調班級", "調課程", "備註", "審核結果",
              "審核未過原因"].concat(MAIL_COLS_SWAP_, ["封存時間", "取消封存"]),
  '代課申請': ["流水號", "申請時間", "申請人", "原授課", "代課師", "日期", "節次", "班級", "科目", "屬性",
              "假別", "備註", "狀態", "審核通過", "審核未過", "審核未過原因", "自付鐘點"].concat(MAIL_COLS_SUB_, ["封存"], FUND_COLS_, [PAID_MARK_COL_]),
  '代課紀錄': ["流水號", "申請時間", "申請人", "原授課", "代課師", "日期", "節次", "班級", "科目", "屬性",
              "假別", "備註", "審核結果", "審核未過原因", "自付鐘點"].concat(MAIL_COLS_SUB_, ["封存時間", "取消封存"], FUND_COLS_, [PAID_MARK_COL_]),
  '週次設定': ["週次", "開始日期", "類型", "備註"],   // [需求#3] 開始日期 = 該週任一天（建議週一）；類型 = 班會 / 社團
  '段考日': ["日期", "名稱"],   // 段考日：當天不可代課／調課（兩邊都擋）；名稱選填（例：第一次段考）
  '修改紀錄': ["時間", "操作者", "工作表", "流水號", "欄位", "原值", "新值", "備註"]   // [需求#1]
};

// 系統設定（key/value）：A 欄「項目」= 設定名稱，值放在「調課數值」/「代課數值」欄；清單型設定往右延伸。
// 列順序不重要，程式用「項目」文字找列。
const CONFIG_LAYOUT = [
  ["項目", "調課數值", "代課數值"],
  ["目前年份(民國)", 115, 115],
  ["目前月份", 11, 11],
  ["當月目前最大序號", 0, 0],
  ["調課注意事項", "", ""],
  ["代課注意事項", "", ""],
  ["假別選項", "公假", "事假(一般)", "事假(身心調適假)", "病假", "補休", "公差", "婚假", "休假", "喪假", "產假"],
  ["承辦人姓名", "", ""],              // 第一個值 = 承辦人（信件署名）；沒有「管理員名單」列時，整列 = 管理員
  ["承辦人分機", "", ""],
  ["承辦人email", "", ""],
  ["代調課系統網址", "", ""],          // 前端網址（GitHub Pages）；信件「前往系統」按鈕使用
  ["代調課系統後台", "", ""],          // 管理員「進入後台」連結（試算表網址）
  ["代課單說明文字(班級)", "", ""],
  ["調課單說明文字(班級)", "", ""],
  // ---- 以下為大修新增（建議加到正式試算表）----
  ["管理員名單", "", ""],              // 往右列出管理員姓名；空白時沿用「承辦人姓名」那一列
  ["代課鐘點費", "", 505],             // [需求#8] 一般節次（代課數值欄）
  ["代課鐘點費(第8節)", "", 660],      // [需求#8] 第 8 節
  ["學校移撥屬性", "兼課", "輔導", "實支"],   // [需求#7] 審核選「公費」且課程屬性為這些 → 經費別標示 = 學校移撥（僅顯示用）
  ["班會社團節次", "三5", "三6"],            // [需求#3] 週三下午第 1、2 節（對應課表標題）
  ["班會社團預設", "班會", ""],              // [需求#3] 週次設定沒寫到的週，預設顯示
  ["社團不可代課提示", "社團課不能申請代課，社團鐘點費由活動組處理，請洽活動組。", ""],   // [需求#3] 社團週的三5/三6 不能代課（鐘點費由活動組處理）
  ["社團不可調課提示", "社團課不能申請調課，社團時間由活動組安排，請洽活動組。", ""],   // [需求#3] 社團週的三5/三6 不能調課（兩邊都擋）
  ["已調代課鎖定提示", "這節已經調課／代課過，不能再申請，請洽教學組。", ""],   // [需求#12] 已調代課（含申請中）的格子不能再申請
  ["班會社團來源", "班會", ""],              // [需求#3] 課表第一個節次（三5）寫這個字 → 後面節次（三6）自動補上同一班的班會/社團
  ["公費派代提醒", "", "假別為「公假」且公費派代時，在假別右邊勾選「公費派代」；需經「校內簽核流程」通過。"],  // [需求#4]
  ["畫面風格", "glass", ""],              // 介面風格：classic（經典原版）| glass（簡約磨砂玻璃）
  ["系統管理員名單", "", ""],               // 清單；空白時沒有系統管理員（不會把全部管理員當超管）
  ["科目代碼對照", "", ""],                 // JSON；空白時前端使用內建預設分類
  ["開放開始時間", "", ""],                 // 教師可使用系統的開始（台北時間；空白＝不限）
  ["開放結束時間", "", ""],                 // 教師可使用系統的結束（與開始都空白＝隨時開放）
  ["舊表試算表ID", "1JFphi18-6m3pk6CY3WShShuH2yMWsD2J0RKsZoIt_3A", ""],   // 「從舊表同步」讀取的舊表（只讀）；可在後台「系統設定」改
  ["同步保留帳號", "", ""]                  // 清單：同步時保留在新表「教師email」的測試帳號 email（目前登入者一律保留）
];

/** 建立缺少的工作表與標題（不會覆蓋既有資料）；系統設定缺少的項目會補在最後。 */
/** 既有工作表若缺少 SCHEMA 裡的標題，就依名稱補在最後一欄（不改既有欄位順序與資料）。 */
function ensureSchemaColumns_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const added = [];
  Object.keys(SCHEMA).forEach(name => {
    const sh = ss.getSheetByName(name);
    const want = SCHEMA[name] || [];
    if (!sh || !want.length) return;
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, want.length).setValues([want]);
      want.forEach((h, i) => added.push({ sheet: name, col: i + 1, from: '', to: h, added: true }));
      return;
    }
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const raw = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());
    const have = {};
    raw.forEach(h => { if (h) have[h] = true; });
    want.forEach(h => {
      if (!h || have[h]) return;
      const next = sh.getLastColumn() + 1;
      sh.getRange(1, next).setValue(h);
      have[h] = true;
      added.push({ sheet: name, col: next, from: '', to: h, added: true });
    });
  });
  return added;
}

function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMA).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name]]);
  });
  ensureSchemaColumns_();
  let cfg = ss.getSheetByName(CONFIG_SHEET_NAME);
  if (!cfg) { cfg = ss.insertSheet(CONFIG_SHEET_NAME); cfg.getRange(1, 1, 1, 3).setValues([CONFIG_LAYOUT[0]]); }
  CONFIG_LAYOUT.slice(1).forEach(row => {
    const key = Object.keys(CONFIG_KEYS_).find(k => CONFIG_KEYS_[k].indexOf(row[0]) !== -1) || row[0];
    if (!cfgHas_(key)) cfg.appendRow(row);
  });
  return "OK";
}

/**
 * 把正式試算表的重複標題改成唯一名稱（可重複執行）。在 GAS 編輯器手動執行一次。
 *   調課申請 U~Z / 代課申請 R~W / 調課紀錄 S~X / 代課紀錄 P~U：寄 + 姓名 → 寄信_X / 收件人_X
 *   教師課表：I 欄 教師 → 教師(對照)；每節的 班級/屬性 → 一1班級 / 一1屬性 …
 * 不搬動任何資料、不改欄位順序。回傳改名清單。
 */
function migrateHeaders(dryRun) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const changes = [];
  ['調課申請', '調課紀錄', '代課申請', '代課紀錄', SHEET_NAME].forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastColumn() === 0) return;
    const raw = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const norm = normalizeHeaders_(raw).map(h => h === '教師#2' ? '教師(對照)' : h);
    norm.forEach((h, i) => {
      if (String(raw[i]).trim() !== h) changes.push({ sheet: name, col: i + 1, from: String(raw[i]), to: h });
    });
    if (!dryRun) sh.getRange(1, 1, 1, norm.length).setValues([norm]);
  });
  if (dryRun) {
    // 預覽會補上的缺少欄（不寫入）
    Object.keys(SCHEMA).forEach(name => {
      const sh = ss.getSheetByName(name);
      const want = SCHEMA[name] || [];
      if (!sh || !want.length) return;
      if (sh.getLastRow() === 0) {
        want.forEach((h, i) => changes.push({ sheet: name, col: i + 1, from: '', to: h, added: true }));
        return;
      }
      const lastCol = Math.max(sh.getLastColumn(), 1);
      const raw = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());
      const have = {};
      raw.forEach(h => { if (h) have[h] = true; });
      let next = lastCol + 1;
      want.forEach(h => {
        if (!h || have[h]) return;
        changes.push({ sheet: name, col: next, from: '', to: h, added: true });
        have[h] = true;
        next++;
      });
    });
  } else {
    ensureSchemaColumns_().forEach(c => changes.push(c));
  }
  return changes;
}

// ===== Version.gs =====
// ============================================================
// Version.gs — 資料版本號（每次寫入 +1，前端可用來判斷是否要重新整理）
// ============================================================
function getDataVersion_() {
  return Number(PropertiesService.getScriptProperties().getProperty('DATA_VERSION') || 0);
}
function bumpVersion_() {
  const p = PropertiesService.getScriptProperties();
  const v = Number(p.getProperty('DATA_VERSION') || 0) + 1;
  p.setProperty('DATA_VERSION', String(v));
  return v;
}

// ===== Db.gs =====
// ============================================================
// Db.gs — 試算表「依標題」存取層（大修重點）
// 原則：所有讀寫都用「標題名稱」找欄位，不寫死欄號 / 欄字母 / 儲存格位置（B8、C2:C4 …）。
//   → 試算表可以自由插入新欄、調整欄位順序；新增的未知欄位在更新、封存、還原時都會原樣保留。
// 名詞：
//   欄位代號(key)：程式內部用的英文代號，例如 status。每個代號對應一組「可接受的標題」(第一個為建議標題)。
//   標題正規化：舊表的重複標題（寄/申請人、課表的 班級/屬性）會在讀取時自動轉成唯一名稱，
//              所以舊表不改也能用；跑一次 Setup.gs 的 migrateHeaders() 即可把試算表標題正式改名。
// ============================================================

// <shared> ↓ 這一段會由 tools/build.py 複製到前端 public/js/logic/shared.gen.js（前後端共用同一份定義）
/** 欄位代號 → 可接受的標題（第一個 = 建議/新建工作表時使用的標題） */
const FIELD_ALIASES_ = {
  serial: ['流水號'], applyTime: ['申請時間'], applicant: ['申請人'], note: ['備註'],
  status: ['狀態', '審核結果'], passChk: ['審核通過'], rejectChk: ['審核未過', '審核不通過'],
  rejectReason: ['審核未過原因', '審核意見'],
  archive: ['封存'], archiveTime: ['封存時間'], unarchive: ['取消封存'],
  // 調課
  teacherA: ['調課師'], dateA: ['原日期'], dayA: ['原星期'], periodA: ['原節次'], classA: ['原班級'], courseA: ['原課程'],
  teacherB: ['被調師'], dateB: ['被調日期', '調日期'], dayB: ['被調星期', '調星期'], periodB: ['被調節次', '調節次'],
  classB: ['被調班級', '調班級'], courseB: ['被調課程', '調課程'],
  mailApp: ['寄信_申請人'], mailAppName: ['收件人_申請人'],
  mailA: ['寄信_調課教師'], mailAName: ['收件人_調課教師'],
  mailB: ['寄信_被調課教師'], mailBName: ['收件人_被調課教師'],
  // 代課
  orig: ['原授課', '原授課師'], sub: ['代課師'], date: ['日期'], period: ['節次'], cls: ['班級'], course: ['科目'],
  attr: ['屬性'], leaveType: ['假別'], selfPay: ['自付鐘點', '自付'],
  mailOrig: ['寄信_原授課教師', '寄信_原授課'], mailOrigName: ['收件人_原授課教師', '收件人_原授課'],
  mailSub: ['寄信_代課教師', '寄信_代課師'], mailSubName: ['收件人_代課教師', '收件人_代課師'],
  // [需求#4] 公費派代
  fundType: ['經費別'], docConfirm: ['公文確認'], docNo: ['公文文號'], docFile: ['公文附件'],
  paidMark: ['已登錄'],   // 代課費統計：已記入帳冊（申請表／紀錄表）
  // 教師課表 / 教師email
  code: ['代碼'], tname: ['教師', '姓名'], title: ['職稱'], email: ['email', 'Email', 'E-mail', '電子郵件'],
  theme: ['畫面風格'],   // 教師email：個人介面風格 glass / classic（空白＝尚未選擇）
  // 修改紀錄
  // 週次設定 [需求#3]
  week: ['週次'], weekStart: ['開始日期', '日期', '週一日期'], weekType: ['類型', '班會/社團'],
  // 段考日（與週次設定的「日期」別名分開：本表用 examDate）
  examDate: ['日期'], examName: ['名稱', '段考名稱'],
  logTime: ['時間'], logUser: ['操作者'], logSheet: ['工作表'], logField: ['欄位'], logOld: ['原值'], logNew: ['新值']
};

const TT_DAYS_ = ['一', '二', '三', '四', '五'];

/**
 * 標題正規化（讓舊表的重複標題變成唯一）：
 *   「寄」+ 下一欄 X        → 「寄信_X」、「收件人_X」   （例：寄/申請人 → 寄信_申請人/收件人_申請人）
 *   「寄 X」+ 下一欄 X      → 同上（舊版自動建表的寫法）
 *   課表「一1」後面的 班級/屬性 → 「一1班級」「一1屬性」
 *   其他仍重複的標題        → 第 2 個起加「#2」「#3」（例：教師課表 I 欄 教師 → 教師#2）
 */
function normalizeHeaders_(raw) {
  const h = raw.map(x => String(x === null || x === undefined ? '' : x).replace(/\n/g, '').trim());
  const out = h.slice();
  for (let i = 0; i < h.length; i++) {
    let m;
    if (h[i] === '寄' && i + 1 < h.length && h[i + 1]) {
      out[i] = '寄信_' + h[i + 1]; out[i + 1] = '收件人_' + h[i + 1]; i++; continue;
    }
    if ((m = h[i].match(/^寄\s+(.+)$/))) { out[i] = '寄信_' + m[1]; if (h[i + 1] === m[1]) { out[i + 1] = '收件人_' + m[1]; i++; } continue; }
    if (/^[一二三四五][1-8]$/.test(h[i])) {
      if (h[i + 1] === '班級') out[i + 1] = h[i] + '班級';
      if (h[i + 2] === '屬性') out[i + 2] = h[i] + '屬性';
    }
  }
  const seen = {};
  for (let i = 0; i < out.length; i++) {
    if (!out[i]) continue;
    if (seen[out[i]]) { seen[out[i]]++; out[i] = out[i] + '#' + seen[out[i]]; } else seen[out[i]] = 1;
  }
  return out;
}

const isTrue_ = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE' || String(v).trim() === '是' || String(v).trim() === '☑';
const isFalse_ = (v) => v === false || String(v).trim().toUpperCase() === 'FALSE' || String(v).trim() === '☒';
const toSym_ = (v) => isTrue_(v) ? '☑' : (isFalse_(v) ? '☒' : '');

const CONFIG_KEYS_ = {
  year: ['目前年份(民國)'], month: ['目前月份'], seq: ['當月目前最大序號'],
  swapNotice: ['調課注意事項'], subNotice: ['代課注意事項'], leaveTypes: ['假別選項'],
  contactName: ['承辦人姓名'], contactExt: ['承辦人分機'], contactEmail: ['承辦人email', '承辦人Email'],
  systemUrl: ['代調課系統網址'], backendUrl: ['代調課系統後台'],
  subPrintNote: ['代課單說明文字(班級)'], swapPrintNote: ['調課單說明文字(班級)'],
  admins: ['管理員名單'],
  superAdmins: ['系統管理員名單'],
  payNormal: ['代課鐘點費'], payP8: ['代課鐘點費(第8節)'],             // [需求#8]
  publicFundNotice: ['公費派代提醒'],                                  // [需求#4]
  transferAttrs: ['學校移撥屬性'],                                      // [需求#7]
  clubSlots: ['班會社團節次'], clubDefault: ['班會社團預設'], clubMarker: ['班會社團來源'],   // [需求#3]
  clubNoSub: ['社團不可代課提示'], clubNoSwap: ['社團不可調課提示'],     // [需求#3] 社團週的三5/三6 不能申請代課、調課
  lockMsg: ['已調代課鎖定提示'],                                       // [需求#12] 已調代課（含申請中）的格子鎖住
  uiStyle: ['畫面風格'],                                               // 介面風格：classic（經典原版）| glass（簡約磨砂玻璃）
  subjectCodes: ['科目代碼對照'],                                      // 智慧找人科目代碼分類（JSON）
  openStart: ['開放開始時間', '系統開放開始時間'],                     // 系統對教師開放的開始（空白＝不限）
  openEnd: ['開放結束時間', '系統開放結束時間'],                       // 系統對教師開放的結束（空白＝不限；與開始都空白＝隨時開放）
  legacyId: ['舊表試算表ID', '舊表試算表Id', '舊表ID'],                // 「從舊表同步」讀取的舊試算表 ID（只讀；同步不會改舊表）
  syncKeep: ['同步保留帳號']                                           // 同步時要保留在新表「教師email」的測試帳號 email（清單）
};
/** [需求#3] 社團不能申請代課的預設提示（系統設定「社團不可代課提示」可改） */
const CLUB_NO_SUB_MSG_ = '社團課不能申請代課，社團鐘點費由活動組處理，請洽活動組。';
const CLUB_NO_SWAP_MSG_ = '社團課不能申請調課，社團時間由活動組安排，請洽活動組。';
const CONFIG_COLS_ = { swap: ['調課數值', '調課', '數值', '值'], sub: ['代課數值', '代課'] };

// ------------------------------------------------------------
// 系統開放時間（前後端共用解析）：兩個都空白＝隨時開放；僅管理員／系統管理員不受限
// 儲存格式 yyyy/MM/dd HH:mm（依「項目」名稱讀「調課數值」）；只有日期時開始＝00:00、結束＝23:59
// ------------------------------------------------------------
function _owPad_(n) { return (n < 10 ? '0' : '') + n; }
function parseOpenDateTime_(v, asEnd) {
  if (v instanceof Date && !isNaN(v.getTime())) return new Date(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds(), v.getMilliseconds());
  const s = String(v === null || v === undefined ? '' : v).trim();
  if (!s) return null;
  const m = s.match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:[T\s　]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const hasTime = !!(m[4] !== undefined && m[4] !== null && String(m[4]) !== '');
  const hh = hasTime ? +m[4] : (asEnd ? 23 : 0);
  const mm = hasTime ? +m[5] : (asEnd ? 59 : 0);
  const ss = hasTime ? +(m[6] || 0) : (asEnd ? 59 : 0);
  const d = new Date(+m[1], +m[2] - 1, +m[3], hh, mm, ss, asEnd && !hasTime ? 999 : 0);
  return isNaN(d.getTime()) ? null : d;
}
function formatOpenDateTimeDisplay_(d) {
  if (!d) return '';
  return d.getFullYear() + '/' + _owPad_(d.getMonth() + 1) + '/' + _owPad_(d.getDate()) + ' ' + _owPad_(d.getHours()) + ':' + _owPad_(d.getMinutes());
}
function formatOpenDateTimeInput_(d) {
  if (!d) return '';
  return d.getFullYear() + '-' + _owPad_(d.getMonth() + 1) + '-' + _owPad_(d.getDate()) + 'T' + _owPad_(d.getHours()) + ':' + _owPad_(d.getMinutes());
}
function formatOpenDateTimeStore_(d) { return formatOpenDateTimeDisplay_(d); }
function openWindowFromValues_(startVal, endVal, now) {
  const at = (now instanceof Date && !isNaN(now.getTime())) ? now : new Date();
  const start = parseOpenDateTime_(startVal, false);
  const end = parseOpenDateTime_(endVal, true);
  let open = true;
  if (start && at.getTime() < start.getTime()) open = false;
  if (end && at.getTime() > end.getTime()) open = false;
  const startText = start ? formatOpenDateTimeDisplay_(start) : '';
  const endText = end ? formatOpenDateTimeDisplay_(end) : '';
  let rangeText = '';
  if (startText && endText) rangeText = '開放時間：' + startText + ' ～ ' + endText;
  else if (startText) rangeText = '開放時間：' + startText + ' 起';
  else if (endText) rangeText = '開放時間：至 ' + endText;
  return { open: open, start: start, end: end, startText: startText, endText: endText, rangeText: rangeText };
}
function systemClosedMessage_(info) {
  const r = info && info.rangeText;
  return r ? ('系統未開放\n' + r) : '系統未開放';
}


// ------------------------------------------------------------
// [需求#12] 已經調課 / 代課的格子鎖住（前後端共用）
//   「審核通過」與「未審核（申請中）」的單都會鎖；審核未過、已取消不鎖。申請表與紀錄表（封存）都算。
//   調課鎖 4 格：調課師的原時段（調出）與被調時段（調入）、被調師的被調時段（調出）與原時段（調入）
//   代課鎖 2 格：原授課（被代）與代課師（代課）在該日該節
// ------------------------------------------------------------
const LOCK_MSG_ = '這節已經調課／代課過，不能再申請，請洽教學組。';
const LOCK_TABLES_ = [['調課申請', 'swap'], ['調課紀錄', 'swap'], ['代課申請', 'sub'], ['代課紀錄', 'sub']];
function lockDayKey_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.getFullYear() + '-' + (v.getMonth() + 1) + '-' + v.getDate();
  const m = String(v === null || v === undefined ? '' : v).match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  return m ? (+m[1]) + '-' + (+m[2]) + '-' + (+m[3]) : '';
}
function lockPeriod_(v) { return parseInt(String(v === null || v === undefined ? '' : v).replace(/\D/g, ''), 10) || 0; }
function lockActive_(st) { st = String(st === null || st === undefined ? '' : st).trim(); return st === '審核通過' || st === '未審核'; }
function lockClaimsOfRow_(kind, r) {
  const st = String(r.d('status') || '').trim();
  if (!lockActive_(st)) return [];
  const serial = String(r.d('serial')).trim(), pend = st === '未審核', tag = pend ? '申請中' : '已核准';
  const val = (k) => { const v = r.v(k); return (v === '' || v === null || v === undefined) ? r.d(k) : v; };
  const T = (k) => String(r.d(k) || '').trim();
  const out = [];
  const add = (teacher, dv, pv, short, desc) => {
    const key = lockDayKey_(dv), p = lockPeriod_(pv);
    if (teacher && key && p) out.push({ teacher, key, period: p, serial, pending: pend, short, desc: desc + '（' + serial + '，' + tag + '）' });
  };
  if (kind === 'swap') {
    const A = T('teacherA'), B = T('teacherB');
    add(A, val('dateA'), val('periodA'), pend ? '調課申請中' : '已調出', '調出→' + B);
    add(A, val('dateB'), val('periodB'), pend ? '調課申請中' : '已調入', '調入：與' + B + '互調');
    add(B, val('dateB'), val('periodB'), pend ? '調課申請中' : '已調出', '調出→' + A);
    add(B, val('dateA'), val('periodA'), pend ? '調課申請中' : '已調入', '調入：與' + A + '互調');
  } else {
    const O = T('orig'), Sb = T('sub');
    add(O, val('date'), val('period'), pend ? '代課申請中' : '已由他人代課', '由' + Sb + '代課');
    add(Sb, val('date'), val('period'), pend ? '代課申請中' : '代課中', '代' + O + '的課');
  }
  return out;
}
/** 建立「教師|日期|節次 → 鎖定原因」索引；open = 讀表函式（前端 / GAS 各自的 openTable_）；excludeSerial：管理員編輯時排除自己這張單 */
function lockIndex_(open, excludeSerial) {
  const idx = {};
  LOCK_TABLES_.forEach(function (x) {
    const t = open(x[0]); if (!t) return;
    t.rows().forEach(function (r) {
      if (excludeSerial && String(r.d('serial')).trim() === String(excludeSerial).trim()) return;
      lockClaimsOfRow_(x[1], r).forEach(function (c) { const id = c.teacher + '|' + c.key + '|' + c.period; (idx[id] = idx[id] || []).push(c); });
    });
  });
  return idx;
}
function lockFind_(idx, teacher, dateV, periodV) { return idx[String(teacher || '').trim() + '|' + lockDayKey_(dateV) + '|' + lockPeriod_(periodV)] || null; }
/** 申請會用到的格子：調課 4 格、代課 2 格（o 用欄位代號） */
function lockChecksOf_(table, o, pick) {
  if (table === '調課申請' || table === '調課紀錄') {
    const A = pick(o, 'teacherA'), B = pick(o, 'teacherB');
    return [[A, pick(o, 'dateA'), pick(o, 'periodA')], [A, pick(o, 'dateB'), pick(o, 'periodB')], [B, pick(o, 'dateB'), pick(o, 'periodB')], [B, pick(o, 'dateA'), pick(o, 'periodA')]];
  }
  return [[pick(o, 'orig'), pick(o, 'date'), pick(o, 'period')], [pick(o, 'sub'), pick(o, 'date'), pick(o, 'period')]];
}
function lockConflicts_(idx, table, o, pick) {
  const out = [];
  lockChecksOf_(table, o, pick).forEach(function (c) { const hit = lockFind_(idx, c[0], c[1], c[2]); if (hit) out.push(String(c[0]).trim() + ' ' + lockDayKey_(c[1]) + ' 第' + lockPeriod_(c[2]) + '節：' + hit[0].desc); });
  return out;
}
// </shared>

/**
 * 開啟一張「第 1 列是標題」的表格。找不到工作表回傳 null。
 * t.col(key)      → 0-based 欄索引（找不到 = -1）
 * t.rows()        → [{ rowNum, v(key), d(key), raw, disp }]（略過全空白列）
 * t.set(rowNum, key, value) / t.check(rowNum, key, bool) / t.clear(rowNum, key)
 * t.append(obj)   → 依標題寫入新列（obj 的 key 可以是欄位代號或標題原文），回傳新列號
 * t.rowObject(r)  → { 正規化標題: 值 }（用於封存/還原時保留未知欄位）
 */
function openTable_(sheetName, opt) {
  opt = opt || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(sheetName);
  if (!sh) {
    if (!opt.create) return null;
    sh = ss.insertSheet(sheetName);
    const hdr = (typeof SCHEMA !== 'undefined' && SCHEMA[sheetName]) ? SCHEMA[sheetName] : opt.headers;
    if (hdr) sh.getRange(1, 1, 1, hdr.length).setValues([hdr]);
  }
  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  let values = [], display = [];
  if (lastRow >= 1 && lastCol >= 1) {
    const rg = sh.getRange(1, 1, lastRow, lastCol);
    values = rg.getValues(); display = rg.getDisplayValues();
  }
  const headers = normalizeHeaders_(values[0] || []);
  const idx = {};
  headers.forEach((h, i) => { if (h && !(h in idx)) idx[h] = i; });

  const t = { name: sheetName, sheet: sh, headers, idx, values, display };
  t.col = (key) => {
    const al = FIELD_ALIASES_[key] || [key];
    for (const a of al) if (a in idx) return idx[a];
    return -1;
  };
  t.has = (key) => t.col(key) !== -1;
  t.need = function () {
    const miss = Array.prototype.slice.call(arguments).filter(k => t.col(k) === -1);
    if (miss.length) throw new Error(`[${sheetName}] 找不到欄位標題：${miss.map(k => (FIELD_ALIASES_[k] || [k])[0]).join('、')}`);
  };
  t.rows = () => {
    const out = [];
    for (let i = 1; i < values.length; i++) {
      const raw = values[i], disp = display[i];
      if (!raw.some(v => v !== '' && v !== null)) continue;
      out.push({
        rowNum: i + 1, raw, disp,
        v: (key) => { const c = t.col(key); return c < 0 ? '' : raw[c]; },
        d: (key) => { const c = t.col(key); return c < 0 ? '' : String(disp[c]); }
      });
    }
    return out;
  };
  t.findBySerial = (serial) => {
    const s = String(serial).trim();
    return t.rows().find(r => String(r.d('serial')).trim() === s) || null;
  };
  const colOrThrow = (key) => { const c = t.col(key); if (c < 0) throw new Error(`[${sheetName}] 找不到欄位標題：${(FIELD_ALIASES_[key] || [key])[0]}`); return c; };
  t.set = (rowNum, key, value, optional) => {
    const c = optional ? t.col(key) : colOrThrow(key);
    if (c >= 0) sh.getRange(rowNum, c + 1).setValue(value);
  };
  t.clear = (rowNum, key) => { const c = t.col(key); if (c >= 0) sh.getRange(rowNum, c + 1).clearContent(); };
  t.check = (rowNum, key, on) => {
    const c = t.col(key); if (c < 0) return;
    const r = sh.getRange(rowNum, c + 1).insertCheckboxes();
    if (on) r.check(); else r.uncheck();
  };
  t.uncheckbox = (rowNum, key) => { const c = t.col(key); if (c >= 0) sh.getRange(rowNum, c + 1).removeCheckboxes().clearContent(); };
  /** obj → 依標題排好的一列（未知欄位留空） */
  t.buildRow = (obj) => {
    const row = new Array(Math.max(headers.length, 1)).fill('');
    Object.keys(obj).forEach(k => {
      let c = (k in FIELD_ALIASES_) ? t.col(k) : (k in idx ? idx[k] : -1);
      if (c >= 0) row[c] = obj[k];
    });
    return row;
  };
  t.append = (obj) => { sh.appendRow(t.buildRow(obj)); return sh.getLastRow(); };
  t.appendMany = (objs) => {
    if (!objs.length) return 0;
    const start = sh.getLastRow() + 1;
    const rows = objs.map(t.buildRow);
    sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
    return start;
  };
  t.rowObject = (r) => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = r.raw[i]; }); return o; };
  t.deleteRows = (rowNums) => { rowNums.slice().sort((a, b) => b - a).forEach(n => sh.deleteRow(n)); };
  return t;
}

/**
 * 把 src 表的一列搬到 dst 表（封存 / 還原 / 取消共用）。
 *  1) 同一個欄位代號在兩邊都有 → 複製（可處理「被調日期」↔「調日期」、「狀態」↔「審核結果」）
 *  2) 兩邊標題文字完全相同的其他欄位 → 複製（使用者自行新增的欄位會跟著搬）
 *  3) overrides：{ 欄位代號或標題: 值 } 最後覆寫
 */
function buildMovedRow_(src, r, dst, overrides) {
  const obj = {};
  const usedSrc = {};
  Object.keys(FIELD_ALIASES_).forEach(key => {
    const sc = src.col(key), dc = dst.col(key);
    if (sc >= 0 && dc >= 0) { obj[dst.headers[dc]] = r.raw[sc]; usedSrc[sc] = true; }
  });
  src.headers.forEach((h, i) => {
    if (!h || usedSrc[i]) return;
    if (h in dst.idx && !(h in obj)) obj[h] = r.raw[i];
  });
  Object.keys(overrides || {}).forEach(k => {
    const c = (k in FIELD_ALIASES_) ? dst.col(k) : (k in dst.idx ? dst.idx[k] : -1);
    if (c >= 0) obj[dst.headers[c]] = overrides[k];
  });
  return obj;
}

// ------------------------------------------------------------
// 系統設定：key/value 表
//   第 1 列標題：項目 | 調課數值 | 代課數值
//   每一列：A 欄(項目) = 設定名稱；值放在「調課數值」或「代課數值」欄；
//   清單型設定（假別選項、管理員名單…）= 該列「項目」右邊所有非空白儲存格。
//   列的順序、在第幾列都不重要；新增設定 = 新增一列。
// ------------------------------------------------------------
function _cfgTable_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_SHEET_NAME);
  if (!sh) return null;
  const lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 1 || lc < 1) return { sh, values: [[]], hdr: [] };
  const values = sh.getRange(1, 1, lr, lc).getValues();
  const hdr = values[0].map(x => String(x).replace(/\n/g, '').trim());
  return { sh, values, hdr };
}
function _cfgKeyCol_(c) { const i = c.hdr.indexOf('項目'); return i === -1 ? 0 : i; }
function _cfgRow_(c, key) {
  const names = CONFIG_KEYS_[key] || [key];
  const kc = _cfgKeyCol_(c);
  for (let i = 1; i < c.values.length; i++) {
    const label = String(c.values[i][kc]).replace(/\n/g, '').trim();
    if (names.indexOf(label) !== -1) return i;
  }
  return -1;
}
function _cfgValCol_(c, kind) {
  for (const n of CONFIG_COLS_[kind || 'swap']) { const i = c.hdr.indexOf(n); if (i !== -1) return i; }
  return kind === 'sub' ? _cfgKeyCol_(c) + 2 : _cfgKeyCol_(c) + 1;   // 無標題的舊表：項目右邊第 1/2 欄
}
/** 讀取設定值；kind = 'swap'(調課數值，預設) | 'sub'(代課數值) */
function cfg_(key, kind, defVal) {
  const c = _cfgTable_(); if (!c) return defVal === undefined ? '' : defVal;
  const r = _cfgRow_(c, key); if (r === -1) return defVal === undefined ? '' : defVal;
  const v = c.values[r][_cfgValCol_(c, kind)];
  return (v === '' || v === null || v === undefined) ? (defVal === undefined ? '' : defVal) : v;
}
/** 清單型設定：項目右邊所有非空白值 */
function cfgList_(key) {
  const c = _cfgTable_(); if (!c) return [];
  const r = _cfgRow_(c, key); if (r === -1) return null;
  return c.values[r].slice(_cfgKeyCol_(c) + 1).map(v => String(v).trim()).filter(String);
}
function cfgHas_(key) { const c = _cfgTable_(); return !!c && _cfgRow_(c, key) !== -1; }
/** 寫入設定值；項目不存在會在最後新增一列 */
function cfgSet_(key, kind, value) {
  const c = _cfgTable_(); if (!c) throw new Error('找不到[系統設定]');
  let r = _cfgRow_(c, key);
  const col = _cfgValCol_(c, kind);
  if (r === -1) {
    const row = new Array(Math.max(c.hdr.length, col + 1)).fill('');
    row[_cfgKeyCol_(c)] = (CONFIG_KEYS_[key] || [key])[0];
    row[col] = value;
    c.sh.appendRow(row);
    return;
  }
  c.sh.getRange(r + 1, col + 1).setValue(value);
}
/** 管理員名單：優先讀「管理員名單」列；沒有這列時沿用舊做法（承辦人姓名那一列 = 管理員） */
function getAdminNames_() {
  const l = cfgList_('admins');
  if (l && l.length) return l;
  return cfgList_('contactName') || [];
}
function getSuperAdminNames_() {
  const l = cfgList_('superAdmins');
  return (l && l.length) ? l : [];
}
function currentOpenWindow_() { return openWindowFromValues_(cfg_('openStart'), cfg_('openEnd'), new Date()); }
function isOpenWindowUnrestricted_(ctx) {
  if (ctx && ctx.isAdmin) return true;
  const name = ctx && ctx.name ? String(ctx.name).trim() : '';
  const supers = getSuperAdminNames_();
  return !!(name && supers.indexOf(name) !== -1);
}

/** 取號（調課 A、代課 B），kind = 'swap' | 'sub' */
function nextSerial_(kind) {
  let storedYear = parseInt(cfg_('year', kind)), storedMonth = parseInt(cfg_('month', kind)), currentSeq = parseInt(cfg_('seq', kind)) || 0;
  const now = new Date();
  const y = now.getFullYear() - 1911, m = now.getMonth() + 1;
  let newSeq;
  if (storedYear !== y || storedMonth !== m) { newSeq = 1; storedYear = y; storedMonth = m; } else newSeq = currentSeq + 1;
  cfgSet_('year', kind, storedYear); cfgSet_('month', kind, storedMonth); cfgSet_('seq', kind, newSeq);
  return (kind === 'sub' ? 'B' : 'A') + storedYear + (storedMonth < 10 ? '0' : '') + storedMonth + ('000' + newSeq).slice(-3);
}


/** 寫入清單型設定（項目右邊依序填入，多的格子清空）；項目不存在會新增一列 */
function cfgSetList_(key, list) {
  const c = _cfgTable_(); if (!c) throw new Error('找不到[系統設定]');
  let r = _cfgRow_(c, key);
  const kc = _cfgKeyCol_(c);
  const width = Math.max(c.values[0].length - kc - 1, list.length);
  const vals = []; for (let i = 0; i < width; i++) vals.push(i < list.length ? list[i] : '');
  if (r === -1) { const row = new Array(kc + 1 + width).fill(''); row[kc] = (CONFIG_KEYS_[key] || [key])[0]; vals.forEach((v, i) => row[kc + 1 + i] = v); c.sh.appendRow(row); return; }
  c.sh.getRange(r + 1, kc + 2, 1, width).setValues([vals]);
}

// ===== Api.gs =====
// ============================================================
// Api.gs — 薄後端 JSON API（比照監考系統：GitHub Pages 前端 + GAS Web App）
//   前端：fetch POST，Content-Type: text/plain;charset=utf-8
//   body = { action, token, data }   回應 = { ok: true, data, version } | { ok: false, error: { code, message } }
// action 只有 5 個：whoami / read / write / mail / syncLegacy（見 README「API 契約」；syncLegacy＝管理員按「立即同步」才執行的單向同步）。已登錄標記走 write 的 op：setSubPaidMark（只改該欄、不寫修改紀錄）。
// 伺服器端只做「一定要可信」的事：登入與網域、角色權限、表格白名單、申請人=登入者、取號、鎖定、修改紀錄。
// ============================================================

const ALLOWED_DOMAIN_ = 'pjhs.tyc.edu.tw';
let REQUEST_USER_EMAIL_ = null;

// ---- 表格白名單：read / write = 'user'(本校帳號) | 'admin' | 不填 = 不開放 ----
const TABLE_ACL_ = {
  '教師課表':  { read: 'user',  write: 'admin' },
  '教師email': { read: 'admin', write: 'admin' },     // 教師 email 只有管理員讀得到（姓名由 whoami 提供）
  '系統設定':  { read: 'user',  write: 'admin' },
  '週次設定':  { read: 'user',  write: 'admin' },
  '段考日':    { read: 'user',  write: 'admin' },   // 教師要讀取才能在課表標示／擋申請
  '調課申請':  { read: 'user',  write: 'admin', log: true },
  '代課申請':  { read: 'user',  write: 'admin', log: true },
  '調課紀錄':  { read: 'user',  write: 'admin', log: true },
  '代課紀錄':  { read: 'user',  write: 'admin', log: true },
  '修改紀錄':  { read: 'admin' }                      // 只由伺服器寫入
};
// 申請表 ↔ 紀錄表
const ARCHIVE_PAIRS_ = { '調課申請': '調課紀錄', '代課申請': '代課紀錄' };
// 一般教師「新增申請」時允許寫入的欄位（其餘欄位由伺服器填或留空）
const TEACHER_APPEND_ = {
  '調課申請': { serial: 'swap', fields: ['teacherA', 'dateA', 'dayA', 'periodA', 'classA', 'courseA', 'teacherB', 'dateB', 'dayB', 'periodB', 'classB', 'courseB', 'note'] },
  '代課申請': { serial: 'sub',  fields: ['orig', 'sub', 'date', 'period', 'cls', 'course', 'attr', 'leaveType', 'note', 'fundType', 'docConfirm', 'docNo', 'docFile'] }
};
const MAIL_KEYS_ = ['mailApp', 'mailA', 'mailB', 'mailOrig', 'mailSub'];
const LOG_SKIP_KEYS_ = MAIL_KEYS_.concat(['mailAppName', 'mailAName', 'mailBName', 'mailOrigName', 'mailSubName', 'paidMark']);

function currentUserEmail_() {
  if (REQUEST_USER_EMAIL_ !== null) return REQUEST_USER_EMAIL_;
  try { return Session.getActiveUser().getEmail(); } catch (e) { return ""; }
}
function apiError_(code, message) { const e = new Error(message); e.apiCode = code; return e; }

/**
 * token → email
 * 單機版：token = "mock:<email>"，只有 Script Property ALLOW_MOCK_TOKEN=true 時接受（正式環境不要設）
 * 正式版：Google Identity Services 的 ID token，呼叫 tokeninfo 驗證，必須同時符合：
 *   1. Script Property GOOGLE_CLIENT_ID 已設定（沒設定 → 明確報錯，不會跳過 aud 檢查），且 aud 等於它
 *   2. email_verified = true
 *   3. hd（Google Workspace 網域）等於 ALLOWED_DOMAIN_，email 也必須是該網域
 * 因為 Web App 要設「所有人」才能跨網域 fetch（GitHub Pages → script.google.com），網域限制就靠這裡。
 */
function resolveUserEmail_(token) {
  token = String(token || "");
  const props = PropertiesService.getScriptProperties();
  if (token.indexOf('mock:') === 0) {
    if (props.getProperty('ALLOW_MOCK_TOKEN') === 'true') return token.slice(5);
    throw apiError_('AUTH', '不接受測試用 token');
  }
  if (!token) return "";
  const clientId = String(props.getProperty('GOOGLE_CLIENT_ID') || '').trim();
  if (!clientId) throw apiError_('CONFIG', '伺服器尚未設定 GOOGLE_CLIENT_ID（Apps Script 專案設定 → 指令碼屬性），無法驗證 Google 登入。請管理員依《上線部署步驟》設定。');
  const cacheKey = tokenCacheKey_(token);
  const cached = tokenCacheGet_(cacheKey);
  if (cached) return cached;
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw apiError_('AUTH', '登入已過期，請重新登入');
  const info = JSON.parse(res.getContentText());
  if (info.aud !== clientId) throw apiError_('AUTH', '登入憑證不屬於本系統');
  if (String(info.email_verified) !== 'true') throw apiError_('AUTH', 'Email 未驗證');
  const email = String(info.email || '').trim();
  if (String(info.hd || '').toLowerCase() !== ALLOWED_DOMAIN_ || email.toLowerCase().slice(-('@' + ALLOWED_DOMAIN_).length) !== '@' + ALLOWED_DOMAIN_)
    throw apiError_('AUTH', `非本校網域信箱 (${ALLOWED_DOMAIN_})，禁止登入。請改用學校的 Google 帳號。`);
  tokenCachePut_(cacheKey, email, Number(info.exp));
  return email;
}
/** 驗證結果快取（每個 API 呼叫都打 tokeninfo 太慢）：只存「已通過 aud／hd 檢查」的 email，最久 5 分鐘、不超過 token 到期；快取壞了就退回直接驗證。 */
function tokenCacheKey_(token) {
  try {
    return 'tk_' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token).map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  } catch (e) { return ''; }
}
function tokenCacheGet_(key) {
  if (!key) return '';
  try { return CacheService.getScriptCache().get(key) || ''; } catch (e) { return ''; }
}
function tokenCachePut_(key, email, expSec) {
  if (!key || !email) return;
  try {
    const left = Math.floor(expSec - Date.now() / 1000) - 30;
    if (left > 0) CacheService.getScriptCache().put(key, email, Math.min(300, left));
  } catch (e) { /* 沒有快取也沒關係 */ }
}

/** 登入檢查掛勾（email 網域；真正的 Google 網域 hd 檢查在 resolveUserEmail_）。 */
function checkLogin_(email) {
  if (!email) return { valid: false, message: '請先登入' };
  if (String(email).toLowerCase().slice(-('@' + ALLOWED_DOMAIN_).length) !== '@' + ALLOWED_DOMAIN_)
    return { valid: false, message: `非本校網域信箱 (${ALLOWED_DOMAIN_})，禁止登入。` };
  return { valid: true };
}

function getTeacherNameByEmail(email) {
  const t = openTable_(EMAIL_SHEET_NAME);
  if (t && t.has('email')) {
    const e = String(email).trim().toLowerCase();
    const r = t.rows().find(r => String(r.v('email')).trim().toLowerCase() === e);
    if (r) return String(r.v('tname')).trim();
  }
  return String(email).split('@')[0];
}

/** 教師個人畫面風格：'glass' / 'classic' / ''（尚未選擇）。空白不會寫成預設值。 */
function normalizeTeacherTheme_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  if (s === 'classic' || /經典|原版/.test(s)) return 'classic';
  if (s === 'glass' || /玻璃|磨砂/.test(s)) return 'glass';
  return '';
}
function teacherThemeByEmail_(email) {
  const t = openTable_(EMAIL_SHEET_NAME);
  if (!t || !t.has('email') || t.col('theme') < 0) return '';
  const e = String(email || '').trim().toLowerCase();
  if (!e) return '';
  const r = t.rows().find(row => String(row.v('email') || '').trim().toLowerCase() === e);
  return r ? normalizeTeacherTheme_(r.d ? r.d('theme') : r.v('theme')) : '';
}

/** 教師只能改自己那一列的畫面風格（不能改別人、不能改其他欄、不能批次）。 */
function isSelfThemeWrite_(op, ctx) {
  if (!ctx || !ctx.valid || !ctx.email) return false;
  if (!op || op.op !== 'update' || op.table !== EMAIL_SHEET_NAME || op.many) return false;
  const key = op.key || {};
  const keyNames = Object.keys(key);
  if (keyNames.length !== 1) return false;
  const keyEmail = String(key.email != null ? key.email : (keyNames[0].toLowerCase() === 'email' ? key[keyNames[0]] : '')).trim().toLowerCase();
  if (!keyEmail || keyEmail !== String(ctx.email).trim().toLowerCase()) return false;
  const set = op.set || {};
  const setKeys = Object.keys(set);
  if (!setKeys.length) return false;
  if (!setKeys.every(k => k === 'theme' || k === '畫面風格')) return false;
  const raw = set.theme !== undefined ? set.theme : set['畫面風格'];
  const n = normalizeTeacherTheme_(raw);
  if (n !== 'glass' && n !== 'classic') return false;
  if (set.theme !== undefined) set.theme = n; else set['畫面風格'] = n;
  return true;
}

function buildCtx_(email) {
  const login = checkLogin_(email);
  const name = login.valid ? getTeacherNameByEmail(email) : '';
  return { email, name, valid: login.valid, message: login.message || '', isAdmin: login.valid && getAdminNames_().indexOf(name) !== -1 };
}
const roleOk_ = (need, ctx) => need === 'user' ? ctx.valid : (need === 'admin' ? ctx.isAdmin : false);

const API_ACTIONS_ = {
  whoami: { role: 'public', fn: (data, ctx) => ({ valid: ctx.valid, message: ctx.message, email: ctx.email, name: ctx.name, isAdmin: ctx.isAdmin, theme: ctx.valid ? teacherThemeByEmail_(ctx.email) : '' }) },
  read:   { role: 'user',  fn: apiRead_ },
  write:  { role: 'user',  fn: apiWrite_, write: true },
  mail:   { role: 'admin', fn: (data, ctx) => sendMails_(data.messages || [], ctx), write: true },
  syncLegacy: { role: 'admin', fn: (data, ctx) => syncFromLegacy_(data || {}, ctx), write: true }   // 「立即同步」：從舊表單向同步（Sync.gs；只有按鈕會呼叫，沒有觸發器）
};

function handleRequest_(req) {
  try {
    req = req || {};
    const route = API_ACTIONS_[req.action];
    if (!route) throw apiError_('NOT_FOUND', '未知的 action：' + req.action);
    REQUEST_USER_EMAIL_ = resolveUserEmail_(req.token);
    const ctx = buildCtx_(REQUEST_USER_EMAIL_);
    if (route.role !== 'public' && !roleOk_(route.role, ctx)) throw apiError_(ctx.valid ? 'FORBIDDEN' : 'AUTH', ctx.valid ? '此功能僅限管理員' : (ctx.message || '請使用本校帳號登入'));
    let data;
    if (route.write) {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try { data = route.fn(req.data || {}, ctx); bumpVersion_(); } finally { lock.releaseLock(); }
    } else data = route.fn(req.data || {}, ctx);
    return { ok: true, data: data === undefined ? null : data, version: getDataVersion_() };
  } catch (e) {
    return { ok: false, error: { code: e.apiCode || 'SERVER', message: e.message || String(e) } };
  } finally { REQUEST_USER_EMAIL_ = null; }
}

function doPost(e) {
  let req = {};
  try { req = JSON.parse(e.postData.contents); } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: { code: 'BAD_REQUEST', message: '格式錯誤' } })).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(JSON.stringify(handleRequest_(req))).setMimeType(ContentService.MimeType.JSON);
}

// ------------------------------------------------------------
// read：{ tables: [名稱…] } → { tables: { 名稱: { headers, rawHeaders, rows } } }
//   rows = 原始值（日期 → { $d: 毫秒, t: 顯示文字 }），不含標題列；_row = 試算表列號
// ------------------------------------------------------------
function apiRead_(data, ctx) {
  const out = {};
  (data.tables || []).forEach(name => {
    const acl = TABLE_ACL_[name];
    if (!acl || !roleOk_(acl.read, ctx)) throw apiError_('FORBIDDEN', `沒有讀取「${name}」的權限`);
    const t = openTable_(name);
    if (!t) { out[name] = null; return; }
    const rows = [];
    for (let i = 1; i < t.values.length; i++) {
      const raw = t.values[i];
      if (!raw.some(v => v !== '' && v !== null)) continue;
      rows.push({ _row: i + 1, v: raw.map((v, j) => v instanceof Date ? { $d: v.getTime(), t: t.display[i][j] } : v) });
    }
    out[name] = { headers: t.headers, rawHeaders: (t.values[0] || []).map(String), rows };
  });
  return { tables: out, me: { name: ctx.name, isAdmin: ctx.isAdmin } };
}

// ------------------------------------------------------------
// write：{ ops: [...] }，整批在同一把鎖內執行；有 expect 的會先全部檢查（樂觀鎖），任何一個不符就整批不做。
//   append  { table, rows:[{欄位代號或標題: 值}], serial?: true|'batch' }
//   update  { table, key:{欄: 值|{prefix}}, set:{欄: 值}, expect?:{欄: 原值}, many?, note? }
//   delete  { table, key, expect?, many?, note? }
//   move    { from, to, key, set?, expect?, many?, note? }      （封存 / 還原）
//   cancel  { table, serial }                                    （申請人取消自己「未審核」的申請）
//   config  { key, kind:'swap'|'sub', value } / { key, list:[…] }
//   mergeSub { table:'代課申請', map:{舊流水號: 新流水號}, note? }   （[需求#13] 管理員合併同週同請假/代課老師的待審代課單）
// ------------------------------------------------------------
function apiWrite_(data, ctx) {
  const ops = data.ops || [];
  ops.forEach(op => authorizeOp_(op, ctx));
  ops.forEach(op => checkExpect_(op));
  return { results: ops.map(op => applyOp_(op, ctx)) };
}

function assertOpenWindowWrite_(ctx) {
  if (isOpenWindowUnrestricted_(ctx)) return;
  const info = currentOpenWindow_();
  if (!info.open) throw apiError_('FORBIDDEN', systemClosedMessage_(info));
}
function authorizeOp_(op, ctx) {
  const tbl = op.table || op.from;
  if (op.op === 'setSubPaidMark') {
    if (!ctx.isAdmin) throw apiError_('FORBIDDEN', '只有管理員可以標記已登錄');
    return;
  }
  if (op.op === 'cancel') { if (!ARCHIVE_PAIRS_[op.table]) throw apiError_('FORBIDDEN', '不支援的取消'); assertOpenWindowWrite_(ctx); return; }
  if (op.op === 'config') { if (!ctx.isAdmin) throw apiError_('FORBIDDEN', '只有管理員可以修改系統設定'); return; }
  if (op.op === 'mergeSub' && !ctx.isAdmin) throw apiError_('FORBIDDEN', '只有管理員可以合併代課單');
  if (isSelfThemeWrite_(op, ctx)) return;   // 教師可寫自己列的畫面風格（系統關閉時也可）
  if (op.op === 'append' && !ctx.isAdmin) {
    if (!TEACHER_APPEND_[tbl]) throw apiError_('FORBIDDEN', `沒有寫入「${tbl}」的權限`);
    assertOpenWindowWrite_(ctx);
    return;
  }
  [tbl, op.to].filter(Boolean).forEach(n => {
    const acl = TABLE_ACL_[n];
    if (!acl || !roleOk_(acl.write, ctx)) throw apiError_('FORBIDDEN', `沒有寫入「${n}」的權限`);
  });
}

function colOf_(t, k) { return (k in FIELD_ALIASES_) ? t.col(k) : (k in t.idx ? t.idx[k] : -1); }
function matchRows_(t, key) {
  const conds = Object.keys(key || {}).map(k => {
    const c = colOf_(t, k);
    if (c < 0) throw apiError_('BAD_REQUEST', `[${t.name}] 找不到欄位：${k}`);
    return { c, v: key[k] };
  });
  if (!conds.length) throw apiError_('BAD_REQUEST', '缺少 key');
  return t.rows().filter(r => conds.every(({ c, v }) => {
    const cell = String(r.disp[c]).trim();
    if (v && typeof v === 'object' && 'prefix' in v) return cell.indexOf(String(v.prefix)) === 0;
    return cell === String(v).trim();
  }));
}
function dispOf_(v) { return v === true ? 'TRUE' : (v === false ? 'FALSE' : String(v === null || v === undefined ? '' : v).trim()); }
function findTargets_(t, op) {
  const rows = matchRows_(t, op.key);
  if (!rows.length) throw apiError_('NOT_FOUND', `[${t.name}] 找不到資料：${JSON.stringify(op.key)}`);
  if (rows.length > 1 && !op.many) throw apiError_('CONFLICT', `[${t.name}] 符合的資料不只一筆：${JSON.stringify(op.key)}`);
  return rows;
}
function checkExpect_(op) {
  if (!op.expect || !(op.op === 'update' || op.op === 'delete' || op.op === 'move')) return;
  const t = openTable_(op.table || op.from);
  if (!t) throw apiError_('NOT_FOUND', '找不到工作表');
  findTargets_(t, op).forEach(r => Object.keys(op.expect).forEach(k => {
    const c = colOf_(t, k);
    if (c < 0) return;
    if (String(r.disp[c]).trim() !== dispOf_(op.expect[k]))
      throw apiError_('CONFLICT', `資料已被其他人修改（${r.d('serial') || ('第' + r.rowNum + '列')} 的「${t.headers[c]}」目前是「${r.disp[c]}」），請重新整理後再試。`);
  }));
}

/** 寫一格：true/false → 核取方塊；'' → 清除（含核取方塊） */
function writeCell_(sh, rowNum, c, v) {
  const rg = sh.getRange(rowNum, c + 1);
  if (v === true || v === false) { rg.insertCheckboxes(); if (v) rg.check(); else rg.uncheck(); }
  else if (v === '' || v === null || v === undefined) rg.removeCheckboxes().clearContent();
  else rg.setValue(v);
}
function appendObj_(t, obj) {
  const row = t.buildRow(obj);
  const rowNum = t.append(obj);
  row.forEach((v, c) => { if (v === true || v === false) writeCell_(t.sheet, rowNum, c, v); });
  return rowNum;
}
// ------------------------------------------------------------
// [需求#3] 社團週的班會社團節次（預設三5、三6）不能申請代課（社團鐘點費由活動組處理），也不能調課（兩邊都擋）
//   條件：日期那一週是「社團」（週次設定，沒設定用班會社團預設）＋ 節次是班會社團節次 ＋ 原授課是導師（第一節寫「班會」）
// ------------------------------------------------------------
function lockMsg_() { return String(cfg_('lockMsg', 'swap', '') || '').trim() || LOCK_MSG_; }
/** [需求#12] 新申請碰到已調代課（審核通過或申請中）的格子 → 拒絕 */
function checkLocks_(table, rows) {
  const idx = lockIndex_(n => openTable_(n));
  rows.forEach(o => { const c = lockConflicts_(idx, table, o, pick_); if (c.length) throw apiError_('CONFLICT', lockMsg_() + '（' + c[0] + '）'); });
}
/** [需求#12] 管理員編輯：改到已鎖的格子仍可儲存，但回傳提醒 */
function lockWarningsForUpdate_(t, op) {
  const set = op.set || {}; const fields = ['teacherA', 'dateA', 'periodA', 'teacherB', 'dateB', 'periodB', 'orig', 'sub', 'date', 'period'];
  const touched = Object.keys(set).some(k => fields.some(f => t.col(f) >= 0 && colOf_(t, k) === t.col(f)));
  if (!touched) return [];
  const out = [];
  findTargets_(t, op).forEach(r => {
    const o = {}; fields.forEach(f => { if (t.col(f) >= 0) { const v = r.v(f); o[f] = (v === '' || v === null) ? r.d(f) : v; } });
    Object.keys(set).forEach(k => fields.forEach(f => { if (t.col(f) >= 0 && colOf_(t, k) === t.col(f)) o[f] = set[k]; }));
    const idx = lockIndex_(n => openTable_(n), r.d('serial'));
    lockConflicts_(idx, t.name, o, pick_).forEach(x => out.push(x));
  });
  return out;
}
function pick_(o, key) { if (key in o) return o[key]; const al = FIELD_ALIASES_[key] || []; for (const a of al) if (a in o) return o[a]; return ''; }
function clubNoSubMsg_(kind) { return kind === 'swap' ? (String(cfg_('clubNoSwap', 'swap', '') || '').trim() || CLUB_NO_SWAP_MSG_) : (String(cfg_('clubNoSub', 'swap', '') || '').trim() || CLUB_NO_SUB_MSG_); }
function parseDay_(v) {
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const m = String(v || '').match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
}
function ymdKey_(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const EXAM_BLOCK_MSG_ = '段考日不可代課/調課';
function examInfo_(dateV) {
  const d = parseDay_(dateV); if (!d) return null;
  const t = openTable_('段考日'); if (!t) return null;
  const row = t.rows().find(r => { const s = parseDay_(r.v('examDate')) || parseDay_(r.d('examDate')); return s && ymdKey_(s) === ymdKey_(d); });
  if (!row) return null;
  return { name: String(row.v('examName') || row.d('examName') || '').trim() };
}
function examBlockMsg_(info) { return info && info.name ? EXAM_BLOCK_MSG_ + '（' + info.name + '）' : EXAM_BLOCK_MSG_; }
function checkExamDay_(dateV) { const info = examInfo_(dateV); if (info) throw apiError_('BAD_REQUEST', examBlockMsg_(info)); }
function dateChanged_(oldV, newV) {
  const a = parseDay_(oldV), b = parseDay_(newV);
  if (!b) return false;
  if (!a) return true;
  return ymdKey_(a) !== ymdKey_(b);
}
function checkExamDayUpdate_(t, op, dateKey) {
  const set = op.set || {}, col = t.col(dateKey);
  if (col < 0) return;
  if (!Object.keys(set).some(k => colOf_(t, k) === col)) return;
  findTargets_(t, op).forEach(r => {
    let newD = r.v(dateKey);
    Object.keys(set).forEach(k => { if (colOf_(t, k) === col) newD = set[k]; });
    if (!dateChanged_(r.v(dateKey), newD)) return;   // 既有段考日申請、沒改日期：不擋
    checkExamDay_(newD);
  });
}
function mondayKey_(d) { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = m.getDay() || 7; m.setDate(m.getDate() - wd + 1); return m.getFullYear() + '-' + (m.getMonth() + 1) + '-' + m.getDate(); }
function isClubNoSub_(orig, dateV, periodV) {
  const d = parseDay_(dateV), p = parseInt(String(periodV || '').replace(/\D/g, ''), 10);
  if (!d || !p || d.getDay() < 1 || d.getDay() > 5) return false;
  const l = cfgList_('clubSlots'); const slots = (l && l.length) ? l : ['三5', '三6'];
  if (slots.indexOf(TT_DAYS_[d.getDay() - 1] + p) < 0) return false;
  let type = '';
  const wt = openTable_('週次設定');
  if (wt && wt.has('weekStart')) {
    const hit = wt.rows().find(r => { const s = parseDay_(r.v('weekStart')) || parseDay_(r.d('weekStart')); return s && mondayKey_(s) === mondayKey_(d); });
    if (hit) type = String(hit.v('weekType') || '').trim();
  }
  if (!type) type = String(cfg_('clubDefault', 'swap', '') || '').trim();
  if (type !== '社團') return false;
  const tt = openTable_('教師課表'); if (!tt) return false;
  const r = tt.rows().find(x => String(x.v('tname') || '').trim() === String(orig || '').trim()); if (!r) return false;
  const c = (slots[0] in tt.idx) ? tt.idx[slots[0]] : -1; const first = c >= 0 ? String(r.raw[c] === null ? '' : r.raw[c]).trim() : '';
  const ml = cfgList_('clubMarker'); const markers = (ml && ml.length) ? ml : ['班會'];
  return !!first && markers.some(m => first.indexOf(m) >= 0);
}
function checkClubNoSub_(orig, dateV, periodV, kind) { if (isClubNoSub_(orig, dateV, periodV)) throw apiError_('BAD_REQUEST', clubNoSubMsg_(kind)); }
function checkClubNoSubUpdate_(t, op, keys, kind) {
  const set = op.set || {};
  const touched = Object.keys(set).filter(k => keys.some(f => colOf_(t, k) >= 0 && colOf_(t, k) === t.col(f)));
  if (!touched.length) return;
  findTargets_(t, op).forEach(r => {
    const v = {}; keys.forEach(f => { v[f] = r.v(f); });
    touched.forEach(k => keys.forEach(f => { if (colOf_(t, k) === t.col(f)) v[f] = set[k]; }));
    checkClubNoSub_(v[keys[0]], v[keys[1]], v[keys[2]], kind);
  });
}
const nowStr_ = () => Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm');

function logEdits_(entries, ctx) {
  if (!entries.length) return;
  const t = openTable_(EDIT_LOG_SHEET_, { create: true });
  const ts = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss');
  entries.forEach(e => t.append({ logTime: ts, logUser: `${ctx.name} (${ctx.email})`, logSheet: e.sheet, serial: e.serial, logField: e.field, logOld: e.oldVal, logNew: e.newVal, note: e.note || '' }));
}

/** 申請表 ↔ 紀錄表搬移時的儲存格式轉換（核取方塊 ↔ ☑/☒、自付 ↔ 是/否、狀態 ↔ 審核結果） */
function convertForMove_(src, r, dst, toRecord, set) {
  const o = {};
  const sv = (k) => { const c = src.col(k); return c < 0 ? '' : r.raw[c]; };
  if (toRecord) {
    MAIL_KEYS_.forEach(k => { if (src.has(k) && dst.has(k)) o[k] = toSym_(sv(k)); });
    if (src.has('selfPay') && dst.has('selfPay')) o.selfPay = isTrue_(sv('selfPay')) ? '是' : '否';
    o.archiveTime = nowStr_(); o.unarchive = false;
  } else {
    MAIL_KEYS_.forEach(k => { if (src.has(k) && dst.has(k)) { const v = String(sv(k)).trim(); o[k] = v === '☑' ? true : (v === '☒' ? false : ''); } });
    if (src.has('selfPay') && dst.has('selfPay')) o.selfPay = String(sv('selfPay')).trim() === '是';
    const st = String(sv('status')).trim();
    o.status = (st === '審核通過' || st === '審核未過') ? st : '未審核';
    o.passChk = o.status === '審核通過'; o.rejectChk = o.status === '審核未過';
    o.archive = false;
  }
  Object.keys(set || {}).forEach(k => o[k] = set[k]);
  return o;
}

function applyOp_(op, ctx) {
  const logs = [];
  let result = {};
  switch (op.op) {
    case 'append': {
      const t = openTable_(op.table, { create: true });
      let rows = op.rows || [];
      if (op.table === '代課申請') rows.forEach(o => { checkClubNoSub_(pick_(o, 'orig'), pick_(o, 'date'), pick_(o, 'period')); checkExamDay_(pick_(o, 'date')); });   // [需求#3] 段考日
      if (op.table === '調課申請' || op.table === '代課申請') checkLocks_(op.table, rows);   // [需求#12] 已調代課（含申請中）的格子不能再申請
      if (op.table === '調課申請') rows.forEach(o => {   // [需求#3] 調課兩邊都不能是社團；段考日兩邊都擋
        checkClubNoSub_(pick_(o, 'teacherA'), pick_(o, 'dateA'), pick_(o, 'periodA'), 'swap');
        checkClubNoSub_(pick_(o, 'teacherB'), pick_(o, 'dateB'), pick_(o, 'periodB'), 'swap');
        checkExamDay_(pick_(o, 'dateA')); checkExamDay_(pick_(o, 'dateB'));
      });
      const teacher = TEACHER_APPEND_[op.table];
      const serials = [];
      if (!ctx.isAdmin || op.serial) {
        if (!teacher) throw apiError_('BAD_REQUEST', '此表不支援自動取號');
        if (!rows.length) throw apiError_('BAD_REQUEST', '沒有資料');
        const base = nextSerial_(teacher.serial);
        const multi = op.serial === 'batch' || rows.length > 1;
        rows = rows.map((r, i) => {
          let o = {};
          if (ctx.isAdmin) o = Object.assign({}, r);
          else teacher.fields.forEach(k => { if (k in r) o[k] = r[k]; });   // 一般教師：只收白名單欄位
          if (!ctx.isAdmin || !o.applicant) o.applicant = ctx.name;         // 申請人 = 登入者（管理員可代填）
          o.serial = multi ? `${base}-${String(i + 1).padStart(2, '0')}` : base;
          o.applyTime = nowStr_();
          o.status = '未審核'; o.passChk = false; o.rejectChk = false;
          serials.push(o.serial);
          return o;
        });
        result.baseSerial = base;
      }
      rows.forEach(o => appendObj_(t, o));
      result.serials = serials; result.count = rows.length;
      break;
    }
    case 'update': {
      const t = openTable_(op.table);
      const acl = TABLE_ACL_[op.table] || {};
      if (op.table === '代課申請' || op.table === '代課紀錄') { checkClubNoSubUpdate_(t, op, ['orig', 'date', 'period'], 'sub'); checkExamDayUpdate_(t, op, 'date'); }   // [需求#3] 管理員改日期/節次也擋；改到段考日才擋（既有段考日申請不改日期仍可存）
      if (op.table === '調課申請' || op.table === '調課紀錄') { checkClubNoSubUpdate_(t, op, ['teacherA', 'dateA', 'periodA'], 'swap'); checkClubNoSubUpdate_(t, op, ['teacherB', 'dateB', 'periodB'], 'swap'); checkExamDayUpdate_(t, op, 'dateA'); checkExamDayUpdate_(t, op, 'dateB'); }
      if (ARCHIVE_PAIRS_[op.table] || op.table === '調課紀錄' || op.table === '代課紀錄') { const w = lockWarningsForUpdate_(t, op); if (w.length) result.warnings = w; }   // [需求#12] 管理員可以改，但提醒
      findTargets_(t, op).forEach(r => Object.keys(op.set || {}).forEach(k => {
        if (t.has('paidMark') && colOf_(t, k) === t.col('paidMark')) return;   // 已登錄只能用 setSubPaidMark
        const c = colOf_(t, k);
        if (c < 0) throw apiError_('BAD_REQUEST', `[${t.name}] 找不到欄位：${k}`);
        const oldD = String(r.disp[c]).trim(), v = op.set[k];
        writeCell_(t.sheet, r.rowNum, c, v);
        if (acl.log && oldD !== dispOf_(v) && !LOG_SKIP_KEYS_.some(s => t.col(s) === c))
          logs.push({ sheet: t.name, serial: r.d('serial'), field: t.headers[c], oldVal: oldD, newVal: dispOf_(v), note: op.note });
      }));
      break;
    }
    case 'setSubPaidMark': {
      const serial = String(op.serial || (op.key && op.key.serial) || '').trim();
      if (!serial) throw apiError_('BAD_REQUEST', '缺少流水號');
      const flag = isTrue_(op.flag);
      let hit = null, table = '';
      ['代課紀錄', '代課申請'].forEach(n => {
        if (hit) return;
        const t = openTable_(n);
        if (!t) return;
        const rows = t.rows().filter(r => String(r.d('serial')).trim() === serial);
        if (rows.length === 1) { hit = { t, r: rows[0] }; table = n; }
        else if (rows.length > 1) throw apiError_('CONFLICT', `[${n}] 符合的資料不只一筆：${serial}`);
      });
      if (!hit) throw apiError_('NOT_FOUND', '找不到代課單號：' + serial);
      if (!hit.t.has('paidMark')) throw apiError_('BAD_REQUEST', `[${table}] 找不到欄位標題：已登錄`);
      writeCell_(hit.t.sheet, hit.r.rowNum, hit.t.col('paidMark'), flag);
      result = { success: true, serial, flag, table };
      break;
    }
    case 'delete': {
      const t = openTable_(op.table);
      const rows = findTargets_(t, op);
      if ((TABLE_ACL_[op.table] || {}).log) rows.forEach(r => logs.push({ sheet: t.name, serial: r.d('serial'), field: '(整列刪除)', oldVal: '', newVal: '', note: op.note }));
      t.deleteRows(rows.map(r => r.rowNum));
      result.count = rows.length;
      break;
    }
    case 'move':
    case 'cancel': {
      let from = op.from, to = op.to, key = op.key, set = op.set, note = op.note;
      const src = openTable_(op.op === 'cancel' ? op.table : from);
      if (op.op === 'cancel') {
        from = op.table; to = ARCHIVE_PAIRS_[op.table]; key = { serial: op.serial };
        const r = findTargets_(src, { key })[0];
        if (!ctx.isAdmin && String(r.v('applicant')).trim() !== ctx.name) throw apiError_('FORBIDDEN', '權限不足：只有【申請人】可以取消此申請。');
        if (String(r.v('status')).trim() !== '未審核') throw apiError_('CONFLICT', '無法取消：僅能取消「未審核」的申請。');
        set = { status: '已取消', unarchive: '使用者自行取消' }; note = '申請人取消';
      }
      const dst = openTable_(to, { create: true });
      const toRecord = !!ARCHIVE_PAIRS_[from] && ARCHIVE_PAIRS_[from] === to;
      const rows = findTargets_(src, { key, many: op.many });
      rows.forEach(r => {
        const obj = buildMovedRow_(src, r, dst, convertForMove_(src, r, dst, toRecord, set));
        appendObj_(dst, obj);
        logs.push({ sheet: from, serial: r.d('serial'), field: '(整列搬移)', oldVal: from, newVal: to, note });
      });
      src.deleteRows(rows.map(r => r.rowNum));
      result.count = rows.length;
      break;
    }
    case 'config': {
      if (op.list) cfgSetList_(op.key, op.list); else cfgSet_(op.key, op.kind, op.value);
      logs.push({ sheet: CONFIG_SHEET_NAME, serial: '', field: op.key, oldVal: '', newVal: op.list ? op.list.join('、') : dispOf_(op.value), note: op.note });
      break;
    }
    case 'mergeSub': {   // [需求#13] 伺服器只檢查「一定要可信」的條件，流水號怎麼排由前端決定
      if (op.table !== '代課申請') throw apiError_('BAD_REQUEST', '只能合併代課申請');
      const t = openTable_(op.table);
      const map = op.map || {}, olds = Object.keys(map);
      const baseOf = (s) => String(s).split('-')[0];
      const bases = {}; olds.forEach(s => { bases[baseOf(s)] = true; });
      if (Object.keys(bases).length < 2) throw apiError_('BAD_REQUEST', '至少要選兩張代課單才能合併');
      const all = t.rows();
      const rows = olds.map(s => {
        const m = all.filter(r => r.d('serial') === s);
        if (m.length !== 1) throw apiError_(m.length ? 'CONFLICT' : 'NOT_FOUND', '找不到或重複的流水號：' + s);
        return m[0];
      });
      all.forEach(r => { if (bases[baseOf(r.d('serial'))] && !(r.d('serial') in map)) throw apiError_('BAD_REQUEST', '同一張單的節次必須一起合併：' + r.d('serial')); });
      const k0 = rows[0];
      const same = (r, f) => String(r.v(f)).trim() === String(k0.v(f)).trim();
      rows.forEach(r => {
        if (String(r.v('status')).trim() !== '未審核') throw apiError_('CONFLICT', '只能合併「未審核」的代課單：' + r.d('serial'));
        if (t.has('archive') && isTrue_(r.v('archive'))) throw apiError_('CONFLICT', '已封存的代課單不能合併：' + r.d('serial'));
        if (!same(r, 'orig') || !same(r, 'sub')) throw apiError_('BAD_REQUEST', '請假老師與代課老師必須相同');
        const d = parseDay_(r.v('date')) || parseDay_(r.d('date')), d0 = parseDay_(k0.v('date')) || parseDay_(k0.d('date'));
        if (!d || !d0 || mondayKey_(d) !== mondayKey_(d0)) throw apiError_('BAD_REQUEST', '只能合併同一週的代課單');
      });
      const news = olds.map(s => String(map[s]).trim());
      const newBase = baseOf(news[0]);
      if (!bases[newBase] || news.some(n => baseOf(n) !== newBase || !/^[A-Za-z0-9]+-\d+$/.test(n))) throw apiError_('BAD_REQUEST', '新流水號必須沿用其中一張單的主單號');
      if (new Set(news).size !== news.length) throw apiError_('BAD_REQUEST', '新流水號重複');
      all.forEach(r => { if (!(r.d('serial') in map) && news.indexOf(r.d('serial')) >= 0) throw apiError_('CONFLICT', '新流水號已被使用：' + r.d('serial')); });
      const c = t.col('serial');
      rows.forEach((r, i) => {
        const oldD = r.d('serial');
        writeCell_(t.sheet, r.rowNum, c, news[i]);
        logs.push({ sheet: t.name, serial: news[i], field: t.headers[c], oldVal: oldD, newVal: news[i], note: op.note || '合併代課單' });
      });
      result.baseSerial = newBase; result.count = rows.length;
      break;
    }
    default: throw apiError_('BAD_REQUEST', '未知的 op：' + op.op);
  }
  logEdits_(logs, ctx);
  return result;
}

// ===== Mail.gs =====
// ============================================================
// Mail.gs — 寄信（通用）。信件內容、收件人、內嵌圖片都由前端組好送來。
// 安全限制：收件人必須是本校網域。[需求#11] 不再附 PDF：前端把「老師留存聯」畫成 PNG，
// 以 inlineImages [{cid, name, mimeType, data(base64)}] 送來，htmlBody 用 <img src="cid:…"> 引用。
// ============================================================
function sendMails_(messages, ctx) {
  if (messages.length > 50) throw apiError_('BAD_REQUEST', '一次最多 50 封');
  return messages.map(m => {
    try {
      const to = String(m.to || '').split(',').map(s => s.trim()).filter(String);
      if (!to.length) throw new Error('收件人為空');
      to.forEach(a => { if (a.toLowerCase().slice(-('@' + ALLOWED_DOMAIN_).length) !== '@' + ALLOWED_DOMAIN_) throw new Error('只能寄給本校網域：' + a); });
      const opt = { to: to.join(','), subject: String(m.subject || ''), htmlBody: String(m.htmlBody || ''), name: m.name || '教務處代調課系統' };
      const imgs = Array.isArray(m.inlineImages) ? m.inlineImages : [];
      if (imgs.length > 10) throw new Error('內嵌圖片最多 10 張');
      if (imgs.length) {
        opt.inlineImages = {};
        imgs.forEach(im => {
          const cid = String(im.cid || ''), mime = String(im.mimeType || 'image/png'), data = String(im.data || '');
          if (!/^[A-Za-z0-9_.-]{1,64}$/.test(cid)) throw new Error('內嵌圖片 cid 格式錯誤');
          if (['image/png', 'image/jpeg'].indexOf(mime) === -1) throw new Error('內嵌圖片只接受 PNG / JPEG');
          if (!data || data.length > 4 * 1024 * 1024) throw new Error('內嵌圖片過大或為空');
          opt.inlineImages[cid] = Utilities.newBlob(Utilities.base64Decode(data), mime, String(im.name || cid + '.png'));
        });
      }
      MailApp.sendEmail(opt);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}

// ===== Triggers.gs =====
// ============================================================
// Triggers.gs —（選用）在試算表直接勾「封存」/「取消封存」時搬移資料
// 安裝方式：GAS 編輯器 → 觸發條件 → 新增 processOnEdit（來源：試算表、編輯時）。
// 一樣「依標題」找欄位；搬移規則與 API 的 move 相同（未知欄位會保留）。
// 前端「封存管理」頁 [需求#2] 已可完成同樣的事，這個觸發器只是保留原本在試算表操作的習慣。
// ============================================================
function processOnEdit(e) {
  const range = e.range, sheet = range.getSheet(), name = sheet.getName();
  if (range.getNumRows() !== 1 || range.getNumColumns() !== 1 || range.getRow() <= 1 || !range.isChecked()) return;
  const t = openTable_(name);
  if (!t) return;
  const header = t.headers[range.getColumn() - 1];
  const serial = String(sheet.getRange(range.getRow(), t.col('serial') + 1).getDisplayValue()).trim();
  if (!serial) return;
  let op = null;
  if (ARCHIVE_PAIRS_[name] && header === (FIELD_ALIASES_.archive[0])) op = { op: 'move', from: name, to: ARCHIVE_PAIRS_[name], key: { serial }, note: '試算表勾選封存' };
  const back = Object.keys(ARCHIVE_PAIRS_).find(k => ARCHIVE_PAIRS_[k] === name);
  if (back && header === FIELD_ALIASES_.unarchive[0]) op = { op: 'move', from: name, to: back, key: { serial }, note: '試算表勾選取消封存' };
  if (!op) return;
  const lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (err) { SpreadsheetApp.getActive().toast('系統忙碌中，請稍後再試', '排隊逾時'); return; }
  try {
    const email = (e.user && e.user.getEmail && e.user.getEmail()) || currentUserEmail_();
    applyOp_(op, { email, name: getTeacherNameByEmail(email), isAdmin: true, valid: true });
    bumpVersion_();
    SpreadsheetApp.getActive().toast(`${serial} 已搬到 [${op.to}]`, '完成');
  } catch (err) {
    SpreadsheetApp.getActive().toast('錯誤：' + err.message, '錯誤');
  } finally { lock.releaseLock(); }
}

// ===== Sync.gs =====
// ============================================================
// Sync.gs — 從舊表「單向」同步到新表（舊表 → 新表）
//   * 只讀舊表（SpreadsheetApp.openById(舊表ID) 只呼叫 getValues，不呼叫任何寫入方法）、只寫新表。
//   * 沒有任何時間觸發；只在管理員於後台「系統設定」按「立即同步」時執行（action: syncLegacy，由 handleRequest_ 以 LockService 包住）。
//     第一次建置、新表還沒有任何管理員時，可在 GAS 編輯器手動執行 runSyncFromLegacy()（同樣有 LockService）。
//   * 舊表 ID 存在 系統設定「舊表試算表ID」（可在後台改；沒有這列時才讀 Script Property LEGACY_SHEET_ID）。
//   * 一律依「標題」找欄位（normalizeHeaders_ + FIELD_ALIASES_），舊表的重複標題（寄/申請人、教師、班級/屬性）不用先改。
//   整表覆寫：教師課表、教師email、調課申請、代課申請、調課紀錄、代課紀錄
//     教師課表「代碼」（人員代碼）：依教師姓名（tname／「教師」欄，空白正規化）保留新表已填的值；
//       新表沒有該人或代碼空白則用舊表；同名多列取第一個非空代碼，並記入結果 codeDuplicates。
//     教師email「畫面風格」：依 email 保留新表原值（舊表沒有此欄）。
//     代課申請／代課紀錄「已登錄」：依流水號保留新表原值（舊表沒有此欄）；同一流水號在申請表與紀錄表都會對到。
//   逐項合併：系統設定（保留新表的「代調課系統網址」「代調課系統後台」「舊表試算表ID」「同步保留帳號」）
//   不動：週次設定、段考日、修改紀錄（只在修改紀錄加一列同步摘要）
//   只修新表的資料（舊表原樣）：
//     1. 代課／調課紀錄「已取消」列的寄信欄錯位（取消時間被寫進「寄信_申請人」、「使用者自行取消」被寫進「收件人_申請人」）
//     2. 申請表＋紀錄表之間流水號重複 → 後面那一列改成沒用過的流水號
//     3. 儲存格錯誤值（#N/A…）→ 清空
//   教師email：新表裡「目前登入者」與「同步保留帳號」清單裡的 email 若不在舊表，會保留（避免把測試帳號同步掉而進不來）。
// ============================================================
const LEGACY_SYNC_TABLES_ = ['教師課表', '教師email', '調課申請', '代課申請', '調課紀錄', '代課紀錄'];
const LEGACY_SYNC_CFG_SKIP_ = ['systemUrl', 'backendUrl', 'legacyId', 'syncKeep'];   // 這些項目永遠以新表為準，不被舊表覆寫
const LEGACY_SYNC_LOG_SHEET_ = '(舊表同步)';
const LEGACY_CANCEL_TEXT_ = '使用者自行取消';
const LEGACY_ERR_RE_ = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)/;
const LEGACY_SERIAL_RE_ = /^([A-Za-z]\d{5})(\d{3,})(-\d+)?$/;

const legacyBlank_ = (v) => v === '' || v === null || v === undefined;
const legacyText_ = (v) => String(legacyBlank_(v) ? '' : v).replace(/\n/g, '').trim();
const legacyPad_ = (n, w) => ('0000' + n).slice(-w);

function legacyResolveId_(opts) {
  const fromOpt = legacyText_(opts && opts.legacyId);
  const fromCfg = legacyText_(cfg_('legacyId'));
  const fromProp = legacyText_(PropertiesService.getScriptProperties().getProperty('LEGACY_SHEET_ID'));
  const id = fromOpt || fromCfg || fromProp;
  const m = id.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);   // 貼整串網址也可以
  return m ? m[1] : id;
}

/** 讀舊表一張表（只讀）：標題正規化、略過全空白列、錯誤值清空。回傳 { headers, rows, rowNums, errorCells } */
function legacyReadTable_(src, name) {
  const sh = src.getSheetByName(name);
  if (!sh) throw apiError_('BAD_REQUEST', '舊表找不到工作表「' + name + '」，已停止（新表沒有被改動）');
  const lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 1 || lc < 1) return { headers: [], rows: [], rowNums: [], errorCells: [] };
  const values = sh.getRange(1, 1, lr, lc).getValues();
  let headers = normalizeHeaders_(values[0]);
  if (name === SHEET_NAME) headers = headers.map(h => h === '教師#2' ? '教師(對照)' : h);   // 與 migrateHeaders 相同
  let last = -1; headers.forEach((h, i) => { if (h) last = i; });
  headers = headers.slice(0, last + 1);   // 最後一個有名稱的欄之後（沒標題、沒資料的預留欄）不讀
  const rows = [], rowNums = [], errorCells = [];
  for (let i = 1; i < values.length; i++) {
    const raw = values[i].slice(0, headers.length);
    if (!raw.some(v => !legacyBlank_(v) && String(v).trim() !== '')) continue;
    const row = raw.map((v, j) => {
      if (typeof v === 'string' && LEGACY_ERR_RE_.test(v.trim())) { errorCells.push({ row: i + 1, header: headers[j], value: v.trim() }); return ''; }
      return v;
    });
    while (row.length < headers.length) row.push('');
    rows.push(row); rowNums.push(i + 1);
  }
  return { headers, rows, rowNums, errorCells };
}

/** 舊表欄位 → 新表欄位索引（依標題；先完全相同，再用欄位代號別名，例：被調日期↔調日期、狀態↔審核結果） */
function legacyMapColumns_(srcHeaders, dst) {
  const map = [], unmapped = [], used = {};
  srcHeaders.forEach(h => {
    let c = -1;
    if (h) {
      if (h in dst.idx) c = dst.idx[h];
      if (c < 0 && h === '教師(對照)' && ('教師#2' in dst.idx)) c = dst.idx['教師#2'];   // 新表還沒跑 migrateHeaders
      if (c < 0) {
        const keys = Object.keys(FIELD_ALIASES_).filter(k => FIELD_ALIASES_[k].indexOf(h) !== -1);
        for (let i = 0; i < keys.length && c < 0; i++) c = dst.col(keys[i]);
      }
    }
    if (c >= 0 && used[c]) { unmapped.push(h + '（重複對應，略過）'); c = -1; }
    else if (c >= 0) used[c] = true;
    else if (h) unmapped.push(h);
    map.push(c);
  });
  return { map, unmapped };
}

/** 舊表的列 → 新表欄位排好的列 */
function legacyBuildMatrix_(legacy, map, width) {
  return legacy.rows.map(r => {
    const out = new Array(width).fill('');
    r.forEach((v, i) => { if (map[i] >= 0) out[map[i]] = v; });
    return out;
  });
}

function legacyIsDate_(v) { return v instanceof Date && !isNaN(v.getTime()); }

/** 紀錄表「已取消」列：舊系統把取消時間寫進「寄信_申請人」、「使用者自行取消」寫進「收件人_申請人」，封存時間／取消封存卻是空的。
 *  修成新系統取消時的寫法：封存時間＝取消時間、取消封存＝使用者自行取消、寄信_申請人清空、收件人_申請人＝申請人。 */
function legacyFixCancelled_(t, rows) {
  const cStatus = t.col('status'), cMail = t.col('mailApp'), cName = t.col('mailAppName');
  const cTime = t.col('archiveTime'), cUn = t.col('unarchive'), cApp = t.col('applicant'), cSerial = t.col('serial');
  const fixed = [];
  if (cStatus < 0 || cMail < 0 || cName < 0) return fixed;
  rows.forEach((row, idx) => {
    if (legacyText_(row[cStatus]) !== '已取消') return;
    const nameV = legacyText_(row[cName]);
    const misMail = legacyIsDate_(row[cMail]);
    if (!misMail && nameV !== LEGACY_CANCEL_TEXT_) return;
    if (misMail && cTime >= 0 && legacyBlank_(row[cTime])) row[cTime] = Utilities.formatDate(row[cMail], 'Asia/Taipei', 'yyyy/MM/dd HH:mm');   // 新系統的封存時間是 yyyy/MM/dd HH:mm 文字
    if (misMail) row[cMail] = '';
    if (nameV === LEGACY_CANCEL_TEXT_ || legacyBlank_(row[cName])) row[cName] = cApp >= 0 ? row[cApp] : '';
    if (cUn >= 0 && (legacyBlank_(row[cUn]) || row[cUn] === false)) row[cUn] = LEGACY_CANCEL_TEXT_;
    fixed.push({ idx, serial: cSerial >= 0 ? legacyText_(row[cSerial]) : '' });
  });
  return fixed;
}

/** 申請表＋紀錄表合起來流水號重複 → 後面的列改成沒用過的流水號（同年月、取最大號+1；保留 -01 之類後綴） */
function legacyDedupeSerials_(parts) {
  const entries = [], count = {}, maxNo = {}, renames = [], warnings = [];
  parts.forEach((p, pi) => {
    const c = p.t.col('serial'); if (c < 0) return;
    p.rows.forEach((row, ri) => {
      const s = legacyText_(row[c]); if (!s) return;
      entries.push({ pi, ri, c, s });
      count[s] = (count[s] || 0) + 1;
      const m = s.match(LEGACY_SERIAL_RE_);
      if (m) maxNo[m[1]] = Math.max(maxNo[m[1]] || 0, parseInt(m[2], 10));
    });
  });
  const seen = {};
  entries.forEach(e => {
    if (count[e.s] < 2) return;
    if (!seen[e.s]) { seen[e.s] = true; return; }   // 第一次出現的保留
    const m = e.s.match(LEGACY_SERIAL_RE_);
    if (!m) { warnings.push('流水號重複但格式無法自動改號：' + e.s); return; }
    const next = (maxNo[m[1]] || 0) + 1; maxNo[m[1]] = next;
    const to = m[1] + legacyPad_(next, Math.max(3, m[2].length)) + (m[3] || '');
    const part = parts[e.pi], row = part.rows[e.ri];
    row[e.c] = to;
    const ca = part.t.col('applicant');
    renames.push({ table: part.name, idx: e.ri, from: e.s, to, applicant: ca >= 0 ? legacyText_(row[ca]) : '', prefix: m[1], no: next });
  });
  return { renames, warnings };
}

/** 系統設定逐項合併：舊表有的項目 → 覆寫新表同名項目的值（沒有就新增）；新表獨有的項目與 LEGACY_SYNC_CFG_SKIP_ 一律不動 */
function legacyMergeConfig_(src) {
  const sh = src.getSheetByName(CONFIG_SHEET_NAME);
  if (!sh) throw apiError_('BAD_REQUEST', '舊表找不到工作表「' + CONFIG_SHEET_NAME + '」，已停止（新表沒有被改動）');
  const lr = sh.getLastRow(), lc = sh.getLastColumn();
  const values = (lr >= 1 && lc >= 1) ? sh.getRange(1, 1, lr, lc).getValues() : [[]];
  const hdr = values[0].map(legacyText_);
  const skc = hdr.indexOf('項目') === -1 ? 0 : hdr.indexOf('項目');
  const items = [];
  for (let i = 1; i < values.length; i++) {
    const label = legacyText_(values[i][skc]); if (!label) continue;
    const key = Object.keys(CONFIG_KEYS_).find(k => CONFIG_KEYS_[k].indexOf(label) !== -1) || label;
    const vals = values[i].slice(skc + 1);
    while (vals.length && legacyBlank_(vals[vals.length - 1])) vals.pop();
    items.push({ label, key, vals });
  }
  return items;
}
function legacyApplyConfig_(items) {
  const res = { updated: 0, unchanged: 0, added: 0, skipped: [], legacyOnly: [] };
  items.forEach(it => {
    if (LEGACY_SYNC_CFG_SKIP_.indexOf(it.key) !== -1) { res.skipped.push(it.label); return; }
    const c = _cfgTable_(); if (!c) throw new Error('找不到[系統設定]');
    const kc = _cfgKeyCol_(c), r = _cfgRow_(c, it.key);
    if (r === -1) {
      const row = new Array(kc + 1 + it.vals.length).fill(''); row[kc] = it.label; it.vals.forEach((v, i) => row[kc + 1 + i] = v);
      c.sh.appendRow(row); res.added++; return;
    }
    const cur = c.values[r];
    const width = Math.max(cur.length - kc - 1, it.vals.length, 1);
    const next = []; for (let i = 0; i < width; i++) next.push(i < it.vals.length ? it.vals[i] : '');
    const same = next.every((v, i) => legacyText_(v) === legacyText_(cur[kc + 1 + i]));
    if (same) { res.unchanged++; return; }
    c.sh.getRange(r + 1, kc + 2, 1, width).setValues([next]); res.updated++;
  });
  return res;
}

function legacyWriteTable_(dst, matrix) {
  const sh = dst.sheet, cols = Math.max(dst.headers.length, 1);
  const lr = sh.getLastRow();
  const previous = dst.rows().length;
  if (lr > 1) sh.getRange(2, 1, lr - 1, cols).clearContent();
  if (matrix.length) {
    const need = matrix.length + 1;
    if (typeof sh.getMaxRows === 'function' && typeof sh.insertRowsAfter === 'function' && sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
    sh.getRange(2, 1, matrix.length, cols).setValues(matrix);
  }
  return previous;
}

/**
 * 主程式（不含鎖；由 handleRequest_ 的寫入鎖或 runSyncFromLegacy 的 LockService 包住）。
 * 先讀完舊表、檢查沒問題才開始寫；任何檢查失敗都不會改到新表。
 */
function syncFromLegacy_(opts, ctx) {
  opts = opts || {};
  const t0 = new Date();
  const legacyId = legacyResolveId_(opts);
  if (!legacyId) throw apiError_('BAD_REQUEST', '尚未設定舊表試算表ID（系統設定「舊表試算表ID」）');
  const dest = SpreadsheetApp.getActiveSpreadsheet();
  if (typeof dest.getId === 'function' && dest.getId() === legacyId) throw apiError_('BAD_REQUEST', '舊表試算表ID 不能是新表自己，已停止');
  let src;
  try { src = SpreadsheetApp.openById(legacyId); }
  catch (e) { throw apiError_('BAD_REQUEST', '無法開啟舊表（請確認試算表ID與存取權限）：' + (e.message || e)); }

  // 1) 只讀：把舊表整個讀進記憶體
  const legacy = {};
  LEGACY_SYNC_TABLES_.forEach(n => { legacy[n] = legacyReadTable_(src, n); });
  const cfgItems = legacyMergeConfig_(src);
  if (!legacy[SHEET_NAME].rows.length) throw apiError_('BAD_REQUEST', '舊表的「教師課表」是空的，已停止（避免把新表清空）');
  if (!legacy[EMAIL_SHEET_NAME].rows.length) throw apiError_('BAD_REQUEST', '舊表的「教師email」是空的，已停止（避免把新表清空）');
  const warnings = [];
  try {
    const a = String(src.getSpreadsheetTimeZone()), b = String(dest.getSpreadsheetTimeZone());
    if (a && b && a !== b) warnings.push('舊表時區是 ' + a + '、新表時區是 ' + b + '：日期時間欄位的顯示可能差幾小時，請把兩邊都設成 Asia/Taipei');
  } catch (e) { /* 取不到時區就不提示 */ }

  // 2) 補齊新表缺少的工作表／設定列（不覆蓋既有資料），再依標題對應欄位
  setupDatabase();
  const dst = {}, maps = {}, matrices = {};
  LEGACY_SYNC_TABLES_.forEach(n => {
    dst[n] = openTable_(n, { create: true });
    maps[n] = legacyMapColumns_(legacy[n].headers, dst[n]);
    matrices[n] = legacyBuildMatrix_(legacy[n], maps[n].map, Math.max(dst[n].headers.length, 1));
    const need = n === SHEET_NAME ? ['tname'] : (n === EMAIL_SHEET_NAME ? ['tname', 'email'] : ['serial']);
    need.forEach(k => {
      if (dst[n].col(k) < 0) throw apiError_('BAD_REQUEST', '新表「' + n + '」找不到欄位「' + FIELD_ALIASES_[k][0] + '」，已停止');
      const sc = maps[n].map.some((c, i) => c === dst[n].col(k));
      if (!sc && legacy[n].rows.length) throw apiError_('BAD_REQUEST', '舊表「' + n + '」找不到欄位「' + FIELD_ALIASES_[k][0] + '」，已停止（新表沒有被改動）');
    });
  });

  // 3) 修正（只改要寫進新表的資料）
  const fixes = { cancelled: [], serialRenamed: [], errorCells: [] };
  const fixedRows = {};
  ['調課紀錄', '代課紀錄'].forEach(n => {
    legacyFixCancelled_(dst[n], matrices[n]).forEach(f => { fixes.cancelled.push({ table: n, serial: f.serial }); fixedRows[n + '#' + f.idx] = true; });
  });
  const dd = [['swap', ['調課申請', '調課紀錄']], ['sub', ['代課申請', '代課紀錄']]].map(x => {
    const r = legacyDedupeSerials_(x[1].map(n => ({ name: n, t: dst[n], rows: matrices[n] })));
    r.kind = x[0]; return r;
  });
  dd.forEach(r => { r.renames.forEach(x => { fixes.serialRenamed.push({ table: x.table, from: x.from, to: x.to, applicant: x.applicant }); fixedRows[x.table + '#' + x.idx] = true; }); r.warnings.forEach(w => warnings.push(w)); });
  LEGACY_SYNC_TABLES_.forEach(n => legacy[n].errorCells.forEach(e => fixes.errorCells.push({ table: n, row: e.row, header: e.header, value: e.value })));

  // 4) 教師email：保留目前登入者與「同步保留帳號」（不在舊表才保留）
  const keepSet = {};
  [ctx && ctx.email].concat(Array.isArray(opts.keepAccounts) ? opts.keepAccounts : (cfgList_('syncKeep') || [])).forEach(e => { const k = legacyText_(e).toLowerCase(); if (k) keepSet[k] = true; });
  const emailT = dst[EMAIL_SHEET_NAME], ec = emailT.col('email'), nc = emailT.col('tname');
  const legacyMails = {}; matrices[EMAIL_SHEET_NAME].forEach(r => { legacyMails[legacyText_(r[ec]).toLowerCase()] = true; });
  const kept = [];
  emailT.rows().forEach(r => {
    const k = legacyText_(r.raw[ec]).toLowerCase();
    if (k && keepSet[k] && !legacyMails[k]) { matrices[EMAIL_SHEET_NAME].push(r.raw.slice(0, Math.max(emailT.headers.length, 1))); legacyMails[k] = true; kept.push(legacyText_(r.raw[nc]) + ' <' + k + '>'); }
  });
  const themePreserved = legacyPreserveTheme_(emailT, matrices[EMAIL_SHEET_NAME]);
  const codeKeep = legacyPreserveCodes_(dst[SHEET_NAME], matrices[SHEET_NAME]);
  const codePreserved = codeKeep.preserved, codeDuplicates = codeKeep.duplicates;
  const paidMarkPreserved = legacyPreservePaidMarks_(dst['代課申請'], matrices['代課申請'], dst['代課紀錄'], matrices['代課紀錄']);

  // 5) 寫入新表
  const tables = LEGACY_SYNC_TABLES_.map(n => {
    const previous = legacyWriteTable_(dst[n], matrices[n]);
    return { name: n, legacyRows: legacy[n].rows.length, written: matrices[n].length, previousRows: previous, unmapped: maps[n].unmapped };
  });
  const config = legacyApplyConfig_(cfgItems);
  // 改號落在「目前年月」時，把新表的序號推到至少這個號碼，避免之後新單取到同一號
  dd.forEach(r => r.renames.forEach(x => {
    const kind = r.kind, expect = (kind === 'sub' ? 'B' : 'A') + legacyText_(cfg_('year', kind)) + legacyPad_(legacyText_(cfg_('month', kind)), 2);
    if (x.prefix === expect && x.no > (parseInt(cfg_('seq', kind), 10) || 0)) cfgSet_('seq', kind, x.no);
  }));

  // 成功之後才記住這次用的舊表ID／保留帳號（失敗不會留下錯的設定）
  if (legacyText_(opts.legacyId)) cfgSet_('legacyId', 'swap', legacyId);
  if (Array.isArray(opts.keepAccounts)) cfgSetList_('syncKeep', opts.keepAccounts.map(legacyText_).filter(Boolean));

  const rowsFixed = Object.keys(fixedRows).length;
  const summary = tables.map(t => t.name + ' ' + t.written).join('、') + '；系統設定 更新' + config.updated + '／新增' + config.added + '；修正 ' + rowsFixed + ' 列' + '；保留人員代碼 ' + codePreserved + '、畫面風格 ' + themePreserved + '、已登錄 ' + paidMarkPreserved;
  logEdits_([{ sheet: LEGACY_SYNC_LOG_SHEET_, serial: '', field: '同步', oldVal: '', newVal: summary, note: '舊表 ' + legacyId }], ctx || { name: '', email: '' });
  const t1 = new Date();
  return {
    legacyId, legacyName: (typeof src.getName === 'function' ? src.getName() : ''), startedAt: Utilities.formatDate(t0, 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss'),
    finishedAt: Utilities.formatDate(t1, 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss'), durationMs: t1.getTime() - t0.getTime(),
    tables, config, kept, themePreserved, codePreserved, codeDuplicates, paidMarkPreserved, fixes: { rowsFixed, cancelled: fixes.cancelled, serialRenamed: fixes.serialRenamed, errorCells: fixes.errorCells },
    warnings, summary
  };
}


/** 教師姓名比對用：去掉首尾空白與換行，中間連續空白（含全形空白）收成單一半形空白。 */
function legacyNormName_(v) {
  return legacyText_(v).replace(/\s+/g, ' ');
}

/** 畫面風格是新表「教師email」才有的欄：舊表沒有此欄，同步時依 email 把新表原值抄回對應列（含保留帳號）。 */
function legacyPreserveTheme_(emailT, matrix) {
  const tc = emailT.col('theme'), ec = emailT.col('email');
  if (tc < 0 || ec < 0) return 0;
  const prev = {};
  emailT.rows().forEach(r => {
    const e = legacyText_(r.raw[ec]).toLowerCase();
    const v = r.raw[tc];
    if (e && !legacyBlank_(v)) prev[e] = v;
  });
  let n = 0;
  matrix.forEach(row => {
    while (row.length <= tc) row.push('');
    const e = legacyText_(row[ec]).toLowerCase();
    if (!e || !(e in prev)) return;
    row[tc] = prev[e];
    n++;
  });
  return n;
}

/** 教師課表「代碼」：依教師姓名（空白正規化）保留新表已填的人員代碼；新表沒有該人或代碼空白則沿用舊表。同名多列取第一個非空代碼，並把該姓名記入 duplicates。 */
function legacyPreserveCodes_(tt, matrix) {
  const cc = tt.col('code'), nc = tt.col('tname');
  if (cc < 0 || nc < 0) return { preserved: 0, duplicates: [] };
  const prev = {}, seen = {}, duplicates = [];
  tt.rows().forEach(r => {
    const name = legacyNormName_(r.raw[nc]);
    if (!name) return;
    if (seen[name]) { if (duplicates.indexOf(name) < 0) duplicates.push(name); }
    else seen[name] = true;
    if (!(name in prev) && !legacyBlank_(r.raw[cc])) prev[name] = r.raw[cc];
  });
  let preserved = 0;
  matrix.forEach(row => {
    while (row.length <= cc) row.push('');
    const name = legacyNormName_(row[nc]);
    if (!name || !(name in prev)) return;
    row[cc] = prev[name];
    preserved++;
  });
  return { preserved: preserved, duplicates: duplicates };
}


/** 已登錄是新表「代課申請／代課紀錄」才有的欄：舊表沒有此欄。依流水號把新表原值抄回對應列（申請表與紀錄表互相對得到同一號）。 */
function legacyPreservePaidMarks_(appT, appMatrix, recT, recMatrix) {
  const prev = {};
  const collect = (t) => {
    if (!t) return;
    const sc = t.col('serial'), pc = t.col('paidMark');
    if (sc < 0 || pc < 0) return;
    t.rows().forEach(r => {
      const s = legacyText_(r.raw[sc]);
      if (!s || legacyBlank_(r.raw[pc])) return;
      if (!(s in prev)) prev[s] = r.raw[pc];
    });
  };
  collect(appT); collect(recT);
  const apply = (t, matrix) => {
    if (!t || !matrix) return 0;
    const sc = t.col('serial'), pc = t.col('paidMark');
    if (sc < 0 || pc < 0) return 0;
    let n = 0;
    matrix.forEach(row => {
      while (row.length <= pc) row.push('');
      const s = legacyText_(row[sc]);
      if (!s || !(s in prev)) return;
      row[pc] = prev[s];
      n++;
    });
    return n;
  };
  return apply(appT, appMatrix) + apply(recT, recMatrix);
}

/** GAS 編輯器手動執行（第一次建置、新表還沒有管理員時用）；有 LockService，沒有任何觸發器 */
function runSyncFromLegacy() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const email = currentUserEmail_();
    const res = syncFromLegacy_({}, { email: email, name: email ? getTeacherNameByEmail(email) : '編輯器', isAdmin: true, valid: true });
    bumpVersion_();
    Logger.log(JSON.stringify(res, null, 1));
    return res;
  } finally { lock.releaseLock(); }
}

return { handleRequest_, processOnEdit, setupDatabase, migrateHeaders, SCHEMA, CONFIG_LAYOUT, normalizeHeaders_, resolveUserEmail_ };
})(window.DaidiaoShim.services);
