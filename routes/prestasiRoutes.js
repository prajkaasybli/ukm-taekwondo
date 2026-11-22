const express = require('express');
const router = express.Router();
const prestasiController = require('../controllers/prestasiController');
const upload = require('../middleware/upload');
const { checkAuth, checkMemberAuth, checkViewerAuth } = require('../middleware/auth');

// ============================================
// KONFIGURASI UPLOAD
// ============================================
//  - foto       : gambar JPG/PNG maks 5MB, publik (public/uploads/prestasi)
//  - sertifikat : JPG/PNG/PDF maks 10MB, PRIVAT (private_uploads/sertifikat).
//                 Tidak bisa dibuka lewat /uploads; hanya lewat GET /prestasi/sertifikat/:id
//                 yang memeriksa login.
// Nama file diacak dan isi file diperiksa (verifyUploads), bukan hanya ekstensi/tipe dari browser.
const prestasiUpload = upload.createUpload({
  foto: { dir: 'prestasi', type: 'image' },
  sertifikat: { dir: 'sertifikat', type: 'sertifikat', private: true },
});
const berkasPrestasi = prestasiUpload.fields([
  { name: 'foto', maxCount: 1 },
  { name: 'sertifikat', maxCount: 1 },
]);

// ============================================
// PUBLIC ROUTES
// ============================================
router.get('/', prestasiController.getPrestasiPublic);

// Sertifikat: hanya admin atau anggota yang login
router.get('/sertifikat/:id', checkViewerAuth, prestasiController.lihatSertifikat);

// ============================================
// MEMBER ROUTES (Anggota Login)
// ============================================
router.get('/submit', checkMemberAuth, prestasiController.showMemberSubmitForm);
router.post('/submit', checkMemberAuth, berkasPrestasi, upload.verifyUploads, prestasiController.submitPrestasiMember);
router.get('/my-submissions', checkMemberAuth, prestasiController.getMySubmissions);

// ============================================
// ADMIN ROUTES
// ============================================
router.get('/admin', checkAuth, prestasiController.getPrestasiAdmin);
router.get('/admin/tambah', checkAuth, prestasiController.showAddForm);
router.post('/admin/tambah', checkAuth, berkasPrestasi, upload.verifyUploads, prestasiController.addPrestasi);
router.get('/admin/edit/:id', checkAuth, prestasiController.showEditForm);
router.post('/admin/edit/:id', checkAuth, berkasPrestasi, upload.verifyUploads, prestasiController.updatePrestasi);

// Hapus memakai DELETE (form POST dengan ?_method=DELETE), bukan link GET
router.delete('/admin/hapus/:id', checkAuth, prestasiController.deletePrestasi);

// Admin Approval Routes (sudah POST; form-nya perlu token CSRF)
router.get('/admin/pending', checkAuth, prestasiController.getPendingPrestasi);
router.post('/admin/approve/:id', checkAuth, prestasiController.approvePrestasi);
router.post('/admin/reject/:id', checkAuth, prestasiController.rejectPrestasi);

module.exports = router;
