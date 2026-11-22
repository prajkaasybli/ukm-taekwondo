const path = require('path');
const { Op } = require('sequelize');
const Kegiatan = require('../models/Kegiatan');
const Anggota = require('../models/Anggota');
const PendaftaranKegiatan = require('../models/PendaftaranKegiatan');
const KegiatanLampiran = require('../models/KegiatanLampiran');
const KegiatanPersyaratan = require('../models/KegiatanPersyaratan');
const PengumpulanPersyaratan = require('../models/PengumpulanPersyaratan');
const { removeUploadedFiles, deleteStoredFile, resolveStoredFile } = require('../middleware/upload');
const { cleanQuery, buildSearchWhere } = require('../utils/search');
const { FAKULTAS, KODE_FAKULTAS, POMSAE, KYOURUGI, parseKategori, labelKategori } = require('../utils/kategori');
const { buildXlsx } = require('../utils/xlsx');
const { buildDocx } = require('../utils/docx');

const FOTO_DIR = 'kegiatan/foto';
const FILE_DIR = 'kegiatan/file';
const LAMPIRAN_DIR = 'kegiatan/lampiran';       // privat (private_uploads/)
const PENGUMPULAN_DIR = 'kegiatan/pengumpulan'; // privat: berkas persyaratan yang dikumpulkan anggota

