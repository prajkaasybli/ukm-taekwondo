const Pendaftaran = require('../models/Pendaftaran');
const Anggota = require('../models/Anggota');

const FILTER_VALID = ['Pending', 'Approved', 'Rejected', 'all'];
const BERHASIL_TTL_MS = 30 * 60 * 1000; // halaman "pendaftaran terkirim" bisa dibuka ulang selama 30 menit

// Satu pesan untuk "sudah pendaftar" maupun "sudah anggota", supaya orang luar tidak bisa
// mengecek status NIM orang lain lewat form ini.
const PESAN_NIM_ADA = 'NIM ini sudah terdaftar. Hubungi pengurus jika ada kesalahan data.';

// Ambil teks dari input; selain teks (array/objek) dianggap kosong
const str = (v) => (typeof v === 'string' ? v.trim() : '');

// ID dari URL harus bilangan bulat positif
function parseId(value) {
  return /^\d{1,10}$/.test(String(value)) ? parseInt(value, 10) : null;
}

// Rapikan nomor HP ke format nasional 08xxxxxxxxxx.
// Menerima: 0812-3456-7890, 0812 3456 7890, +62 812 3456 7890, 62812..., 812...
function normalisasiHp(raw) {
  let n = String(raw || '').replace(/[\s().\-]/g, '');
  if (n.startsWith('+62')) n = '0' + n.slice(3);
  else if (n.startsWith('62')) n = '0' + n.slice(2);
  else if (n.startsWith('8')) n = '0' + n;
  return /^08\d{8,12}$/.test(n) ? n : null; // 10-14 digit, muat di kolom no_hp (15 karakter)
}

// Alamat chat WhatsApp dari nomor HP (format apa pun yang tersimpan). null jika tidak bisa dibentuk.
function waUrl(noHp, pesan) {
  const d = String(noHp || '').replace(/\D/g, '');
  let intl = null;
  if (d.startsWith('62')) intl = d;
  else if (d.startsWith('0')) intl = '62' + d.slice(1);
  else if (d.startsWith('8')) intl = '62' + d;
  if (!intl || intl.length < 10 || intl.length > 15) return null;
  return `https://wa.me/${intl}` + (pesan ? `?text=${encodeURIComponent(pesan)}` : '');
}

// Link grup UKM dari .env (LINK_GRUP_UKM). Kosong atau bukan http/https = tombol disembunyikan.
function linkGrup() {
  const v = (process.env.LINK_GRUP_UKM || '').trim();
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch (e) {
    return '';
  }
}

// ============================================
// PUBLIK
// ============================================

// GET /daftar/form
exports.getFormPendaftaran = (req, res) => {
  res.render('public/daftar', { title: 'Pendaftaran Anggota Baru' });
};

// POST /daftar/submit
exports.submitPendaftaran = async (req, res) => {
  const gagal = (pesan) => {
    req.flash('error_msg', pesan);
    return res.redirect('/daftar/form');
  };

  try {
    const nama = str(req.body.nama);
    const nim = str(req.body.nim);
    const jurusan = str(req.body.jurusan);
    const angkatan = str(req.body.angkatan);
    const sabuk = str(req.body.sabuk) || 'Belum Ada';
    const no_hp = normalisasiHp(str(req.body.no_hp));

    if (!nama || nama.length > 100) return gagal('Nama wajib diisi (maksimal 100 karakter)');
    if (!/^[A-Za-z0-9.\-]{5,20}$/.test(nim)) return gagal('NIM tidak valid');
    if (!jurusan || jurusan.length > 50) return gagal('Jurusan wajib diisi (maksimal 50 karakter)');
    if (!/^\d{4}$/.test(angkatan)) return gagal('Angkatan harus 4 angka, contoh: 2024');
    if (sabuk.length > 30) return gagal('Pilihan sabuk tidak valid');
    if (!no_hp) return gagal('Nomor HP tidak valid. Contoh: 081234567890');

    const [sudahDaftar, sudahAnggota] = await Promise.all([
      Pendaftaran.findOne({ where: { nim } }),
      Anggota.findOne({ where: { nim } }),
    ]);
    if (sudahAnggota) return gagal(PESAN_NIM_ADA);
    if (sudahDaftar) {
      // Catatan "Approved" tetapi anggotanya sudah tidak ada = anggota itu dihapus admin. Catatan lama itu
      // sudah basi dan tidak boleh menghalangi pendaftaran ulang, jadi dibersihkan.
      // Yang masih Pending / sudah Rejected tetap dianggap terdaftar.
      if (sudahDaftar.status !== 'Approved') return gagal(PESAN_NIM_ADA);
      await sudahDaftar.destroy();
    }

    await Pendaftaran.create({
      nama, nim, jurusan, angkatan, sabuk, no_hp,
      // Tanggal hari ini menurut WIB (toISOString memakai UTC, pukul 00.00-07.00 WIB masih "kemarin")
      tanggal_daftar: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }),
    });

    // Tandai di sesi bahwa pengunjung ini baru mendaftar. Halaman "terkirim" memeriksa tanda ini.
    req.session.pendaftaranBerhasil = { nama, at: Date.now() };
    return req.session.save((err) => {
      if (err) {
        console.error('Session save error (pendaftaran):', err);
        req.flash('success_msg', 'Pendaftaran berhasil! Tunggu verifikasi admin.');
        return res.redirect('/');
      }
      return res.redirect('/daftar/berhasil');
    });
  } catch (err) {
    if (err && err.name === 'SequelizeUniqueConstraintError') return gagal(PESAN_NIM_ADA);
    console.error('Submit pendaftaran error:', err);
    return gagal('Gagal mengirim data. Silakan coba lagi.');
  }
};

