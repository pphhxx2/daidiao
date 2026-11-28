/**
 * standalone-bar.js — 單機版工具列（左下角）：切換登入身分、模擬試算表、模擬寄件匣、重設資料；
 * 並提供 DaidiaoToast（正式版與單機版都會用：切換畫面風格、後端 notices、寄信被攔截等）。
 * Toast 樣式一律注入（不依賴單機工具列是否顯示）；正式版先前漏掉這段 CSS，提示會變成頁面中間的全寬色條。
 */
(function () {
  const LS = window.localStorage;
  const MOCK_DATE_KEY = ((window.DaidiaoShim && window.DaidiaoShim.keys && String(window.DaidiaoShim.keys.token || '').replace(/token$/, '')) || 'DAIDIAO.s2.') + 'mockDate';
  const LEGACY_MOCK_DATE_KEY = 'DAIDIAO_MOCK_DATE';
  function readMockDate_() {
    try {
      const cur = LS.getItem(MOCK_DATE_KEY);
      if (cur) return cur;
      const old = LS.getItem(LEGACY_MOCK_DATE_KEY);
      if (old) { try { LS.setItem(MOCK_DATE_KEY, old); } catch (e) {} return old; }
    } catch (e) {}
    return '';
  }
  // 若有設定測試用模擬日期（YYYY-MM-DD），包裝 Date() 讓無參數 new Date() 與 Date.now() 指向該日
  (function initMockDate() {
    if (window.DAIDIAO_TEST_TOOLS !== true) return;
    if (window.DaidiaoApi && !window.DaidiaoApi.isMock()) return;
    const val = (readMockDate_() || '').trim();
    const m = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return;
    const RealDate = window.Date;
    const realNow = new RealDate();
    const realMidnight = new RealDate(realNow.getFullYear(), realNow.getMonth(), realNow.getDate()).getTime();
    const targetMidnight = new RealDate(+m[1], +m[2] - 1, +m[3]).getTime();
    const offset = targetMidnight - realMidnight;
    function MockDate(...args) {
      if (new.target) {
        return args.length === 0 ? new RealDate(RealDate.now() + offset) : new RealDate(...args);
      }
      return args.length === 0 ? new RealDate(RealDate.now() + offset).toString() : RealDate(...args);
    }
    MockDate.prototype = RealDate.prototype;
    Object.setPrototypeOf(MockDate, RealDate);
    MockDate.now = () => RealDate.now() + offset;
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    window.Date = MockDate;
  })();
  const barCss = `
  #sa-bar{position:fixed;left:12px;bottom:12px;z-index:99999;font:13px/1.4 "Noto Sans TC","Microsoft JhengHei",sans-serif;}
  #sa-bar .sa-pill{background:#2d3436;color:#fff;border-radius:20px;padding:6px 12px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);user-select:none}
  #sa-bar .sa-panel{display:none;position:absolute;bottom:38px;left:0;background:#fff;color:#2d3436;border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.25);padding:12px;width:270px}
  #sa-bar.open .sa-panel{display:block}
  #sa-bar select{width:100%;padding:4px;margin:4px 0 8px}
  #sa-bar a,#sa-bar button{display:block;width:100%;box-sizing:border-box;text-align:left;margin:3px 0;padding:5px 8px;border:1px solid #dfe6e9;border-radius:6px;background:#f8f9fa;color:#2d3436;text-decoration:none;font-size:13px;cursor:pointer}
  #sa-bar .sa-note{font-size:11px;color:#636e72;margin-top:6px}
  @media print{#sa-bar{display:none!important}}`;

  /* 正式版與單機版共用：畫面上方正中的精簡浮動提示，不擋左下帳號列／右下浮動鈕 */
  const toastCss = `
  #sa-toasts{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:100000;display:flex;flex-direction:column;align-items:center;gap:8px;width:max-content;max-width:min(520px,calc(100vw - 32px));box-sizing:border-box;pointer-events:none}
  #sa-toasts div{background:#0984e3;color:#fff;padding:10px 16px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.22);font:14px/1.45 "Noto Sans TC","Microsoft JhengHei",sans-serif;box-sizing:border-box;width:fit-content;max-width:100%;text-align:center;pointer-events:auto}
  #sa-toasts div.mail{background:#e17055} #sa-toasts a{color:#fff;text-decoration:underline;margin-left:6px}
  @media print{#sa-toasts{display:none!important}}`;

  function ensureToastStyle() {
    if (document.getElementById('sa-toast-style') || !document.head) return;
    const st = document.createElement('style');
    st.id = 'sa-toast-style';
    st.textContent = toastCss;
    document.head.appendChild(st);
  }

  function toast(n) {
    n = n || {};
    ensureToastStyle();
    if (!document.body) return;
    let box = document.getElementById('sa-toasts');
    if (!box) { box = document.createElement('div'); box.id = 'sa-toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const d = document.createElement('div'); d.className = n.type || '';
    d.textContent = n.text || '';
    if (n.type === 'mail') { const a = document.createElement('a'); a.href = 'outbox.html'; a.target = '_blank'; a.textContent = '查看'; d.appendChild(a); }
    box.appendChild(d); setTimeout(() => { d.remove(); if (box && !box.childElementCount) box.remove(); }, n.type === 'mail' ? 7000 : 4000);
  }
  window.addEventListener('daidiao-notice', (e) => (e.detail || []).forEach(toast));
  window.DaidiaoToast = toast;

  function build() {
    if (!window.DaidiaoApi || !window.DaidiaoApi.isMock()) return;
    if (!document.getElementById('sa-style')) { const st = document.createElement('style'); st.id = 'sa-style'; st.textContent = barCss; document.head.appendChild(st); }
    const bar = document.createElement('div'); bar.id = 'sa-bar';
    let teachers = [];
    try {   // 依標題找「教師」「email」欄（不依欄位順序）
      const g = window.DaidiaoMock.getBook().sheets['教師email'] || [];
      const h = (g[0] || []).map(x => String(x).trim()); const ni = h.indexOf('教師') >= 0 ? h.indexOf('教師') : h.indexOf('姓名'); const ei = h.findIndex(x => /^e-?mail$/i.test(x));
      teachers = g.slice(1).filter(r => r[ni]).map(r => [String(r[ni]), String(r[ei] || '')]);
    } catch (e) { console.error(e); }
    const cur = (window.DaidiaoApi.token() || '').replace(/^mock:/, '');
    const curName = (teachers.find(r => r[1] === cur) || [cur.split('@')[0]])[0];
    const opts = teachers.map(r => `<option value="${r[1]}" ${r[1] === cur ? 'selected' : ''} ${r[1] ? '' : 'disabled'}>${r[0]}${r[1] ? '' : '（名冊無 Email，無法登入）'}</option>`).join('')
      + `<option value="someone@gmail.com" ${cur === 'someone@gmail.com' ? 'selected' : ''}>非本校帳號 someone@gmail.com（測試拒絕登入）</option>`;
    bar.innerHTML = `<div class="sa-pill">🧪 單機版｜${curName}</div>
      <div class="sa-panel">
        <b>單機測試模式</b>（資料存在本機瀏覽器）<br>
        <label>模擬登入身分：</label>
        <select id="sa-user">${opts}</select>
        <a href="index.html">🏠 系統首頁</a>
        <a href="sheets.html" target="_blank">📄 模擬試算表（後台）</a>
        <a href="sidebar.html" target="_blank">🗓️ 即時課表查詢（原試算表側邊欄）</a>
        <a href="outbox.html" target="_blank">📧 模擬寄件匣</a>
        <a href="admin_archive.html">🗄️ 封存管理（管理）</a>
        <a href="admin_users.html">👥 人員管理（管理）</a>
        <a href="admin_settings.html">⚙️ 系統設定（管理）</a>
        <button id="sa-reset">♻️ 重設為範例資料</button>
        <div class="sa-note">黃世豪、陳美玲、管理員 是管理員（系統設定「管理員名單」）。寄信、Google 帳號登入在單機版都是模擬的。</div>
      </div>`;
    document.body.appendChild(bar);
    // 舊版資料被自動換掉時，顯示一次明顯的提示
    try { window.DaidiaoMock.getBook(); } catch (e) {}
    const pn = window.DaidiaoShim.takePendingNotice && window.DaidiaoShim.takePendingNotice();
    if (pn) {
      const d = document.createElement('div'); d.id = 'sa-migrate';
      d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:100001;background:#fdcb6e;color:#2d3436;padding:10px 16px;font:14px "Noto Sans TC",sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      d.innerHTML = '⚠️ <b></b> <button style="margin-left:10px">知道了</button>'; d.querySelector('b').textContent = pn;
      d.querySelector('button').onclick = () => d.remove(); document.body.appendChild(d);
    }
    bar.querySelector('.sa-pill').onclick = () => bar.classList.toggle('open');
    bar.querySelector('#sa-user').onchange = (e) => { LS.setItem(window.DaidiaoShim.keys.token, 'mock:' + e.target.value); location.reload(); };
    bar.querySelector('#sa-reset').onclick = () => { if (confirm('確定要清除本機所有測試資料，回到範例資料？')) { window.DaidiaoMock.reset(); location.reload(); } };
  }
  // [測試用] 首頁右上角「切換使用者」：下拉選單（教師email 名冊＋管理員帳號），顯示目前使用者與身分；切換＝改模擬登入並重新載入。
  //   只在單機 mock 模式且 config.js 的 DAIDIAO_TEST_TOOLS === true 時出現；正式版（有 DAIDIAO_API_URL）一律不顯示。上架前請關閉。
  function testToolsOn() { return window.DAIDIAO_TEST_TOOLS === true && window.DaidiaoApi && window.DaidiaoApi.isMock() && !!window.DaidiaoMock; }
  function buildUserSwitch() {
    if (!testToolsOn() || document.getElementById('dd-user-switch')) return;
    const p = location.pathname.split('/').pop() || 'index.html';
    if (!/^(index\.html)?$/.test(p)) return;   // 只放首頁
    let dir = [], admins = [], supers = [];
    try {
      const book = window.DaidiaoMock.getBook().sheets;
      const g = book['教師email'] || []; const h = (g[0] || []).map(x => String(x).trim());
      const ni = h.indexOf('教師') >= 0 ? h.indexOf('教師') : h.indexOf('姓名'), ei = h.findIndex(x => /^e-?mail$/i.test(x));
      dir = g.slice(1).filter(r => r[ni] && String(r[ei] || '').includes('@')).map(r => ({ name: String(r[ni]).trim(), email: String(r[ei]).trim() }));
      const cfg = (book['系統設定'] || []).find(r => String(r[0]).trim() === '管理員名單');
      admins = cfg ? cfg.slice(1).map(x => String(x || '').trim()).filter(Boolean) : [];
      const scfg = (book['系統設定'] || []).find(r => String(r[0]).trim() === '系統管理員名單');
      supers = scfg ? scfg.slice(1).map(x => String(x || '').trim()).filter(Boolean) : admins.slice();
    } catch (e) { console.error(e); return; }
    const cur = (window.DaidiaoApi.token() || '').replace(/^mock:/, '');
    const me = dir.find(d => d.email === cur);
    const role = (n) => supers.includes(n) ? '系統管理員' : (admins.includes(n) ? '一般管理員' : '教師');
    const opt = (d) => `<option value="${d.email}" ${d.email === cur ? 'selected' : ''}>${d.name}（${role(d.name)}）</option>`;
    const mockDate = (readMockDate_() || '').trim();
    const box = document.createElement('div'); box.id = 'dd-user-switch';
    box.innerHTML = `<span class="dd-us-tag">🧪 測試用</span>
      <span class="dd-us-cur">目前：<b>${me ? me.name : (cur || '未登入')}</b>${me ? `<span class="dd-us-role ${admins.includes(me.name) ? 'admin' : ''}">${role(me.name)}</span>` : ''}</span>
      <label>切換使用者 <select id="dd-us-select">
        <optgroup label="管理員">${dir.filter(d => admins.includes(d.name)).map(opt).join('')}</optgroup>
        <optgroup label="教師">${dir.filter(d => !admins.includes(d.name)).map(opt).join('')}</optgroup>
      </select></label>
      <label>設定日期 <input type="date" id="dd-us-date" value="${mockDate}" title="設定全系統模擬「今天」的日期（方便測試各週次／跨月）"></label>${mockDate ? '<button type="button" id="dd-us-date-clr" title="恢復真實系統日期">✕</button>' : ''}`;
    const st = document.createElement('style'); st.textContent = `
      #dd-user-switch{position:fixed;top:10px;right:12px;z-index:99998;display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:96vw;background:#fffbea;border:2px dashed #e17055;border-radius:10px;padding:6px 10px;font:13px "Noto Sans TC","Microsoft JhengHei",sans-serif;color:#2d3436;box-shadow:0 2px 8px rgba(0,0,0,.15)}
      #dd-user-switch .dd-us-tag{background:#e17055;color:#fff;border-radius:6px;padding:1px 6px;font-weight:bold}
      #dd-user-switch .dd-us-role{margin-left:4px;background:#74b9ff;color:#fff;border-radius:6px;padding:0 6px;font-size:12px} #dd-user-switch .dd-us-role.admin{background:#d63031}
      #dd-user-switch select,#dd-user-switch input[type="date"]{padding:2px 4px;font-size:13px}
      #dd-user-switch #dd-us-date-clr{border:1px solid #e17055;background:#fff;color:#e17055;border-radius:5px;padding:1px 6px;cursor:pointer;font-weight:bold}
      @media print{#dd-user-switch{display:none!important}}`;
    document.head.appendChild(st); document.body.appendChild(box);
    box.querySelector('#dd-us-select').onchange = (e) => { LS.setItem(window.DaidiaoShim.keys.token, 'mock:' + e.target.value); location.reload(); };
    box.querySelector('#dd-us-date').onchange = (e) => {
      const v = (e.target.value || '').trim();
      if (v) { LS.setItem(MOCK_DATE_KEY, v); try { LS.removeItem(LEGACY_MOCK_DATE_KEY); } catch (e) {} } else { LS.removeItem(MOCK_DATE_KEY); try { LS.removeItem(LEGACY_MOCK_DATE_KEY); } catch (e) {} }
      location.reload();
    };
    const clr = box.querySelector('#dd-us-date-clr');
    if (clr) clr.onclick = () => { LS.removeItem(MOCK_DATE_KEY); try { LS.removeItem(LEGACY_MOCK_DATE_KEY); } catch (e) {} location.reload(); };
  }
  window.DaidiaoTestTools = { on: testToolsOn };

  function ensure() { ensureToastStyle(); if (!document.getElementById('sa-bar')) build(); buildUserSwitch(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensure); else ensure();
  setInterval(ensure, 1000);   // 有些頁面會整個換掉 body（例如非本校帳號畫面），工具列要補回來
})();
