const express = require('express');
const router = express.Router();
const anggotaController = require('../controllers/anggotaController');
const upload = require('../middleware/upload');
const { checkAuth } = require('../middleware/auth');

// Foto anggota (JPG/PNG, maks 5MB) disimpan di public/uploads/anggota.
// Nama file diacak dan isi file diperiksa oleh upload.verifyUploads setelah tersimpan.
// (Versi lama hanya mempercayai tipe file dari browser dan memakai ekstensi asli.)
const anggotaUpload = upload.createUpload({
  foto: { dir: 'anggota', type: 'image' },
});
const fotoAnggota = anggotaUpload.single('foto');

// Public
router.get('/', anggotaController.getAnggotaPublic);
router.get('/profil/:id', anggotaController.getProfilPublic); // profil + daftar kejuaraan

// Admin
router.get('/admin', checkAuth, anggotaController.getAnggotaAdmin);
router.get('/admin/export', checkAuth, anggotaController.exportAnggota); // unduh Excel (.xlsx)
router.post('/admin/tambah', checkAuth, fotoAnggota, upload.verifyUploads, anggotaController.addAnggota);
router.post('/admin/edit/:id', checkAuth, fotoAnggota, upload.verifyUploads, anggotaController.updateAnggota);

// Hapus memakai DELETE (form POST dengan ?_method=DELETE + token CSRF), bukan link GET
router.delete('/admin/hapus/:id', checkAuth, anggotaController.deleteAnggota);

module.exports = router;