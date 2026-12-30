const { Op } = require('sequelize');
const User = require('../models/User');
const Kegiatan = require('../models/Kegiatan');
const Prestasi = require('../models/Prestasi');
const Anggota = require('../models/Anggota');
const bcrypt = require('bcryptjs');
const { startSession, endSession } = require('../middleware/auth');

// Cost bcrypt untuk hash palsu. Samakan dengan cost password admin Anda (umumnya 10)
// supaya waktu respons "username tidak ada" sama dengan "password salah".
const DUMMY_HASH = bcrypt.hashSync('password-palsu-untuk-menyamakan-waktu', 10);

// Pastikan input berupa teks (mencegah kiriman berbentuk objek/array)
const str = (v) => (typeof v === 'string' ? v : '');

// ------------------------------------------------------------
// Pembatas percobaan login PER AKUN (melengkapi pembatas per IP di app.js).
// 10 kali gagal untuk username yang sama -> dikunci 15 menit, dari IP mana pun.
// Dihitung berdasarkan teks username yang diketik (ada atau tidak di database),
// jadi tidak membocorkan username mana yang benar-benar ada.
// Catatan: disimpan di memori; reset saat server restart.
// ------------------------------------------------------------
const LOCK_MAX_FAILS = 10;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map(); // username huruf kecil -> { count, resetAt }

function isLocked(key) {
  const e = failedLogins.get(key);
  if (!e) return false;
  if (Date.now() > e.resetAt) {
    failedLogins.delete(key);
    return false;
  }
  return e.count >= LOCK_MAX_FAILS;
}

function recordFail(key) {
  const now = Date.now();
  if (failedLogins.size > 1000) {
    for (const [k, v] of failedLogins) if (now > v.resetAt) failedLogins.delete(k);
  }
  const e = failedLogins.get(key);
  if (!e || now > e.resetAt) failedLogins.set(key, { count: 1, resetAt: now + LOCK_WINDOW_MS });
  else e.count += 1;
}

// Jalankan promise dengan batas waktu; timer dibersihkan setelah selesai
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Query timeout (${ms / 1000} detik)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// GET /admin/login  (redirect jika sudah login ditangani checkNotAuth di route)
exports.getLogin = (req, res) => {
  // `user` tidak perlu dikirim: sudah tersedia otomatis di semua view dari app.js
  res.render('admin/login', { title: 'Login Admin' });
};

// POST /admin/login  (dibatasi 20 percobaan / 15 menit per IP di app.js)
exports.postLogin = async (req, res) => {
  try {
    const username = str(req.body.username).trim();
    const password = str(req.body.password);
    const key = username.toLowerCase().slice(0, 100);

    if (isLocked(key)) {
      req.flash('error_msg', '❌ Terlalu banyak percobaan gagal. Silakan coba lagi dalam 15 menit.');
      return res.redirect('/admin/login');
    }

    const inputValid = username.length > 0 && username.length <= 100 && password.length > 0 && password.length <= 128;
    const admin = inputValid ? await User.findOne({ where: { username, role: 'admin' } }) : null;

    // bcrypt SELALU dijalankan (hash palsu bila username tidak ada) agar waktu respons seragam
    const hash = admin && admin.password ? admin.password : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hash);

    if (!inputValid || !admin || !isMatch) {
      recordFail(key);
      console.warn(`[LOGIN-ADMIN] Gagal dari IP ${req.ip}`);
      // Satu pesan untuk semua kegagalan
      req.flash('error_msg', '❌ Username atau password salah');
      return res.redirect('/admin/login');
    }

    failedLogins.delete(key);

    // Buat ID sesi baru saat login (mencegah session fixation) dan simpan sebelum redirect
    await startSession(req, {
      adminLoggedIn: true,
      adminId: admin.id_user,
      adminUsername: admin.username,
    });

    console.log(`[LOGIN-ADMIN] Berhasil: ${admin.username} dari IP ${req.ip}`);
    req.flash('success_msg', '✅ Login berhasil!');
    return res.redirect('/admin/dashboard');
  } catch (error) {
    console.error('Login error:', error);
    req.flash('error_msg', '❌ Terjadi kesalahan server');
    return res.redirect('/admin/login');
  }
};

// GET /admin/dashboard
exports.getDashboard = async (req, res) => {
  try {
    const [jumlahAnggota, jumlahKegiatan, jumlahPendaftaran, jumlahJadwal, jumlahPrestasi] =
      await withTimeout(
        Promise.all([
          Anggota.count({ include: [{ model: User, as: 'akun', where: { role: 'anggota' } }] }),
          Kegiatan.count({ where: { tipe: { [Op.ne]: 'latihan' } } }),
          Anggota.count({ where: { status: 'Pending' }, include: [{ model: User, as: 'akun', where: { role: 'pengunjung' } }] }),
          Kegiatan.count({ where: { tipe: 'latihan' } }),
          Prestasi.count(),
        ]),
        10000
      );

    res.render('admin/dashboard', {
      title: 'Dashboard Admin',
      jumlahAnggota, jumlahKegiatan, jumlahPendaftaran,
      jumlahJadwal, jumlahPrestasi,
    });
  } catch (error) {
    console.error('[DB] Dashboard error:', error.message);
    // Fallback: render tanpa angka agar admin tetap bisa mengakses dashboard
    res.render('admin/dashboard', {
      title: 'Dashboard Admin',
      jumlahAnggota: '-', jumlahKegiatan: '-',
      jumlahPendaftaran: '-', jumlahJadwal: '-', jumlahPrestasi: '-',
    });
  }
};

// Logout (GET dan POST memakai fungsi yang sama, lihat adminRoutes.js)
exports.logout = async (req, res) => {
  try {
    await endSession(req, res); // hapus sesi di server + cookie "taveja.sid" di browser
  } catch (err) {
    console.error('Logout error:', err);
  }
  res.redirect('/admin/login');
};
