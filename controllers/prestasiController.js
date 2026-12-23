const path = require('path');
const { Op } = require('sequelize');
const Prestasi = require('../models/Prestasi');
const User = require('../models/User');
const { removeUploadedFiles, deleteStoredFile, resolveStoredFile } = require('../middleware/upload');
const { cleanQuery, buildSearchWhere } = require('../utils/search');

const FOTO_DIR = 'prestasi';
const SERTIFIKAT_DIR = 'sertifikat'; // folder PRIVAT (private_uploads/sertifikat), tidak bisa dibuka lewat /uploads
const MAX_PENDING_PER_ANGGOTA = 10; // mencegah satu akun membanjiri antrean persetujuan

// Pilihan yang sama dengan form submit anggota
const TINGKAT_VALID = ['Kota', 'Provinsi', 'Regional', 'Nasional', 'Internasional'];
const JUARA_VALID = ['Juara 1', 'Juara 2', 'Juara 3', 'Harapan 1', 'Harapan 2', 'Harapan 3', 'Finalis'];

// Nama file sertifikat yang dibuat oleh upload.js: 32 karakter hex + ekstensi
const NAMA_SERTIFIKAT = /^[a-f0-9]{32}\.(jpg|jpeg|png|pdf)$/;

// Kolom yang dicari di halaman publik Prestasi
const KOLOM_CARI = [
  'nama_kejuaraan', 'juara', 'tingkat', 'deskripsi',
  '$peraih.nama$', // nama atlet
  { numeric: 'tahun' },         // "2024" = prestasi tahun 2024
];

// View masih memakai nama id_anggota dan anggotaDataPrestasi, jadi bentuknya disamakan di sini
function keView(p) {
  const d = p.toJSON();
  d.id_anggota = d.id_user;
  d.anggotaDataPrestasi = d.peraih ? { ...d.peraih, id_anggota: d.peraih.id_user } : null;
  return d;
}
const peraih = (attributes) => ({ model: User, as: 'peraih', attributes });

// ID dari URL harus bilangan bulat positif
function parseId(value) {
  return /^\d{1,10}$/.test(String(value)) ? parseInt(value, 10) : null;
}

// Ambil satu file dari upload multer .fields(): req.files = { foto: [..], sertifikat: [..] }
function berkas(req, nama) {
  return (req.files && req.files[nama] && req.files[nama][0]) || null;
}

// Validasi input prestasi. strict = true (anggota): tingkat & juara harus dari daftar pilihan.
// Untuk admin, nilai bebas (maks 50 karakter) agar tidak membatasi pilihan di form admin.
function parsePrestasiInput(body, { strict }) {
  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  const nama_kejuaraan = s(body.nama_kejuaraan);
  const tingkat = s(body.tingkat);
  const juara = s(body.juara);
  const tahunStr = s(body.tahun);
  const deskripsi = s(body.deskripsi);

  // 150 karakter = lebar kolom di database (model Prestasi)
  if (!nama_kejuaraan || nama_kejuaraan.length > 150) return { error: 'Nama kejuaraan wajib diisi (maksimal 150 karakter)' };

  if (strict ? !TINGKAT_VALID.includes(tingkat) : (!tingkat || tingkat.length > 50)) {
    return { error: 'Tingkat kompetisi tidak valid' };
  }
  // Kolom juara di database 20 karakter
  if (strict ? !JUARA_VALID.includes(juara) : (!juara || juara.length > 20)) {
    return { error: 'Perolehan juara tidak valid' };
  }

  const tahun = /^\d{4}$/.test(tahunStr) ? parseInt(tahunStr, 10) : NaN;
  const tahunMax = new Date().getFullYear() + 1;
  if (!(tahun >= 2000 && tahun <= tahunMax)) return { error: `Tahun harus antara 2000 dan ${tahunMax}` };

  if (deskripsi.length > 2000) return { error: 'Deskripsi terlalu panjang (maksimal 2000 karakter)' };

  return { data: { nama_kejuaraan, tingkat, tahun, juara, deskripsi } };
}