const JENIS_NON_KEJUARAAN = ['Latihan Rutin', 'Seminar', 'Sosial', 'Internal'];
const MAX_PERSYARATAN = 15;
const MAX_LAMPIRAN = 10;
const WA_HOSTS = ['chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'www.whatsapp.com', 'api.whatsapp.com'];
// Link pengumpulan persyaratan hanya boleh ke Google Drive / Docs (https)
const LINK_HOSTS = ['drive.google.com', 'docs.google.com'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// ID dari URL harus bilangan bulat positif
function parseId(value) {
  return /^\d{1,10}$/.test(String(value)) ? parseInt(value, 10) : null;
}

function parseUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch (e) {
    return null;
  }
}

// Tanggal hari ini menurut WIB (format YYYY-MM-DD)
function hariIniWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// "Sabtu, 12 Desember 2026" dari tanggal YYYY-MM-DD (tanpa pergeseran zona waktu)
function tanggalLengkap(tanggal) {
  const d = new Date(`${String(tanggal).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(tanggal);
  return d.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

// Link Google Drive/Docs yang valid: https, host resmi Google, tanpa user:password
function isLinkDrive(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) return false;
  const u = parseUrl(value);
  return !!u && u.protocol === 'https:' && !u.username && !u.password && LINK_HOSTS.includes(u.hostname.toLowerCase());
}

// Untuk nama file unduhan: huruf/angka dan tanda hubung saja
function slug(value, max = 40) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, max) || 'berkas';
}

// Teks status persyaratan untuk admin & ekspor, mis. "Sudah lengkap" / "Belum lengkap 2/4"
function teksStatus(terkumpul, total) {
  if (!total) return '-';
  return terkumpul >= total ? 'Sudah lengkap' : `Belum lengkap ${terkumpul}/${total}`;
}

// Nama file asli dari pengguna dirapikan untuk ditampilkan / nama saat diunduh.
// (multer membaca nama sebagai latin1, jadi dikonversi dulu agar huruf non-ASCII tidak rusak)
function namaTampil(originalname) {
  let n = String(originalname || 'berkas');
  try { n = Buffer.from(n, 'latin1').toString('utf8'); } catch (e) { /* abaikan */ }
  n = path.basename(n).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').trim() || 'berkas';
  const ext = path.extname(n);
  const base = n.slice(0, n.length - ext.length).slice(0, 140);
  return (base + ext).slice(0, 150);
}

// Validasi & pembersihan input form kegiatan. Hanya field yang dikenal yang diambil.
function parseKegiatanInput(body) {
  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  const nama_kegiatan = s(body.nama_kegiatan);
  const tipe = s(body.tipe);
  const tanggal = s(body.tanggal);
  const lokasi = s(body.lokasi);
  const deskripsi = s(body.deskripsi);
  const linkWa = s(body.link_wa);

  if (!nama_kegiatan || nama_kegiatan.length > 150) return { error: 'Nama kegiatan wajib diisi (maksimal 150 karakter)' };
  if (!['kejuaraan', 'internal'].includes(tipe)) return { error: 'Pilih tipe kegiatan: Kejuaraan atau Acara Internal' };

  // Kejuaraan selalu berjenis "Kompetisi"; acara internal memilih jenisnya sendiri
  let jenis = 'Kompetisi';
  if (tipe === 'internal') {
    jenis = s(body.jenis);
    if (!JENIS_NON_KEJUARAAN.includes(jenis)) return { error: 'Jenis kegiatan tidak valid' };
  }

  // Tanggal harus format YYYY-MM-DD dan benar-benar ada di kalender (mis. 2026-02-31 ditolak)
  const tgl = /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? new Date(`${tanggal}T00:00:00Z`) : null;
  if (!tgl || Number.isNaN(tgl.getTime()) || tgl.toISOString().slice(0, 10) !== tanggal) {
    return { error: 'Tanggal pelaksanaan tidak valid' };
  }

  if (!lokasi || lokasi.length > 100) return { error: 'Tempat pelaksanaan wajib diisi (maksimal 100 karakter)' };
  if (deskripsi.length < 20) return { error: 'Deskripsi wajib diisi dengan jelas (minimal 20 karakter): jelaskan kegiatannya, acaranya, dan hal penting lainnya' };
  if (deskripsi.length > 10000) return { error: 'Deskripsi terlalu panjang (maksimal 10.000 karakter)' };

  // Link grup WhatsApp: hanya http/https dan hanya domain WhatsApp
  let link_wa = null;
  if (linkWa) {
    const u = parseUrl(linkWa);
    if (linkWa.length > 500 || !u || !WA_HOSTS.includes(u.hostname.toLowerCase())) {
      return { error: 'Link grup WhatsApp tidak valid. Contoh: https://chat.whatsapp.com/xxxxxxxx' };
    }
    link_wa = linkWa;
  }

  // Persyaratan yang harus dikumpulkan: satu per baris
  const baris = s(body.persyaratan).split(/\r?\n/).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const persyaratan = [];
  const dilihat = new Set();
  for (const nama of baris) {
    if (nama.length > 150) return { error: 'Satu persyaratan maksimal 150 karakter' };
    if (dilihat.has(nama.toLowerCase())) continue;
    dilihat.add(nama.toLowerCase());
    persyaratan.push(nama);
  }
  if (persyaratan.length > MAX_PERSYARATAN) return { error: `Persyaratan maksimal ${MAX_PERSYARATAN} item` };

  return {
    data: {
      nama_kegiatan,
      jenis,
      tipe,
      tanggal,
      lokasi,
      deskripsi,
      ada_pendaftaran: body.ada_pendaftaran ? 1 : 0,
      link_wa,
    },
    persyaratan,
  };
}

function filesOf(req, field) {
  return req.files && req.files[field] ? req.files[field] : [];
}

// ---------- Publik ----------
exports.getKegiatanPublic = async (req, res, next) => {
  try {
    const q = cleanQuery(req.query.q);
    const where = buildSearchWhere(q, ['nama_kegiatan', 'lokasi', 'jenis']);
    const kegiatan = await Kegiatan.findAll({ ...(where ? { where } : {}), order: [['tanggal', 'DESC']] });
    res.render('public/kegiatan', { title: 'Kegiatan', kegiatan, q });
  } catch (err) {
    next(err);
  }
};

exports.getKegiatanDetail = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) return res.redirect('/kegiatan');

    let isAnggota = false;
    let pendaftaran = null;
    let anggota = null;
    if (req.session.isLoggedIn && req.session.anggotaId) {
      isAnggota = true;
      pendaftaran = await PendaftaranKegiatan.findOne({
        where: { id_kegiatan: id, id_anggota: req.session.anggotaId },
      });
      anggota = await Anggota.findByPk(req.session.anggotaId, {
        attributes: ['id_anggota', 'nama', 'nim', 'jurusan', 'fakultas'],
      });
    }
    const sudahDaftar = !!pendaftaran;

    const persyaratan = await KegiatanPersyaratan.findAll({
      where: { id_kegiatan: id },
      order: [['urutan', 'ASC'], ['id_persyaratan', 'ASC']],
    });
    // Status pengumpulan milik anggota ini (nama file di server tidak dikirim ke view)
    const pengumpulan = {};
    if (sudahDaftar && persyaratan.length) {
      const hasil = await PengumpulanPersyaratan.findAll({
        where: { id_pendaftaran_kegiatan: pendaftaran.id_pendaftaran_kegiatan },
      });
      hasil.forEach((r) => {
        const link = r.link && isLinkDrive(r.link) ? r.link : null;
        if (!r.file && !link) return;
        pengumpulan[r.id_persyaratan] = { id: r.id_pengumpulan, adaFile: !!r.file, link, tanggal: r.tanggal_kumpul };
      });
    }
    const progres = {
      terkumpul: persyaratan.filter((p) => pengumpulan[p.id_persyaratan]).length,
      total: persyaratan.length,
    };

    // File persyaratan HANYA dikirim ke view jika anggota sudah mendaftar
    const lampiran = sudahDaftar
      ? await KegiatanLampiran.findAll({ where: { id_kegiatan: id }, order: [['id_lampiran', 'ASC']] })
      : [];

    res.render('public/kegiatan-detail', {
      title: kegiatan.nama_kegiatan,
      kegiatan,
      isAnggota,
      sudahDaftar,
      pendaftaran,
      anggota,
      persyaratan,
      pengumpulan,
      progres,
      lampiran,
      tutup: String(kegiatan.tanggal) < hariIniWIB(),
      fakultasList: FAKULTAS,
      fakultasNama: Object.fromEntries(FAKULTAS.map((f) => [f.kode, f.nama])),
      pomsaeList: POMSAE,
      kyourugiList: KYOURUGI,
      labelKategori,
    });
  } catch (err) {
    next(err);
  }
};

// POST /kegiatan/daftar/:id  (route sudah mewajibkan login anggota)
exports.daftarKegiatan = async (req, res) => {
  const id = parseId(req.params.id);
  const kembali = id ? `/kegiatan/detail/${id}` : '/kegiatan';
  const gagal = (pesan) => {
    req.flash('error_msg', pesan);
    return res.redirect(kembali);
  };

  try {
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan || !kegiatan.ada_pendaftaran) return res.redirect('/kegiatan');
    if (String(kegiatan.tanggal) < hariIniWIB()) return gagal('Pendaftaran sudah ditutup karena kegiatan telah lewat');

    const anggotaId = req.session.anggotaId;
    const anggota = await Anggota.findByPk(anggotaId, { attributes: ['id_anggota', 'fakultas'] });
    if (!anggota) return gagal('Data anggota tidak ditemukan');

    const defaults = { id_kegiatan: id, id_anggota: anggotaId };

    if (kegiatan.tipe === 'kejuaraan') {
      const k = parseKategori(req.body || {});
      if (k.error) return gagal(k.error);
      defaults.kategori = k.kategori;
      defaults.sub_kategori = k.sub_kategori;

      // Fakultas belum tersimpan: wajib dipilih sekali, lalu disimpan ke profil anggota
      if (!anggota.fakultas) {
        const fak = typeof req.body.fakultas === 'string' ? req.body.fakultas.trim() : '';
        if (!KODE_FAKULTAS.includes(fak)) return gagal('Pilih fakultas Anda');
        await Anggota.update(
          { fakultas: fak },
          { where: { id_anggota: anggotaId, fakultas: { [Op.or]: [null, ''] } } }
        );
      }
    }

    // findOrCreate mencegah pendaftaran ganda saat tombol diklik dua kali
    const [, dibuat] = await PendaftaranKegiatan.findOrCreate({
      where: { id_kegiatan: id, id_anggota: anggotaId },
      defaults,
    });

    if (dibuat) req.flash('success_msg', 'Berhasil mendaftar kegiatan!');
    else req.flash('error_msg', 'Anda sudah terdaftar pada kegiatan ini');
    return res.redirect(kembali);
  } catch (err) {
    console.error('Error daftarKegiatan:', err);
    return gagal('Gagal mendaftar');
  }
};

// GET /kegiatan/lampiran/:id  -> unduh file persyaratan.
// Admin boleh; anggota hanya jika SUDAH mendaftar pada kegiatan tersebut. Selain itu 404.
exports.unduhLampiran = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const lampiran = id ? await KegiatanLampiran.findByPk(id) : null;
    if (!lampiran) return res.status(404).send('Berkas tidak ditemukan');

    if (!res.locals.viewerIsAdmin) {
      const terdaftar = await PendaftaranKegiatan.findOne({
        where: { id_kegiatan: lampiran.id_kegiatan, id_anggota: req.session.anggotaId },
      });
      if (!terdaftar) return res.status(404).send('Berkas tidak ditemukan');
    }

    const full = resolveStoredFile(LAMPIRAN_DIR, lampiran.file, true);
    if (!full) return res.status(404).send('Berkas tidak ditemukan');

    res.setHeader('Cache-Control', 'private, no-store');
    return res.download(full, lampiran.nama, (err) => {
      if (err && !res.headersSent) res.status(404).send('Berkas tidak ditemukan');
    });
  } catch (err) {
    return next(err);
  }
};

// POST /kegiatan/kumpul/:id  (id = id_persyaratan). Unggah file ATAU tempel link Google Drive.
// Mengumpulkan ulang = mengganti yang lama.
exports.kumpulPersyaratan = async (req, res) => {
  const idPersyaratan = parseId(req.params.id);
  let kembali = '/kegiatan';
  let tersimpan = false;
  const gagal = async (pesan) => {
    if (!tersimpan) await removeUploadedFiles(req); // jangan tinggalkan file yatim
    req.flash('error_msg', pesan);
    return res.redirect(kembali);
  };

  try {
    const persyaratan = idPersyaratan ? await KegiatanPersyaratan.findByPk(idPersyaratan) : null;
    if (!persyaratan) return gagal('Persyaratan tidak ditemukan');
    const kegiatan = await Kegiatan.findByPk(persyaratan.id_kegiatan);
    if (!kegiatan) return gagal('Kegiatan tidak ditemukan');
    kembali = `/kegiatan/detail/${kegiatan.id_kegiatan}#kumpul`;

    if (String(kegiatan.tanggal) < hariIniWIB()) return gagal('Pengumpulan sudah ditutup karena kegiatan telah lewat');

    const pendaftaran = await PendaftaranKegiatan.findOne({
      where: { id_kegiatan: kegiatan.id_kegiatan, id_anggota: req.session.anggotaId },
    });
    if (!pendaftaran) return gagal('Daftar kegiatan ini terlebih dahulu sebelum mengumpulkan persyaratan');

    const link = str(req.body && req.body.link);
    const file = req.file || null;
    if (file && link) return gagal('Pilih salah satu: unggah file ATAU tempel link, jangan keduanya');
    if (!file && !link) return gagal('Pilih file untuk diunggah atau tempel link Google Drive');
    if (link && !isLinkDrive(link)) {
      return gagal('Link tidak valid. Gunakan link Google Drive atau Docs yang diawali https://drive.google.com/ atau https://docs.google.com/');
    }

    const nilai = { file: file ? file.filename : null, link: link || null, tanggal_kumpul: new Date() };
    const where = { id_pendaftaran_kegiatan: pendaftaran.id_pendaftaran_kegiatan, id_persyaratan: idPersyaratan };
    let fileLama = null;

    const ada = await PengumpulanPersyaratan.findOne({ where });
    if (ada) {
      fileLama = ada.file;
      await ada.update(nilai);
    } else {
      try {
        await PengumpulanPersyaratan.create({ ...where, ...nilai });
      } catch (e) {
        if (e.name !== 'SequelizeUniqueConstraintError') throw e;
        // Tombol terklik dua kali: baris sudah dibuat request lain, perbarui saja
        const lagi = await PengumpulanPersyaratan.findOne({ where });
        fileLama = lagi.file;
        await lagi.update(nilai);
      }
    }
    tersimpan = true;

    // File lama dihapus SETELAH data berhasil disimpan
    if (fileLama && fileLama !== nilai.file) await deleteStoredFile(PENGUMPULAN_DIR, fileLama, true);

    req.flash('success_msg', `"${persyaratan.nama}" berhasil dikumpulkan`);
    return res.redirect(kembali);
  } catch (err) {
    console.error('Error kumpulPersyaratan:', err);
    return gagal('Gagal menyimpan persyaratan');
  }
};

// DELETE /kegiatan/kumpul/:id  (id = id_persyaratan). Anggota menarik kembali kiriman miliknya.
exports.hapusPengumpulan = async (req, res) => {
  const idPersyaratan = parseId(req.params.id);
  let kembali = '/kegiatan';
  const gagal = (pesan) => {
    req.flash('error_msg', pesan);
    return res.redirect(kembali);
  };

  try {
    const persyaratan = idPersyaratan ? await KegiatanPersyaratan.findByPk(idPersyaratan) : null;
    if (!persyaratan) return gagal('Persyaratan tidak ditemukan');
    const kegiatan = await Kegiatan.findByPk(persyaratan.id_kegiatan);
    if (!kegiatan) return gagal('Kegiatan tidak ditemukan');
    kembali = `/kegiatan/detail/${kegiatan.id_kegiatan}#kumpul`;

    if (String(kegiatan.tanggal) < hariIniWIB()) return gagal('Pengumpulan sudah ditutup karena kegiatan telah lewat');

    const pendaftaran = await PendaftaranKegiatan.findOne({
      where: { id_kegiatan: kegiatan.id_kegiatan, id_anggota: req.session.anggotaId },
    });
    const kiriman = pendaftaran
      ? await PengumpulanPersyaratan.findOne({
          where: { id_pendaftaran_kegiatan: pendaftaran.id_pendaftaran_kegiatan, id_persyaratan: idPersyaratan },
        })
      : null;
    if (!kiriman) return gagal('Anda belum mengumpulkan persyaratan ini');

    const { file } = kiriman;
    await kiriman.destroy();
    await deleteStoredFile(PENGUMPULAN_DIR, file, true);

    req.flash('success_msg', `Kiriman "${persyaratan.nama}" dihapus`);
    return res.redirect(kembali);
  } catch (err) {
    console.error('Error hapusPengumpulan:', err);
    return gagal('Gagal menghapus kiriman');
  }
};

// GET /kegiatan/berkas/:id  (id = id_pengumpulan). Admin, atau pemilik berkas itu sendiri. Selain itu 404.
exports.unduhBerkas = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const kiriman = id ? await PengumpulanPersyaratan.findByPk(id) : null;
    if (!kiriman || !kiriman.file) return res.status(404).send('Berkas tidak ditemukan');

    const pendaftaran = await PendaftaranKegiatan.findByPk(kiriman.id_pendaftaran_kegiatan);
    if (!pendaftaran) return res.status(404).send('Berkas tidak ditemukan');
    if (!res.locals.viewerIsAdmin && pendaftaran.id_anggota !== req.session.anggotaId) {
      return res.status(404).send('Berkas tidak ditemukan');
    }

    const full = resolveStoredFile(PENGUMPULAN_DIR, kiriman.file, true);
    if (!full) return res.status(404).send('Berkas tidak ditemukan');

    const [syarat, anggota] = await Promise.all([
      KegiatanPersyaratan.findByPk(kiriman.id_persyaratan, { attributes: ['nama'] }),
      Anggota.findByPk(pendaftaran.id_anggota, { attributes: ['nama', 'nim'] }),
    ]);
    // Contoh nama unduhan: 2210512345_Budi-Santoso_Foto-KTP.jpg
    const nama = [anggota && anggota.nim, anggota && anggota.nama, syarat && syarat.nama]
      .filter(Boolean)
      .map((v) => slug(v))
      .join('_') + path.extname(kiriman.file).toLowerCase();

    res.setHeader('Cache-Control', 'private, no-store');
    return res.download(full, nama, (err) => {
      if (err && !res.headersSent) res.status(404).send('Berkas tidak ditemukan');
    });
  } catch (err) {
    return next(err);
  }
};

