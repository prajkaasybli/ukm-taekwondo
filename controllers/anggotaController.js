const { fn, col } = require('sequelize');
const User = require('../models/User');
const Anggota = require('../models/Anggota');
const Kegiatan = require('../models/Kegiatan');
const Prestasi = require('../models/Prestasi');
const { removeUploadedFiles, deleteStoredFile } = require('../middleware/upload');
const { buildXlsx } = require('../utils/xlsx');
const { isiDariKegiatan } = require('../utils/prestasi');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FOTO_DIR = 'anggota';
const STATUS_VALID = ['Aktif', 'Nonaktif'];
// Pilihan sabuk di form admin, ditambah "Belum Ada" (nilai bawaan dari form pendaftaran anggota baru)
const SABUK_VALID = [
  'Belum Ada', 'Putih', 'Kuning', 'Kuning Strip', 'Hijau', 'Hijau Strip', 'Biru', 'Biru Strip',
  'Merah', 'Merah Strip 1', 'Merah Strip 2', 'Hitam dan 1', 'Hitam dan 2',
];

// ID dari URL harus bilangan bulat positif
function parseId(value) {
  return /^\d{1,10}$/.test(String(value)) ? parseInt(value, 10) : null;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Email disimpan di akun (tabel user), disalin supaya view tetap bisa memakainya
const keAnggota = (a) => {
  const { akun, ...data } = a.toJSON();
  return akun && akun.email !== undefined ? { ...data, email: akun.email, created_at: akun.created_at } : data;
};
const jabatanDari = (u) => (u.jabatan ? { jabatan: u.jabatan, periode: u.periode, foto: u.foto_pengurus } : null);
// Hanya baris yang akunnya ber-role anggota
const akunAnggota = (attributes = []) => ({ model: User, as: 'akun', where: { role: 'anggota' }, attributes });
const cariAnggota = (id) => (id ? Anggota.findOne({ where: { id_anggota: id }, include: [akunAnggota()] }) : null);

// Alamat foto untuk halaman publik. Foto pengurus ada di uploads/struktur, foto anggota di uploads/anggota.
// Foto bawaan / kosong memakai gambar bawaan lama (uploads/struktur/default.png).
const ADA_FOTO = (f) => !!f && f !== 'default.png';
function fotoUrl(struktur, anggota) {
  if (struktur && ADA_FOTO(struktur.foto)) return `/uploads/struktur/${struktur.foto}`;
  if (anggota && ADA_FOTO(anggota.foto)) return `/uploads/anggota/${anggota.foto}`;
  return '/uploads/struktur/default.png';
}

// Jumlah prestasi yang SUDAH DISETUJUI per anggota: { id_anggota: jumlah }
async function jumlahKejuaraan() {
  const rows = await Prestasi.findAll({
    attributes: ['id_anggota', [fn('COUNT', col('id_prestasi')), 'total']],
    where: { status: 'approved' },
    group: ['id_anggota'],
    raw: true,
  });
  const peta = {};
  rows.forEach((r) => { peta[r.id_anggota] = Number(r.total) || 0; });
  return peta;
}

// Rapikan nomor HP ke format nasional 08xxxxxxxxxx (sama dengan form pendaftaran).
// Menerima: 0812-3456-7890, 0812 3456 7890, +62 812 3456 7890, 62812..., 812...
function normalisasiHp(raw) {
  let n = String(raw || '').replace(/[\s().\-]/g, '');
  if (n.startsWith('+62')) n = '0' + n.slice(3);
  else if (n.startsWith('62')) n = '0' + n.slice(2);
  else if (n.startsWith('8')) n = '0' + n;
  return /^08\d{8,12}$/.test(n) ? n : null;
}

// Validasi input anggota dari form admin.
// - Nomor HP boleh kosong. Jika field tidak dikirim sama sekali, nomor lama tidak diubah.
// - NIM hanya divalidasi saat tambah (saat edit, NIM tidak bisa diubah).
function parseAnggotaInput(body, { withNim }) {
  const nama = str(body.nama);
  const jurusan = str(body.jurusan);
  const angkatan = str(body.angkatan);
  const sabuk = str(body.sabuk) || 'Belum Ada';
  const status = str(body.status) || 'Aktif';

  if (!nama || nama.length > 100) return { error: 'Nama wajib diisi (maksimal 100 karakter)' };
  if (!jurusan || jurusan.length > 50) return { error: 'Jurusan wajib diisi (maksimal 50 karakter)' };
  if (!/^\d{4}$/.test(angkatan)) return { error: 'Angkatan harus 4 angka, contoh: 2024' };
  if (!SABUK_VALID.includes(sabuk)) return { error: 'Pilihan sabuk tidak valid' };
  if (!STATUS_VALID.includes(status)) return { error: 'Status harus Aktif atau Nonaktif' };

  const data = { nama, jurusan, angkatan, sabuk, status };

  if (withNim) {
    const nim = str(body.nim);
    if (!/^[A-Za-z0-9.\-]{5,20}$/.test(nim)) return { error: 'NIM tidak valid (5-20 huruf/angka)' };
    data.nim = nim;
  }

  if (typeof body.no_hp === 'string') {
    const hp = body.no_hp.trim();
    if (hp === '') {
      data.no_hp = null;
    } else {
      const norm = normalisasiHp(hp);
      if (!norm) return { error: 'Nomor HP tidak valid. Contoh: 081234567890' };
      data.no_hp = norm;
    }
  }

  return { data };
}

// ============================================
// PUBLIC ROUTES
// ============================================

// Public: GET /anggota
exports.getAnggotaPublic = async (req, res, next) => {
  try {
    const [anggota, jumlah] = await Promise.all([
      Anggota.findAll({
        where: { status: 'Aktif' },
        include: [akunAnggota()],
        // Data pribadi tidak diambil untuk halaman publik
        attributes: { exclude: ['no_hp', 'nim'] },
        order: [['nama', 'ASC']],
      }),
      jumlahKejuaraan(),
    ]);

    // Pisahkan pengurus dan anggota biasa
    const pengurus = [];
    const anggotaBiasa = [];

    anggota.forEach((a) => {
      const data = keAnggota(a);
      const strukturData = jabatanDari(a);

      const anggotaData = {
        ...data,
        foto: strukturData ? strukturData.foto : (data.foto || 'default.png'),
        fotoUrl: fotoUrl(strukturData, data),
        jabatan: strukturData ? strukturData.jabatan : null,
        periode: strukturData ? strukturData.periode : null,
        jumlahKejuaraan: jumlah[data.id_anggota] || 0,
      };

      if (strukturData && strukturData.jabatan) pengurus.push(anggotaData);
      else anggotaBiasa.push(anggotaData);
    });

    res.render('public/anggota', { title: 'Direktori Anggota', pengurus, anggotaBiasa });
  } catch (err) {
    console.error('Error getAnggotaPublic:', err);
    next(err);
  }
};

// Public: GET /anggota/profil/:id  -> profil + daftar kejuaraan yang sudah disetujui
exports.getProfilPublic = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return next(); // lanjut ke halaman 404

    const anggota = await Anggota.findOne({
      where: { id_anggota: id, status: 'Aktif' }, // hanya anggota aktif
      include: [akunAnggota()],
      // Hanya data yang memang tampil di direktori (tanpa NIM, email, nomor HP, password)
      attributes: ['id_anggota', 'nama', 'jurusan', 'angkatan', 'sabuk', 'foto', 'jabatan', 'periode', 'foto_pengurus'],
    });
    if (!anggota) return next();

    const daftar = await Prestasi.findAll({
      where: { id_anggota: id, status: 'approved' },
      include: ['kegiatan'],
      order: [['id_prestasi', 'DESC']],
    });

    const prestasi = daftar.map((p) => {
      const d = isiDariKegiatan(p.toJSON());
      d.ada_sertifikat = !!d.sertifikat; // nama file tidak dikirim ke halaman
      delete d.sertifikat;
      return d;
    }).sort((a, b) => b.tahun - a.tahun);
    const hitung = (juara) => prestasi.filter((p) => p.juara === juara).length;

    const data = keAnggota(anggota);
    const struktur = jabatanDari(anggota);
    res.render('public/anggota-profil', {
      title: `Profil ${data.nama}`,
      anggota: {
        ...data,
        fotoUrl: fotoUrl(struktur, data),
        jabatan: struktur ? struktur.jabatan : null,
        periode: struktur ? struktur.periode : null,
      },
      prestasi,
      ringkasan: { total: prestasi.length, juara1: hitung('Juara 1'), juara2: hitung('Juara 2'), juara3: hitung('Juara 3') },
      bisaLihatSertifikat: !!(req.session && (req.session.isLoggedIn || req.session.adminLoggedIn)),
    });
  } catch (err) {
    console.error('Error getProfilPublic:', err);
    next(err);
  }
};

