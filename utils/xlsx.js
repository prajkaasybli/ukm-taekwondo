// ============================================
// PENULIS FILE EXCEL (.xlsx) TANPA PAKET TAMBAHAN
// ============================================
// Membuat file .xlsx asli (bukan CSV) hanya dengan modul bawaan Node (zlib).
// Keuntungan dibanding CSV:
//  - Terbuka rapi di Excel, Google Sheets, dan LibreOffice tanpa masalah pemisah koma/titik koma
//    (Excel dengan pengaturan regional Indonesia sering membuka CSV dalam satu kolom).
//  - Nomor HP dan NIM tetap berupa teks, jadi angka 0 di depan tidak hilang.
//  - Semua isi sel ditulis sebagai TEKS. Nama yang diawali "=", "+", "-", atau "@" (misalnya
//    "=HYPERLINK(...)" yang diketik penyerang di form pendaftaran) tidak dijalankan sebagai rumus.
//
// Contoh:
//   const buf = buildXlsx({
//     sheetName: 'Anggota',
//     columns: [
//       { header: 'No', key: 'no', type: 'number', align: 'center', width: 6 },
//       { header: 'Nama', key: 'nama' },
//     ],
//     rows: [{ no: 1, nama: 'Budi' }],
//   });

'use strict';
const zlib = require('zlib');

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAX_CELL_CHARS = 32767; // batas satu sel di Excel

// ---------- ZIP ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// entries: [{ name: 'xl/workbook.xml', data: Buffer }]
function zip(entries, now = new Date()) {
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.data;
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // versi minimum
    lh.writeUInt16LE(0x0800, 6); // nama file UTF-8
    lh.writeUInt16LE(8, 8); // metode: deflate
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);

    offset += 30 + name.length + comp.length;
  }

  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------- XML ----------
// Karakter kontrol dan surrogate yatim membuat Excel menolak file ("file rusak"), jadi dibuang.
function xmlText(value) {
  return String(value == null ? '' : value)
    .slice(0, MAX_CELL_CHARS)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Nama sheet: maks 31 karakter, tanpa [ ] : * ? / \ dan tanda petik
function safeSheetName(name) {
  const cleaned = String(name || 'Sheet1').replace(/[\[\]:*?/\\']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);
  return cleaned || 'Sheet1';
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function stylesXml(headerColor) {
  return (
    XML_HEAD +
    `<styleSheet xmlns="${NS_MAIN}">` +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    `<fill><patternFill patternType="solid"><fgColor rgb="${headerColor}"/><bgColor indexed="64"/></patternFill></fill>` +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

const STYLE_DEFAULT = 0;
const STYLE_HEADER = 1;
const STYLE_CENTER = 2;

function textCell(ref, value, style) {
  const s = style ? ` s="${style}"` : '';
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
}

function numberCell(ref, value, style) {
  const s = style ? ` s="${style}"` : '';
  return `<c r="${ref}"${s}><v>${Number(value)}</v></c>`;
}

// columns: [{ header, key, width?, type?: 'text' | 'number', align?: 'center' }]
// rows: array objek; nilai diambil lewat key kolom
function buildXlsx({ sheetName = 'Sheet1', columns, rows = [], headerColor = 'FF198754' }) {
  if (!Array.isArray(columns) || columns.length === 0) throw new Error('buildXlsx: columns wajib diisi');
  const name = safeSheetName(sheetName);
  const lastCol = colName(columns.length - 1);
  const lastRow = rows.length + 1;

  // Lebar kolom: dari isi terpanjang, dibatasi 8-60 karakter (kecuali ditentukan sendiri)
  const widths = columns.map((c, ci) => {
    if (c.width) return c.width;
    let max = String(c.header).length + 4;
    for (const r of rows) {
      const v = r[c.key];
      if (v != null) max = Math.max(max, String(v).length + 2);
    }
    return Math.min(60, Math.max(8, max));
  });

  const colsXml = '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';

  let sheetData = '<sheetData>';
  sheetData += '<row r="1" ht="22" customHeight="1">' + columns.map((c, ci) => textCell(`${colName(ci)}1`, c.header, STYLE_HEADER)).join('') + '</row>';
  rows.forEach((row, ri) => {
    const r = ri + 2;
    let cells = '';
    columns.forEach((c, ci) => {
      const v = row[c.key];
      if (v == null || v === '') return; // sel kosong tidak ditulis
      const ref = `${colName(ci)}${r}`;
      const style = c.align === 'center' ? STYLE_CENTER : STYLE_DEFAULT;
      if (c.type === 'number' && /^-?\d+(\.\d+)?$/.test(String(v).trim())) cells += numberCell(ref, String(v).trim(), style);
      else cells += textCell(ref, v, style);
    });
    sheetData += `<row r="${r}">${cells}</row>`;
  });
  sheetData += '</sheetData>';

  const sheetXml =
    XML_HEAD +
    `<worksheet xmlns="${NS_MAIN}">` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    colsXml +
    sheetData +
    `<autoFilter ref="A1:${lastCol}${lastRow}"/>` +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    // Hilangkan segitiga hijau "angka disimpan sebagai teks" untuk NIM dan nomor HP
    `<ignoredErrors><ignoredError sqref="A1:${lastCol}${lastRow}" numberStoredAsText="1"/></ignoredErrors>` +
    '</worksheet>';

  const workbookXml =
    XML_HEAD +
    `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    '<bookViews><workbookView/></bookViews>' +
    `<sheets><sheet name="${xmlText(name)}" sheetId="1" r:id="rId1"/></sheets>` +
    `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xmlText(name)}'!$A$1:$${lastCol}$${lastRow}</definedName></definedNames>` +
    '</workbook>';

  const workbookRels =
    XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const rootRels =
    XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const contentTypes =
    XML_HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const buf = (s) => Buffer.from(s, 'utf8');
  return zip([
    { name: '[Content_Types].xml', data: buf(contentTypes) },
    { name: '_rels/.rels', data: buf(rootRels) },
    { name: 'xl/workbook.xml', data: buf(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: buf(workbookRels) },
    { name: 'xl/styles.xml', data: buf(stylesXml(headerColor)) },
    { name: 'xl/worksheets/sheet1.xml', data: buf(sheetXml) },
  ]);
}

module.exports = { buildXlsx, _internal: { crc32, zip, xmlText, colName, safeSheetName } };
