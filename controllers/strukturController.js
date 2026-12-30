const { Op } = require('sequelize');
const User = require('../models/User');
const Anggota = require('../models/Anggota');
const { removeUploadedFiles, deleteStoredFile } = require('../middleware/upload');
const { buildXlsx } = require('../utils/xlsx');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FOTO_DIR = 'struktur';
const DEFAULT_FOTO = 'default.png';

const akunAnggota = { model: User, as: 'akun', where: { role: 'anggota' }, attributes: [] };

// Urutan jabatan dari yang paling atas. Sama dengan urutan di halaman Direktori Anggota.
// Jabatan yang tidak ada di daftar ini ditaruh paling bawah (diurutkan abjad).
const URUTAN_JABATAN = [
  'Ketua Umum',
  'Wakil Ketua Umum',
  'Kordinator Administrasi dan Keuangan',
  'Koordinasi Divisi Bimbingan dan Prestasi',
  'Koordinasi Divisi Humas dan Media',
];

// Huruf kecil, spasi dirapikan, dan "Kordinator" / "Koordinator" / "Kordinasi" / "Koordinasi"
// dianggap sama, supaya beda ejaan di database tidak membuat urutannya meleset.
const normJabatan = (j) =>
  String(j || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(kordinator|koordinator|kordinasi|koordinasi)\b/, 'koord');
const URUTAN_NORM = URUTAN_JABATAN.map(normJabatan);
const rankJabatan = (j) => {
  const i = URUTAN_NORM.indexOf(normJabatan(j));
  return i === -1 ? 999 : i;
};

// Periode terbaru dulu, lalu menurut urutan jabatan
function urutkanPengurus(list) {
  return list.slice().sort((a, b) => {
    const pa = String(a.periode || '');
    const pb = String(b.periode || '');
    if (pa !== pb) return pb.localeCompare(pa);
    const r = rankJabatan(a.jabatan) - rankJabatan(b.jabatan);
    if (r !== 0) return r;
    return String(a.jabatan || '').localeCompare(String(b.jabatan || ''), 'id');
  });
}

