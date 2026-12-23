const Kegiatan = require('../models/Kegiatan');

// Jadwal latihan = baris tabel kegiatan dengan tipe 'latihan'
const LATIHAN = { tipe: 'latihan' };
// View memakai nama id_jadwal dan keterangan, jadi bentuknya disamakan di sini
const keJadwal = (k) => ({
  id_jadwal: k.id_kegiatan, hari: k.hari, waktu: k.waktu, lokasi: k.lokasi, keterangan: k.deskripsi,
});
const daftarJadwal = async () => (await Kegiatan.findAll({ where: LATIHAN, order: [['hari', 'ASC']] })).map(keJadwal);
const cariJadwal = (id) => Kegiatan.findOne({ where: { id_kegiatan: id, ...LATIHAN } });
// Hanya field yang dikenal yang diambil dari form
const dariForm = ({ hari, waktu, lokasi, keterangan }) => ({
  nama_kegiatan: `Latihan ${hari}`, jenis: 'Latihan', hari, waktu, lokasi, deskripsi: keterangan,
});

// Public: GET /jadwal
exports.getJadwalPublic = async (req, res) => {
  try {
    const jadwal = await daftarJadwal();
    res.render('public/jadwal', { title: 'Jadwal Latihan', jadwal });
  } catch (error) {
    console.error(error);
    res.status(500).send('Server Error');
  }
};

// Admin: GET /jadwal/admin
exports.getAllJadwal = async (req, res) => {
  try {
    const jadwal = await daftarJadwal();
    res.render('admin/jadwal/index', { title: 'Kelola Jadwal', jadwal, user: req.session });
  } catch (error) {
    console.error(error);
    res.status(500).send('Server Error');
  }
};

// Admin: GET /jadwal/admin/tambah
exports.showAddForm = (req, res) => {
  res.render('admin/jadwal/tambah', { title: 'Tambah Jadwal', user: req.session });
};

// Admin: POST /jadwal/admin/tambah ✅
exports.addJadwal = async (req, res) => {
  try {
    await Kegiatan.create({ ...dariForm(req.body), ...LATIHAN, id_user: req.session.adminId });
    req.flash('success_msg', '✅ Jadwal berhasil ditambahkan!');
    res.redirect('/jadwal/admin'); // 🔑 FIX
  } catch (error) {
    console.error('Add jadwal error:', error);
    req.flash('error_msg', '❌ Gagal menyimpan data');
    res.redirect('/jadwal/admin/tambah');
  }
};

// Admin: GET /jadwal/admin/edit/:id
exports.showEditForm = async (req, res) => {
  try {
    const jadwal = await cariJadwal(req.params.id);
    if (!jadwal) {
      req.flash('error_msg', '❌ Jadwal tidak ditemukan');
      return res.redirect('/jadwal/admin');
    }
    res.render('admin/jadwal/edit', { title: 'Edit Jadwal', jadwal: keJadwal(jadwal), user: req.session });
  } catch (error) {
    console.error(error);
    res.status(500).send('Server Error');
  }
};

// Admin: POST /jadwal/admin/edit/:id ✅
exports.updateJadwal = async (req, res) => {
  try {
    const jadwal = await cariJadwal(req.params.id);
    if (!jadwal) {
      req.flash('error_msg', '❌ Jadwal tidak ditemukan');
      return res.redirect('/jadwal/admin');
    }
    await jadwal.update(dariForm(req.body));
    req.flash('success_msg', '✅ Jadwal berhasil diperbarui!');
    res.redirect('/jadwal/admin'); // 🔑 FIX
  } catch (error) {
    console.error('Update jadwal error:', error);
    req.flash('error_msg', '❌ Gagal memperbarui data');
    res.redirect(`/jadwal/admin/edit/${req.params.id}`);
  }
};

// Admin: GET /jadwal/admin/hapus/:id ✅
exports.deleteJadwal = async (req, res) => {
  try {
    await Kegiatan.destroy({ where: { id_kegiatan: req.params.id, ...LATIHAN } });
    req.flash('success_msg', '✅ Jadwal berhasil dihapus!');
    res.redirect('/jadwal/admin'); // 🔑 FIX
  } catch (error) {
    console.error('Delete jadwal error:', error);
    req.flash('error_msg', '❌ Gagal menghapus data');
    res.redirect('/jadwal/admin');
  }
};