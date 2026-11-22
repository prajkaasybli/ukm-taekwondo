const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const pendaftaranController = require('../controllers/pendaftaranController');
const { checkAuth } = require('../middleware/auth');

// Form pendaftaran terbuka untuk umum, jadi dibatasi dari spam: 30 kiriman per jam per alamat IP.
// Angkanya longgar karena saat open recruitment banyak mahasiswa bisa memakai satu IP kampus yang sama.
const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => {
    req.flash('error_msg', 'Terlalu banyak pengiriman dari jaringan ini. Silakan coba lagi dalam 1 jam.');
    res.redirect('/daftar/form');
  },
});

// Publik
router.get('/form', pendaftaranController.getFormPendaftaran);
router.post('/submit', submitLimiter, pendaftaranController.submitPendaftaran);
router.get('/berhasil', pendaftaranController.getBerhasil);

// Admin
router.get('/admin', checkAuth, pendaftaranController.getPendaftaranAdmin);
// Verifikasi mengubah data, jadi memakai POST (bukan link GET). Form-nya membawa token CSRF.
router.post('/admin/verify/:id/:action', checkAuth, pendaftaranController.verifyPendaftaran);

module.exports = router;