// ---------- Admin ----------
exports.getKegiatanAdmin = async (req, res, next) => {
  try {
    const kegiatan = await Kegiatan.findAll({ order: [['tanggal', 'DESC']] });
    res.render('admin/kegiatan/index', { title: 'Kelola Kegiatan', kegiatan });
  } catch (err) {
    next(err);
  }
};

exports.showAddForm = (req, res) => {
  res.render('admin/kegiatan/tambah', { title: 'Tambah Kegiatan' });
};

exports.addKegiatan = async (req, res) => {
  let tersimpan = false;
  try {
    const { data, error, persyaratan } = parseKegiatanInput(req.body);
    if (error) {
      await removeUploadedFiles(req); // jangan tinggalkan file yatim
      req.flash('error_msg', error);
      return res.redirect('/kegiatan/admin/tambah');
    }

    const lampiranBaru = filesOf(req, 'lampiran');
    if (lampiranBaru.length > MAX_LAMPIRAN) {
      await removeUploadedFiles(req);
      req.flash('error_msg', `File persyaratan maksimal ${MAX_LAMPIRAN}`);
      return res.redirect('/kegiatan/admin/tambah');
    }

    if (req.files && req.files.foto) data.foto = req.files.foto[0].filename;
    if (req.files && req.files.file_penjelasan) data.file_penjelasan = req.files.file_penjelasan[0].filename;

    await Kegiatan.sequelize.transaction(async (t) => {
      const baru = await Kegiatan.create(data, { transaction: t });
      if (persyaratan.length) {
        await KegiatanPersyaratan.bulkCreate(
          persyaratan.map((nama, i) => ({ id_kegiatan: baru.id_kegiatan, nama, urutan: i })),
          { transaction: t }
        );
      }
      if (lampiranBaru.length) {
        await KegiatanLampiran.bulkCreate(
          lampiranBaru.map((f) => ({ id_kegiatan: baru.id_kegiatan, nama: namaTampil(f.originalname), file: f.filename })),
          { transaction: t }
        );
      }
    });
    tersimpan = true;

    req.flash('success_msg', 'Kegiatan berhasil ditambahkan!');
    return res.redirect('/kegiatan/admin');
  } catch (err) {
    console.error('Error addKegiatan:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', 'Gagal menambah kegiatan');
    return res.redirect('/kegiatan/admin/tambah');
  }
};

