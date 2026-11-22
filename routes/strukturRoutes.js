const express = require('express');
const router = express.Router();
const strukturController = require('../controllers/strukturController');
const upload = require('../middleware/upload');
const { checkAuth } = require('../middleware/auth');

// Foto pengurus (JPG/PNG, maks 5MB) disimpan di public/uploads/struktur.
// Nama file diacak dan isi file diperiksa oleh upload.verifyUploads setelah tersimpan.
// (Versi lama hanya mempercayai tipe file dari browser dan memakai ekstensi asli,
// sehingga file berbahaya yang menyamar sebagai gambar bisa tersimpan. Format GIF tidak lagi diterima.)
const strukturUpload = upload.createUpload({
  foto: { dir: 'struktur', type: 'image' },
});
const fotoStruktur = strukturUpload.single('foto');

// Halaman publik struktur sudah digabung ke direktori anggota (/anggota), jadi tidak ada lagi route publik di sini.

// Admin
router.get('/admin', checkAuth, strukturController.getStrukturAdmin);
router.get('/admin/export', checkAuth, strukturController.exportStruktur); // unduh Excel (.xlsx)
router.get('/admin/tambah', checkAuth, strukturController.showAddForm);
router.post('/admin/tambah', checkAuth, fotoStruktur, upload.verifyUploads, strukturController.addStruktur);
router.get('/admin/edit/:id', checkAuth, strukturController.showEditForm);
router.post('/admin/edit/:id', checkAuth, fotoStruktur, upload.verifyUploads, strukturController.updateStruktur);

// Hapus memakai DELETE (form POST dengan ?_method=DELETE + token CSRF), bukan link GET
router.delete('/admin/hapus/:id', checkAuth, strukturController.deleteStruktur);

module.exports = router;
