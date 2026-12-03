/**
 * templates.js — 信件 / 通知單 / 日曆連結的 HTML 產生器。
 * 原本在 GAS（MailService.gs、PrintLogic.gs、CalendarLogic.gs、AdminSwapLogic.gs 的 getPrintContentSwap），
 * 大修時由 tools/make_templates.py 一次轉換搬到前端；之後直接改這個檔即可（不用重新部署 GAS）。
 * 資料一律由 logic/app.js 依標題讀取後傳入。修改處標 [需求#…]。
 */
// ---- 經費別顯示（[需求#7]）----
const FUND_STYLE_ = {
  '自付':     { label: '自付鐘點', print: '教師自付', color: '#c0392b' },
  '公費派代': { label: '公費派代', print: '公費派代', color: '#27ae60' },
  '學校移撥': { label: '學校移撥', print: '學校移撥', color: '#2980b9' }
};
function fundHtml_(kind) { const f = FUND_STYLE_[kind] || FUND_STYLE_['公費派代']; return `<span style="color:${f.color}; font-weight:bold;">${f.label}</span>`; }
function payForPeriod_(period) { const r = payRates_(); return periodNum_(period) === 8 ? r.p8 : r.normal; }
/** 姓名後加「老師」（已有稱謂就不重複） */
function teacherHonorific_(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  return /老師$/.test(n) ? n : n + '老師';
}
/** 代課通知單「經費」一行：只寫自付（請甲老師付乙老師 N 節 X 元）；不用自付就不提公費／學校移撥。X 為自付節次鐘點費合計（一般／第8節讀系統設定）。 */
function subFundCaption_(items, orig, sub) {
  const list = items || [];
  const selfItems = list.filter(it => (it.fundType || classifyFund_(it.attr, it.isSelfPay)) === '自付');
  if (!selfItems.length) return { text: '不用自付', color: '#27ae60' };
  const total = selfItems.reduce((s, it) => s + (Number(payForPeriod_(it.period)) || 0), 0);
  const amt = total ? ` ${total} 元` : '';
  const who = `請${teacherHonorific_(orig)}付${teacherHonorific_(sub)} ${selfItems.length} 節${amt}`;
  const mixed = selfItems.length < list.length;
  return { text: (mixed ? '混合支應' : '教師自付') + `（${who}）`, color: mixed ? '#8e44ad' : '#c0392b' };
}
function subFundBlock_(items, orig, sub) {
  const f = subFundCaption_(items, orig, sub);
  return `<div class="dd-sub-fund-line" style="color:${f.color}; font-weight:bold;">💰 經費：${f.text}</div>`;
}
// 通知單列印樣式（原 StylePrint.html），週合併通知單預覽用
const PRINT_STYLE_HTML_ = "<style>\n  /* =========================================\n     1. 列印預覽視窗外框 (Modal)\n     ========================================= */\n  .print-modal-overlay {\n    position: fixed; top: 0; left: 0; width: 100%; height: 100%;\n    background: rgba(0, 0, 0, 0.8); z-index: 3000;\n    display: none; justify-content: center; align-items: center;\n    flex-direction: column; overflow: hidden;\n  }\n  .print-modal-header {\n    width: 100%; max-width: 1100px; margin-bottom: 10px; color: white;\n    display: flex; justify-content: space-between; align-items: center;\n  }\n  .print-action-bar { display: flex; gap: 10px; }\n\n  /* =========================================\n     2. A4 預覽容器 (關鍵修改)\n     ========================================= */\n  .a4-preview-container {\n    /* 強制設定為 A4 橫向尺寸 (297mm x 210mm) */\n    width: 297mm !important;\n    height: 210mm !important;\n    min-width: 297mm;\n    min-height: 210mm;\n    \n    background: white; \n    padding: 0; /* 內距由 PrintLogic 控制，這裡歸零 */\n    margin: 0 auto;\n    box-shadow: 0 0 20px rgba(0,0,0,0.5); \n    \n    /* ★★★ 關鍵：螢幕預覽時縮小 85%，防止被螢幕擠壓變形 ★★★ */\n    transform: scale(0.85);\n    transform-origin: top center; \n    \n    /* 修正縮放後下方留白過多的問題 */\n    margin-bottom: -50px; \n    \n    /* 強制字體重置 */\n    color: #000; \n    font-family: \"Noto Sans TC\", sans-serif;\n    box-sizing: border-box;\n    overflow: hidden; /* 禁止出現捲軸 */\n  }\n\n  /* =========================================\n     3. 樣式隔離保護區 (#print-preview-box)\n     ========================================= */\n  \n  /* 強制重置表格樣式，避免被外部干擾 */\n  #print-preview-box table {\n    width: 100% !important;\n    border-collapse: collapse !important;\n    min-width: 0 !important; \n    margin: 0 !important;\n    background-color: transparent !important;\n    table-layout: fixed !important; /* 固定表格寬度 */\n  }\n\n  /* 強制重置標題 (TH) */\n  #print-preview-box th {\n    background-color: #f0f0f0 !important; \n    color: #000 !important;                \n    border: 1px solid #000 !important;     \n    padding: 4px !important;\n    font-weight: bold !important;\n    text-align: center !important;\n    height: auto !important;\n    font-size: 13px !important;\n    box-sizing: border-box !important;\n  }\n\n  /* 強制重置內容 (TD) */\n  #print-preview-box td {\n    border: 1px solid #000 !important;\n    padding: 4px !important;\n    color: #000 !important; \n    vertical-align: middle !important;\n    box-sizing: border-box !important;\n  }\n  \n  /* =========================================\n     4. 按鈕樣式\n     ========================================= */\n  .btn-search { \n    border: none; padding: 8px 15px; border-radius: 4px; \n    cursor: pointer; color: white; font-weight: bold;\n    font-size: 0.9em;\n  }\n  .btn-search:hover { filter: brightness(1.1); }\n\n  /* =========================================\n     5. 列印模式專用設定 (@media print)\n     ========================================= */\n  @media print {\n    @page { \n      size: A4 landscape; \n      margin: 0; /* 關鍵：讓 PrintLogic 的 padding 生效 */\n    }\n    \n    body > :not(#print-modal) { display: none !important; }\n    \n    html, body {\n      width: 100%; height: 100%; margin: 0 !important; padding: 0 !important;\n      background: white; overflow: visible;\n    }\n    \n    #print-modal {\n      display: block !important; position: absolute; left: 0; top: 0; \n      width: 100%; height: 100%; background: white; z-index: 9999;\n    }\n    \n    .print-modal-header, .print-action-bar { display: none !important; }\n    \n    /* 列印時取消縮放，還原 100% 大小 */\n    #print-preview-box {\n      width: 297mm !important; \n      height: 210mm !important;\n      transform: none !important; /* 取消螢幕的 scale(0.85) */\n      margin: 0 !important; \n      box-shadow: none !important;\n      padding: 0 !important; /* 外層 padding 歸零，靠內部 padding */\n    }\n    \n    /* 強制列印背景色 */\n    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }\n  }\n</style>";

// ===== 原 MailService.gs（信件內容）=====
/**
 * 產生信件頁尾 (統一顯示系統自動發送警語)
 */
function _createFooter(promptText, contact) {
  // 提示文字 (若無則顯示空 div)
  const promptHtml = promptText ? 
    `<div style="text-align: center; margin-top: 30px; font-weight: bold; color: #333; font-size: 1.1em;">${promptText}</div>` : 
    `<div style="margin-top: 20px;"></div>`; 

  return `
    ${promptHtml}
    <div style="margin: 10px 0; text-align: center;">
        <a href="${contact.url || '#'}" target="_blank" style="background-color: #3498db; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; display: inline-block;">
            👉 前往系統
        </a>
    </div>
    <hr style="border:0; border-top:1px solid #eee; margin:20px 0;">
    
    <div style="font-size:0.8em; color:#999; text-align: center;">
        ⛔ 此信件由系統自動發送，請勿直接回信，若有疑問，請聯繫教學組。
    </div>
  `;
}

/**
 * 產生代課審核通過信件 (批量 + 表格內按鈕 + 樣式統一版)
 */