exports.showEditForm = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) return res.redirect('/kegiatan/admin');

    const [lampiran, persyaratan] = await Promise.all([
      KegiatanLampiran.findAll({ where: { id_kegiatan: id }, order: [['id_lampiran', 'ASC']] }),
      KegiatanPersyaratan.findAll({ where: { id_kegiatan: id }, order: [['urutan', 'ASC'], ['id_persyaratan', 'ASC']] }),
    ]);
    res.render('admin/kegiatan/edit', { title: 'Edit Kegiatan', kegiatan, lampiran, persyaratan });
  } catch (err) {
    next(err);
  }
};

exports.updateKegiatan = async (req, res) => {
  const id = parseId(req.params.id);
  let tersimpan = false;
  const filePengumpulanHapus = [];
  try {
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) {
      await removeUploadedFiles(req);
      return res.redirect('/kegiatan/admin');
    }

    const { data, error, persyaratan } = parseKegiatanInput(req.body);
    if (error) {
      await removeUploadedFiles(req);
      req.flash('error_msg', error);
      return res.redirect(`/kegiatan/admin/edit/${id}`);
    }

    const lampiranBaru = filesOf(req, 'lampiran');
    const jumlahLampiranLama = await KegiatanLampiran.count({ where: { id_kegiatan: id } });
    if (jumlahLampiranLama + lampiranBaru.length > MAX_LAMPIRAN) {
      await removeUploadedFiles(req);
      req.flash('error_msg', `File persyaratan maksimal ${MAX_LAMPIRAN} per kegiatan`);
      return res.redirect(`/kegiatan/admin/edit/${id}`);
    }

    const fotoBaru = req.files && req.files.foto ? req.files.foto[0] : null;
    const fileBaru = req.files && req.files.file_penjelasan ? req.files.file_penjelasan[0] : null;
    if (fotoBaru) data.foto = fotoBaru.filename;
    if (fileBaru) data.file_penjelasan = fileBaru.filename;

    const fotoLama = kegiatan.foto;
    const fileLama = kegiatan.file_penjelasan;

    await Kegiatan.sequelize.transaction(async (t) => {
      await kegiatan.update(data, { transaction: t });

      // Sinkronkan daftar persyaratan: yang namanya sama dipertahankan (hasil pengumpulan tetap aman),
      // yang baru ditambah, yang dihapus dari daftar ikut menghapus hasil pengumpulannya.
      const lama = await KegiatanPersyaratan.findAll({ where: { id_kegiatan: id }, transaction: t });
      const petaLama = new Map(lama.map((r) => [r.nama.toLowerCase(), r]));
      const dipakai = new Set();
      for (let i = 0; i < persyaratan.length; i += 1) {
        const row = petaLama.get(persyaratan[i].toLowerCase());
        if (row) {
          dipakai.add(row.id_persyaratan);
          await row.update({ nama: persyaratan[i], urutan: i }, { transaction: t });
        } else {
          await KegiatanPersyaratan.create({ id_kegiatan: id, nama: persyaratan[i], urutan: i }, { transaction: t });
        }
      }
      const dibuang = lama.filter((r) => !dipakai.has(r.id_persyaratan)).map((r) => r.id_persyaratan);
      if (dibuang.length) {
        const kumpul = await PengumpulanPersyaratan.findAll({ where: { id_persyaratan: dibuang }, transaction: t });
        kumpul.forEach((k) => { if (k.file) filePengumpulanHapus.push(k.file); });
        await PengumpulanPersyaratan.destroy({ where: { id_persyaratan: dibuang }, transaction: t });
        await KegiatanPersyaratan.destroy({ where: { id_persyaratan: dibuang }, transaction: t });
      }

      if (lampiranBaru.length) {
        await KegiatanLampiran.bulkCreate(
          lampiranBaru.map((f) => ({ id_kegiatan: id, nama: namaTampil(f.originalname), file: f.filename })),
          { transaction: t }
        );
      }
    });
    tersimpan = true;

    // File lama dihapus SETELAH data berhasil disimpan (jika update gagal, file lama tetap aman)
    if (fotoBaru) await deleteStoredFile(FOTO_DIR, fotoLama);
    if (fileBaru) await deleteStoredFile(FILE_DIR, fileLama);
    await Promise.all(filePengumpulanHapus.map((f) => deleteStoredFile(PENGUMPULAN_DIR, f, true)));

    req.flash('success_msg', 'Kegiatan berhasil diupdate!');
    return res.redirect('/kegiatan/admin');
  } catch (err) {
    console.error('Error updateKegiatan:', err);
    if (!tersimpan) await removeUploadedFiles(req);
    req.flash('error_msg', 'Gagal update kegiatan');
    return res.redirect(id ? `/kegiatan/admin/edit/${id}` : '/kegiatan/admin');
  }
};

