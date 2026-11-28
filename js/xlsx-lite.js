/**
 * xlsx-lite.js — 零依賴純前端 .xlsx / .xlsm 讀寫（瀏覽器內建 DecompressionStream / CompressionStream）
 * 讀：const wb = await window.XlsxLite.read(arrayBuffer);
 *     回傳 { sheetNames: string[], sheets: { [sheetName]: string[][] } }
 * 寫：const buf = await window.XlsxLite.write([{ name, rows: string[][] }, ...]);
 *     回傳 ArrayBuffer（可再包成 Blob 下載）
 */
(function () {
  const TD = new TextDecoder('utf-8');

  async function inflateRaw(u8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('您的瀏覽器版本過舊，不支援內建解壓縮功能，請改用新版 Chrome / Edge');
    }
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    w.write(u8);
    w.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  function parseZipEntries(buf) {
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    // Find End of Central Directory (0x06054b50)
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('無效的 Excel (.xlsx/.xlsm) 檔案格式');
    const total = dv.getUint16(eocd + 10, true);
    let pos = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let i = 0; i < total; i++) {
      if (dv.getUint32(pos, true) !== 0x02014b50) break;
      const method = dv.getUint16(pos + 10, true);
      const compSize = dv.getUint32(pos + 20, true);
      const nameLen = dv.getUint16(pos + 28, true);
      const extraLen = dv.getUint16(pos + 30, true);
      const commentLen = dv.getUint16(pos + 32, true);
      const localOff = dv.getUint32(pos + 42, true);
      const name = TD.decode(u8.subarray(pos + 46, pos + 46 + nameLen));
      entries[name] = { method, compSize, localOff };
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return {
      has(name) { return !!entries[name]; },
      async readText(name) {
        const e = entries[name];
        if (!e) return '';
        const lOff = e.localOff;
        if (dv.getUint32(lOff, true) !== 0x04034b50) throw new Error('ZIP 檔案結構損毀');
        const fnLen = dv.getUint16(lOff + 26, true);
        const exLen = dv.getUint16(lOff + 28, true);
        const dataStart = lOff + 30 + fnLen + exLen;
        const slice = u8.subarray(dataStart, dataStart + e.compSize);
        let raw;
        if (e.method === 0) raw = slice;
        else if (e.method === 8) raw = await inflateRaw(slice);
        else throw new Error('不支援的 ZIP 壓縮方式：' + e.method);
        return TD.decode(raw);
      }
    };
  }

  function colIndex(ref) {
    let n = 0;
    for (let i = 0; i < ref.length; i++) {
      const code = ref.charCodeAt(i);
      if (code >= 65 && code <= 90) n = n * 26 + (code - 64);
      else break;
    }
    return n - 1;
  }

  function parseXml(str) {
    return new DOMParser().parseFromString(str, 'application/xml');
  }

  function parseSharedStrings(xmlText) {
    if (!xmlText) return [];
    const doc = parseXml(xmlText);
    const sis = doc.getElementsByTagName('si');
    const out = new Array(sis.length);
    for (let i = 0; i < sis.length; i++) {
      const ts = sis[i].getElementsByTagName('t');
      let s = '';
      for (let j = 0; j < ts.length; j++) s += ts[j].textContent || '';
      out[i] = s;
    }
    return out;
  }

  function parseSheet(xmlText, ss) {
    const doc = parseXml(xmlText);
    const rowEls = doc.getElementsByTagName('row');
    const grid = [];
    for (let i = 0; i < rowEls.length; i++) {
      const rEl = rowEls[i];
      const rIdx = (parseInt(rEl.getAttribute('r'), 10) || (i + 1)) - 1;
      const cells = rEl.getElementsByTagName('c');
      const row = grid[rIdx] || [];
      let fallbackCol = 0;
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const ref = c.getAttribute('r');
        const ci = ref ? colIndex(ref) : fallbackCol;
        fallbackCol = ci + 1;
        const t = c.getAttribute('t') || '';
        let val = '';
        if (t === 'inlineStr') {
          const ts = c.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) val += ts[k].textContent || '';
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          const raw = vEl ? (vEl.textContent || '') : '';
          if (t === 's' && raw !== '') val = ss[parseInt(raw, 10)] || '';
          else val = raw;
        }
        row[ci] = String(val).trim();
      }
      grid[rIdx] = row;
    }
    return grid;
  }

  async function read(arrayBuffer) {
    const zip = await parseZipEntries(arrayBuffer);
    const ss = zip.has('xl/sharedStrings.xml') ? parseSharedStrings(await zip.readText('xl/sharedStrings.xml')) : [];
    const wbDoc = parseXml(await zip.readText('xl/workbook.xml'));
    const relDoc = parseXml(await zip.readText('xl/_rels/workbook.xml.rels'));
    const relMap = {};
    const rels = relDoc.getElementsByTagName('Relationship');
    for (let i = 0; i < rels.length; i++) {
      relMap[rels[i].getAttribute('Id')] = rels[i].getAttribute('Target');
    }
    const sheetEls = wbDoc.getElementsByTagName('sheet');
    const sheetNames = [];
    const sheets = {};
    for (let i = 0; i < sheetEls.length; i++) {
      const sh = sheetEls[i];
      const name = sh.getAttribute('name');
      const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = (relMap[rid] || '').replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = 'xl/' + target;
      if (!zip.has(target)) continue;
      sheetNames.push(name);
      sheets[name] = parseSheet(await zip.readText(target), ss);
    }
    return { sheetNames, sheets };
  }


  // ------------------------------------------------------------------ 寫出
  const TE = new TextEncoder();

  function colRef_(r1, c0) {
    let n = c0 + 1, s = '';
    while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
    return s + r1;
  }
  function xmlEsc_(s) {
    return String(s == null ? '' : s)
      .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }
  function safeSheetName_(name, used) {
    let n = String(name == null ? '' : name).replace(/[:\\/?*\[\]]/g, '＿').trim() || 'Sheet';
    if (n.length > 31) n = n.slice(0, 31);
    const base = n;
    let i = 2;
    while (used.has(n)) {
      const suf = '_' + i++;
      n = (base.slice(0, Math.max(1, 31 - suf.length)) + suf);
    }
    used.add(n);
    return n;
  }
  const CRC_TABLE_ = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32_(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE_[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  async function deflateRaw_(u8) {
    if (typeof CompressionStream === 'undefined') return { bytes: u8, method: 0 };
    try {
      const cs = new CompressionStream('deflate-raw');
      const w = cs.writable.getWriter();
      w.write(u8);
      w.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      return { bytes: new Uint8Array(buf), method: 8 };
    } catch (e) {
      return { bytes: u8, method: 0 };
    }
  }
  async function zipStore_(files) {
    // files: [{ name, text }]
    const encoded = [];
    for (const f of files) {
      const raw = TE.encode(f.text);
      const comp = await deflateRaw_(raw);
      encoded.push({ name: f.name, raw, comp: comp.bytes, method: comp.method, crc: crc32_(raw) });
    }
    const encNames = encoded.map(f => TE.encode(f.name));
    let localSize = 0;
    encoded.forEach((f, i) => { localSize += 30 + encNames[i].length + f.comp.length; });
    let centralSize = 0;
    encoded.forEach((f, i) => { centralSize += 46 + encNames[i].length; });
    const out = new Uint8Array(localSize + centralSize + 22);
    const dv = new DataView(out.buffer);
    let p = 0;
    const localOff = [];
    encoded.forEach((f, i) => {
      localOff.push(p);
      const nm = encNames[i];
      dv.setUint32(p, 0x04034b50, true);
      dv.setUint16(p + 4, 20, true);
      dv.setUint16(p + 6, 0, true);
      dv.setUint16(p + 8, f.method, true);
      dv.setUint16(p + 10, 0, true);
      dv.setUint16(p + 12, 0, true);
      dv.setUint32(p + 14, f.crc, true);
      dv.setUint32(p + 18, f.comp.length, true);
      dv.setUint32(p + 22, f.raw.length, true);
      dv.setUint16(p + 26, nm.length, true);
      dv.setUint16(p + 28, 0, true);
      out.set(nm, p + 30);
      out.set(f.comp, p + 30 + nm.length);
      p += 30 + nm.length + f.comp.length;
    });
    const centralStart = p;
    encoded.forEach((f, i) => {
      const nm = encNames[i];
      dv.setUint32(p, 0x02014b50, true);
      dv.setUint16(p + 4, 20, true);
      dv.setUint16(p + 6, 20, true);
      dv.setUint16(p + 8, 0, true);
      dv.setUint16(p + 10, f.method, true);
      dv.setUint16(p + 12, 0, true);
      dv.setUint16(p + 14, 0, true);
      dv.setUint32(p + 16, f.crc, true);
      dv.setUint32(p + 20, f.comp.length, true);
      dv.setUint32(p + 24, f.raw.length, true);
      dv.setUint16(p + 28, nm.length, true);
      dv.setUint16(p + 30, 0, true);
      dv.setUint16(p + 32, 0, true);
      dv.setUint16(p + 34, 0, true);
      dv.setUint16(p + 36, 0, true);
      dv.setUint32(p + 38, 0, true);
      dv.setUint32(p + 42, localOff[i], true);
      out.set(nm, p + 46);
      p += 46 + nm.length;
    });
    dv.setUint32(p, 0x06054b50, true);
    dv.setUint16(p + 4, 0, true);
    dv.setUint16(p + 6, 0, true);
    dv.setUint16(p + 8, encoded.length, true);
    dv.setUint16(p + 10, encoded.length, true);
    dv.setUint32(p + 12, p - centralStart, true);
    dv.setUint32(p + 16, centralStart, true);
    dv.setUint16(p + 20, 0, true);
    return out.buffer;
  }

  function sheetXml_(rows) {
    const parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'];
    (rows || []).forEach((row, ri) => {
      const r1 = ri + 1;
      parts.push('<row r="' + r1 + '">');
      (row || []).forEach((val, ci) => {
        const t = xmlEsc_(val);
        parts.push('<c r="' + colRef_(r1, ci) + '" t="inlineStr"><is><t xml:space="preserve">' + t + '</t></is></c>');
      });
      parts.push('</row>');
    });
    parts.push('</sheetData></worksheet>');
    return parts.join('');
  }

  async function write(sheets) {
    const list = Array.isArray(sheets) ? sheets : [];
    if (!list.length) throw new Error('沒有可匯出的工作表');
    const used = new Set();
    const named = list.map((s, i) => ({
      name: safeSheetName_(s && s.name, used),
      rows: (s && s.rows) || []
    }));
    const files = [];
    files.push({ name: '[Content_Types].xml', text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      named.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
      '</Types>' });
    files.push({ name: '_rels/.rels', text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>' });
    files.push({ name: 'xl/workbook.xml', text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
      named.map((s, i) => '<sheet name="' + xmlEsc_(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
      '</sheets></workbook>' });
    files.push({ name: 'xl/_rels/workbook.xml.rels', text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      named.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
      '</Relationships>' });
    named.forEach((s, i) => {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml_(s.rows) });
    });
    return zipStore_(files);
  }

  window.XlsxLite = { read, write };
})();