function generateBluePassBody(targetName, info, contact, btnHtml, viewItems) {
  
  // 產生表格列
  let tableRows = viewItems.map(item => {
    const payText = fundHtml_(item.fundType || classifyFund_(item.attr, item.isSelfPay));   // [需求#7] 統一經費別
    
    // 如果有日曆連結，顯示小按鈕
    const calBtn = item.calUrl ? 
      `<a href="${item.calUrl}" target="_blank" style="text-decoration:none; background:#e67e22; color:white; padding:3px 8px; border-radius:4px; font-size:0.8em;">📅 加入</a>` : 
      "";

    return `
      <tr style="border-bottom:1px solid #eee;">
        <td style="padding:8px;">${item.date}</td>
        <td style="padding:8px;">${item.period}</td>
        <td style="padding:8px;">${item.className} / ${item.course}</td>
        <td style="padding:8px;">${payText}</td>
        <td style="padding:8px; text-align:center;">${calBtn}</td>
      </tr>
    `;
  }).join("");

  // 計算自付總額
  let totalSelfPay = 0;
  viewItems.forEach(item => {
    if ((item.fundType || classifyFund_(item.attr, item.isSelfPay)) === '自付') {
      const money = payForPeriod_(item.period);   // [需求#8] 鐘點費改讀系統設定
      totalSelfPay += money;
    }
  });

  // ★★★ 修改處：統一樣式 (參考調課信件的黃色區塊) ★★★
  const moneyHtml = totalSelfPay > 0 ? 
    `<div style="background-color: #fff8e1; padding: 15px; border-radius: 5px; margin-top: 20px; color: #856404; border: 1px solid #ffeeba; font-size: 14px;">
       <span style="font-weight: bold;">💰 本次申請需自付總金額：</span> $${totalSelfPay} 
       (請 <span style="color:#c0392b; font-weight:bold;">${info.origTeacher}</span> 老師支付給 <span style="color:#2980b9; font-weight:bold;">${info.subTeacher}</span> 老師)
     </div>` : 
    `<div style="background-color: #e8f5e9; padding: 15px; border-radius: 5px; margin-top: 20px; color: #2e7d32; border: 1px solid #c8e6c9; font-size: 14px;">
       <span style="font-weight: bold;">✅ 經費說明：</span> 本次申請無須自付費用 (學校經費支付)
     </div>`;

  // 額外的提醒區塊 (統一風格)
  const reminderHtml = `
    <div style="background-color: #fff8e1; padding: 15px; border-radius: 5px; margin-top: 10px; color: #856404; border: 1px solid #ffeeba; font-size: 14px;">
       <span style="font-weight: bold;">⚠️ 提醒：</span>請相關教師務必準時前往授課。若有紙本通知單之需求，請自行至系統列印。
    </div>
  `;

  return `
    <div style="font-family: 'Microsoft JhengHei', sans-serif; max-width:700px; margin:0 auto; color:#333; padding:20px;">
      <h3 style="color:#2980b9;">${targetName} 老師您好：</h3>
      <p>單號 <strong>${info.serial}</strong> 的代課申請已<span style="color:#27ae60; font-weight:bold;">審核通過</span>。</p>
      
      <div style="background:#f9f9f9; padding:15px; border-radius:5px; border-left: 6px solid #3498db;">
        <div style="margin-bottom:10px;"><strong>申請人：</strong> ${info.applicant}</div>
        <div style="margin-bottom:10px;"><strong>原授課：</strong> ${info.origTeacher} ⮕ <strong>代課：</strong> ${info.subTeacher}</div>
        
        <table style="width:100%; border-collapse:collapse; font-size:0.9em; background:#fff;">
          <thead style="background:#ecf0f1;">
            <tr>
              <th style="padding:8px; text-align:left;">日期</th>
              <th style="padding:8px; text-align:left;">節次</th>
              <th style="padding:8px; text-align:left;">班級/科目</th>
              <th style="padding:8px; text-align:left;">經費</th>
              <th style="padding:8px; text-align:center;">行事曆</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      
      ${moneyHtml}
      ${reminderHtml}
      
      <div style="text-align:center; margin-top:20px;">${btnHtml}</div>
      <hr style="border:0; border-top:1px solid #eee; margin:20px 0;">
      <div style="font-size:0.8em; color:#999; text-align: center;">
        ⛔ 此信件由系統自動發送，請勿直接回信，若有疑問，請聯繫教學組。
      </div>
    </div>
  `;
}

/**
 * 產生代課審核退件信件 (詳細表格版)
 */
function generateBlueRejectBody(targetName, info, contact, btnHtml, viewItems) {
  // 1. 產生明細表格列
  let detailRows = "";
  if (viewItems && viewItems.length > 0) {
    detailRows = viewItems.map(item => {
      return `
        <tr style="border-bottom:1px solid #eee;">
          <td style="padding:6px;">${item.date}</td>
          <td style="padding:6px;">${item.period}</td>
          <td style="padding:6px;">${item.className} / ${item.course}</td>
        </tr>
      `;
    }).join("");
  }

  // 2. 組裝 HTML
  return `
    <div style="font-family:sans-serif; max-width:600px; margin:0 auto; color:#333;">
      <h3 style="color:#c0392b;">${targetName} 老師您好：</h3>
      <p>單號 <strong>${info.serial}</strong> 的代課申請 <span style="color:#c0392b; font-weight:bold;">已退件</span>。</p>
      
      <div style="background:#fff5f5; padding:15px; border:1px dashed #c0392b; border-radius:5px; margin:20px 0;">
        <strong style="color:#c0392b;">❌ 退件原因：</strong><br>
        ${info.failReason || "(未填寫原因)"}
      </div>

      <div style="background:#f9f9f9; padding:15px; border-radius:5px; margin-bottom:20px;">
        <div style="margin-bottom:10px; font-weight:bold; color:#555; border-bottom:2px solid #ddd; padding-bottom:5px;">
           📋 申請明細 (${info.origTeacher} ⮕ ${info.subTeacher})
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:0.9em; background:#fff;">
          <thead style="background:#ecf0f1;">
            <tr>
              <th style="padding:6px; text-align:left;">日期</th>
              <th style="padding:6px; text-align:left;">節次</th>
              <th style="padding:6px; text-align:left;">班級/科目</th>
            </tr>
          </thead>
          <tbody>
            ${detailRows}
          </tbody>
        </table>
      </div>

      <div style="text-align:center; margin-top:20px;">
         <p style="font-size:0.9em; color:#666;">請依照說明修正後，重新提交申請。</p>
         ${btnHtml}
      </div>
      <hr style="border:0; border-top:1px solid #eee; margin:20px 0;">
      <div style="font-size:0.8em; color:#999; text-align: center;">
        ⛔ 此信件由系統自動發送，請勿直接回信，若有疑問，請聯繫教學組。
      </div>
    </div>
  `;
}

/**
 * 產生調課通過信件內容 (批量 + 表格內按鈕)
 */
function generatePassSwapBody(targetName, info, myDuty, contact) {
  const formatDate = (d) => (d ? d.split('(')[0] : '');
  
  let applicantDisplay = "";
  if (targetName === info.applicant) {
     applicantDisplay = "由 <span style='color: #2980b9;'>您</span> 提出的";
  } else {
     applicantDisplay = `由 <span style='color: #2980b9;'>${info.applicant} 老師</span> 提出的`;
  }

  // 1. 產生 Google 日曆連結
  const linkGo = _createSwapNewCalendarLink(myDuty, targetName);
  const linkNoGo = _createSwapOldCalendarLink(myDuty, targetName);

  // 2. 定義按鈕樣式
  const btnBaseStyle = "background-color: #e67e22; color: #ffffff; text-decoration: none; border-radius: 4px; font-weight: bold; font-family: sans-serif; display: inline-block;";
  
  const btnGoHtml = linkGo ? 
    `<a href="${linkGo}" target="_blank" style="${btnBaseStyle} padding: 6px 12px; font-size: 14px;">📅 加入行事曆</a>` : "";

  const btnNoGoHtml = linkNoGo ? 
    `<a href="${linkNoGo}" target="_blank" style="${btnBaseStyle} padding: 3px 8px; font-size: 12px; margin-left: 10px;">📅 標記免出席</a>` : "";

  // 卡片樣式
  const cardStyle = `
    background-color: #f9f9f9; 
    padding: 25px; 
    border-radius: 5px; 
    border-left: 6px solid #3498db; 
    margin: 25px 0;
  `;
  
  const formatPeriod = (p) => {
    if (!p) return "";
    let s = p.toString();
    if (s.includes('節')) return s;
    return `第${s}節`;
  };

  const periodStr = formatPeriod(myDuty.period);
  const origPeriodStr = formatPeriod(myDuty.origPeriod);
  const dayStr = myDuty.day || ""; 
  const origDayStr = myDuty.origDay || "";

  return `
    <div style="font-family: 'Microsoft JhengHei', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; line-height: 1.5;">
      
      <h3 style="margin-bottom: 20px; font-size: 1.2em; color: #2c3e50;">${targetName} 老師您好：</h3>
      
      <p style="font-size: 15px;">
        ${applicantDisplay} 調課申請 (單號：${info.serial})，經教學組審核 <span style="color: #27ae60; font-weight: bold;">已通過</span>。
      </p>
      
      <p style="font-size: 15px;">以下是您的授課異動資訊，請確認：</p>
      
      <div style="${cardStyle}">
          
          <div style="margin-bottom: 15px; display: flex; justify-content: space-between; align-items: center;">
             <div style="font-weight: bold; font-size: 18px; color: #3498db;">
                 <span style="display:inline-block; margin-right:8px; font-size:1.2em;">📋</span> ${targetName} 老師應去上課時間
             </div>
             <div style="margin-left: 15px;">
                 ${btnGoHtml}
             </div>
          </div>
          
          <div style="margin-bottom: 12px; font-size: 24px; color: #333; line-height: 1.3;">
              <span style="font-size: 16px; font-weight: bold; color: #555;">時間：</span> 
              ${formatDate(myDuty.date)} (${dayStr}${periodStr})
          </div>
          
          <div style="margin-bottom: 12px; font-size: 24px; color: #333; line-height: 1.3;">
              <span style="font-size: 16px; font-weight: bold; color: #555;">班級/科目：</span> 
              ${myDuty.className} ${myDuty.course}
          </div>

          ${myDuty.counterpart ? `
          <div style="margin-bottom: 10px; font-size: 16px; color: #2c3e50; line-height: 1.4;">
              <span style="font-weight: bold; color: #555;">調課對象：</span> 
              與 <strong style="color: #2980b9;">${teacherHonorific_(myDuty.counterpart)}</strong> 互調
          </div>` : ''}
          
          <div style="margin-top: 15px; font-size: 14px; color: #999; display: flex; align-items: center; flex-wrap: wrap;">
              <span>(原時段參考：${formatDate(myDuty.origDate)} ${origDayStr}${origPeriodStr})</span>
              ${btnNoGoHtml}
          </div>

      </div>

      <div style="background-color: #fff8e1; padding: 15px; border-radius: 5px; margin-top: 20px; color: #856404; border: 1px solid #ffeeba; font-size: 14px;">
        <span style="font-weight: bold;">⚠️ 提醒：</span>請務必準時前往授課。若有紙本通知單之需求，請自行至系統列印。
      </div>

      ${_createFooter("", contact)}
    </div>
  `;
}