// ID dari URL harus bilangan bulat positif
function parseId(value) {
  return /^\d{1,10}$/.test(String(value)) ? parseInt(value, 10) : null;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Pengurus = anggota yang kolom jabatannya terisi. Bentuk datanya disamakan dengan yang dipakai view.
const kePengurus = (u) => ({
  id_struktur: u.id_anggota,
  id_anggota: u.id_anggota,
  jabatan: u.jabatan,
  periode: u.periode,
  foto: u.foto_pengurus || DEFAULT_FOTO,
  anggotaStruktur: u,
});

async function daftarPengurus(where = {}) {
  const rows = await Anggota.findAll({ where: { jabatan: { [Op.ne]: null }, ...where } });
  return urutkanPengurus(rows.map(kePengurus));
}

const cariPengurus = (id) => (id ? Anggota.findOne({ where: { id_anggota: id, jabatan: { [Op.ne]: null } } }) : null);
const KOSONG = { jabatan: null, periode: null, foto_pengurus: null };

// Validasi jabatan dan periode dari form
function parseStrukturInput(body) {
  const jabatan = str(body.jabatan);
  const periode = str(body.periode);
  if (!jabatan || jabatan.length > 100) return { error: 'Jabatan wajib diisi (maksimal 100 karakter)' };
  if (!periode || periode.length > 20) return { error: 'Periode wajib diisi (maksimal 20 karakter)' };
  return { data: { jabatan, periode } };
}

// id_anggota dari form sekarang wajib: jabatan menempel pada data anggota
async function resolveAnggota(raw) {
  const id = parseId(str(raw));
  if (!id) return { error: 'Pilih anggota yang menjabat' };
  const anggota = await Anggota.findOne({ where: { id_anggota: id }, include: [akunAnggota] });
  if (!anggota) return { error: 'Anggota tidak ditemukan' };
  return { anggota };
}

// Anggota aktif untuk pilihan di form tambah/edit (hash password dan email tidak diambil)
const daftarAnggotaAktif = async () => {
  const rows = await Anggota.findAll({
    where: { status: 'Aktif' },
    include: [akunAnggota],
    attributes: ['id_anggota', 'nama', 'nim'],
    order: [['nama', 'ASC']],
  });
  return rows.map((u) => ({ id_anggota: u.id_anggota, nama: u.nama, nim: u.nim }));
};

// ============================================
// ADMIN
// ============================================

// GET /struktur/admin
exports.getStrukturAdmin = async (req, res, next) => {
  try {
    const pengurus = await daftarPengurus();
    // Daftar periode (terbaru dulu) untuk pilihan Export Excel
    const periodeList = [...new Set(pengurus.map((p) => p.periode).filter(Boolean))];
    res.render('admin/struktur/index', { title: 'Kelola Pengurus', pengurus, periodeList });
  } catch (err) {
    console.error('Error getStrukturAdmin:', err);
    next(err);
  }
};

// GET /struktur/admin/export?periode=2025/2026  (tanpa periode = semua periode)
// Hanya membaca data, jadi memakai GET. Dilindungi checkAuth di route.
exports.exportStruktur = async (req, res, next) => {
  try {
    const periode = str(req.query.periode);
    const where = periode && periode.length <= 20 ? { periode } : {};

    const data = (await daftarPengurus(where)).map((p, i) => {
      const a = p.anggotaStruktur;
      return {
        no: i + 1,
        jabatan: p.jabatan,
        nama: a.nama,
        nim: a.nim,
        jurusan: a.jurusan,
        angkatan: a.angkatan,
        no_hp: a.no_hp,
        periode: p.periode,
      };
    });

    const buffer = buildXlsx({
      sheetName: 'Struktur Pengurus',
      columns: [
        { header: 'No', key: 'no', type: 'number', align: 'center', width: 6 },
        { header: 'Jabatan', key: 'jabatan', width: 40 },
        { header: 'Nama', key: 'nama' },
        { header: 'NIM', key: 'nim', align: 'center' },
        { header: 'Jurusan', key: 'jurusan' },
        { header: 'Angkatan', key: 'angkatan', type: 'number', align: 'center', width: 11 },
        { header: 'No. HP', key: 'no_hp' },
        { header: 'Periode', key: 'periode', align: 'center', width: 12 },
      ],
      rows: data,
    });

    // Tanggal hari ini menurut WIB; periode dibersihkan agar aman dipakai sebagai nama file
    const tanggal = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const label = periode
      ? periode.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'periode'
      : 'semua-periode';
    const filename = `struktur-pengurus-${label}-${tanggal}.xlsx`;

    // Berisi data pribadi (nomor HP): jangan disimpan di cache browser/proxy
    res.set({
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store, private',
    });

    console.log(`[EXPORT-STRUKTUR] ${(req.session && req.session.adminUsername) || 'admin'} mengunduh ${data.length} baris (${label})`);
    return res.send(buffer);
  } catch (err) {
    console.error('Export struktur error:', err);
    return next(err);
  }
};

// GET /struktur/admin/tambah
exports.showAddForm = async (req, res, next) => {
  try {
    const anggota = await daftarAnggotaAktif();
    res.render('admin/struktur/tambah', { title: 'Tambah Pengurus', anggota });
  } catch (err) {
    console.error('Error showAddForm:', err);
    next(err);
  }
};

// POST /struktur/admin/tambah
exports.addStruktur = async (req, res) => {
  let tersimpan = false;
  const gagal = async (pesan) => {
    await removeUploadedFiles(req); // jangan tinggalkan file yatim
    req.flash('error_msg', `❌ ${pesan}`);
    return res.redirect('/struktur/admin/tambah');
  };

  try {
    const { data, error } = parseStrukturInput(req.body);
    if (error) return gagal(error);

    const anggota = await resolveAnggota(req.body.id_anggota);
    if (anggota.error) return gagal(anggota.error);

    if (anggota.anggota.jabatan) return gagal(`Anggota ini sudah menjabat sebagai ${anggota.anggota.jabatan}`);

    await anggota.anggota.update({ ...data, foto_pengurus: req.file ? req.file.filename : DEFAULT_FOTO });
    tersimpan = true;

    req.flash('success_msg', '✅ Pengurus berhasil ditambahkan!');
    return res.redirect('/struktur/admin');
  } catch (err) {
    console.error('Error addStruktur:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal menambah data');
    return res.redirect('/struktur/admin/tambah');
  }
};

// GET /struktur/admin/edit/:id
exports.showEditForm = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const [user, anggota] = await Promise.all([cariPengurus(id), daftarAnggotaAktif()]);
    const pengurus = user && kePengurus(user);
    if (!pengurus) {
      req.flash('error_msg', '❌ Data pengurus tidak ditemukan');
      return res.redirect('/struktur/admin');
    }
    return res.render('admin/struktur/edit', { title: 'Edit Pengurus', pengurus, anggota });
  } catch (err) {
    console.error('Error showEditForm:', err);
    return next(err);
  }
};