// ============================================
// ADMIN ROUTES
// ============================================

// Admin: GET /anggota/admin
exports.getAnggotaAdmin = async (req, res, next) => {
  try {
    const rows = await Anggota.findAll({
      include: [akunAnggota(['email', 'created_at'])], // hash password tidak diambil
      order: [['akun', 'created_at', 'DESC']],
    });
    const anggota = rows.map(keAnggota);
    res.render('admin/anggota/index', { title: 'Kelola Anggota', anggota });
  } catch (err) {
    console.error('Error getAnggotaAdmin:', err);
    next(err);
  }
};

// Admin: POST /anggota/admin/tambah
exports.addAnggota = async (req, res) => {
  let tersimpan = false;
  const gagal = async (pesan) => {
    await removeUploadedFiles(req); // jangan tinggalkan file yatim
    req.flash('error_msg', `❌ ${pesan}`);
    return res.redirect('/anggota/admin');
  };

  try {
    const { data, error } = parseAnggotaInput(req.body, { withNim: true });
    if (error) return gagal(error);

    const lama = await Anggota.findOne({ where: { nim: data.nim }, include: 'akun' });
    if (lama && lama.akun.role !== 'pengunjung') return gagal('NIM sudah terdaftar');

    data.foto = req.file ? req.file.filename : 'default.png';
    // Akun dan data diri disimpan bersamaan. NIM yang masih pendaftar cukup dinaikkan jadi anggota.
    await Anggota.sequelize.transaction(async (t) => {
      if (lama) {
        await lama.akun.update({ role: 'anggota' }, { transaction: t });
        await lama.update(data, { transaction: t });
      } else {
        const akun = await User.create({ role: 'anggota' }, { transaction: t });
        await Anggota.create({ ...data, id_user: akun.id_user }, { transaction: t });
      }
    });
    tersimpan = true;

    req.flash('success_msg', '✅ Anggota berhasil ditambahkan!');
    return res.redirect('/anggota/admin');
  } catch (err) {
    console.error('Add anggota error:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', err && err.name === 'SequelizeUniqueConstraintError'
      ? '❌ NIM sudah terdaftar'
      : '❌ Gagal menambah anggota');
    return res.redirect('/anggota/admin');
  }
};