/**
 * 退件信件 (新增：顯示原始申請內容)
 */
function generateRejectSwapBody(targetName, info, contact) {
   let applicantDisplay = "";
   if (targetName === info.applicant) {
      applicantDisplay = "由 <span style='color: #2980b9;'>您</span> 提出的";
   } else {
      applicantDisplay = `由 <span style='color: #2980b9;'>${info.applicant} 老師</span> 提出的`;
   }

   const btnTextFail = "請修正相關問題後，點擊下方按鈕重新申請：";

   // 格式化 helper
   const formatDate = (d) => (d ? d.split('(')[0] : '');
   const formatPeriod = (p) => {
      if (!p) return "";
      let s = p.toString();
      if (s.includes('節')) return s;
      return `第${s}節`;
   };

   return `
    <div style="font-family: 'Microsoft JhengHei', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; line-height: 1.6;">
      <h3 style="color: #2c3e50;">${targetName} 老師您好：</h3>
      <p><strong>${applicantDisplay}</strong>調課申請 (單號：${info.serial})，經教學組審核 <span style="color: #c0392b; font-weight: bold;">未通過</span>。</p>
      <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
      
      <h4 style="background-color: #fdecea; padding: 10px; border-left: 4px solid #c0392b; margin-top: 0; color: #c0392b;">❌ 退件原因</h4>
      <div style="padding: 15px; background-color: #fff5f5; border: 1px dashed #c0392b; border-radius: 5px; color: #c0392b; font-weight: bold; font-size: 16px;">
         ${info.rejectReason}
      </div>

      <div style="margin-top: 25px; border: 1px solid #e0e0e0; border-radius: 6px; overflow: hidden;">
          <div style="background-color: #f5f5f5; padding: 10px 15px; color: #666; font-weight: bold; font-size: 14px; border-bottom: 1px solid #eee;">
              📄 原始申請內容
          </div>
          <div style="padding: 15px; font-size: 14px; background-color: #ffffff;">
              
              <div style="margin-bottom: 10px;">
                  <span style="display:inline-block; width: 80px; color: #999;">調課教師：</span>
                  <span style="font-weight: bold; color: #2980b9;">${info.teacher}</span> 
                  <br>
                  <span style="display:inline-block; width: 80px;"></span>
                  <span>${formatDate(info.origDate)} ${formatPeriod(info.origPeriod)} (${info.origClass} ${info.origCourse})</span>
              </div>

              <div style="border-top: 1px dashed #ddd; margin: 10px 0;"></div>

              <div>
                  <span style="display:inline-block; width: 80px; color: #999;">被調教師：</span>
                  <span style="font-weight: bold; color: #16a085;">${info.swapTeacher}</span>
                  <br>
                  <span style="display:inline-block; width: 80px;"></span>
                  <span>${formatDate(info.targetDate)} ${formatPeriod(info.targetPeriod)} (${info.targetClass} ${info.targetCourse})</span>
              </div>

          </div>
      </div>
      
      ${_createFooter(btnTextFail, contact)}
    </div>
   `;
}


/**
 * 產生代課審核通過信件 (專屬給【申請人】的版本)
 * - 不顯示行事曆按鈕 (因為申請人不需要上課)
 * - 使用新版經費邏輯 (公費派代 / 學校移撥 / 自付鐘點)
 */
function generateSubPassAppBody(targetName, info, contact, btnHtml, viewItems) {
  
  // 1. 產生表格列 (不含行事曆)
  let tableRows = viewItems.map(item => {
    
    // ★★★ 新版經費判斷邏輯 ★★★
    const payText = fundHtml_(item.fundType || classifyFund_(item.attr, item.isSelfPay));   // [需求#7] 統一經費別
    
    return `
      <tr style="border-bottom:1px solid #eee;">
        <td style="padding:8px;">${item.date}</td>
        <td style="padding:8px;">${item.period}</td>
        <td style="padding:8px;">${item.className} / ${item.course}</td>
        <td style="padding:8px;">${payText}</td>
      </tr>
    `;
  }).join("");

  // 2. 組裝給申請人的信件內容
  return `
    <div style="font-family: 'Microsoft JhengHei', sans-serif; max-width:700px; margin:0 auto; color:#333; padding:20px;">
      <h3 style="color:#2980b9;">${targetName} 老師您好：</h3>
      <p>由您為 <strong>${info.origTeacher}</strong> 老師送出的代課申請 (單號 <strong>${info.serial}</strong>)，已經由教學組 <span style="color:#27ae60; font-weight:bold;">審核通過</span> 囉！</p>
      
      <div style="background:#f9f9f9; padding:15px; border-radius:5px; border-left: 6px solid #3498db; margin-top: 15px;">
        <div style="margin-bottom:10px; font-size:1.1em;">
          <strong>原授課：</strong> <span style="text-decoration:line-through; color:#95a5a6;">${info.origTeacher}</span> 
          <span style="color:#555; margin:0 8px;">➡</span> 
          <strong>代課師：</strong> <span style="color:#e67e22; font-weight:bold;">${info.subTeacher}</span>
        </div>
        
        <table style="width:100%; border-collapse:collapse; font-size:0.95em; background:#fff; margin-top:15px;">
          <thead style="background:#ecf0f1;">
            <tr>
              <th style="padding:8px; text-align:left;">日期</th>
              <th style="padding:8px; text-align:left;">節次</th>
              <th style="padding:8px; text-align:left;">班級/科目</th>
              <th style="padding:8px; text-align:left;">經費來源</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      
      <div style="text-align:center; margin-top:30px;">
         <p style="font-size:0.9em; color:#666;">您可以點擊下方按鈕前往系統查看詳細資訊：</p>
         ${btnHtml}
      </div>
      
      <hr style="border:0; border-top:1px solid #eee; margin:30px 0 20px 0;">
      <div style="font-size:0.8em; color:#999; text-align: center;">
        ⛔ 此信件由系統自動發送，請勿直接回信，若有疑問，請聯繫教學組。
      </div>
    </div>
  `;
}

/**
 * 產生調課通過信件 (專屬給【申請人】的版本)
 * - 同時顯示雙方異動明細
 * - 不顯示行事曆按鈕
 */
