/**
 * auth.js — 正式版（config.js 設了 DAIDIAO_API_URL）的 Google 登入（Google Identity Services, GIS）。
 *   單機 mock 模式（DAIDIAO_API_URL 留空）完全不載入 GIS、不顯示任何登入畫面，行為與以前一樣。
 *   流程：沒有有效的 ID token → 顯示登入畫面（磨砂玻璃風格）→ 使用者按 Google 按鈕 → token 存 sessionStorage
 *         → api.js 每次 API 呼叫都帶這個 token（GAS 端驗證 aud / hd / email）。
 *   過期或後端回 AUTH：先試「靜默重新登入」（GIS auto_select / One Tap，不需要點擊），失敗才重新顯示登入畫面。
 *   只接受學校網域（hd = pjhs.tyc.edu.tw）；其他帳號會看到明確的錯誤訊息。
 */
(function () {
  const DOMAIN = 'pjhs.tyc.edu.tw';
  const TOKEN_KEY = 'DAIDIAO.idToken', OUT_KEY = 'DAIDIAO.loggedOut';
  const SS = (function () { try { return window.sessionStorage; } catch (e) { return null; } })();
  const get = (k) => { try { return SS ? SS.getItem(k) : null; } catch (e) { return null; } };
  const set = (k, v) => { try { if (SS) SS.setItem(k, v); } catch (e) {} };
  const del = (k) => { try { if (SS) SS.removeItem(k); } catch (e) {} };

  const apiUrl = () => window.DAIDIAO_API_URL || (function () { try { return window.localStorage.getItem('DAIDIAO_API_URL') || ''; } catch (e) { return ''; } })();
  const active = () => !!apiUrl();
  const clientId = () => String(window.DAIDIAO_GOOGLE_CLIENT_ID || '').trim();

  // ---------- JWT（只用來顯示與判斷到期；真正的驗證在 GAS） ----------
  function decode(tok) {
    try {
      const p = String(tok).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(escape(atob(p + '==='.slice((p.length + 3) % 4))));
      return JSON.parse(json);
    } catch (e) { return null; }
  }
  const isSchool = (p) => !!p && String(p.hd || '').toLowerCase() === DOMAIN && String(p.email || '').toLowerCase().endsWith('@' + DOMAIN);
  function valid(minLeftSec) {
    const t = get(TOKEN_KEY); if (!t) return '';
    const p = decode(t);
    if (!p || !isSchool(p) || !(p.exp * 1000 - Date.now() > (minLeftSec || 0) * 1000)) return '';
    return t;
  }
  const info = () => { const t = valid(0); return t ? decode(t) : null; };
  const email = () => { const p = info(); return p ? String(p.email || '').toLowerCase() : ''; };

  // ---------- 載入 GIS ----------
  let gisPromise = null, inited = false;
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
      s.onload = () => (window.google && window.google.accounts && window.google.accounts.id) ? resolve() : reject(new Error('gis'));
      s.onerror = () => reject(new Error('gis'));
      document.head.appendChild(s);
    }).catch((e) => { gisPromise = null; throw e; });
    return gisPromise;
  }
  const waiters = [];      // 等「下一個有效 token」的 Promise（互動登入）
  let silentDone = null;   // 靜默登入等待中的 resolver
  let lastErr = '';        // 最近一次「非學校帳號」的說明（登入畫面要保留顯示）

  function onCredential(resp) {
    const tok = resp && resp.credential, p = decode(tok);
    if (!p) return;
    if (!isSchool(p)) {   // 非學校帳號：不存、讓 GIS 下次不要自動選這個帳號
      try { window.google.accounts.id.disableAutoSelect(); } catch (e) {}
      del(TOKEN_KEY);
      if (silentDone) { const r = silentDone; silentDone = null; r(''); }
      lastErr = '「' + (p.email || '這個帳號') + '」不是學校的 Google 帳號，無法登入。\n請改用 @' + DOMAIN + ' 的學校帳號（按下方按鈕後選擇或新增學校帳號）。';
      showOverlay(lastErr, true);
      return;
    }
    set(TOKEN_KEY, tok); del(OUT_KEY); lastErr = '';
    scheduleRefresh(p);
    hideOverlay(); mountPill();
    if (silentDone) { const r = silentDone; silentDone = null; r(tok); }
    waiters.splice(0).forEach(r => r(tok));
  }
  function init() {
    if (inited) return;
    window.google.accounts.id.initialize({
      client_id: clientId(), callback: onCredential, hd: DOMAIN,
      auto_select: true, cancel_on_tap_outside: false, itp_support: true, ux_mode: 'popup'
    });
    inited = true;
  }

  // ---------- 靜默重新登入（auto_select / One Tap；失敗或逾時 → ''） ----------
  function silent(ms) {
    return new Promise(async (resolve) => {
      try { await loadGis(); init(); } catch (e) { resolve(''); return; }
      const timer = setTimeout(() => { if (silentDone === done) { silentDone = null; resolve(''); } }, ms || 4000);
      const done = (v) => { clearTimeout(timer); resolve(v); };
      silentDone = done;
      try {
        window.google.accounts.id.prompt((n) => {
          try {
            if ((n.isNotDisplayed && n.isNotDisplayed()) || (n.isSkippedMoment && n.isSkippedMoment()) || (n.isDismissedMoment && n.isDismissedMoment() && n.getDismissedReason && n.getDismissedReason() !== 'credential_returned')) {
              if (silentDone === done) { silentDone = null; done(''); }
            }
          } catch (e) {}
        });
      } catch (e) { silentDone = null; done(''); }
    });
  }
  let refreshTimer = null;
  function scheduleRefresh(p) {   // 到期前 5 分鐘在背景靜默換新（失敗就等下一次 API 呼叫時再處理）
    clearTimeout(refreshTimer);
    const ms = Math.max(15000, p.exp * 1000 - Date.now() - 5 * 60 * 1000);
    refreshTimer = setTimeout(() => { if (!document.hidden && !pending) silent(5000); else refreshTimer = setTimeout(() => scheduleRefresh({ exp: (Date.now() + 20000) / 1000 + 300 }), 20000); }, ms);
  }

  // ---------- 登入畫面（磨砂玻璃） ----------
  const CSS = `
  #dd-login{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;
    font-family:"Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;color:#1e293b;-webkit-font-smoothing:antialiased;
    background-color:#e6eef9;background-image:radial-gradient(circle at 12% 14%,rgba(96,165,250,.34) 0%,transparent 46%),radial-gradient(circle at 88% 16%,rgba(167,139,250,.28) 0%,transparent 45%),radial-gradient(circle at 50% 88%,rgba(147,197,253,.30) 0%,transparent 50%),linear-gradient(140deg,#eff5fc 0%,#e3ecf9 50%,#edf2fb 100%)}
  #dd-login .dd-lg-card{width:min(420px,100%);box-sizing:border-box;padding:34px 28px 26px;text-align:center;border-radius:22px;background:rgba(255,255,255,.66);
    -webkit-backdrop-filter:blur(18px) saturate(1.2);backdrop-filter:blur(18px) saturate(1.2);border:1px solid rgba(255,255,255,.82);box-shadow:0 18px 48px rgba(15,23,42,.10),inset 0 1px 0 rgba(255,255,255,.9)}
  #dd-login .dd-lg-logo{width:60px;height:60px;margin:0 auto 14px;border-radius:18px;display:flex;align-items:center;justify-content:center;font-size:30px;background:linear-gradient(135deg,rgba(96,165,250,.28),rgba(167,139,250,.28));border:1px solid rgba(255,255,255,.9);box-shadow:0 6px 18px rgba(37,99,235,.12)}
  #dd-login h1{margin:0 0 6px;font-size:22px;letter-spacing:-.01em;color:#1e293b}
  #dd-login .dd-lg-sub{margin:0 0 22px;font-size:14px;line-height:1.7;color:#64748b}
  #dd-login .dd-lg-sub b{color:#2563eb;font-weight:700}
  #dd-login #dd-lg-btn{display:flex;justify-content:center;min-height:44px;margin:0 auto}
  #dd-login .dd-lg-msg{display:none;margin:0 0 16px;padding:10px 12px;font-size:13.5px;line-height:1.65;text-align:left;white-space:pre-wrap;border-radius:12px;color:#b91c1c;background:rgba(254,226,226,.72);border:1px solid rgba(248,113,113,.38)}
  #dd-login .dd-lg-msg.info{color:#334155;background:rgba(219,234,254,.7);border-color:rgba(147,197,253,.5)}
  #dd-login .dd-lg-retry{display:none;margin:0 auto;padding:9px 18px;font:inherit;font-size:14px;border:0;border-radius:10px;color:#fff;background:#2563eb;cursor:pointer}
  #dd-login .dd-lg-foot{margin:20px 0 0;font-size:12px;line-height:1.7;color:#94a3b8}
  /* 帳號列：樣式完全自給自足（不依賴頁面 CSS）。已登入再開其他頁也會注入——以前只在登入畫面出現時才寫入，導致列變成未定位的普通 div，跟著版面流動。
     !important 是為了不被各頁的 body flex／通用 div 規則蓋掉。max-width 限制在畫面左半，避開置中的「封存管理」與批量封存列、以及右下浮動鈕。 */
  #dd-auth-pill{position:fixed !important;left:12px !important;bottom:12px !important;right:auto !important;top:auto !important;
    inset:auto auto 12px 12px !important;margin:0 !important;transform:none !important;float:none !important;
    z-index:10040 !important;display:flex !important;align-items:center;gap:6px;box-sizing:border-box;
    width:max-content;max-width:min(260px,calc(50vw - 72px));height:auto;padding:5px 6px 5px 10px;
    font:12px/1.25 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;color:#1e293b;
    background:rgba(255,255,255,.78);-webkit-backdrop-filter:blur(12px) saturate(1.2);backdrop-filter:blur(12px) saturate(1.2);
    border:1px solid rgba(255,255,255,.82);border-radius:999px;
    box-shadow:0 4px 16px rgba(15,23,42,.08),inset 0 1px 0 rgba(255,255,255,.9);pointer-events:auto}
  #dd-auth-pill #dd-auth-who{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto}
  #dd-auth-pill #dd-auth-out{flex:none;padding:4px 10px;font:inherit;font-size:12px;color:#475569;background:rgba(241,245,249,.95);
    border:1px solid rgba(148,163,184,.4);border-radius:999px;cursor:pointer;line-height:1.2}
  #dd-auth-pill #dd-auth-out:hover{background:#e2e8f0}
  @media (max-width:420px){#dd-auth-pill{left:8px !important;bottom:8px !important;inset:auto auto 8px 8px !important;max-width:calc(50vw - 72px);padding:4px 5px 4px 8px;gap:4px;font-size:11px}}
  @media print{#dd-auth-pill,#dd-login{display:none!important}}`;
  function el(id) { return document.getElementById(id); }
  function ensureCss() {   // 登入畫面與帳號列共用；每次掛上帳號列都要呼叫，不能只在登入畫面出現時才注入
    let st = el('dd-auth-css');
    if (!st) { st = document.createElement('style'); st.id = 'dd-auth-css'; (document.head || document.documentElement).appendChild(st); }
    st.textContent = CSS;
  }
  function buildOverlay() {
    if (el('dd-login')) return el('dd-login');
    ensureCss();
    const ov = document.createElement('div'); ov.id = 'dd-login';
    ov.innerHTML = `<div class="dd-lg-card" role="dialog" aria-label="登入">
      <div class="dd-lg-logo">🗓️</div><h1>平鎮高中教師課務調整系統</h1>
      <p class="dd-lg-sub">請使用學校的 Google 帳號登入<br><b>@${DOMAIN}</b></p>
      <div class="dd-lg-msg" id="dd-lg-msg"></div>
      <div id="dd-lg-btn"></div>
      <button type="button" class="dd-lg-retry" id="dd-lg-retry">重新載入登入按鈕</button>
      <p class="dd-lg-foot">只有學校網域帳號可以使用。<br>登入資訊只保存在這個分頁，關閉分頁或按「登出」即清除。</p></div>`;
    document.body.appendChild(ov);
    el('dd-lg-retry').onclick = () => { renderButton(); };
    return ov;
  }
  function setMsg(text, isInfo) {
    const m = el('dd-lg-msg'); if (!m) return;
    m.textContent = text || ''; m.style.display = text ? 'block' : 'none'; m.className = 'dd-lg-msg' + (isInfo ? ' info' : '');
  }
  async function renderButton() {
    const box = el('dd-lg-btn'), retry = el('dd-lg-retry'); if (!box) return;
    retry.style.display = 'none';
    if (!clientId()) { setMsg('這個網站還沒有設定 Google 登入（config.js 的 DAIDIAO_GOOGLE_CLIENT_ID 是空的），請聯絡管理員。'); return; }
    try { await loadGis(); init(); }
    catch (e) { setMsg('無法載入 Google 登入。請確認網路可以連到 accounts.google.com（或暫時關閉廣告／隱私攔截外掛）後重試。'); retry.style.display = 'block'; return; }
    box.innerHTML = '';
    window.google.accounts.id.renderButton(box, { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', logo_alignment: 'left', locale: 'zh-TW', width: 280 });
  }
  const LOGIN_DOC_TITLE_ = '平鎮高中教師課務調整系統';   // 與首頁 h1 相同；登入畫面顯示時，分頁標題也跟它走
  let savedDocTitle_ = null;
  function showOverlay(message, isError) {
    const go = () => {
      buildOverlay(); setMsg(message || '', !isError);
      document.documentElement.style.overflow = 'hidden';
      if (savedDocTitle_ === null) savedDocTitle_ = document.title;
      document.title = LOGIN_DOC_TITLE_;
      if (!el('dd-lg-btn').firstChild) renderButton();
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
  }
  function hideOverlay() {
    const ov = el('dd-login'); if (ov) ov.remove();
    document.documentElement.style.overflow = '';
    if (savedDocTitle_ !== null) { document.title = savedDocTitle_; savedDocTitle_ = null; }
  }
  // ---------- 左下角：目前帳號與登出 ----------
  function shortLabel_(e) {
    const at = e.indexOf('@');
    return at > 0 ? e.slice(0, at) : e;   // 畫面只顯示 @ 前面，完整 email 放在 title（窄螢幕才塞得下，也不和置中的「封存管理」重疊）
  }
  function mountPill(forceEmail) {
    const go = () => {
      ensureCss();
      let pill = el('dd-auth-pill');
      const e = forceEmail || email();
      if (!e) { if (pill) pill.remove(); return; }
      if (!pill) {
        pill = document.createElement('div'); pill.id = 'dd-auth-pill';
        pill.setAttribute('role', 'status');
        pill.innerHTML = '<span id="dd-auth-who"></span><button type="button" id="dd-auth-out" title="登出並清除這個分頁的登入資訊">登出</button>';
        // 關鍵定位也寫在 inline，即使樣式標籤被頁面清掉，列仍會釘在左下（不會跟著 flex 版面流動）
        pill.style.cssText = 'position:fixed;left:12px;bottom:12px;right:auto;top:auto;z-index:10040;margin:0;transform:none;';
        (document.body || document.documentElement).appendChild(pill);
        el('dd-auth-out').onclick = logout;
      }
      el('dd-auth-who').textContent = '👤 ' + shortLabel_(e);
      pill.title = e;
      pill.dataset.email = e;
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
  }

  // ---------- 對外 ----------
  let pending = null;
  /** 取得有效 token：有就直接回；沒有 → 靜默登入 → 失敗才顯示登入畫面並等使用者登入。opts.message：顯示在登入畫面上的說明（如「登入已過期」）。 */
  function ensure(opts) {
    opts = opts || {};
    const cur = valid(60);
    if (cur) { mountPill(); return Promise.resolve(cur); }
    if (pending) return pending;
    pending = (async () => {
      try {
        if (clientId() && get(OUT_KEY) !== '1' && !opts.noSilent) {
          const t = await silent(4000);
          if (t) return t;
        }
        const waiter = new Promise(r => waiters.push(r));
        showOverlay(opts.message || lastErr || (get(OUT_KEY) === '1' ? '已登出。' : ''), !!(opts.error || lastErr));
        return await waiter;
      } finally { pending = null; }
    })();
    return pending;
  }
  /** 後端回 AUTH：丟掉目前 token，先靜默換新，不行就顯示登入畫面（帶後端的說明） */
  function reauth(message) {
    del(TOKEN_KEY);
    return ensure({ message: message || '登入已過期，請重新登入。', error: true });
  }
  function logout() {
    del(TOKEN_KEY); set(OUT_KEY, '1'); clearTimeout(refreshTimer);
    try { if (window.google && window.google.accounts) window.google.accounts.id.disableAutoSelect(); } catch (e) {}
    location.reload();
  }

  window.DaidiaoAuth = { active, ensure, reauth, logout, token: () => valid(0), email, info, _decode: decode, _forcePill: (e) => mountPill(e), _ensureCss: ensureCss };

  if (active()) {   // 一載入就先檢查：沒登入就立刻顯示登入畫面，不用等第一個 API 呼叫
    const boot = () => { if (valid(60)) mountPill(); else ensure().catch(() => {}); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
  }
})();
