/**
 * ui.js — 大修新增的共用畫面功能（掛在原頁面上，不改原頁面結構）
 *  [需求#9] 送出前確認視窗（摘要將送出的內容）
 *  [需求#4][需求#7] 代課申請頁：「公費派代」勾選 + 公文確認 / 文號 / 檔案 + 提醒
 *  [需求#6] 查詢頁：單日 / 區間 切換
 *  [需求#5][需求#3] 課表格子顯示調代課 / 班會社團註記（decorateCell）
 *  [需求#1] 審核頁加「編輯申請單」「修改紀錄」入口
 */
(function () {
  const page = (location.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ------------------------------------------------------------------ 確認視窗
  function confirmBox(title, lines) {
    if (window.DAIDIAO_AUTO_CONFIRM) return Promise.resolve(true);   // 自動化測試用
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'dd-confirm-overlay';
      ov.innerHTML = `<div class="dd-confirm"><h3>${esc(title)}</h3><div class="dd-confirm-body">${lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>
        <div class="dd-confirm-btns"><button class="dd-cancel">返回修改</button><button class="dd-ok">確認送出</button></div></div>`;
      document.body.appendChild(ov);
      const close = (v) => { ov.remove(); resolve(v); };
      $('.dd-ok', ov).onclick = () => close(true);
      $('.dd-cancel', ov).onclick = () => close(false);
      $('.dd-ok', ov).focus();
    });
  }
  function promptBox(title, label, placeholder, opts) {
    const o = opts || {};
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'dd-confirm-overlay';
      ov.innerHTML = `<div class="dd-confirm" style="max-width:440px;width:92%">
        <h3>${esc(title || '請輸入內容')}</h3>
        <div class="dd-confirm-body" style="padding:14px 16px">
          ${label ? `<div style="margin-bottom:8px;font-weight:600;color:#334155">${esc(label)}</div>` : ''}
          <input type="text" class="dd-prompt-inp" placeholder="${esc(placeholder || '')}" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;outline:none">
          <div class="dd-prompt-err" style="display:none;color:#dc2626;font-size:13px;margin-top:6px"></div>
        </div>
        <div class="dd-confirm-btns">
          <button type="button" class="dd-cancel">取消</button>
          <button type="button" class="dd-ok" style="${o.danger ? 'background:#e74c3c;border-color:#c0392b' : ''}">${esc(o.okText || '確定')}</button>
        </div>
      </div>`;
      document.body.appendChild(ov);
      const inp = $('.dd-prompt-inp', ov);
      const err = $('.dd-prompt-err', ov);
      const close = (v) => { ov.remove(); resolve(v); };
      const submit = () => {
        const val = inp.value;
        if (o.required && !val.trim()) {
          err.textContent = o.emptyMsg || '請輸入內容！';
          err.style.display = 'block';
          inp.focus();
          return;
        }
        close(val);
      };
      $('.dd-ok', ov).onclick = submit;
      $('.dd-cancel', ov).onclick = () => close(null);
      ov.addEventListener('click', (e) => { if (e.target === ov) close(null); });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); close(null); }
      });
      setTimeout(() => inp.focus(), 10);
    });
  }
  const alertQueue_ = [];
  let alertOpen_ = false;
  function showNextAlert_() {
    if (alertOpen_ || !alertQueue_.length) return;
    const { msg, title, resolve } = alertQueue_.shift();
    alertOpen_ = true;
    const text = String(msg === null || msg === undefined ? '' : msg);
    const lines = text.split(/\r?\n/).filter((l, i, a) => l || a.length === 1);
    document.querySelectorAll('.dd-alert-overlay').forEach(el => { try { el.remove(); } catch (e) {} });
    const ov = document.createElement('div');
    ov.className = 'dd-alert-overlay';
    ov.innerHTML = `<div class="dd-confirm dd-alert" style="max-width:440px;width:92%">
      <h3>${esc(title || '系統提醒')}</h3>
      <div class="dd-confirm-body dd-alert-body">${lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>
      <div class="dd-confirm-btns"><button type="button" class="dd-ok">確定</button></div>
    </div>`;
    document.body.appendChild(ov);
    const close = () => {
      document.removeEventListener('keydown', onKey);
      try { ov.remove(); } catch (e) {}
      document.querySelectorAll('.dd-alert-overlay').forEach(el => { try { el.remove(); } catch (e2) {} });
      alertOpen_ = false;
      resolve();
      showNextAlert_();
    };
    const onKey = (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); close(); }
    };
    $('.dd-ok', ov).onclick = close;
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    document.addEventListener('keydown', onKey);
    setTimeout(() => { const b = $('.dd-ok', ov); if (b) b.focus(); }, 10);
  }
  function alertBox(msg, title) {
    if (window.DAIDIAO_AUTO_CONFIRM) return Promise.resolve();
    if (!document.body) return Promise.resolve();
    return new Promise(resolve => {
      alertQueue_.push({ msg, title, resolve });
      showNextAlert_();
    });
  }
  if (typeof window !== 'undefined') {
    window.alert = function (msg) { return alertBox(msg); };
  }
  const fundLine = (o) => o.fundType === '公費派代' ? ['經費：公費派代（需經「校內簽核流程」通過）'] : [];
  const SUMMARY = {
    syncFromLegacy: () => ['從舊表同步（單向）', ['⚠ 這會用「舊表」的資料覆蓋新表目前的資料（包含測試資料），無法復原。',
      '會被覆蓋的工作表：教師課表、教師email、調課申請、代課申請、調課紀錄、代課紀錄。',
      '系統設定：只更新舊表有的項目；新表的網址、後台、舊表ID、管理員名單等新增項目不會被覆蓋。',
      '舊表不會被修改。同步期間請勿同時操作系統。', '確定要現在同步嗎？']],
    recordRequest: ([d]) => ['調課申請', [`申請人：${d.applicant}`, `調課教師：${d.teacherA}　${d.dateA}（${d.dayStrA}）第${d.periodA}節　${d.classA} ${d.courseA}`,
      `被調教師：${d.teacherB}　${d.dateB}（${d.dayStrB}）第${d.periodB}節　${d.classB} ${d.courseB}`, `備註：${d.remarks || '—'}`]],
    recordSubRequest: ([d]) => ['代課申請', [`申請人：${d.applicant}`, `原授課：${d.teacherA} → 代課：${d.teacherB}`, `${d.dateA}（${d.dayStrA}）${d.periodA}　${d.classA} ${d.courseA}${d.attrA ? '（' + d.attrA + '）' : ''}`,
      `假別：${d.leaveType}`, `備註：${d.remarks || '—'}`].concat(fundLine(d))],
    recordBatchSubRequest: ([f]) => ['批量代課申請', [`申請人：${f.applicant}`, `原授課：${f.teacherA} → 代課：${f.teacherB}`, `假別：${f.leaveType}　備註：${f.remarks || '—'}`]
      .concat(f.items.map((it, i) => `${i + 1}. ${it.date} ${it.period} ${it.className} ${it.course}${it.attr ? '（' + it.attr + '）' : ''}`)).concat(fundLine(f))],
    recordMultiBatchSubRequest: ([p]) => {
      const items = (p && p.items) || [];
      const gMap = new Map();
      items.forEach(it => {
        const d = new Date(String(it.date || '').replace(/-/g, '/'));
        const wk = isNaN(d.getTime()) ? it.date : (() => { const m = new Date(d); const wd = m.getDay() || 7; m.setDate(m.getDate() - wd + 1); return `${m.getFullYear()}-${m.getMonth() + 1}-${m.getDate()}`; })();
        const k = `${it.orig}|${it.sub}|${wk}|${it.leaveType}|${it.fundType || ''}`;
        if (!gMap.has(k)) gMap.set(k, { orig: it.orig, sub: it.sub, leaveType: it.leaveType, fundType: it.fundType || '', items: [] });
        gMap.get(k).items.push(it);
      });
      const groups = [...gMap.values()];
      const lines = [`申請人：${p.applicant}`, `共 ${items.length} 節，將自動拆分為 ${groups.length} 張獨立代課單：`];
      groups.forEach((g, idx) => {
        lines.push(`【第 ${idx + 1} 張】${g.orig} → ${g.sub}（${g.leaveType}${g.fundType === '公費派代' ? '・公費派代' : ''}，共 ${g.items.length} 節）`);
        g.items.forEach(it => lines.push(`　• ${it.date} ${it.period} ${it.className} ${it.course}${it.attr ? '（' + it.attr + '）' : ''}`));
      });
      return ['跨老師批量代課申請', lines];
    },
    processSwapAudit: ([s, a, r]) => ['調課審核', [`單號：${s}`, `結果：${a === 'pass' ? '審核通過' : '審核未過'}`].concat(a === 'reject' ? [`原因：${r || '—'}`] : [])],
    processBatchSubAudit: ([a]) => {
      if (a.action !== 'pass') return ['代課審核', [`主單號：${a.baseSerial}`, '結果：審核未過', `原因：${a.reason || '—'}`]];
      const selfSet = new Set(a.selfPaySerials || []);
      let nSelf = 0, nPub = 0, nTrans = 0;
      const card = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('card-' + a.baseSerial) : null;
      const rows = card ? [...card.querySelectorAll('tr.item-row[data-serial]')] : [];
      if (rows.length) {
        rows.forEach(tr => {
          const serial = tr.dataset.serial;
          if (selfSet.has(serial)) { nSelf++; return; }
          const lbl = tr.querySelector('.dd-fund-label');
          const k = (lbl && lbl.dataset && lbl.dataset.k) || (lbl ? lbl.textContent : '');
          if (k.includes('學校移撥')) nTrans++;
          else nPub++;
        });
      } else if (typeof openTable_ === 'function' && window.Store && Store.cache && Store.cache['代課申請']) {
        try {
          const t = openTable_('代課申請');
          if (t) {
            t.rows().filter(r => r.d('serial').split('-')[0] === a.baseSerial).forEach(r => {
              const f = (typeof classifyFund_ === 'function') ? classifyFund_(r.d('attr'), selfSet.has(r.d('serial'))) : (selfSet.has(r.d('serial')) ? '自付' : '公費派代');
              if (f === '自付') nSelf++;
              else if (f === '學校移撥') nTrans++;
              else nPub++;
            });
          }
        } catch (e) { /* 工作表未載入時略過統計，不阻斷審核 */ }
      } else {
        nSelf = selfSet.size;
      }
      const lines = [`主單號：${a.baseSerial}`, '結果：審核通過'];
      if (nSelf > 0) lines.push(`自付鐘點${nSelf}節`);
      if (nPub > 0) lines.push(`公費派代${nPub}節`);
      if (nTrans > 0) lines.push(`學校移撥${nTrans}節`);
      return ['代課審核', lines];
    },
    sendSwapEmail: ([s, t]) => {
      const c = document.getElementById('card-' + s);
      const resTxt = (c && c.classList.contains('status-reject')) ? '審核未過' : '審核通過';
      return ['寄出調課通知', [`單號：${s}`, `對象：${{ mail_all: '全部', mail_applicant: '申請人', mail_teacher: '調課教師', mail_swap_teacher: '被調課教師' }[t] || t}`, `結果：${resTxt}`]];
    },
    sendSubEmail: ([s, t]) => {
      const base = String(s || '').split('-')[0];
      const c = document.getElementById('card-' + base) || document.getElementById('card-' + s);
      const resTxt = (c && c.classList.contains('status-reject')) ? '審核未過' : '審核通過';
      return ['寄出代課通知', [`單號：${s}`, `對象：${{ mail_all: '全部', mail_applicant: '申請人', mail_orig: '原授課教師', mail_sub: '代課教師' }[t] || t}`, `結果：${resTxt}`]];
    },
    updateApplication: ([tb, s, ch, orig]) => ['修改申請單', [`${tb}　單號：${s}`].concat(Object.keys(ch).map(k => `${k}：「${(orig || {})[k]}」→「${ch[k]}」`))],
    unarchiveRecord: ([k, s, w]) => ['取消封存', [`${k === 'swap' ? '調課' : '代課'}　單號：${s}${w ? '（整張單）' : ''}`, '將搬回申請表，可重新審核/寄信']],
    saveAdminSettings: ([s]) => ['儲存系統設定', Object.keys(s).map(k => `${k}：${JSON.stringify(s[k])}`)],
    saveWeekSetting: ([w]) => ['儲存週次設定', [`第 ${w.week} 週（${w.start}）：${w.type}`]],
    deleteWeekSetting: ([w]) => ['刪除週次設定', [`第 ${w} 週`]],
    generateWeekSettings: ([g]) => { let rows = []; try { rows = window.DaidiaoLogic.planWeekSettings(g); } catch (e) { return ['自動產生週次', [e.message]]; }
      const flip = rows.length > 1 ? `、第 2 週${rows[1].type}…（交替）` : '';
      return ['自動產生週次', [`第 1 週 ${rows[0].start}（${rows[0].type}）～ 第 ${rows.length} 週 ${rows[rows.length - 1].start}，共 ${rows.length} 週`, `類型：第 1 週${rows[0].type}${flip}`,
        g.existing ? `⚠ 會覆蓋目前的 ${g.existing} 筆週次設定（原本的類型、備註會被取代）` : '目前沒有週次設定']]; },
    saveExamDay: ([p]) => ['新增段考日', [`日期：${p.date}`, `名稱：${p.name || '（無）'}`]],
    saveExamDayRange: ([p]) => ['新增多日段考日', [`${p.start} ～ ${p.end}`, `名稱：${p.name || '（無）'}`]],
    deleteExamDay: ([d]) => ['刪除段考日', [`日期：${d}`]],
    sendWeeklySubEmail: ([d, t]) => ['寄出本週代課彙整', [`代課教師：${t}`, `週次：${d} 那一週`, '結果：審核通過']],
    mergeSubApplications: ([b]) => { const p = window.__ddMergePlan || { keep: '', retired: [], lines: [] };
      return ['合併代課單', [`合併：${b.join('、')}`, `請假：${p.orig || ''} → 代課：${p.sub || ''}（${p.week || ''} 那一週）`, `保留單號：${p.keep}；作廢：${p.retired.join('、')}`]
        .concat(p.lines.map(l => `${l.old} → ${l.new}　${l.date} ${l.period} ${l.cls} ${l.course}`)).concat(['合併後成為同一張單一起審核；各節經費來源與「公費派代」勾選保留。'])]; },
    deletePersonnelUser: ([name]) => ['刪除人員資料', [`確定要永久刪除「${name}」嗎？`, '將移除教師課表、Email 與系統身分設定（此操作無法復原）']],
    deletePersonnelUsers: ([names]) => ['批次刪除人員資料', [
      `確定要永久刪除已勾選的 ${names.length} 位人員嗎？`,
      names.slice(0, 12).join('、') + (names.length > 12 ? ` …等共 ${names.length} 人` : ''),
      '（將移除教師課表、Email 與系統身分設定，此操作無法復原）'
    ]],
    resetSubjectCodes: () => ['恢復預設科目代碼', ['確定要將科目代碼分類恢復為系統預設值（21 組）嗎？', '您自訂的新增或修改將會被覆蓋。']],
    doSwapArchive: null, doSubArchive: null, bulkArchive: null, cancelApplication: null, setUiStyle: null, saveAuditEdit: null, lookupCourseSlot: null, savePersonnelUser: null, setPersonnelRole: null, saveContactPerson: null, saveSubjectCodes: null, previewTimetableImport: null, executeTimetableImport: null, batchAssignCodes: null, getTeacherTimetableGrid: null, saveTeacherTimetableGrid: null, batchImportEmails: null   // 原頁面已有 confirm() 或彈窗內直接儲存
  };

  // ------------------------------------------------------------------ [需求#4] 公費派代
  function mountFundPanel() {
    if (!['sub', 'batch_sub'].includes(page) || $('#dd-fund-inline')) return;
    const anchor = $('#leave-type'); if (!anchor) return;
    // [修正] 假別選「公假」才在下拉選單右邊出現「公費派代」勾選（只有勾選＋註記，不需文號/附檔）；其它假別隱藏並清空。
    const inl = document.createElement('span');
    inl.id = 'dd-fund-inline'; inl.style.display = 'none';
    // [修正] 勾選「公費派代」與註記上下兩行疊在一起（寬度較窄），才能跟假別待在同一行
    inl.innerHTML = `<label class="dd-fund-main"><input type="checkbox" id="dd-fund-public"> 公費派代</label><span class="dd-fund-note">註：需經「校內簽核流程」通過</span>`;
    anchor.after(inl);
    const clearFund = () => { $('#dd-fund-public').checked = false; };
    const syncFund = () => {
      const isPublic = anchor.value === '公假';
      if (!isPublic && $('#dd-fund-public').checked) clearFund();
      inl.style.display = isPublic ? 'inline-flex' : 'none';
    };
    anchor.addEventListener('change', syncFund);
    setInterval(() => { if ((inl.style.display !== 'none') !== (anchor.value === '公假')) syncFund(); }, 500);   // 送出成功後頁面以程式重設假別
  }
  function fundValues() {
    if (!$('#dd-fund-public') || !$('#dd-fund-public').checked || !$('#leave-type') || $('#leave-type').value !== '公假') return { fundType: '' };
    return { fundType: '公費派代', docConfirm: true };   // [修正] 只有勾選，不需文號/附檔
  }

  const DATE_FIELDS_ = { recordRequest: (d) => [d.dateA, d.dateB], recordSubRequest: (d) => [d.dateA], recordBatchSubRequest: (f) => (f.items || []).map(i => i.date) };
  async function beforeCall(name, args) {
    if (DATE_FIELDS_[name] && DATE_FIELDS_[name](args[0] || {}).some(v => !String(v || '').trim())) {   // [修正] 沒選日期不能送出
      alert('還沒選擇日期，無法送出。請先選擇日期再點選課程。'); return false;
    }
    if (name === 'recordSubRequest' || name === 'recordBatchSubRequest') {
      if ($('#dd-fund-public')) Object.assign(args[0], fundValues());   // 頁面上有公費派代面板才覆蓋
    }
    if (window.DAIDIAO_AUTO_CONFIRM) return true;   // 自動化測試：略過摘要（避免未載入工作表時 openTable_ 丟錯）
    const f = SUMMARY[name];
    if (!f) return true;
    const [title, lines] = f(args);
    return confirmBox('請確認以下內容後送出：' + title, lines);
  }

  // ------------------------------------------------------------------ [需求#6] 單日 / 區間
  // [修正] 查詢頁（代調課總表、個人調課/代課查詢）：「單日」放前面且預設單日（只顯示一個日期欄）；其他頁維持「區間」預設
  const SINGLE_FIRST_ = ['admin_query', 'query', 'query_sub', 'query_swap'];
  function mountDateMode() {
    const s = $('#start-date'), e = $('#end-date');
    if (!s || !e || $('#dd-date-mode')) return;
    const singleFirst = SINGLE_FIRST_.includes(page);
    const isArchive = (page === 'admin_archive');
    const useMonthNav = singleFirst || page === 'admin_stats' || page === 'admin_export' || isArchive;   // 查詢頁＋統計＋匯出＋封存：可切換月份
    const box = document.createElement('span');
    box.id = 'dd-date-mode';
    const R = `<label><input type="radio" name="dd-dm" value="range"${singleFirst ? '' : ' checked'}> 區間</label>`;
    const S1 = `<label><input type="radio" name="dd-dm" value="single"${singleFirst ? ' checked' : ''}> 單日</label>`;
    box.innerHTML = singleFirst ? S1 + ' ' + R : R + ' ' + S1;
    const sg = s.closest('.form-group');
    if (singleFirst && sg && sg.parentNode && !sg.contains(e)) sg.parentNode.insertBefore(box, sg);   // 放在篩選列最前面，同一行
    else s.parentNode.insertBefore(box, s.parentNode.firstChild);
    let endWrap = e.closest('.form-group, .filter-group, .input-group, div') || e;
    if (endWrap.contains(s)) {   // 開始/結束在同一個容器（例：代課費統計「A 至 B」）→ 只藏結束日期與「至」
      const sep = e.previousElementSibling && e.previousElementSibling.tagName === 'SPAN' ? e.previousElementSibling : null;
      endWrap = { style: {} }; if (sep) Object.defineProperty(endWrap.style, 'display', { set(v) { sep.style.display = v; } });
    }
    const lab = singleFirst && sg ? sg.querySelector('label') : null, labText = lab ? lab.textContent : '';
    const single = () => $('input[name="dd-dm"]:checked', box).value === 'single';
    const sync = () => { if (single()) { e.value = s.value; } };
    const pad2 = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const monthRange = (y, m) => { const a = new Date(y, m, 1), b = new Date(y, m + 1, 0); return { start: ymd(a), end: ymd(b) }; };
    const runQuery = () => {
      if (typeof window.doSearch === 'function') return window.doSearch();
      if (typeof window.doQuery === 'function') return window.doQuery();
      if (typeof window.search === 'function') return window.search();
    };
    let nav = null, navY = 0, navM = 0, ready = false;
    if (useMonthNav) {
      nav = document.createElement('span');
      nav.id = 'dd-month-nav';
      nav.innerHTML = '<button type="button" class="dd-month-prev" aria-label="上一個月">◀</button><button type="button" class="dd-month-label" title="點擊直接套用該月區間" style="min-width:6.6em;padding:3px 10px;font-weight:700"></button><button type="button" class="dd-month-next" aria-label="下一個月">▶</button>';
      const dateGroup = e.closest('.form-group, .date-group');
      if (dateGroup && dateGroup.parentNode && !dateGroup.contains(box)) dateGroup.parentNode.insertBefore(nav, dateGroup.nextSibling);
      else e.parentNode.insertBefore(nav, e.nextSibling);
      const barHost = nav.closest('.search-bar, .control-panel');
      if (barHost && barHost.querySelector('#dd-stats-attr') && !barHost.querySelector('.dd-search-break')) {
        const brk = document.createElement('div');
        brk.className = 'dd-search-break';
        nav.after(brk);
      }
      const paintNav = () => { nav.querySelector('.dd-month-label').textContent = navY + '年' + (navM + 1) + '月'; };
      const applyMonth = (run) => {
        const r = monthRange(navY, navM);
        s.value = r.start; e.value = r.end;
        paintNav();
        if (run) runQuery();
      };
      const setNavMonth = (d) => { navY = d.getFullYear(); navM = d.getMonth(); paintNav(); };
      nav.querySelector('.dd-month-label').onclick = () => applyMonth(true);
      nav.querySelector('.dd-month-prev').onclick = () => { navM--; if (navM < 0) { navM = 11; navY--; } applyMonth(true); };
      nav.querySelector('.dd-month-next').onclick = () => { navM++; if (navM > 11) { navM = 0; navY++; } applyMonth(true); };
      const followDates = () => {
        const raw = String(s.value || '');
        const m = raw.match(/^(\d{4})-(\d{1,2})/);
        if (m) setNavMonth(new Date(+m[1], +m[2] - 1, 1));
      };
      s.addEventListener('change', () => { if (!single()) followDates(); });
      e.addEventListener('change', () => { if (!single()) followDates(); });
      nav._paint = paintNav;
      nav._applyMonth = applyMonth;
      nav._setCurrent = () => { const n = new Date(); setNavMonth(n); applyMonth(ready); };
    }
    const addDays_ = (val, n) => {
      const m = String(val || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (!m) return val;
      return ymd(new Date(+m[1], +m[2] - 1, +m[3] + n));
    };
    const fixRange_ = (which) => {
      if (single()) return;
      const sv = s.value, ev = e.value;
      if (!sv || !ev) return;
      if (which === 'start' && sv > ev) e.value = addDays_(sv, 1);
      else if (which === 'end' && ev < sv) s.value = addDays_(ev, -1);
    };
    const autoQuery = singleFirst || page === 'admin_stats' || page === 'admin_export';
    const onDateChange_ = (which) => {
      if (single()) sync();
      else {
        fixRange_(which);
        if (nav) {
          const raw = String(s.value || '');
          const m = raw.match(/^(\d{4})-(\d{1,2})/);
          if (m) { navY = +m[1]; navM = +m[2] - 1; if (nav._paint) nav._paint(); }
        }
      }
      if (autoQuery && ready) runQuery();
    };
    s.addEventListener('change', () => onDateChange_('start'));
    e.addEventListener('change', () => onDateChange_('end'));
    if (page === 'admin_query') {
      const kw = document.getElementById('teacher-name');
      if (kw && !kw.dataset.ddEnterBound) {
        kw.dataset.ddEnterBound = '1';
        kw.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); runQuery(); }
        });
      }
    }
    box.onchange = () => {
      endWrap.style.display = single() ? 'none' : ''; e.style.display = single() ? 'none' : '';
      if (lab) lab.textContent = single() ? labText.replace('開始日期', '日期') : labText;
      if (nav) nav.style.display = single() ? 'none' : 'inline-flex';
      if (single()) {
        const t = new Date();
        s.value = ymd(t);
        e.value = s.value;
        if (ready) runQuery();   // 切到單日＝今天；已有資料時優先沿用快取篩選，不重抓、不閃爍
      } else if (useMonthNav) {
        const n = new Date(); navY = n.getFullYear(); navM = n.getMonth();
        nav._applyMonth(ready);   // 區間預設／切回皆為本月 1 日～月底（含封存管理）
      }
      ready = true;
    };
    s.addEventListener('change', sync); s.addEventListener('input', sync);
    if (typeof window.doSearch === 'function' && !window.doSearch.__ddSync) {   // 頁面載入時自動查詢、按查詢前：單日 → 結束日＝開始日
      const orig = window.doSearch; const w = function () { sync(); return orig.apply(this, arguments); }; w.__ddSync = true; window.doSearch = w;
    }
    if (typeof window.search === 'function' && !window.search.__ddSync) {
      const origS = window.search; const ws = function () { sync(); return origS.apply(this, arguments); }; ws.__ddSync = true; window.search = ws;
    }
    box.onchange();
  }


  // ------------------------------------------------------------------ [需求#5][需求#3] 課表註記
  function decorateCell(td, cell) {
    // [需求#3] 社團不能申請代課、調課：代課 / 批量代課 / 調課（兩邊）頁面的社團格子不能選，點了顯示提示
    const applyPage = ['sub', 'batch_sub', 'swap'].includes(page);
    // [需求#12] 已調代課（審核通過 / 申請中）的格子鎖住：點了請洽教學組
    if (cell && cell.locked && applyPage) {
      const clickable = !td.classList.contains('disabled-cell');
      if (!cell.course) td.innerHTML = `<div class="dd-lock-short">${esc(cell.lockShort || '已調代課')}</div>`;
      td.classList.remove('highlight-day', 'selected-cell'); td.classList.add('dd-nosub', 'dd-locked');
      if (cell.mark) td.classList.add('dd-changed-' + cell.mark);
      td.title = `🔒 ${cell.lockNote || ''}\n${cell.locked}`; td.style.cursor = 'not-allowed';
      td.onclick = clickable ? (e) => { if (e) e.stopPropagation(); alert(cell.locked + (cell.lockNote ? '\n\n' + cell.lockNote : '')); } : null;
      const b = document.createElement('div'); b.className = 'dd-nosub-tag dd-lock-tag'; b.textContent = '🔒 洽教學組'; td.appendChild(b);
      wrapCell_(td, cell);
      return;
    }
    if (cell && cell.exam && applyPage) {
      const clickable = !td.classList.contains('disabled-cell');
      const msg = cell.examMsg || '段考日不可代課/調課';
      td.classList.remove('highlight-day', 'selected-cell'); td.classList.add('dd-nosub', 'dd-exam');
      td.title = msg; td.style.cursor = 'not-allowed';
      td.onclick = clickable ? (e) => { if (e) e.stopPropagation(); alert(msg); } : null;
      const b = document.createElement('div'); b.className = 'dd-nosub-tag dd-exam-tag'; b.textContent = '段考'; td.appendChild(b);
      wrapCell_(td, cell);
      return;
    }
    const block = cell && (['sub', 'batch_sub'].includes(page) ? cell.noSub : page === 'swap' ? cell.noSwap : '');
    if (block) {
      const clickable = !td.classList.contains('disabled-cell');
      td.classList.remove('highlight-day', 'selected-cell'); td.classList.add('dd-nosub');
      td.title = (page === 'swap' ? '不可調課：' : '不可代課：') + block + (cell.note ? '\n' + cell.note : '');
      td.style.cursor = 'not-allowed';
      td.onclick = clickable ? (e) => { if (e) e.stopPropagation(); alert(block); } : null;
      // 格子內只放一個短標籤，詳細說明放在滑鼠提示（title），格子高度才不會被撐高
      const b = document.createElement('div'); b.className = 'dd-nosub-tag'; b.textContent = '🚫 洽活動組'; td.appendChild(b);
    }
    const weekNote = !!(cell && cell.note && /^本週.+(（週次設定）|時段)$/.test(String(cell.note)));
    if (cell && cell.note) {
      if (!block && !weekNote) {
        const n = document.createElement('div');
        n.className = 'dd-cell-note dd-mark-' + (cell.mark || 'x');
        n.textContent = cell.note; n.title = cell.note;
        td.appendChild(n);
        if (!td.title) td.title = cell.note;
      }
      td.classList.add('dd-changed-' + (cell.mark || 'x'));
    }
    wrapCell_(td, cell);
  }
  // 固定格子高度：內容包進固定高度的框，過長的文字用「…」截斷（兩邊課表的列才會對齊）
  function wrapCell_(td, cell) {
    if (FIXED_ROWS_ && !td.querySelector(':scope > .dd-cell-inner')) {
      const inner = document.createElement('div'); inner.className = 'dd-cell-inner';
      while (td.firstChild) inner.appendChild(td.firstChild);
      td.appendChild(inner);
      if (!td.title && cell && cell.course) td.title = [cell.course + (cell.attr ? `(${cell.attr})` : ''), cell.className].filter(Boolean).join(' ');   // 文字被截斷時可看完整內容
    }
  }
  const FIXED_ROWS_ = ['swap', 'sub', 'batch_sub'].includes(page);
  if (FIXED_ROWS_) document.documentElement.classList.add('dd-fixrows');


  // ------------------------------------------------------------------ 課表：換日期原地更新、重畫後補回選取框
  const pad = (n) => String(n).padStart(2, '0');
  function parseYmd(v) { const m = String(v || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; }
  /** 該日期所在週的星期一（yyyy-mm-dd） */
  function weekKey(v) { const d = parseYmd(v); if (!d) return ''; const k = d.getDay(); d.setDate(d.getDate() + (k === 0 ? -6 : 1 - k)); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  /** 星期一=0 … 星期五=4；週末 -1 */
  function dayIndex(v) { const d = parseYmd(v); if (!d) return -1; const k = d.getDay(); return k >= 1 && k <= 5 ? k - 1 : -1; }
  const rendered = {};   // side → { name, week, data }：最後畫在畫面上的課表
  /** 頁面每次畫完課表後呼叫：記下這份資料屬於哪位老師、哪一週；並依目前的選取重新加上選取框（selected-cell）與另一側的對應框（mirror-cell） */
  function markExamHeaders(side, data, dateVal) {
    const root = document.getElementById('container-' + side) || document.getElementById('panel-' + side);
    if (!root) return;
    const ths = root.querySelectorAll('table thead th');
    const mon = parseYmd(weekKey(dateVal));
    for (let i = 0; i < 5; i++) {
      const th = ths[i + 1]; if (!th) continue;
      th.classList.remove('dd-exam-col');
      const tag = th.querySelector('.dd-exam-th'); if (tag) tag.remove();
      const cell = data && data[0] && data[0][i];
      if (!(cell && cell.exam)) continue;
      th.classList.add('dd-exam-col');
      const b = document.createElement('div'); b.className = 'dd-exam-th'; b.textContent = '段考'; th.appendChild(b);
    }
  }
  function afterRender(side, name, data, dateVal, pairs) {
    rendered[side] = { name: String(name || '').trim(), week: weekKey(dateVal), data };
    const inp = document.getElementById('input-' + side);
    if (inp && !inp.value.trim() && rendered[side].name) inp.value = rendered[side].name;   // 課表已顯示時，教師框不可空白
    restoreMarks(pairs);
    refreshNeedDate();
    markExamHeaders(side, data, dateVal);
  }
  /** 教師框的名字；若空白則用目前畫面上的課表／登入者，並寫回輸入框（換日期才重畫得了、點課才記得到人） */
  function teacherName(side) {
    const inp = document.getElementById('input-' + side);
    let name = inp ? inp.value.trim() : '';
    if (name) return name;
    const shown = rendered[side] && rendered[side].name;
    if (shown) { if (inp) inp.value = shown; return shown; }
    if (side === 'A') {
      const cur = ($('#current-teacher-name') || {}).textContent;
      const fb = String(cur || '').trim();
      if (fb && fb !== '讀取中...') { if (inp) inp.value = fb; return fb; }
    }
    return '';
  }
  function restoreMarks(pairs) {
    document.querySelectorAll('.selected-cell, .mirror-cell').forEach(el => el.classList.remove('selected-cell', 'mirror-cell'));
    (pairs || []).forEach(([side, sel]) => {
      if (!sel) return;
      const q = (s) => document.querySelector(`#container-${s} td[data-day="${sel.day}"][data-period="${sel.period}"]`);
      const own = q(side); if (own && own.classList.contains('dd-nosub')) return;   // 社團（不可代課）不標示選取
      if (own) own.classList.add('selected-cell');
      const m = q(side === 'A' ? 'B' : 'A'); if (m) m.classList.add('mirror-cell');
    });
  }
  /** 同一位老師、同一週的資料已經畫過 → 回傳那份資料（換天不用重新讀取） */
  function cachedFor(side, dateVal, name) { const r = rendered[side]; return r && r.name === String(name || '').trim() && r.week === weekKey(dateVal) ? r.data : null; }
  /** 讀取另一週的課表：舊課表留在原位（半透明 + 「更新中…」），資料回來後才重畫，不隱藏、不清空 */
  function refreshSchedule(side, name, dateVal, ok, fail) {
    const box = document.getElementById('container-' + side);
    const visible = box && box.style.display !== 'none' && box.offsetParent !== null;
    if (!visible) {   // 還沒畫過 → 照原本的「讀取中」
      const ld = document.getElementById('loading-' + side); if (ld) ld.style.display = 'block';
    } else box.classList.add('dd-refreshing');
    const seq = (refreshSchedule.seq = (refreshSchedule.seq || 0) + 1);
    refreshSchedule['last' + side] = seq;
    const done = () => { if (box) box.classList.remove('dd-refreshing'); const ld = document.getElementById('loading-' + side); if (ld) ld.style.display = 'none'; };
    google.script.run
      .withSuccessHandler((d) => { if (refreshSchedule['last' + side] !== seq) return; done(); ok(d); })   // 只採用最後一次的結果（連續切換日期時）
      .withFailureHandler((e) => { done(); fail && fail(e); })
      .getTeacherSchedule(name, dateVal);
  }


  // ------------------------------------------------------------------ 申請日期：不預設，一定要自己選
  // 原生日期欄位空白時，Chrome / Edge 點開會停在「今天」那個月並標示今天；值仍是空白，直到使用者點選日期。
  function todayStr() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function syncDateEmpty(inp) { const w = inp.closest('.dd-date-wrap'); if (w) w.classList.toggle('dd-date-empty', !inp.value); }
  function mountDateRequired(inputs) {
    (inputs || []).forEach(inp => {
      if (!inp || inp.dataset.ddRequired) return;
      inp.dataset.ddRequired = '1';
      inp.value = '';
      inp.required = true;
      const w = document.createElement('span'); w.className = 'dd-date-wrap dd-date-empty';
      inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
      const ph = document.createElement('span'); ph.className = 'dd-date-ph'; ph.textContent = '請選擇日期'; w.appendChild(ph);
      // 點欄位任何地方都直接打開日期選擇器（從今天開始；磨砂玻璃模式改用自訂玻璃日曆）
      inp.addEventListener('click', () => {
        if (document.documentElement.getAttribute('data-dd-theme') === 'glass') return;
        if (!inp.value && inp.showPicker) { try { inp.showPicker(); } catch (e) {} }
      });
      ['input', 'change'].forEach(ev => inp.addEventListener(ev, () => { syncDateEmpty(inp); refreshNeedDate(); }));
      syncDateEmpty(inp);
    });
    refreshNeedDate();
  }
  /** 課表上方的提示：還沒選日期時顯示 */
  function refreshNeedDate() {
    ['A', 'B'].forEach(side => {
      const box = document.getElementById('container-' + side); if (!box) return;
      const inp = document.getElementById('date-' + side) || document.getElementById('date-A');
      if (!inp || !inp.dataset.ddRequired) return;
      // 代課/批量代課的右側（代課教師）不需要點課，不顯示
      if (side === 'B' && !document.getElementById('date-B')) return;
      let n = box.querySelector('.dd-need-date');
      if (!n) { n = document.createElement('div'); n.className = 'dd-need-date'; n.textContent = '📅 請先選擇上方的日期，才能點選課程'; box.insertBefore(n, box.firstChild); }
      n.style.display = inp.value ? 'none' : '';
    });
  }
  /** 還沒選日期 → 提醒並把焦點移到日期欄位，回傳 false */
  function requireDate(id) {
    const inp = document.getElementById(id);
    if (inp && inp.value) return true;
    if (inp) { const w = inp.closest('.dd-date-wrap') || inp; w.classList.add('dd-date-shake'); setTimeout(() => w.classList.remove('dd-date-shake'), 700); inp.focus(); }
    alert('請先選擇日期');
    return false;
  }

  // ------------------------------------------------------------------ [需求#1] 審核頁入口與卡片編輯彈窗
  function mountAdminLinks() {
    if (!['admin_swap_audit', 'admin_sub_audit'].includes(page)) return;
    document.body.classList.add('dd-audit-compact');
    if (page === 'admin_sub_audit') document.body.classList.add('dd-audit-sub');
    if ($('#dd-admin-links')) return;
    const d = document.createElement('div');
    d.id = 'dd-admin-links';
    d.innerHTML = `<a href="admin_archive.html">🗄️ 封存管理</a>`;
    document.body.appendChild(d);
    hookRenderList_();
    mountCardEditButtons_();
    if (page === 'admin_sub_audit') { mountMergeHint_(); refreshMergeHint_(); }
  }

  // ------------------------------------------------------------------ [需求#13] 代課審核頁：合併模式
  // 同一位請假老師＋同一位代課老師＋同一週的「未審核」代課單 → 勾選後合併成一張（保留最早的主單號）。
  let mergeOn = false, mergeGroups = [], mergePick = null;
  function hookRenderList_() {
    const orig = window.renderList; if (typeof orig !== 'function' || orig.__ddHooked) return;
    const wrapped = function (data) {
      orig.apply(this, arguments);
      mountCardEditButtons_();
      if (page === 'admin_sub_audit') { if (mergeOn) loadMergeGroups_(); else refreshMergeHint_(); }
    };
    wrapped.__ddHooked = true; window.renderList = wrapped;
  }

  const WD_NAMES_ = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const WD_SHORT_ = ['日', '一', '二', '三', '四', '五', '六'];
  function weekdayLabel_(ymdStr) {
    const d = parseYmd(ymdStr);
    return d ? WD_NAMES_[d.getDay()] : '';
  }
  function dateOfWeekDay_(baseYmd, dayIdx) {
    const mon = parseYmd(weekKey(baseYmd));
    if (!mon || dayIdx < 0 || dayIdx > 4) return baseYmd;
    mon.setDate(mon.getDate() + dayIdx);
    return `${mon.getFullYear()}-${pad(mon.getMonth() + 1)}-${pad(mon.getDate())}`;
  }
  function periodIdx_(pStr) {
    const n = parseInt(String(pStr || '').replace(/\D/g, ''), 10);
    return (n >= 1 && n <= 8) ? (n - 1) : -1;
  }

  function mountCardEditButtons_() {
    if (!['admin_swap_audit', 'admin_sub_audit'].includes(page)) return;
    const kind = page === 'admin_swap_audit' ? 'swap' : 'sub';
    document.querySelectorAll('#list-container .card').forEach(card => {
      const head = card.querySelector('.card-header');
      if (!head || head.querySelector('.dd-card-edit-btn')) return;
      const serial = (card.id || '').replace(/^card-/, '');
      if (!serial) return;
      const tag = head.querySelector('.serial-tag');
      if (tag && !head.querySelector('.dd-card-head-left')) {
        if (tag.parentNode === head) {
          const leftWrap = document.createElement('span');
          leftWrap.className = 'dd-card-head-left';
          head.insertBefore(leftWrap, tag);
          leftWrap.appendChild(tag);
        } else if (tag.parentNode) {
          tag.parentNode.classList.add('dd-card-head-left');
        }
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dd-card-edit-btn';
      btn.innerHTML = '✏️ 編輯';
      btn.onclick = (e) => { e.stopPropagation(); openAuditEditModal(kind, serial); };
      const rightWrap = document.createElement('span');
      rightWrap.className = 'dd-card-head-right';
      if (head.children.length >= 2) {
        rightWrap.appendChild(head.lastElementChild);
      }
      rightWrap.appendChild(btn);
      head.appendChild(rightWrap);
    });
    decorateEditedCards_();
  }

  function decorateEditedCards_() {
    if (!['admin_swap_audit', 'admin_sub_audit'].includes(page)) return;
    google.script.run.withSuccessHandler(diffs => {
      if (!diffs) return;
      document.querySelectorAll('#list-container .card').forEach(card => {
        const serial = (card.id || '').replace(/^card-/, '');
        if (!serial) return;
        card.querySelectorAll('.dd-edited-card-badge, .dd-edited-subnote').forEach(e => e.remove());
        card.querySelectorAll('.dd-edited-el, .dd-edited-td').forEach(e => e.classList.remove('dd-edited-el', 'dd-edited-td'));

        if (page === 'admin_swap_audit') {
          const d = diffs[serial];
          if (!d || !Object.keys(d).length) return;
          const tag = card.querySelector('.serial-tag');
          if (tag) {
            const b = document.createElement('span');
            b.className = 'dd-edited-card-badge';
            b.textContent = '✎ 已修改';
            b.title = Object.values(d).map(x => `${x.label}：${x.oldVal || '（空）'} → ${x.newVal || '（空）'}`).join('\n');
            tag.after(b);
          }
          const blocks = card.querySelectorAll('.swap-container .teacher-block');
          const markBlock = (blk, tKey, slotKeys) => {
            if (!blk) return;
            const tLink = blk.querySelector('.teacher-link'), det = blk.querySelector('.detail-row');
            if (d[tKey] && tLink) {
              tLink.classList.add('dd-edited-el');
              tLink.title = `原${d[tKey].label}：${d[tKey].oldVal}`;
              const sub = document.createElement('div');
              sub.className = 'dd-edited-subnote';
              sub.textContent = `✎ 原：${d[tKey].oldVal}`;
              tLink.after(sub);
            }
            const hits = slotKeys.filter(k => d[k]).map(k => `${d[k].label}:${d[k].oldVal}`);
            if (hits.length && det) {
              det.classList.add('dd-edited-el');
              const sub = document.createElement('div');
              sub.className = 'dd-edited-subnote';
              sub.textContent = `✎ 原：${hits.join(' / ')}`;
              det.appendChild(sub);
            }
          };
          markBlock(blocks[0], 'teacherA', ['dateA', 'periodA', 'classA', 'courseA']);
          markBlock(blocks[1], 'teacherB', ['dateB', 'periodB', 'classB', 'courseB']);
          if (d.note) {
            let chip = card.querySelector('.dd-note-chip');
            const headLeft = card.querySelector('.card-header > div') || card.querySelector('.card-header');
            if (!chip && headLeft) {
              chip = document.createElement('span');
              chip.className = 'dd-note-chip';
              chip.innerHTML = '📝 <span class="dd-note-chip-label">備註</span>：（無）';
              headLeft.appendChild(chip);
            }
            if (chip) {
              chip.classList.add('dd-edited-el');
              if (!chip.querySelector('.dd-edited-inline')) {
                chip.insertAdjacentHTML('beforeend', `<small class="dd-edited-inline">（原：${esc(d.note.oldVal || '無')}）</small>`);
              }
            }
          }
        } else {
          // 代課審核卡片
          const baseD = diffs[serial] || {};
          const itemRows = [...card.querySelectorAll('tr.item-row[data-serial]')];
          const anyItemEdited = itemRows.some(tr => diffs[tr.dataset.serial] && Object.keys(diffs[tr.dataset.serial]).length);
          if (!Object.keys(baseD).length && !anyItemEdited) return;
          const tag = card.querySelector('.serial-tag');
          if (tag) {
            const b = document.createElement('span');
            b.className = 'dd-edited-card-badge';
            b.textContent = '✎ 已修改';
            tag.after(b);
          }
          const infoRow = card.querySelector('.batch-table') && card.querySelector('.batch-table').previousElementSibling;
          if (infoRow) {
            const spans = infoRow.querySelectorAll(':scope > div:first-child > span');
            if (baseD.orig && spans[0]) {
              spans[0].classList.add('dd-edited-el');
              spans[0].title = `原授課：${baseD.orig.oldVal}`;
              spans[0].insertAdjacentHTML('beforeend', `<small class="dd-edited-inline">（原：${esc(baseD.orig.oldVal)}）</small>`);
            }
            if (baseD.leaveType && spans[1]) {
              spans[1].classList.add('dd-edited-el');
              spans[1].insertAdjacentHTML('beforeend', `<small class="dd-edited-inline">（原：${esc(baseD.leaveType.oldVal)}）</small>`);
            }
            const subSpan = spans[spans.length - 1];
            if (baseD.sub && subSpan) {
              subSpan.classList.add('dd-edited-el');
              subSpan.insertAdjacentHTML('beforeend', `<small class="dd-edited-inline">（原：${esc(baseD.sub.oldVal)}）</small>`);
            }
            if (baseD.note) {
              let noteEl = infoRow.querySelector('.dd-note-chip');
              if (!noteEl) {
                noteEl = document.createElement('span');
                noteEl.className = 'dd-note-chip';
                noteEl.innerHTML = '📝 <span class="dd-note-chip-label">備註</span>：（無）';
                const headLeft = infoRow.querySelector(':scope > div') || infoRow;
                headLeft.appendChild(noteEl);
              }
              noteEl.classList.add('dd-edited-el');
              noteEl.insertAdjacentHTML('beforeend', `<small class="dd-edited-inline">（原：${esc(baseD.note.oldVal || '無')}）</small>`);
            }
          }
          itemRows.forEach(tr => {
            const id = tr.dataset.serial, idiff = diffs[id];
            if (!idiff) return;
            const dCell = tr.querySelector('.date-cell'), pCell = tr.querySelector('.period-cell'), cCell = tr.querySelector('.class-cell');
            if (idiff.date && dCell) {
              dCell.classList.add('dd-edited-td');
              dCell.insertAdjacentHTML('beforeend', `<div class="dd-edited-subnote">✎ 原：${esc(idiff.date.oldVal)}</div>`);
            }
            if (idiff.period && pCell) {
              pCell.classList.add('dd-edited-td');
              pCell.insertAdjacentHTML('beforeend', `<div class="dd-edited-subnote">✎ 原：${esc(idiff.period.oldVal)}</div>`);
            }
            const cHits = ['cls', 'course', 'attr'].filter(k => idiff[k]).map(k => idiff[k].oldVal);
            if (cHits.length && cCell) {
              cCell.classList.add('dd-edited-td');
              cCell.insertAdjacentHTML('beforeend', `<div class="dd-edited-subnote">✎ 原：${esc(cHits.join(' '))}</div>`);
            }
          });
        }
      });
    }).withFailureHandler(() => {}).getAuditEditDiffs();
  }

  function openAuditEditModal(kind, serial) {
    let ov = $('#dd-audit-edit-overlay');
    if (ov) ov.remove();
    ov = document.createElement('div');
    ov.id = 'dd-audit-edit-overlay';
    ov.className = 'dd-confirm-overlay dd-edit-overlay';
    ov.innerHTML = `
      <div class="dd-edit-modal" role="dialog" aria-label="編輯申請單">
        <div class="dd-edit-head">
          <div class="dd-edit-head-left">
            <h3>✏️ 編輯${kind === 'swap' ? '調課' : '代課'}申請單 <span class="dd-edit-serial">#${esc(serial)}</span></h3>
            <div class="dd-edit-legend">
              <span class="dde-leg dde-leg-orig">🟠 原（原始節次）</span>
              <span class="dde-leg dde-leg-mod">🟣 修（修改後節次／變更）</span>
            </div>
          </div>
          <button type="button" class="dd-edit-close" aria-label="關閉">&times;</button>
        </div>
        <div class="dd-edit-body" id="dde-body">
          <div class="dd-edit-loading">⏳ 正在載入雙邊課表與申請單資料…</div>
        </div>
        <div class="dde-diff-bar" id="dde-diff-bar" style="display:none"></div>
        <div class="dd-edit-log-box" id="dde-log-box" style="display:none"></div>
        <div class="dd-edit-foot">
          <button type="button" class="dde-log-btn" id="dde-log-toggle">🕓 查看此單修改紀錄</button>
          <span class="dde-msg" id="dde-msg"></span>
          <div class="dde-foot-btns">
            <button type="button" class="dde-cancel">取消</button>
            <button type="button" class="dde-save" id="dde-save" disabled>💾 儲存修改</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(ov);

    const close = () => ov.remove();
    $('.dd-edit-close', ov).onclick = close;
    $('.dde-cancel', ov).onclick = close;
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

    const logBox = $('#dde-log-box', ov);
    const logBtn = $('#dde-log-toggle', ov);
    logBtn.onclick = () => {
      const open = logBox.style.display === 'none';
      logBox.style.display = open ? 'block' : 'none';
      logBtn.textContent = open ? '🔼 收合修改紀錄' : '🕓 查看此單修改紀錄';
      if (!open) return;
      logBox.innerHTML = '<div class="dde-hint">讀取修改紀錄中…</div>';
      google.script.run.withSuccessHandler(list => {
        if (!list || !list.length) {
          logBox.innerHTML = '<div class="dde-hint">此單目前尚無修改紀錄。</div>';
          return;
        }
        logBox.innerHTML = `<div class="dde-log-title">🕓 歷次修改紀錄（共 ${list.length} 筆）</div>
          <div class="dde-log-scroll"><table class="dde-log-table">
            <thead><tr><th>時間</th><th>操作者</th><th>單號</th><th>欄位</th><th>原值 → 新值</th></tr></thead>
            <tbody>${list.map(l => `<tr><td>${esc(l.time)}</td><td>${esc(l.user)}</td><td>${esc(l.serial)}</td><td><b>${esc(l.field)}</b></td><td><span class="dde-old">${esc(l.oldVal || '（空）')}</span> → <span class="dde-new">${esc(l.newVal || '（空）')}</span></td></tr>`).join('')}</tbody>
          </table></div>`;
      }).withFailureHandler(e => {
        logBox.innerHTML = `<div class="dde-err">讀取失敗：${esc(e.message)}</div>`;
      }).getEditLog(serial);
    };

    google.script.run.withSuccessHandler(res => {
      renderAuditEditForm_(ov, res, close, serial);
    }).withFailureHandler(e => {
      $('#dde-body', ov).innerHTML = `<div class="dde-err">讀取申請單失敗：${esc(e.message)}</div>`;
    }).getAuditEditData(kind, serial);
  }

  function buildSelectOpts_(list, cur) {
    const arr = (list || []).slice();
    if (cur && !arr.includes(cur)) arr.unshift(cur);
    return arr.map(v => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  }

  // 在縮小版課表繪製 5x8 格子（比照申請頁結構與樣式，高度縮小）
  function renderMiniTimetable_(ov, side, teacher, dateStr, grid, opts) {
    opts = opts || {};
    const headTr = $(`#dde-thead-${side}`, ov), tbody = $(`#dde-tbody-${side}`, ov), titleEl = $(`#dde-title-${side}`, ov);
    if (!headTr || !tbody) return;
    if (titleEl) titleEl.textContent = (teacher || '—') + ' 老師課表';
    const mon = parseYmd(weekKey(dateStr));
    const selDay = dayIndex(dateStr);
    const days = ['星期一', '星期二', '星期三', '星期四', '星期五'];
    let hHtml = '<th class="period-col">節</th>';
    for (let d = 0; d < 5; d++) {
      let dm = '';
      if (mon) { const dt = new Date(mon); dt.setDate(mon.getDate() + d); dm = `<br><span style="font-weight:normal;font-size:.82em">${dt.getMonth() + 1}/${dt.getDate()}</span>`; }
      const exam = grid && grid[0] && grid[0][d] && grid[0][d].exam;
      hHtml += `<th class="clickable-header${d === selDay ? ' current-day-header' : ''}${exam ? ' dd-exam-col' : ''}" data-day="${d}" title="點擊切換至此日">${days[d]}${dm}${exam ? '<div class="dd-exam-th">段考</div>' : ''}</th>`;
    }
    headTr.innerHTML = hHtml;
    headTr.querySelectorAll('th[data-day]').forEach(th => {
      th.onclick = () => { if (opts.onHeaderDayClick) opts.onHeaderDayClick(+th.dataset.day); };
    });

    tbody.innerHTML = '';
    const buildPeriodRow = (p) => {
      const tr = document.createElement('tr');
      const pTd = document.createElement('td');
      pTd.className = 'period-col';
      pTd.textContent = p + 1;
      tr.appendChild(pTd);
      for (let d = 0; d < 5; d++) {
        const cell = (grid && grid[p] && grid[p][d]) || { course: '', className: '', attr: '' };
        const td = document.createElement('td');
        td.dataset.day = d;
        td.dataset.period = p;
        if (d === selDay) td.classList.add('highlight-day');
        else td.classList.add('disabled-cell');

        if (cell.course || cell.className) {
          const attrHtml = cell.attr ? `<span class="course-attr">(${esc(cell.attr)})</span>` : '';
          td.innerHTML = `<div class="course-name"><span class="course-text">${esc(cell.course)}</span>${attrHtml}</div>`
            + (cell.className ? `<div class="class-name">${esc(cell.className)}</div>` : '');
        } else {
          td.innerHTML = '<span class="empty-hint">-</span>';
        }

        // 套用鎖定 / 段考 / 社團 / 調代課註記
        const block = (opts.kind === 'sub' ? cell.noSub : cell.noSwap) || '';
        if (cell.locked && opts.clickable) {
          if (!cell.course) td.innerHTML = `<div class="dd-lock-short">${esc(cell.lockShort || '已調代課')}</div>`;
          td.classList.add('dd-nosub', 'dd-locked');
          td.title = `🔒 ${cell.lockNote || ''}\n${cell.locked}`;
          const b = document.createElement('div'); b.className = 'dd-nosub-tag dd-lock-tag'; b.textContent = '🔒 洽教學組'; td.appendChild(b);
        } else if (cell.exam) {
          td.classList.add('dd-nosub', 'dd-exam');
          td.title = cell.examMsg || '段考日不可代課/調課';
          const b = document.createElement('div'); b.className = 'dd-nosub-tag dd-exam-tag'; b.textContent = '段考'; td.appendChild(b);
        } else if (block && opts.clickable) {
          td.classList.add('dd-nosub');
          td.title = block;
          const b = document.createElement('div'); b.className = 'dd-nosub-tag'; b.textContent = '🚫 洽活動組'; td.appendChild(b);
        } else if (cell.note && !/^本週.+(（週次設定）|時段)$/.test(String(cell.note))) {
          const n = document.createElement('div');
          n.className = 'dd-cell-note dd-mark-' + (cell.mark || 'x');
          n.textContent = cell.note; n.title = cell.note;
          td.appendChild(n);
        }

        const inner = document.createElement('div');
        inner.className = 'dd-cell-inner';
        while (td.firstChild) inner.appendChild(td.firstChild);
        td.appendChild(inner);

        if (opts.onCellClick) {
          td.onclick = () => opts.onCellClick(d, p, cell, td);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    };

    for (let p = 0; p < 4; p++) buildPeriodRow(p);
    const lunchTr = document.createElement('tr');
    lunchTr.className = 'lunch-row';
    lunchTr.innerHTML = '<td class="lunch-cell">午</td><td colspan="5" class="lunch-cell">午休</td>';
    tbody.appendChild(lunchTr);
    for (let p = 4; p < 8; p++) buildPeriodRow(p);
  }

  function renderAuditEditForm_(ov, res, close, targetSerial) {
    const body = $('#dde-body', ov), saveBtn = $('#dde-save', ov), msgEl = $('#dde-msg', ov), diffBar = $('#dde-diff-bar', ov);
    const setMsg = (t, ok) => { msgEl.textContent = t || ''; msgEl.className = 'dde-msg ' + (ok ? 'ok' : 'err'); };
    saveBtn.disabled = false;

    if (res.kind === 'swap') {
      const orig = JSON.parse(JSON.stringify(res.origData || res.data));
      const state = JSON.parse(JSON.stringify(res.data));
      const grids = { A: null, B: null };

      body.innerHTML = `
        <div class="dde-split">
          <div class="dde-panel" id="dde-panel-A">
            <div class="dde-search-box" id="dde-sbox-A">
              <label class="dde-ol-title">調課教師</label>
              <select id="dde-teacherA" class="dde-ctrl">${buildSelectOpts_(res.teachers, state.teacherA)}</select>
              <label class="dde-ol-lbl">日期：</label>
              <input type="date" id="dde-dateA" class="dde-ctrl" value="${esc(state.dateA)}">
              <span class="dd-xweek" id="dde-xweek-A">⚠ 跨週調課</span>
            </div>
            <div class="dde-tt-head">
              <span class="dde-tt-title" id="dde-title-A">${esc(state.teacherA)} 老師課表</span>
              <span class="dde-pick-pill" id="dde-pick-A"></span>
            </div>
            <div class="dde-tt-wrap">
              <table class="dde-tt"><thead><tr id="dde-thead-A"></tr></thead><tbody id="dde-tbody-A"></tbody></table>
            </div>
          </div>
          <div class="dde-panel" id="dde-panel-B">
            <div class="dde-search-box" id="dde-sbox-B">
              <label class="dde-ol-title" style="color:#c0392b">被調課教師</label>
              <select id="dde-teacherB" class="dde-ctrl">${buildSelectOpts_(res.teachers, state.teacherB)}</select>
              <label class="dde-ol-lbl">日期：</label>
              <input type="date" id="dde-dateB" class="dde-ctrl" value="${esc(state.dateB)}">
              <span class="dd-xweek" id="dde-xweek-B">⚠ 跨週調課</span>
            </div>
            <div class="dde-tt-head">
              <span class="dde-tt-title" id="dde-title-B">${esc(state.teacherB)} 老師課表</span>
              <span class="dde-pick-pill" id="dde-pick-B"></span>
            </div>
            <div class="dde-tt-wrap">
              <table class="dde-tt"><thead><tr id="dde-thead-B"></tr></thead><tbody id="dde-tbody-B"></tbody></table>
            </div>
          </div>
        </div>
        <div class="dde-remarks-bar" id="dde-remarks-wrap">
          <label>備註：</label>
          <input type="text" id="dde-note" class="dde-ctrl" value="${esc(state.note)}" placeholder="選填（如：公假、研習…）">
        </div>`;

      const tA = $('#dde-teacherA', ov), dA = $('#dde-dateA', ov), tB = $('#dde-teacherB', ov), dB = $('#dde-dateB', ov), noteEl = $('#dde-note', ov);

      const isSideChanged = (side) => {
        const kT = 'teacher' + side, kD = 'date' + side, kP = 'period' + side, kC = 'class' + side, kS = 'course' + side;
        return state[kT] !== orig[kT] || state[kD] !== orig[kD] || state[kP] !== orig[kP] || state[kC] !== orig[kC] || state[kS] !== orig[kS];
      };

      const paintMarksAndDiff = () => {
        // 1. 跨週標記
        const xw = state.dateA && state.dateB && weekKey(state.dateA) !== weekKey(state.dateB);
        ['A', 'B'].forEach(s => { const el = $('#dde-xweek-' + s, ov); if (el) el.classList.toggle('on', !!xw); });

        // 2. 控制項變色標示
        tA.classList.toggle('dde-changed', state.teacherA !== orig.teacherA);
        dA.classList.toggle('dde-changed', state.dateA !== orig.dateA);
        tB.classList.toggle('dde-changed', state.teacherB !== orig.teacherB);
        dB.classList.toggle('dde-changed', state.dateB !== orig.dateB);
        noteEl.classList.toggle('dde-changed', state.note !== orig.note);
        $('#dde-remarks-wrap', ov).classList.toggle('dde-bar-changed', state.note !== orig.note);

        // 3. 課表選取框、原位框、對應框與變色
        ['A', 'B'].forEach(side => {
          const tbody = $('#dde-tbody-' + side, ov);
          if (!tbody) return;
          tbody.querySelectorAll('td').forEach(td => td.classList.remove('selected-cell', 'mirror-cell', 'dde-cell-changed', 'dde-mirror-changed', 'dde-orig-cell'));
          const myDate = state['date' + side], myPer = periodIdx_(state['period' + side]), myDay = dayIndex(myDate);
          const origDate = orig['date' + side], origPer = periodIdx_(orig['period' + side]), origDay = dayIndex(origDate);
          const sideChanged = isSideChanged(side);

          // 只要同一位老師且同一週，一開始即在原始節次格子標示「原」
          if (state['teacher' + side] === orig['teacher' + side] && weekKey(myDate) === weekKey(origDate) && origDay >= 0 && origPer >= 0) {
            const oTd = tbody.querySelector(`td[data-day="${origDay}"][data-period="${origPer}"]`);
            if (oTd) oTd.classList.add('dde-orig-cell');
          }
          // 目前選取格（未改時左上角顯示「原」；修改後左上角顯示「修」）
          if (myDay >= 0 && myPer >= 0) {
            const sTd = tbody.querySelector(`td[data-day="${myDay}"][data-period="${myPer}"]`);
            if (sTd) {
              sTd.classList.add('selected-cell');
              if (sideChanged) sTd.classList.add('dde-cell-changed');
            }
          }
          // 另一側對應格（mirror-cell）
          const other = side === 'A' ? 'B' : 'A';
          const oDay = dayIndex(state['date' + other]), oPer = periodIdx_(state['period' + other]);
          if (oDay >= 0 && oPer >= 0) {
            const mTd = tbody.querySelector(`td[data-day="${oDay}"][data-period="${oPer}"]`);
            if (mTd) {
              mTd.classList.add('mirror-cell');
              if (isSideChanged(other)) mTd.classList.add('dde-mirror-changed');
            }
          }
          // 課表上方目前選取摘要膠囊
          const pill = $('#dde-pick-' + side, ov);
          if (pill) {
            const w = weekdayLabel_(myDate);
            const txt = `${myDate}${w ? '(' + w.replace('星期', '') + ')' : ''} ${state['period' + side]}｜${state['class' + side] || '—'} ${state['course' + side] || '（無課）'}`;
            pill.textContent = (sideChanged ? '✎ 已改：' : '目前：') + txt;
            pill.classList.toggle('dde-pill-changed', sideChanged);
          }
        });

        // 4. 底部即時修改對照條
        const diffs = [];
        const addDiff = (label, a, b) => { if (String(a || '') !== String(b || '')) diffs.push({ label, oldVal: a || '（無）', newVal: b || '（無）' }); };
        addDiff('調課教師', orig.teacherA, state.teacherA);
        if (orig.dateA !== state.dateA || orig.periodA !== state.periodA || orig.classA !== state.classA || orig.courseA !== state.courseA) {
          addDiff('調出節次', `${orig.dateA} ${orig.periodA} (${orig.classA} ${orig.courseA})`, `${state.dateA} ${state.periodA} (${state.classA} ${state.courseA})`);
        }
        addDiff('被調教師', orig.teacherB, state.teacherB);
        if (orig.dateB !== state.dateB || orig.periodB !== state.periodB || orig.classB !== state.classB || orig.courseB !== state.courseB) {
          addDiff('被調節次', `${orig.dateB} ${orig.periodB} (${orig.classB} ${orig.courseB})`, `${state.dateB} ${state.periodB} (${state.classB} ${state.courseB})`);
        }
        addDiff('備註', orig.note, state.note);

        if (diffs.length) {
          diffBar.style.display = 'flex';
          diffBar.innerHTML = `<span class="dde-diff-title">🟣 已修改 ${diffs.length} 項：</span>`
            + diffs.map(x => `<span class="dde-diff-chip"><b>${esc(x.label)}</b>：<span class="dde-old">${esc(x.oldVal)}</span> ➔ <span class="dde-new">${esc(x.newVal)}</span></span>`).join('');
        } else {
          diffBar.style.display = 'none';
          diffBar.innerHTML = '';
        }

        // 5. 同班級與空堂審核檢查（與老師申請調課相同規則）
        const clsA = String(state.classA || '').trim(), clsB = String(state.classB || '').trim();
        if (!clsA || !clsB) {
          setMsg(`❌ 無法調課：兩邊都必須是有班級的課程（目前：${clsA || '空堂'} ⇄ ${clsB || '空堂'}）`, false);
          saveBtn.disabled = true;
        } else if (clsA !== clsB) {
          setMsg(`❌ 無法調課：班級不同（左側 ${clsA} 班 ⇄ 右側 ${clsB} 班，調課必須同一班級）`, false);
          saveBtn.disabled = true;
        } else {
          setMsg(`✅ 班級相符（${clsA} 班互調）`, true);
          saveBtn.disabled = false;
        }
      };

      const paintSideTable = (side) => {
        const g = grids[side]; if (!g) return;
        const teacher = state['teacher' + side], dateVal = state['date' + side];
        renderMiniTimetable_(ov, side, teacher, dateVal, g, {
          kind: 'swap',
          clickable: true,
          onHeaderDayClick(dayIdx) {
            const nextDate = dateOfWeekDay_(state['date' + side], dayIdx);
            state['date' + side] = nextDate;
            state['day' + side] = weekdayLabel_(nextDate);
            $('#dde-date' + side, ov).value = nextDate;
            const p = periodIdx_(state['period' + side]);
            if (p >= 0 && g[p] && g[p][dayIdx]) {
              state['class' + side] = g[p][dayIdx].className || '';
              state['course' + side] = g[p][dayIdx].course || '';
            }
            paintSideTable(side);
            paintMarksAndDiff();
          },
          onCellClick(d, p, cell) {
            if (cell.exam) { alert(cell.examMsg || '段考日不可調課'); return; }
            if (cell.noSwap) { alert(cell.noSwap); return; }
            if (cell.locked) { alert(cell.locked + (cell.lockNote ? '\n\n' + cell.lockNote : '')); return; }
            const nextDate = dateOfWeekDay_(state['date' + side], d);
            const dayChanged = nextDate !== state['date' + side];
            state['date' + side] = nextDate;
            state['day' + side] = weekdayLabel_(nextDate);
            $('#dde-date' + side, ov).value = nextDate;
            state['period' + side] = `第${p + 1}節`;
            state['class' + side] = cell.className || '';
            state['course' + side] = cell.course || '';
            if (dayChanged) paintSideTable(side);
            paintMarksAndDiff();
          }
        });
        paintMarksAndDiff();
      };

      const loadSide = (side, syncSlotFromGrid) => {
        const teacher = state['teacher' + side], dateVal = state['date' + side];
        if (!teacher || !dateVal) return;
        google.script.run.withSuccessHandler(g => {
          grids[side] = g;
          if (syncSlotFromGrid) {
            const d = dayIndex(dateVal), p = periodIdx_(state['period' + side]);
            if (d >= 0 && p >= 0 && g[p] && g[p][d]) {
              state['class' + side] = g[p][d].className || '';
              state['course' + side] = g[p][d].course || '';
            }
          }
          paintSideTable(side);
        }).withFailureHandler(e => setMsg(e.message, false)).getTeacherSchedule(teacher, dateVal, res.serial);
      };

      tA.onchange = () => { state.teacherA = tA.value; loadSide('A', true); };
      tB.onchange = () => { state.teacherB = tB.value; loadSide('B', true); };
      dA.onchange = () => {
        if (!dA.value) return;
        const prevWeek = weekKey(state.dateA), nextWeek = weekKey(dA.value);
        state.dateA = dA.value; state.dayA = weekdayLabel_(dA.value);
        if (prevWeek === nextWeek && grids.A) {
          const d = dayIndex(state.dateA), p = periodIdx_(state.periodA);
          if (d >= 0 && p >= 0 && grids.A[p] && grids.A[p][d]) {
            state.classA = grids.A[p][d].className || '';
            state.courseA = grids.A[p][d].course || '';
          }
          paintSideTable('A');
        } else loadSide('A', true);
      };
      dB.onchange = () => {
        if (!dB.value) return;
        const prevWeek = weekKey(state.dateB), nextWeek = weekKey(dB.value);
        state.dateB = dB.value; state.dayB = weekdayLabel_(dB.value);
        if (prevWeek === nextWeek && grids.B) {
          const d = dayIndex(state.dateB), p = periodIdx_(state.periodB);
          if (d >= 0 && p >= 0 && grids.B[p] && grids.B[p][d]) {
            state.classB = grids.B[p][d].className || '';
            state.courseB = grids.B[p][d].course || '';
          }
          paintSideTable('B');
        } else loadSide('B', true);
      };
      noteEl.oninput = () => { state.note = noteEl.value.trim(); paintMarksAndDiff(); };

      loadSide('A', false);
      loadSide('B', false);

      saveBtn.onclick = () => {
        if (!state.dateA || !state.dateB) { setMsg('請選擇原日期與被調日期', false); return; }
        const clsA = String(state.classA || '').trim(), clsB = String(state.classB || '').trim();
        if (!clsA || !clsB) { setMsg(`❌ 無法調課：兩邊都必須是有班級的課程（目前：${clsA || '空堂'} ⇄ ${clsB || '空堂'}）`, false); return; }
        if (clsA !== clsB) { setMsg(`❌ 無法調課：班級不同（左側 ${clsA} 班 ⇄ 右側 ${clsB} 班，調課必須同一班級）`, false); return; }
        saveBtn.disabled = true; setMsg('儲存中…', true);
        google.script.run.withSuccessHandler(r => {
          saveBtn.disabled = false;
          if (!r || !r.success) { setMsg((r && r.message) || '沒有任何變更', false); return; }
          if (r.warnings && r.warnings.length) alert(r.message);
          close();
          if (typeof window.loadData === 'function') window.loadData();
          else if (typeof window.search === 'function') window.search();
        }).withFailureHandler(e => {
          saveBtn.disabled = false;
          setMsg(e.message, false);
        }).saveAuditEdit({ kind: 'swap', serial: res.serial, data: state });
      };
      return;
    }

    // ---- 代課申請單編輯（比照代課申請雙課表畫面） ----
    const orig = JSON.parse(JSON.stringify(res.origData || res.data));
    const state = JSON.parse(JSON.stringify(res.data));
    let activeIdx = Math.max(0, state.items.findIndex(it => it.serial === targetSerial));
    const grids = { A: null, B: null };

    const tabsHtml = state.items.length > 1
      ? `<div class="dde-item-tabs" id="dde-item-tabs"></div>`
      : '';

    body.innerHTML = `
      ${tabsHtml}
      <div class="dde-split">
        <div class="dde-panel" id="dde-panel-A">
          <div class="dde-search-box" id="dde-sbox-A">
            <label class="dde-ol-title">原授課教師</label>
            <select id="dde-orig" class="dde-ctrl">${buildSelectOpts_(res.teachers, state.origTeacher)}</select>
            <label class="dde-ol-lbl">請假日期：</label>
            <input type="date" id="dde-dateA" class="dde-ctrl" value="${esc(state.items[activeIdx].date)}">
            <label class="dde-ol-lbl">假別：</label>
            <select id="dde-leave" class="dde-ctrl">${buildSelectOpts_(res.leaveTypes, state.leaveType)}</select>
            <label class="dde-fund-chk" id="dde-fund-wrap" style="display:${state.leaveType === '公假' ? 'inline-flex' : 'none'}">
              <input type="checkbox" id="dde-fund"${state.fundPublic ? ' checked' : ''}> 公費派代
            </label>
          </div>
          <div class="dde-tt-head">
            <span class="dde-tt-title" id="dde-title-A">${esc(state.origTeacher)} 老師課表（點課改選節次）</span>
            <span class="dde-pick-pill" id="dde-pick-A"></span>
          </div>
          <div class="dde-tt-wrap">
            <table class="dde-tt"><thead><tr id="dde-thead-A"></tr></thead><tbody id="dde-tbody-A"></tbody></table>
          </div>
        </div>
        <div class="dde-panel" id="dde-panel-B">
          <div class="dde-search-box" id="dde-sbox-B">
            <label class="dde-ol-title" style="color:#d35400">代課教師</label>
            <select id="dde-sub" class="dde-ctrl">${buildSelectOpts_(res.teachers, state.subTeacher)}</select>
            <span class="dde-sub-hint">（右側為代課教師該週課表，供對照衝堂）</span>
          </div>
          <div class="dde-tt-head">
            <span class="dde-tt-title" id="dde-title-B">${esc(state.subTeacher)} 老師課表</span>
            <span class="dde-pick-pill" id="dde-pick-B"></span>
          </div>
          <div class="dde-tt-wrap">
            <table class="dde-tt"><thead><tr id="dde-thead-B"></tr></thead><tbody id="dde-tbody-B"></tbody></table>
          </div>
        </div>
      </div>
      <div class="dde-remarks-bar" id="dde-remarks-wrap">
        <label>備註：</label>
        <input type="text" id="dde-note" class="dde-ctrl" value="${esc(state.note)}" placeholder="選填（如：教育局研習、家中有事…）">
      </div>`;

    const origEl = $('#dde-orig', ov), subEl = $('#dde-sub', ov), dateAEl = $('#dde-dateA', ov),
      leaveEl = $('#dde-leave', ov), fundWrap = $('#dde-fund-wrap', ov), fundChk = $('#dde-fund', ov), noteEl = $('#dde-note', ov);

    const isItemChanged = (idx) => {
      const a = orig.items[idx], b = state.items[idx];
      return a.date !== b.date || a.period !== b.period || a.className !== b.className || a.course !== b.course || a.attr !== b.attr || state.origTeacher !== orig.origTeacher;
    };

    const renderItemTabs = () => {
      const box = $('#dde-item-tabs', ov);
      if (!box) return;
      box.innerHTML = `<span class="dde-tabs-lbl">📋 點選要調整的課堂（共 ${state.items.length} 堂）：</span>`
        + state.items.map((it, i) => {
          const ch = isItemChanged(i);
          const w = weekdayLabel_(it.date).replace('星期', '');
          return `<button type="button" class="dde-item-tab${i === activeIdx ? ' active' : ''}${ch ? ' dde-tab-changed' : ''}" data-idx="${i}">
            ${ch ? '✎ ' : ''}第${i + 1}堂 (${esc(it.serial.split('-')[1] || it.serial)})：${esc(it.date)}${w ? '(' + w + ')' : ''} ${esc(it.period)} ${esc(it.className)} ${esc(it.course)}
          </button>`;
        }).join('');
      box.querySelectorAll('.dde-item-tab').forEach(b => {
        b.onclick = () => {
          const nextIdx = +b.dataset.idx;
          if (nextIdx === activeIdx) return;
          const prevWeek = weekKey(state.items[activeIdx].date);
          activeIdx = nextIdx;
          const curIt = state.items[activeIdx];
          dateAEl.value = curIt.date;
          if (weekKey(curIt.date) !== prevWeek) {
            loadSubSchedules(false);
          } else {
            paintSubTables();
          }
        };
      });
    };

    const paintSubMarksAndDiff = () => {
      const curIt = state.items[activeIdx], origIt = orig.items[activeIdx];
      origEl.classList.toggle('dde-changed', state.origTeacher !== orig.origTeacher);
      subEl.classList.toggle('dde-changed', state.subTeacher !== orig.subTeacher);
      dateAEl.classList.toggle('dde-changed', curIt.date !== origIt.date);
      leaveEl.classList.toggle('dde-changed', state.leaveType !== orig.leaveType);
      fundWrap.classList.toggle('dde-changed', state.fundPublic !== orig.fundPublic);
      noteEl.classList.toggle('dde-changed', state.note !== orig.note);
      $('#dde-remarks-wrap', ov).classList.toggle('dde-bar-changed', state.note !== orig.note);
      renderItemTabs();

      const tbodyA = $('#dde-tbody-A', ov), tbodyB = $('#dde-tbody-B', ov);
      if (tbodyA && tbodyB) {
        [tbodyA, tbodyB].forEach(tb => tb.querySelectorAll('td').forEach(td => td.classList.remove('selected-cell', 'mirror-cell', 'dde-cell-changed', 'dde-mirror-changed', 'dde-orig-cell', 'dde-batch-other')));
        const curWeek = weekKey(curIt.date);

        // 標示同批其他堂課
        state.items.forEach((it, idx) => {
          if (idx === activeIdx || weekKey(it.date) !== curWeek) return;
          const d = dayIndex(it.date), p = periodIdx_(it.period);
          if (d < 0 || p < 0) return;
          const tdA = tbodyA.querySelector(`td[data-day="${d}"][data-period="${p}"]`);
          const tdB = tbodyB.querySelector(`td[data-day="${d}"][data-period="${p}"]`);
          if (tdA) tdA.classList.add('dde-batch-other');
          if (tdB) tdB.classList.add('dde-batch-other');
        });

        // 只要同一位老師且同一週，一開始即在原始節次格子標示「原」
        const ch = isItemChanged(activeIdx);
        if (state.origTeacher === orig.origTeacher && weekKey(origIt.date) === curWeek) {
          const od = dayIndex(origIt.date), op = periodIdx_(origIt.period);
          if (od >= 0 && op >= 0) {
            const oTd = tbodyA.querySelector(`td[data-day="${od}"][data-period="${op}"]`);
            if (oTd) oTd.classList.add('dde-orig-cell');
          }
        }

        // 目前這堂課在 A 與 B 的選取框 / 對應框（修改後左上角顯示「修」）
        const md = dayIndex(curIt.date), mp = periodIdx_(curIt.period);
        if (md >= 0 && mp >= 0) {
          const sTd = tbodyA.querySelector(`td[data-day="${md}"][data-period="${mp}"]`);
          const mTd = tbodyB.querySelector(`td[data-day="${md}"][data-period="${mp}"]`);
          if (sTd) { sTd.classList.add('selected-cell'); if (ch) sTd.classList.add('dde-cell-changed'); }
          if (mTd) { mTd.classList.add('mirror-cell'); if (ch || state.subTeacher !== orig.subTeacher) mTd.classList.add('dde-mirror-changed'); }
        }
      }

      const pillA = $('#dde-pick-A', ov), pillB = $('#dde-pick-B', ov);
      const ch = isItemChanged(activeIdx);
      const w = weekdayLabel_(curIt.date).replace('星期', '');
      if (pillA) {
        pillA.textContent = `${ch ? '✎ 已改：' : '目前：'}${curIt.date}${w ? '(' + w + ')' : ''} ${curIt.period}｜${curIt.className} ${curIt.course}${curIt.attr ? '(' + curIt.attr + ')' : ''}`;
        pillA.classList.toggle('dde-pill-changed', ch);
      }
      if (pillB) {
        const subCh = state.subTeacher !== orig.subTeacher;
        pillB.textContent = subCh ? `✎ 已改代課：${state.subTeacher}` : `代課：${state.subTeacher}`;
        pillB.classList.toggle('dde-pill-changed', subCh);
      }

      // 底部即時修改對照條
      const diffs = [];
      const addDiff = (label, a, b) => { if (String(a || '') !== String(b || '')) diffs.push({ label, oldVal: a || '（無）', newVal: b || '（無）' }); };
      addDiff('原授課教師', orig.origTeacher, state.origTeacher);
      addDiff('代課教師', orig.subTeacher, state.subTeacher);
      addDiff('假別', orig.leaveType, state.leaveType);
      if (orig.fundPublic !== state.fundPublic) addDiff('公費派代', orig.fundPublic ? '是' : '否', state.fundPublic ? '是' : '否');
      state.items.forEach((it, i) => {
        const o = orig.items[i];
        if (o.date !== it.date || o.period !== it.period || o.className !== it.className || o.course !== it.course || o.attr !== it.attr) {
          const tag = state.items.length > 1 ? `第${i + 1}堂` : '代課節次';
          addDiff(tag, `${o.date} ${o.period} ${o.className} ${o.course}${o.attr ? '(' + o.attr + ')' : ''}`, `${it.date} ${it.period} ${it.className} ${it.course}${it.attr ? '(' + it.attr + ')' : ''}`);
        }
      });
      addDiff('備註', orig.note, state.note);

      if (diffs.length) {
        diffBar.style.display = 'flex';
        diffBar.innerHTML = `<span class="dde-diff-title">🟣 已修改 ${diffs.length} 項：</span>`
          + diffs.map(x => `<span class="dde-diff-chip"><b>${esc(x.label)}</b>：<span class="dde-old">${esc(x.oldVal)}</span> ➔ <span class="dde-new">${esc(x.newVal)}</span></span>`).join('');
      } else {
        diffBar.style.display = 'none';
        diffBar.innerHTML = '';
      }
    };

    const paintSubTables = () => {
      const curIt = state.items[activeIdx];
      if (grids.A) {
        renderMiniTimetable_(ov, 'A', state.origTeacher, curIt.date, grids.A, {
          kind: 'sub',
          clickable: true,
          onHeaderDayClick(dayIdx) {
            const nextDate = dateOfWeekDay_(curIt.date, dayIdx);
            curIt.date = nextDate;
            dateAEl.value = nextDate;
            const p = periodIdx_(curIt.period);
            if (p >= 0 && grids.A[p] && grids.A[p][dayIdx] && (grids.A[p][dayIdx].course || grids.A[p][dayIdx].className)) {
              curIt.className = grids.A[p][dayIdx].className || '';
              curIt.course = grids.A[p][dayIdx].course || '';
              curIt.attr = grids.A[p][dayIdx].attr || '';
            }
            paintSubTables();
          },
          onCellClick(d, p, cell) {
            // 若點到同批另一堂課，且跟目前 activeIdx 不同 → 若該格有課，直接把目前這堂改過去（或若是空堂提醒）
            if (cell.exam) { alert(cell.examMsg || '段考日不可代課'); return; }
            if (cell.noSub) { alert(cell.noSub); return; }
            if (cell.locked) { alert(cell.locked + (cell.lockNote ? '\n\n' + cell.lockNote : '')); return; }
            if (!cell.course && !cell.className) { alert('該節次沒有課程，請點選有課的節次'); return; }
            const nextDate = dateOfWeekDay_(curIt.date, d);
            const dayChanged = nextDate !== curIt.date;
            curIt.date = nextDate;
            dateAEl.value = nextDate;
            curIt.period = `第${p + 1}節`;
            curIt.className = cell.className || '';
            curIt.course = cell.course || '';
            curIt.attr = cell.attr || '';
            if (dayChanged) paintSubTables();
            else paintSubMarksAndDiff();
          }
        });
      }
      if (grids.B) {
        renderMiniTimetable_(ov, 'B', state.subTeacher, curIt.date, grids.B, {
          kind: 'sub',
          clickable: false
        });
      }
      paintSubMarksAndDiff();
    };

    const loadSubSchedules = (syncSlotFromGrid) => {
      const curIt = state.items[activeIdx];
      if (!curIt || !curIt.date) return;
      if (state.origTeacher) {
        google.script.run.withSuccessHandler(g => {
          grids.A = g;
          if (syncSlotFromGrid) {
            const d = dayIndex(curIt.date), p = periodIdx_(curIt.period);
            if (d >= 0 && p >= 0 && g[p] && g[p][d] && (g[p][d].course || g[p][d].className)) {
              curIt.className = g[p][d].className || '';
              curIt.course = g[p][d].course || '';
              curIt.attr = g[p][d].attr || '';
            }
          }
          paintSubTables();
        }).withFailureHandler(e => setMsg(e.message, false)).getTeacherSchedule(state.origTeacher, curIt.date, res.baseSerial);
      }
      if (state.subTeacher) {
        google.script.run.withSuccessHandler(g => {
          grids.B = g;
          paintSubTables();
        }).withFailureHandler(e => setMsg(e.message, false)).getTeacherSchedule(state.subTeacher, curIt.date, res.baseSerial);
      }
    };

    origEl.onchange = () => { state.origTeacher = origEl.value; loadSubSchedules(true); };
    subEl.onchange = () => { state.subTeacher = subEl.value; loadSubSchedules(false); };
    dateAEl.onchange = () => {
      if (!dateAEl.value) return;
      const curIt = state.items[activeIdx];
      const prevWeek = weekKey(curIt.date), nextWeek = weekKey(dateAEl.value);
      curIt.date = dateAEl.value;
      if (prevWeek === nextWeek && grids.A) {
        const d = dayIndex(curIt.date), p = periodIdx_(curIt.period);
        if (d >= 0 && p >= 0 && grids.A[p] && grids.A[p][d] && (grids.A[p][d].course || grids.A[p][d].className)) {
          curIt.className = grids.A[p][d].className || '';
          curIt.course = grids.A[p][d].course || '';
          curIt.attr = grids.A[p][d].attr || '';
        }
        paintSubTables();
      } else {
        loadSubSchedules(true);
      }
    };
    leaveEl.onchange = () => {
      state.leaveType = leaveEl.value;
      const isPub = state.leaveType === '公假';
      fundWrap.style.display = isPub ? 'inline-flex' : 'none';
      if (!isPub) { fundChk.checked = false; state.fundPublic = false; }
      paintSubMarksAndDiff();
    };
    fundChk.onchange = () => { state.fundPublic = !!fundChk.checked; paintSubMarksAndDiff(); };
    noteEl.oninput = () => { state.note = noteEl.value.trim(); paintSubMarksAndDiff(); };

    loadSubSchedules(false);

    saveBtn.onclick = () => {
      if (state.items.some(it => !it.date)) { setMsg('請選擇有效日期', false); return; }
      saveBtn.disabled = true; setMsg('儲存中…', true);
      google.script.run.withSuccessHandler(r => {
        saveBtn.disabled = false;
        if (!r || !r.success) { setMsg((r && r.message) || '沒有任何變更', false); return; }
        if (r.warnings && r.warnings.length) alert(r.message);
        close();
        if (typeof window.loadData === 'function') window.loadData();
        else if (typeof window.search === 'function') window.search();
      }).withFailureHandler(e => {
        saveBtn.disabled = false;
        setMsg(e.message, false);
      }).saveAuditEdit({ kind: 'sub', baseSerial: res.baseSerial, data: state });
    };
  }
  function mountMergeHint_() {
    if ($('#dd-merge-hint')) return;
    const el = document.createElement('button');
    el.type = 'button'; el.id = 'dd-merge-hint'; el.className = 'dd-merge-hint'; el.style.display = 'none';
    el.onclick = () => enterMerge();
    const badge = $('#header-count');
    if (badge && badge.parentNode) badge.after(el);
    else { const h2 = document.querySelector('.container .header h2'); if (h2) h2.appendChild(el); }
  }
  /** 標題列紅字筆數旁：有 N 組可合併時顯示提示（與合併模式同一套分組）；0 組或已在合併模式則隱藏 */
  function refreshMergeHint_() {
    if (page !== 'admin_sub_audit') return;
    mountMergeHint_();
    const el = $('#dd-merge-hint'); if (!el) return;
    if (mergeOn) { el.style.display = 'none'; return; }
    google.script.run.withSuccessHandler(gs => {
      if (mergeOn) { el.style.display = 'none'; return; }
      const n = (gs || []).length;
      if (n < 1) { el.style.display = 'none'; el.textContent = ''; return; }
      el.textContent = '🔗 有 ' + n + ' 組可合併';
      el.style.display = 'inline-flex';
    }).withFailureHandler(() => { el.style.display = 'none'; }).getSubMergeGroups();
  }
  function mergeMsg_(text, color) { const m = $('#dd-merge-msg'); if (m) { m.textContent = text || ''; m.style.color = color || '#2c3e50'; } }
  function enterMerge() {
    mergeOn = true; mergePick = null; document.body.classList.add('dd-merge-mode');
    let bar = $('#dd-merge-bar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'dd-merge-bar';
      bar.innerHTML = `<div class="dd-merge-title">🔗 合併模式：只顯示可合併的待審代課單（同一位請假老師＋同一位代課老師＋同一週）。勾選要合併的單，再按「合併」。</div>
        <div class="dd-merge-actions"><span id="dd-merge-msg"></span><button id="dd-merge-go" disabled>合併</button><button id="dd-merge-exit">離開合併模式</button></div>`;
      const host = document.querySelector('.container .header') || document.body.firstChild;
      host.after(bar);
      $('#dd-merge-go').onclick = doMerge_; $('#dd-merge-exit').onclick = exitMerge;
    }
    bar.style.display = '';
    const hint = $('#dd-merge-hint'); if (hint) hint.style.display = 'none';
    mergeMsg_('');
    loadMergeGroups_();
  }
  function exitMerge() {
    mergeOn = false; mergePick = null; document.body.classList.remove('dd-merge-mode');
    if ($('#dd-merge-bar')) $('#dd-merge-bar').style.display = 'none';
    document.querySelectorAll('.dd-merge-head, .dd-merge-none').forEach(e => e.remove());
    document.querySelectorAll('.dd-merge-chk').forEach(e => e.remove());
    document.querySelectorAll('#list-container .card').forEach(c => { c.style.display = ''; c.classList.remove('dd-merge-card'); });
    if (typeof window.loadData === 'function') window.loadData();   // 還原原本排序
  }
  function loadMergeGroups_() {
    google.script.run.withSuccessHandler(gs => { mergeGroups = gs || []; layoutMerge_(); })
      .withFailureHandler(e => mergeMsg_('讀取可合併的代課單失敗：' + e.message, '#e74c3c')).getSubMergeGroups();
  }
  function layoutMerge_() {
    const box = $('#list-container'); if (!box || !mergeOn) return;
    box.querySelectorAll('.dd-merge-head, .dd-merge-none').forEach(e => e.remove());
    const cards = [...box.querySelectorAll('.card')];
    cards.forEach(c => { c.style.display = 'none'; });
    if (!mergeGroups.length) { box.insertAdjacentHTML('afterbegin', '<div class="dd-merge-none">目前沒有可以合併的待審代課單（需同一位請假老師＋同一位代課老師＋同一週，至少兩張）。</div>'); updateMergeBtn_(); return; }
    mergeGroups.forEach((g, gi) => {
      const head = document.createElement('div'); head.className = 'dd-merge-head'; head.dataset.group = g.key;
      head.innerHTML = `<b>第 ${gi + 1} 組</b>　請假：<b>${esc(g.orig)}</b> → 代課：<b>${esc(g.sub)}</b>　${esc(g.week)} 那一週　共 ${g.bases.length} 張、${g.periods} 節（合併後保留最早的 <b>${esc(g.keepBase)}</b>）`;
      box.appendChild(head);
      g.bases.forEach(b => {
        const c = document.getElementById('card-' + b); if (!c) return;
        c.classList.add('dd-merge-card'); c.dataset.group = g.key; c.style.display = '';
        let chk = c.querySelector('.dd-merge-chk');
        if (!chk) { chk = document.createElement('label'); chk.className = 'dd-merge-chk'; chk.innerHTML = `<input type="checkbox" value="${esc(b)}">`; c.prepend(chk); }
        chk.querySelector('input').checked = false;
        chk.querySelector('input').onchange = onPick_;
        box.appendChild(c);
      });
    });
    mergePick = null; updateMergeBtn_();
  }
  function picked_() { return [...document.querySelectorAll('.dd-merge-chk input:checked')].map(i => i.value); }
  function onPick_(e) {
    const card = e.target.closest('.card'), sel = picked_();
    mergePick = sel.length ? card.dataset.group : null;
    document.querySelectorAll('#list-container .dd-merge-head, #list-container .dd-merge-card').forEach(el => {
      el.style.display = (!mergePick || el.dataset.group === mergePick) ? '' : 'none';   // 勾了第一張 → 只留同一組
    });
    mergeMsg_(''); updateMergeBtn_();
  }
  function updateMergeBtn_() { const n = picked_().length, b = $('#dd-merge-go'); if (b) { b.disabled = n < 2; b.textContent = n ? `合併（已選 ${n} 張）` : '合併'; } }
  function doMerge_() {
    const bases = picked_(); if (bases.length < 2) return;
    const btn = $('#dd-merge-go'); btn.disabled = true; mergeMsg_('');
    google.script.run.withSuccessHandler(plan => {
      window.__ddMergePlan = plan;
      google.script.run.withSuccessHandler(r => {
        if (!r || !r.success) { mergeMsg_((r && r.message) || '合併失敗', '#e74c3c'); updateMergeBtn_(); return; }
        mergeMsg_(r.message, '#27ae60');
        if (typeof window.loadData === 'function') window.loadData(); else loadMergeGroups_();
      }).withFailureHandler(err => {
        if (isCancelled(err)) { mergeMsg_('已取消送出', '#e74c3c'); updateMergeBtn_(); return; }   // 取消送出不是錯誤
        mergeMsg_('合併失敗：' + err.message, '#e74c3c'); updateMergeBtn_();
      }).mergeSubApplications(bases);
    }).withFailureHandler(err => { mergeMsg_(err.message, '#e74c3c'); updateMergeBtn_(); }).previewSubMerge(bases);
  }

  const css = document.createElement('style');
  css.textContent = `
  .dd-confirm-overlay,.dd-alert-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100000;display:flex;align-items:center;justify-content:center}
  .dd-confirm{background:#fff;border-radius:10px;max-width:560px;width:92%;padding:18px 20px;box-shadow:0 10px 30px rgba(0,0,0,.3);font-family:'Noto Sans TC',sans-serif}
  .dd-confirm h3{margin:0 0 10px;font-size:1.05em;color:#2c3e50}
  .dd-confirm-body{background:#f7f9fb;border:1px solid #e3e8ee;border-radius:6px;padding:10px 12px;max-height:50vh;overflow:auto;line-height:1.7;font-size:.95em}
  .dd-confirm-btns{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}
  .dd-confirm-btns button{padding:8px 16px;border-radius:6px;border:1px solid #ccc;cursor:pointer;font-size:1em}
  .dd-confirm-btns .dd-ok{background:#27ae60;color:#fff;border-color:#27ae60}
  #dd-fund{margin:10px 0;padding:10px 12px;border:1px dashed #e67e22;border-radius:6px;background:#fffaf3;font-size:.95em;line-height:1.9}
  #dd-fund input[type=text]{padding:4px 6px;width:260px;max-width:100%}
  .dd-fund-notice{color:#c0392b;font-weight:bold}
  #dd-fund-inline{align-items:center;gap:6px;margin-left:8px;white-space:nowrap}
  #dd-fund-inline .dd-fund-main{font-weight:bold;color:#c0392b}
  .dd-fund-note{font-size:.85em;color:#888}
  .dd-hint{color:#888;font-size:.85em}
  #dd-date-mode{margin-right:4px;font-size:.95em;white-space:nowrap;flex:0 0 auto;display:inline-flex;align-items:center;gap:6px}
  #dd-month-nav{display:inline-flex;align-items:center;gap:2px;white-space:nowrap;flex:0 0 auto;margin:0 2px}
  #dd-month-nav button{border:1px solid #ccc;background:#fff;border-radius:4px;padding:6px 8px;height:34px;box-sizing:border-box;cursor:pointer;font-size:14px;line-height:1.2;color:#2c3e50;display:inline-flex;align-items:center;justify-content:center}
  #dd-month-nav button:hover{background:#eaf2fb}
  #dd-month-nav .dd-month-label{min-width:6.6em;text-align:center;font-weight:bold;font-size:.95em;padding:6px 10px}
  .search-bar label,.control-panel label,.search-bar .btn,.control-panel .btn,.search-bar button,.control-panel button{white-space:nowrap!important;flex-shrink:0!important}
  .search-bar .form-group,.control-panel .date-group{white-space:nowrap;flex-shrink:0}
  .search-bar .btn-search,.control-panel .btn-search,.control-panel .btn-query{display:inline-flex!important;align-items:center;justify-content:center;line-height:1.2;height:34px!important;padding:6px 18px!important;box-sizing:border-box;font-size:14px}
  .search-bar:has(#dd-month-nav),.control-panel:has(#dd-month-nav){gap:10px 14px!important;padding:15px 18px!important;align-items:center!important;flex-wrap:nowrap!important}
  .search-bar:has(#dd-stats-attr),.control-panel:has(#dd-stats-attr){flex-wrap:wrap!important}
  @media (max-width: 900px){.search-bar:has(#dd-month-nav),.control-panel:has(#dd-month-nav){flex-wrap:wrap!important}}
  .search-bar:has(#dd-month-nav) input[type=date]{width:10em;max-width:10.5em;height:34px;padding:6px 8px!important;box-sizing:border-box}
  .search-bar:has(#dd-month-nav) input[type=text]{width:12em;max-width:14em;padding:6px 10px!important;box-sizing:border-box}
  .dd-search-break{flex-basis:100%!important;width:100%!important;height:0!important;border-top:1px dashed rgba(148,163,184,.36);margin:2px 0!important}
  .serial-num,.serial-cell,.arch-serial{white-space:nowrap!important}
  .dd-date-wrap{position:relative;display:inline-block}
  .dd-oneline{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:4px 0;box-sizing:border-box;white-space:nowrap;overflow:visible;min-width:0;width:100%}
  .dd-oneline > .dd-ol-row{display:flex;flex-wrap:nowrap;align-items:center;justify-content:center;gap:6px 10px;min-width:0;width:100%;box-sizing:border-box}
  @media (max-width:1299px){.dd-oneline > .dd-ol-row{flex-wrap:wrap}}
  .dd-oneline .dd-ol-title,.dd-oneline .input-group,.dd-oneline .date-group,.dd-oneline .leave-row{flex:0 0 auto;white-space:nowrap}
  .dd-oneline:has(#dd-fund-inline[style*="inline"]),.dd-oneline:has(#dd-fund-inline[style*="flex"]){flex-wrap:wrap;white-space:normal}
  .dd-oneline:has(#dd-fund-inline[style*="inline"]) .leave-row,.dd-oneline:has(#dd-fund-inline[style*="flex"]) .leave-row{white-space:normal;flex:0 1 auto;min-width:0}
  .dd-oneline input[type=date]{max-width:9.2em}
  .dd-oneline #leave-type{max-width:7.6em}
  #dd-fund-inline{flex-direction:column;align-items:flex-start;justify-content:center;gap:0;max-width:8.6em;margin-left:2px;line-height:1.15;vertical-align:middle}
  @media (min-width:1200px){#dd-fund-inline{max-width:14em}}
  #dd-fund-inline .dd-fund-main{white-space:nowrap;font-size:.92em;display:flex;align-items:center;gap:3px}
  #dd-fund-inline .dd-fund-note{display:block;font-size:11px;line-height:1.25;color:#7f8c8d;white-space:normal}
  .dd-withdraw-btn{background:#e74c3c;color:#fff;border:0;border-radius:6px;padding:8px 18px;font-weight:bold;font-size:15px;cursor:pointer;font-family:inherit}
  .dd-withdraw-btn:disabled{background:#95a5a6;cursor:not-allowed}
  @media (max-width:1100px){.split-container .panel{min-width:0!important}}
  .dd-oneline .dd-ol-title{display:inline-block!important;margin:0!important;white-space:nowrap}
  .dd-oneline .dd-ol-title.dd-ol-stack{display:inline-flex!important;flex-direction:column;align-items:center;justify-content:center;line-height:1.2;white-space:normal!important;text-align:center;gap:0}
  .dd-oneline .dd-ol-title.dd-ol-stack .dd-ol-sub{font-size:.85em;font-weight:bold;line-height:1.15}
  .dd-oneline .date-group,.dd-oneline .leave-row{margin:0!important}
  .dd-oneline .leave-row{display:flex!important;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 8px;background:transparent!important;padding:0!important}
  .dd-oneline .dd-ol-hide{display:none!important}
  .dd-oneline > .error,.dd-oneline > .dd-ol-full{flex:0 0 auto;width:100%;max-width:100%;box-sizing:border-box;margin:0!important;margin-top:2px!important;white-space:normal;text-align:center;overflow:visible}
  .dd-oneline > .error:empty{display:none}
  .dd-oneline .autocomplete-wrapper{width:7.5em!important}
  .dd-oneline .autocomplete-wrapper input[type=text]{padding:6px 8px!important}
  .dd-oneline .suggestions-list{min-width:12em}
  .dd-xweek{display:none;background:#e74c3c;color:#fff;font-weight:bold;border-radius:12px;padding:3px 10px;font-size:.9em;white-space:nowrap;box-shadow:0 0 0 2px #fdebd0}
  .dd-xweek.on{display:inline-block}
  .dd-date-wrap.dd-date-empty input[type=date]{color:transparent;border-color:#e67e22!important;box-shadow:0 0 0 2px rgba(230,126,34,.2)}
  .dd-date-wrap.dd-date-empty input[type=date]:focus{color:inherit}
  .dd-date-ph{display:none;position:absolute;left:11px;top:50%;transform:translateY(-50%);color:#e67e22;font-weight:bold;pointer-events:none;font-size:15px}
  .dd-date-wrap.dd-date-empty .dd-date-ph{display:block}
  .dd-date-wrap.dd-date-empty input[type=date]:focus + .dd-date-ph{display:none}
  .dd-date-shake{animation:ddshake .35s 2}
  @keyframes ddshake{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
  .dd-need-date{background:#fff4e5;color:#d35400;border:1px dashed #e67e22;border-radius:6px;padding:6px 10px;margin:6px 0;font-size:.9em;text-align:center}
  .dd-refreshing{position:relative;opacity:.55;pointer-events:none;transition:opacity .15s}
  .dd-refreshing::after{content:'更新中…';position:absolute;top:6px;right:8px;background:#34495e;color:#fff;font-size:12px;padding:2px 8px;border-radius:10px;opacity:1}
  .dd-cell-note{font-size:.72em;line-height:1.2;margin-top:2px;border-radius:3px;padding:1px 3px}
  .dd-fixrows #body-A > tr > td,.dd-fixrows #body-A > tr > th,.dd-fixrows #body-B > tr > td,.dd-fixrows #body-B > tr > th{height:66px!important;max-height:66px;padding:2px 3px!important;box-sizing:border-box;overflow:hidden}
  .dd-fixrows #body-A > tr.lunch-row > td,.dd-fixrows #body-B > tr.lunch-row > td,.dd-fixrows #body-A > tr.lunch-row > th,.dd-fixrows #body-B > tr.lunch-row > th{height:34px!important;max-height:34px}
  /* 選取 / 對應 / 可點的框改用內陰影畫，不改邊框粗細 → 點課不會讓列高改變、兩邊永遠對齊 */
  .dd-fixrows #body-A td.highlight-day,.dd-fixrows #body-B td.highlight-day{border:1px solid #ccc!important;box-shadow:inset 0 0 0 2px #3498db!important}
  .dd-fixrows #body-A td.selected-cell,.dd-fixrows #body-B td.selected-cell{border:1px solid #ccc!important;box-shadow:inset 0 0 0 3px #e74c3c,0 0 8px rgba(231,76,60,.35)!important}
  .dd-fixrows #body-A td.mirror-cell,.dd-fixrows #body-B td.mirror-cell{border:1px solid #ccc!important;box-shadow:none!important;outline:3px dashed #3498db;outline-offset:-4px}
  .dd-cell-inner{height:60px;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;width:100%}
  .dd-cell-inner>*{max-width:100%;min-width:0;margin-top:0!important}
  .dd-cell-inner .course-name{margin-bottom:0!important;display:flex;flex-direction:row;align-items:center;justify-content:center;min-width:0;max-width:100%;overflow:hidden}
  .dd-cell-inner .course-name .course-text{min-width:0;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dd-cell-inner .course-name .course-attr{flex-shrink:0;white-space:nowrap}
  .dd-cell-inner .class-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dd-cell-inner .dd-cell-note,.dd-cell-inner .dd-nosub-tag{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11px;line-height:14px;padding:0 3px}
  .dd-nosub.dd-locked{background:repeating-linear-gradient(45deg,#f6f1e7,#f6f1e7 6px,#ede4d3 6px,#ede4d3 12px)!important;color:#8a7a5c!important}
  .dd-nosub-tag.dd-lock-tag{color:#7d5a00!important}.dd-lock-short{font-size:12px;color:#8a7a5c;font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dd-nosub{background:repeating-linear-gradient(45deg,#f4f4f4,#f4f4f4 6px,#ececec 6px,#ececec 12px)!important;color:#999!important}.dd-nosub-tag{font-size:11px;color:#b03a2e;margin-top:2px}
  .dd-nosub.dd-exam{background:repeating-linear-gradient(45deg,#fdecea,#fdecea 6px,#f5d0cc 6px,#f5d0cc 12px)!important;color:#7b241c!important}
  .dd-nosub-tag.dd-exam-tag{color:#922b21;font-weight:bold}
  th.dd-exam-col{background:#fdecea!important;color:#922b21}
  .dd-exam-th{font-size:11px;color:#922b21;font-weight:bold;line-height:1.2}
  .dd-mark-in{background:#e8f5e9;color:#1e7e34}.dd-mark-out{background:#fdecea;color:#b03a2e}.dd-mark-club{background:#eef2ff;color:#3949ab}
  #dd-admin-links{position:fixed;left:50%;transform:translateX(-50%);bottom:12px;z-index:9998;display:flex;gap:8px;flex-wrap:wrap}
  #dd-admin-links a{background:#34495e;color:#fff;padding:6px 10px;border-radius:6px;text-decoration:none;font-size:.85em;box-shadow:0 2px 6px rgba(0,0,0,.2)}
  #dd-merge-hint{display:none;align-items:center;margin:0;border:1px solid #e67e22;background:#fdebd0;color:#9a3b00;font-size:.72em;font-weight:bold;letter-spacing:.02em;padding:3px 12px;border-radius:14px;cursor:pointer;font-family:inherit;line-height:1.35;box-shadow:0 1px 0 rgba(230,126,34,.2)}
  #dd-merge-hint:hover{background:#f5cba7;color:#7b2e00}
  #dd-merge-bar{position:sticky;top:0;z-index:50;background:#fff7ec;border:2px solid #e67e22;border-radius:8px;padding:10px 14px;margin:0 0 16px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;box-shadow:0 2px 8px rgba(0,0,0,.08)}
  .dd-merge-title{font-weight:bold;color:#a04000}
  .dd-merge-actions{display:flex;gap:8px;align-items:center}
  #dd-merge-msg{font-weight:bold;white-space:pre-line}
  #dd-merge-go{background:#27ae60;color:#fff;border:0;border-radius:6px;padding:7px 16px;font-weight:bold;cursor:pointer} #dd-merge-go:disabled{background:#bdc3c7;cursor:not-allowed}
  #dd-merge-exit{background:#7f8c8d;color:#fff;border:0;border-radius:6px;padding:7px 12px;cursor:pointer}
  .dd-merge-head{margin:14px 0 6px;padding:6px 10px;background:#fdebd0;border-left:5px solid #e67e22;border-radius:4px;color:#6e2c00}
  .dd-merge-none{padding:30px;text-align:center;color:#7f8c8d}
  .dd-merge-card{position:relative;padding-left:52px !important}
  .dd-merge-chk{position:absolute;left:12px;top:50%;transform:translateY(-50%);cursor:pointer}
  .dd-merge-chk input{width:22px;height:22px;cursor:pointer;accent-color:#e67e22}
  /* 審核卡片上的編輯按鈕、已修改標記與縮小版雙課表編輯彈窗 */
  .card-header{align-items:center!important}
  .dd-card-head-left,.dd-card-head-right{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
  body.dd-audit-compact .container{max-width:1000px}
  body.dd-audit-compact .card{padding:12px 14px;margin-bottom:12px}
  body.dd-audit-compact .card-header{display:flex;justify-content:space-between;align-items:center;gap:8px 12px;flex-wrap:wrap;margin-bottom:8px;padding-bottom:6px}
  body.dd-audit-compact .dd-card-head-left{flex:1 1 auto;min-width:0;align-items:center;gap:6px 10px}
  body.dd-audit-compact .dd-card-head-right{margin-left:auto;flex:0 0 auto}
  body.dd-audit-compact .dd-card-time{font-size:.85em}
  body.dd-audit-compact .dd-card-count{font-weight:bold;white-space:nowrap}
  body.dd-audit-compact .dd-card-applicant{font-size:1em}
  body.dd-audit-compact .batch-table{margin-bottom:8px;font-size:.9em}
  body.dd-audit-compact .batch-table th,body.dd-audit-compact .batch-table td{padding:4px 6px}
  body.dd-audit-compact .radio-group{flex-wrap:wrap;gap:8px 12px}
  body.dd-audit-compact .radio-group .dd-fund-label{font-size:.8em;color:#7f8c8d;margin:0;white-space:nowrap}
  body.dd-audit-compact .control-panel{padding-top:8px}
  body.dd-audit-compact .audit-action-row{display:flex;justify-content:space-between;align-items:center;gap:8px 14px;flex-wrap:wrap}
  body.dd-audit-compact .audit-decision-row{margin:0;flex:0 1 auto;gap:10px}
  body.dd-audit-compact .current-status-text{font-size:1em;flex:0 1 auto}
  body.dd-audit-compact .action-buttons-row{margin:0;margin-top:0;padding:6px 8px;flex:1 1 auto;justify-content:flex-end;min-width:0}
  body.dd-audit-compact .audit-action-row .action-label{display:none}
  body.dd-audit-compact .btn{padding:5px 10px;font-size:.85em}
  body.dd-audit-compact .swap-container{padding:8px 10px;margin-bottom:8px}
  body.dd-audit-compact .teacher-title{margin-bottom:4px}
  body.dd-audit-compact .teacher-link{padding:4px 12px;font-size:1em}
  body.dd-audit-compact .detail-row{margin-top:4px;font-size:.9em;line-height:1.35}
  body.dd-audit-compact .swap-icon{font-size:1.5em;margin:0 10px}
  body.dd-audit-compact .meta-info{padding:6px 8px;margin-bottom:8px}
  @media (max-width:900px){
    body.dd-audit-compact .audit-action-row{align-items:stretch}
    body.dd-audit-compact .action-buttons-row{justify-content:flex-start}
    body.dd-audit-compact .audit-decision-row{width:100%;justify-content:space-between}
  }
  html[data-dd-theme="glass"] body.dd-audit-compact .action-buttons-row{padding:6px 10px;border-radius:10px}
  /* 僅代課審核略為加大上下行距；調課審核維持原壓扁版 */
  body.dd-audit-compact.dd-audit-sub .card{padding:16px 16px;margin-bottom:14px}
  body.dd-audit-compact.dd-audit-sub .card-header{gap:10px 12px;margin-bottom:12px;padding-bottom:10px}
  body.dd-audit-compact.dd-audit-sub .batch-table{margin-bottom:12px}
  body.dd-audit-compact.dd-audit-sub .batch-table th,body.dd-audit-compact.dd-audit-sub .batch-table td{padding:8px 8px}
  body.dd-audit-compact.dd-audit-sub .control-panel{padding-top:14px}
  body.dd-audit-compact.dd-audit-sub .action-buttons-row{padding:8px 10px}
  html[data-dd-theme="glass"] body.dd-audit-compact.dd-audit-sub .action-buttons-row{padding:8px 10px;border-radius:10px}
  /* 審核卡片標題列備註標籤：琥珀色、較醒目，但不撐高標題列 */
  .dd-note-chip{
    display:inline-block;
    vertical-align:middle;
    margin-left:10px;
    padding:1px 8px;
    font-size:.92em;
    font-weight:600;
    line-height:1.3;
    color:#78350f;
    background:#fde68a;
    border:1px solid #d97706;
    border-radius:5px;
    max-width:min(42em,100%);
    white-space:nowrap;
    overflow:hidden;
    text-overflow:ellipsis;
  }
  .dd-note-chip-label{font-weight:800;}
  html[data-dd-theme="glass"] .dd-note-chip{
    background-color:#fde68a;
    background-image:linear-gradient(180deg,rgba(254,243,199,.96),rgba(253,230,138,.94));
    border-color:#d97706;
    color:#78350f;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.7);
  }

  /* 審核頁教師課表彈窗：適中視窗、四周留白、格子字放大且不撐滿視窗高度 */
  .dd-name-link{cursor:pointer;color:inherit;text-decoration:none;border:0;border-bottom:1px dashed currentColor;background:none;padding:0;margin:0;font:inherit;font-weight:inherit;line-height:inherit;border-radius:0}
  .dd-name-link:hover,.dd-name-link:focus{color:#0e7a6a;border-bottom-color:#0e7a6a;outline:none}
  .dd-name-link.dd-card-sub:hover,.dd-name-link.dd-card-sub:focus{color:#c0392b;border-bottom-color:#c0392b}
  #schedule-modal.modal-overlay{z-index:20000;align-items:center;justify-content:center;padding:16px}
  #schedule-modal .modal-box{width:85vw!important;max-width:1000px!important;height:auto!important;max-height:90vh!important;display:flex!important;flex-direction:column;overflow:hidden;box-sizing:border-box}
  #schedule-modal .modal-header{padding:10px 18px!important;flex:0 0 auto}
  #schedule-modal .modal-title,#schedule-modal #modal-title-text{font-size:1.12em}
  #schedule-modal .modal-body{padding:16px 20px 20px!important;overflow:hidden!important;max-height:none!important;flex:0 1 auto;min-height:0;display:block;box-sizing:border-box}
  #schedule-modal .schedule-table{width:100%!important;height:auto!important;max-height:none!important;margin:0!important;table-layout:fixed;border-collapse:collapse!important}
  #schedule-modal .schedule-table th{height:32px!important;max-height:32px!important;padding:6px 4px!important;font-size:.95em;line-height:1.2;box-sizing:border-box}
  #schedule-modal .schedule-table td{height:auto!important;min-height:0!important;max-height:none!important;padding:6px 8px!important;font-size:1em;line-height:1;vertical-align:middle!important;box-sizing:border-box}
  #schedule-modal .lunch-row td{height:26px!important;max-height:26px!important;padding:4px 6px!important;letter-spacing:1px;font-size:.95em;line-height:1.2}
  #schedule-modal .cell-course,#schedule-modal .cell-class,#schedule-modal .cell-attr{display:block!important;margin:0;padding:0}
  #schedule-modal .cell-class:empty,#schedule-modal .cell-attr:empty{display:none!important}
  #schedule-modal .cell-course{font-size:1.12em;font-weight:bold;line-height:1.2}
  #schedule-modal .cell-class{font-size:1em;line-height:1.2}
  #schedule-modal .cell-attr{font-size:.85em;line-height:1.15;margin-top:1px;color:#95a5a6}
  html[data-dd-theme="glass"] #schedule-modal .schedule-table{border-collapse:separate!important;border-spacing:4px!important;padding:0!important;border-radius:12px;background:transparent;box-shadow:none}
  html[data-dd-theme="glass"] #schedule-modal .schedule-table th,html[data-dd-theme="glass"] #schedule-modal .schedule-table td{border-radius:8px}
  html[data-dd-theme="glass"] #schedule-modal .schedule-table th{height:32px!important;padding:6px 4px!important}
  html[data-dd-theme="glass"] #schedule-modal .lunch-row td{height:26px!important;padding:4px 6px!important}

  .card-header .serial-tag{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 11px;box-sizing:border-box;line-height:1;vertical-align:middle}
  .dd-card-edit-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;box-sizing:border-box;background:#f0f4f8;color:#2c3e50;border:1px solid #cbd5e1;border-radius:6px;padding:0 11px;font-size:.88em;font-weight:bold;line-height:1;cursor:pointer;font-family:inherit;transition:all .18s}
  .dd-card-edit-btn:hover{background:#e2e8f0;border-color:#94a3b8;transform:translateY(-1px)}
  .dd-edited-card-badge{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;box-sizing:border-box;padding:0 11px;border-radius:999px;background:#f3e8ff;border:1.5px solid #a855f7;color:#6b21a8;font-weight:bold;font-size:.85em;line-height:1;vertical-align:middle}
  .dd-edited-el{background:#f3e8ff!important;border:1.5px solid #a855f7!important;border-radius:8px!important;padding:4px 8px!important;color:#581c87!important;box-shadow:0 2px 8px rgba(147,51,234,.12)!important}
  .dd-edited-td{background:#faf5ff!important;box-shadow:inset 0 0 0 1.5px #c084fc!important;color:#581c87!important}
  .dd-edited-subnote{font-size:.78em;color:#7e22ce;font-weight:bold;margin-top:2px;line-height:1.25}
  .dd-edited-inline{font-size:.85em;color:#7e22ce;font-weight:bold;margin-left:4px}
  .dd-edit-overlay{z-index:99990}
  .dd-edit-modal{background:#f4f6f9;border-radius:16px;max-width:1160px;width:96%;max-height:93vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.28);font-family:'Noto Sans TC',sans-serif;overflow:hidden}
  .dd-edit-head{display:flex;justify-content:space-between;align-items:center;padding:10px 18px;border-bottom:1px solid #e2e8f0;background:#fff;gap:12px}
  .dd-edit-head-left{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .dd-edit-head h3{margin:0;font-size:1.05em;color:#1e293b;display:flex;align-items:center;gap:8px}
  .dd-edit-serial{background:#e2e8f0;color:#334155;padding:1px 8px;border-radius:6px;font-family:monospace;font-size:.9em}
  .dd-edit-legend{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.78em;font-weight:bold}
  .dde-leg{padding:2px 8px;border-radius:999px;border:1px solid transparent}
  .dde-leg-orig{background:#ffedd5;border-color:#fb923c;color:#9a3412}
  .dde-leg-mod{background:#f3e8ff;border-color:#a855f7;color:#6b21a8}
  .dde-leg-prev{background:#f1f5f9;border:1px dashed #64748b;color:#475569}
  .dd-edit-close{border:none;background:transparent;font-size:1.5em;line-height:1;color:#64748b;cursor:pointer;padding:0 4px}
  .dd-edit-close:hover{color:#1e293b}
  .dd-edit-body{padding:10px 14px;overflow-y:auto;flex:1}
  .dd-edit-loading{padding:30px;text-align:center;color:#64748b}
  .dde-item-tabs{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;padding:6px 10px;background:#fff;border:1px solid #e2e8f0;border-radius:10px}
  .dde-tabs-lbl{font-size:.82em;font-weight:bold;color:#475569}
  .dde-item-tab{padding:4px 10px;border-radius:999px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:.82em;font-weight:bold;cursor:pointer;font-family:inherit;transition:all .15s}
  .dde-item-tab.active{background:#2563eb;border-color:#1d4ed8;color:#fff;box-shadow:0 2px 6px rgba(37,99,235,.22)}
  .dde-item-tab.dde-tab-changed{background:#f3e8ff;border-color:#9333ea;color:#6b21a8}
  .dde-item-tab.dde-tab-changed.active{background:#7c3aed;border-color:#6d28d9;color:#fff;box-shadow:0 2px 8px rgba(124,58,237,.3)}
  .dde-split{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}
  @media (max-width:860px){.dde-split{grid-template-columns:1fr}}
  .dde-panel{background:#fff;border-radius:12px;padding:10px 12px;box-shadow:0 2px 8px rgba(0,0,0,.06);border:1px solid #e2e8f0;min-width:0}
  .dde-search-box{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:5px 8px;padding:7px 10px;margin-bottom:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:.86em}
  .dde-ol-title{font-weight:bold;color:#1e293b;white-space:nowrap}
  .dde-ol-lbl{font-weight:bold;color:#475569;white-space:nowrap}
  .dde-sub-hint{font-size:.85em;color:#64748b}
  .dde-ctrl{padding:4px 7px;border:1px solid #cbd5e1;border-radius:6px;font:inherit;font-size:.95em;background:#fff;color:#1e293b;transition:all .16s}
  input[type=date].dde-ctrl{max-width:9.8em}
  .dde-fund-chk{display:inline-flex;align-items:center;gap:3px;font-size:.9em;font-weight:bold;color:#c0392b;background:#fff7ed;border:1px solid #fdba74;padding:3px 7px;border-radius:6px;white-space:nowrap;cursor:pointer}
  /* 修改過的輸入框 / 標籤：醒目紫色高亮 */
  .dde-ctrl.dde-changed,.dde-fund-chk.dde-changed{background:#f3e8ff!important;border:1.5px solid #9333ea!important;color:#581c87!important;font-weight:bold;box-shadow:0 0 0 2px rgba(147,51,234,.18)!important}
  .dde-tt-head{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:5px;flex-wrap:wrap}
  .dde-tt-title{font-weight:bold;font-size:.92em;color:#1e293b}
  .dde-pick-pill{font-size:.78em;font-weight:bold;padding:2px 9px;border-radius:999px;background:#ffedd5;border:1px solid #fb923c;color:#9a3412}
  .dde-pick-pill.dde-pill-changed{background:#f3e8ff;border-color:#9333ea;color:#6b21a8;box-shadow:0 2px 6px rgba(147,51,234,.16)}
  /* 縮小版 5x8 課表 */
  .dde-tt{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}
  .dde-tt th{background:#2c3e50;color:#fff;height:30px;padding:2px;font-size:.86em;line-height:1.15;text-align:center}
  .dde-tt th.current-day-header{background:#3498db}
  .dde-tt th.period-col,.dde-tt td.period-col{width:34px}
  .dde-tt td{height:42px!important;max-height:42px;padding:1px 2px!important;border:1px solid #cbd5e1;text-align:center;vertical-align:middle;box-sizing:border-box;overflow:hidden;cursor:pointer;position:relative}
  .dde-tt tr.lunch-row td{height:22px!important;max-height:22px;font-size:.82em;letter-spacing:2px;background:#dff9fb;color:#475569;font-weight:bold;cursor:default}
  .dde-tt .dd-cell-inner{height:38px;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:100%}
  .dde-tt .course-name{font-size:.92em;line-height:1.1;margin:0!important;font-weight:bold}
  .dde-tt .class-name{font-size:.78em;padding:0 5px;line-height:1.25;border-radius:5px;display:inline-block}
  .dde-tt .dd-cell-note,.dde-tt .dd-nosub-tag{font-size:9.5px!important;line-height:11px!important;padding:0 2px!important}
  .dde-tt td.highlight-day{background:#f8fbff;box-shadow:inset 0 0 0 1.5px rgba(59,130,246,.32)}
  .dde-tt td.mirror-cell{border:2px dashed #3b82f6!important;background:rgba(219,234,254,.55)!important}
  /* 隱藏格子下方原本的勾勾或鉛筆圖示，統一使用左上角「原」与「修」徽章 */
  .dde-tt td.selected-cell::after,.dde-tt td.selected-cell.dde-cell-changed::after{content:none!important;display:none!important}
  /* 課表格子：原始節次（一開始即顯示左上角「原」；若點選了其他節次，原位保留虛線框與左上角「原」） */
  .dde-tt td.dde-orig-cell{border:1.5px dashed #ea580c!important;background:rgba(255,237,213,.55)!important}
  .dde-tt td.dde-orig-cell::before{content:'原';position:absolute;top:2px;left:3px;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;font-size:9.5px;font-weight:900;line-height:14px;padding:0 4px;border-radius:4px;z-index:5;pointer-events:none;box-shadow:0 1px 4px rgba(234,88,12,.32)}
  /* 課表格子：目前選取格（尚未修改時：暖橘色高亮框 + 左上角「原」） */
  .dde-tt td.selected-cell{background:linear-gradient(145deg,#fff7ed,#ffedd5)!important;border:2px solid #ea580c!important;box-shadow:inset 0 0 0 1.5px #f97316,0 0 0 2px rgba(249,115,22,.22),0 4px 12px rgba(234,88,12,.22)!important}
  .dde-tt td.selected-cell .course-name{color:#9a3412!important;font-weight:900!important}
  .dde-tt td.selected-cell .class-name{background:#ea580c!important;border-color:#c2410c!important;color:#fff!important;font-weight:800!important}
  /* 課表格子：同批其他堂課 */
  .dde-tt td.dde-batch-other{box-shadow:inset 0 0 0 2px #f59e0b!important;background:rgba(254,243,199,.55)!important}
  /* 課表格子：修改後的新選取格（鮮明紫羅蘭色 + 左上角「修」比照「原」顯示） */
  .dde-tt td.selected-cell.dde-cell-changed{background:linear-gradient(145deg,#f3e8ff,#e9d5ff)!important;border:2px solid #7c3aed!important;box-shadow:inset 0 0 0 1.5px #9333ea,0 0 0 2px rgba(124,58,237,.24),0 6px 14px rgba(124,58,237,.25)!important}
  .dde-tt td.selected-cell.dde-cell-changed::before{content:'修';position:absolute;top:2px;left:3px;background:linear-gradient(135deg,#9333ea,#7c3aed);color:#fff;font-size:9.5px;font-weight:900;line-height:14px;padding:0 4px;border-radius:4px;z-index:5;pointer-events:none;box-shadow:0 1px 4px rgba(109,40,217,.38)}
  .dde-tt td.selected-cell.dde-cell-changed .course-name{color:#4c1d95!important;font-weight:900!important}
  .dde-tt td.selected-cell.dde-cell-changed .class-name{background:#7c3aed!important;border-color:#6d28d9!important;color:#fff!important}
  .dde-tt td.mirror-cell.dde-mirror-changed{background:rgba(243,232,255,.78)!important;border:2px dashed #7c3aed!important;outline-color:#7c3aed!important}
  .dde-remarks-bar{display:flex;align-items:center;gap:8px;margin-top:9px;padding:7px 12px;background:#fff;border:1px solid #e2e8f0;border-radius:10px;font-size:.88em}
  .dde-remarks-bar.dde-bar-changed{background:#faf5ff;border-color:#a855f7}
  .dde-remarks-bar label{font-weight:bold;color:#334155;white-space:nowrap}
  .dde-remarks-bar input{flex:1}
  .dde-diff-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 16px;background:#faf5ff;border-top:1.5px solid #c084fc;font-size:.83em}
  .dde-diff-title{font-weight:bold;color:#6b21a8;white-space:nowrap}
  .dde-diff-chip{background:#fff;border:1px solid #d8b4fe;border-radius:999px;padding:2px 10px;color:#4c1d95;box-shadow:0 1px 4px rgba(147,51,234,.1)}
  .dd-edit-log-box{padding:8px 18px;border-top:1px solid #e2e8f0;background:#f8fafc;max-height:150px;overflow-y:auto}
  .dde-log-title{font-weight:bold;font-size:.84em;color:#334155;margin-bottom:5px}
  .dde-log-scroll{overflow-x:auto}
  .dde-log-table{width:100%;border-collapse:collapse;font-size:.8em}
  .dde-log-table th,.dde-log-table td{padding:4px 6px;border-bottom:1px solid #e2e8f0;text-align:left}
  .dde-log-table th{background:#eef2f7;color:#475569}
  .dde-old{color:#94a3b8;text-decoration:line-through}
  .dde-new{color:#7c3aed;font-weight:bold}
  .dde-err{color:#dc2626;font-weight:bold;padding:10px}
  .dd-edit-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 18px;border-top:1px solid #e2e8f0;background:#fff}
  .dde-log-btn{background:#f8fafc;color:#475569;border:1px solid #cbd5e1;border-radius:8px;padding:5px 11px;font-size:.84em;font-weight:bold;cursor:pointer;font-family:inherit}
  .dde-log-btn:hover{background:#f1f5f9;color:#1e293b}
  .dde-msg{font-size:.86em;font-weight:bold;flex:1;text-align:right}
  .dde-msg.ok{color:#059669} .dde-msg.err{color:#dc2626}
  .dde-foot-btns{display:flex;gap:8px;align-items:center}
  .dde-cancel{background:#fff;color:#475569;border:1px solid #cbd5e1;border-radius:8px;padding:6px 14px;font-weight:bold;cursor:pointer;font-family:inherit}
  .dde-save{background:#2563eb;color:#fff;border:1px solid #1d4ed8;border-radius:8px;padding:6px 16px;font-weight:bold;cursor:pointer;font-family:inherit}
  .dde-save:disabled{background:#94a3b8;border-color:#94a3b8;cursor:not-allowed}
  /* 查詢系統頂部：個人週課表（含已核准調代課、申請中待審核、班會/社團、上一週/下一週/跳至日期） */
  .dd-qtt-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px 18px;margin-bottom:20px;box-shadow:0 2px 10px rgba(0,0,0,.05)}
  .dd-admin-tt-box{display:inline-flex;align-items:center;gap:8px;margin-left:12px;flex:0 0 auto;position:relative}
  .dd-admin-tt-toggle{padding:6px 12px!important;height:auto!important;background:#f1f5f9;color:#1e293b;border:1px solid #cbd5e1;font-size:.9em}
  .dd-admin-tt-toggle.is-on{background:#e0e7ff;border-color:#a5b4fc;color:#3730a3}
  .dd-admin-tt-pick .autocomplete-wrapper{position:relative;width:11.5em;display:inline-block}
  .dd-admin-tt-pick input{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;font-family:inherit}
  .dd-admin-tt-pick .suggestions-list{position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid #cbd5e1;border-radius:0 0 8px 8px;max-height:240px;overflow:auto;z-index:40;display:none;box-shadow:0 6px 16px rgba(15,23,42,.12)}
  .dd-admin-tt-pick .suggestions-list div{padding:8px 10px;cursor:pointer}
  .dd-admin-tt-pick .suggestions-list div:hover{background:#eef2ff}
  /* 總表教師課表蓋版：本頁沒有 .modal-overlay 結構樣式，需在此補齊，否則會落到頁面最下方 */
  #dd-admin-tt-modal.modal-overlay{position:fixed;inset:0;width:100%;height:100%;background:rgba(0,0,0,.55);z-index:20000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
  #dd-admin-tt-modal .dd-admin-tt-modal-box{width:85vw;max-width:1000px;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;background:#fff;border-radius:12px;box-shadow:0 10px 40px rgba(15,23,42,.28)}
  #dd-admin-tt-modal .modal-header{padding:10px 18px;flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;background:#2c3e50;color:#fff}
  #dd-admin-tt-modal .modal-title{font-size:1.12em;font-weight:bold;color:inherit}
  #dd-admin-tt-modal .modal-close{cursor:pointer;font-size:1.5em;color:#ccc;line-height:1;padding:0 4px}
  #dd-admin-tt-modal .modal-close:hover{color:#fff}
  #dd-admin-tt-modal .modal-body{padding:8px 16px 16px;overflow:auto;flex:1 1 auto;min-height:0}
  #dd-admin-tt-modal .dd-qtt-card{margin:0;box-shadow:none;border:none;padding:8px 0 0}
  html[data-dd-theme="glass"] #dd-admin-tt-modal .dd-admin-tt-modal-box{background:linear-gradient(160deg,rgba(255,255,255,.86),rgba(239,246,255,.7));backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
  html[data-dd-theme="glass"] #dd-admin-tt-modal .modal-header{background:linear-gradient(135deg,rgba(239,246,255,.90),rgba(219,234,254,.82));color:#1e3a8a;border-bottom:1px solid rgba(147,197,253,.45);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
  html[data-dd-theme="glass"] #dd-admin-tt-modal .modal-close{color:#475569}
  html[data-dd-theme="glass"] #dd-admin-tt-modal .modal-close:hover{color:#1e3a8a}
  .dd-query-tt-link{cursor:pointer;color:inherit;text-decoration:inherit;background:none;border:0;padding:0;margin:0;font:inherit;font-weight:inherit;line-height:inherit;border-radius:0}
  .dd-query-tt-link:hover,.dd-query-tt-link:focus{text-decoration:underline;text-underline-offset:2px;outline:none}

  .dd-qtt-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px dashed #cbd5e1}
  .dd-qtt-title-group{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .dd-qtt-title{margin:0;font-size:1.12em;color:#1e293b;display:inline-flex;align-items:center;gap:6px}
  .dd-qtt-range{font-size:.9em;font-weight:bold;color:#334155;background:#f1f5f9;border:1px solid #cbd5e1;padding:3px 11px;border-radius:999px}
  .dd-qtt-wkbadge{font-size:.84em;font-weight:bold;padding:3px 11px;border-radius:999px;background:#eff6ff;border:1px solid #93c5fd;color:#1d4ed8}
  .dd-qtt-wkbadge.wk-club{background:#fff7ed;border-color:#fdba74;color:#c2410c}
  .dd-qtt-ctrls{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .dd-qtt-btn{padding:6px 12px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;color:#1e293b;font-weight:bold;font-size:.86em;cursor:pointer;font-family:inherit;transition:all .16s;white-space:nowrap}
  .dd-qtt-btn:hover{background:#e2e8f0;border-color:#94a3b8}
  .dd-qtt-btn-today{background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}
  .dd-qtt-btn-today:hover{background:#dbeafe;border-color:#60a5fa}
  .dd-qtt-date-lbl{display:inline-flex;align-items:center;gap:5px;font-size:.86em;font-weight:bold;color:#475569;margin-left:4px;white-space:nowrap}
  input[type=date].dd-qtt-date{padding:5px 8px;border:1px solid #cbd5e1;border-radius:8px;font-size:.95em;font-family:inherit;width:9.8em;box-sizing:border-box}
  .dd-qtt-legend{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0;font-size:.8em;font-weight:bold}
  .dd-qtt-leg{padding:2px 10px;border-radius:999px;border:1px solid transparent}
  .dd-qtt-leg-in{background:#dcfce7;border-color:#86efac;color:#166534}
  .dd-qtt-leg-out{background:#fee2e2;border-color:#fca5a5;color:#991b1b}
  .dd-qtt-leg-pend{background:#ffedd5;border-color:#fdba74;color:#9a3412}
  .dd-qtt-mode{display:inline-flex;align-items:stretch;border:1px solid #cbd5e1;border-radius:999px;overflow:hidden;margin:0 0 10px;background:#f8fafc;flex:0 0 auto}
  .dd-qtt-mode-btn{border:0;background:transparent;padding:6px 16px;font:inherit;font-weight:700;font-size:.9em;cursor:pointer;color:#475569;line-height:1.2;white-space:nowrap}
  .dd-qtt-mode-btn:hover{background:#e2e8f0}
  .dd-qtt-mode-btn.is-on{background:#1d4ed8;color:#fff}
  .dd-qtt-mode-btn.is-on:hover{background:#1e40af;color:#fff}
  .dd-qtt-mode-btn:focus{outline:2px solid #93c5fd;outline-offset:-2px}
  .dd-qtt-card.dd-qtt-mode-raw .dd-qtt-leg-in,
  .dd-qtt-card.dd-qtt-mode-raw .dd-qtt-leg-out,
  .dd-qtt-card.dd-qtt-mode-raw .dd-qtt-leg-pend{opacity:.38;filter:grayscale(1);pointer-events:none}
  html[data-dd-theme="glass"] .dd-qtt-mode{background:rgba(255,255,255,.55);border-color:rgba(147,197,253,.55);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
  html[data-dd-theme="glass"] .dd-qtt-mode-btn{color:#1e3a8a}
  html[data-dd-theme="glass"] .dd-qtt-mode-btn:hover{background:rgba(219,234,254,.7)}
  html[data-dd-theme="glass"] .dd-qtt-mode-btn.is-on{background:linear-gradient(135deg,rgba(37,99,235,.92),rgba(29,78,216,.88));color:#fff}
  html[data-dd-theme="glass"] .dd-qtt-mode-btn.is-on:hover{background:linear-gradient(135deg,rgba(29,78,216,.96),rgba(30,64,175,.92));color:#fff}
  .dd-qtt-leg-club{background:#e0e7ff;border-color:#a5b4fc;color:#3730a3}
  .dd-qtt-table-wrap{overflow-x:auto;position:relative}
  .dd-qtt-table{width:100%;min-width:680px;border-collapse:collapse;table-layout:fixed;font-size:13px}
  .dd-qtt-table th{background:#2c3e50;color:#fff;height:38px;padding:4px;font-size:.92em;line-height:1.25;text-align:center}
  .dd-qtt-table th.current-day-header{background:#3498db}
  .dd-qtt-table th.period-col,.dd-qtt-table td.period-col{width:44px;font-weight:bold}
  .dd-qtt-table td{height:58px;padding:4px 5px;border:1px solid #cbd5e1;text-align:center;vertical-align:middle;box-sizing:border-box;position:relative}
  .dd-qtt-table tr.lunch-row td{height:26px;font-size:.85em;letter-spacing:3px;background:#dff9fb;color:#475569;font-weight:bold}
  .dd-qtt-table td.highlight-day{background:#f8fbff;box-shadow:inset 0 0 0 1.5px rgba(59,130,246,.32)}
  .dd-qtt-table .course-name{font-weight:800;font-size:.96em;color:#1e293b;line-height:1.2;margin:0}
  .dd-qtt-table .course-attr{font-size:.82em;color:#d97706;font-weight:700;margin-left:2px}
  .dd-qtt-table .class-name{display:inline-block;margin-top:2px;padding:1px 7px;border-radius:6px;background:#eff6ff;border:1px solid #bfdbfe;color:#1d4ed8;font-size:.82em;font-weight:700;line-height:1.25}
  .dd-qtt-table .empty-hint{color:#cbd5e1}
  .dd-qtt-table td.dd-qtt-in{background:linear-gradient(145deg,#ecfdf5,#d1fae5)!important;border:1.5px solid #10b981!important;box-shadow:inset 0 0 0 1px rgba(16,185,129,.25)}
  .dd-qtt-table td.dd-qtt-in .course-name{color:#065f46!important}
  .dd-qtt-table td.dd-qtt-in .class-name{background:#10b981!important;border-color:#059669!important;color:#fff!important}
  .dd-qtt-table td.dd-qtt-out{background:repeating-linear-gradient(45deg,#fff1f2,#fff1f2 6px,#ffe4e6 6px,#ffe4e6 12px)!important;border:1.5px dashed #f43f5e!important}
  .dd-qtt-orig{font-size:.82em;color:#94a3b8;text-decoration:line-through;font-weight:bold;line-height:1.2}
  .dd-qtt-table td.dd-qtt-pend{background:linear-gradient(145deg,#fff7ed,#ffedd5)!important;border:2px solid #f97316!important;box-shadow:inset 0 0 0 1px rgba(249,115,22,.3),0 3px 10px rgba(234,88,12,.14)!important}
  .dd-qtt-pend-course{font-size:.84em;color:#9a3412;line-height:1.2;margin-top:1px}
  .dd-qtt-badge{display:inline-block;margin-top:2px;padding:1px 6px;border-radius:5px;font-size:.75em;font-weight:bold;line-height:1.3;max-width:100%;white-space:normal;word-break:break-word}
  .dd-qtt-badge-in{background:#d1fae5;color:#065f46;border:1px solid #6ee7b7}
  .dd-qtt-badge-out{background:#ffe4e6;color:#9f1239;border:1px solid #fda4af}
  .dd-qtt-badge-pend{background:#ffedd5;color:#9a3412;border:1px solid #fdba74}
  .dd-qtt-badge-club{background:#e0e7ff;color:#3730a3;border:1px solid #c7d2fe}
  .dd-qtt-badge-exam{background:#fee2e2;color:#991b1b;border:1px solid #fca5a5}
  .dd-qtt-btn-print{background:#7c3aed;border-color:#6d28d9;color:#fff}
  .dd-qtt-btn-print:hover{background:#6d28d9;border-color:#5b21b6;color:#fff}
  html[data-dd-theme="glass"] .dd-qtt-btn-print{background:linear-gradient(135deg,rgba(124,58,237,.88),rgba(109,40,217,.82))!important;border-color:rgba(255,255,255,.35)!important;color:#fff!important;box-shadow:0 3px 10px rgba(109,40,217,.22)!important}
  html[data-dd-theme="glass"] .dd-qtt-btn-print:hover{background:linear-gradient(135deg,rgba(109,40,217,.96),rgba(91,33,182,.92))!important;color:#fff!important}
  /* A4 直式週課表列印預覽視窗與列印紙張 */
  #dd-qtt-print-modal{position:fixed;inset:0;background:rgba(30,41,59,.92);z-index:2147483647;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;font-family:'Noto Sans TC',sans-serif}
  .dd-qttp-header{flex:0 0 58px;width:100%;background:#1e293b;color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 22px;box-sizing:border-box;border-bottom:1px solid #334155}
  .dd-qttp-header h3{margin:0;font-size:1.15em;display:flex;align-items:center;gap:8px}
  .dd-qttp-actions{display:flex;gap:10px;align-items:center}
  .dd-qttp-actions button{border:none;border-radius:8px;padding:8px 18px;font-weight:bold;font-size:.95em;cursor:pointer;font-family:inherit;color:#fff}
  .dd-qttp-go{background:#7c3aed} .dd-qttp-go:hover{background:#6d28d9}
  .dd-qttp-close{background:#64748b} .dd-qttp-close:hover{background:#475569}
  .dd-qttp-scroll{flex:1;overflow-y:auto;padding:24px 12px;display:flex;justify-content:center;align-items:flex-start}
  .dd-qttp-sheet{width:210mm;min-height:297mm;background:#fff;color:#000;padding:12mm 12mm 10mm;box-sizing:border-box;box-shadow:0 10px 35px rgba(0,0,0,.45);display:flex;flex-direction:column}
  .dd-qttp-title{text-align:center;font-size:20pt;font-weight:900;letter-spacing:2px;margin:0 0 6px;color:#000}
  .dd-qttp-meta{display:flex;justify-content:space-between;align-items:flex-end;font-size:10.5pt;font-weight:bold;color:#222;margin-bottom:8px;padding-bottom:6px;border-bottom:2px solid #000}
  .dd-qttp-table{width:100%;border-collapse:collapse;table-layout:fixed;border:2px solid #000}
  .dd-qttp-table th,.dd-qttp-table td{border:1px solid #333;text-align:center;vertical-align:middle;padding:4px 5px;box-sizing:border-box;color:#000}
  .dd-qttp-table th{background:#f1f5f9!important;font-size:11pt;font-weight:800;height:14mm;line-height:1.25}
  .dd-qttp-table th.p-col,.dd-qttp-table td.p-col{width:13%;background:#f8fafc!important;font-weight:800}
  .dd-qttp-pnum{font-size:12pt;font-weight:900}
  .dd-qttp-ptime{font-size:8pt;color:#444;font-weight:normal;margin-top:2px}
  .dd-qttp-table td.slot-td{height:25.5mm}
  .dd-qttp-table tr.lunch-tr td{height:9mm;background:#f8fafc!important;font-weight:bold;letter-spacing:4px;font-size:10.5pt}
  .dd-qttp-course{font-size:12pt;font-weight:900;line-height:1.2;color:#000}
  .dd-qttp-attr{font-size:9pt;font-weight:bold;color:#444;margin-left:2px}
  .dd-qttp-cls{font-size:10.5pt;font-weight:800;color:#1e3a8a;margin-top:2px}
  .dd-qttp-orig{font-size:9pt;color:#666;text-decoration:line-through;margin-bottom:2px}
  .dd-qttp-note{display:inline-block;margin-top:3px;padding:1.5px 5px;border-radius:4px;font-size:8.2pt;font-weight:bold;line-height:1.25;word-break:break-word}
  .dd-qttp-note-in{background:#dcfce7!important;border:1px solid #16a34a!important;color:#14532d!important}
  .dd-qttp-note-out{background:#ffe4e6!important;border:1px solid #e11d48!important;color:#881337!important}
  .dd-qttp-note-pend{background:#ffedd5!important;border:1px dashed #ea580c!important;color:#7c2d12!important}
  .dd-qttp-note-club{background:#e0e7ff!important;border:1px solid #4f46e5!important;color:#1e1b4b!important}
  .dd-qttp-foot{margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:9pt;color:#333;font-weight:bold}
  /* 通知單：預設只顯示／列印班級＋教務處留存聯；切換對象才顯示老師聯。
     選擇器必須比各頁 @media print 的 .print-sheet { display:block !important } 更具體，
     否則確認列印會把畫面上已隱藏的老師聯一併印出。 */
  .print-sheet.dd-sheet-teacher{display:none !important}
  body.dd-print-teacher .print-sheet.dd-sheet-teacher{display:block !important}
  body.dd-print-teacher .print-sheet.dd-sheet-default{display:none !important}
  body:not(.dd-print-teacher) .print-sheet.dd-sheet-default:has(+ .print-sheet.dd-sheet-teacher){page-break-after:auto !important;break-after:auto !important}
  .print-sheet table,.print-sheet th,.print-sheet td,.print-sheet td div{text-align:center !important}
  @media print{
    .print-sheet.dd-sheet-teacher{display:none !important}
    body.dd-print-teacher .print-sheet.dd-sheet-teacher{display:block !important}
    body.dd-print-teacher .print-sheet.dd-sheet-default{display:none !important}
    body:not(.dd-print-teacher) .print-sheet.dd-sheet-default:has(+ .print-sheet.dd-sheet-teacher){page-break-after:auto !important;break-after:auto !important}
    #print-preview-box,.a4-preview-container,.print-content-wrapper{
      width:100% !important;margin-left:auto !important;margin-right:auto !important;
      display:flex !important;flex-direction:column !important;align-items:center !important;
    }
    .print-sheet{margin-left:auto !important;margin-right:auto !important}
    .print-sheet table,.print-sheet th,.print-sheet td,.print-sheet td div{text-align:center !important}
  }`;
  document.head.appendChild(css);
  // ------------------------------------------------------------------ [修正] 調課/代課/批量代課：每一邊的標題列排成一行
  //   [標題] [教師姓名（窄）] [日期：…（代課左邊另有假別）] [⚠ 跨週調課]；兩邊高度相同、窄螢幕自動換行。
  function mountOneLineHeaders() {
    if (!['swap', 'sub', 'batch_sub'].includes(page) || document.querySelector('.dd-oneline')) return;
    const boxes = ['A', 'B'].map(k => { const p = document.getElementById('panel-' + k); return p && p.querySelector('.search-box'); }).filter(Boolean);
    if (boxes.length !== 2) return;
    boxes.forEach((box, i) => {
      const side = i ? 'B' : 'A';
      box.classList.add('dd-oneline');
      const title = box.querySelector(':scope > label'), teacher = box.querySelector(':scope > .input-group'),
        date = box.querySelector(':scope > .date-group, :scope > .leave-row'), err = box.querySelector(':scope > .error');
      if (title) {
        title.classList.add('dd-ol-title');
        const raw = (title.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^請假教師\s*\(原授課\)$/.test(raw)) {
          title.innerHTML = '請假教師<span class="dd-ol-sub">(原授課)</span>';
          title.classList.add('dd-ol-stack');
        }
      }
      if (date && date.style.visibility === 'hidden') date.classList.add('dd-ol-hide');   // 代課右邊原本用來對齊的隱藏日期列：一行版不需要（高度另外對齊）
      const ti = teacher && teacher.querySelector('input[type=text]'); if (ti && /點擊選擇/.test(ti.placeholder)) ti.placeholder = '選擇教師';
      let row = box.querySelector(':scope > .dd-ol-row');
      if (!row) { row = document.createElement('div'); row.className = 'dd-ol-row'; box.insertBefore(row, box.firstChild); }
      [title, teacher, date].filter(Boolean).forEach(el => row.appendChild(el));   // 順序：標題 → 教師 → 日期
      if (page === 'swap') {
        let bd = row.querySelector('.dd-xweek');
        if (!bd) { bd = document.createElement('span'); bd.className = 'dd-xweek'; bd.id = 'dd-xweek-' + side; bd.textContent = '⚠ 跨週調課'; bd.title = '兩邊日期不在同一週（週一～週日）；只是提醒，仍可送出'; }
        row.appendChild(bd);
      }
      if (err) box.appendChild(err);
      [...box.children].forEach(c => {   // 其他元素：原本為了對齊的隱藏佔位 → 不顯示；提示文字 → 自己一整行
        if ([title, teacher, date, err].includes(c) || c.classList.contains('dd-xweek')) return;
        if (c.style.visibility === 'hidden') c.classList.add('dd-ol-hide'); else c.classList.add('dd-ol-full');
      });
    });
    const eq = () => { boxes.forEach(b => { b.style.minHeight = ''; }); const h = Math.max(...boxes.map(b => b.offsetHeight)); boxes.forEach(b => { b.style.minHeight = h + 'px'; }); };
    eq(); window.addEventListener('resize', eq); setInterval(eq, 700);
    if (page === 'swap') {
      const a = $('#date-A'), b = $('#date-B');
      const upd = () => { const x = a.value && b.value && weekKey(a.value) !== weekKey(b.value); document.querySelectorAll('.dd-xweek').forEach(e => e.classList.toggle('on', !!x)); };
      [a, b].forEach(el => { el.addEventListener('change', upd); el.addEventListener('input', upd); });
      upd(); setInterval(upd, 500);   // 程式改日期（例如智慧小幫手帶入）也會更新
    }
  }

  // ------------------------------------------------------------------ 送出成功後：撤回申請（同一套 cancelApplication，僅未審核可撤）
  const SUBMIT_BTN_TEXT_ = { swap: '送出申請', sub: '送出代課申請', batch_sub: '送出批量申請' };
  function hideWithdraw() { const b = $('#dd-withdraw'); if (b) b.style.display = 'none'; }
  function parseSubmitSerial_(msg) {
    const m = String(msg || '');
    const batch = m.match(/主單號：\s*([A-Za-z0-9]+)/); if (batch) return batch[1];
    const one = m.match(/單號：\s*([A-Za-z0-9-]+)/); return one ? one[1] : '';
  }
  function refreshAfterWithdraw_() {
    Object.keys(rendered).forEach(k => { rendered[k] = null; });   // 清快取，下一拍才會重讀鎖定狀態
    const seen = {};
    ['A', 'B'].forEach(side => {
      const d = document.getElementById('date-' + side);
      if (d && d.value && !seen[d.id]) { seen[d.id] = true; d.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  }
  function offerWithdraw(msg) {
    const serial = parseSubmitSerial_(msg);
    if (!serial || !['swap', 'sub', 'batch_sub'].includes(page)) return;
    const bar = document.querySelector('.action-bar'); if (!bar) return;
    let btn = $('#dd-withdraw');
    if (!btn) {
      btn = document.createElement('button'); btn.type = 'button'; btn.id = 'dd-withdraw'; btn.className = 'dd-withdraw-btn';
      btn.textContent = '撤回申請';
      const sub = $('#submit-btn'); if (sub && sub.parentNode) sub.after(btn); else bar.appendChild(btn);
    }
    btn.style.display = ''; btn.disabled = false;
    btn.onclick = function () {
      if (!confirm('確定要撤回單號 ' + serial + ' 的申請嗎？\n此動作無法復原！')) return;
      btn.disabled = true;
      google.script.run.withSuccessHandler(function (res) {
        const msgArea = $('#message-area');
        if (res && res.success) {
          hideWithdraw();
          const text = res.message || '該筆申請已取消。';
          const applyMsg = () => { const m = $('#message-area'); if (m) { m.textContent = text; m.style.color = '#2ecc71'; } };
          const sub = $('#submit-btn');
          if (sub) { sub.disabled = false; sub.textContent = SUBMIT_BTN_TEXT_[page] || '送出申請'; }
          refreshAfterWithdraw_();
          applyMsg();
          [300, 800, 1600].forEach(ms => setTimeout(applyMsg, ms));   // 重畫課表時 updateStatus 可能覆寫訊息，再寫回去
        } else {
          btn.disabled = false;
          const m = (res && res.message) || '取消失敗';
          alert(/審核|未審核|教學組/.test(m) ? '此申請已經審核，無法撤回，請洽教學組。' : m);
        }
      }).withFailureHandler(function (err) {
        btn.disabled = false;
        const m = (err && err.message) || String(err || '系統錯誤');
        alert(/審核|未審核|教學組/.test(m) ? '此申請已經審核，無法撤回，請洽教學組。' : m);
      }).cancelApplication(String(serial));
    };
  }

  // ------------------------------------------------------------------ 單筆代課 ⇄ 批量代課：切換時帶過表單欄位（不帶已選的課）
  //  兩頁是分開的 HTML，直接開連結會整頁重載、日期/假別/老師都被重設。切換前把欄位寫到
  //  sessionStorage + localStorage（file:// 各頁共用同一份本機儲存）以及網址 hash；抵達後覆寫自動帶入的登入者／空白日期。
  const SWITCH_KEY_ = 'DAIDIAO.s2.subSwitch', SWITCH_TTL_ = 120000;
  function switchStore_() {
    const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; } };
    const get = (st) => { try { return parse(st.getItem(SWITCH_KEY_)); } catch (e) { return null; } };
    return {
      write(d) {
        const s = JSON.stringify(d);
        try { sessionStorage.setItem(SWITCH_KEY_, s); } catch (e) {}
        try { localStorage.setItem(SWITCH_KEY_, s); } catch (e) {}
      },
      read() {
        let d = null;
        const h = (location.hash || '').match(/^#ddsub=(.*)$/);
        if (h) d = parse(decodeURIComponent(h[1]));
        if (!d) d = get(sessionStorage) || get(localStorage);
        if (!d || !d.at || (Date.now() - d.at) > SWITCH_TTL_ || d.from === page) return null;
        return d;
      },
      clear() {
        try { sessionStorage.removeItem(SWITCH_KEY_); } catch (e) {}
        try { localStorage.removeItem(SWITCH_KEY_); } catch (e) {}
        if (/^#ddsub=/.test(location.hash || '')) {
          try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
        }
      }
    };
  }
  function collectSubForm_() {
    const leave = $('#leave-type'), fund = $('#dd-fund-public'), other = $('#leave-type-other');
    return {
      from: page, at: Date.now(),
      teacherA: teacherName('A') || (($('#input-A') || {}).value || '').trim(),
      teacherB: (($('#input-B') || {}).value || '').trim(),
      date: (($('#date-A') || {}).value || '').trim(),
      leaveType: leave ? leave.value : '',
      leaveOther: other ? other.value.trim() : '',
      fundPublic: !!(fund && fund.checked && leave && leave.value === '公假')
    };
  }
  function applySubForm_(d) {
    const a = $('#input-A'), b = $('#input-B'), date = $('#date-A'), leave = $('#leave-type'), other = $('#leave-type-other');
    if (a) a.value = d.teacherA || '';
    if (b) b.value = d.teacherB || '';
    if (date) {
      date.value = d.date || '';
      date.dispatchEvent(new Event('input', { bubbles: true }));
      date.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (leave) {
      if (d.leaveType) leave.value = d.leaveType;
      leave.dispatchEvent(new Event('change', { bubbles: true }));
      if (leave.value === 'other' && other) { other.style.display = 'block'; other.value = d.leaveOther || ''; }
    }
    const fund = $('#dd-fund-public');
    if (fund) fund.checked = !!(d.fundPublic && leave && leave.value === '公假');
    if (typeof searchSchedule === 'function') {   // 重讀課表，鎖定／社團註記會依新日期重新計算；不恢復已選的課
      if (a && a.value.trim()) searchSchedule('A');
      if (b && b.value.trim()) searchSchedule('B');
    }
  }
  function fieldsMatch_(d) {
    const val = (id) => (($(id) || {}).value || '').trim();
    const leave = $('#leave-type'), fund = $('#dd-fund-public');
    if (val('#input-A') !== (d.teacherA || '').trim()) return false;
    if (val('#input-B') !== (d.teacherB || '').trim()) return false;
    if (val('#date-A') !== (d.date || '').trim()) return false;
    if ((d.leaveType || '') && leave && leave.value !== d.leaveType) return false;
    if (d.fundPublic && fund && !fund.checked) return false;
    if (!d.fundPublic && fund && fund.checked) return false;
    return true;
  }
  function mountSubSwitch() {
    if (!['sub', 'batch_sub'].includes(page)) return;
    const st = switchStore_();
    document.querySelectorAll('a.btn-switch-mode').forEach(a => {
      a.addEventListener('click', (e) => {
        const d = collectSubForm_();
        st.write(d);
        e.preventDefault();
        const dest = page === 'sub' ? 'batch_sub.html' : 'sub.html';
        location.href = dest + '#ddsub=' + encodeURIComponent(JSON.stringify(d));
      });
    });
    const draft = st.read();
    if (!draft) return;
    const tryApply = () => {
      const leave = $('#leave-type');
      if (!leave || leave.options.length < 2) return false;
      if (draft.leaveType && draft.leaveType !== 'other' && draft.leaveType !== '' && ![...leave.options].some(o => o.value === draft.leaveType)) return false;
      applySubForm_(draft);
      return fieldsMatch_(draft);
    };
    const start = Date.now();
    const tick = () => {
      if (tryApply()) { st.clear(); return; }
      if (Date.now() - start > 2500) { tryApply(); st.clear(); return; }
      setTimeout(tick, 80);
    };
    const prev = window.onload;
    window.onload = function () {
      const r = prev && prev.apply(this, arguments);
      tick();
      return r;
    };
    if (document.readyState === 'complete') tick();
  }


  function mountPrintTargetToggle() {
    const defaultTeacherMode = page === 'query';
    let teacherMode = defaultTeacherMode;
    const apply = () => {
      document.body.classList.toggle('dd-print-teacher', !!teacherMode);
      document.querySelectorAll('#btn-toggle-target, button[onclick*="togglePrintTarget"]').forEach(btn => {
        btn.innerText = teacherMode !== defaultTeacherMode ? '🔄 還原預設' : '🔄 切換對象';
      });
    };
    window.togglePrintTarget = function (btnElement) {
      if (btnElement === null || btnElement === undefined) teacherMode = defaultTeacherMode;
      else if (btnElement === false) teacherMode = false;
      else if (btnElement === true) teacherMode = true;
      else teacherMode = !teacherMode;
      apply();
    };
    apply();
  }
  function mountGlassDatePicker() {
    if (window.__ddGlassCalMounted) return;
    window.__ddGlassCalMounted = true;
    const isGlass = () => document.documentElement.getAttribute('data-dd-theme') === 'glass';
    let cal = null, activeInp = null, viewY = 0, viewM = 0;

    function ensureCal() {
      if (cal) return cal;
      cal = document.createElement('div');
      cal.id = 'dd-glass-cal';
      cal.className = 'dd-glass-cal';
      cal.setAttribute('role', 'dialog');
      cal.setAttribute('aria-label', '選擇日期');
      cal.style.display = 'none';
      cal.innerHTML = `
        <div class="dd-cal-head">
          <div class="dd-cal-ym">
            <select class="dd-cal-yr" aria-label="年份"></select>
            <select class="dd-cal-mo" aria-label="月份"></select>
          </div>
          <div class="dd-cal-nav">
            <button type="button" class="dd-cal-prev" aria-label="上個月">◀</button>
            <button type="button" class="dd-cal-next" aria-label="下個月">▶</button>
          </div>
        </div>
        <div class="dd-cal-wk"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
        <div class="dd-cal-grid"></div>
        <div class="dd-cal-foot">
          <button type="button" class="dd-cal-clear">清除</button>
          <button type="button" class="dd-cal-today">今天</button>
        </div>`;
      document.body.appendChild(cal);

      const yr = $('.dd-cal-yr', cal), mo = $('.dd-cal-mo', cal);
      yr.onchange = () => { viewY = +yr.value; renderCal(); };
      mo.onchange = () => { viewM = +mo.value; renderCal(); };
      $('.dd-cal-prev', cal).onclick = () => { viewM--; if (viewM < 0) { viewM = 11; viewY--; } renderCal(); };
      $('.dd-cal-next', cal).onclick = () => { viewM++; if (viewM > 11) { viewM = 0; viewY++; } renderCal(); };
      $('.dd-cal-clear', cal).onclick = () => commitDate('');
      $('.dd-cal-today', cal).onclick = () => commitDate(todayStr());
      return cal;
    }

    function commitDate(val) {
      if (!activeInp) return;
      const target = activeInp;
      target.value = val;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      closeCal();
    }

    function positionCal() {
      if (!cal || !activeInp || cal.style.display === 'none') return;
      const r = activeInp.getBoundingClientRect();
      const cw = cal.offsetWidth || 268, ch = cal.offsetHeight || 306;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - cw - 8));
      const below = r.bottom + 6;
      const top = (below + ch <= window.innerHeight - 8) ? below : Math.max(8, r.top - ch - 6);
      cal.style.left = left + 'px';
      cal.style.top = top + 'px';
    }

    function renderCal() {
      if (!cal || !activeInp) return;
      const yr = $('.dd-cal-yr', cal), mo = $('.dd-cal-mo', cal), grid = $('.dd-cal-grid', cal);
      const curY = new Date().getFullYear();
      const minY = Math.min(curY - 5, viewY), maxY = Math.max(curY + 5, viewY);
      yr.innerHTML = '';
      for (let y = minY; y <= maxY; y++) {
        const o = document.createElement('option'); o.value = y; o.textContent = y + '年'; if (y === viewY) o.selected = true; yr.appendChild(o);
      }
      mo.innerHTML = '';
      for (let m = 0; m < 12; m++) {
        const o = document.createElement('option'); o.value = m; o.textContent = (m + 1) + '月'; if (m === viewM) o.selected = true; mo.appendChild(o);
      }

      const first = new Date(viewY, viewM, 1);
      const startDow = first.getDay();
      const tStr = todayStr();
      const selStr = activeInp.value || '';
      const minStr = activeInp.min || '', maxStr = activeInp.max || '';

      grid.innerHTML = '';
      for (let i = 0; i < 42; i++) {
        const d = new Date(viewY, viewM, 1 - startDow + i);
        const dStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const outMonth = d.getMonth() !== viewM;
        const dow = d.getDay();
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dd-cal-day'
          + (outMonth ? ' dd-cal-out' : '')
          + ((dow === 0 || dow === 6) ? ' dd-cal-wkend' : '')
          + (dStr === tStr ? ' dd-cal-today-cell' : '')
          + (dStr === selStr ? ' dd-cal-sel' : '');
        b.textContent = d.getDate();
        if ((minStr && dStr < minStr) || (maxStr && dStr > maxStr)) b.disabled = true;
        b.onclick = () => commitDate(dStr);
        grid.appendChild(b);
      }
    }

    function openCal(inp) {
      ensureCal();
      activeInp = inp;
      const d = parseYmd(inp.value) || new Date();
      viewY = d.getFullYear(); viewM = d.getMonth();
      cal.style.display = 'block';
      renderCal();
      positionCal();
    }

    function closeCal() {
      if (cal) cal.style.display = 'none';
      activeInp = null;
    }

    function dateInputFrom(ev) {
      const t = ev.target;
      if (!t) return null;
      if (t.closest) {
        const inp = t.closest('input[type="date"]');
        if (inp) return inp;
      }
      return (t.tagName === 'INPUT' && t.type === 'date') ? t : null;
    }
    function blockNative(ev) {
      if (!isGlass()) return;
      const inp = dateInputFrom(ev);
      if (inp && !inp.disabled && !inp.readOnly) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }
    document.addEventListener('pointerdown', blockNative, true);
    document.addEventListener('mousedown', blockNative, true);
    document.addEventListener('click', (ev) => {
      if (!isGlass()) { closeCal(); return; }
      const inp = dateInputFrom(ev);
      if (inp && !inp.disabled && !inp.readOnly) {
        ev.preventDefault();
        ev.stopPropagation();
        if (activeInp === inp && cal && cal.style.display !== 'none') { closeCal(); return; }
        openCal(inp);
        return;
      }
      if (cal && cal.style.display !== 'none' && !cal.contains(ev.target)) closeCal();
    }, true);
    // 攔截 Chrome showPicker，避免與自訂日曆同時出現
    if (typeof HTMLInputElement !== 'undefined' && HTMLInputElement.prototype.showPicker && !HTMLInputElement.prototype.showPicker.__ddGlass) {
      const origShow = HTMLInputElement.prototype.showPicker;
      const wrapped = function () {
        if (isGlass() && this && this.type === 'date') { openCal(this); return; }
        return origShow.apply(this, arguments);
      };
      wrapped.__ddGlass = true;
      HTMLInputElement.prototype.showPicker = wrapped;
    }

    document.addEventListener('keydown', (ev) => {
      if (isGlass()) {
        const inp = dateInputFrom(ev);
        if (inp && (ev.key === 'F4' || ev.key === 'ArrowDown' || ev.key === ' ')) {
          ev.preventDefault();
          openCal(inp);
          return;
        }
      }
      if (ev.key === 'Escape' && cal && cal.style.display !== 'none') closeCal();
    });
    window.addEventListener('resize', positionCal);
    window.addEventListener('scroll', positionCal, true);
    window.addEventListener('daidiao-theme-change', (ev) => {
      if (!ev.detail || ev.detail.style !== 'glass') closeCal();
    });
  }
  function mountQueryTimetable() {
    if (page === 'admin_query') { mountAdminTeacherTimetable(); return; }
    if (page !== 'query' || $('#dd-query-tt-card')) return;
    const searchBar = $('.search-bar');
    if (!searchBar || !searchBar.parentNode) return;
    const card = createQueryTimetableCard('dd-query-tt-card');
    searchBar.parentNode.insertBefore(card, searchBar);
    bindQueryTimetableCard(card, { syncFromLogin: true, hookDoSearch: true });
  }

  function createQueryTimetableCard(id) {
    const card = document.createElement('section');
    card.id = id || 'dd-query-tt-card';
    card.className = 'dd-qtt-card';
    card.innerHTML = `
      <div class="dd-qtt-head">
        <div class="dd-qtt-title-group">
          <h3 class="dd-qtt-title">📅 <span id="dd-qtt-tname">我的</span>週課表</h3>
          <span class="dd-qtt-range" id="dd-qtt-range">讀取中…</span>
          <span class="dd-qtt-wkbadge" id="dd-qtt-wkbadge" style="display:none"></span>
        </div>
        <div class="dd-qtt-ctrls">
          <button type="button" class="dd-qtt-btn" id="dd-qtt-prev">◀ 上一週</button>
          <button type="button" class="dd-qtt-btn dd-qtt-btn-today" id="dd-qtt-today">本週</button>
          <button type="button" class="dd-qtt-btn" id="dd-qtt-next">下一週 ▶</button>
          <label class="dd-qtt-date-lbl">跳至日期：<input type="date" id="dd-qtt-date" class="dd-qtt-date"></label>
          <button type="button" class="dd-qtt-btn dd-qtt-btn-print" id="dd-qtt-print">🖨️ 列印課表</button>
          <button type="button" class="dd-qtt-btn" id="dd-qtt-fold">🔼 收合課表</button>
        </div>
      </div>
      <div class="dd-qtt-body" id="dd-qtt-body">
        <div class="dd-qtt-legend">
          <span class="dd-qtt-leg dd-qtt-leg-in">🟢 調入／代課（應出席）</span>
          <span class="dd-qtt-leg dd-qtt-leg-out">🔴 調出／已請代課（免出席）</span>
          <span class="dd-qtt-leg dd-qtt-leg-pend">🟠 申請中（待審核）</span>
        </div>
        <div class="dd-qtt-table-wrap" id="dd-qtt-wrap">
          <table class="dd-qtt-table" id="dd-qtt-table">
            <thead><tr id="dd-qtt-thead"></tr></thead>
            <tbody id="dd-qtt-tbody"></tbody>
          </table>
        </div>
      </div>`;
    return card;
  }

  function bindQueryTimetableCard(card, opts) {
    opts = opts || {};
    let curDate = todayStr();
    let curTeacher = '';
    let curGrid = null;
    let loadSeq = 0;
    let curMode = opts.mode === 'raw' ? 'raw' : 'adjusted';

    const dateInp = $('#dd-qtt-date', card);
    const rangeEl = $('#dd-qtt-range', card);
    const wkBadge = $('#dd-qtt-wkbadge', card);
    const tnameEl = $('#dd-qtt-tname', card);
    const thead = $('#dd-qtt-thead', card);
    const tbody = $('#dd-qtt-tbody', card);
    const bodyBox = $('#dd-qtt-body', card);
    const foldBtn = $('#dd-qtt-fold', card);
    const wrapBox = $('#dd-qtt-wrap', card);
    const legendEl = card.querySelector('.dd-qtt-legend');
    dateInp.value = curDate;

    function syncModeUi() {
      card.classList.toggle('dd-qtt-mode-raw', curMode === 'raw');
      card.setAttribute('data-tt-mode', curMode);
      card.querySelectorAll('.dd-qtt-mode-btn').forEach(btn => {
        const on = btn.getAttribute('data-mode') === curMode;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    if (opts.showModeSwitch && !card.querySelector('.dd-qtt-mode')) {
      const bar = document.createElement('div');
      bar.className = 'dd-qtt-mode';
      bar.setAttribute('role', 'tablist');
      bar.setAttribute('aria-label', '課表模式');
      bar.innerHTML = `<button type="button" class="dd-qtt-mode-btn" data-mode="adjusted" id="dd-qtt-mode-adjusted">調代後課表</button>` +
        `<button type="button" class="dd-qtt-mode-btn" data-mode="raw" id="dd-qtt-mode-raw">原始課表</button>`;
      if (legendEl && legendEl.parentNode) legendEl.parentNode.insertBefore(bar, legendEl);
      else if (bodyBox) bodyBox.insertBefore(bar, bodyBox.firstChild);
      else card.insertBefore(bar, card.firstChild);
      bar.addEventListener('click', ev => {
        const btn = ev.target && ev.target.closest && ev.target.closest('.dd-qtt-mode-btn');
        if (!btn) return;
        const next = btn.getAttribute('data-mode') === 'raw' ? 'raw' : 'adjusted';
        if (next === curMode) return;
        curMode = next;
        syncModeUi();
        loadWeek(curDate, true);
      });
    }
    syncModeUi();

    foldBtn.onclick = () => {
      const hidden = bodyBox.style.display === 'none';
      bodyBox.style.display = hidden ? '' : 'none';
      foldBtn.textContent = hidden ? '🔼 收合課表' : '🔽 展開課表';
    };

    function shiftDays(ymdStr, delta) {
      const d = parseYmd(ymdStr) || new Date();
      d.setDate(d.getDate() + delta);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function paintTable() {
      const mon = parseYmd(weekKey(curDate));
      const selDay = dayIndex(curDate);
      if (mon) {
        const fri = new Date(mon); fri.setDate(mon.getDate() + 4);
        const f = (dt) => `${dt.getFullYear()}/${pad(dt.getMonth() + 1)}/${pad(dt.getDate())}`;
        rangeEl.textContent = `${f(mon)} (一) ～ ${f(fri)} (五)`;
      }
      const meta = (curGrid && curGrid[0] && curGrid[0][0]) || {};
      if (meta.weekNo || meta.weekType) {
        const parts = [];
        if (meta.weekNo) parts.push(`第 ${meta.weekNo} 週`);
        if (meta.weekType) parts.push(`${meta.weekType}週`);
        wkBadge.textContent = parts.join('｜');
        wkBadge.className = 'dd-qtt-wkbadge' + (meta.weekType === '社團' ? ' wk-club' : '');
        wkBadge.style.display = 'inline-block';
      } else {
        wkBadge.style.display = 'none';
      }

      const days = ['星期一', '星期二', '星期三', '星期四', '星期五'];
      let hHtml = '<th class="period-col">節次</th>';
      for (let d = 0; d < 5; d++) {
        let dm = '';
        if (mon) { const dt = new Date(mon); dt.setDate(mon.getDate() + d); dm = `<br><span style="font-weight:normal;font-size:.84em">${dt.getMonth() + 1}/${dt.getDate()}</span>`; }
        const exam = curGrid && curGrid[0] && curGrid[0][d] && curGrid[0][d].exam;
        hHtml += `<th class="clickable-header${d === selDay ? ' current-day-header' : ''}${exam ? ' dd-exam-col' : ''}" data-day="${d}" title="點擊標示此日">${days[d]}${dm}${exam ? '<div class="dd-exam-th">段考</div>' : ''}</th>`;
      }
      thead.innerHTML = hHtml;
      thead.querySelectorAll('th[data-day]').forEach(th => {
        th.onclick = () => {
          const nextD = dateOfWeekDay_(curDate, +th.dataset.day);
          curDate = nextD;
          dateInp.value = nextD;
          paintTable();
        };
      });

      tbody.innerHTML = '';
      const buildRow = (p) => {
        const tr = document.createElement('tr');
        const pTd = document.createElement('td');
        pTd.className = 'period-col';
        pTd.textContent = p + 1;
        tr.appendChild(pTd);
        for (let d = 0; d < 5; d++) {
          const cell = (curGrid && curGrid[p] && curGrid[p][d]) || { course: '', className: '', attr: '' };
          const td = document.createElement('td');
          if (d === selDay) td.classList.add('highlight-day');
          const pends = cell.pendingItems || [];
          let html = '';

          if (cell.mark === 'in') {
            td.classList.add('dd-qtt-in');
            const attrHtml = cell.attr ? `<span class="course-attr">(${esc(cell.attr)})</span>` : '';
            html += `<div class="course-name">${esc(cell.course)}${attrHtml}</div>`;
            if (cell.className) html += `<div class="class-name">${esc(cell.className)}</div>`;
            if (cell.note) html += `<div><span class="dd-qtt-badge dd-qtt-badge-in">✅ ${esc(cell.note)}</span></div>`;
          } else if (cell.mark === 'out') {
            td.classList.add('dd-qtt-out');
            if (cell.origCourse || cell.origClass) {
              html += `<div class="dd-qtt-orig">原：${esc(cell.origClass)} ${esc(cell.origCourse)}</div>`;
            }
            if (cell.note) html += `<div><span class="dd-qtt-badge dd-qtt-badge-out">🚫 ${esc(cell.note)}</span></div>`;
          } else {
            if (cell.course || cell.className) {
              const attrHtml = cell.attr ? `<span class="course-attr">(${esc(cell.attr)})</span>` : '';
              html += `<div class="course-name">${esc(cell.course)}${attrHtml}</div>`;
              if (cell.className) html += `<div class="class-name">${esc(cell.className)}</div>`;
            } else if (!pends.length) {
              html += `<span class="empty-hint">-</span>`;
            }
          }

          if (pends.length) {
            td.classList.add('dd-qtt-pend');
            pends.forEach(pi => {
              if (pi.dir === 'in') {
                html += `<div class="dd-qtt-pend-course">⏳ 擬上：<b>${esc(pi.className)} ${esc(pi.course)}</b>${pi.attr ? '(' + esc(pi.attr) + ')' : ''}</div>`;
              }
              html += `<div><span class="dd-qtt-badge dd-qtt-badge-pend">⏳ ${esc(pi.text)}</span></div>`;
            });
          }

          if (cell.exam) {
            td.classList.add('dd-exam');
            html += `<div><span class="dd-qtt-badge dd-qtt-badge-exam">📌 ${esc(cell.examName || '段考')}</span></div>`;
          }

          td.innerHTML = html;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      };

      for (let p = 0; p < 4; p++) buildRow(p);
      const lunchTr = document.createElement('tr');
      lunchTr.className = 'lunch-row';
      lunchTr.innerHTML = '<td class="lunch-cell">午</td><td colspan="5" class="lunch-cell">午休</td>';
      tbody.appendChild(lunchTr);
      for (let p = 4; p < 8; p++) buildRow(p);
    }

    function loadWeek(dateStr, forceReload) {
      if (dateStr) { curDate = dateStr; dateInp.value = curDate; }
      if (!curTeacher) return;
      tnameEl.textContent = curTeacher + ' 老師 ';
      const seq = ++loadSeq;
      wrapBox.classList.add('dd-refreshing');
      card.setAttribute('data-tt-loaded-mode', 'loading');
      google.script.run.withSuccessHandler(g => {
        if (seq !== loadSeq) return;
        wrapBox.classList.remove('dd-refreshing');
        curGrid = g;
        paintTable();
        card.setAttribute('data-tt-loaded-mode', curMode);
      }).withFailureHandler(() => {
        if (seq !== loadSeq) return;
        wrapBox.classList.remove('dd-refreshing');
        card.setAttribute('data-tt-loaded-mode', 'error');
      }).getTeacherSchedule(curTeacher, curDate, null, curMode === 'raw' ? { mode: 'raw' } : {});
    }

    $('#dd-qtt-prev', card).onclick = () => loadWeek(shiftDays(curDate, -7));
    $('#dd-qtt-next', card).onclick = () => loadWeek(shiftDays(curDate, 7));
    $('#dd-qtt-today', card).onclick = () => loadWeek(todayStr());
    $('#dd-qtt-print', card).onclick = () => openQttPrintModal();
    dateInp.onchange = () => {
      if (!dateInp.value) return;
      const prevWk = weekKey(curDate), nextWk = weekKey(dateInp.value);
      curDate = dateInp.value;
      if (prevWk === nextWk && curGrid) paintTable();
      else loadWeek(curDate);
    };

    const PERIOD_TIMES_ = ['08:10~09:00', '09:10~10:00', '10:10~11:00', '11:10~12:00', '13:05~13:55', '14:05~14:55', '15:10~16:00', '16:05~16:55'];
    function openQttPrintModal() {
      if (!curGrid) { alert('課表資料尚未載入完成，請稍候再試'); return; }
      let modal = document.getElementById('dd-qtt-print-modal');
      if (modal) modal.remove();
      let pStyle = document.getElementById('dd-qtt-portrait-page');
      if (pStyle) pStyle.remove();

      pStyle = document.createElement('style');
      pStyle.id = 'dd-qtt-portrait-page';
      pStyle.textContent = `
        @media print {
          @page { size: A4 portrait !important; margin: 8mm !important; }
          html, body { width: 100% !important; height: auto !important; margin: 0 !important; padding: 0 !important; background: #fff !important; overflow: visible !important; }
          body.dd-printing-qtt > :not(#dd-qtt-print-modal) { display: none !important; }
          body.dd-printing-qtt * { visibility: hidden; }
          body.dd-printing-qtt #dd-qtt-print-modal,
          body.dd-printing-qtt #dd-qtt-print-modal * { visibility: visible !important; }
          body.dd-printing-qtt #dd-qtt-print-modal {
            position: static !important; width: 100% !important; height: auto !important;
            background: #fff !important; display: block !important; overflow: visible !important;
          }
          body.dd-printing-qtt .dd-qttp-header { display: none !important; }
          body.dd-printing-qtt .dd-qttp-scroll { padding: 0 !important; overflow: visible !important; display: block !important; }
          body.dd-printing-qtt .dd-qttp-sheet {
            width: 100% !important; min-height: 0 !important; height: auto !important;
            padding: 2mm !important; margin: 0 auto !important; box-shadow: none !important;
          }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }`;
      document.head.appendChild(pStyle);
      document.body.classList.add('dd-printing-qtt');

      const mon = parseYmd(weekKey(curDate));
      const days = ['星期一', '星期二', '星期三', '星期四', '星期五'];
      const meta = (curGrid && curGrid[0] && curGrid[0][0]) || {};
      const wkInfo = [meta.weekNo ? `第 ${meta.weekNo} 週` : '', meta.weekType ? `${meta.weekType}週` : ''].filter(Boolean).join('｜');

      let thHtml = '<th class="p-col">節次</th>';
      for (let d = 0; d < 5; d++) {
        let dm = '';
        if (mon) { const dt = new Date(mon); dt.setDate(mon.getDate() + d); dm = `<div style="font-size:9.5pt;font-weight:bold;margin-top:2px">${dt.getMonth() + 1}/${dt.getDate()}</div>`; }
        thHtml += `<th>${days[d]}${dm}</th>`;
      }

      const buildPrintRow = (p) => {
        let rowHtml = `<tr><td class="p-col"><div class="dd-qttp-pnum">第 ${p + 1} 節</div><div class="dd-qttp-ptime">${PERIOD_TIMES_[p] || ''}</div></td>`;
        for (let d = 0; d < 5; d++) {
          const cell = (curGrid && curGrid[p] && curGrid[p][d]) || { course: '', className: '', attr: '' };
          const pends = cell.pendingItems || [];
          let cellBg = '';
          if (cell.mark === 'in') cellBg = ' style="background:#f0fdf4!important"';
          else if (cell.mark === 'out') cellBg = ' style="background:#fff1f2!important"';
          else if (pends.length) cellBg = ' style="background:#fff7ed!important"';

          let inner = '';
          if (cell.mark === 'in') {
            inner += `<div class="dd-qttp-course">${esc(cell.course)}${cell.attr ? `<span class="dd-qttp-attr">(${esc(cell.attr)})</span>` : ''}</div>`;
            if (cell.className) inner += `<div class="dd-qttp-cls">${esc(cell.className)}</div>`;
            if (cell.note) inner += `<div><span class="dd-qttp-note dd-qttp-note-in">✅ ${esc(cell.note)}</span></div>`;
          } else if (cell.mark === 'out') {
            if (cell.origCourse || cell.origClass) inner += `<div class="dd-qttp-orig">原：${esc(cell.origClass)} ${esc(cell.origCourse)}</div>`;
            if (cell.note) inner += `<div><span class="dd-qttp-note dd-qttp-note-out">🚫 ${esc(cell.note)}</span></div>`;
          } else {
            if (cell.course || cell.className) {
              inner += `<div class="dd-qttp-course">${esc(cell.course)}${cell.attr ? `<span class="dd-qttp-attr">(${esc(cell.attr)})</span>` : ''}</div>`;
              if (cell.className) inner += `<div class="dd-qttp-cls">${esc(cell.className)}</div>`;
            }
          }
          pends.forEach(pi => {
            if (pi.dir === 'in') inner += `<div style="font-size:9pt;font-weight:bold;color:#9a3412;margin-top:2px">⏳ 擬上：${esc(pi.className)} ${esc(pi.course)}</div>`;
            inner += `<div><span class="dd-qttp-note dd-qttp-note-pend">⏳ ${esc(pi.text)}</span></div>`;
          });
          if (cell.exam) inner += `<div><span class="dd-qttp-note dd-qttp-note-out">📌 ${esc(cell.examName || '段考')}</span></div>`;
          rowHtml += `<td class="slot-td"${cellBg}>${inner}</td>`;
        }
        return rowHtml + '</tr>';
      };

      let rowsHtml = '';
      for (let p = 0; p < 4; p++) rowsHtml += buildPrintRow(p);
      rowsHtml += `<tr class="lunch-tr"><td class="p-col">午</td><td colspan="5">午　　休</td></tr>`;
      for (let p = 4; p < 8; p++) rowsHtml += buildPrintRow(p);

      modal = document.createElement('div');
      modal.id = 'dd-qtt-print-modal';
      modal.innerHTML = `
        <div class="dd-qttp-header">
          <h3>🖨️ 個人週課表列印預覽（A4 直式）</h3>
          <div class="dd-qttp-actions">
            <button type="button" class="dd-qttp-go" id="dd-qttp-go">🖨️ 確認列印（A4 直式）</button>
            <button type="button" class="dd-qttp-close" id="dd-qttp-close">✕ 關閉</button>
          </div>
        </div>
        <div class="dd-qttp-scroll">
          <div class="dd-qttp-sheet">
            <h1 class="dd-qttp-title">${esc(curTeacher || '')} 老師 週課表${opts.showModeSwitch ? (curMode === 'raw' ? '（原始課表）' : '（調代後課表）') : ''}</h1>
            <div class="dd-qttp-meta">
              <span>📅 週次區間：${esc(rangeEl.textContent)}${wkInfo ? '（' + esc(wkInfo) + '）' : ''}</span>
              <span>列印日期：${esc(todayStr().replace(/-/g, '/'))}</span>
            </div>
            <table class="dd-qttp-table">
              <thead><tr>${thHtml}</tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
            <div class="dd-qttp-foot">
              <span>${curMode === 'raw' ? '圖例：原始課表（不含調代課標記）' : '圖例：✅ 調入／代課（應出席）　🚫 調出／已請代課（免出席）　⏳ 申請中（待審核）'}</span>
              <span>教師課務調整系統</span>
            </div>
          </div>
        </div>`;
      document.body.appendChild(modal);

      const closeModal = () => {
        modal.remove();
        if (pStyle) pStyle.remove();
        document.body.classList.remove('dd-printing-qtt');
      };
      $('#dd-qttp-close', modal).onclick = closeModal;
      $('#dd-qttp-go', modal).onclick = () => window.print();
    }

    function syncTeacher() {
      const el = document.getElementById('current-teacher-name');
      const name = el ? String(el.textContent || '').trim() : '';
      if (name && name !== '讀取中...' && name !== curTeacher) {
        curTeacher = name;
        loadWeek(curDate, true);
      }
    }

    const nameEl = document.getElementById('current-teacher-name');
    if (nameEl && typeof MutationObserver === 'function') {
      new MutationObserver(syncTeacher).observe(nameEl, { childList: true, characterData: true, subtree: true });
    }
    if (opts.syncFromLogin) {
      syncTeacher();
      if (!curTeacher) {
        google.script.run.withSuccessHandler(info => {
          if (info && info.name && info.name !== curTeacher) {
            curTeacher = info.name;
            loadWeek(curDate, true);
          }
        }).getLoginInfo();
      }
    }

    // 當使用者在查詢頁取消申請後（會呼叫 doSearch），自動重繪上方週課表以即時反映最新狀態
    if (opts.hookDoSearch && typeof window.doSearch === 'function' && !window.doSearch.__ddQttHooked) {
      const origSearch = window.doSearch;
      const wrappedSearch = function () {
        if (curTeacher) loadWeek(curDate, true);
        return origSearch.apply(this, arguments);
      };
      wrappedSearch.__ddQttHooked = true;
      window.doSearch = wrappedSearch;
    }

    if (opts.teacher) {
      curTeacher = String(opts.teacher || '').trim();
      if (curTeacher) loadWeek(curDate, true);
    }
    return { setTeacher(name) { curTeacher = String(name || '').trim(); if (curTeacher) loadWeek(curDate, true); }, loadWeek };
  }

  function mountAdminTeacherTimetable() {
    if ($('#dd-admin-tt-toggle')) return;
    const kwRow = document.querySelector('.dd-filter-keyword .form-group') || document.querySelector('.dd-filter-keyword');
    if (!kwRow) return;
    const box = document.createElement('span');
    box.id = 'dd-admin-tt-box';
    box.className = 'dd-admin-tt-box';
    box.innerHTML = `<button type="button" class="btn dd-admin-tt-toggle" id="dd-admin-tt-toggle">📅 教師課表</button>
      <span class="dd-admin-tt-pick" id="dd-admin-tt-pick" hidden>
        <span class="autocomplete-wrapper">
          <input type="text" id="dd-admin-tt-input" placeholder="輸入或選擇教師…" autocomplete="off">
          <div id="dd-admin-tt-list" class="suggestions-list"></div>
        </span>
      </span>`;
    kwRow.appendChild(box);

    const toggle = $('#dd-admin-tt-toggle', box);
    const pick = $('#dd-admin-tt-pick', box);
    const inp = $('#dd-admin-tt-input', box);
    const list = $('#dd-admin-tt-list', box);
    let names = [];
    google.script.run.withSuccessHandler(arr => { names = Array.isArray(arr) ? arr.filter(Boolean) : []; }).getTeacherList();

    toggle.onclick = () => {
      const show = pick.hidden;
      pick.hidden = !show;
      toggle.classList.toggle('is-on', show);
      if (show) { inp.focus(); renderSug(inp.value); }
      else list.style.display = 'none';
    };

    function renderSug(q) {
      const needle = String(q || '').trim();
      const hits = names.filter(n => !needle || n.includes(needle)).slice(0, 12);
      if (!hits.length) { list.style.display = 'none'; list.innerHTML = ''; return; }
      list.innerHTML = hits.map(n => `<div data-name="${esc(n)}">${esc(n)}</div>`).join('');
      list.style.display = 'block';
    }
    inp.addEventListener('input', () => renderSug(inp.value));
    inp.addEventListener('focus', () => renderSug(inp.value));
    inp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        const first = list.querySelector('[data-name]');
        const name = (first && !inp.value.trim()) ? first.getAttribute('data-name') : inp.value.trim();
        const match = names.find(n => n === name) || names.find(n => n.includes(name));
        if (match) openAdminTtModal(match);
        else if (name) openAdminTtModal(name);
      }
      if (ev.key === 'Escape') { list.style.display = 'none'; }
    });
    list.addEventListener('mousedown', ev => {
      const item = ev.target && ev.target.closest && ev.target.closest('[data-name]');
      if (!item) return;
      ev.preventDefault();
      openAdminTtModal(item.getAttribute('data-name'));
    });
    document.addEventListener('click', ev => {
      if (!box.contains(ev.target)) list.style.display = 'none';
    });
    if (!document.documentElement.dataset.ddQueryTtBound) {
      document.documentElement.dataset.ddQueryTtBound = '1';
      document.addEventListener('click', ev => {
        const el = ev.target && ev.target.closest && ev.target.closest('.dd-query-tt-link');
        if (!el) return;
        ev.preventDefault();
        const name = el.getAttribute('data-teacher');
        if (name) openAdminTtModal(name);
      });
      document.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const el = ev.target && ev.target.closest && ev.target.closest('.dd-query-tt-link');
        if (!el || el !== ev.target) return;
        ev.preventDefault();
        const name = el.getAttribute('data-teacher');
        if (name) openAdminTtModal(name);
      });
    }
  }

  function linkTeacherNames(text, extraClass) {
    const raw = String(text == null ? '' : text);
    if (!raw.trim()) return '';
    const cls = ('dd-query-tt-link' + (extraClass ? (' ' + extraClass) : '')).trim();
    return raw.split(/([、，,／/]+)/).map(part => {
      if (!part) return '';
      if (/^[、，,／/\s]+$/.test(part)) return esc(part);
      const name = part.trim();
      if (!name) return esc(part);
      return `<span class="${cls}" data-teacher="${esc(name)}" title="點擊查看課表" role="button" tabindex="0">${esc(name)}</span>`;
    }).join('');
  }

  let adminTtEsc_ = null;
  function closeAdminTtModal() {
    const ov = document.getElementById('dd-admin-tt-modal');
    if (ov) ov.remove();
    document.body.style.overflow = '';
    if (adminTtEsc_) { document.removeEventListener('keydown', adminTtEsc_); adminTtEsc_ = null; }
  }

  function openAdminTtModal(teacherName, opts) {
    const name = String(teacherName || '').trim();
    if (!name) return;
    opts = opts || {};
    const inp = document.getElementById('dd-admin-tt-input');
    if (inp) inp.value = name;
    const list = document.getElementById('dd-admin-tt-list');
    if (list) list.style.display = 'none';
    closeAdminTtModal();
    const ov = document.createElement('div');
    ov.id = 'dd-admin-tt-modal';
    ov.className = 'modal-overlay';
    ov.style.display = 'flex';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="modal-box dd-admin-tt-modal-box" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title">📅 ${esc(name)} 老師週課表</div>
        <div class="modal-close" data-tt-close="1" title="關閉" role="button" tabindex="0">×</div>
      </div>
      <div class="modal-body" id="dd-admin-tt-body"></div>
    </div>`;
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    const onCloseClick = (ev) => {
      if (!ev || ev.target === ov || (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-tt-close'))) {
        closeAdminTtModal();
      }
    };
    ov.addEventListener('click', onCloseClick);
    ov.querySelector('.modal-close').addEventListener('click', onCloseClick);
    adminTtEsc_ = function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); closeAdminTtModal(); }
    };
    document.addEventListener('keydown', adminTtEsc_);
    const host = ov.querySelector('#dd-admin-tt-body');
    const card = createQueryTimetableCard('dd-admin-tt-card');
    host.appendChild(card);
    bindQueryTimetableCard(card, { teacher: name, syncFromLogin: false, hookDoSearch: false, showModeSwitch: !!opts.showModeSwitch });
  }
  function showClosedPage_(ow) {
    if (document.getElementById('dd-closed')) return;
    const range = (ow && ow.rangeText) ? String(ow.rangeText) : '';
    document.querySelectorAll('body > .wrap, body > main, body > .container').forEach(el => { el.style.display = 'none'; });
    const box = document.createElement('div');
    box.id = 'dd-closed';
    box.innerHTML = `<div class="dd-closed-card"><h1>系統未開放</h1>${range ? `<p class="dd-closed-range">${esc(range)}</p>` : ''}<p class="dd-closed-hint">目前非系統開放時段，僅管理員可以使用。如需協助請洽教學組。</p></div>`;
    document.body.appendChild(box);
    if (!document.getElementById('dd-closed-style')) {
      const st = document.createElement('style');
      st.id = 'dd-closed-style';
      st.textContent = `html.dd-open-pending body > .wrap,html.dd-open-pending body > main{visibility:hidden}
#dd-closed{min-height:72vh;display:flex;align-items:center;justify-content:center;padding:48px 16px;box-sizing:border-box;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif}
#dd-closed .dd-closed-card{text-align:center;max-width:540px;width:100%;padding:40px 28px;border-radius:16px;background:#fff;border:1px solid #e5e7eb;box-shadow:0 8px 30px rgba(0,0,0,.08);color:#2d3436}
#dd-closed h1{margin:0 0 14px;font-size:28px;letter-spacing:.04em}
#dd-closed .dd-closed-range{margin:8px 0;font-size:16px;font-weight:700;color:#0984e3;white-space:pre-wrap}
#dd-closed .dd-closed-hint{margin:14px 0 0;color:#636e72;line-height:1.6}
html.dd-theme-glass #dd-closed .dd-closed-card,html[data-dd-theme="glass"] #dd-closed .dd-closed-card{background:rgba(255,255,255,.58);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.45);box-shadow:0 10px 36px rgba(15,23,42,.18)}
html.dd-theme-glass #dd-closed h1,html[data-dd-theme="glass"] #dd-closed h1{color:#0f172a}
html.dd-theme-glass #dd-closed .dd-closed-range,html[data-dd-theme="glass"] #dd-closed .dd-closed-range{color:#2563eb}`;
      document.head.appendChild(st);
    }
  }
  function mountOpenWindowGate() {
    document.documentElement.classList.add('dd-open-pending');
    if (!document.getElementById('dd-closed-style')) {
      const st = document.createElement('style');
      st.id = 'dd-closed-style';
      st.textContent = 'html.dd-open-pending body > .wrap,html.dd-open-pending body > main{visibility:hidden}';
      document.head.appendChild(st);
    }
    const done = () => document.documentElement.classList.remove('dd-open-pending');
    try {
      if (!window.google || !google.script || !google.script.run) { done(); return; }
      google.script.run.withSuccessHandler(info => {
        done();
        if (!info || !info.valid) return;
        if (info.isAdmin || info.isSuperAdmin) return;
        const ow = info.openWindow || {};
        if (ow.open !== false) return;
        showClosedPage_(ow);
      }).withFailureHandler(done).getLoginInfo();
    } catch (e) { done(); }
  }
  function formatTaipeiClock_(date) {
    const d = date instanceof Date ? date : new Date();
    const s = d.toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' });
    const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!m) return String(s);
    const wd = ['日', '一', '二', '三', '四', '五', '六'][new Date(+m[1], +m[2] - 1, +m[3]).getDay()];
    return m[1] + '/' + m[2] + '/' + m[3] + '(' + wd + ') ' + m[4] + ':' + m[5] + ':' + m[6];
  }

  function headerNameReady_(text) {
    const n = String(text || '').trim();
    return !!(n && n !== '讀取中...' && n !== '讀取中');
  }
  function syncHeaderMetaName_(nameEl, sepEl) {
    if (!nameEl) return;
    const ready = headerNameReady_(nameEl.textContent);
    nameEl.style.display = ready ? '' : 'none';
    if (sepEl) sepEl.style.display = ready ? '' : 'none';
  }
  function mountHeaderMeta() {
    if (document.querySelector('.header-meta')) return;
    if (['swap', 'sub', 'batch_sub'].includes(page)) {
      const wrap = document.querySelector('.header-wrapper');
      const btn = document.querySelector('.btn-notice');
      const name = document.getElementById('current-teacher-name');
      const info = document.querySelector('.applicant-info');
      const noticeSec = document.querySelector('.notice-section');
      const content = document.getElementById('notice-content');
      if (!wrap) return;
      const meta = document.createElement('div');
      meta.className = 'header-meta';
      const text = document.createElement('span');
      text.className = 'header-meta-text';
      if (name) text.appendChild(name);
      const sep = document.createElement('span');
      sep.className = 'header-meta-sep';
      sep.textContent = '｜';
      text.appendChild(sep);
      const slot = document.createElement('span');
      slot.id = 'dd-clock-slot';
      text.appendChild(slot);
      meta.appendChild(text);
      if (btn) {
        const label = (btn.textContent || '').replace(/[\[\]]/g, '').trim() || '注意事項';
        btn.textContent = label;
        btn.type = 'button';
        btn.classList.add('dd-notice-outline');
        meta.appendChild(btn);
      }
      wrap.insertAdjacentElement('afterend', meta);
      wrap.classList.add('dd-header-compact');
      if (content) meta.insertAdjacentElement('afterend', content);
      if (noticeSec) noticeSec.remove();
      if (info) info.remove();
      syncHeaderMetaName_(name, sep);
      if (name) {
        const mo = new MutationObserver(() => syncHeaderMetaName_(name, sep));
        mo.observe(name, { childList: true, characterData: true, subtree: true });
      }
      return;
    }
    if (page === 'query' || page === 'query_sub' || page === 'query_swap') {
      const header = document.querySelector('.header');
      if (!header) return;
      const badge = header.querySelector('.user-badge');
      const name = document.getElementById('current-teacher-name');
      const meta = document.createElement('div');
      meta.className = 'header-meta header-meta-query';
      const text = document.createElement('span');
      text.className = 'header-meta-text';
      if (name) text.appendChild(name);
      const sep = document.createElement('span');
      sep.className = 'header-meta-sep';
      sep.textContent = '｜';
      text.appendChild(sep);
      const slot = document.createElement('span');
      slot.id = 'dd-clock-slot';
      text.appendChild(slot);
      meta.appendChild(text);
      const h2 = header.querySelector('h2');
      if (h2 && h2.parentNode) h2.insertAdjacentElement('afterend', meta);
      else header.appendChild(meta);
      if (badge) badge.remove();
      syncHeaderMetaName_(name, sep);
      if (name) {
        const mo = new MutationObserver(() => syncHeaderMetaName_(name, sep));
        mo.observe(name, { childList: true, characterData: true, subtree: true });
      }
    }
  }
  function mountClock() {
    const pages = ['index', 'swap', 'sub', 'batch_sub', 'query'];
    if (pages.indexOf(page) === -1 || document.getElementById('dd-clock')) return;
    if (!document.getElementById('dd-clock-style')) {
      const st = document.createElement('style');
      st.id = 'dd-clock-style';
      st.textContent = `#dd-clock{font-variant-numeric:tabular-nums;font-feature-settings:"tnum";white-space:nowrap;letter-spacing:.02em;font-size:14px;line-height:1.3;color:#546e7a;font-family:"Noto Sans TC","Microsoft JhengHei",ui-monospace,Menlo,Consolas,monospace;box-sizing:border-box}
.container>h1+#dd-clock,.container>.app-version+#dd-clock,.container>#dd-clock{display:block;text-align:center;margin:6px 0 10px;font-size:16px;color:#34495e}
.header-wrapper{position:relative}
.header-wrapper:has(>#dd-clock){margin-bottom:34px}
.header-wrapper>#dd-clock{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:4px;z-index:2}
.header>#dd-clock{flex:0 0 auto;margin:0 16px 0 auto;color:#34495e;font-size:15px}
@media (max-width:768px){
  .header-wrapper:has(>#dd-clock){margin-bottom:16px}
  .header-wrapper>#dd-clock{position:static;left:auto;top:auto;transform:none;margin:4px 0 0;flex-basis:100%;text-align:center}
  .header{flex-wrap:wrap}
  .header>#dd-clock{margin:6px 0 0;flex-basis:100%;text-align:right}
}
@media print{#dd-clock{display:none!important}}
/* 申請頁標題下方：教師＋時鐘同一行小字，注意事項為淺色描邊鈕 */
.header-meta{display:flex;align-items:center;justify-content:center;gap:10px;position:relative;margin:4px 0 10px;min-height:28px;padding:0;box-sizing:border-box;flex-wrap:wrap}
.header-meta-text{font-size:13px;font-weight:500;color:#64748b;letter-spacing:.02em;font-variant-numeric:tabular-nums;white-space:nowrap;display:inline-flex;align-items:center;gap:8px;background:none!important;padding:0!important;border:none!important;box-shadow:none!important;transform:none!important;left:auto!important;position:static!important;border-radius:0!important}
.header-meta-sep{opacity:.55;font-weight:500}
.header-meta #dd-clock,.header-meta-text #dd-clock{display:inline!important;position:static!important;transform:none!important;margin:0!important;padding:0!important;background:none!important;border:none!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;font:inherit!important;color:inherit!important;width:auto!important;border-radius:0!important;font-variant-numeric:tabular-nums}
.header-meta .btn-notice,button.btn-notice.dd-notice-outline{position:static!important;transform:none!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;background:#fff4c2!important;color:#5c3d0e!important;border:1px solid #e2b64a!important;padding:6px 10px 4px!important;font-size:12px!important;font-weight:600!important;border-radius:999px!important;margin:0!important;line-height:1!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
.header-meta .btn-notice:hover,button.btn-notice.dd-notice-outline:hover{background:#ffe9a8!important;color:#4a2f08!important;border-color:#d4a017!important}
.header-meta-query{padding:0;justify-content:flex-start;margin:2px 0 4px;min-height:0}
.header-wrapper.dd-header-compact{margin-bottom:2px!important}
@media (max-width:900px){.header-wrapper.dd-header-compact{margin-bottom:4px!important}.header-meta{padding:0 8px;flex-wrap:wrap;justify-content:center}.header-meta .btn-notice{position:static;transform:none}}
html[data-dd-theme="glass"] .header-meta-text,html[data-dd-theme="glass"] .header-meta #dd-clock{color:#64748b!important}
html[data-dd-theme="glass"] .header-meta .btn-notice,html[data-dd-theme="glass"] button.btn-notice.dd-notice-outline{background:#fff4c2!important;color:#5c3d0e!important;border:1px solid #e2b64a!important}
html[data-dd-theme="glass"] .header-meta .btn-notice:hover{background:#ffe9a8!important;color:#4a2f08!important;border-color:#d4a017!important}
/* 申請頁注意事項展開框：文字垂直置中，上下留白相同 */
.notice-content{box-sizing:border-box!important;padding:12px 16px!important;white-space:normal!important;line-height:1.5!important;display:block}
.notice-content ol,.notice-content ul{margin:0!important;padding:0 0 0 1.5em!important}
.notice-content li{margin:0!important;padding:0!important}
.notice-content li:last-child{margin-bottom:0!important}
.notice-content li:first-child{text-box:trim-start cap alphabetic;text-box-trim:trim-start;text-box-edge:cap alphabetic}
.notice-content li:last-child{text-box:trim-end cap alphabetic;text-box-trim:trim-end;text-box-edge:cap alphabetic}
.notice-content p{margin:0!important}
.notice-content p:last-child{margin-bottom:0!important}
/* 經典主題底部送出列：較明顯半透明、維持深色可讀 */
html:not([data-dd-theme="glass"]) .action-bar{background:rgba(44,62,80,.70)!important;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
`;
      document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.id = 'dd-clock';
    el.setAttribute('aria-live', 'polite');
    const tick = () => { el.textContent = formatTaipeiClock_(new Date()); };
    tick();
    const slot = document.getElementById('dd-clock-slot');
    if (slot) {
      slot.appendChild(el);
      setInterval(tick, 1000);
      return;
    }
    const host = document.querySelector('.header-wrapper') || document.querySelector('.container > .header') || document.querySelector('.container');
    if (!host) return;
    if (host.classList.contains('header-wrapper')) {
      const h1 = host.querySelector('h1');
      if (h1 && h1.nextSibling) host.insertBefore(el, h1.nextSibling);
      else host.appendChild(el);
    } else if (host.classList.contains('header')) {
      const badge = host.querySelector('.user-badge');
      if (badge) host.insertBefore(el, badge);
      else host.appendChild(el);
    } else {
      const h1 = host.querySelector('h1');
      if (h1 && h1.parentNode === host) host.insertBefore(el, h1.nextSibling);
      else host.insertBefore(el, host.firstChild);
    }
    setInterval(tick, 1000);
  }

  function closeScheduleModal_(event) {
    if (!event || event.target === event.currentTarget || event.target === document.getElementById('dd-admin-tt-modal') ||
        (event.target && event.target.classList && event.target.classList.contains('modal-close'))) {
      closeAdminTtModal();
    }
  }
  function mountScheduleModal() {
    if (page !== 'admin_sub_audit' && page !== 'admin_swap_audit') return;
    document.addEventListener('click', ev => {
      const el = ev.target && ev.target.closest && ev.target.closest('.dd-name-link');
      if (!el) return;
      const name = el.getAttribute('data-teacher');
      if (name) viewSchedule(name);
    });
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const el = ev.target && ev.target.closest && ev.target.closest('.dd-name-link');
      if (!el) return;
      ev.preventDefault();
      const name = el.getAttribute('data-teacher');
      if (name) viewSchedule(name);
    });
    window.viewSchedule = viewSchedule;
    window.closeModal = closeScheduleModal_;
  }
  function viewSchedule(teacherName) {
    if (!teacherName || teacherName === 'undefined') return;
    openAdminTtModal(teacherName, { showModeSwitch: true });
  }

  // ------------------------------------------------------------------ 審核狀態膠囊、批量封存
  function isPassStatus(s) {
    const v = String(s == null ? '' : s).trim();
    return v === '審核通過' || v === '已通過';
  }
  function isRejectStatus(s) {
    const v = String(s == null ? '' : s).trim();
    if (!v || isPassStatus(v)) return false;
    return v === '審核未過' || /駁回|退回|退件|未過/.test(v);
  }
  function isPendingStatus(s) {
    const v = String(s == null ? '' : s).trim();
    if (isPassStatus(v) || isRejectStatus(v) || /取消|作廢/.test(v)) return false;
    return !v || v === '未審核' || v === '待審核' || v.includes('未審核');
  }
  function statusLabel(s) {
    if (isPassStatus(s)) return '審核通過';
    if (isRejectStatus(s)) return '退件';
    const v = String(s == null ? '' : s).trim();
    if (v.includes('取消')) return '已取消';
    if (v.includes('作廢')) return '已作廢';
    return v || '未審核';
  }
  function auditDecisionHtml(opts) {
    const o = opts || {};
    const serial = o.serial || '';
    const isPass = isPassStatus(o.status);
    const isReject = isRejectStatus(o.status);
    let pillClass = 'dd-audit-pill-pending', pillText = '待審核';
    if (isPass) { pillClass = 'dd-audit-pill-pass'; pillText = '已通過'; }
    else if (isReject) { pillClass = 'dd-audit-pill-reject'; pillText = '已退件'; }
    let btns = '';
    if (!isPass && !isReject) {
      btns = `<button type="button" class="btn btn-pass" onclick="${o.passOnclick}">通過</button>` +
             `<button type="button" class="btn btn-reject" onclick="${o.rejectOnclick}">退件</button>`;
    } else if (isPass) {
      btns = `<button type="button" class="btn btn-audit-outline btn-reject" onclick="${o.rejectOnclick}">退件</button>`;
    } else {
      btns = `<button type="button" class="btn btn-audit-outline btn-pass" onclick="${o.passOnclick}">改為通過</button>`;
    }
    return `<div class="audit-decision-row">
      <div class="dd-audit-status-wrap" id="status-text-${esc(serial)}"><span class="dd-audit-pill ${pillClass}">${pillText}</span></div>
      <div class="decision-btns">${btns}</div>
    </div>`;
  }
  function auditRejectReasonHtml(reason) {
    const text = String(reason == null ? '' : reason).trim();
    if (!text) return '';
    const label = '退件原因：' + text;
    return `<span class="dd-audit-reject-note" title="${esc(label)}">${esc(label)}</span>`;
  }
  function ensureBulkBar_() {
    let bar = document.getElementById('dd-bulk-bar');
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'dd-bulk-bar';
    bar.className = 'dd-bulk-bar';
    bar.hidden = true;
    bar.innerHTML = `
      <button type="button" class="dd-bulk-btn" id="dd-bulk-all">全選</button>
      <button type="button" class="dd-bulk-btn" id="dd-bulk-none">全不選</button>
      <span class="dd-bulk-sep" aria-hidden="true"></span>
      <span class="dd-bulk-count" id="dd-bulk-count">已選 0 筆</span>
      <span class="dd-bulk-sep" aria-hidden="true"></span>
      <button type="button" class="dd-bulk-btn dd-bulk-go" id="dd-bulk-go" disabled>封存所選</button>
      <button type="button" class="dd-bulk-btn dd-bulk-cancel" id="dd-bulk-cancel">取消</button>`;
    document.body.appendChild(bar);
    bar.querySelector('#dd-bulk-all').onclick = () => setBulkChecks_(card => true);
    bar.querySelector('#dd-bulk-none').onclick = () => setBulkChecks_(() => false);
    bar.querySelector('#dd-bulk-cancel').onclick = () => exitBulkArchiveMode();
    bar.querySelector('#dd-bulk-go').onclick = () => confirmBulkArchive_();
    return bar;
  }
  function selectedBulkSerials_() {
    return [...document.querySelectorAll('#list-container .card .dd-bulk-cb:checked')].map(el => el.value).filter(Boolean);
  }
  function updateBulkCount_() {
    const n = selectedBulkSerials_().length;
    const countEl = document.querySelector('#dd-bulk-count');
    if (countEl) countEl.textContent = '已選 ' + n + ' 筆';
    const go = document.querySelector('#dd-bulk-go');
    if (go) go.disabled = n === 0;
  }
  function setBulkChecks_(pred) {
    document.querySelectorAll('#list-container .card .dd-bulk-cb').forEach(inp => {
      const card = inp.closest('.card');
      inp.checked = !!(card && pred(card));
    });
    updateBulkCount_();
  }
  function decorateBulkCards_() {
    document.querySelectorAll('#list-container .card').forEach(card => {
      const st = card.dataset.status || '';
      const archivable = isPassStatus(st) || isRejectStatus(st);
      card.classList.toggle('dd-bulk-dim', !archivable);
      card.classList.toggle('dd-bulk-ready', archivable);
      let pick = card.querySelector('.dd-bulk-pick');
      if (!archivable) { if (pick) pick.remove(); return; }
      const serial = card.dataset.serial || (card.id || '').replace(/^card-/, '');
      if (!pick) {
        pick = document.createElement('label');
        pick.className = 'dd-bulk-pick';
        pick.innerHTML = `<input type="checkbox" class="dd-bulk-cb" value="${esc(serial)}"><span class="dd-bulk-pick-txt">選取</span>`;
        const head = card.querySelector('.card-header') || card;
        head.insertBefore(pick, head.firstChild);
        pick.querySelector('input').addEventListener('change', updateBulkCount_);
      } else {
        const inp = pick.querySelector('input');
        if (inp) inp.value = serial;
      }
    });
    updateBulkCount_();
  }
  async function confirmBulkArchive_() {
    const serials = selectedBulkSerials_();
    if (!serials.length) return;
    const ok = window.DAIDIAO_AUTO_CONFIRM ? true : await confirmBox('確認批量封存', ['確定封存所選 ' + serials.length + ' 筆？', '封存後可在封存管理取消封存。']);
    if (!ok) return;
    const go = document.querySelector('#dd-bulk-go');
    if (go) go.disabled = true;
    const kind = bulkMode_.kind;
    const onDone = bulkMode_.onDone;
    google.script.run
      .withSuccessHandler(r => {
        const msg = (r && r.message) ? r.message : (r && r.archived ? ('已封存 ' + r.archived + ' 筆') : '完成');
        exitBulkArchiveMode();
        if (typeof onDone === 'function') onDone();
        if (window.DaidiaoUI && DaidiaoUI.alertBox) DaidiaoUI.alertBox(msg); else alert(msg);
      })
      .withFailureHandler(err => {
        if (go) go.disabled = false;
        alert(err && err.message ? err.message : String(err));
      })
      .bulkArchive(kind, { serials });
  }
  let bulkMode_ = { on: false, kind: '', onDone: null };
  function enterBulkArchiveMode(kind, onDone) {
    bulkMode_ = { on: true, kind: kind || 'swap', onDone: onDone || null };
    document.body.classList.add('dd-bulk-mode');
    ensureBulkBar_().hidden = false;
    decorateBulkCards_();
  }
  function exitBulkArchiveMode() {
    bulkMode_.on = false;
    document.body.classList.remove('dd-bulk-mode');
    const bar = document.getElementById('dd-bulk-bar');
    if (bar) bar.hidden = true;
    document.querySelectorAll('#list-container .card').forEach(card => {
      card.classList.remove('dd-bulk-dim', 'dd-bulk-ready');
      const pick = card.querySelector('.dd-bulk-pick');
      if (pick) pick.remove();
    });
  }
  function syncBulkArchiveMode() {
    if (!bulkMode_.on) return;
    document.body.classList.add('dd-bulk-mode');
    ensureBulkBar_().hidden = false;
    decorateBulkCards_();
  }

  function mountAll() { mountOpenWindowGate(); mountHeaderMeta(); mountClock(); mountFundPanel(); mountDateMode(); mountQueryTimetable(); mountAdminLinks(); mountOneLineHeaders(); mountSubSwitch(); mountPrintTargetToggle(); mountGlassDatePicker(); mountScheduleModal(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountAll); else mountAll();

  /** [修正] 送出前確認按「返回修改」→ 不是錯誤（頁面的失敗處理先判斷這個） */
  function isCancelled(e) { return !!e && e.code === 'CANCELLED'; }
  window.DaidiaoUI = { isCancelled, beforeCall, decorateCell, confirmBox, promptBox, alertBox, esc, page, mountDateRequired, requireDate, todayStr, weekKey, dayIndex, afterRender, restoreMarks, cachedFor, refreshSchedule, teacherName, offerWithdraw, hideWithdraw, collectSubForm: collectSubForm_, openAuditEditModal, formatTaipeiClock: formatTaipeiClock_, auditDecisionHtml, auditRejectReasonHtml, enterBulkArchiveMode, exitBulkArchiveMode, syncBulkArchiveMode, isPassStatus, isRejectStatus, isPendingStatus, statusLabel, openAdminTtModal, closeAdminTtModal, linkTeacherNames };
})();