function generateSwapPassAppBody(targetName, info, contact, btnHtml) {
  const formatDate = (d) => (d ? d.split('(')[0] : '');
  const formatPeriod = (p) => {
    if (!p) return "";
    let s = p.toString();
    return s.includes('節') ? s : `第${s}節`;
  };

  return `
    <div style="font-family: 'Microsoft JhengHei', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; line-height: 1.6;">
      <h3 style="color: #2c3e50;">${targetName} 老師您好：</h3>
      <p>由 <span style="color: #2980b9; font-weight:bold;">您</span> 提出的調課申請 (單號：${info.serial})，經教學組審核 <span style="color: #27ae60; font-weight:bold;">已通過</span>。</p>
      
      <p style="font-size: 15px;">以下是本次調課的完整異動明細：</p>
      
      <div style="background-color: #f4f6f9; padding: 20px; border-radius: 8px; border-top: 4px solid #3498db; margin: 20px 0;">
        <div style="margin-bottom: 20px; padding-bottom: 15px; border-bottom: 1px dashed #ccc;">
          <div style="font-weight: bold; color: #2980b9; margin-bottom: 8px;">👤 ${info.teacherA} 老師</div>
          <div style="font-size: 14px;">
            原時段：${formatDate(info.dateA)} (${info.dayA}${formatPeriod(info.periodA)})<br>
            <span style="color: #e67e22; font-weight: bold;">⮕ 調整後：</span> ${formatDate(info.dateB)} (${info.dayB}${formatPeriod(info.periodB)})
          </div>
        </div>

        <div>
          <div style="font-weight: bold; color: #16a085; margin-bottom: 8px;">👤 ${info.teacherB} 老師</div>
          <div style="font-size: 14px;">
            原時段：${formatDate(info.dateB)} (${info.dayB}${formatPeriod(info.periodB)})<br>
            <span style="color: #e67e22; font-weight: bold;">⮕ 調整後：</span> ${formatDate(info.dateA)} (${info.dayA}${formatPeriod(info.periodA)})
          </div>
        </div>
      </div>

      <div style="text-align:center; margin-top:30px;">
         <p style="font-size:0.9em; color:#666;">您可以點擊下方按鈕前往系統查看詳細資訊：</p>
         ${btnHtml}
      </div>

      <div style="background-color: #fff8e1; padding: 15px; border-radius: 5px; color: #856404; border: 1px solid #ffeeba; font-size: 14px; margin-top: 20px;">
        <span style="font-weight: bold;">✅ 提醒：</span> 系統已同步發送通知給兩位授課教師。若有紙本通知單需求，請至系統列印。
      </div>

      <hr style="border:0; border-top:1px solid #eee; margin:30px 0 20px 0;">
      <div style="font-size:0.8em; color:#999; text-align: center;">
        ⛔ 此信件由系統自動發送，請勿直接回信，若有疑問，請聯繫教學組。
      </div>
    </div>
  `;
}

function getFooter(contact) {
  return `<div style="margin-top: 30px; font-size: 0.9em; color: #888; border-top: 1px dashed #ddd; padding-top: 10px;">若有任何疑問，請聯繫調代課務承辦人或教學組。<br><strong>${contact.name}</strong> (分機：${contact.ext})<br>Email：<a href="mailto:${contact.email}" style="color: #3498db;">${contact.email}</a></div>`;
}

// ===== 原 CalendarLogic.gs =====
// ============================================================
// CalendarLogic.gs — 由原始 CalendarLogic.txt 整理（代調課系統 單機版 / GAS 後端共用）
// 標註 [單機版修正] 的地方是與原始碼不同之處
// ============================================================
// ==========================================
// CalendarLogic.gs - Google 日曆連結產生器
// ==========================================

/**
 * 核心功能：產生 "新增 Google 日曆活動" 的超連結
 * @param {Object} data - 包含代課資訊的物件
 * @return {string} 完整的 URL
 */
function _createCalendarLink(data) {
  // 1. 定義作息時間表 (格式：HHmm)
  const SCHEDULE_MAP = {
    "1":  { start: "0810", end: "0900" },
    "2":  { start: "0910", end: "1000" },
    "3":  { start: "1010", end: "1100" },
    "4":  { start: "1110", end: "1200" },
    "5":  { start: "1305", end: "1355" },
    "6":  { start: "1405", end: "1455" },
    "7":  { start: "1510", end: "1600" },
    "8":  { start: "1605", end: "1655" }
  };

  try {
    // 2. 解析節次
    const periodNum = data.period.toString().replace(/\D/g, ''); 
    const timeSlot = SCHEDULE_MAP[periodNum];

    if (!timeSlot) {
      console.log("找不到節次對應時間: " + data.period);
      return ""; 
    }

    // 3. ★★★ 處理日期格式 (從 F 欄直接解析) ★★★
    // data.date 的格式範例："2025-12-16(星期二)" 或 "2025/12/16"
    // 我們只要取 "(" 之前的部分，也就是 "2025-12-16"
    const cleanDate = data.date.split('(')[0].trim().replace(/-/g, '/'); // 統一將 - 轉為 /
    
    const dateObj = new Date(cleanDate);
    
    // 檢查解析出來的年份是否合理 (例如不該是 2001)
    // 如果 F 欄真的只寫 "12/16" 沒年份，系統才會預設 2001，但您的 F 欄有年份，所以這裡會正確。
    const yyyy = dateObj.getFullYear(); 
    const mm = (dateObj.getMonth() + 1).toString().padStart(2, '0');
    const dd = dateObj.getDate().toString().padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;

    // 4. 組合時間
    const startDateTime = `${dateStr}T${timeSlot.start}00`;
    const endDateTime = `${dateStr}T${timeSlot.end}00`;

    // 5. 組合標題
    const shortDate = `${mm}/${dd}`;
    const title = `[代課] ${shortDate} 第${periodNum}節 ${data.course} (${data.className})`;

    // 6. 組合說明
    const details = `
單號：${data.serial}
原授課教師：${data.origTeacher}
代課教師：${data.subTeacher}
假別：${data.type}
備註：${data.note || '無'}
(此活動由代課系統自動產生)
    `.trim();

    // 7. 組合地點
    const location = `${data.className}教室`;

    // 8. 建立連結
    const baseUrl = "https://calendar.google.com/calendar/render?action=TEMPLATE";
    const finalUrl = `${baseUrl}&text=${encodeURIComponent(title)}&dates=${startDateTime}/${endDateTime}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(location)}`;

    return finalUrl;

  } catch (e) {
    console.error("產生行事曆連結錯誤: " + e.toString());
    return "";
  }
}

/**
 * 輔助功能：產生按鈕 HTML
 */
function _getCalendarButtonHtml(link) {
  if (!link) return ""; // 如果沒連結就不顯示按鈕
  
  // 按鈕樣式 (橘色系) - 配合系統按鈕修改大小
  // 關鍵：加入 width: 220px; text-align: center; padding: 12px 0; margin: 5px;
  const btnStyle = `
    display: inline-block;
    width: 220px; 
    background-color: #e67e22;
    color: #ffffff;
    padding: 12px 0;
    text-decoration: none;
    border-radius: 5px;
    font-weight: bold;
    font-family: sans-serif;
    text-align: center;
    margin: 5px;
  `;
  
  // 根據連結內容判斷文字 (如果是免出席，文字可改，或者統一叫加入行事曆也可以)
  // 這裡為了簡單，我們維持「📅 加入行事曆」，或者您可以改成「📅 加入 / 查看行事曆」
  let btnText = "📅 加入行事曆";
  if (link.includes("不用出席")) {
      btnText = "📅 加入行事曆 (免出席)";
  }

  return `<a href="${link}" target="_blank" style="${btnStyle}">${btnText}</a>`;
}

/**
 * 新增功能：產生 "原授課教師-免出席" 的日曆連結
 * @param {Object} data - 包含代課資訊的物件
 * @return {string} 完整的 URL
 */
