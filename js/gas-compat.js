/**
 * gas-compat.js — 讓原本的頁面程式碼不用改：google.script.run.withSuccessHandler(..).fn(a, b)
 * → 呼叫前端商業邏輯 DaidiaoLogic.fn(a, b)（public/js/logic/app.js），它再透過 DaidiaoApi 讀寫試算表。
 * [需求#9] 送出前確認：會寫入資料的動作，先跳出確認視窗列出將送出的內容。
 */
(function () {
  function runner(ok, fail, userObj) {
    return new Proxy({}, {
      get(_, name) {
        if (name === 'withSuccessHandler') return (h) => runner(h, fail, userObj);
        if (name === 'withFailureHandler') return (h) => runner(ok, h, userObj);
        if (name === 'withUserObject') return (o) => runner(ok, fail, o);
        if (typeof name !== 'string' || name === 'then') return undefined;
        return (...args) => {
          args = JSON.parse(JSON.stringify(args));   // 與 GAS 相同：參數會被序列化
          const done = (r) => { if (ok) setTimeout(() => ok(r, userObj), 0); };   // 成功處理函式裡的錯誤不轉給 failure handler（同 GAS）
          const failed = (e) => { if (fail) setTimeout(() => fail(e, userObj), 0); else console.error('[google.script.run] ' + name + ' 失敗：', e); };
          const fn = window.DaidiaoLogic && window.DaidiaoLogic[name];
          if (!fn) return failed(new Error('前端沒有這個功能：' + name));
          Promise.resolve(window.DaidiaoUI ? window.DaidiaoUI.beforeCall(name, args) : true)
            .then(go => { if (!go) throw Object.assign(new Error('已取消送出'), { code: 'CANCELLED' }); return fn.apply(null, args); })
            .then(done, failed);
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', { get: () => runner(null, null, undefined), configurable: true });
  window.google.script.host = { close() { history.back(); }, setHeight() {}, setWidth() {} };
})();