// ============================================
// PUBLIC ROUTES
// ============================================
// GET /prestasi?q=kata
exports.getPrestasiPublic = async (req, res, next) => {
  try {
    const q = cleanQuery(req.query.q);
    const cari = buildSearchWhere(q, KOLOM_CARI);
    const where = cari ? { [Op.and]: [{ status: 'approved' }, cari] } : { status: 'approved' };

    const prestasi = await Prestasi.findAll({
      where,
      include: [peraih(['id_user', 'nama', 'sabuk', 'angkatan', 'status'])],
      order: [['tahun', 'DESC'], ['id_prestasi', 'DESC']],
    });

    const prestasiByYear = {};
    prestasi.forEach((p) => {
      const data = keView(p);
      // Nama file sertifikat tidak dikirim ke halaman publik; cukup tahu ada atau tidak
      data.ada_sertifikat = !!data.sertifikat;
      delete data.sertifikat;
      if (!prestasiByYear[data.tahun]) prestasiByYear[data.tahun] = [];
      prestasiByYear[data.tahun].push(data);
    });

    res.render('public/prestasi', {
      title: 'Prestasi',
      prestasiByYear,
      totalPrestasi: prestasi.length,
      q,
      // Sertifikat hanya untuk anggota yang login dan admin
      bisaLihatSertifikat: !!(req.session && (req.session.isLoggedIn || req.session.adminLoggedIn)),
    });
  } catch (err) {
    console.error('Error getPrestasiPublic:', err);
    next(err);
  }
};