function _createOriginalTeacherCalendarLink(data) {
  // 1. 定義作息時間表 (沿用原本設定)
  const SCHEDULE_MAP = {
    "1":  { start: "0810", end: "0900" },
    "2":  { start: "0910", end: "1000" },
    "3":  { start: "1010", end: "1100" },
    "4":  { start: "1110", end: "1200" },
    "5":  { start: "1305", end: "1355" },
    "6":  { start: "1405", end: "1455" },
    "7":  { start: "1510", end: "1600" },
    "8":  { start: "1605", end: "1655" }
  };

  try {
    // 2. 解析節次
    const periodNum = data.period.toString().replace(/\D/g, ''); 
    const timeSlot = SCHEDULE_MAP[periodNum];

    if (!timeSlot) return ""; 

    // 3. 處理日期格式 (沿用原本邏輯)
    const cleanDate = data.date.split('(')[0].trim().replace(/-/g, '/');
    const dateObj = new Date(cleanDate);
    const yyyy = dateObj.getFullYear(); 
    const mm = (dateObj.getMonth() + 1).toString().padStart(2, '0');
    const dd = dateObj.getDate().toString().padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;

    // 4. 組合時間
    const startDateTime = `${dateStr}T${timeSlot.start}00`;
    const endDateTime = `${dateStr}T${timeSlot.end}00`;

    // 5. ★★★ 組合標題 (針對原授課師) ★★★
    // 格式：【不用出席】[日期][節次][班級][課程名稱] - 已安排[代課老師]代課
    const shortDate = `${mm}/${dd}`;
    const title = `【不用出席】${shortDate} 第${periodNum}節 ${data.className} ${data.course} - 已安排${data.subTeacher}代課`;

    // 6. ★★★ 組合說明 (針對原授課師) ★★★
    const details = `本時段課程已安排由 ${data.subTeacher} 代課，您當節無需前往教室。`;

    // 7. ★★★ 地點 (留空) ★★★
    const location = "";

    // 8. 建立連結
    const baseUrl = "https://calendar.google.com/calendar/render?action=TEMPLATE";
    const finalUrl = `${baseUrl}&text=${encodeURIComponent(title)}&dates=${startDateTime}/${endDateTime}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(location)}`;

    return finalUrl;

  } catch (e) {
    console.error("產生原授課行事曆連結錯誤: " + e.toString());
    return "";
  }
}

/**
 * 新增功能：產生調課 - "免出席" 日曆連結 (Old Duty)
 * @param {Object} data - 包含調課資訊的物件
 * @param {string} teacherName - 老師姓名
 */
function _createSwapOldCalendarLink(data, teacherName) {
  const SCHEDULE_MAP = {
    "1":  { start: "0810", end: "0900" },
    "2":  { start: "0910", end: "1000" },
    "3":  { start: "1010", end: "1100" },
    "4":  { start: "1110", end: "1200" },
    "5":  { start: "1305", end: "1355" },
    "6":  { start: "1405", end: "1455" },
    "7":  { start: "1510", end: "1600" },
    "8":  { start: "1605", end: "1655" }
  };

  try {
    // 取得「原時段」節次
    const periodNum = data.origPeriod.toString().replace(/\D/g, ''); 
    const timeSlot = SCHEDULE_MAP[periodNum];
    if (!timeSlot) return ""; 

    // 解析「原時段」日期
    const cleanDate = data.origDate.split('(')[0].trim().replace(/-/g, '/');
    const dateObj = new Date(cleanDate);
    const yyyy = dateObj.getFullYear(); 
    const mm = (dateObj.getMonth() + 1).toString().padStart(2, '0');
    const dd = dateObj.getDate().toString().padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;

    const startDateTime = `${dateStr}T${timeSlot.start}00`;
    const endDateTime = `${dateStr}T${timeSlot.end}00`;

    // 標題與內容
    const shortDate = `${mm}/${dd}`;
    const counterpartName = teacherHonorific_(data.counterpart) || "對方老師";
    const newPerNum = (data.period || '').toString().replace(/\D/g, '');
    const newPerLabel = newPerNum ? `第${newPerNum}節` : (data.period || '');
    const title = `【不用出席】${shortDate} 第${periodNum}節 ${data.origClass} ${data.origCourse} (與${counterpartName}調課)`;
    const noteLine = data.note ? `\n申請備註：${data.note}` : '';

    const details = `單號：${data.serial}\n調課對象：與 ${counterpartName} 調課\n原課程：${data.origClass} / ${data.origCourse}\n本時段課程已調至 ${data.date || ''}${newPerLabel ? ' ' + newPerLabel : ''}，本節改由 ${counterpartName} 前往授課，您無需前往教室。${noteLine}\n\n(此活動由調課系統自動產生)`;

    const baseUrl = "https://calendar.google.com/calendar/render?action=TEMPLATE";
    return `${baseUrl}&text=${encodeURIComponent(title)}&dates=${startDateTime}/${endDateTime}&details=${encodeURIComponent(details)}&location=`;

  } catch (e) {
    console.error("產生調課免出席連結錯誤: " + e.toString());
    return "";
  }
}

/**
 * 新增功能：產生調課 - "應出席" 日曆連結 (New Duty)
 * @param {Object} data - 包含調課資訊的物件
 * @param {string} teacherName - 老師姓名
 */
function _createSwapNewCalendarLink(data, teacherName) {
  const SCHEDULE_MAP = {
    "1":  { start: "0810", end: "0900" },
    "2":  { start: "0910", end: "1000" },
    "3":  { start: "1010", end: "1100" },
    "4":  { start: "1110", end: "1200" },
    "5":  { start: "1305", end: "1355" },
    "6":  { start: "1405", end: "1455" },
    "7":  { start: "1510", end: "1600" },
    "8":  { start: "1605", end: "1655" }
  };

  try {
    // 取得「新時段」節次
    const periodNum = data.period.toString().replace(/\D/g, ''); 
    const timeSlot = SCHEDULE_MAP[periodNum];
    if (!timeSlot) return ""; 

    // 解析「新時段」日期
    const cleanDate = data.date.split('(')[0].trim().replace(/-/g, '/');
    const dateObj = new Date(cleanDate);
    const yyyy = dateObj.getFullYear(); 
    const mm = (dateObj.getMonth() + 1).toString().padStart(2, '0');
    const dd = dateObj.getDate().toString().padStart(2, '0');
    const dateStr = `${yyyy}${mm}${dd}`;

    const startDateTime = `${dateStr}T${timeSlot.start}00`;
    const endDateTime = `${dateStr}T${timeSlot.end}00`;

    // 標題與內容
    const shortDate = `${mm}/${dd}`;
    const counterpartName = teacherHonorific_(data.counterpart) || "對方老師";
    const origPerNum = (data.origPeriod || '').toString().replace(/\D/g, '');
    const origPerLabel = origPerNum ? `第${origPerNum}節` : (data.origPeriod || '');
    const noteLine = data.note ? `\n申請備註：${data.note}` : '';
    const title = `[調課] ${shortDate} 第${periodNum}節 ${data.course} (${data.className})`;
    const details = `單號：${data.serial}\n調課對象：與 ${counterpartName} 調課\n應出席授課：${data.className} / ${data.course}\n(原本是 ${data.origDate}${origPerLabel ? ' ' + origPerLabel : ''} 的課程)${noteLine}\n\n(此活動由調課系統自動產生)`;
    const location = `${data.className}教室`;

    const baseUrl = "https://calendar.google.com/calendar/render?action=TEMPLATE";
    return `${baseUrl}&text=${encodeURIComponent(title)}&dates=${startDateTime}/${endDateTime}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(location)}`;

  } catch (e) {
    console.error("產生調課應出席連結錯誤: " + e.toString());
    return "";
  }
}
// ===== 原 PrintLogic.gs =====
// ============================================================
// PrintLogic.gs — 由原始 PrintLogic.txt 整理（代調課系統 單機版 / GAS 後端共用）
// 標註 [單機版修正] 的地方是與原始碼不同之處
// ============================================================
// ==========================================
// PrintLogic.gs - 列印通知單共用邏輯 (最終修正版：修復原授課顯示 + 單筆過濾)
// ==========================================

function _getPrintDate() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy/MM/dd");
}

function _calculateWeekDates(dateStr) {
  if (!dateStr) return { weekDates: ["","","","",""], dayIndex: -1, targetDateObj: new Date() };
  const raw = dateStr.split('(')[0].trim().replace(/-/g, '/');
  const targetDate = new Date(raw);
  if (isNaN(targetDate.getTime())) return { weekDates: ["","","","",""], dayIndex: -1, targetDateObj: new Date() };

  let dayOfWeek = targetDate.getDay();
  if (dayOfWeek === 0) dayOfWeek = 7; 

  const mondayDate = new Date(targetDate);
  mondayDate.setDate(targetDate.getDate() - (dayOfWeek - 1));

  const weekDates = [];
  for (let i = 0; i < 5; i++) {
    let d = new Date(mondayDate);
    d.setDate(mondayDate.getDate() + i);
    let m = (d.getMonth() + 1).toString().padStart(2, '0');
    let day = d.getDate().toString().padStart(2, '0');
    weekDates.push(`${m}/${day}`);
  }
  return { weekDates: weekDates, dayIndex: dayOfWeek, targetDateObj: targetDate };
}

/**
 * 工具 3: 產生 A4 雙欄列印 HTML
 */
