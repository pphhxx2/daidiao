/**
 * theme.js — 教師個人化介面風格管理
 * 第一次登入（這個 email 在伺服器與本機都還沒有偏好）、尚未登入、或還不知道是誰：預設 glass（簡約磨砂玻璃）。
 * 已選過風格的教師維持自己的選擇。伺服器「教師email.畫面風格」有值時跨裝置套用並快取到本機；空白時不寫入，直到使用者主動切換。
 * 系統設定「畫面風格」只作為後台顯示／管理員設定，不再覆蓋個人「尚未選擇」的情況。
 */
(function () {
  const NS = (window.DaidiaoShim && window.DaidiaoShim.keys && String(window.DaidiaoShim.keys.token || '').replace(/token$/, '')) || 'DAIDIAO.s2.';
  const LS_KEY = NS + 'uiStyle';
  const LS_MAP_KEY = NS + 'userThemes';
  const LEGACY_LS_KEY = 'DAIDIAO.uiStyle';
  const LEGACY_MAP_KEY = 'DAIDIAO.userThemes';
  const DEFAULT_STYLE = 'glass';  // 第一次登入、尚未登入：磨砂玻璃

  function migrateLegacyKeys() {
    try {
      if (localStorage.getItem(LS_MAP_KEY) == null) {
        const old = localStorage.getItem(LEGACY_MAP_KEY);
        if (old) localStorage.setItem(LS_MAP_KEY, old);
      }
      if (localStorage.getItem(LS_KEY) == null) {
        const old = localStorage.getItem(LEGACY_LS_KEY);
        if (old) localStorage.setItem(LS_KEY, old);
      }
    } catch (e) {}
  }
  migrateLegacyKeys();

  function normalize(v) {
    if (v === null || v === undefined || String(v).trim() === '') return DEFAULT_STYLE;
    const s = String(v).trim().toLowerCase();
    return (s === 'classic' || /經典|原版/.test(s)) ? 'classic' : 'glass';
  }

  function current() {
    return document.documentElement.getAttribute('data-dd-theme') === 'glass' ? 'glass' : 'classic';
  }

  function systemStyle() {
    try {
      if (typeof cfg_ === 'function') {
        const v = cfg_('uiStyle');
        if (v !== null && v !== undefined && String(v).trim() !== '') return normalize(v);
      }
    } catch (e) {}
    return DEFAULT_STYLE;
  }

  function readMap() {
    try {
      const raw = localStorage.getItem(LS_MAP_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function writeMap(m) {
    try { localStorage.setItem(LS_MAP_KEY, JSON.stringify(m)); } catch (e) {}
  }

  function currentUserIdentity() {
    let email = '', name = '';
    try {
      const tokKey = (window.DaidiaoShim && window.DaidiaoShim.keys && window.DaidiaoShim.keys.token) || (NS + 'token');
      if (window.DaidiaoApi && typeof window.DaidiaoApi.email === 'function') email = window.DaidiaoApi.email();
      else {
        const tok = (window.DaidiaoApi && typeof window.DaidiaoApi.token === 'function') ? window.DaidiaoApi.token() : (localStorage.getItem(tokKey) || '');
        email = String(tok || '').replace(/^mock:/i, '').trim().toLowerCase();
      }
    } catch (e) {}
    try {
      if (window.Store && Store.me && Store.me.name) name = String(Store.me.name).trim();
      if (!name) {
        const inp = document.getElementById('current-user-name') || document.getElementById('current-teacher-name');
        if (inp) name = String(inp.value || inp.textContent || '').trim();
      }
    } catch (e) {}
    return { email, name };
  }

  function getSavedForCurrentUser() {
    const { email, name } = currentUserIdentity();
    const m = readMap();
    if (email && m[email]) return normalize(m[email]);
    if (name && name !== '讀取中...' && m[name]) return normalize(m[name]);
    return DEFAULT_STYLE;   // 第一次登入／還不知道是誰：玻璃，不跟系統設定的 classic 走，以免閃一下
  }

  function apply(style, opt) {
    opt = opt || {};
    const next = normalize(style);
    const prev = document.documentElement.getAttribute('data-dd-theme');
    document.documentElement.setAttribute('data-dd-theme', next);
    document.documentElement.classList.toggle('dd-theme-glass', next === 'glass');
    document.documentElement.classList.toggle('dd-theme-classic', next === 'classic');
    if (opt.persistUser) {
      const { email, name } = currentUserIdentity();
      const m = readMap();
      if (email) m[email] = next;
      if (name && name !== '讀取中...') m[name] = next;
      writeMap(m);
    }
    if (opt.persistLocal || opt.persistUser) {
      try { localStorage.setItem(LS_KEY, next); } catch (e) {}
    }
    paintFloatBtn(next);
    if (!opt.silent && prev !== next) {
      window.dispatchEvent(new CustomEvent('daidiao-theme-change', { detail: { style: next } }));
    }
    return next;
  }

  function syncForUser() {
    return apply(getSavedForCurrentUser(), { persistLocal: false });
  }

  function parseServerTheme(v) {
    if (v === null || v === undefined || String(v).trim() === '') return '';
    const s = String(v).trim().toLowerCase();
    if (s === 'classic' || /經典|原版/.test(s)) return 'classic';
    if (s === 'glass' || /玻璃|磨砂/.test(s)) return 'glass';
    return '';
  }

  /** 登入後：伺服器有值就套用並快取本機；空白則維持目前（本機偏好或第一次預設 glass），不寫回伺服器。 */
  function syncFromServer(theme) {
    const v = parseServerTheme(theme);
    if (v === 'glass' || v === 'classic') {
      return apply(v, { persistUser: true, persistLocal: true, silent: true });
    }
    return current();
  }

  function saveThemeToServer_(style) {
    const { email } = currentUserIdentity();
    if (!email) return;
    if (!window.DaidiaoApi || typeof window.DaidiaoApi.call !== 'function') return;
    const next = (style === 'classic') ? 'classic' : 'glass';
    Promise.resolve(window.DaidiaoApi.call('write', {
      ops: [{ op: 'update', table: '教師email', key: { email: email }, set: { theme: next }, note: '設定畫面風格' }]
    })).catch(function (e) {
      try { console.warn('無法把畫面風格存到伺服器：', (e && e.message) || e); } catch (err) {}
    });
  }

  function toggleForCurrentUser() {
    const next = current() === 'glass' ? 'classic' : 'glass';
    apply(next, { persistUser: true, persistLocal: true });
    saveThemeToServer_(next);
    if (typeof window.DaidiaoToast === 'function') {
      const { name, email } = currentUserIdentity();
      const who = (name && name !== '讀取中...') ? name : (email ? email.split('@')[0] : '您');
      window.DaidiaoToast({ text: `🎨 ${who} 的畫面風格已切換為「${next === 'glass' ? '簡約磨砂玻璃' : '經典原版'}」` });
    }
    return next;
  }

  // 右下角圓形浮動切換按鈕（比照智慧找人 / 回頂端 / 回首頁圓鈕）
  const baseFloatCss = `
  .floating-toolbar{position:fixed;bottom:30px;right:30px;display:flex;flex-direction:column;gap:15px;z-index:9999}
  .float-btn{width:50px;height:50px;background-color:#34495e;color:#fff;border-radius:50%;border:none;box-shadow:0 4px 6px rgba(0,0,0,.3);cursor:pointer;display:flex;justify-content:center;align-items:center;font-size:1.5em;text-decoration:none;transition:all .3s ease;position:relative;opacity:.92;padding:0;font-family:"Noto Sans TC",sans-serif}
  .float-btn:hover{background-color:#2c3e50;transform:translateY(-3px);box-shadow:0 6px 12px rgba(0,0,0,.4);opacity:1}
  .float-btn.theme-btn{background-color:#8e44ad}
  .float-btn.theme-btn:hover{background-color:#732d91}
  .float-btn::after{content:attr(data-tooltip);position:absolute;right:60px;background:rgba(0,0,0,.82);color:#fff;padding:5px 10px;border-radius:4px;font-size:.85rem;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .2s;font-weight:bold}
  .float-btn:hover::after{opacity:1}
  @media print{.floating-toolbar{display:none!important}}`;

  function paintFloatBtn(st) {
    if (!document.getElementById) return;
    const btn = document.getElementById('dd-float-theme');
    if (!btn) return;
    const s = st || current();
    btn.setAttribute('data-tooltip', s === 'glass' ? '切換風格（目前：磨砂玻璃）' : '切換風格（目前：經典原版）');
    btn.setAttribute('aria-label', btn.getAttribute('data-tooltip'));
  }

  function mountFloatBtn() {
    if (!document.body) return;
    if (!document.getElementById('dd-float-base-css')) {
      const st = document.createElement('style');
      st.id = 'dd-float-base-css';
      st.textContent = baseFloatCss;
      document.head.appendChild(st);
    }
    let bar = document.querySelector('.floating-toolbar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'floating-toolbar dd-auto-ft';
      document.body.appendChild(bar);
    }
    function placeThemeInBar_(bar, btn) {
      const home = bar.querySelector('#float-home-link, a.float-btn.home, .float-btn.home');
      if (home) {
        if (btn.nextElementSibling !== home || btn.parentNode !== bar) bar.insertBefore(btn, home);
      } else if (btn.parentNode !== bar || bar.lastElementChild !== btn) {
        bar.appendChild(btn);
      }
    }
    let btn = document.getElementById('dd-float-theme');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'dd-float-theme';
      btn.className = 'float-btn theme-btn';
      btn.textContent = '🎨';
      btn.onclick = () => toggleForCurrentUser();
    }
    placeThemeInBar_(bar, btn);
    paintFloatBtn();
  }

  // 系統設定尚未載入前先套用個人偏好（沒有則玻璃）；Store.load 後會再 syncFromStore（仍尊重個人偏好）
  try {
    apply(getSavedForCurrentUser(), { persistLocal: false, silent: true });
  } catch (e) {
    apply(DEFAULT_STYLE, { persistLocal: false, silent: true });
  }

  function pullFromWhoami() {
    if (!window.DaidiaoApi || typeof window.DaidiaoApi.call !== 'function') return;
    Promise.resolve(window.DaidiaoApi.call('whoami')).then(function (w) {
      if (w && w.valid) syncFromServer(w.theme);
    }).catch(function () {});
  }

  function init() {
    mountFloatBtn();
    syncForUser();
    pullFromWhoami();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  if (typeof setInterval === 'function') {
    setInterval(() => {
      if (document.body && !document.getElementById('dd-float-theme')) mountFloatBtn();
    }, 1000);
  }

  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === LS_KEY || e.key === LS_MAP_KEY || e.key === LEGACY_LS_KEY || e.key === LEGACY_MAP_KEY || /token$/i.test(e.key)) {
      migrateLegacyKeys();
      syncForUser();
    }
  });

  window.DaidiaoTheme = {
    normalize,
    current,
    apply,
    syncFromStore: syncForUser,
    syncFromMockBook: syncForUser,
    syncFromServer,
    toggleForCurrentUser,
    getSavedForCurrentUser,
    systemStyle,
    LS_KEY,
    LS_MAP_KEY
  };
})();
