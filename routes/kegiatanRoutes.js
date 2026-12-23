const express = require('express');
const router = express.Router();
const kegiatanController = require('../controllers/kegiatanController');
const upload = require('../middleware/upload');
const { checkAuth, checkMemberAuth, checkViewerAuth } = require('../middleware/auth');

// Upload: foto (gambar), file penjelasan (dokumen publik), dan file persyaratan (dokumen PRIVAT).
// File persyaratan disimpan di private_uploads/ dan hanya bisa diunduh lewat /kegiatan/lampiran/:id
// oleh anggota yang sudah mendaftar (atau admin).
const kegiatanUpload = upload.createUpload({
  foto: { dir: 'kegiatan/foto', type: 'image' },
  file_penjelasan: { dir: 'kegiatan/file', type: 'document' },
  lampiran: { dir: 'kegiatan/lampiran', type: 'document', private: true },
});
const kegiatanFiles = kegiatanUpload.fields([
  { name: 'foto', maxCount: 1 },
  { name: 'file_penjelasan', maxCount: 1 },
  { name: 'lampiran', maxCount: 10 },
]);

// Berkas persyaratan yang dikumpulkan anggota: PRIVAT, hanya bisa dibuka admin / pemiliknya
const kumpulUpload = upload.createUpload({
  berkas: { dir: 'kegiatan/pengumpulan', type: 'berkas', private: true },
});

// ---------- Publik ----------
router.get('/', kegiatanController.getKegiatanPublic);
router.get('/detail/:id', kegiatanController.getKegiatanDetail);
// Pendaftaran kegiatan: khusus anggota yang sudah login
router.post('/daftar/:id', checkMemberAuth, kegiatanController.daftarKegiatan);
// Unduh file persyaratan: admin, atau anggota yang sudah mendaftar pada kegiatan itu
router.get('/lampiran/:id', checkViewerAuth, kegiatanController.unduhLampiran);

// Kumpulkan persyaratan (unggah file ATAU tempel link GDrive; form link tanpa file juga lewat sini)
router.post('/kumpul/:id', checkMemberAuth, kumpulUpload.single('berkas'), upload.verifyUploads, kegiatanController.kumpulPersyaratan);
router.delete('/kumpul/:id', checkMemberAuth, kegiatanController.hapusPengumpulan);
// Unduh berkas yang dikumpulkan: admin, atau anggota pemilik berkas itu
router.get('/berkas/:id/:idSyarat', checkViewerAuth, kegiatanController.unduhBerkas);

// ---------- Admin ----------
router.get('/admin', checkAuth, kegiatanController.getKegiatanAdmin);
router.get('/admin/tambah', checkAuth, kegiatanController.showAddForm);
router.post('/admin/tambah', checkAuth, kegiatanFiles, upload.verifyUploads, kegiatanController.addKegiatan);

router.get('/admin/edit/:id', checkAuth, kegiatanController.showEditForm);
router.post('/admin/edit/:id', checkAuth, kegiatanFiles, upload.verifyUploads, kegiatanController.updateKegiatan);

// Hapus memakai DELETE (form POST dengan ?_method=DELETE), bukan link GET.
router.delete('/admin/hapus/:id', checkAuth, kegiatanController.deleteKegiatan);
router.delete('/admin/lampiran/:id', checkAuth, kegiatanController.deleteLampiran);

router.get('/admin/pendaftaran/:id', checkAuth, kegiatanController.getPendaftaranKegiatan);
router.delete('/admin/pendaftaran/:id/hapus/:idDaftar', checkAuth, kegiatanController.hapusPendaftar);
router.get('/admin/pendaftaran/:id/ekspor.xlsx', checkAuth, kegiatanController.eksporXlsx);
router.get('/admin/pendaftaran/:id/ekspor.docx', checkAuth, kegiatanController.eksporDocx);

module.exports = router;