function _createPrintSlip_(opt, spec) {
  const title = spec.title || '班級';
  const role = spec.role || 'class';
  const teacherName = spec.teacher || '';
  const getCell = spec.getCell || opt.getCell;
  let rowsHtml = '';
  for (let p = 1; p <= 8; p++) {
    rowsHtml += `<tr><td style="border:1px solid #000; padding:2px; height:35px; vertical-align:middle; text-align:center;">${p}</td>`;
    for (let d = 1; d <= 5; d++) {
      const cellData = (getCell && getCell(d, p)) || { html: "&nbsp;", style: "" };
      rowsHtml += `<td style="border:1px solid #000; padding:2px; height:35px; vertical-align:middle; text-align:center; ${cellData.style || ''}">${cellData.html || "&nbsp;"}</td>`;
    }
    rowsHtml += `</tr>`;
  }
  const bottomInfoHtml = spec.footerHtml != null ? spec.footerHtml : (opt.getFooter ? opt.getFooter(title) : '');
  const labelClass = 'dynamic-label-' + (role === 'office' || (role === 'teacher' && teacherName && teacherName === opt.rightUser) ? 'right' : 'left');
  const teacherAttr = role === 'teacher' && teacherName ? ` data-teacher="${teacherName}"` : '';
  return `
      <div class="dd-slip dd-slip-${role}" data-role="${role}" data-slip-title="${title}" style="width: 49%; height: 100%; border: 1px solid #000; padding: 15px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between;">
        <div>
            <div style="text-align: center; margin-bottom: 8px;">
              <h2 style="margin: 0; font-size: 1.6em; letter-spacing: 2px;">${opt.title}</h2>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 1.05em; border-bottom: 2px solid #000; padding-bottom: 5px;">
              ${opt.headerHtml}
            </div>
        </div>
        <div style="flex-grow: 1; display: flex; flex-direction: column; justify-content: flex-start;">
            <table style="width: 100%; border-collapse: collapse; text-align: center; font-size: 0.9em; table-layout: fixed;">
              <thead>
                <tr style="background-color: #f0f0f0; height: 32px;">
                  <th style="border:1px solid #000; width: 8%;">節</th>
                  <th style="border:1px solid #000; width: 18.4%;">一</th>
                  <th style="border:1px solid #000; width: 18.4%;">二</th>
                  <th style="border:1px solid #000; width: 18.4%;">三</th>
                  <th style="border:1px solid #000; width: 18.4%;">四</th>
                  <th style="border:1px solid #000; width: 18.4%;">五</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
            <div style="margin-top: 8px; font-size: 0.95em; padding-left: 2px;">
                <div style="margin-bottom: 3px;">單號：${opt.serial}</div>
                <div style="margin-bottom: 5px;"><strong>事由：</strong>${opt.reason}</div>
                ${bottomInfoHtml}
            </div>
        </div>
        <div style="margin-top: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-end;">
             <div style="font-size: 1.1em; border-bottom: 1px solid #ccc; padding-bottom: 2px;">教學組核章：　　　　　</div>
             <div style="font-size: 0.8em; color: #666; text-align: right;">
                <div style="margin-bottom: 2px;">${opt.printDate}</div>
                <span class="${labelClass}"${teacherAttr} data-title="${title}">[${title} 留存]</span>
             </div>
          </div>
        </div>
      </div>`;
}
function _packPrintSheets_(slipHtmls, sheetClass) {
  let html = '';
  const empty = `<div class="dd-slip dd-slip-empty" style="width:49%;height:100%;"></div>`;
  for (let i = 0; i < slipHtmls.length; i += 2) {
    const a = slipHtmls[i], b = slipHtmls[i + 1] || empty;
    html += `
    <div class="print-sheet ${sheetClass || ''}">
      <div style="display: flex; justify-content: space-between; width: 100%; height: 100%; align-items: center;">
        ${a}
        <div style="border-left: 1px dashed #999; height: 95%; margin: 0 5px;"></div>
        ${b}
      </div>
    </div>`;
  }
  return html;
}
/**
 * 工具 3: 產生 A4 雙欄列印 HTML。
 *  預設聯（班級留存，一班一聯＋教務處）與老師聯（切換對象／寄信）分開：每張 A4 橫式放 2 聯，跨頁自動分頁。
 */
function _generatePrintLayout(opt) {
  const defaultSlips = opt.defaultSlips, teacherSlips = opt.teacherSlips;
  if (defaultSlips && defaultSlips.length) {
    return _packPrintSheets_(defaultSlips.map(s => _createPrintSlip_(opt, s)), 'dd-sheet-default')
      + (teacherSlips && teacherSlips.length ? _packPrintSheets_(teacherSlips.map(s => _createPrintSlip_(opt, s)), 'dd-sheet-teacher') : '');
  }
  const classTitle = opt.className ? opt.className : "班級";
  const classFooter = opt.getFooter ? opt.getFooter(classTitle) : '';
  const officeFooter = opt.getFooter ? opt.getFooter('教務處') : '';
  const cell = opt.getCell;
  return _generatePrintLayout(Object.assign({}, opt, {
    defaultSlips: [
      { title: classTitle, role: 'class', getCell: cell, footerHtml: classFooter },
      { title: '教務處', role: 'office', teacher: opt.rightUser, getCell: cell, footerHtml: officeFooter }
    ],
    teacherSlips: [
      { title: opt.leftUser || '原授課', role: 'teacher', teacher: opt.leftUser, getCell: cell, footerHtml: classFooter },
      { title: (opt.rightUser || '代課師'), role: 'teacher', teacher: opt.rightUser, getCell: cell, footerHtml: officeFooter }
    ]
  }));
}

function getSubPrintContent(input, printMode = 'single') {
  
  let footerNote = "註：教室日誌中請填寫實際上有課的老師"; 
  footerNote = cfg_('subPrintNote', 'swap', footerNote);   // 系統設定「代課單說明文字(班級)」

  let data;
  if (typeof input === 'string' || typeof input === 'number') {
    data = _loadSubDataFromSheet(input);
    if (!data) return "<div style='color:red;'>❌ 找不到單號資料</div>";
  } else if (typeof input === 'object' && input !== null) {
    data = input;
  } else {
    return "<div style='color:red;'>❌ 參數格式錯誤</div>";
  }

  if (!data.applicant || !data.subTeacher) {
    return `<div style='color:red;'>❌ 資料不完整<br>原授課：${data.applicant || '(空白)'}<br>代課師：${data.subTeacher || '(空白)'}</div>`;
  }

  // 優先顯示原授課教師，若無則顯示申請人
  const realOrigTeacher = data.origTeacher || data.applicant;
  data.origTeacher = realOrigTeacher; 

  // ★★★ 核心分流邏輯 ★★★
  if (data.items && data.items.length > 0) {
    
    if (printMode === 'batch') {
       return _generateBatchSubPrint(data);
    }

    if (typeof input === 'string') {
        const targetSerial = String(input).trim();
        const exactMatch = data.items.filter(item => String(item.serial).trim() === targetSerial);
        
        if (exactMatch.length > 0) {
            data.items = exactMatch;
        } else {
            const specificItem = data.items.find(item => item.serial === targetSerial);
            if (specificItem) {
                const targetClass = specificItem.className;
                data.items = data.items.filter(item => item.className === targetClass);
            }
        }
    }

    return _generateBatchSubPrint(data);
  }

  // --- 以下是舊的單筆結構 fallback ---
  const dateInfo = _calculateWeekDates(data.date); 
  const targetPeriod = parseInt(String(data.period).replace(/\D/g, '')) || -1;
  const targetDay = dateInfo.dayIndex; 
  let shortDate = data.date;
  try {
    const d = new Date(data.date.split('(')[0].trim());
    shortDate = (d.getMonth() + 1).toString().padStart(2, '0') + '/' + d.getDate().toString().padStart(2, '0');
  } catch(e) {}

  const getCellCallback = (showPay) => (d, p) => {
    if (d === targetDay && p === targetPeriod) {
      const isSelfPay = (data.fundType || classifyFund_(data.attr, data.isSelfPay)) === '自付';
      const courseColor = (showPay && isSelfPay) ? "#c0392b" : "#333";
      const payTag = (showPay && isSelfPay) ? '<span style="font-size:0.8em; color:#c0392b;">(自付)</span>' : '';
      return {
        html: `<div style="font-weight:bold; font-size:1.1em; line-height:1.2;">${shortDate}</div><div style="font-size:1em; line-height:1.2;">${data.className}</div><div style="color:${courseColor}; font-size:0.9em; line-height:1.2; margin-top:2px;">${data.course} ${payTag}</div>`,
        style: ""
      };
    }
    return { html: "&nbsp;", style: "" };
  };

  const getFooterCallback = (suffix) => {
    const item = { fundType: data.fundType, attr: data.attr, isSelfPay: data.isSelfPay, period: data.period };
    const fund = subFundBlock_([item], realOrigTeacher, data.subTeacher);
    if (suffix.includes('教務處')) {
      return `<div style="text-align:left; font-size:0.9em; margin-top:5px;">${fund}</div>`;
    }
    // 班級聯：只放教室日誌註記，不放任何經費／鐘點費
    return `<div style="text-align:left; font-size:0.9em; margin-top:5px; line-height:1.5;"><div class="footer-for-class"><div style="color:#c0392b; font-weight:bold;">${footerNote} (${data.subTeacher})</div></div></div>`;
  };

  const headerHtml = `<div style="display:flex; justify-content:space-between; align-items:flex-end; width:100%;"><div style="font-size:1.1em;">原授課：<b>${realOrigTeacher}</b></div><div style="font-size:1.1em;">代課教師：<b>${data.subTeacher}</b></div></div>`;

  const classTitle = (data.className && !isNaN(data.className)) ? data.className + "班" : (data.className || "班級");
  const fundHtml = subFundBlock_([{ fundType: data.fundType, attr: data.attr, isSelfPay: data.isSelfPay, period: data.period }], realOrigTeacher, data.subTeacher);
  const classFoot = `<div style="text-align:left; font-size:0.9em; margin-top:5px; line-height:1.5;"><div class="footer-for-class"><div style="color:#c0392b; font-weight:bold;">${footerNote} (${data.subTeacher})</div></div></div>`;
  const fundFoot = `<div style="text-align:left; font-size:0.9em; margin-top:5px;">${fundHtml}</div>`;
  return _generatePrintLayout({
    title: "平鎮高中代課通知單",
    headerHtml: headerHtml,
    weekDates: dateInfo.weekDates,
    serial: data.serial,
    reason: data.reason || data.type || "公假/事假",
    printDate: _getPrintDate(),
    leftUser: realOrigTeacher,
    rightUser: data.subTeacher,
    defaultSlips: [
      { title: classTitle, role: 'class', getCell: getCellCallback(false), footerHtml: classFoot },
      { title: '教務處', role: 'office', getCell: getCellCallback(true), footerHtml: fundFoot }
    ],
    teacherSlips: [
      { title: realOrigTeacher, role: 'teacher', teacher: realOrigTeacher, getCell: getCellCallback(true), footerHtml: fundFoot },
      { title: data.subTeacher, role: 'teacher', teacher: data.subTeacher, getCell: getCellCallback(true), footerHtml: fundFoot }
    ]
  });
}