// Admin: POST /anggota/admin/edit/:id
exports.updateAnggota = async (req, res) => {
  const id = parseId(req.params.id);
  let tersimpan = false;
  try {
    const anggota = await cariAnggota(id);
    if (!anggota) {
      await removeUploadedFiles(req);
      req.flash('error_msg', '❌ Anggota tidak ditemukan');
      return res.redirect('/anggota/admin');
    }

    // NIM tidak bisa diubah lewat edit (NIM mengikat akun login, prestasi, dan pendaftaran kegiatan)
    const { data, error } = parseAnggotaInput(req.body, { withNim: false });
    if (error) {
      await removeUploadedFiles(req);
      req.flash('error_msg', `❌ ${error}`);
      return res.redirect('/anggota/admin');
    }

    const fotoLama = anggota.foto;
    if (req.file) data.foto = req.file.filename;

    await anggota.update(data);
    tersimpan = true;

    // Foto lama dihapus SETELAH data berhasil disimpan (foto bawaan tidak pernah dihapus)
    if (req.file && fotoLama && fotoLama !== 'default.png') await deleteStoredFile(FOTO_DIR, fotoLama);

    req.flash('success_msg', '✅ Data anggota berhasil diupdate!');
    return res.redirect('/anggota/admin');
  } catch (err) {
    console.error('Update anggota error:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', '❌ Gagal update data');
    return res.redirect('/anggota/admin');
  }
};

