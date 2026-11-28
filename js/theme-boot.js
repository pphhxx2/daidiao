/**
 * theme-boot.js — 在任何 CSS 之前同步設定 data-dd-theme，避免先閃經典再變成玻璃。
 *   已記住個人偏好（localStorage DAIDIAO.s2.userThemes，以 email 為鍵）→ 用該偏好；
 *   尚未登入、或這個 email 還沒選過風格（第一次登入）→ 預設 glass。
 *   正式版讀 sessionStorage 的 ID token、單機版讀 mock: token，邏輯與 theme.js 相同。
 */
(function () {
  var DEFAULT = 'glass';
  var NS = 'DAIDIAO.s2.';
  function norm(v) {
    if (v == null || String(v).trim() === '') return DEFAULT;
    var s = String(v).trim().toLowerCase();
    return (s === 'classic' || /經典|原版/.test(s)) ? 'classic' : 'glass';
  }
  function email() {
    try {
      var t = sessionStorage.getItem('DAIDIAO.idToken');
      if (t) {
        var p = String(t).split('.')[1];
        if (p) {
          p = p.replace(/-/g, '+').replace(/_/g, '/');
          var json = JSON.parse(decodeURIComponent(escape(atob(p + '==='.slice((p.length + 3) % 4)))));
          if (json && json.email) return String(json.email).trim().toLowerCase();
        }
      }
    } catch (e) {}
    try {
      var tok = localStorage.getItem(NS + 'token') || '';
      if (/^mock:/i.test(tok)) return tok.replace(/^mock:/i, '').trim().toLowerCase();
    } catch (e) {}
    return '';
  }
  var next = DEFAULT;
  try {
    var m = JSON.parse(localStorage.getItem(NS + 'userThemes') || '{}');
    var e = email();
    if (e && m[e]) next = norm(m[e]);
  } catch (e) {}
  var el = document.documentElement;
  el.setAttribute('data-dd-theme', next);
  el.classList.toggle('dd-theme-glass', next === 'glass');
  el.classList.toggle('dd-theme-classic', next === 'classic');
})();