// GET /daftar/berhasil  (hanya untuk yang baru saja mendaftar)
exports.getBerhasil = (req, res) => {
  const data = req.session.pendaftaranBerhasil;
  if (!data || typeof data.at !== 'number' || Date.now() - data.at > BERHASIL_TTL_MS) {
    delete req.session.pendaftaranBerhasil;
    return res.redirect('/daftar/form');
  }
  return res.render('public/daftar-berhasil', {
    title: 'Pendaftaran Terkirim',
    nama: data.nama,
    linkGrup: linkGrup(),
  });
};

// ============================================
// ADMIN
// ============================================

// GET /daftar/admin
exports.getPendaftaranAdmin = async (req, res, next) => {
  try {
    const filter = FILTER_VALID.includes(str(req.query.filter)) ? str(req.query.filter) : 'Pending';
    const where = filter === 'all' ? {} : { status: filter };
    const rows = await Pendaftaran.findAll({
      where,
      order: [['tanggal_daftar', 'DESC'], ['id_pendaftaran', 'DESC']],
    });

    const grup = linkGrup();
    const pendaftaran = rows.map((r) => {
      const p = r.toJSON();
      // Untuk yang sudah disetujui, tombol WhatsApp sekaligus berisi pesan + link grup
      const pesan = p.status === 'Approved' && grup
        ? `Halo ${p.nama}, pendaftaran Anda di UKM Taekwondo UPNVJ sudah disetujui. Silakan gabung grup UKM lewat link ini: ${grup}`
        : '';
      p.wa = waUrl(p.no_hp, pesan);
      return p;
    });

    res.render('admin/pendaftaran/index', { title: 'Verifikasi Pendaftaran', pendaftaran, filter });
  } catch (err) {
    console.error('Get pendaftaran admin error:', err);
    next(err);
  }
};

// POST /daftar/admin/verify/:id/:action  (action: approve | reject)
exports.verifyPendaftaran = async (req, res) => {
  const kembali = () => res.redirect('/daftar/admin');
  try {
    const id = parseId(req.params.id);
    const action = req.params.action;

    // Hanya dua aksi yang dikenal (kode lama menganggap aksi apa pun selain "approve" sebagai reject)
    if (action !== 'approve' && action !== 'reject') {
      req.flash('error_msg', 'Aksi tidak dikenal');
      return kembali();
    }

    const pendaftar = id ? await Pendaftaran.findByPk(id) : null;
    if (!pendaftar) {
      req.flash('error_msg', 'Pendaftar tidak ditemukan');
      return kembali();
    }

    // Hanya yang masih Pending yang bisa diproses (mencegah approve ganda = anggota ganda)
    if (pendaftar.status !== 'Pending') {
      req.flash('error_msg', 'Pendaftar ini sudah diproses');
      return kembali();
    }

    if (action === 'approve') {
      const sudahAda = await Anggota.findOne({ where: { nim: pendaftar.nim } });
      if (sudahAda) {
        req.flash('error_msg', 'NIM ini sudah ada di daftar anggota. Periksa data anggota, atau tolak pendaftaran ini.');
        return kembali();
      }

      // Anggota dibuat + status pendaftaran diubah dalam satu transaksi: keduanya berhasil atau keduanya batal
      await Pendaftaran.sequelize.transaction(async (t) => {
        await Anggota.create({
          nama: pendaftar.nama,
          nim: pendaftar.nim,
          jurusan: pendaftar.jurusan,
          angkatan: pendaftar.angkatan,
          sabuk: pendaftar.sabuk,
          no_hp: pendaftar.no_hp, // sebelumnya tidak ikut disalin, sehingga nomor HP anggota kosong
          status: 'Aktif',
        }, { transaction: t });
        await pendaftar.update({ status: 'Approved' }, { transaction: t });
      });
      req.flash('success_msg', 'Pendaftar disetujui & masuk ke daftar anggota!');
    } else {
      await pendaftar.update({ status: 'Rejected' });
      req.flash('success_msg', 'Pendaftar ditolak');
    }
    return kembali();
  } catch (err) {
    console.error('Verify pendaftaran error:', err);
    req.flash('error_msg', 'Gagal memproses pendaftaran');
    return kembali();
  }
};

// Diekspor untuk pengujian
exports._internal = { normalisasiHp, waUrl, linkGrup };
