/**
 * gas-shim.js — 在瀏覽器裡模擬 Apps Script 的服務（SpreadsheetApp / Utilities / Session / LockService /
 * MailApp / PropertiesService / ScriptApp / ContentService / UrlFetchApp）。
 * 試算表資料存在 localStorage。只供單機版預覽；正式上線時由真正的 GAS 執行 gas/*.gs。
 */
(function () {
  const LS = window.localStorage;
  // 資料結構版本：試算表結構（標題、工作表）有不相容的變動時 +1。
  // 只加工作表／欄位（例如「段考日」）不要 +1：會改 localStorage 命名空間（DAIDIAO.sN.*），把既有 s2 資料當成舊版清掉。
  // 後加的空表由 mock-backend ensureAdditiveSheets / GAS setupDatabase 補上。
  // localStorage 的 key 依「系統 + 結構版本」分開：用 file:// 直接開檔時，同一台電腦所有本機檔案共用同一份 localStorage，
  // 舊版單機版留下的資料不能被新版拿來用（v1 的課表標題、email 都不同，會讓課表全部空白）。
  const SCHEMA_VERSION = 2;
  const NS = 'DAIDIAO.s' + SCHEMA_VERSION + '.';
  const KEY_BOOK = NS + 'book', KEY_PROPS = NS + 'props', KEY_OUTBOX = NS + 'outbox', KEY_SEL = NS + 'selectedCell', KEY_TOKEN = NS + 'token', KEY_NOTICE = NS + 'pendingNotice';
  // 舊版留下的 key（v1：DAIDIAO_BOOK_V1…；或其他結構版本的 DAIDIAO.sN.*）
  const isLegacyKey = (k) => /^DAIDIAO_(BOOK|PROPS|OUTBOX)_V\d+$|^DAIDIAO_(TOKEN|SELECTED_CELL)$/.test(k) || (/^DAIDIAO\.s\d+\./.test(k) && !k.startsWith(NS));
  const Shim = { notices: [], book: null };

  const colToNum = (s) => s.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  function parseA1(a1) {
    const m = String(a1).replace(/\$/g, '').match(/^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?$/);
    if (!m) throw new Error('mock 不支援的範圍：' + a1);
    const r1 = +m[2], c1 = colToNum(m[1]);
    const r2 = m[4] ? +m[4] : r1, c2 = m[3] ? colToNum(m[3]) : c1;
    return [Math.min(r1, r2), Math.min(c1, c2), Math.abs(r2 - r1) + 1, Math.abs(c2 - c1) + 1];
  }
  const blank = (v) => v === '' || v === null || v === undefined;
  function display(v) {
    if (v === true) return 'TRUE';
    if (v === false) return 'FALSE';
    if (blank(v)) return '';
    if (v instanceof Date) {   // 比照正式試算表的格式：有時間 → yyyy/M/d H:mm；只有日期 → yyyy-MM-dd
      const t = Utilities.formatDate(v, 'Asia/Taipei', 'HH:mm');
      return t === '00:00' ? Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd') : Utilities.formatDate(v, 'Asia/Taipei', 'yyyy/M/d H:mm');
    }
    return String(v);
  }

  /** 模擬 Google 試算表寫入時的自動判讀：日期字串 → Date、純數字 → Number（例：班級 "107" → 107） */
  function autoType(v) {
    if (typeof v !== 'string') return v;
    const s = v.trim();
    let m;
    if ((m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)))
      return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0) - 8, +(m[5] || 0), +(m[6] || 0)));
    if (/^-?\d+(\.\d+)?$/.test(s) && !/^0\d/.test(s) && s.length < 12) return Number(s);
    return v;
  }
  Shim.autoType = autoType;

  class Range {
    constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
    _get(i, j) { const row = this.sheet.data[this.r - 1 + i]; const v = row ? row[this.c - 1 + j] : undefined; return v === undefined || v === null ? '' : v; }
    _set(i, j, v) {
      const ri = this.r - 1 + i, ci = this.c - 1 + j, d = this.sheet.data;
      while (d.length <= ri) d.push([]);
      while (d[ri].length < ci) d[ri].push('');
      d[ri][ci] = (v === null || v === undefined) ? '' : autoType(v);
      Shim.dirty = true;
    }
    _each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(i, j); return this; }
    getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const r = []; for (let j = 0; j < this.nc; j++) r.push(this._get(i, j)); o.push(r); } return o; }
    getDisplayValues() { return this.getValues().map(r => r.map(display)); }
    getValue() { return this._get(0, 0); }
    getDisplayValue() { return display(this._get(0, 0)); }
    setValue(v) { return this._each((i, j) => this._set(i, j, v)); }
    setValues(vals) {
      if (vals.length !== this.nr || vals.some(r => r.length !== this.nc)) throw new Error('資料的列數或欄數與範圍不符（與 GAS 相同的錯誤）');
      return this._each((i, j) => this._set(i, j, vals[i][j]));
    }
    clearContent() { return this._each((i, j) => this._set(i, j, '')); }
    clear() { return this.clearContent(); }
    insertCheckboxes() { return this._each((i, j) => { const v = this._get(i, j); if (blank(v) || v === 'FALSE') this._set(i, j, false); else if (v === 'TRUE') this._set(i, j, true); }); }
    removeCheckboxes() { return this; }
    check() { return this._each((i, j) => this._set(i, j, true)); }
    uncheck() { return this._each((i, j) => this._set(i, j, false)); }
    isChecked() { return this._get(0, 0) === true; }
    getRow() { return this.r; } getColumn() { return this.c; } getNumRows() { return this.nr; } getNumColumns() { return this.nc; }
    getSheet() { return this.sheet; }
    getA1Notation() { return `R${this.r}C${this.c}`; }
    setFontColor() { return this; } setFontWeight() { return this; } setBackground() { return this; } setNumberFormat() { return this; }
    copyTo() { return this; }
  }

  class Sheet {
    constructor(name, data) { this.name = name; this.data = data || []; }
    getName() { return this.name; }
    getLastRow() { for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some(v => !blank(v))) return i + 1; return 0; }
    getLastColumn() { let m = 0; this.data.forEach(r => { for (let j = (r || []).length - 1; j >= 0; j--) if (!blank(r[j])) { m = Math.max(m, j + 1); break; } }); return m; }
    getMaxRows() { return Math.max(1000, this.data.length); }
    getMaxColumns() { return Math.max(26, this.getLastColumn()); }
    getRange(a, b, c, d) {
      if (typeof a === 'string') { const p = parseA1(a); return new Range(this, p[0], p[1], p[2], p[3]); }
      if (a < 1 || b < 1) throw new Error(`範圍座標無效（列 ${a}、欄 ${b}）— 通常是 indexOf 找不到欄位標題回傳 -1`);
      return new Range(this, a, b, c || 1, d || 1);
    }
    getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
    appendRow(row) { const r = this.getLastRow(); this.data.length = r; this.data.push(row.map(v => v === undefined || v === null ? '' : autoType(v))); Shim.dirty = true; return this; }
    deleteRow(n) { this.data.splice(n - 1, 1); Shim.dirty = true; return this; }
    setFrozenRows() { return this; } autoResizeColumns() { return this; }
    insertRowsAfter() { Shim.dirty = true; return this; }
  }

  class Book {
    constructor(obj) { this.sheets = {}; this.order = []; (obj.order || Object.keys(obj.sheets)).forEach(n => { this.sheets[n] = new Sheet(n, obj.sheets[n] || []); this.order.push(n); }); }
    getSheetByName(n) { return this.sheets[n] || null; }
    insertSheet(n) { if (!this.sheets[n]) { this.sheets[n] = new Sheet(n, []); this.order.push(n); Shim.dirty = true; } return this.sheets[n]; }
    getSheets() { return this.order.map(n => this.sheets[n]); }
    toast(msg, title) { Shim.notices.push({ type: 'toast', text: (title ? title + '：' : '') + msg }); }
    getName() { return this.readOnlyName || '代調課系統（模擬試算表）'; }
    getId() { return this.mockId || Shim.MOCK_NEW_SHEET_ID; }
    getSpreadsheetTimeZone() { return 'Asia/Taipei'; }
    toJSON() { const s = {}; this.order.forEach(n => s[n] = this.sheets[n].data); return { order: this.order, sheets: s }; }
  }

  Shim.MOCK_NEW_SHEET_ID = 'MOCK_NEW_SHEET';
  /** 模擬「舊表」：唯讀（任何寫入都丟錯，用來保證「從舊表同步」不會動到舊表）。資料由 mock-backend 的 Shim.legacyProvider 提供。 */
  Shim.makeReadOnlyBook = function (obj, name, id) {
    const b = new Book(obj);
    const deny = (m) => () => { throw new Error('舊表是唯讀：不可呼叫 ' + m + '（單機版模擬）'); };
    b.readOnlyName = name || '舊代調課系統（模擬舊表，唯讀）'; b.mockId = id || 'LEGACY'; b.readOnly = true; b.insertSheet = deny('insertSheet');
    b.order.forEach(n => {
      const sh = b.sheets[n];
      ['appendRow', 'deleteRow', 'insertRowsAfter'].forEach(m => { sh[m] = deny(m); });
      const gr = sh.getRange.bind(sh);
      sh.getRange = (...a) => { const r = gr(...a); ['setValue', 'setValues', 'clearContent', 'clear', 'insertCheckboxes', 'removeCheckboxes', 'check', 'uncheck', 'setNumberFormat', 'copyTo'].forEach(m => { r[m] = deny('getRange().' + m); }); return r; };
    });
    return b;
  };

  // ---------- 存取 localStorage ----------
  Shim.loadBook = function () {
    let raw = LS.getItem(KEY_BOOK);
    if (!raw) { Shim.book = null; return null; }
    Shim.book = new Book(JSON.parse(raw, Shim.revive)); Shim.dirty = false; return Shim.book;
  };
  // 日期存成 {"$d": 毫秒}，讀回來還原成 Date（GAS 的 getValues() 對日期儲存格回傳 Date）
  Shim.replacer = function (k, v) { const raw = this[k]; return raw instanceof Date ? { $d: raw.getTime() } : v; };
  Shim.revive = function (k, v) { return (v && typeof v === 'object' && '$d' in v && Object.keys(v).length <= 2) ? new Date(v.$d) : v; };
  Shim.saveBook = function () { if (Shim.book) LS.setItem(KEY_BOOK, JSON.stringify(Shim.book.toJSON(), Shim.replacer)); Shim.dirty = false; };
  Shim.setBook = function (obj) { Shim.book = new Book(obj); Shim.saveBook(); };
  Shim.props = function () { try { return JSON.parse(LS.getItem(KEY_PROPS) || '{}'); } catch (e) { return {}; } };
  Shim.saveProps = function (p) { LS.setItem(KEY_PROPS, JSON.stringify(p)); };
  Shim.outbox = function () { try { return JSON.parse(LS.getItem(KEY_OUTBOX) || '[]'); } catch (e) { return []; } };
  Shim.clearAll = function () { [KEY_BOOK, KEY_PROPS, KEY_OUTBOX, KEY_SEL].forEach(k => LS.removeItem(k)); };
  Shim.KEY_SEL = KEY_SEL;
  Shim.SCHEMA_VERSION = SCHEMA_VERSION;
  Shim.keys = { book: KEY_BOOK, props: KEY_PROPS, outbox: KEY_OUTBOX, sel: KEY_SEL, token: KEY_TOKEN, notice: KEY_NOTICE };
  /** 找出舊版單機資料的 key */
  Shim.legacyKeys = function () { const out = []; for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k && isLegacyKey(k)) out.push(k); } return out; };
  /** 移除舊版資料（避免 localStorage 容量不足；新版不會讀它們） */
  Shim.dropLegacy = function () { const ks = Shim.legacyKeys(); ks.forEach(k => LS.removeItem(k)); return ks; };
  Shim.setPendingNotice = function (t) { LS.setItem(KEY_NOTICE, t); };
  Shim.takePendingNotice = function () { const t = LS.getItem(KEY_NOTICE); if (t) LS.removeItem(KEY_NOTICE); return t; };

  // ---------- GAS 服務 ----------
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => Shim.book, getActive: () => Shim.book,
    openById: (id) => {   // 單機版：新表自己、或由 mock-backend 提供的模擬舊表；其他 ID 和真的 GAS 一樣開不起來
      id = String(id || '');
      if (id === Shim.MOCK_NEW_SHEET_ID) return Shim.book;
      const b = Shim.legacyProvider && Shim.legacyProvider(id);
      if (b) return b;
      throw new Error('找不到試算表，或沒有存取權限（ID：' + id + '）');
    },
    flush: () => {},
    getActiveRange: () => { const v = LS.getItem(KEY_SEL) || ''; return { getValue: () => v }; },
    getUi: () => ({ createMenu: () => ({ addItem() { return this; }, addToUi() {} }), showSidebar() {}, alert(m) { Shim.notices.push({ type: 'toast', text: m }); } }),
    CopyPasteType: { PASTE_FORMAT: 'PASTE_FORMAT', PASTE_NORMAL: 'PASTE_NORMAL' }
  };
  const pad = (n) => String(n).padStart(2, '0');
  const Utilities = {
    formatDate(date, tz, fmt) {
      const d = new Date(date); if (isNaN(d.getTime())) throw new Error('Invalid date');
      const t = new Date(d.getTime() + 8 * 3600000); // 本系統一律台北時間 (GMT+8)
      const map = { yyyy: t.getUTCFullYear(), MM: pad(t.getUTCMonth() + 1), M: t.getUTCMonth() + 1, dd: pad(t.getUTCDate()), d: t.getUTCDate(),
        HH: pad(t.getUTCHours()), H: t.getUTCHours(), mm: pad(t.getUTCMinutes()), ss: pad(t.getUTCSeconds()) };
      return fmt.replace(/yyyy|MM|M|dd|d|HH|H|mm|ss/g, (k) => String(map[k]));
    },
    sleep() {},
    base64Decode(s) { return { __b64: String(s || '') }; },   // 單機版：不真的解碼，交給 newBlob 保留 base64
    newBlob(bytes, mime, name) { return new Blob(bytes && bytes.__b64 !== undefined ? bytes.__b64 : '', mime, name); }
  };
  const Session = {
    getActiveUser: () => ({ getEmail: () => Shim.currentEmail || '' }),
    getEffectiveUser: () => ({ getEmail: () => 'owner@pjhs.tyc.edu.tw' }),
    getScriptTimeZone: () => 'Asia/Taipei'
  };
  const LockService = { getScriptLock: () => ({ waitLock() { return true; }, tryLock() { return true; }, releaseLock() {} }) };
  const PropertiesService = { getScriptProperties: () => ({
    getProperty: (k) => { const v = Shim.props()[k]; return v === undefined ? null : v; },
    setProperty(k, v) { const p = Shim.props(); p[k] = String(v); Shim.saveProps(p); return this; },
    getProperties: () => Shim.props()
  }) };
  const MailApp = {
    sendEmail(opt) {
      if (typeof opt === 'string') opt = { to: arguments[0], subject: arguments[1], body: arguments[2] };
      if (!opt.to) throw new Error('收件人為空');
      const box = Shim.outbox();
      box.unshift({ time: Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss'), to: opt.to, subject: opt.subject, name: opt.name || '', htmlBody: opt.htmlBody || '', body: opt.body || '',
        inlineImages: Object.keys(opt.inlineImages || {}).map(cid => { const b = opt.inlineImages[cid]; return { cid, name: b.getName(), mimeType: b.getContentType(), data: b.base64 }; }) });
      // [需求#11] 內嵌圖片很大：只保留最新幾封的圖，避免 localStorage 爆量；仍爆就再少留
      for (let keep = 20; keep >= 0; keep = keep > 4 ? keep - 8 : keep - 1) {
        const slim = box.slice(0, 100).map((m, i) => i < keep || !(m.inlineImages || []).some(x => x.data) ? m : Object.assign({}, m, { inlineImages: (m.inlineImages || []).map(x => Object.assign({}, x, { data: '' })), imagesPurged: true }));
        try { LS.setItem(KEY_OUTBOX, JSON.stringify(slim)); break; } catch (e) { if (keep === 0) throw e; }
      }
      Shim.notices.push({ type: 'mail', text: `📧 單機版不會真的寄信：給 ${opt.to} 的「${opt.subject}」已存到模擬寄件匣` });
    },
    getRemainingDailyQuota: () => 100
  };
  const ScriptApp = { getService: () => ({ getUrl: () => new URL('index.html', location.href).href }) };
  const ContentService = { MimeType: { JSON: 'JSON' }, createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }) };
  const UrlFetchApp = { fetch() { throw new Error('單機版不支援 UrlFetchApp'); } };
  // Utilities.newBlob(Utilities.base64Decode(b64), mime, name)：單機版保留 base64 供寄件匣預覽內嵌圖片
  class Blob { constructor(b64, mime, name) { this.base64 = b64; this.mime = mime; this.name = name || 'blob'; } setName(n) { this.name = n; return this; } getName() { return this.name; } getContentType() { return this.mime; } }
  const MimeType = { PNG: 'image/png', JPEG: 'image/jpeg', HTML: 'text/html' };
  const HtmlService = { createHtmlOutput(html) { return { getContent: () => String(html || '') }; },
    createHtmlOutputFromFile() { throw new Error('單機版不使用 HtmlService'); }, createTemplateFromFile() { throw new Error('單機版不使用 HtmlService'); }, XFrameOptionsMode: {}, SandboxMode: {} };

  Shim.services = { SpreadsheetApp, Utilities, Session, LockService, PropertiesService, MailApp, ScriptApp, ContentService, UrlFetchApp, HtmlService, MimeType };
  window.DaidiaoShim = Shim;
})();
