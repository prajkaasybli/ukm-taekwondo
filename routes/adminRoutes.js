const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { checkAuth, checkNotAuth } = require('../middleware/auth');

// Login: halaman login hanya untuk yang belum login.
// Pembatas percobaan login (per IP) dipasang di app.js, dan per akun di adminController.
router.get('/login', checkNotAuth, adminController.getLogin);
router.post('/login', adminController.postLogin);

// Dashboard & Logout: harus login
router.get('/dashboard', checkAuth, adminController.getDashboard);

// Logout lewat GET dipertahankan agar tombol logout yang sekarang tetap jalan.
// Nanti ubah tombolnya menjadi form POST (dengan token CSRF), lalu hapus baris GET ini.
router.get('/logout', checkAuth, adminController.logout);
router.post('/logout', checkAuth, adminController.logout);

module.exports = router;
