// 自動產生（tools/build.py）自 gas/Db.gs 的 <shared> 區塊：欄位別名、標題正規化、系統設定項目名稱。請改 Db.gs。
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
