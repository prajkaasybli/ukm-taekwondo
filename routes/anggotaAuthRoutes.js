const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const User = require('../models/User');
const Anggota = require('../models/Anggota');
const { startSession, endSession, checkNotMemberAuth } = require('../middleware/auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Cost 10 = sama dengan hash password anggota yang sudah ada (kode lama memakai 10).
// Jangan dinaikkan sebelum semua hash lama diganti: cost yang berbeda membuat waktu respons
// "email tidak ada" berbeda dari "email ada", dan itu membocorkan email mana yang terdaftar.
const BCRYPT_COST = 10;

// Hash palsu: dipakai saat email tidak ditemukan, supaya waktu respons sama dengan
// email yang ada. Tanpa ini, penyerang bisa menebak email mana yang terdaftar dari kecepatan responsnya.
const DUMMY_HASH = bcrypt.hashSync('password-palsu-untuk-menyamakan-waktu', BCRYPT_COST);

// Pastikan input berupa teks (mencegah kiriman berbentuk objek/array seperti email[]=x)
const str = (v) => (typeof v === 'string' ? v : '');

// GET /anggota/login
router.get('/login', checkNotMemberAuth, (req, res) => {
  // `user` tidak perlu dikirim lagi: sudah tersedia otomatis di semua view dari app.js
  res.render('public/anggota-login', { title: 'Login Anggota' });
});

// POST /anggota/login  (dibatasi 20 percobaan / 15 menit per IP di app.js)
router.post('/login', async (req, res) => {
  try {
    const email = str(req.body.email).trim().toLowerCase();
    const password = str(req.body.password);

    const inputValid = EMAIL_RE.test(email) && email.length <= 254 && password.length > 0 && password.length <= 128;
    const anggota = inputValid ? await User.findOne({ where: { email, role: 'anggota' }, include: 'profil' }) : null;

    // bcrypt SELALU dijalankan (pakai hash palsu bila akun tidak ada) agar waktu respons seragam
    const hash = anggota && anggota.password ? anggota.password : DUMMY_HASH;
    const isMatch = await bcrypt.compare(password, hash);

    if (!inputValid || !anggota || !anggota.password || !isMatch) {
      // Satu pesan untuk semua kegagalan: tidak membocorkan apakah email terdaftar
      req.flash('error_msg', '❌ Email atau password salah.');
      return res.redirect('/anggota/login');
    }

    // Buat ID sesi baru saat login (mencegah session fixation)
    await startSession(req, {
      anggotaId: anggota.id_user,
      anggotaNama: anggota.profil.nama,
      anggotaEmail: anggota.email,
      isLoggedIn: true,
    });

    req.flash('success_msg', `✅ Selamat datang, ${anggota.profil.nama}!`);
    return res.redirect('/');
  } catch (err) {
    console.error('Login error:', err);
    req.flash('error_msg', '❌ Terjadi kesalahan server');
    return res.redirect('/anggota/login');
  }
});

// GET /anggota/register
router.get('/register', checkNotMemberAuth, (req, res) => {
  res.render('public/anggota-register', { title: 'Registrasi Akun Anggota' });
});

// POST /anggota/register
router.post('/register', async (req, res) => {
  const gagal = (pesan) => {
    req.flash('error_msg', pesan);
    return res.redirect('/anggota/register');
  };

  try {
    const nim = str(req.body.nim).trim();
    const email = str(req.body.email).trim().toLowerCase();
    const password = str(req.body.password);
    const confirmPassword = str(req.body.confirmPassword);

    // Validasi input
    if (!nim || nim.length > 30) return gagal('❌ NIM tidak valid.');
    if (!EMAIL_RE.test(email) || email.length > 254) return gagal('❌ Format email tidak valid.');
    // bcrypt hanya membaca 72 byte pertama, jadi batasi di angka itu
    if (password.length < 8 || Buffer.byteLength(password) > 72) {
      return gagal('❌ Password minimal 8 karakter dan maksimal 72 karakter.');
    }
    if (password !== confirmPassword) return gagal('❌ Password tidak cocok!');

    // Cek apakah NIM terdaftar di database anggota
    const profil = await Anggota.findOne({ where: { nim }, include: [{ model: User, as: 'akun', where: { role: 'anggota' } }] });
    const anggota = profil && profil.akun;
    if (!anggota) return gagal('❌ NIM tidak terdaftar. Anda bukan anggota UKM Taekwondo.');

    // Cek apakah anggota ini sudah punya akun
    if (anggota.email) {
      req.flash('error_msg', '❌ Anggota dengan NIM ini sudah memiliki akun. Silakan login.');
      return res.redirect('/anggota/login');
    }

    // Email tidak boleh dipakai akun lain (jika ganda, login bisa tertukar ke akun orang lain)
    const emailDipakai = await User.findOne({ where: { email } });
    if (emailDipakai) return gagal('❌ Email ini sudah digunakan oleh akun lain.');

    const hashedPassword = await bcrypt.hash(password, BCRYPT_COST);

    // Update hanya jika akun BELUM punya email. Dua pendaftaran bersamaan tidak bisa saling menimpa.
    const [jumlahUpdate] = await User.update(
      { email, password: hashedPassword },
      { where: { id_user: anggota.id_user, email: { [Op.or]: [null, ''] } } }
    );
    if (!jumlahUpdate) {
      req.flash('error_msg', '❌ Anggota dengan NIM ini sudah memiliki akun. Silakan login.');
      return res.redirect('/anggota/login');
    }

    req.flash('success_msg', '✅ Registrasi berhasil! Silakan login.');
    return res.redirect('/anggota/login');
  } catch (err) {
    console.error('Register error:', err);
    return gagal('❌ Terjadi kesalahan server');
  }
});

// Logout. GET dipertahankan agar link di navbar saat ini tetap jalan.
// POST disediakan untuk nanti: ubah tombol logout menjadi form POST + token CSRF, lalu hapus route GET.
const logout = async (req, res) => {
  try {
    await endSession(req, res); // hapus sesi di server + cookie "taveja.sid" di browser
  } catch (err) {
    console.error('Logout error:', err);
  }
  res.redirect('/');
};
router.get('/logout', logout);
router.post('/logout', logout);

module.exports = router;