// DELETE /kegiatan/admin/lampiran/:id
exports.deleteLampiran = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const lampiran = id ? await KegiatanLampiran.findByPk(id) : null;
    if (!lampiran) {
      req.flash('error_msg', 'File tidak ditemukan');
      return res.redirect('/kegiatan/admin');
    }
    const { id_kegiatan, file } = lampiran;
    await lampiran.destroy();
    await deleteStoredFile(LAMPIRAN_DIR, file, true);
    req.flash('success_msg', 'File persyaratan dihapus');
    return res.redirect(`/kegiatan/admin/edit/${id_kegiatan}`);
  } catch (err) {
    console.error('Error deleteLampiran:', err);
    req.flash('error_msg', 'Gagal menghapus file');
    return res.redirect('/kegiatan/admin');
  }
};

// DELETE /kegiatan/admin/hapus/:id
exports.deleteKegiatan = async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) {
      req.flash('error_msg', 'Kegiatan tidak ditemukan');
      return res.redirect('/kegiatan/admin');
    }

    const { foto, file_penjelasan } = kegiatan;
    const lampiran = await KegiatanLampiran.findAll({ where: { id_kegiatan: id } });
    const pendaftar = await PendaftaranKegiatan.findAll({ where: { id_kegiatan: id }, attributes: ['id_pendaftaran_kegiatan'] });
    const idPendaftar = pendaftar.map((p) => p.id_pendaftaran_kegiatan);
    const kumpul = idPendaftar.length
      ? await PengumpulanPersyaratan.findAll({ where: { id_pendaftaran_kegiatan: idPendaftar } })
      : [];

    // Semua data terkait ikut dihapus dalam satu transaksi: jika salah satu gagal, tidak ada yang terhapus
    await Kegiatan.sequelize.transaction(async (t) => {
      if (idPendaftar.length) {
        await PengumpulanPersyaratan.destroy({ where: { id_pendaftaran_kegiatan: idPendaftar }, transaction: t });
      }
      await KegiatanPersyaratan.destroy({ where: { id_kegiatan: id }, transaction: t });
      await KegiatanLampiran.destroy({ where: { id_kegiatan: id }, transaction: t });
      await PendaftaranKegiatan.destroy({ where: { id_kegiatan: id }, transaction: t });
      await kegiatan.destroy({ transaction: t });
    });

    // File fisik dihapus SETELAH data berhasil dihapus
    await deleteStoredFile(FOTO_DIR, foto);
    await deleteStoredFile(FILE_DIR, file_penjelasan);
    await Promise.all(lampiran.map((l) => deleteStoredFile(LAMPIRAN_DIR, l.file, true)));
    await Promise.all(kumpul.filter((k) => k.file).map((k) => deleteStoredFile(PENGUMPULAN_DIR, k.file, true)));

    req.flash('success_msg', 'Kegiatan berhasil dihapus!');
    return res.redirect('/kegiatan/admin');
  } catch (err) {
    console.error('Error deleteKegiatan:', err);
    req.flash('error_msg', 'Gagal menghapus kegiatan');
    return res.redirect('/kegiatan/admin');
  }
};