// GET /prestasi/sertifikat/:id  (route memakai checkViewerAuth: admin atau anggota yang login)
exports.lihatSertifikat = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const prestasi = id ? await Prestasi.findByPk(id) : null;
    if (!prestasi || !prestasi.sertifikat) return next(); // lanjut ke halaman 404

    // Admin boleh melihat semua. Anggota: yang sudah disetujui, atau miliknya sendiri (termasuk yang masih pending).
    const admin = res.locals.viewerIsAdmin === true;
    const saya = req.session && req.session.isLoggedIn ? Number(req.session.anggotaId) : null;
    const milikSendiri = !!saya && (Number(prestasi.id_user) === saya || Number(prestasi.submitted_by) === saya);
    if (!admin && prestasi.status !== 'approved' && !milikSendiri) return next(); // jangan bocorkan keberadaannya

    // Nama file dari database tetap divalidasi sebelum dipakai membentuk path
    if (!NAMA_SERTIFIKAT.test(prestasi.sertifikat)) return next();
    const full = resolveStoredFile(SERTIFIKAT_DIR, prestasi.sertifikat, true);
    if (!full) return next();

    const ext = path.extname(prestasi.sertifikat).toLowerCase();
    return res.sendFile(full, {
      dotfiles: 'deny',
      headers: {
        'Content-Disposition': `inline; filename="sertifikat-${prestasi.id_prestasi}${ext}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // Berkas ini hanya ditampilkan, tidak boleh menjalankan skrip atau memuat sumber lain.
        // object-src 'self' dibutuhkan agar penampil PDF di browser tidak diblokir.
        'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'; base-uri 'none'",
      },
    }, (err) => {
      if (err && !res.headersSent) next(); // file hilang dari disk -> 404
    });
  } catch (err) {
    console.error('Error lihatSertifikat:', err);
    return next(err);
  }
};

// ============================================
// ADMIN ROUTES
// ============================================
exports.getPrestasiAdmin = async (req, res, next) => {
  try {
    const [prestasi, pendingCount] = await Promise.all([
      Prestasi.findAll({
        order: [['tahun', 'DESC'], ['id_prestasi', 'DESC']],
        include: [peraih(['id_user', 'nama', 'nim'])],
      }),
      Prestasi.count({ where: { status: 'pending' } }),
    ]);
    res.render('admin/prestasi/index', { title: 'Kelola Prestasi', prestasi: prestasi.map(keView), pendingCount });
  } catch (err) {
    console.error('Error getPrestasiAdmin:', err);
    next(err);
  }
};

const daftarAnggotaAktif = async () => {
  const rows = await User.findAll({
    where: { role: 'anggota', status: 'Aktif' },
    attributes: ['id_user', 'nama', 'nim', 'jurusan', 'angkatan'],
    order: [['nama', 'ASC']],
  });
  return rows.map((u) => ({ ...u.toJSON(), id_anggota: u.id_user }));
};

exports.showAddForm = async (req, res, next) => {
  try {
    const anggotaList = await daftarAnggotaAktif();
    res.render('admin/prestasi/tambah', { title: 'Tambah Prestasi', anggotaList });
  } catch (err) {
    console.error('Error showAddForm:', err);
    next(err);
  }
};

// Pastikan id_anggota (jika diisi) berupa angka dan anggotanya benar-benar ada
async function resolveAnggota(rawId) {
  if (rawId === undefined || rawId === null || rawId === '') return { id: null };
  const id = parseId(rawId);
  if (!id) return { error: 'Anggota tidak valid' };
  const anggota = await User.findOne({ where: { id_user: id, role: 'anggota' } });
  if (!anggota) return { error: 'Anggota tidak ditemukan' };
  return { id };
}

exports.addPrestasi = async (req, res) => {
  let tersimpan = false;
  try {
    const { data, error } = parsePrestasiInput(req.body, { strict: false });
    const anggota = error ? null : await resolveAnggota(req.body.id_anggota);
    // Saat tambah, peraih wajib dipilih (id_user tidak boleh kosong)
    const pesan = error || (anggota && (anggota.error || (!anggota.id && 'Pilih anggota peraih prestasi')));
    if (pesan) {
      await removeUploadedFiles(req);
      req.flash('error_msg', `❌ ${pesan}`);
      return res.redirect('/prestasi/admin/tambah');
    }

    data.id_user = anggota.id;
    data.status = 'approved'; // diinput langsung oleh admin
    const foto = berkas(req, 'foto');
    const sertifikat = berkas(req, 'sertifikat');
    if (foto) data.foto = foto.filename;
    if (sertifikat) data.sertifikat = sertifikat.filename;

    await Prestasi.create(data);
    tersimpan = true;
    req.flash('success_msg', '✅ Prestasi berhasil ditambahkan!');
    return res.redirect('/prestasi/admin');
  } catch (err) {
    console.error('Add prestasi error:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal menambah prestasi');
    return res.redirect('/prestasi/admin/tambah');
  }
};

exports.showEditForm = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const [prestasi, anggotaList] = await Promise.all([
      id ? Prestasi.findByPk(id) : null,
      daftarAnggotaAktif(),
    ]);
    if (!prestasi) {
      req.flash('error_msg', '❌ Prestasi tidak ditemukan');
      return res.redirect('/prestasi/admin');
    }
    res.render('admin/prestasi/edit', { title: 'Edit Prestasi', prestasi: keView(prestasi), anggotaList });
  } catch (err) {
    console.error('Error showEditForm:', err);
    next(err);
  }
};

exports.updatePrestasi = async (req, res) => {
  const id = parseId(req.params.id);
  let tersimpan = false;
  try {
    const prestasi = id ? await Prestasi.findByPk(id) : null;
    if (!prestasi) {
      await removeUploadedFiles(req);
      req.flash('error_msg', '❌ Prestasi tidak ditemukan');
      return res.redirect('/prestasi/admin');
    }

    const { data, error } = parsePrestasiInput(req.body, { strict: false });
    const anggota = error ? null : await resolveAnggota(req.body.id_anggota);
    const pesan = error || (anggota && anggota.error);
    if (pesan) {
      await removeUploadedFiles(req);
      req.flash('error_msg', `❌ ${pesan}`);
      return res.redirect(`/prestasi/admin/edit/${id}`);
    }

    if (anggota.id) data.id_user = anggota.id; // kosong = tidak mengubah pemilik

    const fotoBaru = berkas(req, 'foto');
    const sertifikatBaru = berkas(req, 'sertifikat');
    const fotoLama = prestasi.foto;
    const sertifikatLama = prestasi.sertifikat;

    if (fotoBaru) data.foto = fotoBaru.filename;
    // Sertifikat: ganti dengan file baru, atau hapus jika kotak "hapus sertifikat" dicentang
    const hapusSertifikat = !sertifikatBaru && !!req.body.hapus_sertifikat;
    if (sertifikatBaru) data.sertifikat = sertifikatBaru.filename;
    else if (hapusSertifikat) data.sertifikat = null;

    await prestasi.update(data);
    tersimpan = true;

    // File lama dihapus SETELAH data berhasil disimpan
    if (fotoBaru) await deleteStoredFile(FOTO_DIR, fotoLama);
    if (sertifikatBaru || hapusSertifikat) await deleteStoredFile(SERTIFIKAT_DIR, sertifikatLama, true);

    req.flash('success_msg', '✅ Prestasi berhasil diupdate!');
    return res.redirect('/prestasi/admin');
  } catch (err) {
    console.error('Update prestasi error:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal update prestasi');
    return res.redirect(id ? `/prestasi/admin/edit/${id}` : '/prestasi/admin');
  }
};

// DELETE /prestasi/admin/hapus/:id
exports.deletePrestasi = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const prestasi = id ? await Prestasi.findByPk(id) : null;
    if (!prestasi) {
      req.flash('error_msg', '❌ Prestasi tidak ditemukan');
      return res.redirect('/prestasi/admin');
    }

    const { foto, sertifikat } = prestasi;
    await prestasi.destroy();
    // File fisik dihapus setelah data berhasil dihapus
    await deleteStoredFile(FOTO_DIR, foto);
    await deleteStoredFile(SERTIFIKAT_DIR, sertifikat, true);

    req.flash('success_msg', '✅ Prestasi berhasil dihapus!');
    return res.redirect('/prestasi/admin');
  } catch (err) {
    console.error('Delete prestasi error:', err);
    req.flash('error_msg', '❌ Gagal menghapus prestasi');
    return res.redirect('/prestasi/admin');
  }
};

// ============================================
// MEMBER ROUTES
// ============================================
exports.showMemberSubmitForm = (req, res) => {
  res.render('member/prestasi/submit', { title: 'Submit Prestasi' });
};

exports.submitPrestasiMember = async (req, res) => {
  let tersimpan = false;
  try {
    const anggotaId = req.session.anggotaId;
    const gagal = async (pesan) => {
      await removeUploadedFiles(req);
      req.flash('error_msg', `❌ ${pesan}`);
      return res.redirect('/prestasi/submit');
    };

    if (!anggotaId) return gagal('Sesi anggota tidak valid. Silakan login ulang');

    const { data, error } = parsePrestasiInput(req.body, { strict: true });
    if (error) return gagal(error);

    // Foto bukti wajib (di form sudah "required", di sini dipastikan di server). Sertifikat opsional.
    const foto = berkas(req, 'foto');
    const sertifikat = berkas(req, 'sertifikat');
    if (!foto) return gagal('Foto bukti wajib diunggah');

    const pending = await Prestasi.count({ where: { submitted_by: anggotaId, status: 'pending' } });
    if (pending >= MAX_PENDING_PER_ANGGOTA) {
      return gagal(`Anda masih memiliki ${pending} prestasi yang menunggu persetujuan. Tunggu hingga diproses admin`);
    }

    // Pemilik prestasi SELALU diambil dari sesi login, bukan dari isi form
    // (supaya anggota tidak bisa mengirim prestasi atas nama orang lain).
    data.id_user = anggotaId;
    data.submitted_by = anggotaId;
    data.status = 'pending';
    data.foto = foto.filename;
    if (sertifikat) data.sertifikat = sertifikat.filename;

    await Prestasi.create(data);
    tersimpan = true;

    req.flash('success_msg', '✅ Prestasi berhasil disubmit! Menunggu persetujuan admin.');
    return res.redirect('/prestasi/my-submissions');
  } catch (err) {
    console.error('Submit prestasi error:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal submit prestasi');
    return res.redirect('/prestasi/submit');
  }
};

exports.getMySubmissions = async (req, res, next) => {
  try {
    const submissions = await Prestasi.findAll({
      where: { submitted_by: req.session.anggotaId }, // hanya milik anggota yang sedang login
      order: [['id_prestasi', 'DESC']],
    });
    res.render('member/prestasi/my-submissions', { title: 'Riwayat Submit Prestasi', submissions });
  } catch (err) {
    console.error('getMySubmissions error:', err);
    next(err);
  }
};

// ============================================
// ADMIN APPROVAL ROUTES
// ============================================
exports.getPendingPrestasi = async (req, res, next) => {
  try {
    const pending = await Prestasi.findAll({
      where: { status: 'pending' },
      include: [peraih(['id_user', 'nama', 'nim'])],
      order: [['id_prestasi', 'DESC']],
    });
    res.render('admin/prestasi/pending', { title: 'Prestasi Menunggu Persetujuan', pending: pending.map(keView) });
  } catch (err) {
    console.error('getPendingPrestasi error:', err);
    next(err);
  }
};

async function ubahStatus(req, res, statusBaru, pesanSukses) {
  try {
    const id = parseId(req.params.id);
    const prestasi = id ? await Prestasi.findByPk(id) : null;
    if (!prestasi) {
      req.flash('error_msg', '❌ Prestasi tidak ditemukan');
    } else {
      await prestasi.update({ status: statusBaru });
      req.flash('success_msg', pesanSukses);
    }
  } catch (err) {
    console.error(`ubahStatus (${statusBaru}) error:`, err);
    req.flash('error_msg', '❌ Gagal memproses prestasi');
  }
  return res.redirect('/prestasi/admin/pending');
}

exports.approvePrestasi = (req, res) =>
  ubahStatus(req, res, 'approved', '✅ Prestasi disetujui & sekarang tampil di publik!');

exports.rejectPrestasi = (req, res) =>
  ubahStatus(req, res, 'rejected', 'Prestasi ditolak');
