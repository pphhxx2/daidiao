/**
 * app.js — 代調課系統的商業邏輯（前端）。原本在 GAS 的 *.gs，大修時搬到 GitHub 前端：
 *   驗證、取號以外的所有規則、小幫手搜尋、經費分類、統計、通知內容、課表疊加…
 * 頁面仍用 google.script.run.函式名(...)（gas-compat.js 會轉呼叫這裡的同名函式），所以原頁面幾乎不用改。
 * 每個函式：先 Store.load(需要的表) → 依標題讀取 → 需要寫入時排 op → Store.commit()（後端再檢查權限）。
 */
(function () {
  // ---------- GAS 相容小工具（templates.js 用到）----------
  const pad = (n) => String(n).padStart(2, '0');
  if (!window.Utilities) window.Utilities = {
    formatDate(date, tz, fmt) {
      const d = new Date(date); if (isNaN(d.getTime())) throw new Error('Invalid date');
      const t = new Date(d.getTime() + 8 * 3600000);
      const map = { yyyy: t.getUTCFullYear(), MM: pad(t.getUTCMonth() + 1), M: t.getUTCMonth() + 1, dd: pad(t.getUTCDate()), d: t.getUTCDate(), HH: pad(t.getUTCHours()), H: t.getUTCHours(), mm: pad(t.getUTCMinutes()), ss: pad(t.getUTCSeconds()) };
      return fmt.replace(/yyyy|MM|M|dd|d|HH|H|mm|ss/g, (k) => String(map[k]));
    }
  };
  if (!window.Session) window.Session = { getScriptTimeZone: () => 'Asia/Taipei' };

  const SWAP_APP = '調課申請', SWAP_REC = '調課紀錄', SUB_APP = '代課申請', SUB_REC = '代課紀錄';
  const WD = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const S = (v) => String(v === null || v === undefined ? '' : v).trim();
  // 寫入試算表的狀態維持既有值；讀取時相容「駁回／退回／退件」等舊稱或別名。
  const STATUS_PASS_ = '審核通過', STATUS_REJECT_ = '審核未過', STATUS_PENDING_ = '未審核';
  function isPassStatus_(s) { const v = S(s); return v === '審核通過' || v === '已通過'; }
  function isRejectStatus_(s) {
    const v = S(s); if (!v || isPassStatus_(v)) return false;
    return v === '審核未過' || /駁回|退回|退件|未過/.test(v);
  }
  function isPendingStatus_(s) {
    const v = S(s);
    if (isPassStatus_(v) || isRejectStatus_(v) || /取消|作廢/.test(v)) return false;
    return !v || v === '未審核' || v === '待審核' || v.includes('未審核');
  }
  const fmtShort = (v) => fmtDateOnly_(v);
  const fmtStamp = (v) => { const d = (v instanceof Date) ? v : parseDate_(v); return d ? Utilities.formatDate(d, 'Asia/Taipei', 'yyyy/MM/dd HH:mm') : S(v); };
  const cellDate_ = (r, key) => fmtDateOnly_(r.v(key)) || fmtDateOnly_(r.d(key)) || '';
  const cellYmd_ = (r, key) => ymdDateOnly_(r.v(key)) || ymdDateOnly_(r.d(key)) || '';
  const cellSubDate_ = (r, key) => fmtDateOnlyWithWeekday_(r.v(key), WD) || fmtDateOnlyWithWeekday_(r.d(key), WD) || '';

  function normalizeUiStyle_(v) {
    const s = S(v).toLowerCase();
    if (!s) return 'glass';
    return (s === 'classic' || /經典|原版/.test(s)) ? 'classic' : 'glass';
  }
  /** 教師個人畫面風格：'glass' / 'classic' / ''（尚未選擇，畫面仍預設磨砂玻璃）。 */
  function normalizeTeacherTheme_(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return '';
    if (s === 'classic' || /經典|原版/.test(s)) return 'classic';
    if (s === 'glass' || /玻璃|磨砂/.test(s)) return 'glass';
    return '';
  }

  let ME = null;
  async function me_() {
    if (!ME) ME = await window.DaidiaoApi.call('whoami');
    try {
      if (window.DaidiaoTheme && typeof window.DaidiaoTheme.syncFromServer === 'function' && ME && ME.valid) {
        window.DaidiaoTheme.syncFromServer(ME.theme);
      }
    } catch (e) {}
    return ME;
  }
  async function assertOpenForTeacher_() {
    const w = await me_();
    await Store.load(['系統設定']);
    if (isOpenWindowUnrestrictedName_(w && w.isAdmin, w && w.name)) return;
    const info = currentOpenWindow_();
    if (!info.open) throw new Error(systemClosedMessage_(info));
  }
  const L = {};   // 對外函式表（gas-compat 依名稱呼叫）

  function frontendUrl_() { return S(cfg_('systemUrl')) || new URL('index.html', location.href).href; }
  function contactInfo_() {
    const names = cfgList_('contactName') || [];
    return { name: names[0] || '教學組', ext: S(cfg_('contactExt', 'swap', '200')), email: S(cfg_('contactEmail')), url: frontendUrl_() };
  }

  // =====================================================================
  // 共用 / 登入
  // =====================================================================
  L.getLoginInfo = async function () {
    const w = await me_();
    const base = { email: w.email, scriptUrl: frontendUrl_() };
    if (!w.valid) return Object.assign(base, { valid: false, message: w.message || '請使用本校帳號登入' });
    let backendUrl = '', auditCounts = { swap: 0, sub: 0 };
    if (w.isAdmin) {
      await Store.load(['系統設定', SWAP_APP, SUB_APP]);
      backendUrl = S(cfg_('backendUrl'));
      auditCounts = pendingCounts_();
    } else {
      await Store.load(['系統設定']);
    }
    const supers = getSuperAdminNames_();
    const isSuperAdmin = !!(w.isAdmin && supers.includes(w.name));
    const role = isSuperAdmin ? 'super_admin' : (w.isAdmin ? 'admin' : 'teacher');
    const uiStyle = normalizeUiStyle_(cfg_('uiStyle', 'swap', 'glass'));
    const ow = currentOpenWindow_();
    const unrestricted = isOpenWindowUnrestrictedName_(w.isAdmin, w.name);
    const openWindow = { open: unrestricted || ow.open, startText: ow.startText, endText: ow.endText, rangeText: ow.rangeText };
    return Object.assign(base, { valid: true, name: w.name, isAdmin: w.isAdmin, isSuperAdmin, role, backendUrl, auditCounts, uiStyle, openWindow });
  };
  function pendingCounts_() {
    const cnt = (n) => { const t = openTable_(n); if (!t) return 0; return t.rows().filter(r => r.v('archive') !== true).length; };
    return { swap: cnt(SWAP_APP), sub: cnt(SUB_APP) };
  }
  L.getOpenWindow = async function () {
    const w = await me_();
    await Store.load(['系統設定']);
    const ow = currentOpenWindow_();
    const unrestricted = isOpenWindowUnrestrictedName_(w && w.isAdmin, w && w.name);
    return Object.assign({}, ow, { open: unrestricted || ow.open, unrestricted: unrestricted, isAdmin: !!(w && w.isAdmin) });
  };
  L.getAuditCounts = async function () { await Store.load([SWAP_APP, SUB_APP], { force: true }); return pendingCounts_(); };
  L.getContactInfo = async function () { await Store.load(['系統設定']); return contactInfo_(); };
  L.getTeacherList = async function () { await Store.load(['教師課表']); return loadTimetable_().teachers.filter(t => !!S(t.code)).map(t => t.name); };
  function noticeHtml_(text) {
    const raw = S(text);
    if (!raw) return '暫無注意事項';
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const numbered = lines.length >= 2 && lines.every(s => /^\d+\s*[\.、\)]\s*/.test(s));
    if (numbered) {
      return '<ol>' + lines.map(s => '<li>' + s.replace(/^\d+\s*[\.、\)]\s*/, '') + '</li>').join('') + '</ol>';
    }
    return raw.replace(/\n/g, '<br>');
  }
  L.getSystemNotice = async function () { await Store.load(['系統設定']); return noticeHtml_(cfg_('swapNotice')); };
  L.getSubstituteNotice = async function () { await Store.load(['系統設定']); return noticeHtml_(cfg_('subNotice')); };
  L.getLeaveTypes = async function () { await Store.load(['系統設定']); return cfgList_('leaveTypes') || []; };
  L.getSelectedTeacherName = async function () { return S(localStorage.getItem(window.DaidiaoShim ? DaidiaoShim.KEY_SEL : 'DAIDIAO_SELECTED_CELL') || ''); };
  /** [需求#4] 公費派代提醒文字、[需求#7] 學校移撥屬性 → 申請頁使用 */
  L.getFundRules = async function () { await Store.load(['系統設定']); return { notice: S(cfg_('publicFundNotice', 'sub', '')), transferAttrs: transferAttrs_() }; };

  // =====================================================================
  // 課表（[需求#3] 班會/社團、[需求#5] 核准後的調代課疊加）
  // =====================================================================
  function sameBaseSerial_(a, b) {
    if (!a || !b) return false;
    const sa = S(a), sb = S(b);
    return sa === sb || sa.split('-')[0] === sb.split('-')[0];
  }
  function approvedChanges_(weekDate, excludeSerial) {
    const out = [];
    const ok = (r) => S(r.v('status')) === '審核通過' && (!excludeSerial || !sameBaseSerial_(r.d('serial'), excludeSerial));
    [SWAP_APP, SWAP_REC].forEach(n => {
      const t = openTable_(n); if (!t) return;
      t.rows().filter(ok).forEach(r => {
        const dA = parseDate_(r.v('dateA')), dB = parseDate_(r.v('dateB'));
        out.push({ kind: 'swap', serial: r.d('serial'), A: S(r.v('teacherA')), B: S(r.v('teacherB')), dA, dB, pA: periodNum_(r.v('periodA')), pB: periodNum_(r.v('periodB')),
          classA: S(r.d('classA')), courseA: S(r.v('courseA')), classB: S(r.d('classB')), courseB: S(r.v('courseB')) });
      });
    });
    [SUB_APP, SUB_REC].forEach(n => {
      const t = openTable_(n); if (!t) return;
      t.rows().filter(ok).forEach(r => out.push({ kind: 'sub', serial: r.d('serial'), orig: S(r.v('orig')), sub: S(r.v('sub')), d: parseDate_(r.v('date')),
        p: periodNum_(r.v('period')), cls: S(r.d('cls')), course: S(r.v('course')), attr: S(r.v('attr')) }));
    });
    return out;
  }
  function applyOverlay_(grid, name, date, excludeSerial) {
    const inWeek = (d) => d && sameWeek_(d, date);
    const put = (d, p, cell) => {
      const di = d.getDay() - 1;
      if (di < 0 || di > 4 || p < 1 || p > 8) return;
      const prev = grid[p - 1][di] || {};
      const o = Object.assign({}, prev, cell);
      if (cell.mark === 'out' && (prev.course || prev.className)) {
        o.origCourse = prev.course || '';
        o.origClass = prev.className || '';
        o.origAttr = prev.attr || '';
      }
      delete o.noSub; delete o.noSwap; delete o.club; delete o.derived;
      grid[p - 1][di] = o;
    };
    approvedChanges_(date, excludeSerial).forEach(c => {
      if (c.kind === 'swap') {
        if (c.A === name) {
          if (inWeek(c.dA)) put(c.dA, c.pA, { course: '', className: '', attr: '', note: `調出→${c.B}（${c.serial}）`, mark: 'out' });
          if (inWeek(c.dB)) put(c.dB, c.pB, { course: c.courseA, className: c.classA, attr: '', note: `調入：與${c.B}互調（${c.serial}）`, mark: 'in' });
        }
        if (c.B === name) {
          if (inWeek(c.dB)) put(c.dB, c.pB, { course: '', className: '', attr: '', note: `調出→${c.A}（${c.serial}）`, mark: 'out' });
          if (inWeek(c.dA)) put(c.dA, c.pA, { course: c.courseB, className: c.classB, attr: '', note: `調入：與${c.A}互調（${c.serial}）`, mark: 'in' });
        }
      } else {
        if (!inWeek(c.d)) return;
        if (c.orig === name) put(c.d, c.p, { course: '', className: '', attr: '', note: `由${c.sub}代課（${c.serial}）`, mark: 'out' });
        if (c.sub === name) put(c.d, c.p, { course: c.course, className: c.cls, attr: c.attr, note: `代${c.orig}（${c.serial}）`, mark: 'in' });
      }
    });
  }
  function applyPendingOverlay_(grid, name, date, excludeSerial) {
    const inWeek = (d) => d && sameWeek_(d, date);
    const isPend = (r) => S(r.v('status')) === '未審核' && (!excludeSerial || !sameBaseSerial_(r.d('serial'), excludeSerial));
    const pushPend = (d, p, info) => {
      if (!inWeek(d)) return;
      const di = d.getDay() - 1;
      if (di < 0 || di > 4 || p < 1 || p > 8) return;
      const cell = grid[p - 1][di] = Object.assign({}, grid[p - 1][di]);
      cell.pendingItems = (cell.pendingItems || []).slice();
      cell.pendingItems.push(info);
    };
    const tSwap = openTable_(SWAP_APP);
    if (tSwap) {
      tSwap.rows().filter(isPend).forEach(r => {
        const serial = r.d('serial'), A = S(r.v('teacherA')), B = S(r.v('teacherB'));
        const dA = parseDate_(r.v('dateA')), dB = parseDate_(r.v('dateB'));
        const pA = periodNum_(r.v('periodA')), pB = periodNum_(r.v('periodB'));
        const classA = S(r.d('classA')), courseA = S(r.v('courseA')), classB = S(r.d('classB')), courseB = S(r.v('courseB'));
        if (A === name) {
          pushPend(dA, pA, { kind: 'swap', dir: 'out', serial, counterpart: B, className: classA, course: courseA, text: `申請調出→${B}（${serial}）` });
          pushPend(dB, pB, { kind: 'swap', dir: 'in', serial, counterpart: B, className: classA, course: courseA, text: `申請調入：與${B}互調（${serial}）` });
        }
        if (B === name) {
          pushPend(dB, pB, { kind: 'swap', dir: 'out', serial, counterpart: A, className: classB, course: courseB, text: `申請調出→${A}（${serial}）` });
          pushPend(dA, pA, { kind: 'swap', dir: 'in', serial, counterpart: A, className: classB, course: courseB, text: `申請調入：與${A}互調（${serial}）` });
        }
      });
    }
    const tSub = openTable_(SUB_APP);
    if (tSub) {
      tSub.rows().filter(isPend).forEach(r => {
        const serial = r.d('serial'), orig = S(r.v('orig')), sub = S(r.v('sub'));
        const d = parseDate_(r.v('date')), p = periodNum_(r.v('period'));
        const cls = S(r.d('cls')), course = S(r.v('course')), attr = S(r.v('attr'));
        if (orig === name) pushPend(d, p, { kind: 'sub', dir: 'out', serial, counterpart: sub, className: cls, course, attr, text: `申請由${sub}代課（${serial}）` });
        if (sub === name) pushPend(d, p, { kind: 'sub', dir: 'in', serial, counterpart: orig, className: cls, course, attr, text: `申請代${orig}（${serial}）` });
      });
    }
  }
  function clubNoSubMsg_() { return S(cfg_('clubNoSub', 'swap', '')) || CLUB_NO_SUB_MSG_; }
  // [需求#12] 已調代課（審核通過 / 申請中）的格子鎖住
  function lockMsg_() { return S(cfg_('lockMsg', 'swap', '')) || LOCK_MSG_; }
  const LOCK_LOAD_ = ['系統設定', SWAP_APP, SWAP_REC, SUB_APP, SUB_REC];
  const pickO_ = (o, k) => (o && k in o) ? o[k] : '';
  function lockIdx_(excludeSerial) { return lockIndex_(openTable_, excludeSerial); }
  function checkLocksFront_(table, rows) {
    const idx = lockIdx_();
    rows.forEach(o => { const c = lockConflicts_(idx, table, o, pickO_); if (c.length) { const e = new Error(lockMsg_() + '（' + c[0] + '）'); e.code = 'CONFLICT'; throw e; } });
  }
  function applyLocks_(grid, name, date, excludeSerial) {
    const idx = lockIdx_(excludeSerial); const mon = mondayOf_(date);
    for (let d = 0; d < 5; d++) {
      const day = new Date(mon); day.setDate(mon.getDate() + d);
      for (let p = 0; p < 8; p++) {
        let hit = lockFind_(idx, name, day, p + 1);
        if (hit && excludeSerial) hit = hit.filter(h => !sameBaseSerial_(h.serial, excludeSerial));
        if (!hit || !hit.length) continue;
        grid[p][d] = Object.assign({}, grid[p][d], { locked: lockMsg_(), lockNote: hit.map(h => h.desc).join('；'), lockShort: hit[0].short, lockPending: hit.every(h => h.pending) });
      }
    }
  }
  function clubNoSwapMsg_() { return S(cfg_('clubNoSwap', 'swap', '')) || CLUB_NO_SWAP_MSG_; }
  /** [需求#3] 社團週的班會社團節次、原授課是導師（第一節寫班會）→ 不能申請代課 */
  function isClubNoSub_(orig, dateV, periodV) {
    const d = parseDate_(dateV), p = periodNum_(periodV);
    if (!d || p < 1 || d.getDay() < 1 || d.getDay() > 5) return false;
    if (!clubSlots_().some(s => s.d === d.getDay() - 1 && s.p === p - 1)) return false;
    if (weekTypeOf_(d) !== '社團') return false;
    const t = loadTimetable_().find(orig);
    return !!(t && t.hasClub);
  }
  function checkClubNoSub_(items, kind) {
    if (items.some(it => isClubNoSub_(it.orig, it.date, it.period))) throw new Error(kind === 'swap' ? clubNoSwapMsg_() : clubNoSubMsg_());
  }
  function applyClubWeek_(grid, date) {
    const type = weekTypeOf_(date);
    if (!type) return;
    clubSlots_().forEach(({ d, p }) => {
      const cell = grid[p] && grid[p][d]; if (!cell) return;
      // 有班會的老師（三5 寫班會 → 三5、三6 都是）：依週次設定顯示「班會」或「社團」，可以像一般課一樣調/代
      if (cell.club) grid[p][d] = Object.assign({}, cell, { course: type, note: `本週${type}（週次設定）`, mark: 'club' },
        type === '社團' ? { noSub: clubNoSubMsg_(), noSwap: clubNoSwapMsg_() } : {});   // 社團不能申請代課、調課（洽活動組）
      else if (!cell.course) grid[p][d] = Object.assign({}, cell, { note: `本週${type}時段`, mark: 'club' });
    });
  }
  function examMap_() {
    const m = {}, t = openTable_('段考日'); if (!t) return m;
    t.rows().forEach(r => {
      const d = parseDate_(r.v('examDate')) || parseDate_(r.d('examDate')); if (!d) return;
      m[ymd_(d)] = String(r.v('examName') || r.d('examName') || '').trim();
    });
    return m;
  }
  function examInfo_(dateV) {
    const d = parseDate_(dateV); if (!d) return null;
    if (!('段考日' in Store.cache)) return null;
    const m = examMap_(), k = ymd_(d);
    return (k in m) ? { date: k, name: m[k] } : null;
  }
  function examBlockMsg_(info) { return info && info.name ? '段考日不可代課/調課（' + info.name + '）' : '段考日不可代課/調課'; }
  function checkExamDaysFront_(dates) {
    (dates || []).forEach(d => { const info = examInfo_(d); if (info) throw new Error(examBlockMsg_(info)); });
  }
  function applyExamDays_(grid, date) {
    const mon = mondayOf_(date), m = examMap_();
    for (let d = 0; d < 5; d++) {
      const day = new Date(mon); day.setDate(mon.getDate() + d);
      const k = ymd_(day); if (!(k in m)) continue;
      const msg = examBlockMsg_({ name: m[k] });
      for (let p = 0; p < 8; p++) {
        if (!grid[p] || !grid[p][d]) continue;
        grid[p][d] = Object.assign({}, grid[p][d], { exam: true, examName: m[k], examMsg: msg });
      }
    }
  }
  L.examDayInfo = function (dateV) { return examInfo_(dateV); };
  /** grid[節次 0-7][星期 0-4] = { course, className, attr, note?, mark? }；給日期時套用該週的班會/社團與已核准的調代課；excludeSerial 供審核編輯時排除自身單號。
   *  第 4 參數 opts（或第 3 參數若為物件）{ mode:'raw' } 或 { overlay:false } 時不套用調代課疊加／申請中／鎖定，仍套用班會社團與段考日。預設行為不變。 */
  L.getTeacherSchedule = async function (teacherName, dateStr, excludeSerial, opts) {
    if (excludeSerial && typeof excludeSerial === 'object' && !Array.isArray(excludeSerial) && opts == null) {
      opts = excludeSerial;
      excludeSerial = opts.excludeSerial || '';
    }
    opts = opts || {};
    const raw = opts.mode === 'raw' || opts.overlay === false;
    await Store.load(['教師課表', '系統設定', '週次設定'].concat(dateStr ? [SWAP_APP, SWAP_REC, SUB_APP, SUB_REC, '段考日'] : []), dateStr ? { force: true } : {});   // 鎖定狀態要最新（送出/撤回後才能解鎖）
    const tt = loadTimetable_();
    const t = tt.find(teacherName);
    if (!t) throw new Error(`找不到 [${teacherName}] 的資料`);
    const grid = [];
    for (let p = 0; p < 8; p++) { grid[p] = []; for (let d = 0; d < 5; d++) grid[p][d] = t.slot(d, p); }
    const date = parseDate_(dateStr);
    if (date) {
      applyClubWeek_(grid, date);
      if (!raw) {
        applyOverlay_(grid, t.name, date, excludeSerial);
        applyPendingOverlay_(grid, t.name, date, excludeSerial);
        applyLocks_(grid, t.name, date, excludeSerial);
      }
      applyExamDays_(grid, date);
      const wt = openTable_('週次設定');
      const wkHit = wt ? wt.rows().find(r => { const s = parseDate_(r.v('weekStart')); return s && sameWeek_(s, date); }) : null;
      if (grid[0] && grid[0][0]) {
        grid[0][0].weekNo = wkHit ? S(wkHit.d('week')) : '';
        grid[0][0].weekType = weekTypeOf_(date) || '';
      }
    }
    return grid;
  };

  // =====================================================================
  // 申請（教師）
  // =====================================================================
  L.recordRequest = async function (data) {
    await assertOpenForTeacher_();
    if (!data || !data.teacherA || !data.teacherB || !data.dateA || !data.dateB) throw new Error('資料不完整');
    await Store.load(['系統設定', '教師課表', '週次設定', '段考日']);
    checkExamDaysFront_([data.dateA, data.dateB]);
    checkClubNoSub_([{ orig: data.teacherA, date: data.dateA, period: data.periodA }, { orig: data.teacherB, date: data.dateB, period: data.periodB }], 'swap');   // [需求#3]
    await Store.load(LOCK_LOAD_, { force: true });
    checkLocksFront_(SWAP_APP, [{ teacherA: data.teacherA, dateA: data.dateA, periodA: data.periodA, teacherB: data.teacherB, dateB: data.dateB, periodB: data.periodB }]);   // [需求#12]
    Store.ops.push({ op: 'append', table: SWAP_APP, serial: true, rows: [{
      applicant: data.applicant, teacherA: data.teacherA, dateA: data.dateA, dayA: data.dayStrA, periodA: `第${data.periodA}節`, classA: data.classA, courseA: data.courseA,
      teacherB: data.teacherB, dateB: data.dateB, dayB: data.dayStrB, periodB: `第${data.periodB}節`, classB: data.classB, courseB: data.courseB, note: data.remarks || '' }] });
    const res = await Store.commit();
    return '申請成功！單號：' + res[0].serials[0];
  };
  function fmtSubDate_(v) { return fmtDateOnlyWithWeekday_(v, WD) || S(v); }
  /** [需求#4][修正] 申請時只記錄「申請人勾選公費派代」旗標（存在「公文確認」欄，審核頁以徽章顯示）；
   *  經費別在審核（自付/公費）後才決定，申請時留空。 */
  function fundFields_(attr, form) {
    if (form.fundType === '公費派代') return { fundType: '', docConfirm: true, docNo: S(form.docNo), docFile: S(form.docFile) };
    return { fundType: '' };
  }
  function checkPublicFund_(form, attrs) {
    if (form.fundType !== '公費派代') return;
    if (attrs.every(a => isTransferAttr_(a))) return;   // 全部都是學校移撥 → 不需公文
    // [修正] 申請頁只有「公費派代」勾選（需經校內簽核流程），不再要求文號/附檔
  }
  L.recordSubRequest = async function (data) {
    await assertOpenForTeacher_();
    await Store.load(['系統設定', '教師課表', '週次設定', '段考日']);
    checkExamDaysFront_([data.dateA]);
    checkClubNoSub_([{ orig: data.teacherA, date: data.dateA, period: data.periodA }]);   // [需求#3]
    await Store.load(LOCK_LOAD_, { force: true });
    checkLocksFront_(SUB_APP, [{ orig: data.teacherA, sub: data.teacherB, date: data.dateA, period: data.periodA }]);   // [需求#12]
    checkPublicFund_(data, [data.attrA]);
    Store.ops.push({ op: 'append', table: SUB_APP, serial: true, rows: [Object.assign({
      applicant: data.applicant, orig: data.teacherA, sub: data.teacherB, date: fmtSubDate_(data.dateA), period: data.periodA, cls: data.classA,
      course: data.courseA, attr: data.attrA || '', leaveType: data.leaveType, note: data.remarks || '' }, fundFields_(data.attrA, data))] });
    const res = await Store.commit();
    return '代課申請成功！單號：' + res[0].serials[0];
  };
  L.recordBatchSubRequest = async function (form) {
    await assertOpenForTeacher_();
    await Store.load(['系統設定']);
    if (!form.items || !form.items.length) throw new Error('請至少選擇一節課');
    await Store.load(['教師課表', '週次設定', '段考日']);
    checkExamDaysFront_(form.items.map(it => it.date));
    checkClubNoSub_(form.items.map(it => ({ orig: form.teacherA, date: it.date, period: it.period })));   // [需求#3]
    await Store.load(LOCK_LOAD_, { force: true });
    checkLocksFront_(SUB_APP, form.items.map(it => ({ orig: form.teacherA, sub: form.teacherB, date: it.date, period: it.period })));   // [需求#12]
    checkPublicFund_(form, form.items.map(i => i.attr));
    Store.ops.push({ op: 'append', table: SUB_APP, serial: 'batch', rows: form.items.map(item => Object.assign({
      applicant: form.applicant, orig: form.teacherA, sub: form.teacherB, date: fmtSubDate_(item.date), period: item.period, cls: item.className,
      course: item.course, attr: item.attr || '', leaveType: form.leaveType, note: form.remarks || '' }, fundFields_(item.attr, form))) });
    const res = await Store.commit();
    return `申請成功！主單號：${res[0].baseSerial} (共 ${res[0].count} 筆)`;
  };
  L.recordMultiBatchSubRequest = async function (payload) {
    await assertOpenForTeacher_();
    await Store.load(['系統設定', '教師課表', '週次設定', '段考日']);
    const items = (payload && payload.items) || [];
    if (!items.length) throw new Error('待送出代課清單是空的，請先加入至少一節課');
    checkExamDaysFront_(items.map(it => it.date));
    checkClubNoSub_(items.map(it => ({ orig: it.orig, date: it.date, period: it.period })));
    await Store.load(LOCK_LOAD_, { force: true });
    checkLocksFront_(SUB_APP, items.map(it => ({ orig: it.orig, sub: it.sub, date: it.date, period: it.period })));

    // 檢查同批清單內部是否衝突（同一老師同時段不能出現兩次）
    const seenSlot = new Map();
    items.forEach((it, idx) => {
      if (!S(it.orig) || !S(it.sub) || !S(it.date) || !S(it.period) || !S(it.leaveType)) {
        throw new Error(`第 ${idx + 1} 筆資料不完整（請假師、代課師、日期、節次、假別皆為必填）`);
      }
      if (S(it.orig) === S(it.sub)) throw new Error(`第 ${idx + 1} 筆請假教師與代課教師不可為同一人（${it.orig}）`);
      const pNum = periodNum_(it.period);
      for (const who of [S(it.orig), S(it.sub)]) {
        const k = `${who}|${it.date}|${pNum}`;
        if (seenSlot.has(k)) throw new Error(`清單中時段衝突：「${who}」於 ${it.date} 第${pNum}節重複出現`);
        seenSlot.set(k, idx + 1);
      }
    });

    // 依「請假師 + 代課師 + 週一日期 + 假別 + 公費勾選」自動分組拆單
    const groupMap = new Map();
    items.forEach(it => {
      const d = parseDate_(it.date);
      const wk = d ? ymd_(mondayOf_(d)) : S(it.date);
      const ft = S(it.fundType);
      const gKey = `${S(it.orig)}|${S(it.sub)}|${wk}|${S(it.leaveType)}|${ft}`;
      if (!groupMap.has(gKey)) {
        groupMap.set(gKey, { orig: S(it.orig), sub: S(it.sub), leaveType: S(it.leaveType), fundType: ft, rows: [] });
      }
      groupMap.get(gKey).rows.push(it);
    });

    const groups = [...groupMap.values()];
    groups.forEach(g => {
      g.rows.sort((a, b) => (parseDate_(a.date) - parseDate_(b.date)) || (periodNum_(a.period) - periodNum_(b.period)));
      const single = g.rows.length === 1;
      Store.ops.push({
        op: 'append',
        table: SUB_APP,
        serial: single ? true : 'batch',
        rows: g.rows.map(item => Object.assign({
          applicant: S(payload.applicant),
          orig: g.orig,
          sub: g.sub,
          date: fmtSubDate_(item.date),
          period: item.period,
          cls: item.className || '',
          course: item.course || '',
          attr: item.attr || '',
          leaveType: g.leaveType,
          note: S(item.remarks !== undefined ? item.remarks : payload.remarks)
        }, fundFields_(item.attr, { fundType: g.fundType })))
      });
    });

    const res = await Store.commit();
    const summary = groups.map((g, i) => {
      const r = res[i] || {};
      const baseSerial = r.baseSerial || (r.serials && r.serials[0]) || '';
      return { baseSerial, count: g.rows.length, orig: g.orig, sub: g.sub, leaveType: g.leaveType };
    });
    const detail = summary.map(s => `${s.baseSerial}（${s.orig}→${s.sub}，${s.count}節）`).join('、');
    return `✅ 批量申請成功！共送出 ${items.length} 節，已拆分為 ${summary.length} 張代課單：${detail}`;
  };

  // =====================================================================
  // 查詢 / 取消（教師）
  // =====================================================================
  function inRange_(d, s, e) { return d && d >= s && d <= e; }
  function range_(p) { const s = parseDate_(p.start), e = parseDate_(p.end || p.start); if (!s || !e) throw new Error('請選擇日期'); s.setHours(0, 0, 0, 0); e.setHours(23, 59, 59, 999); return [s, e]; }
  function subItem_(r, label) {
    const sp = r.v('selfPay');
    return { source: label, serial: r.d('serial'), applyDate: fmtShort(r.v('applyTime')), date: fmtShort(r.v('date')), period: r.d('period'), className: r.d('cls'),
      course: r.d('course'), attr: r.d('attr'), leaveType: r.d('leaveType'), note: r.d('note'), origTeacher: r.d('orig'), subTeacher: r.d('sub'), status: r.d('status'),
      isSelfPay: isTrue_(sp), fundType: r.d('fundType') || (r.d('status') === '審核通過' ? classifyFund_(r.d('attr'), sp) : (isTransferAttr_(r.d('attr')) ? '學校移撥' : '')) };
  }
  L.searchSubstituteRecords = async function (p) {
    const w = await me_(); const me = w.name;
    await Store.load([SUB_APP, SUB_REC, '系統設定']);
    const [s, e] = range_(p);
    const out = [];
    [[SUB_APP, '進行中'], [SUB_REC, '已封存']].forEach(([n, label]) => {
      const t = openTable_(n); if (!t) return;
      t.rows().forEach(r => {
        const isA = S(r.v('applicant')) === me, isO = S(r.v('orig')) === me, isS = S(r.v('sub')) === me;
        if (!(isA || isO || isS) || !inRange_(parseDate_(r.v('date')), s, e)) return;
        const role = []; if (isO) role.push('原授課'); if (isS) role.push('代課師'); if (isA && !isO && !isS) role.push('申請人');
        out.push(Object.assign(subItem_(r, label), { myRole: role.join(' / '), isApplicant: isA }));
      });
    });
    out.sort((a, b) => new Date(b.date) - new Date(a.date));
    return out;
  };
  function swapItem_(r, label) {
    return { source: label, serial: r.d('serial'), applyDate: fmtShort(r.v('applyTime')), status: r.d('status'), teacherA: r.d('teacherA'), dateA: fmtShort(r.v('dateA')),
      periodA: r.d('periodA'), classA: r.d('classA'), courseA: r.d('courseA'), teacherB: r.d('teacherB'), dateB: fmtShort(r.v('dateB')), periodB: r.d('periodB'),
      classB: r.d('classB'), courseB: r.d('courseB'), note: r.d('note') };
  }
  L.searchSwapRecords = async function (p) {
    const w = await me_(); const me = w.name;
    await Store.load([SWAP_APP, SWAP_REC]);
    const [s, e] = range_(p);
    const out = [];
    [[SWAP_APP, '進行中'], [SWAP_REC, '已封存']].forEach(([n, label]) => {
      const t = openTable_(n); if (!t) return;
      t.rows().forEach(r => {
        const isA = S(r.v('applicant')) === me, isTA = S(r.v('teacherA')) === me, isTB = S(r.v('teacherB')) === me;
        if (!(isA || isTA || isTB)) return;
        if (!inRange_(parseDate_(r.v('dateA')), s, e) && !inRange_(parseDate_(r.v('dateB')), s, e)) return;
        const role = []; if (isTA) role.push('調課方'); if (isTB) role.push('被調方'); if (isA && !isTA && !isTB) role.push('申請人');
        out.push(Object.assign(swapItem_(r, label), { myRole: role.join(' / '), isApplicant: isA }));
      });
    });
    out.sort((a, b) => new Date(b.dateA) - new Date(a.dateA));
    return out;
  };
  L.cancelApplication = async function (serial) {
    await assertOpenForTeacher_();
    await Store.load([SUB_APP, SWAP_APP], { force: true });
    const s = S(serial);
    const collect = (n) => {
      const t = openTable_(n); if (!t) return [];
      const rows = t.rows();
      const exact = rows.filter(r => r.d('serial') === s);
      const hit = exact.length ? exact : rows.filter(r => r.d('serial').startsWith(s + '-'));
      return hit.map(r => ({ table: n, serial: r.d('serial'), status: S(r.v('status')) }));
    };
    const found = collect(SUB_APP).concat(collect(SWAP_APP));
    if (!found.length) return { success: false, message: '找不到此單號：' + serial };
    if (found.some(r => r.status !== '未審核')) return { success: false, message: '無法取消：此申請已經審核，請洽教學組。' };
    try { for (const r of found) await Store.commit([{ op: 'cancel', table: r.table, serial: r.serial }]); }
    catch (e) { return { success: false, message: e.message }; }
    return { success: true, message: found.length > 1 ? `該筆申請已取消（共 ${found.length} 節）。` : '該筆申請已取消。' };
  };

  // =====================================================================
  // 小幫手 & 科目代碼分類
  // =====================================================================
  const DEFAULT_SUBJECT_CODES_ = [
    { prefix: 'A', label: '國文', keywords: ['國語文', '國文'] },
    { prefix: 'B', label: '英文', keywords: ['英語文', '英文', '英語'] },
    { prefix: 'C', label: '數學', keywords: ['數學'] },
    { prefix: 'D', label: '歷史', keywords: ['歷史'] },
    { prefix: 'E', label: '地理', keywords: ['地理'] },
    { prefix: 'F', label: '公民', keywords: ['公民'] },
    { prefix: 'G', label: '物理', keywords: ['物理'] },
    { prefix: 'H', label: '化學', keywords: ['化學'] },
    { prefix: 'I', label: '生物', keywords: ['生物'] },
    { prefix: 'J', label: '地球科學', keywords: ['地球科學', '地科'] },
    { prefix: 'K', label: '美術', keywords: ['美術'] },
    { prefix: 'L', label: '音樂', keywords: ['音樂'] },
    { prefix: 'M', label: '家政', keywords: ['家政'] },
    { prefix: 'N', label: '健康與護理', keywords: ['健護', '健康', '健康與護理'] },
    { prefix: 'O', label: '資訊', keywords: ['資訊'] },
    { prefix: 'P', label: '生活科技', keywords: ['生科', '生活科技'] },
    { prefix: 'Q', label: '體育', keywords: ['體育'] },
    { prefix: 'R', label: '輔導', keywords: ['輔導', '生涯'] },
    { prefix: 'S', label: '國防', keywords: ['教官', '國防'] },
    { prefix: 'T', label: '生命教育', keywords: ['生命教育', '生命'] },
    { prefix: 'U', label: '兼課', keywords: ['兼課'] }
  ];
  function normalizeSubjectCodes_(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map(it => {
      const prefix = S(it && it.prefix);
      const label = S(it && it.label);
      let kws = Array.isArray(it && it.keywords) ? it.keywords.map(S).filter(Boolean) : String((it && it.keywords) || '').split(/[、,，\s]+/).map(S).filter(Boolean);
      if (!kws.length && label) kws = [label];
      return { prefix, label: label || kws[0] || '', keywords: [...new Set(kws)] };
    }).filter(it => it.prefix && it.label);
  }
  function getSubjectCodes_() {
    const raw = S(cfg_('subjectCodes', 'swap', ''));
    if (raw) {
      try {
        const parsed = normalizeSubjectCodes_(JSON.parse(raw));
        if (parsed.length) return parsed;
      } catch (e) {}
    }
    return DEFAULT_SUBJECT_CODES_.map(x => ({ prefix: x.prefix, label: x.label, keywords: x.keywords.slice() }));
  }
  function subjectPrefix_(kw) {
    if (!kw) return 'ALL';
    const s = String(kw);
    const list = getSubjectCodes_();
    for (const item of list) {
      if (item.keywords.some(k => k && s.includes(k))) return item.prefix;
      if (item.label && s.includes(item.label)) return item.prefix;
    }
    return 'ALL';
  }
  const cleanCls = (v) => String(v || '').replace(/[^0-9a-zA-Z]/g, '');
  L.findSubstituteCandidates = async function (day, period, subjectKeyword, targetClass) {
    await Store.load(['教師課表', '系統設定']);
    const tt = loadTimetable_();
    const d = parseInt(day) - 1, p = parseInt(period) - 1, pre = subjectPrefix_(subjectKeyword), tc = cleanCls(targetClass);
    const p1 = [], p2 = [], p3 = [];
    tt.teachers.forEach(t => {
      if (!S(t.code)) return;
      if (t.slot(d, p).course) return;
      const tCode = String(t.code || '').trim().toUpperCase();
      const preU = String(pre).toUpperCase();
      const same = pre !== 'ALL' && (/^[A-Z]+$/.test(preU)
        ? ((tCode.match(/^[A-Z]+/) || [''])[0] === preU)
        : tCode.startsWith(preU));
      let teaches = false;
      if (!same && tc) for (let dd = 0; dd < 5 && !teaches; dd++) for (let pp = 0; pp < 8; pp++) if (cleanCls(t.slot(dd, pp).className) === tc) { teaches = true; break; }
      const info = { name: t.name, code: t.code };
      (same ? p1 : teaches ? p2 : p3).push(info);
    });
    return { success: true, results: { priority1: p1, priority2: p2, priority3: p3 } };
  };
  L.findSwapSuggestions = async function (myName, origDay, origPeriod, dateStr) {
    await Store.load(['教師課表', '系統設定', '週次設定', '段考日'].concat(dateStr ? LOCK_LOAD_ : []));
    const tt = loadTimetable_();
    const me = tt.find(myName);
    if (!me) return { success: false, message: `找不到您的資料 (${myName})` };
    const od = parseInt(origDay) - 1, op = parseInt(origPeriod) - 1;
    const mine = me.slot(od, op);
    if (!mine.className) return { success: false, message: `您在 週${origDay}第${origPeriod}節 查無課程，無法調出。` };
    // [需求#3] 社團週：自己的社團不能調；對方的社團時段也不列入（有給日期才判斷得出是哪一週）
    const base = parseDate_(dateStr);
    const dayDate = (d) => { if (!base) return null; const x = mondayOf_(base); x.setDate(x.getDate() + d); return x; };
    const blocked = (name, d, p) => !!base && isClubNoSub_(name, dayDate(d), p + 1);
    if (examInfo_(dayDate(od))) return { success: false, message: examBlockMsg_(examInfo_(dayDate(od))) };
    if (blocked(me.name, od, op)) return { success: false, message: clubNoSwapMsg_() };
    // [需求#12] 已調代課（含申請中）的格子：自己的不能調；候選也排除
    const lidx = base ? lockIdx_() : {};
    const locked = (name, d, p) => !!base && !!lockFind_(lidx, name, dayDate(d), p + 1);
    if (locked(me.name, od, op)) return { success: false, message: lockMsg_() };
    const out = [];
    for (let d = 0; d < 5; d++) for (let p = 0; p < 8; p++) {
      if (d === od && p === op) continue;
      if (me.slot(d, p).course) continue;
      tt.teachers.forEach(t => {
        if (t.name === me.name) return;
        const s = t.slot(d, p);
        if (s.className !== mine.className) return;
        if (t.slot(od, op).course) return;
        if (examInfo_(dayDate(d)) || examInfo_(dayDate(od))) return;
        if (blocked(t.name, d, p)) return;
        if (locked(t.name, d, p) || locked(me.name, d, p) || locked(t.name, od, op)) return;
        out.push({ name: t.name, swapDay: d + 1, swapPeriod: p + 1, subject: s.course, message: `週${'一二三四五'[d]} 第${p + 1}節` });
      });
    }
    return { success: true, myInfo: { name: me.name, class: mine.className, subject: mine.course }, results: out };
  };
  L.getTriangleCandidates = async function (targetClass, teacherA, dateA, periodA, teacherB, dateB, periodB) {
    await Store.load(['教師課表', '系統設定', '週次設定', '段考日'].concat(LOCK_LOAD_));
    if (examInfo_(dateA) || examInfo_(dateB)) return { success: false, message: examBlockMsg_(examInfo_(dateA) || examInfo_(dateB)), candidates: [] };
    if (isClubNoSub_(teacherA, dateA, periodA) || isClubNoSub_(teacherB, dateB, periodB)) return { success: false, message: clubNoSwapMsg_(), candidates: [] };   // [需求#3]
    const lidx = lockIdx_();   // [需求#12]
    if (lockFind_(lidx, teacherA, dateA, periodA) || lockFind_(lidx, teacherB, dateB, periodB)) return { success: false, message: lockMsg_(), candidates: [] };
    const tt = loadTimetable_();
    const busy = new Set(), classSchedule = [];
    const tc = S(targetClass);
    tt.teachers.forEach(t => { for (let d = 0; d < 5; d++) for (let p = 0; p < 8; p++) {
      const s = t.slot(d, p); if (!s.course && !s.className) continue;
      busy.add(`${t.name}_${d + 1}_${p + 1}`);
      if (s.className && (s.className.includes(tc) || tc.includes(s.className))) classSchedule.push({ teacher: t.name, day: d + 1, period: p + 1, course: s.course });
    } });
    const dayOf = (x) => { const d = parseDate_(x); const n = d.getDay(); return n === 0 ? 7 : n; };
    const dA = dayOf(dateA), pA = parseInt(periodA);
    const base = parseDate_(dateA);
    const cands = [];
    classSchedule.forEach(it => {
      if (it.teacher === teacherA || it.teacher === teacherB) return;
      if (busy.has(`${teacherB}_${it.day}_${it.period}`) || busy.has(`${it.teacher}_${dA}_${pA}`)) return;
      const dc = new Date(base); dc.setDate(dc.getDate() + it.day - dA);
      if (examInfo_(dc)) return;
      if (isClubNoSub_(it.teacher, dc, it.period)) return;   // [需求#3] 社團時段不列入
      if (lockFind_(lidx, it.teacher, dc, it.period) || lockFind_(lidx, it.teacher, dateA, pA) || lockFind_(lidx, teacherB, dc, it.period)) return;   // [需求#12]
      cands.push({ teacherC: it.teacher, dateC: ymd_(dc), dayC: it.day, periodC: it.period, courseC: it.course });
    });
    return { success: true, candidates: cands };
  };

  // =====================================================================
  // 列印（通知單）
  // =====================================================================
  function subRowForPrint_(r) {
    const sp = r.v('selfPay');
    return { serial: r.d('serial'), date: cellSubDate_(r, 'date'), period: r.d('period'), className: r.d('cls'), course: r.d('course'), attr: r.d('attr'),
      isSelfPay: isTrue_(sp), fundType: r.d('fundType') && r.d('fundType') !== '' && S(r.d('status')) !== '未審核' ? r.d('fundType') : classifyFund_(r.d('attr'), sp) };
  }
  // 供 templates.js 的 getSubPrintContent() 使用（依標題讀取）
  window._loadSubDataFromSheet = function (serial) {
    const base = String(serial).split('-')[0];
    for (const n of [SUB_APP, SUB_REC]) {
      const t = openTable_(n); if (!t) continue;
      const rows = t.rows().filter(r => r.d('serial').startsWith(base));
      if (!rows.length) continue;
      const f = rows[0];
      const head = { applicant: f.d('applicant'), origTeacher: f.d('orig'), subTeacher: f.d('sub'), type: f.d('leaveType'), reason: f.d('leaveType') };
      if (rows.length === 1) return Object.assign(head, subRowForPrint_(f));
      head.reason = [...new Set(rows.map(r => S(r.d('leaveType'))).filter(Boolean))].join('、') || head.reason;   // 合併後各節假別可能不同
      return Object.assign(head, { serial: base, items: rows.map(subRowForPrint_) });
    }
    return null;
  };
  window._loadSwapInfoForPrint = function (serial) {
    for (const n of [SWAP_APP, SWAP_REC]) {
      const t = openTable_(n); if (!t) continue;
      const r = t.findBySerial(serial); if (!r) continue;
      return { Serial: r.d('serial'), ApplyDate: r.d('applyTime'), Applicant: r.d('applicant'), Teacher: r.d('teacherA'), SwapTeacher: r.d('teacherB'),
        OrigDateStr: cellYmd_(r, 'dateA'), OrigPeriodStr: r.d('periodA'), OrigClassName: r.d('classA'), OrigCourseName: r.d('courseA'),
        NewDateStr: cellYmd_(r, 'dateB'), NewPeriodStr: r.d('periodB'), NewClassName: r.d('classB'), NewCourseName: r.d('courseB'), Reason: r.d('note') };
    }
    return null;
  };
  L.getSubPrintContent = async function (input, mode) { await Store.load([SUB_APP, SUB_REC, '系統設定']); return getSubPrintContent(input, mode || 'single'); };
  L.getPrintContentSwap = async function (serial) { await Store.load([SWAP_APP, SWAP_REC, '系統設定']); return getPrintContentSwap(serial); };

  // =====================================================================
  // 管理端：調課審核
  // =====================================================================
  L.getPendingSwaps = async function () {
    await Store.load([SWAP_APP], { force: true });
    const t = openTable_(SWAP_APP); if (!t) return [];
    t.need('serial', 'status');
    return t.rows().filter(r => r.d('archive').toUpperCase() !== 'TRUE').map(r => ({
      serial: r.d('serial'), applyDate: fmtShort(r.v('applyTime')) || r.d('applyTime'), applicant: r.d('applicant'), status: r.d('status'), rejectReason: r.d('rejectReason'),
      teacherA: r.d('teacherA'), teacherB: r.d('teacherB'),
      sentApp: r.d('mailApp').toUpperCase() === 'TRUE', sentTeaA: r.d('mailA').toUpperCase() === 'TRUE', sentTeaB: r.d('mailB').toUpperCase() === 'TRUE', isMailed: false,
      dateA: cellDate_(r, 'dateA'), periodA: r.d('periodA'), infoA: `${r.d('classA')} ${r.d('courseA')}`, dayA: r.d('dayA'),
      dateB: cellDate_(r, 'dateB'), periodB: r.d('periodB'), infoB: `${r.d('classB')} ${r.d('courseB')}`, dayB: r.d('dayB'), note: r.d('note') }));
  };
  L.processSwapAudit = async function (serial, action, reason) {
    await Store.load([SWAP_APP], { force: true });
    const t = openTable_(SWAP_APP); const r = t.findBySerial(serial);
    if (!r) return { success: false, message: '找不到單號：' + serial };
    if (action === 'pass') {
      t.set(r, 'status', '審核通過'); t.set(r, 'passChk', true); t.set(r, 'rejectChk', false); t.set(r, 'rejectReason', '', { optional: true });
      [['mailApp', 'mailAppName', 'applicant'], ['mailA', 'mailAName', 'teacherA'], ['mailB', 'mailBName', 'teacherB']].forEach(([m, n, who]) => {
        t.set(r, m, false, { optional: true, noExpect: true }); t.set(r, n, r.d(who), { optional: true, noExpect: true }); });
    } else if (action === 'reject') {
      t.set(r, 'status', '審核未過'); t.set(r, 'passChk', false); t.set(r, 'rejectChk', true); if (reason) t.set(r, 'rejectReason', reason, { optional: true });
      t.set(r, 'mailApp', false, { optional: true, noExpect: true }); t.set(r, 'mailAppName', r.d('applicant'), { optional: true, noExpect: true });
      ['mailA', 'mailAName', 'mailB', 'mailBName'].forEach(k => t.set(r, k, '', { optional: true, noExpect: true }));
    } else return { success: false, message: '未知操作' };
    t.set(r, 'archive', false, { optional: true, noExpect: true });
    await Store.commit();
    return { success: true, message: `單號 ${serial} ${action === 'pass' ? '已通過' : '已退件'}` };
  };

  // ---- 寄信共用：名冊 / 送出 / 標記 ----
  function directory_() {
    const t = openTable_('教師email'); const dir = {};
    if (!t) return dir;
    t.rows().forEach(r => {
      const n = S(r.v('tname')); if (!n) return;
      const e = S(r.v('email'));
      if (dir[n]) { dir[n].status = 'duplicate'; dir[n].email = ''; }
      else dir[n] = { email: e, status: e.includes('@') ? 'ok' : 'no_email' };
    });
    return dir;
  }
  function checkRecipient_(dir, name, errs) {
    const ti = dir[name];
    if (!ti) { errs.push(`❌ ${name}：名單中查無此人`); return null; }
    if (ti.status === 'duplicate') { errs.push(`⚠️ ${name}：系統有同名資料，拒絕寄送`); return null; }
    if (ti.status === 'no_email' || !ti.email) { errs.push(`❌ ${name}：無 Email 資料`); return null; }
    return ti.email;
  }
  async function sendAll_(msgs) {
    if (!msgs.length) return [];
    const res = await window.DaidiaoApi.call('mail', { messages: msgs.map(m => ({ to: m.to, subject: m.subject, htmlBody: m.htmlBody, inlineImages: (m.inlineImages || []).map(im => ({ cid: im.cid, name: im.name, mimeType: im.mimeType, data: im.data })) })) });
    return res;
  }

  L.sendSwapEmail = async function (serial, targetType) {
    const typeStr = S(targetType);
    await Store.load([SWAP_APP, SWAP_REC, '教師email', '系統設定'], { force: true });
    const t = openTable_(SWAP_APP); const r = t.findBySerial(serial);
    if (!r) return { success: false, message: '找不到此單號' };
    const g = (k) => r.d(k).trim();
    const info = { serial, applicant: g('applicant'), teacher: g('teacherA'), swapTeacher: g('teacherB'), teacherA: g('teacherA'), teacherB: g('teacherB'),
      status: g('status'), rejectReason: g('rejectReason'),
      origDate: cellYmd_(r, 'dateA'), origDay: g('dayA'), origPeriod: g('periodA'), origClass: g('classA'), origCourse: g('courseA'),
      dateA: cellYmd_(r, 'dateA'), dayA: g('dayA'), periodA: g('periodA'),
      targetDate: cellYmd_(r, 'dateB'), targetDay: g('dayB'), targetPeriod: g('periodB'), targetClass: g('classB'), targetCourse: g('courseB'),
      dateB: cellYmd_(r, 'dateB'), dayB: g('dayB'), periodB: g('periodB') };
    const noteVal = g('note');
    const raw = [];
    if (typeStr === 'mail_applicant' || typeStr === 'mail_all') raw.push({ name: info.applicant, mark: ['mailApp', 'mailAppName'], role: '申請人',
      msgData: { date: info.targetDate, day: info.targetDay, period: info.targetPeriod, className: info.targetClass, course: info.origCourse, origDate: info.origDate, origDay: info.origDay, origPeriod: info.origPeriod, origClass: info.origClass, origCourse: info.origCourse, counterpart: info.applicant === info.swapTeacher ? info.teacher : info.swapTeacher, note: noteVal, serial } });
    if (typeStr === 'mail_teacher' || typeStr === 'mail_all') raw.push({ name: info.teacher, mark: ['mailA', 'mailAName'], role: '調課教師',
      msgData: { date: info.targetDate, day: info.targetDay, period: info.targetPeriod, className: info.targetClass, course: info.origCourse, origDate: info.origDate, origDay: info.origDay, origPeriod: info.origPeriod, origClass: info.origClass, origCourse: info.origCourse, counterpart: info.swapTeacher, note: noteVal, serial } });
    if (typeStr === 'mail_swap_teacher' || typeStr === 'mail_all') raw.push({ name: info.swapTeacher, mark: ['mailB', 'mailBName'], role: '被調課教師',
      msgData: { date: info.origDate, day: info.origDay, period: info.origPeriod, className: info.origClass, course: info.targetCourse, origDate: info.targetDate, origDay: info.targetDay, origPeriod: info.targetPeriod, origClass: info.targetClass, origCourse: info.targetCourse, counterpart: info.teacher, note: noteVal, serial } });
    if (!raw.length) return { success: false, message: `無寄送對象 (${typeStr})` };
    const contact = contactInfo_(), dir = directory_();
    const byName = {};
    raw.forEach(k => { if (!k.name) return; (byName[k.name] = byName[k.name] || { roles: [], marks: [], data: {} }); byName[k.name].roles.push(k.role); byName[k.name].marks.push(k.mark); byName[k.name].data[k.role] = k.msgData; });
    const errs = [], msgs = [];
    const btn = `<a href="${contact.url}" target="_blank" style="display:inline-block; background-color:#3498db; color:#fff; padding:10px 20px; text-decoration:none; border-radius:5px;">👉 前往系統</a>`;
    // [需求#11] 審核通過：每位老師只收到自己那一聯「某某老師留存」的圖檔（貼在信件下方，不再附 PDF）
    const printHtml = info.status === '審核通過' ? getPrintContentSwap(serial) : '';
    for (const name in byName) {
      const task = byName[name];
      const email = checkRecipient_(dir, name, errs); if (!email) continue;
      let pr = '申請人', md = task.data['申請人'];
      if (task.roles.includes('調課教師')) { pr = '調課教師'; md = task.data['調課教師']; } else if (task.roles.includes('被調課教師')) { pr = '被調課教師'; md = task.data['被調課教師']; }
      let subject, html;
      if (isRejectStatus_(info.status)) {
        if (!info.rejectReason) { errs.push(`單號 ${serial} 缺少退件原因`); continue; }
        subject = `【教學組通知】調課申請退件 (單號：${serial})`; html = generateRejectSwapBody(name, info, contact);
      } else if (info.status === '審核通過') {
        subject = `【教學組通知】調課申請已通過 (單號：${serial})`;
        html = (pr === '申請人' && name !== info.teacherA && name !== info.teacherB) ? generateSwapPassAppBody(name, info, contact, btn) : generatePassSwapBody(name, info, md, contact);
      } else { errs.push(`狀態異常：${info.status}`); continue; }
      const imgs = printHtml ? await renderTeacherSlips_(printHtml, name, 'slip') : [];
      msgs.push({ to: email, subject, htmlBody: appendSlipImages_(html, name, imgs), inlineImages: imgs, name, task });
    }
    const res = await sendAll_(msgs);
    let ok = 0; const roles = [];
    res.forEach((x, i) => {
      const m = msgs[i];
      if (!x.ok) { errs.push(`❌ 寄給 ${m.name} 失敗: ${x.error}`); return; }
      ok++; roles.push(...m.task.roles);
      m.task.marks.forEach(([mk, nk]) => { t.set(r, mk, true, { optional: true, noExpect: true }); t.set(r, nk, m.name, { optional: true, noExpect: true }); });
    });
    await Store.commit();
    let msg = `✅ 成功寄出：${ok} 封`;
    if (errs.length) msg += `\n\n⚠️ 部分失敗/未寄出：\n` + errs.join('\n');
    else if (ok) msg += ` (涵蓋角色：${[...new Set(roles)].join('、')})`;
    return { success: true, message: msg };
  };
  L.doSwapArchive = async function (serial) {
    try { await Store.commit([{ op: 'move', from: SWAP_APP, to: SWAP_REC, key: { serial: S(serial) }, note: '審核頁封存' }]); }
    catch (e) { return { success: false, message: e.message }; }
    return { success: true, message: '封存成功！' };
  };

  // =====================================================================
  // 管理端：代課審核
  // =====================================================================
  L.getPendingSubs = async function () {
    await Store.load([SUB_APP, '系統設定'], { force: true });
    const t = openTable_(SUB_APP); if (!t) return [];
    t.need('serial', 'status');
    const map = {};
    t.rows().forEach(r => {
      if (r.d('archive').toUpperCase() === 'TRUE') return;
      const full = r.d('serial'), base = full.split('-')[0];
      if (!map[base]) map[base] = { baseSerial: base, applyDate: r.d('applyTime'), applicant: r.d('applicant'), origTeacher: r.d('orig'), subTeacher: r.d('sub'),
        leaveType: r.d('leaveType'), note: r.d('note'), status: S(r.d('status')), failReason: r.d('rejectReason'),
        sentApp: r.d('mailApp') === 'TRUE', sentOrig: r.d('mailOrig') === 'TRUE', sentSub: r.d('mailSub') === 'TRUE',
        fundRequested: false, docNo: r.d('docNo'), docFile: r.d('docFile'), docConfirm: isTrue_(r.v('docConfirm')), items: [] };
      if (r.d('docNo') || r.d('docFile') || isTrue_(r.v('docConfirm'))) map[base].fundRequested = true;   // 申請人附了公文
      const transfer = isTransferAttr_(r.d('attr'));
      // [需求#7] publicLabel：若審核選「公費」時會顯示的經費別（唯讀資訊）
      map[base].items.push({ serial: full, date: cellSubDate_(r, 'date'), period: r.d('period'), className: r.d('cls'), course: r.d('course'), attr: r.d('attr'),
        isSelfPay: r.d('selfPay') === 'TRUE', isTransfer: transfer, publicLabel: transfer ? '學校移撥' : '公費派代', fundType: r.d('fundType') });
    });
    Object.values(map).forEach(g => g.items.sort((x, y) => String(x.serial).localeCompare(String(y.serial), undefined, { numeric: true })));   // [需求#13] 合併後依新流水號（日期序）顯示
    return Object.values(map).sort((a, b) => new Date(b.applyDate) - new Date(a.applyDate));
  };
  L.processBatchSubAudit = async function (a) {
    await Store.load([SUB_APP, '系統設定'], { force: true });
    const t = openTable_(SUB_APP);
    const list = a.selfPaySerials || [];
    const rows = t.rows().filter(r => r.d('serial').split('-')[0] === a.baseSerial);
    if (!rows.length) return { success: false, message: '找不到單號資料' };
    rows.forEach(r => {
      if (a.action === 'pass') {
        const self = list.includes(r.d('serial'));          // [需求#7] 審核只選「自付 / 公費」
        const fund = classifyFund_(r.d('attr'), self);       // 經費別標示：自付 / 學校移撥 / 公費派代（只用於顯示）
        t.set(r, 'status', '審核通過'); t.set(r, 'passChk', true); t.set(r, 'rejectChk', false); t.set(r, 'rejectReason', '', { optional: true });
        t.set(r, 'selfPay', self, { optional: true }); t.set(r, 'fundType', fund, { optional: true });
      } else if (a.action === 'reject') {
        t.set(r, 'status', '審核未過'); t.set(r, 'passChk', false); t.set(r, 'rejectChk', true); t.set(r, 'rejectReason', a.reason || '', { optional: true });
        t.set(r, 'selfPay', '', { optional: true });
      } else throw new Error('未知操作');
      ['mailApp', 'mailOrig', 'mailSub', 'archive'].forEach(k => t.set(r, k, false, { optional: true, noExpect: true }));
    });
    await Store.commit();
    let msg = `主單號 ${a.baseSerial} (共 ${rows.length} 筆) ${a.action === 'pass' ? '已通過' : '已退件'}`;
    return { success: true, message: msg };
  };
  function subMailItems_(rows, role, status) {
    return rows.map(r => {
      const it = subRowForPrint_(r);
      const d = { serial: r.d('serial'), date: cellSubDate_(r, 'date'), period: r.d('period'), className: r.d('cls'), course: r.d('course'), origTeacher: r.d('orig'), subTeacher: r.d('sub'), note: r.d('note'), type: r.d('leaveType'), leaveType: r.d('leaveType') };
      let calUrl = '';
      if (status.includes('審核通過')) { if (role === '代課師') calUrl = _createCalendarLink(d); else if (role === '原授課') calUrl = _createOriginalTeacherCalendarLink(d); }
      return { date: d.date, period: d.period, className: d.className, course: d.course, attr: it.attr, isSelfPay: it.isSelfPay, fundType: it.fundType, calUrl };
    });
  }
  L.sendSubEmail = async function (partialSerial, targetType) {
    const base = S(partialSerial).split('-')[0];
    if (!base) return { success: false, message: '無效的單號' };
    await Store.load([SUB_APP, SUB_REC, '教師email', '系統設定'], { force: true });
    const t = openTable_(SUB_APP);
    const rows = t.rows().filter(r => r.d('serial').startsWith(base));
    if (!rows.length) return { success: false, message: '找不到單號資料' };
    const f = rows[0];
    const main = { serial: base, applicant: f.d('applicant'), origTeacher: f.d('orig'), subTeacher: f.d('sub'), type: rows.map(r => r.d('leaveType')).find(Boolean) || '', note: f.d('note'), failReason: f.d('rejectReason') };
    const status = f.d('status');
    const tasks = {};
    const add = (name, role, keys) => { if (!name) return; (tasks[name] = tasks[name] || { roles: [], marks: [] }); tasks[name].roles.push(role); tasks[name].marks.push(keys); };
    if (targetType === 'mail_all' || targetType === 'mail_applicant') add(main.applicant, '申請人', ['mailApp', 'mailAppName']);
    if (targetType === 'mail_all' || targetType === 'mail_orig') add(main.origTeacher, '原授課', ['mailOrig', 'mailOrigName']);
    if (targetType === 'mail_all' || targetType === 'mail_sub') add(main.subTeacher, '代課師', ['mailSub', 'mailSubName']);
    if (!Object.keys(tasks).length) return { success: false, message: '無寄送對象' };
    const contact = contactInfo_(), dir = directory_(), errs = [], msgs = [];
    const btn = `<a href="${contact.url}" target="_blank" style="display:inline-block; background-color:#3498db; color:#fff; padding:10px 20px; text-decoration:none; border-radius:5px;">👉 前往系統</a>`;
    const printHtml = status.includes('審核通過') ? getSubPrintContent(base, 'batch') : '';   // [需求#11] 每位老師只貼自己的留存聯圖檔
    for (const name in tasks) {
      const task = tasks[name];
      const email = checkRecipient_(dir, name, errs); if (!email) continue;
      const pr = task.roles.includes('代課師') ? '代課師' : task.roles.includes('原授課') ? '原授課' : '申請人';
      const items = subMailItems_(rows, pr, status);
      let subject, html;
      if (status.includes('審核通過')) { subject = `【教學組通知】代課安排確認 (單號：${base})`; html = pr === '申請人' ? generateSubPassAppBody(name, main, contact, btn, items) : generateBluePassBody(name, main, contact, btn, items); }
      else { subject = `【教學組通知】代課申請退件 (單號：${base})`; html = generateBlueRejectBody(name, main, contact, btn, items); }
      const imgs = printHtml ? await renderTeacherSlips_(printHtml, name, 'slip') : [];
      msgs.push({ to: email, subject, htmlBody: appendSlipImages_(html, name, imgs), inlineImages: imgs, name, task });
    }
    const res = await sendAll_(msgs);
    let ok = 0;
    res.forEach((x, i) => {
      const m = msgs[i];
      if (!x.ok) { errs.push(`❌ ${m.name}：寄送失敗 (${x.error})`); return; }
      ok++;
      rows.forEach(r => m.task.marks.forEach(([mk, nk]) => { t.set(r, mk, true, { optional: true, noExpect: true }); t.set(r, nk, m.name, { optional: true, noExpect: true }); }));
    });
    await Store.commit();
    let msg = `✅ 成功寄出：${ok} 封`;
    if (errs.length) msg += `\n\n⚠️ 部分失敗/未寄出：\n` + errs.join('\n');
    return { success: true, message: msg };
  };
  L.doSubArchive = async function (serial) {
    const base = S(serial).split('-')[0];
    let n;
    try { n = (await Store.commit([{ op: 'move', from: SUB_APP, to: SUB_REC, key: { serial: { prefix: base } }, many: true, note: '審核頁封存' }]))[0].count; }
    catch (e) { return { success: false, message: e.message }; }
    return { success: true, message: `成功封存 ${n} 筆代課資料！` };
  };

  // =====================================================================
  // =====================================================================
  // 批量封存（只封存呼叫端勾選的已審核單；未審核不處理）
  // =====================================================================
  function baseSerial_(s) { return S(s).split('-')[0]; }
  function tablePair_(kind) { return kind === 'swap' ? [SWAP_APP, SWAP_REC] : [SUB_APP, SUB_REC]; }
  function collectBulkUnits_(kind) {
    const t = openTable_(kind === 'swap' ? SWAP_APP : SUB_APP); if (!t) return [];
    const units = [];
    if (kind === 'swap') {
      t.rows().forEach(r => {
        if (r.d('archive').toUpperCase() === 'TRUE') return;
        units.push({ serial: r.d('serial'), status: S(r.d('status')) || '未審核' });
      });
    } else {
      const map = {};
      t.rows().forEach(r => {
        if (r.d('archive').toUpperCase() === 'TRUE') return;
        const base = baseSerial_(r.d('serial'));
        if (!map[base]) map[base] = { serial: base, status: S(r.d('status')) || '未審核' };
        map[base].status = S(r.d('status')) || map[base].status;
      });
      Object.values(map).forEach(u => units.push(u));
    }
    return units;
  }
  L.bulkArchive = async function (kind, opts) {
    opts = opts || {};
    await Store.load(tablePair_(kind), { force: true });
    const units = collectBulkUnits_(kind);
    const byId = {};
    units.forEach(u => { byId[u.serial] = u; byId[baseSerial_(u.serial)] = u; });
    const serials = Array.isArray(opts.serials) ? opts.serials.map(S).filter(Boolean) : [];
    const okSerials = [];
    const errs = [];
    serials.forEach(s => {
      const u = byId[s] || byId[baseSerial_(s)];
      if (!u || (!isPassStatus_(u.status) && !isRejectStatus_(u.status))) errs.push(s + '：未審核或找不到，已略過');
      else if (!okSerials.includes(u.serial)) okSerials.push(u.serial);
    });
    let n = 0;
    for (const serial of okSerials) {
      const r = kind === 'swap' ? await L.doSwapArchive(serial) : await L.doSubArchive(serial);
      if (r && r.success) n++;
      else errs.push((serial) + '：' + (r && r.message ? r.message : '失敗'));
    }
    return {
      success: errs.length === 0, archived: n, match: okSerials.length,
      message: n ? ('已封存 ' + n + ' 筆') : '沒有符合條件的單',
      errors: errs
    };
  };

  L.getSchoolPayStats = async function (startStr, endStr) {
    await Store.load([SUB_APP, SUB_REC, '系統設定']);
    const [s, e] = range_({ start: startStr, end: endStr || startStr });
    // [需求#8] 統計只分「公費 / 自付」：自付不計；公費一律依設定鐘點費計算。經費別標示（學校移撥/公費派代）只附在明細上供確認，不影響金額。
    const list = [], summary = { '公費': { count: 0, amount: 0 } }, labels = { '公費派代': 0, '學校移撥': 0 };
    [SUB_APP, SUB_REC].forEach(n => {
      const t = openTable_(n); if (!t) return;
      t.rows().forEach(r => {
        if (S(r.d('status')) !== '審核通過') return;
        const fund = r.d('fundType') || classifyFund_(r.d('attr'), r.v('selfPay'));
        if (fund === '自付') return;
        const d = parseDate_(r.v('date')); if (!inRange_(d, s, e)) return;
        const amount = payForPeriod_(r.d('period'));   // [需求#8]
        summary['公費'].count++; summary['公費'].amount += amount; labels[fund] = (labels[fund] || 0) + 1;
        list.push({ serial: r.d('serial'), archiveDate: r.d('archiveTime'), date: cellDate_(r, 'date') || ymd_(d).replace(/-/g, '/'), sortDate: d.getTime(), period: r.d('period'), className: r.d('cls'),
          course: r.d('course'), attr: r.d('attr'), origTeacher: r.d('orig'), subTeacher: r.d('sub'), amount, fundType: fund, leaveType: r.d('leaveType'), note: r.d('note'), source: n, status: S(r.d('status')), archived: n === SUB_REC, paidMark: t.has('paidMark') && isTrue_(r.v('paidMark')) });
      });
    });
    list.sort((a, b) => { const ta = a.archiveDate ? new Date(a.archiveDate).getTime() : 0, tb = b.archiveDate ? new Date(b.archiveDate).getTime() : 0; return ta !== tb ? tb - ta : b.serial.localeCompare(a.serial); });
    return { success: true, data: list, summary, labels, rates: payRates_() };
  };
  L.setSubPaidMark = async function (serial, flag) {
    const s = S(serial);
    if (!s) throw new Error('缺少流水號');
    const on = !!flag && flag !== 'false' && flag !== 0 && flag !== '0';
    await Store.load([SUB_APP, SUB_REC], { force: true });
    let table = '';
    for (const n of [SUB_REC, SUB_APP]) {
      const t = openTable_(n);
      if (t && t.findBySerial(s)) { table = n; break; }
    }
    if (!table) throw new Error('找不到代課單號：' + s);
    if (!openTable_(table).has('paidMark')) throw new Error('找不到欄位標題：已登錄');
    await Store.commit([{ op: 'setSubPaidMark', table, serial: s, flag: on }]);
    return { success: true, serial: s, flag: on, table, message: on ? '已標記為已登錄' : '已取消已登錄標記' };
  };
  L.getAdminQueryRecords = async function (p) {
    await Store.load([SUB_APP, SUB_REC, SWAP_APP, SWAP_REC, '系統設定']);
    const [s, e] = range_(p);
    const who = S(p.teacherName);
    const allDates = !!(p && p.allDates);
    const normClass_ = (v) => S(v).replace(/班$/, '').trim();
    const classHit_ = (v, q) => { const c = normClass_(v), k = normClass_(q); return !!(c && k && c === k); };
    const teacherHit_ = (v, q) => { const n = S(v); return !!(n && q && n.includes(q)); };
    const kwHit_ = (r, kind) => {
      if (!who) return true;
      const teachers = kind === 'swap'
        ? [r.d('applicant'), r.v('applicant'), r.d('teacherA'), r.d('teacherB')]
        : [r.d('applicant'), r.v('applicant'), r.d('orig'), r.d('sub')];
      const classes = kind === 'swap' ? [r.d('classA'), r.d('classB')] : [r.d('cls')];
      return teachers.some(v => teacherHit_(v, who)) || classes.some(v => classHit_(v, who));
    };
    const res = { subs: [], swaps: [] };
    [SUB_APP, SUB_REC].forEach(n => { const t = openTable_(n); if (!t) return; t.rows().forEach(r => {
      if (!kwHit_(r, 'sub')) return;
      if (!allDates && !inRange_(parseDate_(r.v('date')), s, e)) return;
      res.subs.push(Object.assign(subItem_(r, n), { source: n }));
    }); });
    [SWAP_APP, SWAP_REC].forEach(n => { const t = openTable_(n); if (!t) return; t.rows().forEach(r => {
      if (!kwHit_(r, 'swap')) return;
      if (!allDates && !inRange_(parseDate_(r.v('dateA')), s, e) && !inRange_(parseDate_(r.v('dateB')), s, e)) return;
      res.swaps.push(swapItem_(r, n));
    }); });
    const bySerial = (a, b) => a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0;
    res.subs.sort(bySerial); res.swaps.sort(bySerial);
    return res;
  };

  // =====================================================================
  // [需求#1] 管理員直接修改申請單（含修改紀錄）
  // =====================================================================
  const EDIT_LOCKED_ = ['serial', 'applyTime', 'paidMark'];
  L.getEditableRecord = async function (serial) {
    await Store.load([SWAP_APP, SUB_APP, SWAP_REC, SUB_REC], { force: true });
    for (const n of [SWAP_APP, SUB_APP, SWAP_REC, SUB_REC]) {
      const t = openTable_(n); if (!t) continue;
      const r = t.findBySerial(serial); if (!r) continue;
      const locked = EDIT_LOCKED_.map(k => t.col(k)).filter(c => c >= 0);
      return { table: n, serial: r.d('serial'), fields: t.headers.map((h, i) => ({ header: h, value: r.disp[i], locked: !h || locked.includes(i), isBool: r.raw[i] === true || r.raw[i] === false })).filter(f => f.header && f.header !== '已登錄') };
    }
    return null;
  };
  L.updateApplication = async function (table, serial, changes, original) {
    if (![SWAP_APP, SUB_APP, SWAP_REC, SUB_REC].includes(table)) throw new Error('不支援的工作表');
    const set = {}, expect = {};
    Object.keys(changes || {}).forEach(h => { set[h] = changes[h]; expect[h] = (original || {})[h]; });
    delete set.paidMark; delete set['已登錄']; delete expect.paidMark; delete expect['已登錄'];
    if (!Object.keys(set).length) return { success: false, message: '沒有任何變更' };
    await Store.load(['段考日']);
    const DATE_HDR = new Set(['原日期', '被調日期', '調日期', '日期']);
    Object.keys(set).forEach(h => {
      if (!DATE_HDR.has(h)) return;
      const a = parseDate_((original || {})[h]), b = parseDate_(set[h]);
      if (a && b && ymd_(a) === ymd_(b)) return;
      checkExamDaysFront_([set[h]]);
    });
    const res = await Store.commit([{ op: 'update', table, key: { serial }, set, expect, note: '管理員編輯' }]);
    const warn = (res && res[0] && res[0].warnings) || [];   // [需求#12] 改到已調代課的格子：管理員可以存，但提醒
    return { success: true, warnings: warn, message: `已更新 ${serial}：${Object.keys(set).join('、')}` + (warn.length ? `\n⚠️ 注意：這些格子已經有其他調代課（仍已儲存，請自行確認）：${warn.join('；')}` : '') };
  };
  L.getEditLog = async function (serial) {
    await Store.load(['修改紀錄'], { force: true });
    const t = openTable_('修改紀錄'); if (!t) return [];
    return t.rows().filter(r => !serial || r.d('serial').startsWith(String(serial).split('-')[0])).map(r => ({
      time: r.d('logTime'), user: r.d('logUser'), sheet: r.d('logSheet'), serial: r.d('serial'), field: r.d('logField'), oldVal: r.d('logOld'), newVal: r.d('logNew'), note: r.d('note') })).reverse();
  };
  const AUDIT_EDIT_KEYS_ = ['teacherA', 'dateA', 'dayA', 'periodA', 'classA', 'courseA', 'teacherB', 'dateB', 'dayB', 'periodB', 'classB', 'courseB', 'note', 'orig', 'sub', 'leaveType', 'date', 'period', 'cls', 'course', 'attr', 'docConfirm'];
  function canonEditKey_(fieldHeader) {
    const h = S(fieldHeader);
    for (const k of AUDIT_EDIT_KEYS_) {
      if ((FIELD_ALIASES_[k] || []).includes(h)) return k;
    }
    return '';
  }
  L.getAuditEditDiffs = async function () {
    await Store.load(['修改紀錄'], { force: true });
    const t = openTable_('修改紀錄');
    const raw = {};
    if (!t) return raw;
    t.rows().forEach(r => {
      const serial = S(r.d('serial')), field = S(r.d('logField'));
      const key = canonEditKey_(field);
      if (!serial || !key) return;
      const oldVal = S(r.d('logOld')), newVal = S(r.d('logNew'));
      const put = (id) => {
        raw[id] = raw[id] || {};
        if (!raw[id][key]) raw[id][key] = { firstOld: oldVal, newVal, label: field };
        else raw[id][key].newVal = newVal;
      };
      put(serial);
      const base = serial.split('-')[0];
      if (base !== serial && ['orig', 'sub', 'leaveType', 'note', 'docConfirm'].includes(key)) put(base);
    });
    const out = {};
    Object.keys(raw).forEach(id => {
      const m = {};
      Object.keys(raw[id]).forEach(k => {
        const e = raw[id][k];
        if (e.firstOld !== e.newVal) m[k] = { oldVal: e.firstOld, newVal: e.newVal, label: e.label };
      });
      if (Object.keys(m).length) out[id] = m;
    });
    return out;
  };

  function fmtPeriod_(v) {
    const n = periodNum_(v);
    return (n >= 1 && n <= 8) ? `第${n}節` : S(v);
  }
  L.lookupCourseSlot = async function (teacher, dateStr, periodStr) {
    await Store.load(['教師課表', '系統設定', '週次設定']);
    const t = loadTimetable_().find(teacher);
    const d = parseDate_(dateStr), p = periodNum_(periodStr) - 1;
    if (!t || !d || d.getDay() < 1 || d.getDay() > 5 || p < 0 || p > 7) return { found: false };
    const slot = t.slot(d.getDay() - 1, p);
    let course = S(slot.course);
    if (slot.club) {
      const wt = weekTypeOf_(d);
      if (wt) course = wt;
    }
    return { found: !!(course || slot.className), course, className: S(slot.className), attr: S(slot.attr) };
  };
  L.getAuditEditData = async function (kind, serial) {
    const tbls = kind === 'swap' ? [SWAP_APP, SWAP_REC] : [SUB_APP, SUB_REC];
    await Store.load(['教師課表', '系統設定', '修改紀錄', ...tbls], { force: true });
    const diffs = await L.getAuditEditDiffs();
    const teachers = loadTimetable_().teachers.map(t => t.name);
    const leaveTypes = cfgList_('leaveTypes') || [];
    if (kind === 'swap') {
      let r = null;
      for (const tn of tbls) {
        const t = openTable_(tn);
        if (t) { r = t.findBySerial(serial); if (r) break; }
      }
      if (!r) throw new Error('找不到調課單號：' + serial);
      const data = {
        teacherA: S(r.d('teacherA')),
        dateA: cellYmd_(r, 'dateA') || S(r.d('dateA')),
        dayA: S(r.d('dayA')),
        periodA: fmtPeriod_(r.d('periodA')),
        classA: S(r.d('classA')),
        courseA: S(r.d('courseA')),
        teacherB: S(r.d('teacherB')),
        dateB: cellYmd_(r, 'dateB') || S(r.d('dateB')),
        dayB: S(r.d('dayB')),
        periodB: fmtPeriod_(r.d('periodB')),
        classB: S(r.d('classB')),
        courseB: S(r.d('courseB')),
        note: S(r.d('note'))
      };
      const origData = Object.assign({}, data);
      const sd = diffs[r.d('serial')];
      if (sd) {
        if (sd.teacherA) origData.teacherA = S(sd.teacherA.oldVal);
        if (sd.dateA) { origData.dateA = ymdDateOnly_(sd.dateA.oldVal) || S(sd.dateA.oldVal); }
        if (sd.dayA) origData.dayA = S(sd.dayA.oldVal);
        if (sd.periodA) origData.periodA = fmtPeriod_(sd.periodA.oldVal);
        if (sd.classA) origData.classA = S(sd.classA.oldVal);
        if (sd.courseA) origData.courseA = S(sd.courseA.oldVal);
        if (sd.teacherB) origData.teacherB = S(sd.teacherB.oldVal);
        if (sd.dateB) { origData.dateB = ymdDateOnly_(sd.dateB.oldVal) || S(sd.dateB.oldVal); }
        if (sd.dayB) origData.dayB = S(sd.dayB.oldVal);
        if (sd.periodB) origData.periodB = fmtPeriod_(sd.periodB.oldVal);
        if (sd.classB) origData.classB = S(sd.classB.oldVal);
        if (sd.courseB) origData.courseB = S(sd.courseB.oldVal);
        if (sd.note) origData.note = S(sd.note.oldVal);
      }
      return {
        kind: 'swap',
        serial: r.d('serial'),
        teachers,
        data,
        origData
      };
    }
    const base = S(serial).split('-')[0];
    const tApp = openTable_(SUB_APP), tRec = openTable_(SUB_REC);
    let rows = tApp ? tApp.rows().filter(r => r.d('serial').split('-')[0] === base && r.d('archive').toUpperCase() !== 'TRUE') : [];
    if (!rows.length && tRec) {
      rows = tRec.rows().filter(r => r.d('serial').split('-')[0] === base);
    }
    rows.sort((a, b) => String(a.d('serial')).localeCompare(String(b.d('serial')), undefined, { numeric: true }));
    if (!rows.length) throw new Error('找不到代課單號：' + base);
    const f = rows[0];
    const data = {
      origTeacher: S(f.d('orig')),
      subTeacher: S(f.d('sub')),
      leaveType: S(f.d('leaveType')),
      fundPublic: rows.some(r => isTrue_(r.v('docConfirm')) || S(r.d('fundType')) === '公費派代'),
      note: S(f.d('note')),
      items: rows.map(r => {
        return {
          serial: r.d('serial'),
          date: cellYmd_(r, 'date') || S(r.d('date')).split('(')[0],
          period: fmtPeriod_(r.d('period')),
          className: S(r.d('cls')),
          course: S(r.d('course')),
          attr: S(r.d('attr'))
        };
      })
    };
    const origData = JSON.parse(JSON.stringify(data));
    const bd = diffs[base];
    if (bd) {
      if (bd.orig) origData.origTeacher = S(bd.orig.oldVal);
      if (bd.sub) origData.subTeacher = S(bd.sub.oldVal);
      if (bd.leaveType) origData.leaveType = S(bd.leaveType.oldVal);
      if (bd.docConfirm) origData.fundPublic = isTrue_(bd.docConfirm.oldVal);
      if (bd.note) origData.note = S(bd.note.oldVal);
    }
    origData.items.forEach(it => {
      const idiff = diffs[it.serial];
      if (!idiff) return;
      if (idiff.date) { it.date = ymdDateOnly_(idiff.date.oldVal) || S(idiff.date.oldVal).split('(')[0]; }
      if (idiff.period) it.period = fmtPeriod_(idiff.period.oldVal);
      if (idiff.cls) it.className = S(idiff.cls.oldVal);
      if (idiff.course) it.course = S(idiff.course.oldVal);
      if (idiff.attr) it.attr = S(idiff.attr.oldVal);
    });
    return {
      kind: 'sub',
      baseSerial: base,
      teachers,
      leaveTypes,
      data,
      origData
    };
  };
  L.saveAuditEdit = async function (payload) {
    const kind = payload && payload.kind;
    const d = (payload && payload.data) || {};
    await Store.load([SWAP_APP, SWAP_REC, SUB_APP, SUB_REC, '段考日', '週次設定', '教師課表', '系統設定'], { force: true });
    const changedLabels = [];
    if (kind === 'swap') {
      let t = openTable_(SWAP_APP), r = t && t.findBySerial(payload.serial);
      if (!r) { t = openTable_(SWAP_REC); r = t && t.findBySerial(payload.serial); }
      if (!r) throw new Error('找不到調課單號：' + payload.serial);
      const dA = parseDate_(d.dateA), dB = parseDate_(d.dateB);
      if (!dA || !dB) throw new Error('請選擇有效的原日期與被調日期');
      const cA = S(d.classA), cB = S(d.classB);
      if (!cA || !cB) throw new Error(`無法儲存：調課雙方都必須選擇有課的節次（目前：${cA || '空堂'} 與 ${cB || '空堂'}）`);
      if (cA !== cB) throw new Error(`無法儲存：調課必須為「同一班級」（目前：${cA} 與 ${cB}）`);
      const oldA = parseDate_(r.v('dateA')), oldB = parseDate_(r.v('dateB'));
      if (!oldA || ymd_(oldA) !== ymd_(dA)) checkExamDaysFront_([d.dateA]);
      if (!oldB || ymd_(oldB) !== ymd_(dB)) checkExamDaysFront_([d.dateB]);
      const next = {
        teacherA: S(d.teacherA), dateA: ymd_(dA), dayA: WD[dA.getDay()], periodA: fmtPeriod_(d.periodA), classA: S(d.classA), courseA: S(d.courseA),
        teacherB: S(d.teacherB), dateB: ymd_(dB), dayB: WD[dB.getDay()], periodB: fmtPeriod_(d.periodB), classB: S(d.classB), courseB: S(d.courseB),
        note: S(d.note)
      };
      Object.keys(next).forEach(k => {
        const cur = (k === 'dateA' || k === 'dateB') ? (ymdDateOnly_(r.v(k)) || ymdDateOnly_(r.d(k)) || S(r.d(k))) : S(r.d(k));
        if (cur !== S(next[k])) {
          t.set(r, k, next[k], { optional: true });
          changedLabels.push((FIELD_ALIASES_[k] || [k])[0]);
        }
      });
    } else if (kind === 'sub') {
      const tApp = openTable_(SUB_APP), tRec = openTable_(SUB_REC);
      const items = d.items || [];
      if (!items.length) throw new Error('沒有課務明細');
      items.forEach(it => {
        let t = tApp, r = t && t.findBySerial(it.serial);
        if (!r || r.d('archive').toUpperCase() === 'TRUE') { t = tRec; r = t && t.findBySerial(it.serial); }
        if (!r && tApp) { t = tApp; r = t.findBySerial(it.serial); }
        if (!r) throw new Error('找不到子單號：' + it.serial);
        const dt = parseDate_(it.date);
        if (!dt) throw new Error(`單號 ${it.serial} 請選擇有效日期`);
        const oldDt = parseDate_(r.v('date'));
        if (!oldDt || ymd_(oldDt) !== ymd_(dt)) checkExamDaysFront_([it.date]);
        const isPublicLeave = S(d.leaveType) === '公假';
        const wantDoc = isPublicLeave && !!d.fundPublic;
        const nextAttr = S(it.attr);
        let nextFund = S(r.d('fundType'));
        if (S(r.d('status')) === '審核通過') {
          nextFund = classifyFund_(nextAttr, isTrue_(r.v('selfPay')));
        } else {
          nextFund = '';   // 未審核不預先寫經費別，等審核通過再標示
        }
        const next = {
          orig: S(d.origTeacher), sub: S(d.subTeacher), leaveType: S(d.leaveType), note: S(d.note),
          date: fmtSubDate_(ymd_(dt)), period: fmtPeriod_(it.period), cls: S(it.className), course: S(it.course), attr: nextAttr
        };
        Object.keys(next).forEach(k => {
          if (S(r.d(k)) !== S(next[k])) {
            t.set(r, k, next[k], { optional: true });
            changedLabels.push(`${it.serial} ${(FIELD_ALIASES_[k] || [k])[0]}`);
          }
        });
        if (isTrue_(r.v('docConfirm')) !== wantDoc && t.has('docConfirm')) {
          t.set(r, 'docConfirm', wantDoc, { optional: true });
          changedLabels.push(`${it.serial} 公費派代`);
        }
        if (S(r.d('fundType')) !== S(nextFund) && t.has('fundType')) {
          t.set(r, 'fundType', nextFund, { optional: true });
        }
      });
    } else throw new Error('不支援的單據類型');

    if (!Store.ops.length) return { success: false, message: '沒有任何變更' };
    const res = await Store.commit();
    const warnings = [];
    (res || []).forEach(x => { if (x && x.warnings) x.warnings.forEach(w => warnings.push(w)); });
    return {
      success: true,
      warnings,
      message: `已儲存修改（${[...new Set(changedLabels)].join('、')}）`
        + (warnings.length ? `\n⚠️ 注意：這些時段已有其他調代課（仍已儲存，請確認）：${warnings.join('；')}` : '')
    };
  };

  // =====================================================================
  // [需求#2] 封存管理：查看已封存、取消封存
  // =====================================================================
  L.getArchivedRecords = async function (p) {
    await Store.load([SWAP_REC, SUB_REC], { force: true });
    const kw = S(p && p.keyword);
    const [s, e] = (p && p.start) ? range_(p) : [new Date(0), new Date(8640000000000000)];
    const pick = (t, dateKeys) => t ? t.rows().filter(r => (!kw || r.disp.join(' ').includes(kw)) && dateKeys.some(k => inRange_(parseDate_(r.v(k)), s, e))) : [];
    return {
      swaps: pick(openTable_(SWAP_REC), ['dateA', 'dateB']).map(r => Object.assign(swapItem_(r, SWAP_REC), { archiveTime: r.d('archiveTime') })),
      subs: pick(openTable_(SUB_REC), ['date']).map(r => Object.assign(subItem_(r, SUB_REC), { archiveTime: r.d('archiveTime') }))
    };
  };
  L.unarchiveRecord = async function (kind, serial, wholeBatch) {
    const from = kind === 'swap' ? SWAP_REC : SUB_REC, to = kind === 'swap' ? SWAP_APP : SUB_APP;
    const key = wholeBatch ? { serial: { prefix: S(serial).split('-')[0] } } : { serial: S(serial) };
    const n = (await Store.commit([{ op: 'move', from, to, key, many: !!wholeBatch, note: '封存管理頁取消封存' }]))[0].count;
    return { success: true, message: `已還原 ${n} 筆到「${to}」` };
  };

  // =====================================================================
  // [需求#8][需求#3][需求#7] 管理員設定
  // =====================================================================
  function examDays_() {
    const t = openTable_('段考日'); if (!t) return [];
    return t.rows().map(r => {
      const d = parseDate_(r.v('examDate')) || parseDate_(r.d('examDate'));
      return { date: d ? ymd_(d) : S(r.d('examDate')), name: String(r.v('examName') || r.d('examName') || '').trim() };
    }).filter(x => x.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  }
  L.getAdminSettings = async function () {
    await Store.load(['系統設定', '週次設定', '段考日'], { force: true });
    const wt = openTable_('週次設定');
    return { rates: payRates_(), transferAttrs: transferAttrs_(), clubSlots: clubSlots_().map(s => '一二三四五'[s.d] + (s.p + 1)), clubDefault: S(cfg_('clubDefault')), clubMarker: clubMarkers_().join('、'), clubNoSub: clubNoSubMsg_(), clubNoSwap: clubNoSwapMsg_(), lockMsg: lockMsg_(),
      publicFundNotice: S(cfg_('publicFundNotice', 'sub')),
      swapNotice: S(cfg_('swapNotice', 'swap', '')),
      subNotice: S(cfg_('subNotice', 'swap', '')),
      openStart: formatOpenDateTimeInput_(parseOpenDateTime_(cfg_('openStart'), false)),
      openEnd: formatOpenDateTimeInput_(parseOpenDateTime_(cfg_('openEnd'), false)),
      uiStyle: normalizeUiStyle_(cfg_('uiStyle', 'swap', 'glass')),
      weeks: wt ? wt.rows().map(r => ({ week: r.d('week'), start: ymd_(parseDate_(r.v('weekStart'))), type: r.d('weekType'), note: r.d('note') })) : [],
      examDays: examDays_() };
  };
  L.getUiStyle = async function () {
    await Store.load(['系統設定']);
    return normalizeUiStyle_(cfg_('uiStyle', 'swap', 'glass'));
  };
  L.setUiStyle = async function (style) {
    const next = normalizeUiStyle_(style);
    await Store.commit([{ op: 'config', key: 'uiStyle', kind: 'swap', value: next, note: '切換畫面風格' }]);
    if (window.DaidiaoTheme) window.DaidiaoTheme.apply(next, { persistLocal: true });
    return { success: true, uiStyle: next, message: next === 'glass' ? '已切換為「簡約磨砂玻璃」風格' : '已切換為「經典原版」風格' };
  };
  L.saveAdminSettings = async function (s) {
    const ops = [];
    if (s.rates) { ops.push({ op: 'config', key: 'payNormal', kind: 'sub', value: Number(s.rates.normal) }); ops.push({ op: 'config', key: 'payP8', kind: 'sub', value: Number(s.rates.p8) }); }
    if (s.transferAttrs) ops.push({ op: 'config', key: 'transferAttrs', list: s.transferAttrs.map(S).filter(Boolean) });
    if (s.clubSlots) ops.push({ op: 'config', key: 'clubSlots', list: s.clubSlots.map(S).filter(Boolean) });
    if (s.clubMarker !== undefined) ops.push({ op: 'config', key: 'clubMarker', list: String(s.clubMarker).split(/[、,，\s]+/).map(S).filter(Boolean) });
    if ('lockMsg' in s) ops.push({ op: 'config', key: 'lockMsg', kind: 'swap', value: S(s.lockMsg) });
    if ('clubNoSwap' in s) ops.push({ op: 'config', key: 'clubNoSwap', kind: 'swap', value: S(s.clubNoSwap) });
    if ('clubNoSub' in s) ops.push({ op: 'config', key: 'clubNoSub', kind: 'swap', value: S(s.clubNoSub) });
    if ('clubDefault' in s) ops.push({ op: 'config', key: 'clubDefault', kind: 'swap', value: S(s.clubDefault) });
    if ('publicFundNotice' in s) ops.push({ op: 'config', key: 'publicFundNotice', kind: 'sub', value: S(s.publicFundNotice) });
    if ('swapNotice' in s) ops.push({ op: 'config', key: 'swapNotice', kind: 'swap', value: S(s.swapNotice) });
    if ('subNotice' in s) ops.push({ op: 'config', key: 'subNotice', kind: 'swap', value: S(s.subNotice) });
    if ('uiStyle' in s) ops.push({ op: 'config', key: 'uiStyle', kind: 'swap', value: normalizeUiStyle_(s.uiStyle) });
    if ('openStart' in s || 'openEnd' in s) {
      const st = parseOpenDateTime_(S(s.openStart), false);
      const en = parseOpenDateTime_(S(s.openEnd), false);
      if (st && en && st.getTime() > en.getTime()) throw new Error('開放結束時間不能早於開始時間');
      ops.push({ op: 'config', key: 'openStart', kind: 'swap', value: st ? formatOpenDateTimeStore_(st) : '' });
      ops.push({ op: 'config', key: 'openEnd', kind: 'swap', value: en ? formatOpenDateTimeStore_(en) : '' });
    }
    await Store.commit(ops);
    if ('uiStyle' in s && window.DaidiaoTheme) window.DaidiaoTheme.apply(normalizeUiStyle_(s.uiStyle), { persistLocal: true });
    return { success: true, message: '設定已儲存' };
  };
  // ---------- 從舊表單向同步（只有管理員按「立即同步」才會執行；沒有任何自動／定時觸發）----------
  function legacyIdFrom_(v) {
    const s = S(v), m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : s;
  }
  L.getLegacySyncStatus = async function () {
    await Store.load(['系統設定', '修改紀錄'], { force: true });
    let last = null;
    const t = openTable_('修改紀錄');
    if (t) {
      t.rows().forEach(r => { if (S(r.d('logSheet')) === '(舊表同步)') last = { time: S(r.d('logTime')), who: S(r.d('logUser')), summary: S(r.d('logNew')), note: S(r.d('note')) }; });
    }
    return { legacyId: S(cfg_('legacyId')), keepAccounts: cfgList_('syncKeep') || [], last };
  };
  L.syncFromLegacy = async function (o) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    o = o || {};
    const id = legacyIdFrom_(o.legacyId);
    if (!/^[A-Za-z0-9_-]{15,}$/.test(id) && !/^[A-Z_]{4,}$/.test(id)) throw new Error('舊表試算表ID 格式不對（可貼整串試算表網址，或只貼 /d/ 後面那一串）');
    const keep = Array.isArray(o.keepAccounts) ? o.keepAccounts.map(S).filter(Boolean) : undefined;
    const res = await window.DaidiaoApi.call('syncLegacy', { legacyId: id, keepAccounts: keep });
    Store.invalidateAll();
    return res;
  };
  L.saveWeekSetting = async function (w) {
    await Store.load(['週次設定'], { force: true });
    const t = openTable_('週次設定');
    const exists = t && t.rows().some(r => r.d('week') === S(w.week));
    if (!S(w.week) || !parseDate_(w.start)) throw new Error('請填週次與日期');
    if (!['班會', '社團'].includes(S(w.type))) throw new Error('類型只能是「班會」或「社團」');
    const row = { week: S(w.week), weekStart: ymd_(mondayOf_(parseDate_(w.start))), weekType: S(w.type), note: S(w.note) };   // 「該週任一天」→ 存成那週的週一
    await Store.commit([exists ? { op: 'update', table: '週次設定', key: { week: S(w.week) }, set: { weekStart: row.weekStart, weekType: row.weekType, note: row.note } }
                              : { op: 'append', table: '週次設定', rows: [row] }]);
    return { success: true, message: `第 ${w.week} 週已儲存` };
  };
  // [修正] 週次快速產生：第 1 週～最後 1 週（各取該週任一天 → 週一），週次 1..N、類型從第 1 週類型開始班會/社團交替；會取代整張週次設定。
  L.planWeekSettings = function (g) {
    const a = parseDate_(g && g.first), b = parseDate_(g && g.last);
    if (!a || !b) throw new Error('請填第 1 週與最後 1 週的日期');
    const t0 = S(g.firstType); if (!['班會', '社團'].includes(t0)) throw new Error('第 1 週類型只能是「班會」或「社團」');
    const m = mondayOf_(a), end = mondayOf_(b);
    if (end < m) throw new Error('最後 1 週不能早於第 1 週');
    const rows = [];
    for (const d = new Date(m); d <= end; d.setDate(d.getDate() + 7)) {
      if (rows.length >= 60) throw new Error('超過 60 週，請確認日期');
      rows.push({ week: String(rows.length + 1), start: ymd_(d), type: rows.length % 2 ? (t0 === '班會' ? '社團' : '班會') : t0, note: '' });
    }
    return rows;
  };
  L.generateWeekSettings = async function (g) {
    const rows = L.planWeekSettings(g);
    await Store.load(['週次設定'], { force: true });
    const t = openTable_('週次設定');
    const old = t ? [...new Set(t.rows().map(r => r.d('week')).filter(Boolean))] : [];
    await Store.commit(old.map(w => ({ op: 'delete', table: '週次設定', key: { week: w }, many: true }))
      .concat([{ op: 'append', table: '週次設定', rows: rows.map(r => ({ week: r.week, weekStart: r.start, weekType: r.type, note: '' })) }]));
    return { success: true, count: rows.length, message: `已產生第 1～${rows.length} 週（${rows[0].start} ～ ${rows[rows.length - 1].start}）` + (old.length ? `，取代原本 ${old.length} 週` : '') };
  };
  L.deleteWeekSetting = async function (week) { await Store.commit([{ op: 'delete', table: '週次設定', key: { week: S(week) } }]); return { success: true, message: `已刪除第 ${week} 週` }; };
  L.saveExamDay = async function (p) {
    const date = ymd_(parseDate_(p && p.date)); if (!date) throw new Error('請填段考日期');
    const name = S(p && p.name);
    await Store.load(['段考日'], { force: true });
    const hit = examDays_().find(x => x.date === date);
    if (hit) {
      if (hit.name === name) return { success: true, message: '此日期已是段考日' };
      await Store.commit([{ op: 'update', table: '段考日', key: { examDate: date }, set: { examName: name }, note: '更新段考日名稱' }]);
      return { success: true, message: `已更新 ${date} 名稱` };
    }
    await Store.commit([{ op: 'append', table: '段考日', rows: [{ examDate: date, examName: name }] }]);
    return { success: true, message: `已新增段考日 ${date}` };
  };
  L.saveExamDayRange = async function (p) {
    const start = parseDate_(p && p.start), end = parseDate_(p && p.end);
    if (!start || !end) throw new Error('請填開始與結束日期');
    if (end < start) throw new Error('結束日期不能早於開始日期');
    const name = S(p && p.name);
    await Store.load(['段考日'], { force: true });
    const exist = new Set(examDays_().map(x => x.date));
    const rows = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const k = ymd_(d); if (!exist.has(k)) rows.push({ examDate: k, examName: name });
    }
    if (!rows.length) return { success: true, message: '此區間內的日期都已是段考日' };
    await Store.commit([{ op: 'append', table: '段考日', rows }]);
    return { success: true, message: `已新增 ${rows.length} 天段考日` + (name ? `（${name}）` : '') };
  };
  L.deleteExamDay = async function (date) {
    const k = ymd_(parseDate_(date)); if (!k) throw new Error('請指定日期');
    await Store.commit([{ op: 'delete', table: '段考日', key: { examDate: k }, note: '刪除段考日' }]);
    return { success: true, message: `已刪除段考日 ${k}` };
  };


  // =====================================================================
  // [需求#10] 同一週、同一位代課教師的代課 → 合併成一張通知單 / 一封信
  // =====================================================================
  function weeklyRows_(dateStr) {
    const d = parseDate_(dateStr); if (!d) throw new Error('請選擇日期');
    const out = [];
    [SUB_APP, SUB_REC].forEach(n => { const t = openTable_(n); if (!t) return; t.rows().forEach(r => {
      if (S(r.d('status')) === '審核通過' && sameWeek_(parseDate_(r.v('date')), d)) out.push(r);
    }); });
    return { monday: mondayOf_(d), rows: out };
  }
  L.getWeeklySubGroups = async function (dateStr) {
    await Store.load([SUB_APP, SUB_REC, '系統設定'], { force: true });
    const { monday, rows } = weeklyRows_(dateStr);
    const g = {};
    rows.forEach(r => { const k = r.d('sub'); (g[k] = g[k] || { subTeacher: k, serials: new Set(), origTeachers: new Set(), items: [] });
      g[k].serials.add(r.d('serial').split('-')[0]); g[k].origTeachers.add(r.d('orig')); g[k].items.push(Object.assign(subRowForPrint_(r), { origTeacher: r.d('orig') })); });
    return { monday: ymd_(monday), groups: Object.values(g).map(x => ({ subTeacher: x.subTeacher, serials: [...x.serials], origTeachers: [...x.origTeachers], items: x.items })) };
  };
  function weeklyData_(dateStr, teacher) {
    const { rows } = weeklyRows_(dateStr);
    const mine = rows.filter(r => r.d('sub') === teacher);
    if (!mine.length) return null;
    const serials = [...new Set(mine.map(r => r.d('serial').split('-')[0]))];
    return { serial: serials.join('、'), applicant: [...new Set(mine.map(r => r.d('applicant')))].join('、'), origTeacher: [...new Set(mine.map(r => r.d('orig')))].join('、'),
      subTeacher: teacher, reason: [...new Set(mine.map(r => r.d('leaveType')))].join('、'), type: '', note: '',
      items: mine.map(r => Object.assign(subRowForPrint_(r), { origTeacher: r.d('orig') })), rows: mine };
  }
  L.getWeeklySubPrint = async function (dateStr, teacher) {
    await Store.load([SUB_APP, SUB_REC, '系統設定'], { force: true });
    const data = weeklyData_(dateStr, teacher);
    if (!data) return "<div style='color:red;'>❌ 這一週沒有這位老師的代課</div>";
    return _generateBatchSubPrint(data);
  };
  L.sendWeeklySubEmail = async function (dateStr, teacher) {
    await Store.load([SUB_APP, SUB_REC, '教師email', '系統設定'], { force: true });
    const data = weeklyData_(dateStr, teacher);
    if (!data) return { success: false, message: '這一週沒有這位老師的代課' };
    const contact = contactInfo_(), errs = [];
    const email = checkRecipient_(directory_(), teacher, errs);
    if (!email) return { success: false, message: errs.join('\n') };
    const btn = `<a href="${contact.url}" target="_blank" style="display:inline-block; background-color:#3498db; color:#fff; padding:10px 20px; text-decoration:none; border-radius:5px;">👉 前往系統</a>`;
    const items = subMailItems_(data.rows, '代課師', '審核通過');
    const html = generateBluePassBody(teacher, data, contact, btn, items);
    const monday = ymd_(mondayOf_(parseDate_(dateStr)));
    const imgs = await renderTeacherSlips_(_generateBatchSubPrint(data), teacher, 'slip');   // [需求#11] 只貼這位代課老師的留存聯
    const res = await sendAll_([{ to: email, subject: `【教學組通知】本週代課彙整（${monday} 週，共 ${items.length} 節）`, htmlBody: appendSlipImages_(html, teacher, imgs), inlineImages: imgs }]);
    if (!res[0].ok) return { success: false, message: res[0].error };
    // 標記：仍在「代課申請」的列打勾「寄信_代課教師」（已封存的不動）
    const t = openTable_(SUB_APP);
    data.rows.forEach(r => { const rr = t && t.findBySerial(r.d('serial')); if (rr) { t.set(rr, 'mailSub', true, { optional: true, noExpect: true }); t.set(rr, 'mailSubName', teacher, { optional: true, noExpect: true }); } });
    await Store.commit();
    return { success: true, message: `✅ 已寄出 1 封合併通知給 ${teacher}（${items.length} 節，單號 ${data.serial}）` };
  };

  // =====================================================================
  // [需求#13] 代課審核頁「合併模式」：同一位請假老師＋同一位代課老師＋同一週的「未審核」代課單合併成一張
  //   保留最早申請那張的主單號；所有節次依日期、節次排序後重新編號 主單號-01、-02…（沿用現行多節次格式）；
  //   其他主單號作廢不再使用（取號計數器不回收）。伺服器 mergeSub 再檢查一次條件並寫修改紀錄。
  // =====================================================================
  function pendingSubBases_() {
    const t = openTable_(SUB_APP); if (!t) return {};
    const map = {};
    t.rows().forEach(r => {
      if (r.d('archive').toUpperCase() === 'TRUE') return;
      const full = r.d('serial'), base = full.split('-')[0]; if (!base) return;
      (map[base] = map[base] || { base, rows: [] }).rows.push(r);
    });
    Object.values(map).forEach(g => {
      const f = g.rows[0];
      g.pending = g.rows.every(r => S(r.d('status')) === '未審核');
      g.orig = S(f.d('orig')); g.sub = S(f.d('sub'));
      const weeks = new Set(g.rows.map(r => { const d = parseDate_(r.v('date')) || parseDate_(r.d('date')); return d ? ymd_(mondayOf_(d)) : '?'; }));
      g.week = weeks.size === 1 ? [...weeks][0] : '';
      g.applyTime = f.d('applyTime');
      g.sameTeachers = g.rows.every(r => S(r.d('orig')) === g.orig && S(r.d('sub')) === g.sub);
    });
    return map;
  }
  const serialNo_ = (b) => parseInt(String(b).replace(/\D/g, ''), 10) || 0;
  function applyKey_(g) { const d = parseDate_(g.applyTime); return [d ? d.getTime() : Infinity, serialNo_(g.base)]; }
  function earliestBase_(gs) { return gs.slice().sort((a, b) => { const x = applyKey_(a), y = applyKey_(b); return x[0] - y[0] || x[1] - y[1]; })[0].base; }
  L.getSubMergeGroups = async function () {
    await Store.load([SUB_APP], { force: true });
    const by = {};
    Object.values(pendingSubBases_()).forEach(g => {
      if (!g.pending || !g.week || !g.sameTeachers || !g.orig || !g.sub) return;
      const k = `${g.orig}|${g.sub}|${g.week}`;
      (by[k] = by[k] || { key: k, orig: g.orig, sub: g.sub, week: g.week, bases: [], groups: [] }).groups.push(g);
    });
    return Object.values(by).filter(x => x.groups.length >= 2).map(x => ({ key: x.key, orig: x.orig, sub: x.sub, week: x.week,
      keepBase: earliestBase_(x.groups), bases: x.groups.slice().sort((a, b) => serialNo_(a.base) - serialNo_(b.base)).map(g => g.base),
      periods: x.groups.reduce((n, g) => n + g.rows.length, 0) }));
  };
  /** 預覽合併後的編號（確認視窗用） */
  function mergePlan_(bases) {
    const all = pendingSubBases_();
    const gs = bases.map(b => all[b]);
    if (gs.length < 2 || gs.some(g => !g)) throw new Error('請至少勾選兩張代課單');
    if (gs.some(g => !g.pending)) throw new Error('只能合併「未審核」的代課單');
    const k0 = gs[0];
    if (gs.some(g => !g.sameTeachers || g.orig !== k0.orig || g.sub !== k0.sub)) throw new Error('請假老師與代課老師必須相同');
    if (gs.some(g => !g.week || g.week !== k0.week)) throw new Error('只能合併同一週的代課單');
    const keep = earliestBase_(gs);
    const rows = [].concat(...gs.map(g => g.rows)).sort((a, b) => {
      const da = parseDate_(a.v('date')) || parseDate_(a.d('date')), db = parseDate_(b.v('date')) || parseDate_(b.d('date'));
      return (da - db) || (periodNum_(a.d('period')) - periodNum_(b.d('period'))) || (serialNo_(a.d('serial')) - serialNo_(b.d('serial')));
    });
    const map = {}, lines = [];
    rows.forEach((r, i) => { const n = `${keep}-${String(i + 1).padStart(2, '0')}`; map[r.d('serial')] = n; lines.push({ old: r.d('serial'), new: n, date: cellSubDate_(r, 'date') || r.d('date'), period: r.d('period'), cls: r.d('cls'), course: r.d('course') }); });
    return { keep, retired: gs.map(g => g.base).filter(b => b !== keep), map, lines, orig: k0.orig, sub: k0.sub, week: k0.week };
  }
  L.previewSubMerge = async function (bases) { await Store.load([SUB_APP], { force: true }); return mergePlan_(bases); };
  L.mergeSubApplications = async function (bases) {
    await Store.load([SUB_APP], { force: true });
    let plan;
    try { plan = mergePlan_(bases); } catch (e) { return { success: false, message: e.message }; }
    const res = await Store.commit([{ op: 'mergeSub', table: SUB_APP, map: plan.map, note: `合併代課單：${bases.join('、')} → ${plan.keep}（作廢 ${plan.retired.join('、')}）` }]);
    return { success: true, baseSerial: plan.keep, message: `✅ 已合併為 ${plan.keep}（共 ${res[0].count} 節）；作廢單號：${plan.retired.join('、')}` };
  };

  // =====================================================================
  // 人員管理（系統管理員 / 一般管理員 / 教師 + 調代課務承辦人）
  // =====================================================================
  function personnelRole_(name, supers, admins) {
    if (supers.includes(name)) return 'super_admin';
    if (admins.includes(name)) return 'admin';
    return 'teacher';
  }
  function canManageTarget_(actorName, targetName, supers, admins) {
    if (supers.includes(actorName)) return true;
    const tRole = personnelRole_(targetName, supers, admins);
    if (tRole === 'super_admin') return false;
    if (tRole === 'admin' && targetName !== actorName) return false;
    return true;
  }
  function countTtPeriods_(r, t) {
    let base = 0, over = 0, actual = 0, tutor = 0;
    TT_DAYS_.forEach(d => {
      for (let p = 1; p <= 8; p++) {
        const k = d + p;
        const c = k in t.idx ? t.idx[k] : -1;
        if (c < 0 || !S(r.v(k))) continue;
        const ak = k + '屬性';
        const ac = ak in t.idx ? t.idx[ak] : -1;
        const attr = ac >= 0 ? S(r.v(ak)) : '';
        if (attr.includes('兼課') || attr.includes('超')) over++;
        else if (attr.includes('實支')) actual++;
        else if (attr.includes('輔導')) tutor++;
        else base++;
      }
    });
    return { total: base + over + actual + tutor, base, over, actual, tutor };
  }
  function computeRoleLists_(supers, admins, name, nextRole, origName) {
    const clean = (arr) => [...new Set(arr.map(S).filter(Boolean))];
    let sList = clean(supers);
    let aList = clean(admins);
    if (origName && origName !== name) {
      sList = sList.map(x => x === origName ? name : x);
      aList = aList.map(x => x === origName ? name : x);
    }
    sList = sList.filter(x => x !== name);
    aList = aList.filter(x => x !== name);
    if (nextRole === 'super_admin') {
      sList.push(name);
      aList.push(name);
    } else if (nextRole === 'admin') {
      aList.push(name);
    }
    return { supers: clean(sList), admins: clean(aList) };
  }
  L.getPersonnelData = async function () {
    const w = await me_();
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const supers = getSuperAdminNames_();
    const admins = getAdminNames_();
    const contact = contactInfo_();
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    const map = {};
    const ensure = (n) => {
      if (!map[n]) map[n] = { name: n, email: '', theme: '', code: '', title: '', inTimetable: false, inEmail: false, periodCount: 0, periodCounts: { total: 0, base: 0, over: 0, actual: 0, tutor: 0 } };
      return map[n];
    };
    if (tTt) {
      tTt.rows().forEach(r => {
        const name = S(r.v('tname')); if (!name) return;
        const u = ensure(name);
        u.code = S(r.v('code'));
        u.title = S(r.v('title'));
        u.inTimetable = true;
        const pc = countTtPeriods_(r, tTt);
        u.periodCount = pc.total;
        u.periodCounts = pc;
      });
    }
    if (tEm) {
      tEm.rows().forEach(r => {
        const name = S(r.v('tname')); if (!name) return;
        const u = ensure(name);
        u.email = S(r.v('email'));
        u.theme = normalizeTeacherTheme_(r.v('theme'));
        u.inEmail = true;
      });
    }
    const order = { super_admin: 0, admin: 1, teacher: 2 };
    const users = Object.values(map).map(u => {
      const role = personnelRole_(u.name, supers, admins);
      return Object.assign(u, {
        role,
        isSuperAdmin: role === 'super_admin',
        isAdmin: role === 'super_admin' || role === 'admin',
        isContact: u.name === contact.name
      });
    }).sort((a, b) => {
      const ro = (order[a.role] ?? 9) - (order[b.role] ?? 9);
      if (ro !== 0) return ro;
      if (a.code && b.code) return String(a.code).localeCompare(String(b.code), undefined, { numeric: true });
      if (a.code !== b.code) return a.code ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-Hant');
    });
    const myRole = personnelRole_(w.name, supers, admins);
    return {
      me: { name: w.name, email: w.email, isAdmin: w.isAdmin, isSuperAdmin: w.isAdmin && myRole === 'super_admin', role: myRole },
      contact,
      users,
      subjectCodes: getSubjectCodes_()
    };
  };
  L.savePersonnelUser = async function (u) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    const meSuper = supers.includes(w.name);
    const origName = S(u.origName);
    const name = S(u.name), email = S(u.email), code = S(u.code), title = S(u.title);
    const role = S(u.role) || 'teacher';
    if (!name) throw new Error('請輸入教師姓名');
    if (!['super_admin', 'admin', 'teacher'].includes(role)) throw new Error('無效的身分設定');
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    const existTt = (n) => tTt && tTt.rows().some(r => S(r.v('tname')) === n);
    const existEm = (n) => tEm && tEm.rows().some(r => S(r.v('tname')) === n);
    if (!origName) {
      if (existTt(name) || existEm(name)) throw new Error(`「${name}」已存在，請改用編輯功能`);
    } else if (origName !== name) {
      if (existTt(name) || existEm(name)) throw new Error(`「${name}」已存在，無法改名為重複姓名`);
    }
    if (code && tTt) {
      const dupCodeRow = tTt.rows().find(r => S(r.v('code')) === code && S(r.v('tname')) !== (origName || name));
      if (dupCodeRow) throw new Error(`教師代碼「${code}」已被「${S(dupCodeRow.v('tname'))}」使用，代碼必須唯一`);
    }
    const prevRole = origName ? personnelRole_(origName, supers, admins) : 'teacher';
    if (origName && !canManageTarget_(w.name, origName, supers, admins)) {
      throw new Error('「一般管理員」不可修改系統管理員或其他一般管理員的資料');
    }
    if ((role !== prevRole || !origName && role !== 'teacher') && !meSuper) {
      throw new Error('只有「系統管理員（最高權限）」可以設定或變更系統身分');
    }
    if (origName === w.name && prevRole === 'super_admin' && role !== 'super_admin') {
      throw new Error('不可移除自己的系統管理員（最高權限）身分');
    }
    if (prevRole === 'super_admin' && role !== 'super_admin' && supers.filter(x => x !== (origName || name)).length === 0) {
      throw new Error('系統至少須保留一位系統管理員');
    }
    // 1) 更新/新增 教師email
    if (origName && existEm(origName)) {
      Store.ops.push({ op: 'update', table: '教師email', key: { tname: origName }, set: { tname: name, email }, many: true });
    } else if (email || origName) {
      Store.ops.push({ op: 'append', table: '教師email', rows: [{ tname: name, email }] });
    }
    // 2) 更新/新增 教師課表
    if (origName && existTt(origName)) {
      Store.ops.push({ op: 'update', table: '教師課表', key: { tname: origName }, set: { code, tname: name, title: title || '專任', '教師(對照)': name }, many: true });
    } else if (u.addTimetable !== false) {
      Store.ops.push({ op: 'append', table: '教師課表', rows: [{ code, tname: name, title: title || '專任', '基本鐘點': 16, '教師(對照)': name }] });
    }
    // 3) 更新身分名單（系統設定）
    const nextLists = computeRoleLists_(supers, admins, name, role, origName);
    Store.ops.push({ op: 'config', key: 'superAdmins', list: nextLists.supers });
    Store.ops.push({ op: 'config', key: 'admins', list: nextLists.admins });
    // 4) 若同時設為承辦人
    if (u.setAsContact) {
      Store.ops.push({ op: 'config', key: 'contactName', list: [name] });
      if (u.contactExt !== undefined) Store.ops.push({ op: 'config', key: 'contactExt', kind: 'swap', value: S(u.contactExt) });
      if (email || u.contactEmail) Store.ops.push({ op: 'config', key: 'contactEmail', kind: 'swap', value: S(email || u.contactEmail) });
    }
    await Store.commit();
    return origName ? `已更新「${name}」的人員資料` : `已新增人員「${name}」`;
  };
  L.setPersonnelRole = async function (name, nextRole) {
    const w = await me_();
    await Store.load(['系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    if (!supers.includes(w.name)) throw new Error('只有「系統管理員（最高權限）」可以變更身分');
    name = S(name); nextRole = S(nextRole);
    if (!name || !['super_admin', 'admin', 'teacher'].includes(nextRole)) throw new Error('無效的參數');
    if (name === w.name && nextRole !== 'super_admin') throw new Error('不可移除自己的系統管理員（最高權限）身分');
    const prevRole = personnelRole_(name, supers, admins);
    if (prevRole === 'super_admin' && nextRole !== 'super_admin' && supers.filter(x => x !== name).length === 0) {
      throw new Error('系統至少須保留一位系統管理員');
    }
    const nextLists = computeRoleLists_(supers, admins, name, nextRole);
    Store.ops.push({ op: 'config', key: 'superAdmins', list: nextLists.supers });
    Store.ops.push({ op: 'config', key: 'admins', list: nextLists.admins });
    await Store.commit();
    const label = { super_admin: '系統管理員', admin: '一般管理員', teacher: '教師' }[nextRole];
    return `已將「${name}」的身分調整為「${label}」`;
  };
  L.deletePersonnelUser = async function (name) {
    const w = await me_();
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    if (!supers.includes(w.name)) throw new Error('只有「系統管理員（最高權限）」可以刪除人員');
    name = S(name);
    if (!name) throw new Error('缺少姓名');
    if (name === w.name) throw new Error('不可刪除目前登入的自己');
    if (supers.includes(name) && supers.filter(x => x !== name).length === 0) {
      throw new Error('不可刪除最後一位系統管理員');
    }
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    if (tTt && tTt.rows().some(r => S(r.v('tname')) === name)) {
      Store.ops.push({ op: 'delete', table: '教師課表', key: { tname: name }, many: true });
    }
    if (tEm && tEm.rows().some(r => S(r.v('tname')) === name)) {
      Store.ops.push({ op: 'delete', table: '教師email', key: { tname: name }, many: true });
    }
    if (supers.includes(name)) Store.ops.push({ op: 'config', key: 'superAdmins', list: supers.filter(x => x !== name) });
    if (admins.includes(name)) Store.ops.push({ op: 'config', key: 'admins', list: admins.filter(x => x !== name) });
    await Store.commit();
    return `已刪除人員「${name}」`;
  };
  L.deletePersonnelUsers = async function (names) {
    const w = await me_();
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    if (!supers.includes(w.name)) throw new Error('只有「系統管理員（最高權限）」可以批次刪除人員');
    const targets = [...new Set((names || []).map(S).filter(Boolean))];
    if (!targets.length) throw new Error('請先勾選要刪除的人員');
    if (targets.includes(w.name)) throw new Error('不可刪除目前登入中的自己');
    const targetSet = new Set(targets);
    if (supers.filter(x => !targetSet.has(x)).length === 0) {
      throw new Error('不可刪除所有系統管理員，系統至少須保留一位');
    }
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    const ttSet = new Set(tTt ? tTt.rows().map(r => S(r.v('tname'))).filter(Boolean) : []);
    const emSet = new Set(tEm ? tEm.rows().map(r => S(r.v('tname'))).filter(Boolean) : []);
    targets.forEach(name => {
      if (ttSet.has(name)) Store.ops.push({ op: 'delete', table: '教師課表', key: { tname: name }, many: true });
      if (emSet.has(name)) Store.ops.push({ op: 'delete', table: '教師email', key: { tname: name }, many: true });
    });
    const nextSupers = supers.filter(x => !targetSet.has(x));
    const nextAdmins = admins.filter(x => !targetSet.has(x));
    if (nextSupers.length !== supers.length) Store.ops.push({ op: 'config', key: 'superAdmins', list: nextSupers });
    if (nextAdmins.length !== admins.length) Store.ops.push({ op: 'config', key: 'admins', list: nextAdmins });
    await Store.commit();
    return `已批次刪除 ${targets.length} 位人員`;
  };
  L.batchAssignCodes = async function (items) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    const meSuper = supers.includes(w.name);
    const tTt = openTable_('教師課表');
    if (!tTt) throw new Error('找不到「教師課表」工作表');
    const list = (items || []).map(x => ({ name: S(x && x.name), code: S(x && x.code) })).filter(x => x.name);
    if (!list.length) throw new Error('請先勾選要設定代碼的人員');
    if (!meSuper) {
      const blocked = list.filter(it => !canManageTarget_(w.name, it.name, supers, admins)).map(it => it.name);
      if (blocked.length) throw new Error(`「一般管理員」不可修改系統管理員或其他一般管理員的代碼（${blocked.join('、')}）`);
    }

    const ttNames = new Set();
    const targetNames = new Set(list.map(x => x.name));
    const otherCodes = new Map();
    tTt.rows().forEach(r => {
      const tn = S(r.v('tname')), cd = S(r.v('code')).toUpperCase();
      if (tn) ttNames.add(tn);
      if (cd && !targetNames.has(tn)) otherCodes.set(cd, tn);
    });

    const batchSeen = new Map();
    for (const it of list) {
      if (!ttNames.has(it.name)) throw new Error(`「${it.name}」尚未列入「教師課表」，無法設定課表代碼`);
      const cu = it.code.toUpperCase();
      if (cu) {
        if (otherCodes.has(cu)) throw new Error(`代碼「${it.code}」已被「${otherCodes.get(cu)}」使用，代碼必須唯一`);
        if (batchSeen.has(cu)) throw new Error(`代碼「${it.code}」重複指派給「${batchSeen.get(cu)}」與「${it.name}」`);
        batchSeen.set(cu, it.name);
      }
    }
    list.forEach(it => {
      Store.ops.push({ op: 'update', table: '教師課表', key: { tname: it.name }, set: { code: it.code }, many: true });
    });
    await Store.commit();
    return `已批次更新 ${list.length} 位人員的教師代碼`;
  };
  L.getTeacherTimetableGrid = async function (name) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表'], { force: true });
    const tTt = openTable_('教師課表');
    const target = S(name);
    const slots = {};
    let exists = false;
    if (tTt) {
      const r = tTt.rows().find(x => S(x.v('tname')) === target);
      if (r) {
        exists = true;
        TT_DAYS_.forEach(d => {
          for (let p = 1; p <= 8; p++) {
            const k = d + p;
            const c = k in tTt.idx ? tTt.idx[k] : -1;
            const ck = k + '班級', ak = k + '屬性';
            const cc = ck in tTt.idx ? tTt.idx[ck] : -1;
            const ac = ak in tTt.idx ? tTt.idx[ak] : -1;
            slots[k] = {
              course: c >= 0 ? S(r.v(k)) : '',
              className: cc >= 0 ? S(r.d(ck) || r.v(ck)) : '',
              attr: ac >= 0 ? S(r.v(ak)) : ''
            };
          }
        });
      }
    }
    return { name: target, exists, slots };
  };
  L.saveTeacherTimetableGrid = async function (name, slots) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    const target = S(name);
    if (!canManageTarget_(w.name, target, supers, admins)) {
      throw new Error('「一般管理員」不可修改系統管理員或其他一般管理員的課表');
    }
    const tTt = openTable_('教師課表');
    if (!tTt || !tTt.rows().some(r => S(r.v('tname')) === target)) {
      throw new Error(`「${target}」尚未列入「教師課表」`);
    }
    const set = {};
    TT_DAYS_.forEach(d => {
      for (let p = 1; p <= 8; p++) {
        const k = d + p;
        const it = (slots && slots[k]) || {};
        const course = S(it.course);
        set[k] = course;
        set[k + '班級'] = course ? S(it.className) : '';
        set[k + '屬性'] = course ? S(it.attr) : '';
      }
    });
    Store.ops.push({ op: 'update', table: '教師課表', key: { tname: target }, set, many: true });
    await Store.commit();
    return `已儲存「${target}」的週課表`;
  };
  L.batchImportEmails = async function (items) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const supers = getSuperAdminNames_(), admins = getAdminNames_();
    const meSuper = supers.includes(w.name);
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    if (!tEm) throw new Error('找不到「教師email」工作表');
    const ttSet = new Set(tTt ? tTt.rows().map(r => S(r.v('tname'))).filter(Boolean) : []);
    const emSet = new Set(tEm.rows().map(r => S(r.v('tname'))).filter(Boolean));
    const usedCodes = new Map();
    if (tTt) {
      tTt.rows().forEach(r => {
        const cd = S(r.v('code')).toUpperCase(), tn = S(r.v('tname'));
        if (cd) usedCodes.set(cd, tn);
      });
    }
    const clean = [];
    const seen = new Set();
    for (const it of (items || [])) {
      const name = S(it && it.name), email = S(it && it.email), code = S(it && it.code);
      if (!name || (!email && !it.isNew) || seen.has(name)) continue;
      if (!meSuper && !canManageTarget_(w.name, name, supers, admins)) {
        throw new Error(`「一般管理員」不可修改系統管理員或其他一般管理員「${name}」的 Email`);
      }
      if (it.isNew && code) {
        const cu = code.toUpperCase();
        if (usedCodes.has(cu) && usedCodes.get(cu) !== name) {
          throw new Error(`代碼「${code}」已被「${usedCodes.get(cu)}」使用，代碼必須唯一`);
        }
        usedCodes.set(cu, name);
      }
      seen.add(name);
      clean.push({ name, email, isNew: !!it.isNew, code });
    }
    if (!clean.length) throw new Error('沒有可匯入的資料');
    const appendEm = [], appendTt = [];
    let updated = 0, added = 0;
    clean.forEach(it => {
      if (it.email) {
        if (emSet.has(it.name)) {
          Store.ops.push({ op: 'update', table: '教師email', key: { tname: it.name }, set: { email: it.email }, many: true });
          updated++;
        } else {
          appendEm.push({ tname: it.name, email: it.email });
          if (it.isNew) added++;
          else updated++;
        }
      } else if (it.isNew) {
        if (!emSet.has(it.name)) appendEm.push({ tname: it.name, email: '' });
        added++;
      }
      if (it.isNew && !ttSet.has(it.name)) {
        appendTt.push({ code: it.code || '', tname: it.name, title: '專任', '基本鐘點': 16, '教師(對照)': it.name });
      }
    });
    if (appendEm.length) Store.ops.push({ op: 'append', table: '教師email', rows: appendEm });
    if (appendTt.length) Store.ops.push({ op: 'append', table: '教師課表', rows: appendTt });
    await Store.commit();
    const parts = [];
    if (updated) parts.push(`更新 ${updated} 位教師 Email`);
    if (added) parts.push(`新增 ${added} 位人員`);
    return `✅ 已${parts.join('，')}`;
  };
  L.saveContactPerson = async function (c) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['系統設定'], { force: true });
    const name = S(c.name), ext = S(c.ext), email = S(c.email);
    if (!name) throw new Error('請輸入承辦人姓名');
    Store.ops.push({ op: 'config', key: 'contactName', list: [name] });
    Store.ops.push({ op: 'config', key: 'contactExt', kind: 'swap', value: ext });
    Store.ops.push({ op: 'config', key: 'contactEmail', kind: 'swap', value: email });
    await Store.commit();
    return `已儲存承辦人：${name}${ext ? `（分機：${ext}）` : ''}`;
  };
  L.saveSubjectCodes = async function (list) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    const cleaned = normalizeSubjectCodes_(list);
    if (!cleaned.length) throw new Error('請至少保留一筆科目代碼分類');
    const seen = new Set();
    for (const it of cleaned) {
      if (seen.has(it.prefix)) throw new Error(`代碼前綴「${it.prefix}」重複，請修改`);
      seen.add(it.prefix);
    }
    await Store.load(['系統設定'], { force: true });
    Store.ops.push({ op: 'config', key: 'subjectCodes', kind: 'swap', value: JSON.stringify(cleaned) });
    await Store.commit();
    return { message: `已儲存科目代碼分類（共 ${cleaned.length} 組）`, subjectCodes: cleaned };
  };
  L.resetSubjectCodes = async function () {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['系統設定'], { force: true });
    const def = DEFAULT_SUBJECT_CODES_.map(x => ({ prefix: x.prefix, label: x.label, keywords: x.keywords.slice() }));
    Store.ops.push({ op: 'config', key: 'subjectCodes', kind: 'swap', value: JSON.stringify(def) });
    await Store.commit();
    return { message: `已恢復預設科目代碼分類（共 ${def.length} 組）`, subjectCodes: def };
  };

  // =====================================================================
  // 匯入教師課表（支援 自動輸出資料.xlsm 的「教師大表」+「教師總表」）
  // =====================================================================
  function parseTtGridFromSheets_(sheets) {
    const names = Object.keys(sheets || {});
    let bigName = names.find(n => n === '教師大表') || names.find(n => n.includes('教師大表'));
    if (!bigName) {
      bigName = names.find(n => {
        const h = (sheets[n] && sheets[n][0]) || [];
        return h.includes('教師') && h.includes('一1');
      });
    }
    if (!bigName) throw new Error('找不到「教師大表」工作表（需包含「教師」「一1」等欄位）');
    const grid = sheets[bigName] || [];
    const header = (grid[0] || []).map(x => S(x));
    const tCol = header.indexOf('教師');
    if (tCol < 0) throw new Error(`工作表「${bigName}」找不到「教師」欄位`);
    const cCol = header.indexOf('代碼') >= 0 ? header.indexOf('代碼') : header.indexOf('教師代碼');

    // 定位 40 節課欄位（一1 + 後兩欄 班級、屬性）
    const slotCols = [];
    TT_DAYS_.forEach(d => {
      for (let p = 1; p <= 8; p++) {
        const k = d + p;
        const idx = header.indexOf(k);
        if (idx >= 0) {
          const clsIdx = (header[idx + 1] === '班級' || header[idx + 1] === k + '班級') ? idx + 1 : -1;
          const attrIdx = (header[idx + 2] === '屬性' || header[idx + 2] === k + '屬性') ? idx + 2 : -1;
          slotCols.push({ key: k, cIdx: idx, clsIdx, attrIdx });
        }
      }
    });
    const hCols = {
      base: header.indexOf('基本鐘點'),
      assigned: header.indexOf('已配鐘點'),
      over: header.indexOf('超鐘點'),
      tutor: header.indexOf('輔導'),
      actual: header.indexOf('實支')
    };

    // 若有「教師總表」，讀取每位老師的職稱
    const titleMap = {};
    const sumName = names.find(n => n === '教師總表') || names.find(n => n.includes('教師總表'));
    if (sumName && sheets[sumName]) {
      const sg = sheets[sumName];
      const sh = (sg[0] || []).map(x => S(x));
      const stc = sh.indexOf('教師'), stitle = sh.indexOf('職稱');
      if (stc >= 0 && stitle >= 0) {
        for (let r = 1; r < sg.length; r++) {
          const tn = S((sg[r] || [])[stc]);
          const tt = S((sg[r] || [])[stitle]);
          if (tn && tt) titleMap[tn] = tt;
        }
      }
    }

    const records = [];
    const seenKeys = new Map();
    const warnings = [];
    for (let r = 1; r < grid.length; r++) {
      const row = grid[r] || [];
      const name = S(row[tCol]);
      const code = cCol >= 0 ? S(row[cCol]) : '';
      if (!name) continue;
      const uniqKey = code ? ('CODE:' + code) : ('NAME:' + name);
      if (seenKeys.has(uniqKey)) {
        warnings.push(`Excel 檔案第 ${r + 1} 列出現重複${code ? '代碼「' + code + '」' : '姓名「' + name + '」'}（已保留第 ${seenKeys.get(uniqKey)} 列，略過此列）`);
        continue;
      }
      seenKeys.set(uniqKey, r + 1);
      const slots = {};
      const courseFreq = {};
      let periodCount = 0;
      slotCols.forEach(sc => {
        const course = S(row[sc.cIdx]);
        const cls = sc.clsIdx >= 0 ? S(row[sc.clsIdx]) : '';
        const attr = sc.attrIdx >= 0 ? S(row[sc.attrIdx]) : '';
        slots[sc.key] = course;
        slots[sc.key + '班級'] = cls;
        slots[sc.key + '屬性'] = attr;
        if (course) {
          periodCount++;
          courseFreq[course] = (courseFreq[course] || 0) + 1;
        }
      });
      const mainCourse = Object.keys(courseFreq).sort((a, b) => courseFreq[b] - courseFreq[a])[0] || '';
      const hours = {};
      if (hCols.base >= 0 && S(row[hCols.base]) !== '') hours['基本鐘點'] = S(row[hCols.base]);
      if (hCols.assigned >= 0 && S(row[hCols.assigned]) !== '') hours['已配鐘點'] = S(row[hCols.assigned]);
      if (hCols.over >= 0 && S(row[hCols.over]) !== '') hours['超鐘點'] = S(row[hCols.over]);
      if (hCols.tutor >= 0 && S(row[hCols.tutor]) !== '') hours['輔導'] = S(row[hCols.tutor]);
      if (hCols.actual >= 0 && S(row[hCols.actual]) !== '') hours['實支'] = S(row[hCols.actual]);

      records.push({
        code,
        name,
        title: titleMap[name] || '',
        periodCount,
        mainCourse,
        hours,
        slots
      });
    }
    if (!records.length) throw new Error(`工作表「${bigName}」內沒有讀到任何教師課表資料`);
    return { sheetUsed: bigName, titleSheetUsed: sumName || '', hasCodeCol: cCol >= 0, warnings, records };
  }

  L.previewTimetableImport = async function (sheets) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const parsed = parseTtGridFromSheets_(sheets);
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    const byCode = {};
    const byName = {};
    if (tTt) {
      tTt.rows().forEach(r => {
        const tn = S(r.v('tname')), cd = S(r.v('code'));
        if (!tn) return;
        const info = { name: tn, code: cd, title: S(r.v('title')) };
        if (cd) byCode[cd] = info;
        (byName[tn] = byName[tn] || []).push(info);
      });
    }
    const emSet = new Set(tEm ? tEm.rows().map(r => S(r.v('tname'))).filter(Boolean) : []);
    const warnings = parsed.warnings.slice();
    const existing = [], missing = [];
    parsed.records.forEach(rec => {
      if (rec.code && byCode[rec.code]) {
        const match = byCode[rec.code];
        rec.targetCode = match.code;
        existing.push({ name: rec.name, code: match.code, title: rec.title, periodCount: rec.periodCount, mainCourse: rec.mainCourse, inTimetable: true });
      } else if (rec.code && !byCode[rec.code]) {
        const pre = subjectPrefix_(rec.mainCourse);
        const sameNames = byName[rec.name] || [];
        if (sameNames.length) {
          warnings.push(`「${rec.name}」（代碼 ${rec.code}）與現有教師（代碼 ${sameNames.map(x => x.code || '無').join('、')}）同名但代碼不同，已列為新教師`);
        }
        missing.push({ name: rec.name, code: rec.code, title: rec.title || '專任', periodCount: rec.periodCount, mainCourse: rec.mainCourse, suggestedPrefix: pre !== 'ALL' ? pre : '' });
      } else {
        // 匯入檔無代碼欄時，以姓名比對；若系統內有同名多筆則跳出警告
        const matches = byName[rec.name] || [];
        if (matches.length > 1) {
          warnings.push(`系統內有多位「${rec.name}」（代碼：${matches.map(x => x.code || '無').join('、')}），無法自動判定，請改用含「代碼」欄的檔案匯入`);
          rec.skipConflict = true;
        } else if (matches.length === 1 || emSet.has(rec.name)) {
          const m = matches[0] || {};
          rec.targetCode = m.code || '';
          existing.push({ name: rec.name, code: m.code || '', title: rec.title, periodCount: rec.periodCount, mainCourse: rec.mainCourse, inTimetable: matches.length === 1 });
        } else {
          const pre = subjectPrefix_(rec.mainCourse);
          missing.push({ name: rec.name, code: '', title: rec.title || '專任', periodCount: rec.periodCount, mainCourse: rec.mainCourse, suggestedPrefix: pre !== 'ALL' ? pre : '' });
        }
      }
    });
    return {
      sheetUsed: parsed.sheetUsed,
      titleSheetUsed: parsed.titleSheetUsed,
      hasCodeCol: parsed.hasCodeCol,
      warnings,
      total: parsed.records.length,
      existing,
      missing,
      records: parsed.records
    };
  };

  L.executeTimetableImport = async function (payload) {
    const w = await me_();
    if (!w.isAdmin) throw new Error('沒有管理員權限');
    await Store.load(['教師課表', '教師email', '系統設定'], { force: true });
    const tTt = openTable_('教師課表');
    const tEm = openTable_('教師email');
    const usedCodes = new Map();
    const ttNames = new Set();
    if (tTt) {
      tTt.rows().forEach(r => {
        const tn = S(r.v('tname')), cd = S(r.v('code'));
        if (tn) ttNames.add(tn);
        if (cd) usedCodes.set(cd, tn);
      });
    }
    const emSet = new Set(tEm ? tEm.rows().map(r => S(r.v('tname'))).filter(Boolean) : []);

    // 驗證新增教師的代碼唯一性
    const addMap = {};
    for (const u of (payload.addUsers || [])) {
      if (!u || !u.name) continue;
      const uname = S(u.name), ucode = S(u.code);
      if (ucode) {
        if (usedCodes.has(ucode) && usedCodes.get(ucode) !== uname) {
          throw new Error(`代碼「${ucode}」重複（已被「${usedCodes.get(ucode)}」使用），代碼必須唯一`);
        }
        usedCodes.set(ucode, uname);
      }
      addMap[uname] = u;
    }

    const recMap = {};
    (payload.records || []).forEach(r => { if (r && r.name && !r.skipConflict) recMap[S(r.code ? ('C:' + r.code) : r.name)] = r; });

    let updatedCount = 0, addedCount = 0, skippedCount = 0;
    const appendTtRows = [], appendEmRows = [];

    Object.values(recMap).forEach(rec => {
      const name = S(rec.name), targetCode = S(rec.targetCode);
      const baseFields = Object.assign({}, rec.hours || {}, rec.slots || {});
      if (rec.title) baseFields.title = rec.title;
      baseFields['教師(對照)'] = name;

      if (targetCode && usedCodes.has(targetCode)) {
        baseFields.tname = name;
        Store.ops.push({ op: 'update', table: '教師課表', key: { code: targetCode }, set: baseFields, many: false });
        updatedCount++;
      } else if (!rec.code && ttNames.has(name)) {
        Store.ops.push({ op: 'update', table: '教師課表', key: { tname: name }, set: baseFields, many: true });
        updatedCount++;
      } else if (!rec.code && emSet.has(name)) {
        appendTtRows.push(Object.assign({ code: '', tname: name, title: rec.title || '專任' }, baseFields));
        updatedCount++;
      } else if (addMap[name]) {
        const u = addMap[name];
        appendTtRows.push(Object.assign({ code: S(u.code), tname: name, title: S(u.title) || rec.title || '專任' }, baseFields));
        if (!emSet.has(name)) appendEmRows.push({ tname: name, email: S(u.email) });
        addedCount++;
      } else {
        skippedCount++;
      }
    });

    if (appendTtRows.length) Store.ops.push({ op: 'append', table: '教師課表', rows: appendTtRows });
    if (appendEmRows.length) Store.ops.push({ op: 'append', table: '教師email', rows: appendEmRows });

    if (!Store.ops.length) {
      return { updatedCount: 0, addedCount: 0, skippedCount, message: '沒有需要匯入的教師課表（未勾選的新教師已略過）。' };
    }
    await Store.commit();
    const parts = [];
    if (updatedCount) parts.push(`更新 ${updatedCount} 位現有教師課表`);
    if (addedCount) parts.push(`新增 ${addedCount} 位教師至人員管理並匯入課表`);
    if (skippedCount) parts.push(`略過 ${skippedCount} 位未勾選的新教師`);
    return {
      updatedCount, addedCount, skippedCount,
      message: `✅ 匯入完成：${parts.join('、')}。`
    };
  };


  // =====================================================================
  // 資料匯出備份（唯讀；沿用 Store.load，不新增 GAS 寫入）
  // =====================================================================
  const EXPORT_SETS_ = [
    { id: '調課申請', tables: ['調課申請'], dateKeys: ['dateA', 'dateB'] },
    { id: '代課申請', tables: ['代課申請'], dateKeys: ['date'] },
    { id: '調課紀錄', tables: ['調課紀錄'], dateKeys: ['dateA', 'dateB'] },
    { id: '代課紀錄', tables: ['代課紀錄'], dateKeys: ['date'] },
    { id: '人員', tables: ['教師課表', '教師email'], dateKeys: [] },
    { id: '系統設定', tables: ['系統設定'], dateKeys: [] }
  ];
  function exportSheetFromTable_(t, dateKeys, allDates, start, end) {
    if (!t) return null;
    const headers = (t.headers || []).slice();
    while (headers.length && !S(headers[headers.length - 1])) headers.pop();
    const rows = [];
    t.rows().forEach(r => {
      if (!allDates && dateKeys && dateKeys.length) {
        const hit = dateKeys.some(k => inRange_(parseDate_(r.v(k)), start, end));
        if (!hit) return;
      }
      rows.push(headers.map((_, i) => {
        const d = r.disp && r.disp[i];
        return (d === null || d === undefined) ? '' : String(d);
      }));
    });
    return { name: t.name, headers, rows, count: rows.length, available: true };
  }
  L.getExportBackup = async function (p) {
    const w = await me_();
    if (!w || !w.isAdmin) throw new Error('只有管理員可以匯出備份');
    p = p || {};
    const requested = (Array.isArray(p.sets) ? p.sets : []).map(S).filter(Boolean);
    const catalog = requested.length ? EXPORT_SETS_.filter(c => requested.includes(c.id)) : EXPORT_SETS_.slice();
    const allDates = !!(p.allDates);
    let start = new Date(0), end = new Date(8640000000000000);
    if (!allDates) {
      const r = range_({ start: p.start, end: p.end || p.start });
      start = r[0]; end = r[1];
    }
    const need = [];
    catalog.forEach(c => c.tables.forEach(n => { if (need.indexOf(n) < 0) need.push(n); }));
    await Store.load(need);
    const sheets = [];
    const counts = [];
    const missing = [];
    catalog.forEach(c => {
      const dateKeys = c.dateKeys || [];
      const parts = [];
      c.tables.forEach(n => {
        let t = null;
        try { t = openTable_(n); } catch (e) { t = null; }
        if (!t) { missing.push(n); parts.push({ name: n, available: false, count: 0 }); return; }
        const sh = exportSheetFromTable_(t, dateKeys, allDates || !dateKeys.length, start, end);
        if (sh) { sheets.push(sh); parts.push({ name: sh.name, available: true, count: sh.count }); }
      });
      counts.push({ id: c.id, parts, count: parts.reduce((a, x) => a + (x.count || 0), 0), available: parts.some(x => x.available) });
    });
    return { success: true, sheets, counts, missing, allDates };
  };

  L.formatDateOnly = fmtDateOnly_;
  L.formatDateOnlyWithWeekday = (v) => fmtDateOnlyWithWeekday_(v, WD);
  window.DaidiaoLogic = L;
})();