// Data pendaftar + status persyaratan masing-masing. Dipakai halaman admin dan kedua ekspor,
// supaya angka di layar dan di file selalu sama.
async function muatPendaftar(kegiatan) {
  const id = kegiatan.id_kegiatan;
  const [rows, persyaratan] = await Promise.all([
    PendaftaranKegiatan.findAll({
      where: { id_kegiatan: id },
      order: [['tanggal_daftar', 'ASC'], ['id_pendaftaran_kegiatan', 'ASC']],
    }),
    KegiatanPersyaratan.findAll({
      where: { id_kegiatan: id },
      order: [['urutan', 'ASC'], ['id_persyaratan', 'ASC']],
    }),
  ]);

  // Data anggota diambil terpisah (tidak bergantung pada relasi model); email/password tidak diambil
  const idAnggota = [...new Set(rows.map((r) => r.id_anggota))];
  const idDaftar = rows.map((r) => r.id_pendaftaran_kegiatan);
  const [anggotaList, kiriman] = await Promise.all([
    idAnggota.length
      ? Anggota.findAll({
          where: { id_anggota: idAnggota },
          attributes: ['id_anggota', 'nama', 'nim', 'fakultas', 'jurusan', 'angkatan', 'no_hp'],
        })
      : [],
    idDaftar.length && persyaratan.length
      ? PengumpulanPersyaratan.findAll({ where: { id_pendaftaran_kegiatan: idDaftar } })
      : [],
  ]);
  const petaAnggota = new Map(anggotaList.map((a) => [a.id_anggota, a]));
  const petaKiriman = new Map(kiriman.map((k) => [`${k.id_pendaftaran_kegiatan}:${k.id_persyaratan}`, k]));

  const kejuaraan = kegiatan.tipe === 'kejuaraan';
  const pendaftar = rows.map((r, i) => {
    const a = petaAnggota.get(r.id_anggota);
    const item = persyaratan.map((p) => {
      const k = petaKiriman.get(`${r.id_pendaftaran_kegiatan}:${p.id_persyaratan}`);
      const link = k && k.link && isLinkDrive(k.link) ? k.link : null;
      const adaFile = !!(k && k.file);
      return {
        id_persyaratan: p.id_persyaratan,
        nama: p.nama,
        terkumpul: adaFile || !!link,
        id_pengumpulan: k ? k.id_pengumpulan : null,
        adaFile,
        link,
        tanggal: k ? k.tanggal_kumpul : null,
      };
    });
    const terkumpul = item.filter((x) => x.terkumpul).length;
    return {
      no: i + 1,
      id_pendaftaran: r.id_pendaftaran_kegiatan,
      nama: a ? a.nama : 'Data anggota sudah dihapus',
      nim: a ? a.nim : '-',
      fakultas: a && a.fakultas ? a.fakultas : '-',
      jurusan: a ? a.jurusan : '-',
      angkatan: a ? a.angkatan : '-',
      no_hp: a && a.no_hp ? a.no_hp : '-',
      kategori: kejuaraan ? labelKategori(r.kategori, r.sub_kategori) : '-',
      tanggal_daftar: r.tanggal_daftar,
      item,
      terkumpul,
      total: persyaratan.length,
      lengkap: persyaratan.length > 0 && terkumpul >= persyaratan.length,
      statusTeks: teksStatus(terkumpul, persyaratan.length),
    };
  });

  return { persyaratan, pendaftar };
}