// _loadSubDataFromSheet() 改寫在 logic/app.js（依標題讀取）

function _generateBatchSubPrint(data) {
  // [修正] 同一週的節次畫在同一週課表上；每個班一張 A4：左班級留存、右該班教務處留存（都只放該班節次）。老師聯（切換對象／寄信）仍放全部節次與合計經費。跨週才分成多組。
  const pNum = (v) => parseInt(String(v).replace(/\D/g, '')) || -1;
  const dayOf = (v) => { const d = new Date(String(v || '').split('(')[0].trim().replace(/-/g, '/')); return isNaN(d.getTime()) ? null : d; };
  const mmdd = (d) => d ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}` : '';
  const WD = ['日', '一', '二', '三', '四', '五', '六'];
  const fundOf = (it) => it.fundType || classifyFund_(it.attr, it.isSelfPay);
  const clsLabel = (c) => { c = c || '無班級'; return !isNaN(c) ? c + '班' : c; };
  const weekKey = (it) => { const d = dayOf(it.date); if (!d) return '?'; const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() || 7) - 1)); return m.getFullYear() + '-' + mmdd(m); };
  const sorted = data.items.slice().sort((x, y) => ((dayOf(x.date) || 0) - (dayOf(y.date) || 0)) || (pNum(x.period) - pNum(y.period)));
  const weeks = {};
  sorted.forEach(it => { const k = weekKey(it); (weeks[k] = weeks[k] || []).push(it); });

  let footerNote = "註：教室日誌中請填寫實際上有課的老師";
  footerNote = cfg_('subPrintNote', 'swap', footerNote);   // 系統設定「代課單說明文字(班級)」

  let finalHtml = "";
  Object.keys(weeks).sort().forEach(wk => {
    const items = weeks[wk];
    const dateInfo = _calculateWeekDates(items[0].date);

    const headerHtml = `<div style="display:flex; justify-content:space-between; align-items:flex-end; width:100%;"><div style="font-size:1.1em;">原授課：<b>${data.origTeacher || data.applicant}</b></div><div style="font-size:1.1em;">代課教師：<b>${data.subTeacher}</b></div></div>`;
    const origName = data.origTeacher || data.applicant;
    const classFoot = `<div style="text-align:left; font-size:0.9em; margin-top:5px; line-height:1.5;"><div class="footer-for-class"><div style="color:#c0392b; font-weight:bold;">${footerNote} (${data.subTeacher})</div></div></div>`;
    const fundFoot = `<div style="text-align:left; font-size:0.9em; margin-top:5px;">${subFundBlock_(items, origName, data.subTeacher)}</div>`;
    const cellFor = (subset, showPay) => (d, p) => {
      const hits = subset.filter(it => _calculateWeekDates(it.date).dayIndex === d && pNum(it.period) === p);
      if (!hits.length) return { html: "&nbsp;", style: "" };
      const html = hits.map((it, i) => {
        const isSelfPay = showPay && fundOf(it) === '自付';
        const courseColor = isSelfPay ? "#c0392b" : "#333";
        const payTag = isSelfPay ? '<span style="font-size:0.8em; color:#c0392b;">(自付)</span>' : '';
        const sep = i ? 'border-top:1px dashed #999; margin-top:2px; padding-top:2px;' : '';
        return `<div style="${sep}"><div style="font-weight:bold; font-size:1.1em; line-height:1.2;">${mmdd(dayOf(it.date))}</div><div style="font-size:1em; line-height:1.2;">${it.className}</div><div style="color:${courseColor}; font-size:0.9em; line-height:1.2; margin-top:2px;">${it.course} ${payTag}</div></div>`;
      }).join('');
      return { html, style: hits.length > 1 ? "outline:2px solid #c0392b; outline-offset:-3px;" : "" };
    };
    const classKeys = [];
    items.forEach(it => { const k = String(it.className || ''); if (!classKeys.includes(k)) classKeys.push(k); });
    // 每個班一張 A4：左班級留存、右該班教務處留存（該班節次；教務處聯的經費只算該班）
    const defaultSlips = [];
    classKeys.forEach(k => {
      const subset = items.filter(it => String(it.className || '') === k);
      const officeFoot = `<div style="text-align:left; font-size:0.9em; margin-top:5px;">${subFundBlock_(subset, origName, data.subTeacher)}</div>`;
      defaultSlips.push(
        { title: clsLabel(k), role: 'class', getCell: cellFor(subset, false), footerHtml: classFoot },
        { title: '教務處', role: 'office', getCell: cellFor(subset, true), footerHtml: officeFoot }
      );
    });
    const teacherPair = [
      { title: origName, role: 'teacher', teacher: origName, getCell: cellFor(items, true), footerHtml: fundFoot },
      { title: data.subTeacher, role: 'teacher', teacher: data.subTeacher, getCell: cellFor(items, true), footerHtml: fundFoot }
    ];

    finalHtml += _generatePrintLayout({
      title: "平鎮高中代課通知單",
      headerHtml: headerHtml,
      weekDates: dateInfo.weekDates,
      serial: data.serial,
      reason: data.reason || "公假/事假",
      printDate: _getPrintDate(),
      leftUser: origName,
      rightUser: data.subTeacher,
      defaultSlips: defaultSlips,
      teacherSlips: teacherPair
    });
  });
  return finalHtml;
}
// ===== 原 AdminSwapLogic.gs：調課通知單 =====
/**
 * ★★★ 調課通知單 (修正版：僅移除經費顯示，不更動備註位置) ★★★
 */
function getPrintContentSwap(serial) {
  // 依標題讀取（先找申請，再找紀錄）— 見 logic/app.js _loadSwapInfoForPrint()
  const info = _loadSwapInfoForPrint(serial);
  if (!info) return "<div style='color:red; text-align:center; padding:20px;'>❌ 找不到此調課單號資料<br>(已搜尋申請與紀錄表)</div>";

  let classTitle = info.OrigClassName || "班級";
  if (!isNaN(classTitle)) classTitle += "班";

  // 3. 準備說明文字
  let footerNote = String(cfg_('swapPrintNote', 'swap', ''));   // 系統設定「調課單說明文字(班級)」
  footerNote = footerNote.replace(/\n/g, '<br>');

  // ========================================================
  // ★ 使用 PrintLogic 共用工具
  // ========================================================

  const origWeekInfo = _calculateWeekDates(info.OrigDateStr);
  const newWeekInfo = _calculateWeekDates(info.NewDateStr);

  const formatDateLabel = (dStr) => {
    if(!dStr) return "";
    try {
      const raw = dStr.split('(')[0].trim().replace(/-/g, '/');
      const d = new Date(raw);
      if(isNaN(d.getTime())) return dStr;
      const m = (d.getMonth() + 1).toString().padStart(2, '0');
      const dt = d.getDate().toString().padStart(2, '0');
      return `${m}/${dt}`;
    } catch(e) { return dStr; }
  };
  
  const origDateLabel = formatDateLabel(info.OrigDateStr);
  const newDateLabel = formatDateLabel(info.NewDateStr);

  let origPeriod = parseInt(String(info.OrigPeriodStr).replace(/\D/g, '')) || 0;
  let newPeriod = parseInt(String(info.NewPeriodStr).replace(/\D/g, '')) || 0;

  // 定義格子顯示內容
  const myCellGenerator = (d, p) => {
    const dateStyle = "display:inline-block; background:#eee; padding:1px 4px; border-radius:3px; font-size:0.8em; margin-bottom:2px; font-weight:bold;";
    
    const isOrigSlot = (d === origWeekInfo.dayIndex && p === origPeriod);
    const isNewSlot = (d === newWeekInfo.dayIndex && p === newPeriod);

    if (isOrigSlot && isNewSlot) {
      return {
         html: `
           <div style="line-height:1.2; margin-bottom:5px;">
              <span style="${dateStyle}">${origDateLabel}</span><br>
              ${info.NewCourseName} <span style="font-size:0.8em; color:#666;">(${info.SwapTeacher})</span>
           </div>
           <div style="line-height:1.2; border-top:1px dashed #999; padding-top:4px;">
              <span style="${dateStyle}">${newDateLabel}</span><br>
              ${info.OrigCourseName} <span style="font-size:0.8em; color:#666;">(${info.Teacher})</span>
           </div>`,
         style: ""
      };
    } else if (isOrigSlot) {
      return {
        html: `
          <div style="line-height:1.2;">
              <span style="${dateStyle}">${origDateLabel}</span><br>
              ${info.NewCourseName}<br>
              <span style="font-size:0.8em; color:#666;">(${info.SwapTeacher})</span>
          </div>`,
        style: ""
      };
    } else if (isNewSlot) {
      return {
        html: `
          <div style="line-height:1.2;">
              <span style="${dateStyle}">${newDateLabel}</span><br>
              ${info.OrigCourseName}<br>
              <span style="font-size:0.8em; color:#666;">(${info.Teacher})</span>
          </div>`,
        style: ""
      };
    }
    return null;
  };

  // 定義頁尾顯示 (簡化版)
  const myFooterGenerator = (titleSuffix) => {
    
    if (!titleSuffix.includes("教務處")) {
      // 左邊 (給班級/老師)
      // ★★★ 修改處：只保留說明文字，移除經費顯示 ★★★
      const systemNote = `<div class="footer-for-class" style="margin-bottom: 3px; font-size: 0.85em; color: #888; line-height: 1.4;">${footerNote}</div>`;
      
      // 注意：這裡原本有 teacherHtml (經費)，現在移除了
      
      return `<div id="left-footer-wrapper">${systemNote}</div>`;
      
    } else {
      // 右邊 (給教務處) - 保持空白佔位
      return `<div style="margin-bottom: 3px; font-size: 0.85em; min-height: 40px;">&nbsp;</div>`;
    }
  };

  return _generatePrintLayout({
    title: "平鎮高中調課通知單",
    serial: info.Serial,
    printDate: _getPrintDate(),
    weekDates: origWeekInfo.weekDates, 
    headerHtml: `
      <div>調課教師：<strong>${info.Teacher} ⇄ ${info.SwapTeacher}</strong></div>
      <div>調課班級：<strong>${info.OrigClassName || "無班級"}</strong></div>
      <div style="font-size:0.85em; color:#666;">申請日期：${info.ApplyDate.split(' ')[0]}</div>
    `,
    // 這裡會顯示「事由/備註」
    reason: `${info.Reason} <span style="font-size: 0.85em; color: #7f8c8d;">(由 ${info.Applicant} 申請)</span>`,
    getCell: myCellGenerator,
    getFooter: myFooterGenerator,
    leftUser: info.Teacher,       
    rightUser: info.SwapTeacher,
    className: classTitle
  });
}


// ===== [需求#11] 通知單「某某老師留存」聯 → PNG 圖檔（寄信時貼在信件下方，取代 PDF 附件）=====
// 沿用列印畫面：同一份 getPrintContentSwap / _generateBatchSubPrint 的 HTML，套用列印頁「切換對象」後的老師模式，
// 只取 data-teacher＝收件老師的那一聯（左聯＝原授課/調課教師、右聯＝代課/被調課教師）。
// 在瀏覽器以 SVG foreignObject → canvas 轉 PNG，不用外部函式庫（file:// 也可用）。
const SLIP_SCALE_ = 1.5;
function slipTeacherMode_(root) {   // 只處理老師聯（班級聯不改、也不顯示經費）
  root.querySelectorAll('.dd-slip-teacher [data-teacher], .dd-sheet-teacher [data-teacher]').forEach(el => {
    const name = el.getAttribute('data-teacher') || '';
    if (name) el.innerHTML = `<span style="font-size:1.4em; font-weight:bold; color:#000;">[${name} 留存]</span>`;
  });
}
async function slipToPngBase64_(el) {
  const w = Math.ceil(el.offsetWidth), h = Math.ceil(el.offsetHeight);
  const clone = el.cloneNode(true);
  clone.style.width = w + 'px'; clone.style.height = h + 'px'; clone.style.margin = '0';
  const wrap = document.createElement('div');
  wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  wrap.style.cssText = `width:${w}px;height:${h}px;background:#fff;color:#000;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;font-size:16px;line-height:normal;`;
  wrap.appendChild(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${new XMLSerializer().serializeToString(wrap)}</foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * SLIP_SCALE_); cv.height = Math.round(h * SLIP_SCALE_);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.scale(SLIP_SCALE_, SLIP_SCALE_); ctx.drawImage(img, 0, 0, w, h);
  return { data: cv.toDataURL('image/png').split(',')[1], width: cv.width, height: cv.height };
}
/** printHtml 裡屬於 teacherName 的「留存」聯 → [{cid, name, mimeType, data(base64), width, height}] */
async function renderTeacherSlips_(printHtml, teacherName, cidPrefix) {
  if (!teacherName || typeof document === 'undefined') return [];
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed; left:-20000px; top:0; width:297mm; font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif; font-size:16px; line-height:normal; color:#000; background:#fff;';
  box.innerHTML = printHtml;
  box.querySelectorAll('.print-sheet').forEach(s => { s.style.cssText += ';width:297mm;height:210mm;padding:10mm;box-sizing:border-box;background:#fff;'; });
  // 老師聯在列印頁是隱藏的（display:none）；畫 PNG 時必須先顯示，否則 offsetWidth 為 0、圖會是空的
  box.querySelectorAll('.dd-sheet-teacher').forEach(s => { s.style.setProperty('display', 'block', 'important'); });
  box.querySelectorAll('.dd-slip-teacher').forEach(s => { s.style.setProperty('display', 'flex', 'important'); });
  document.body.appendChild(box);
  try {
    slipTeacherMode_(box);
    const labels = [...box.querySelectorAll('.dd-slip-teacher [data-teacher], .dd-sheet-teacher [data-teacher]')].filter(el => el.getAttribute('data-teacher') === teacherName);
    const out = [];
    for (const lab of labels) {
      const slip = lab.closest('.dd-slip-teacher') || lab.closest('.print-sheet > div > div');
      if (!slip) continue;
      const png = await slipToPngBase64_(slip);
      out.push(Object.assign({ cid: `${cidPrefix || 'slip'}${out.length + 1}`, name: `${teacherName}留存_${out.length + 1}.png`, mimeType: 'image/png' }, png));
    }
    return out;
  } finally { box.remove(); }
}
/** 把留存聯圖檔接在信件內容最下方（cid 內嵌圖片） */
function appendSlipImages_(html, teacherName, images) {
  if (!images || !images.length) return html;
  const block = `<div style="max-width:600px; margin:24px auto 0; padding-top:12px; border-top:1px solid #ddd; font-family:'Noto Sans TC',sans-serif;">
    <div style="font-size:14px; color:#555; margin-bottom:8px;">📄 ${teacherName} 老師留存聯：</div>
    ${images.map(im => `<div style="margin-bottom:12px;"><img src="cid:${im.cid}" alt="${teacherName} 留存聯" width="${Math.round(im.width / SLIP_SCALE_)}" style="max-width:100%; height:auto; border:1px solid #ccc;"></div>`).join('')}
  </div>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, block + '</body>') : html + block;
}
