window.DAIDIAO_APP_VERSION = '2.0';
// 部署設定：上線到 GitHub Pages 時，把下面改成 GAS Web App 的 /exec 網址即可（留空 = 單機 mock 模式）
window.DAIDIAO_API_URL = 'https://script.google.com/macros/s/AKfycbw1ZIiYC9Yb2dJ2SL3weRy2gkFX2nMQZlPibnGHTz-umqq6xj3JoVwrEqBh7u1Xec8-/exec';
// 正式版 Google 登入（GIS）：Google Cloud「OAuth 用戶端 ID」（網頁應用程式，格式 xxxx.apps.googleusercontent.com）。
//   只有 DAIDIAO_API_URL 有填時才會用到；必須和 GAS 的 Script Property GOOGLE_CLIENT_ID 填同一個。單機 mock 模式不需要。
window.DAIDIAO_GOOGLE_CLIENT_ID = '715950356221-erd3ojlto378aslc7gdmu1rpjhhjkmlf.apps.googleusercontent.com';
// [測試用] 首頁右上角「切換使用者」：只在單機 mock 模式（上面網址留空）且這裡為 true 時出現。
//   上架前移除/關閉切換使用者：改成 false（正式版填了 DAIDIAO_API_URL 時本來就不會出現；GAS 也不接受 mock: 登入）。
window.DAIDIAO_TEST_TOOLS = false;