// GET /kegiatan/admin/pendaftaran/:id
exports.getPendaftaranKegiatan = async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) return res.redirect('/kegiatan/admin');

    const { persyaratan, pendaftar } = await muatPendaftar(kegiatan);

    // Rekap jumlah per kategori (kejuaraan)
    const rekap = {};
    if (kegiatan.tipe === 'kejuaraan') {
      pendaftar.forEach((p) => { rekap[p.kategori] = (rekap[p.kategori] || 0) + 1; });
    }

    const lengkap = pendaftar.filter((p) => p.lengkap).length;
    res.render('admin/kegiatan/pendaftaran', {
      title: `Pendaftaran - ${kegiatan.nama_kegiatan}`,
      pendaftar,
      kegiatan,
      persyaratan,
      rekap,
      ringkasan: { total: pendaftar.length, lengkap, belum: pendaftar.length - lengkap },
    });
  } catch (err) {
    console.error('Get pendaftaran error:', err);
    next(err);
  }
};

// DELETE /kegiatan/admin/pendaftaran/:id/hapus/:idDaftar
// Menghapus pendaftar beserta berkas persyaratannya, sehingga anggota itu bisa mendaftar lagi.
exports.hapusPendaftar = async (req, res) => {
  const id = parseId(req.params.id);
  const idDaftar = parseId(req.params.idDaftar);
  const kembali = id ? `/kegiatan/admin/pendaftaran/${id}` : '/kegiatan/admin';
  try {
    const pendaftar = idDaftar ? await PendaftaranKegiatan.findByPk(idDaftar) : null;
    // Pastikan pendaftar memang milik kegiatan di alamat ini
    if (!pendaftar || pendaftar.id_kegiatan !== id) {
      req.flash('error_msg', 'Pendaftar tidak ditemukan');
      return res.redirect(kembali);
    }

    const kiriman = await PengumpulanPersyaratan.findAll({
      where: { id_pendaftaran_kegiatan: idDaftar },
    });

    await Kegiatan.sequelize.transaction(async (t) => {
      await PengumpulanPersyaratan.destroy({ where: { id_pendaftaran_kegiatan: idDaftar }, transaction: t });
      await pendaftar.destroy({ transaction: t });
    });

    // File fisik dihapus SETELAH data berhasil dihapus
    await Promise.all(kiriman.filter((k) => k.file).map((k) => deleteStoredFile(PENGUMPULAN_DIR, k.file, true)));

    req.flash('success_msg', 'Pendaftar dihapus. Anggota tersebut bisa mendaftar kembali.');
    return res.redirect(kembali);
  } catch (err) {
    console.error('Error hapusPendaftar:', err);
    req.flash('error_msg', 'Gagal menghapus pendaftar');
    return res.redirect(kembali);
  }
};