// Admin: DELETE /anggota/admin/hapus/:id
exports.deleteAnggota = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const anggota = await cariAnggota(id);
    if (!anggota) {
      req.flash('error_msg', '❌ Anggota tidak ditemukan');
      return res.redirect('/anggota/admin');
    }

    const { foto } = anggota;

    // Peserta disimpan sebagai JSON (tanpa foreign key), jadi pemeriksaannya dilakukan di sini
    const [jumlahPrestasi, kegiatan] = await Promise.all([
      Prestasi.count({ where: { id_anggota: id } }),
      Kegiatan.findAll({ attributes: ['peserta'] }),
    ]);
    const ikutKegiatan = kegiatan.some((k) => k.peserta.some((p) => p.id_user === anggota.id_user));
    if (jumlahPrestasi || ikutKegiatan || anggota.jabatan) {
      req.flash('error_msg', '❌ Anggota masih memiliki data terkait (prestasi, pendaftaran kegiatan, atau jabatan). Ubah statusnya menjadi Nonaktif sebagai gantinya.');
      return res.redirect('/anggota/admin');
    }

    await User.destroy({ where: { id_user: anggota.id_user } }); // baris anggota ikut terhapus (CASCADE)

    // File fisik dihapus SETELAH data berhasil dihapus
    if (foto && foto !== 'default.png') await deleteStoredFile(FOTO_DIR, foto);

    req.flash('success_msg', '✅ Anggota berhasil dihapus!');
    return res.redirect('/anggota/admin');
  } catch (err) {
    console.error('Delete anggota error:', err);
    req.flash('error_msg', '❌ Gagal menghapus data');
    return res.redirect('/anggota/admin');
  }
};

// Admin: GET /anggota/admin/export?status=Aktif|Nonaktif  (tanpa status = semua anggota)
// Hanya membaca data, jadi memakai GET. Dilindungi checkAuth di route.
exports.exportAnggota = async (req, res, next) => {
  try {
    const status = str(req.query.status);
    const where = { ...(STATUS_VALID.includes(status) && { status }) };

    const anggota = await Anggota.findAll({
      where,
      include: [akunAnggota()],
      // Hanya kolom yang dibutuhkan: email dan hash password tidak ikut diekspor
      attributes: ['nama', 'nim', 'jurusan', 'angkatan', 'sabuk', 'no_hp', 'status'],
      order: [['nama', 'ASC']],
    });

    const rows = anggota.map((a, i) => ({
      no: i + 1,
      nama: a.nama,
      nim: a.nim,
      jurusan: a.jurusan,
      angkatan: a.angkatan,
      sabuk: a.sabuk,
      no_hp: a.no_hp,
      status: a.status,
    }));

    const buffer = buildXlsx({
      sheetName: 'Anggota',
      columns: [
        { header: 'No', key: 'no', type: 'number', align: 'center', width: 6 },
        { header: 'Nama', key: 'nama' },
        { header: 'NIM', key: 'nim', align: 'center' },
        { header: 'Jurusan', key: 'jurusan' },
        { header: 'Angkatan', key: 'angkatan', type: 'number', align: 'center', width: 11 },
        { header: 'Sabuk', key: 'sabuk' },
        { header: 'No. HP', key: 'no_hp' },
        { header: 'Status', key: 'status', align: 'center', width: 11 },
      ],
      rows,
    });

    // Tanggal hari ini menurut WIB
    const tanggal = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const label = status ? status.toLowerCase() : 'semua';
    const filename = `anggota-ukm-taekwondo-${label}-${tanggal}.xlsx`;

    // Berisi data pribadi (nomor HP): jangan disimpan di cache browser/proxy
    res.set({
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store, private',
    });

    console.log(`[EXPORT-ANGGOTA] ${(req.session && req.session.adminUsername) || 'admin'} mengunduh ${rows.length} baris (${label})`);
    return res.send(buffer);
  } catch (err) {
    console.error('Export anggota error:', err);
    return next(err);
  }
};

// Diekspor untuk pengujian
exports._internal = { normalisasiHp, parseAnggotaInput, fotoUrl };