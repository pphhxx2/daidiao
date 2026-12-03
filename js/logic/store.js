/**
 * store.js — 前端資料層：透過薄後端 API 讀寫試算表（一律「依標題」）。
 *  - Store.load([...表名])     讀表（教師課表/系統設定/週次設定/教師email 會快取 60 秒）
 *  - openTable_(表名)          與 gas/Db.gs 相同介面：col/has/need/rows()/findBySerial()；寫入會排進 Store.ops
 *  - Store.commit()            把累積的寫入一次送到後端（同一把鎖；有 expect 的欄位做樂觀鎖檢查）
 * 欄位別名、標題正規化、系統設定的項目名稱都來自 shared.gen.js（由 gas/Db.gs 產生，前後端同一份）。
 */
(function () {
  const STATIC = ['教師課表', '系統設定', '週次設定', '段考日', '教師email'];
  const TTL = 60 * 1000;
  const Store = { cache: {}, loadedAt: {}, ops: [], me: null };

  function decode(tbl) {
    if (!tbl) return null;
    const rows = tbl.rows.map(r => {
      const raw = [], disp = [];
      r.v.forEach(v => {
        if (v && typeof v === 'object' && '$d' in v) { raw.push(new Date(v.$d)); disp.push(v.t); }
        else { raw.push(v === null || v === undefined ? '' : v); disp.push(v === true ? 'TRUE' : v === false ? 'FALSE' : String(v === null || v === undefined ? '' : v)); }
      });
      return { rowNum: r._row, raw, disp };
    });
    return { headers: tbl.headers, rawHeaders: tbl.rawHeaders, rows };
  }

  Store.load = async function (names, opt) {
    opt = opt || {};
    const now = Date.now();
    const need = names.filter(n => opt.force || !(n in Store.cache) || !STATIC.includes(n) || now - Store.loadedAt[n] > TTL);
    if (!need.length) return;
    const res = await window.DaidiaoApi.call('read', { tables: need });
    Store.me = res.me;
    need.forEach(n => { Store.cache[n] = decode(res.tables[n]); Store.loadedAt[n] = now; });
    if (need.includes('系統設定') && window.DaidiaoTheme) window.DaidiaoTheme.syncFromStore();
  };
  Store.invalidate = function (names) { (names || Object.keys(Store.cache)).forEach(n => { if (!STATIC.includes(n) || !names) delete Store.cache[n]; }); };
  Store.invalidateAll = function () { Store.cache = {}; };

  /** 送出累積的寫入。回傳後端每個 op 的結果陣列 */
  Store.commit = async function (extraOps) {
    const ops = Store.ops.concat(extraOps || []);
    Store.ops = [];
    if (!ops.length) return [];
    try {
      const res = await window.DaidiaoApi.call('write', { ops });
      return res.results;
    } finally {
      const touched = new Set();
      ops.forEach(o => [o.table, o.from, o.to].forEach(n => n && touched.add(n)));
      if (ops.some(o => o.op === 'config')) touched.add('系統設定');
      touched.add('修改紀錄');
      touched.forEach(n => { delete Store.cache[n]; });
    }
  };
  Store.discard = function () { Store.ops = []; };

  // 合併同一列的 update，第一次修改該格時記下原值當作 expect（樂觀鎖）
  function queueUpdate(table, key, header, value, oldDisp, opt) {
    const k = JSON.stringify(key);
    let op = Store.ops.find(o => o.op === 'update' && o.table === table && JSON.stringify(o.key) === k);
    if (!op) { op = { op: 'update', table, key, set: {}, expect: {} }; Store.ops.push(op); }
    if (!(header in op.set) && !(opt && opt.noExpect)) op.expect[header] = oldDisp;
    op.set[header] = value;
  }

  /** 與 gas/Db.gs openTable_ 相同的讀取介面（資料來自 Store.cache） */
  function openTable_(name) {
    const tbl = Store.cache[name];
    if (tbl === undefined) throw new Error(`[前端] 尚未載入工作表：${name}（Store.load 漏列）`);
    if (tbl === null) return null;
    const headers = tbl.headers, idx = {};
    headers.forEach((h, i) => { if (h && !(h in idx)) idx[h] = i; });
    const t = { name, headers, idx };
    t.col = (key) => { const al = FIELD_ALIASES_[key] || [key]; for (const a of al) if (a in idx) return idx[a]; return -1; };
    t.has = (key) => t.col(key) !== -1;
    t.need = function () {
      const miss = Array.from(arguments).filter(k => t.col(k) === -1);
      if (miss.length) throw new Error(`[${name}] 找不到欄位標題：${miss.map(k => (FIELD_ALIASES_[k] || [k])[0]).join('、')}`);
    };
    const wrap = (r) => ({
      rowNum: r.rowNum, raw: r.raw, disp: r.disp, _r: r,
      v: (key) => { const c = t.col(key); return c < 0 ? '' : r.raw[c]; },
      d: (key) => { const c = t.col(key); return c < 0 ? '' : String(r.disp[c]); }
    });
    t.rows = () => tbl.rows.map(wrap);
    t.findBySerial = (serial) => { const s = String(serial).trim(); return t.rows().find(r => r.d('serial').trim() === s) || null; };
    // ---- 寫入（排進 Store.ops；以流水號定位） ----
    const keyOf = (r) => { const s = r.d('serial').trim(); if (!s) throw new Error(`[${name}] 第 ${r.rowNum} 列沒有流水號，無法定位`); return { serial: s }; };
    t.set = (r, key, value, opt) => {
      const c = t.col(key);
      if (c < 0) { if (opt && opt.optional) return; throw new Error(`[${name}] 找不到欄位標題：${(FIELD_ALIASES_[key] || [key])[0]}`); }
      queueUpdate(name, keyOf(r), headers[c], value, r.disp[c], opt);
      r._r.raw[c] = value; r._r.disp[c] = value === true ? 'TRUE' : value === false ? 'FALSE' : String(value);
    };
    t.append = (obj, opt) => { Store.ops.push(Object.assign({ op: 'append', table: name, rows: [obj] }, opt || {})); };
    return t;
  }

  // ---------------- 系統設定（key/value） ----------------
  function cfgRows_() {
    const t = Store.cache['系統設定'];
    if (!t) return null;
    const kc = Math.max(0, t.headers.indexOf('項目'));
    return { t, kc };
  }
  function cfgRow_(key) {
    const c = cfgRows_(); if (!c) return null;
    const names = CONFIG_KEYS_[key] || [key];
    const r = c.t.rows.find(r => names.includes(String(r.raw[c.kc]).replace(/\n/g, '').trim()));
    return r ? { r, c } : null;
  }
  function cfg_(key, kind, defVal) {
    const f = cfgRow_(key); const dv = defVal === undefined ? '' : defVal;
    if (!f) return dv;
    let col = -1;
    for (const n of CONFIG_COLS_[kind || 'swap']) { col = f.c.t.headers.indexOf(n); if (col !== -1) break; }
    if (col === -1) col = f.c.kc + (kind === 'sub' ? 2 : 1);
    const v = f.r.raw[col];
    return (v === '' || v === null || v === undefined) ? dv : v;
  }
  function cfgList_(key) {
    const f = cfgRow_(key); if (!f) return null;
    return f.r.raw.slice(f.c.kc + 1).map(v => String(v).trim()).filter(String);
  }
  function getAdminNames_() { const l = cfgList_('admins'); return (l && l.length) ? l : (cfgList_('contactName') || []); }
  function getSuperAdminNames_() { const l = cfgList_('superAdmins'); return (l && l.length) ? l : []; }   // 名單列缺失時不要把全部管理員當系統管理員
  function currentOpenWindow_() { return openWindowFromValues_(cfg_('openStart'), cfg_('openEnd'), new Date()); }
  function isOpenWindowUnrestrictedName_(isAdmin, name) {
    if (isAdmin) return true;
    const n = String(name || '').trim();
    const supers = getSuperAdminNames_();
    return !!(n && supers.indexOf(n) !== -1);
  }

  // ---------------- 經費別（[需求#7] 業務規則） ----------------
  function transferAttrs_() { const l = cfgList_('transferAttrs'); return (l && l.length) ? l : ['兼課', '輔導', '實支']; }
  function isTransferAttr_(attr) { const a = String(attr || '').trim(); return !!a && transferAttrs_().some(x => a === x || a.includes(x)); }
  /** [需求#7] 經費別「標示」（只用於顯示，不影響審核流程、統計與金額）：
   *  審核選「自付」→ 自付（不論屬性）；選「公費」→ 課程屬性 ∈ 學校移撥屬性 ? 學校移撥 : 公費派代 */
  function classifyFund_(attr, selfPay) { if (isTrue_(selfPay)) return '自付'; return isTransferAttr_(attr) ? '學校移撥' : '公費派代'; }
  function payRates_() { return { normal: Number(cfg_('payNormal', 'sub', 505)) || 505, p8: Number(cfg_('payP8', 'sub', 660)) || 660 }; }

  // ---------------- 日期工具 ----------------
  const pad2_ = (n) => String(n).padStart(2, '0');
  function parseDate_(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? null : new Date(v.getTime());
    let s = String(v || '').trim();
    if (!s) return null;
    s = s.split('(')[0].trim();
    const iso = s.match(/^(\d{4})[\/\-](\d{2})[\/\-](\d{2})T([0-9:.]+)(Z|[+-]\d{2}:?\d{2})$/i);
    if (iso) {
      const d = new Date(s.replace(/\//g, '-'));
      return isNaN(d.getTime()) ? null : d;
    }
    const zh = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\s*(上午|下午|AM|PM)\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
    if (zh) {
      let hh = +zh[5];
      if (/下午|PM/i.test(zh[4])) { if (hh < 12) hh += 12; }
      else if (hh === 12) hh = 0;
      const d = new Date(+zh[1], +zh[2] - 1, +zh[3], hh, +zh[6], +(zh[7] || 0));
      return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s.replace(/-/g, '/'));
    return isNaN(d.getTime()) ? null : d;
  }
  function ymd_(d) { return d ? `${d.getFullYear()}-${pad2_(d.getMonth() + 1)}-${pad2_(d.getDate())}` : ''; }
  /** Asia/Taipei calendar Y/M/D of an instant. */
  function taipeiPartsFromInstant_(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return null;
    const t = new Date(d.getTime() + 8 * 3600000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }
  /**
   * 純日期欄（原日期／被調日期／調日期／日期／段考日等）的曆日。
   * Date 或帶 Z／時區位移的 ISO：用 Asia/Taipei 的日曆日（例如 2026-12-07T16:00:00.000Z＝台北 12/8 00:00）。
   * 不含時區的字串（YYYY-MM-DD、YYYY/M/D、2026/12/8 下午 4:00:00、2026/12/08 16:00、2026-12-02(星期三)）：
   * 以字面上的年月日為準，忽略後面的時刻。試算表裡常見 15:00／16:00，是美國太平洋時區的午夜
   * 被當成同一曆日的本地時間寫入或顯示，不是真實的 15/16 點上課時段。
   */
  function dateOnlyParts_(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) return taipeiPartsFromInstant_(v);
    const s = String(v).trim();
    if (!s) return null;
    const iso = s.match(/^(\d{4})[\/\-](\d{2})[\/\-](\d{2})T([0-9:.]+)(Z|[+-]\d{2}:?\d{2})$/i);
    if (iso) {
      const inst = new Date(s.replace(/\//g, '-'));
      return taipeiPartsFromInstant_(inst);
    }
    const m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) return { y: +m[1], m: +m[2], d: +m[3] };
    const d = parseDate_(v);
    return d ? taipeiPartsFromInstant_(d) : null;
  }
  function fmtDateOnly_(v) {
    const p = dateOnlyParts_(v);
    return p ? `${p.y}/${pad2_(p.m)}/${pad2_(p.d)}` : '';
  }
  function ymdDateOnly_(v) {
    const p = dateOnlyParts_(v);
    return p ? `${p.y}-${pad2_(p.m)}-${pad2_(p.d)}` : '';
  }
  function fmtDateOnlyWithWeekday_(v, wdNames) {
    const p = dateOnlyParts_(v);
    if (!p) return '';
    const wd = (wdNames || [])[new Date(p.y, p.m - 1, p.d).getDay()] || '';
    return wd ? `${p.y}-${pad2_(p.m)}-${pad2_(p.d)}(${wd})` : `${p.y}-${pad2_(p.m)}-${pad2_(p.d)}`;
  }
  function mondayOf_(d) { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = m.getDay() || 7; m.setDate(m.getDate() - wd + 1); return m; }
  function sameWeek_(a, b) { return a && b && ymd_(mondayOf_(a)) === ymd_(mondayOf_(b)); }
  const periodNum_ = (v) => parseInt(String(v).replace(/\D/g, '')) || -1;

  // ---------------- 週次設定（[需求#3] 班會/社團） ----------------
  function weekTypeOf_(dateVal) {
    const d = parseDate_(dateVal); if (!d) return '';
    const t = Store.cache['週次設定'];
    if (t) {
      const tb = openTable_('週次設定');
      const hit = tb.rows().find(r => { const s = parseDate_(r.v('weekStart')); return s && sameWeek_(s, d); });
      if (hit && String(hit.v('weekType')).trim()) return String(hit.v('weekType')).trim();
    }
    return String(cfg_('clubDefault', 'swap', '') || '').trim();
  }
  function clubMarkers_() { const l = cfgList_('clubMarker'); return (l && l.length) ? l : ['班會']; }
  function clubSlots_() {
    const l0 = cfgList_('clubSlots'); const l = (l0 && l0.length) ? l0 : ['三5', '三6'];
    return l.map(k => { const m = String(k).match(/^([一二三四五])([1-8])$/); return m ? { d: TT_DAYS_.indexOf(m[1]), p: +m[2] - 1 } : null; }).filter(Boolean);
  }

  // ---------------- 教師課表（寬表，依「一1」「一1班級」「一1屬性」標題） ----------------
  function loadTimetable_() {
    const t = openTable_('教師課表');
    if (!t) throw new Error('找不到工作表：教師課表');
    t.need('tname');
    const slotCols = [];
    for (let d = 0; d < 5; d++) {
      slotCols[d] = [];
      for (let p = 0; p < 8; p++) {
        const k = TT_DAYS_[d] + (p + 1);
        slotCols[d][p] = { course: k in t.idx ? t.idx[k] : -1, cls: (k + '班級') in t.idx ? t.idx[k + '班級'] : -1, attr: (k + '屬性') in t.idx ? t.idx[k + '屬性'] : -1 };
      }
    }
    // [需求#3] 班會/社團：課表只在第一個節次（預設三5）寫「班會」，其餘節次（三6）空白 → 讀取時自動補成同一個活動（不改試算表）
    const club = clubSlots_(), markers = clubMarkers_();
    const isClubKey = (d, p) => club.findIndex(s => s.d === d && s.p === p);
    const teachers = t.rows().map(r => {
      const name = String(r.v('tname') || '').trim();
      const rawSlot = (d, p) => {
        const sc = slotCols[d] && slotCols[d][p];
        const g = (c) => (sc && c >= 0) ? String(r.raw[c] === null || r.raw[c] === undefined ? '' : r.raw[c]).trim() : '';
        return { course: sc ? g(sc.course) : '', className: sc ? g(sc.cls) : '', attr: sc ? g(sc.attr) : '' };
      };
      const first = club.length ? rawSlot(club[0].d, club[0].p) : null;
      const hasClub = !!(first && first.course && markers.some(m => first.course.includes(m)));
      return {
        name, code: String(r.v('code') || '').trim(), title: String(r.v('title') || '').trim(), hasClub,
        homeroomClass: hasClub ? first.className : '',   // 三5 有班會的老師一定是該班導師
        slot(d, p) {
          const s = rawSlot(d, p);
          const k = isClubKey(d, p);
          if (!hasClub || k < 0) return s;
          if (k === 0) return Object.assign(s, { club: true });
          if (s.course || s.className) return Object.assign(s, { clubConflict: true });   // 防呆：三6 已經有別的課（依規定不會發生）→ 保留原本的課
          return { course: first.course, className: first.className, attr: first.attr, club: true, derived: true };
        }
      };
    }).filter(x => x.name);
    const missing = [];
    for (let d = 0; d < 5; d++) for (let p = 0; p < 8; p++) if (slotCols[d][p].course === -1) missing.push(TT_DAYS_[d] + (p + 1));
    return { teachers, missing, find: (name) => teachers.find(x => x.name === String(name).trim()) || null,
      homeroomOf: (cls) => (teachers.find(x => x.homeroomClass && x.homeroomClass === String(cls).trim()) || {}).name || '' };
  }

  Object.assign(window, { Store, openTable_, cfg_, cfgList_, getAdminNames_, getSuperAdminNames_, currentOpenWindow_, isOpenWindowUnrestrictedName_, transferAttrs_, isTransferAttr_, classifyFund_, payRates_,
    parseDate_, ymd_, dateOnlyParts_, fmtDateOnly_, ymdDateOnly_, fmtDateOnlyWithWeekday_, mondayOf_, sameWeek_, periodNum_, weekTypeOf_, clubSlots_, clubMarkers_, loadTimetable_ });
})();
