// ============================================
// RATE LIMITER (anti brute force & spam)
// ============================================
// Catatan: login yang gagal di aplikasi ini berakhir dengan redirect (status 302),
// jadi limiter ini menghitung SEMUA percobaan POST (bukan hanya yang berstatus error).

const rateLimit = require('express-rate-limit');

function makeLimiter({ windowMs, limit, message, redirectBack }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => {
      // Jika session + flash sudah terpasang, tampilkan pesan di halaman form
      if (redirectBack && typeof req.flash === 'function') {
        req.flash('error_msg', message);
        return res.redirect(req.originalUrl.split('?')[0]);
      }
      return res.status(429).type('text/plain; charset=utf-8').send(message);
    },
  });
}

// Pembatas umum untuk semua halaman dinamis (file statis tidak dihitung)
exports.globalLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  message: 'Terlalu banyak permintaan dari alamat IP Anda. Coba lagi beberapa menit lagi.',
  redirectBack: false,
});

// Login admin & anggota: 20 percobaan / 15 menit per IP
// (dibuat longgar karena banyak mahasiswa bisa memakai satu IP kampus yang sama)
exports.authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 15 menit.',
  redirectBack: true,
});

// Registrasi akun anggota
exports.registerLimiter = makeLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: 'Terlalu banyak percobaan registrasi. Silakan coba lagi dalam 1 jam.',
  redirectBack: true,
});

// Submit prestasi (upload file)
exports.submitLimiter = makeLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  message: 'Terlalu banyak pengiriman data. Silakan coba lagi dalam 1 jam.',
  redirectBack: true,
});
