/**
 * mock-backend.js — 單機版的「假後端」。
 * 收到 {action, token, data} 後，直接呼叫 gas-bundle.js 裡的 handleRequest_()（= gas/*.gs 同一份薄後端程式），
 * 回傳 {ok, data, version}。試算表存在 localStorage，第一次使用時從 seed-data.js 依「標題」建立。
 */
(function () {
  const Shim = window.DaidiaoShim;
  /** seed 的一張表 → 2D 陣列（第 1 列標題；每列依標題放值；字串會像 Google 試算表一樣自動判讀日期/數字） */
  function sheetFromSpec(spec) {
    if (spec.grid) return spec.grid.map(r => r.map(Shim.autoType));
    const h = spec.headers;
    return [h.slice()].concat(spec.rows.map(o => h.map(k => (k in o ? Shim.autoType(o[k]) : ''))));
  }
  function buildBook(seed) {
    const sheets = {};
    seed.order.forEach(n => { sheets[n] = sheetFromSpec(seed.sheets[n]); });
    return { order: seed.order.slice(), sheets };
  }
  /** 核心工作表：缺少任一張才視為不相容並重設。後加的表（如「段考日」）不算核心，由 ensureAdditiveSheets 補上，不改 SCHEMA_VERSION、不清空既有資料。 */
  const CORE_SHEETS = ['系統設定', '教師課表', '教師email', '調課申請', '調課紀錄', '代課申請', '代課紀錄', '週次設定', '修改紀錄'];
  /** 檢查 localStorage 裡的試算表是不是這一版的結構（版本號 + 必要工作表 + 課表標題「一1 / 一1班級」） */
  function bookLooksValid(book) {
    try {
      if (String(Shim.props().SCHEMA_VERSION) !== String(Shim.SCHEMA_VERSION)) return false;
      if (CORE_SHEETS.some(n => !book.getSheetByName(n))) return false;
      const tt = book.getSheetByName('教師課表').getDataRange().getValues()[0] || [];
      const h = window.DaidiaoGas.normalizeHeaders_(tt);
      return h.includes('一1') && h.includes('一1班級');
    } catch (e) { return false; }
  }
  /** 依 SCHEMA 補上新增的空工作表（只有標題列），不重設整本、不改 localStorage 命名空間 */
  function ensureAdditiveSheets() {
    const schema = window.DaidiaoGas && window.DaidiaoGas.SCHEMA;
    if (!schema || !Shim.book) return false;
    let changed = false;
    Object.keys(schema).forEach(name => {
      if (Shim.book.getSheetByName(name)) return;
      const headers = schema[name] || [];
      const sh = Shim.book.insertSheet(name);
      if (headers.length) sh.getRange(1, 1, 1, headers.length).setValues([headers.slice()]);
      changed = true;
    });
    if (changed) Shim.saveBook();
    return changed;
  }
  /** 後加的系統設定項目（舊表試算表ID、同步保留帳號）：缺少就補在最後，不改既有設定、不改 SCHEMA_VERSION */
  function ensureAdditiveConfig() {
    const layout = window.DaidiaoGas && window.DaidiaoGas.CONFIG_LAYOUT;
    const sh = Shim.book && Shim.book.getSheetByName('系統設定');
    if (!layout || !sh) return false;
    const labels = sh.getDataRange().getValues().map(r => String(r[0]).trim());
    let changed = false;
    layout.forEach(row => { if (['舊表試算表ID', '同步保留帳號'].includes(row[0]) && !labels.includes(row[0])) { sh.appendRow(row.slice()); changed = true; } });
    if (changed) Shim.saveBook();
    return changed;
  }
  /** 後加的欄位（如教師email「畫面風格」）：缺少就補在最後，不改 SCHEMA_VERSION、不清空既有資料。 */
  function ensureAdditiveColumns() {
    const schema = window.DaidiaoGas && window.DaidiaoGas.SCHEMA;
    if (!schema || !Shim.book) return false;
    let changed = false;
    Object.keys(schema).forEach(name => {
      const sh = Shim.book.getSheetByName(name);
      const want = schema[name] || [];
      if (!sh || !want.length) return;
      if (sh.getLastRow() === 0) {
        sh.getRange(1, 1, 1, want.length).setValues([want.slice()]);
        changed = true;
        return;
      }
      const raw = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(h => String(h).trim());
      const have = {};
      raw.forEach(h => { if (h) have[h] = true; });
      want.forEach(h => {
        if (!h || have[h]) return;
        sh.getRange(1, sh.getLastColumn() + 1).setValue(h);
        have[h] = true;
        changed = true;
      });
    });
    if (changed) Shim.saveBook();
    return changed;
  }
  function ensureBook(seed) {
    if (!seed && Shim.loadBook()) {
      if (bookLooksValid(Shim.book)) { ensureAdditiveSheets(); ensureAdditiveConfig(); ensureAdditiveColumns(); return; }
      // 同一個 key 但結構不對（資料被改壞、或舊版留下的）→ 重建
      Shim.setPendingNotice('單機版資料結構不符（可能是舊版留下的），已重設為新版範例資料。');
    } else if (!seed) {
      const old = Shim.dropLegacy();
      if (old.length) Shim.setPendingNotice('偵測到舊版單機版留在瀏覽器裡的資料，新版的試算表結構不同（舊資料會讓課表變空白），已自動改用新版範例資料。');
    }
    Shim.setBook(buildBook(seed || window.DAIDIAO_SEED));
    const p = Shim.props();
    p.ALLOW_MOCK_TOKEN = 'true';
    p.FRONTEND_URL = new URL('index.html', location.href).href;
    p.DATA_VERSION = p.DATA_VERSION || '0';
    p.SCHEMA_VERSION = String(Shim.SCHEMA_VERSION);
    Shim.saveProps(p);
    ensureAdditiveConfig();
    ensureAdditiveColumns();
  }

  // ====================================================================
  // 模擬「舊表」（單機版的「從舊表同步」用）：形狀比照真的舊試算表——
  //   舊標題（寄/申請人、教師、班級/屬性 重複）、舊的「已取消」列寄信欄錯位、重複流水號、#N/A、申請表是空的、
  //   舊設定項目（承辦人姓名當管理員名單、舊的網址／後台）。資料全是虛構（email 一律 demo…@pjhs.tyc.edu.tw）。
  //   舊表在模擬器裡是唯讀的（任何寫入都會丟錯），可用 DaidiaoMock.setLegacy(obj) 換成自訂內容（測試用）。
  // ====================================================================
  const LEGACY_DEMO_ID = '1JFphi18-6m3pk6CY3WShShuH2yMWsD2J0RKsZoIt_3A';   // 與 gas/Setup.gs CONFIG_LAYOUT 預設的舊表ID相同
  const KEY_LEGACY = Shim.keys.book.replace(/book$/, 'legacy');
  /** 正規化後的唯一標題 → 舊表的重複標題寫法 */
  function legacyHeader(h) {
    if (/^寄信_/.test(h)) return '寄';
    if (/^收件人_/.test(h)) return h.replace(/^收件人_/, '');
    if (h === '教師(對照)') return '教師';
    if (/^[一二三四五][1-8]班級$/.test(h)) return '班級';
    if (/^[一二三四五][1-8]屬性$/.test(h)) return '屬性';
    return h;
  }
  const FUND_COLS = ['經費別', '公文確認', '公文文號', '公文附件'];
  const PAID_MARK_COL = '已登錄';   // 新表才有，舊表模擬不帶此欄
  const tp = (y, m, d, hh, mm) => new Date(Date.UTC(y, m - 1, d, (hh || 0) - 8, mm || 0));
  function buildLegacySheets(seed) {
    const G = window.DaidiaoGas, S = G.SCHEMA, sheets = {};
    const table = (names, rows) => [names.map(legacyHeader)].concat(rows.map(o => names.map(h => (h in o ? o[h] : ''))));
    // 教師課表：seed 20 位 + 新進教師（有課）+ 2 位沒代碼沒課表的實習老師
    const tt = seed.sheets['教師課表'];
    const ttRows = tt.rows.map(o => Object.assign({}, o));
    ttRows.push({ 代碼: 799, 教師: '舊表新進教師', 職稱: '專任', 基本鐘點: 16, 已配鐘點: 2, 超鐘點: 0, 輔導: 0, 實支: 0, '教師(對照)': '舊表新進教師', 一1: '國語文', 一1班級: 101, 二2: '國語文', 二2班級: 102 });
    ['實習老師甲', '實習老師乙'].forEach(n => ttRows.push({ 教師: n, 職稱: '實習老師', '教師(對照)': n }));
    sheets['教師課表'] = table(S['教師課表'], ttRows);
    // 教師email：seed + 新進教師 + 一位 email 是 #N/A 的外師
    const em = seed.sheets['教師email'].rows.map(o => Object.assign({}, o));
    em.push({ 教師: '舊表新進教師', email: 'demo799@pjhs.tyc.edu.tw' }, { 教師: '外師甲', email: '#N/A' });
    sheets['教師email'] = table(S['教師email'], em);
    // 系統設定：舊表只有 13 項；承辦人姓名當管理員名單；網址／後台是舊系統的
    const keep = ['項目', '目前年份(民國)', '目前月份', '當月目前最大序號', '調課注意事項', '代課注意事項', '假別選項', '承辦人姓名', '承辦人分機', '承辦人email', '代調課系統網址', '代調課系統後台', '代課單說明文字(班級)', '調課單說明文字(班級)'];
    const grid = seed.sheets['系統設定'].grid.filter(r => keep.includes(String(r[0])));
    const over = { '當月目前最大序號': [52, 122], '調課注意事項': ['【舊表】1.申請調課請務必先確認雙方意願\n2.沒有防衝堂偵測，請老師務必自行確認是否衝堂', ''], '代課注意事項': ['【舊表】1.申請代課請務必先確認雙方意願\n2.如果是公派代課，請寫在備註', ''],
      '代調課系統網址': ['https://script.google.com/macros/s/DEMO-LEGACY-WEBAPP/exec', ''], '代調課系統後台': ['https://docs.google.com/spreadsheets/d/' + LEGACY_DEMO_ID + '/edit', ''],
      '承辦人姓名': ['張英傑', '黃世豪', '管理員', '鍾名茹'] };
    sheets['系統設定'] = grid.map(r => { const o = over[String(r[0])]; return o ? [r[0]].concat(o) : r.slice(); });
    // 申請表：舊表目前是空的（只有標題列）
    sheets['調課申請'] = table(S['調課申請'], []);
    sheets['代課申請'] = table(S['代課申請'].filter(h => !FUND_COLS.includes(h) && h !== PAID_MARK_COL), []);
    // 調課紀錄
    const T = ['王怡君', '李俊宏', '陳美玲', '林志明', '葉慧敏', '張雅婷', '莊承恩', '吳建華'];
    const wk = ['星期一', '星期二', '星期三', '星期四', '星期五'];
    const swaps = [];
    for (let i = 0; i < 8; i++) {
      const a = T[i % 8], b = T[(i + 3) % 8], ok = i < 6;
      swaps.push({ 流水號: 'A115090' + String(i + 1).padStart(2, '0'), 申請時間: tp(2026, 9, 7 + i, 10, i), 申請人: a, 調課師: a, 原日期: tp(2026, 9, 14 + i), 原星期: wk[i % 5], 原節次: '第' + (1 + i % 8) + '節', 原班級: 101 + i % 3, 原課程: '數學',
        被調師: b, 調日期: tp(2026, 9, 21 + i), 調星期: wk[(i + 1) % 5], 調節次: '第' + (2 + i % 6) + '節', 調班級: 101 + i % 3, 調課程: '英語文', 備註: i === 1 ? '參加研習故調課' : '',
        審核結果: ok ? '審核通過' : '審核未過', 審核未過原因: ok ? '' : (i === 6 ? '10/13為段考' : '打錯'),
        寄信_申請人: '☑', 收件人_申請人: a, 寄信_調課教師: ok ? '☑' : '', 收件人_調課教師: ok ? a : '', 寄信_被調課教師: ok ? '☑' : '', 收件人_被調課教師: ok ? b : '', 封存時間: tp(2026, 9, 8 + i, 19, 22), 取消封存: false });
    }
    sheets['調課紀錄'] = table(S['調課紀錄'], swaps);
    // 代課紀錄（共 24 列：含 3 列錯位的「已取消」、1 組重複流水號 B11509073、一位數後綴、一個舊假別）
    const subs = [];
    const mk = (serial, i, o) => {
      const ap = T[i % 8], orig = T[(i + 1) % 8], sub = T[(i + 2) % 8];
      return Object.assign({ 流水號: serial, 申請時間: tp(2026, 9, 1 + i % 20, 14, 21), 申請人: ap, 原授課: orig, 代課師: sub, 日期: '2026-09-' + String(2 + i % 20).padStart(2, '0') + '(' + wk[i % 5] + ')', 節次: '第' + (1 + i % 8) + '節', 班級: 101 + i % 3, 科目: '數學', 屬性: i % 3 === 0 ? '兼課' : '',
        假別: '事假(一般)', 備註: '', 審核結果: '審核通過', 審核未過原因: '', 自付鐘點: '否', 寄信_申請人: '☑', 收件人_申請人: ap, 寄信_原授課教師: '☒', 收件人_原授課教師: orig, 寄信_代課教師: '☑', 收件人_代課教師: sub, 封存時間: tp(2026, 9, 3 + i % 20, 19, 27), 取消封存: false }, o || {});
    };
    const cancelled = (serial, i, when) => mk(serial, i, { 審核結果: '已取消', 自付鐘點: '否', 寄信_申請人: when, 收件人_申請人: '使用者自行取消', 寄信_原授課教師: '', 收件人_原授課教師: '', 寄信_代課教師: '', 收件人_代課教師: '', 封存時間: '', 取消封存: '' });
    for (let i = 1; i <= 12; i++) subs.push(mk('B115090' + String(i).padStart(2, '0'), i));
    subs.push(mk('B11509013', 13, { 審核結果: '審核未過', 審核未過原因: '段考請通知試務組', 寄信_代課教師: '', 收件人_代課教師: '' }));
    subs.push(mk('B11509014', 14, { 審核結果: '審核未過', 審核未過原因: '重複申請' }));
    subs.push(mk('B11509015', 15, { 審核結果: '審核未過', 審核未過原因: '' }));
    subs.push(mk('B11509016-01', 16), mk('B11509016-02', 16));
    subs.push(mk('B11510003-1', 17, { 假別: '加班補休' }));
    subs.push(mk('B11509073', 18, { 審核結果: '審核未過', 審核未過原因: '當日無輔導課' }));
    subs.push(cancelled('B11509073', 19, tp(2026, 9, 29, 13, 30)));
    subs.push(cancelled('B11509074', 20, tp(2026, 9, 29, 13, 31)));
    subs.push(cancelled('B11511036', 21, tp(2026, 11, 12, 14, 24)));
    subs.push(mk('B11509076', 22), mk('B11511043', 23));
    sheets['代課紀錄'] = table(S['代課紀錄'].filter(h => !FUND_COLS.includes(h) && h !== PAID_MARK_COL), subs);
    return { order: ['調課申請', '代課申請', '教師課表', '系統設定', '調課紀錄', '代課紀錄', '教師email'], sheets };
  }
  function legacyObj() {
    const raw = window.localStorage.getItem(KEY_LEGACY);
    if (raw) { try { return JSON.parse(raw, Shim.revive); } catch (e) { /* 壞掉就改用內建 */ } }
    return buildLegacySheets(window.DAIDIAO_SEED);
  }
  Shim.legacyProvider = function (id) {
    if (id !== LEGACY_DEMO_ID && id !== 'DEMO_LEGACY_SHEET') return null;
    return Shim.makeReadOnlyBook(legacyObj(), '舊代調課系統（模擬舊表，唯讀）', id);
  };

  // 參數/回傳都經過 JSON（與 GAS 的 doPost 序列化一致）
  const clone = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));

  window.DaidiaoMock = {
    /** 與正式 GAS /exec 相同的契約 */
    handle(req) {
      ensureBook();
      Shim.notices = [];
      const res = window.DaidiaoGas.handleRequest_(clone(req));
      if (Shim.dirty) Shim.saveBook();
      const out = clone(res);
      if (Shim.notices.length) out.notices = Shim.notices.slice();
      return out;
    },
    /** 模擬試算表頁：直接改儲存格，並觸發 processOnEdit（可安裝的 onEdit 觸發器） */
    editCell(sheetName, row, col, value) {
      ensureBook();
      Shim.notices = [];
      const sh = Shim.book.getSheetByName(sheetName);
      const range = sh.getRange(row, col);
      range.setValue(value);
      Shim.saveBook();
      try { window.DaidiaoGas.processOnEdit({ range, value, source: Shim.book }); } catch (e) { Shim.notices.push({ type: 'toast', text: '觸發器錯誤：' + e.message }); }
      if (Shim.dirty) Shim.saveBook();
      return Shim.notices.slice();
    },
    /** 這個 email 在模擬試算表「教師email」裡嗎（依標題找欄） */
    knownEmail(email) {
      ensureBook();
      const g = Shim.book.getSheetByName('教師email'); if (!g) return false;
      const v = g.getDataRange().getValues(); const ei = v[0].findIndex(h => /^e-?mail$/i.test(String(h).trim()));
      return ei >= 0 && v.slice(1).some(r => String(r[ei]).trim().toLowerCase() === String(email).trim().toLowerCase());
    },
    getBook() { ensureBook(); return JSON.parse(JSON.stringify(Shim.book.toJSON(), Shim.replacer), Shim.revive); },
    /** 重設；可傳入自訂 seed（測試：打亂欄位順序、插入額外欄位、舊版重複標題） */
    reset(seed) { Shim.clearAll(); window.localStorage.removeItem(KEY_LEGACY); ensureBook(seed); },
    /** 模擬舊表：取得 / 換成自訂內容（{order, sheets:{名稱: 2D 陣列}}）/ 還原內建 */
    getLegacy() { return JSON.parse(JSON.stringify(legacyObj(), Shim.replacer), Shim.revive); },
    setLegacy(obj) { window.localStorage.setItem(KEY_LEGACY, JSON.stringify(obj, function (k, v) { const raw = this[k]; return raw instanceof Date ? { $d: raw.getTime() } : v; })); },
    resetLegacy() { window.localStorage.removeItem(KEY_LEGACY); },
    LEGACY_DEMO_ID,
    buildBook, ensureBook
  };
})();
