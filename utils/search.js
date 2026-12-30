// ============================================
// UTILITAS PENCARIAN (dipakai halaman Kegiatan & Prestasi)
// ============================================
// - Kata kunci dibersihkan dan dibatasi panjangnya.
// - Karakter khusus LIKE (% _ \) di-escape, jadi mengetik "%" tidak mencocokkan semua baris.
// - Nilai dikirim sebagai parameter oleh Sequelize (bukan disambung ke teks SQL), jadi aman dari SQL injection.
// - Pencarian per kata: "budi nasional" = baris yang cocok dengan "budi" DAN "nasional"
//   (masing-masing boleh ada di kolom yang berbeda).
const { Op } = require('sequelize');

const MAX_LENGTH = 100;
const MAX_WORDS = 5;

// Ambil kata kunci dari query string. Nilai bukan teks (mis. ?q[]=a) dianggap kosong.
function cleanQuery(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ') // buang karakter kontrol
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LENGTH);
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, '\\$&');
}

// fields:
//   - teks biasa          -> LIKE %kata%  (boleh nama kolom di relasi: '$alias.kolom$')
//   - { numeric: 'tahun' } -> cocok persis jika kata berupa 4 angka (mis. "2024")
// Mengembalikan kondisi `where` Sequelize, atau null jika tidak ada kata kunci.
function buildSearchWhere(query, fields) {
  const q = cleanQuery(query);
  if (!q) return null;

  const words = q.split(' ').slice(0, MAX_WORDS);
  const perWord = words.map((word) => {
    const pattern = `%${escapeLike(word)}%`;
    const options = [];
    fields.forEach((field) => {
      if (typeof field === 'string') {
        options.push({ [field]: { [Op.like]: pattern } });
      } else if (field && field.numeric && /^\d{4}$/.test(word)) {
        options.push({ [field.numeric]: parseInt(word, 10) });
        // tahun juga bisa berasal dari tanggal di tabel relasi
        if (field.tanggal) options.push({ [field.tanggal]: { [Op.between]: [`${word}-01-01`, `${word}-12-31`] } });
      }
    });
    return { [Op.or]: options };
  });

  return { [Op.and]: perWord };
}

module.exports = { cleanQuery, escapeLike, buildSearchWhere, MAX_LENGTH, MAX_WORDS };