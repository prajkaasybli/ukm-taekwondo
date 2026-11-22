// ============================================
// PENULIS FILE WORD (.docx) TANPA PAKET TAMBAHAN
// ============================================
// Membuat dokumen Word berisi judul + tabel, memakai fungsi zip & escape XML yang sama
// dengan utils/xlsx.js (hanya modul bawaan Node, tidak perlu npm install).
//
// Contoh:
//   const buf = buildDocx({
//     title: 'Daftar Pendaftar',
//     lines: ['Kejuaraan A', '12 Januari 2026 | GOR Bulungan'],
//     columns: [
//       { header: 'No', key: 'no', width: 5, align: 'center' },
//       { header: 'Nama', key: 'nama', width: 25 },
//     ],
//     rows: [{ no: 1, nama: 'Budi' }],
//   });
//
// width = bobot relatif lebar kolom (bukan satuan tetap); total dibagi rata ke lebar halaman.

'use strict';
const { _internal } = require('./xlsx');

const { zip, xmlText } = _internal;

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// A4 (satuan twip: 1/20 poin). Landscape agar tabel banyak kolom tetap terbaca.
const PAGE_LONG = 16838;
const PAGE_SHORT = 11906;
const MARGIN = 720; // 1,27 cm

function run(text, { bold = false, size = 20, color = null } = {}) {
  const props =
    (bold ? '<w:b/>' : '') +
    (color ? `<w:color w:val="${color}"/>` : '') +
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
  return `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
}

function para(text, { bold = false, size = 20, color = null, align = 'left', after = 0 } = {}) {
  return (
    `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/><w:jc w:val="${align}"/></w:pPr>` +
    run(text, { bold, size, color }) +
    '</w:p>'
  );
}

function cell(text, width, { header = false, align = 'left' } = {}) {
  const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="198754"/>' : '';
  return (
    '<w:tc><w:tcPr>' +
    `<w:tcW w:w="${width}" w:type="dxa"/>` +
    shade +
    '<w:vAlign w:val="center"/></w:tcPr>' +
    para(text == null ? '' : text, {
      bold: header,
      size: 18,
      color: header ? 'FFFFFF' : null,
      align: header ? 'center' : align,
    }) +
    '</w:tc>'
  );
}

// options: { title, lines?: string[], columns, rows, landscape?: boolean }
function buildDocx({ title = '', lines = [], columns, rows = [], landscape = true }) {
  if (!Array.isArray(columns) || columns.length === 0) throw new Error('buildDocx: columns wajib diisi');

  const pageW = landscape ? PAGE_LONG : PAGE_SHORT;
  const pageH = landscape ? PAGE_SHORT : PAGE_LONG;
  const usable = pageW - MARGIN * 2;

  const totalWeight = columns.reduce((n, c) => n + (c.width || 15), 0);
  const widths = columns.map((c) => Math.floor((usable * (c.width || 15)) / totalWeight));

  const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="9CA3AF"/>`;
  const tblPr =
    '<w:tblPr>' +
    `<w:tblW w:w="${usable}" w:type="dxa"/>` +
    '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') + '</w:tblBorders>' +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar>' +
    '</w:tblPr>';
  const grid = '<w:tblGrid>' + widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('') + '</w:tblGrid>';

  // Baris judul kolom diulang di setiap halaman; baris data tidak terpotong antar halaman
  const headRow =
    '<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' +
    columns.map((c, i) => cell(c.header, widths[i], { header: true })).join('') +
    '</w:tr>';

  const bodyRows = rows.map((r, ri) => {
    const fill = ri % 2 === 1 ? '<w:shd w:val="clear" w:color="auto" w:fill="F0F7F3"/>' : '';
    return (
      '<w:tr><w:trPr><w:cantSplit/></w:trPr>' +
      columns
        .map((c, i) => {
          const v = r[c.key];
          return cell(v == null ? '' : v, widths[i], { align: c.align === 'center' ? 'center' : 'left' }).replace(
            '<w:vAlign',
            fill + '<w:vAlign'
          );
        })
        .join('') +
      '</w:tr>'
    );
  });

  const emptyRow = rows.length
    ? ''
    : `<w:tr><w:tc><w:tcPr><w:tcW w:w="${usable}" w:type="dxa"/><w:gridSpan w:val="${columns.length}"/></w:tcPr>${para('Belum ada data.', { align: 'center', size: 18 })}</w:tc></w:tr>`;

  const intro =
    (title ? para(title, { bold: true, size: 32, color: '064E3B', after: 80 }) : '') +
    lines.map((l) => para(l, { size: 20, color: '4B5563', after: 40 })).join('') +
    para('', { after: 120 });

  const documentXml =
    XML_HEAD +
    `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_REL}"><w:body>` +
    intro +
    `<w:tbl>${tblPr}${grid}${headRow}${bodyRows.join('')}${emptyRow}</w:tbl>` +
    para('', { after: 0 }) +
    '<w:sectPr>' +
    `<w:pgSz w:w="${pageW}" w:h="${pageH}"${landscape ? ' w:orient="landscape"' : ''}/>` +
    `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="360" w:footer="360" w:gutter="0"/>` +
    '</w:sectPr></w:body></w:document>';

  const stylesXml =
    XML_HEAD +
    `<w:styles xmlns:w="${NS_W}">` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/>' +
    '<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="id-ID"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '</w:styles>';

  const contentTypes =
    XML_HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const rootRels =
    XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRels =
    XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const buf = (s) => Buffer.from(s, 'utf8');
  return zip([
    { name: '[Content_Types].xml', data: buf(contentTypes) },
    { name: '_rels/.rels', data: buf(rootRels) },
    { name: 'word/document.xml', data: buf(documentXml) },
    { name: 'word/_rels/document.xml.rels', data: buf(docRels) },
    { name: 'word/styles.xml', data: buf(stylesXml) },
  ]);
}

module.exports = { buildDocx };
