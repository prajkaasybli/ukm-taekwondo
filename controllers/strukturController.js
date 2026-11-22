const StrukturOrganisasi = require('../models/StrukturOrganisasi');
const Anggota = require('../models/Anggota');
const { removeUploadedFiles, deleteStoredFile } = require('../middleware/upload');
const { buildXlsx } = require('../utils/xlsx');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FOTO_DIR = 'struktur';
const DEFAULT_FOTO = 'default.png';
const ALIAS = 'anggotaStruktur'; // nama relasi StrukturOrganisasi -> Anggota (sama dengan kode lama)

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

// Validasi jabatan dan periode dari form
function parseStrukturInput(body) {
  const jabatan = str(body.jabatan);
  const periode = str(body.periode);
  if (!jabatan || jabatan.length > 100) return { error: 'Jabatan wajib diisi (maksimal 100 karakter)' };
  if (!periode || periode.length > 20) return { error: 'Periode wajib diisi (maksimal 20 karakter)' };
  return { data: { jabatan, periode } };
}

// id_anggota dari form:
//  - tidak dikirim sama sekali -> provided: false (saat edit, nilai lama tidak diubah)
//  - kosong ("")               -> id: null (pengurus belum dikaitkan dengan anggota)
//  - angka                     -> harus benar-benar ada di tabel anggota
async function resolveAnggota(raw) {
  if (raw === undefined) return { provided: false };
  if (raw === '' || raw === null) return { provided: true, id: null };
  if (typeof raw !== 'string') return { error: 'Anggota tidak valid' };
  const id = parseId(raw.trim());
  if (!id) return { error: 'Anggota tidak valid' };
  const anggota = await Anggota.findByPk(id);
  if (!anggota) return { error: 'Anggota tidak ditemukan' };
  return { provided: true, id };
}

// Anggota aktif untuk pilihan di form tambah/edit (hash password dan email tidak diambil)
const daftarAnggotaAktif = () =>
  Anggota.findAll({
    where: { status: 'Aktif' },
    attributes: { exclude: ['password', 'email', 'no_hp'] },
    order: [['nama', 'ASC']],
  });

// ============================================
// PUBLIC
// ============================================

// GET /struktur
exports.getStrukturPublic = async (req, res, next) => {
  try {
    const rows = await StrukturOrganisasi.findAll({
      include: [{
        model: Anggota,
        as: ALIAS,
        // NIM dan data pribadi lain tidak diambil untuk halaman publik
        attributes: ['id_anggota', 'nama', 'jurusan', 'angkatan', 'sabuk'],
        required: false,
      }],
    });
    res.render('public/struktur', { title: 'Struktur Organisasi', pengurus: urutkanPengurus(rows) });
  } catch (err) {
    console.error('Error getStrukturPublic:', err);
    next(err);
  }
};

// ============================================
// ADMIN
// ============================================

// GET /struktur/admin
exports.getStrukturAdmin = async (req, res, next) => {
  try {
    const rows = await StrukturOrganisasi.findAll({
      include: [{ model: Anggota, as: ALIAS, attributes: ['nama', 'nim'], required: false }],
    });
    const pengurus = urutkanPengurus(rows);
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

    const rows = await StrukturOrganisasi.findAll({
      where,
      include: [{
        model: Anggota,
        as: ALIAS,
        // Hanya kolom yang dibutuhkan: email dan hash password tidak ikut diekspor
        attributes: ['nama', 'nim', 'jurusan', 'angkatan', 'no_hp'],
        required: false,
      }],
    });

    const data = urutkanPengurus(rows).map((p, i) => {
      const a = p[ALIAS] || {};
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

    data.id_anggota = anggota.provided ? anggota.id : null;
    data.foto = req.file ? req.file.filename : DEFAULT_FOTO;

    await StrukturOrganisasi.create(data);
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
    const [pengurus, anggota] = await Promise.all([
      id ? StrukturOrganisasi.findByPk(id) : null,
      daftarAnggotaAktif(),
    ]);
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
    const pengurus = id ? await StrukturOrganisasi.findByPk(id) : null;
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
    if (anggota.provided) data.id_anggota = anggota.id; // tidak dikirim = pemilik jabatan tidak berubah

    const fotoLama = pengurus.foto;
    if (req.file) data.foto = req.file.filename;

    await pengurus.update(data);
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
    const pengurus = id ? await StrukturOrganisasi.findByPk(id) : null;
    if (!pengurus) {
      req.flash('error_msg', '❌ Data pengurus tidak ditemukan');
      return res.redirect('/struktur/admin');
    }

    const foto = pengurus.foto;
    await pengurus.destroy();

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