// GET /kegiatan/admin/pendaftaran/:id/ekspor.xlsx  dan  .../ekspor.docx
async function eksporPendaftaran(req, res, next, format) {
  try {
    const id = parseId(req.params.id);
    const kegiatan = id ? await Kegiatan.findByPk(id) : null;
    if (!kegiatan) return res.redirect('/kegiatan/admin');

    const { persyaratan, pendaftar } = await muatPendaftar(kegiatan);
    const kejuaraan = kegiatan.tipe === 'kejuaraan';
    const adaSyarat = persyaratan.length > 0;

    const rows = pendaftar.map((p) => {
      const baris = {
        no: p.no,
        nama: p.nama,
        nim: p.nim,
        fakultas: p.fakultas,
        jurusan: p.jurusan,
        kategori: p.kategori,
        status: p.statusTeks,
      };
      p.item.forEach((x) => { baris[`p_${x.id_persyaratan}`] = x.terkumpul ? 'Sudah' : 'Belum'; });
      return baris;
    });

    // Tanggal hari ini menurut WIB
    const hari = hariIniWIB();
    const nama = `pendaftar-${slug(kegiatan.nama_kegiatan, 50)}-${hari}`;
    const kolom = (lebar) => [
      { header: 'No', key: 'no', type: 'number', align: 'center', width: lebar ? 5 : 6 },
      { header: 'Nama', key: 'nama', width: lebar ? 24 : undefined },
      { header: 'NIM', key: 'nim', align: 'center', width: lebar ? 14 : undefined },
      { header: 'Fakultas', key: 'fakultas', align: 'center', width: lebar ? 10 : undefined },
      { header: 'Jurusan', key: 'jurusan', width: lebar ? 24 : undefined },
      ...(kejuaraan ? [{ header: 'Kategori', key: 'kategori', width: lebar ? 20 : undefined }] : []),
      ...(adaSyarat ? [{ header: 'Status Persyaratan', key: 'status', align: 'center', width: lebar ? 18 : undefined }] : []),
    ];

    let buffer;
    let mime;
    let ekstensi;
    if (format === 'docx') {
      buffer = buildDocx({
        title: `Daftar Pendaftar: ${kegiatan.nama_kegiatan}`,
        lines: [
          `${tanggalLengkap(kegiatan.tanggal)} | ${kegiatan.lokasi}`,
          `${kejuaraan ? 'Kejuaraan' : 'Acara internal'} | Jumlah pendaftar: ${pendaftar.length}`,
        ],
        columns: kolom(true),
        rows,
      });
      mime = DOCX_MIME;
      ekstensi = 'docx';
    } else {
      // Excel: ditambah satu kolom per persyaratan (Sudah / Belum) agar mudah difilter
      buffer = buildXlsx({
        sheetName: 'Pendaftar',
        columns: [
          ...kolom(false),
          ...persyaratan.map((p) => ({ header: p.nama, key: `p_${p.id_persyaratan}`, align: 'center' })),
        ],
        rows,
      });
      mime = XLSX_MIME;
      ekstensi = 'xlsx';
    }

    // Berisi data pribadi: jangan disimpan di cache browser/proxy
    res.set({
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename="${nama}.${ekstensi}"`,
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(buffer);
  } catch (err) {
    console.error('Error eksporPendaftaran:', err);
    return next(err);
  }
}

exports.eksporXlsx = (req, res, next) => eksporPendaftaran(req, res, next, 'xlsx');
exports.eksporDocx = (req, res, next) => eksporPendaftaran(req, res, next, 'docx');