// POST /struktur/admin/edit/:id
exports.updateStruktur = async (req, res) => {
  const id = parseId(req.params.id);
  let tersimpan = false;
  try {
    const pengurus = await cariPengurus(id);
    if (!pengurus) {
      await removeUploadedFiles(req);
      req.flash('error_msg', '❌ Data pengurus tidak ditemukan');
      return res.redirect('/struktur/admin');
    }

    const gagal = async (pesan) => {
      await removeUploadedFiles(req);
      req.flash('error_msg', `❌ ${pesan}`);
      return res.redirect(`/struktur/admin/edit/${id}`);
    };

    const { data, error } = parseStrukturInput(req.body);
    if (error) return gagal(error);

    const anggota = await resolveAnggota(req.body.id_anggota);
    if (anggota.error) return gagal(anggota.error);
    const tujuan = anggota.anggota;
    const pindah = tujuan.id_anggota !== pengurus.id_anggota;
    if (pindah && tujuan.jabatan) return gagal(`Anggota ini sudah menjabat sebagai ${tujuan.jabatan}`);

    const fotoLama = pengurus.foto_pengurus;
    data.foto_pengurus = req.file ? req.file.filename : fotoLama;

    // Ganti orang = jabatan dipindah: kosongkan yang lama, isi yang baru, dalam satu transaksi
    await Anggota.sequelize.transaction(async (t) => {
      if (pindah) await pengurus.update(KOSONG, { transaction: t });
      await tujuan.update(data, { transaction: t });
    });
    tersimpan = true;

    // Foto lama dihapus SETELAH data berhasil disimpan (foto bawaan tidak pernah dihapus)
    if (req.file && fotoLama && fotoLama !== DEFAULT_FOTO) await deleteStoredFile(FOTO_DIR, fotoLama);

    req.flash('success_msg', '✅ Data pengurus berhasil diupdate!');
    return res.redirect('/struktur/admin');
  } catch (err) {
    console.error('Error updateStruktur:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal update data');
    return res.redirect(id ? `/struktur/admin/edit/${id}` : '/struktur/admin');
  }
};

// DELETE /struktur/admin/hapus/:id
exports.deleteStruktur = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const pengurus = await cariPengurus(id);
    if (!pengurus) {
      req.flash('error_msg', '❌ Data pengurus tidak ditemukan');
      return res.redirect('/struktur/admin');
    }

    const foto = pengurus.foto_pengurus;
    await pengurus.update(KOSONG); // jabatan dicabut, data anggotanya tetap ada

    // File fisik dihapus SETELAH data berhasil dihapus
    if (foto && foto !== DEFAULT_FOTO) await deleteStoredFile(FOTO_DIR, foto);

    req.flash('success_msg', '✅ Pengurus berhasil dihapus!');
    return res.redirect('/struktur/admin');
  } catch (err) {
    console.error('Error deleteStruktur:', err);
    req.flash('error_msg', '❌ Gagal menghapus data');
    return res.redirect('/struktur/admin');
  }
};

// Diekspor untuk pengujian
exports._internal = { urutkanPengurus, rankJabatan, parseStrukturInput };
