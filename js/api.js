/**
 * api.js — 前端唯一的 API 入口（比照監考系統 preview/public/api.js 的 call()）
 * 一律 POST text/plain（不觸發 CORS preflight），格式 {action, token, data} → {ok, data|error, version}
 * API 網址：window.DAIDIAO_API_URL > localStorage DAIDIAO_API_URL > 沒設定就用單機 mock（localStorage）
 */
(function () {
  const LS = window.localStorage;
  class ApiError extends Error { constructor(e) { super(e.message); this.code = e.code; } }

  function apiUrl() { return window.DAIDIAO_API_URL || LS.getItem('DAIDIAO_API_URL') || ''; }
  function isMock() { return !apiUrl(); }
  function token() {
    // 正式版（有 API 網址）：Google 登入取得的 ID token（auth.js 存在 sessionStorage）
    if (!isMock()) return window.DaidiaoAuth ? window.DaidiaoAuth.token() : '';
    // 單機版：token = "mock:<email>"（由右下角「單機版」面板切換身分）
    const DEF = 'mock:demo301@pjhs.tyc.edu.tw';
    const key = (window.DaidiaoShim && window.DaidiaoShim.keys) ? window.DaidiaoShim.keys.token : 'DAIDIAO_TOKEN';
    const t = LS.getItem(key);
    if (!t) return DEF;   // 第一次開啟：預設虛構管理員 demo301（黃世豪）
    // 記住的身分若不在目前「教師email」名冊：視為未登入，不要默默改成黃世豪
    if (isMock() && window.DaidiaoMock && typeof window.DaidiaoMock.knownEmail === 'function'
        && /^mock:.+@pjhs\.tyc\.edu\.tw$/i.test(t) && !window.DaidiaoMock.knownEmail(t.slice(5))) {
      try { LS.removeItem(key); } catch (e) {}
      if (!window.__ddUnknownTokenNotified) {
        window.__ddUnknownTokenNotified = true;
        const msg = '記住的登入身分不在目前名冊，請由單機版面板重新選擇使用者。';
        try {
          if (typeof window.DaidiaoToast === 'function') window.DaidiaoToast({ text: msg });
          else {
            const el = document.getElementById('sa-migrate') || document.getElementById('message-area');
            if (el) el.textContent = msg;
          }
        } catch (e) {}
      }
      return '';
    }
    return t;
  }

  /** 目前登入者 email（正式版取自 ID token、單機版取自 mock token）；只用來顯示與記住個人偏好，權限一律由後端判斷 */
  function email() {
    if (!isMock()) return window.DaidiaoAuth ? window.DaidiaoAuth.email() : '';
    return String(token() || '').replace(/^mock:/i, '').trim().toLowerCase();
  }

  async function send(action, data) {
    const req = { action, token: token(), data: data || {} };
    let j;
    if (isMock()) {
      await new Promise(r => setTimeout(r, 60 + Math.random() * 120));   // 模擬網路延遲，讓「載入中」畫面看得到
      j = window.DaidiaoMock.handle(req);
    } else {
      let res;
      try {
        // text/plain + 不帶自訂標頭 = 「簡單請求」，不會觸發 CORS preflight；Apps Script 會 302 轉址，fetch 預設跟隨
        res = await fetch(apiUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(req), redirect: 'follow' });
      } catch (e) { throw new ApiError({ code: 'NETWORK', message: '連線失敗，請檢查網路' }); }
      try { j = await res.json(); } catch (e) { throw new ApiError({ code: 'NETWORK', message: '伺服器回應格式錯誤（HTTP ' + res.status + '）' }); }
    }
    return j;
  }

  async function call(action, data) {
    const useAuth = !isMock() && window.DaidiaoAuth;
    if (useAuth) await window.DaidiaoAuth.ensure();   // 沒登入／快過期：靜默換新，不行就顯示登入畫面並等使用者登入
    let j = await send(action, data);
    if (useAuth && j && j.ok === false && j.error && j.error.code === 'AUTH') {   // 後端說登入無效／過期／非本校 → 重新登入後重送一次
      await window.DaidiaoAuth.reauth(j.error.message);
      j = await send(action, data);
    }
    if (j.notices && j.notices.length) window.dispatchEvent(new CustomEvent('daidiao-notice', { detail: j.notices }));
    if (!j.ok) throw new ApiError(j.error || { code: 'UNKNOWN', message: '未知錯誤' });
    return j.data;
  }

  window.DaidiaoApi = { call, isMock, apiUrl, token, email, ApiError };
})();
