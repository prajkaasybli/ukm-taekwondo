// Untuk form yang dikirim lewat public/js/form-error.js: kalau controller me-redirect
// dengan pesan error, balas JSON { error, field } supaya halaman tidak dimuat ulang.
// Urutan penting: pola yang lebih khusus di atas.
const POLA = [
  [/username atau password/i, 'username'],
  [/email atau password/i, 'email'],
  [/password tidak cocok/i, 'confirmPassword'],
  [/password/i, 'password'],
  [/email/i, 'email'],
  [/nomor HP/i, 'no_hp'],
  [/NIM/, 'nim'],
  [/nama kejuaraan/i, 'nama_kejuaraan'],
  [/nama kegiatan/i, 'nama_kegiatan'],
  [/nama wajib/i, 'nama'],
  [/jurusan/i, 'jurusan'],
  [/angkatan/i, 'angkatan'],
  [/sabuk/i, 'sabuk'],
  [/status harus/i, 'status'],
  [/tipe kegiatan/i, 'tipe'],
  [/jenis kegiatan/i, 'jenis'],
  [/tanggal/i, 'tanggal'],
  [/tempat pelaksanaan/i, 'lokasi'],
  [/deskripsi/i, 'deskripsi'],
  [/WhatsApp/i, 'link_wa'],
  [/file persyaratan maksimal/i, 'lampiran'],
  [/satu persyaratan|persyaratan maksimal/i, 'persyaratan'],
  [/fakultas/i, 'fakultas'],
  [/kategori pertandingan/i, 'kategori'],
  [/pomsae/i, 'pomsae_nomor'],
  [/putra atau putri/i, 'kyourugi_gender'],
  [/kelas pertandingan/i, 'kyourugi_kelas'],
  [/link/i, 'link'],
  [/foto bukti/i, 'foto'],
  [/jabatan wajib/i, 'jabatan'],
  [/periode/i, 'periode'],
  [/anggota yang menjabat|sudah menjabat|anggota tidak|peraih/i, 'id_anggota'],
  [/tingkat/i, 'tingkat'],
  [/perolehan juara/i, 'juara'],
  [/tahun/i, 'tahun'],
];
const tebakKolom = (pesan) => (POLA.find(([pola]) => pola.test(pesan)) || [])[1] || null;

module.exports = (req, res, next) => {
  if (req.method !== 'POST' || !req.get('X-Form-Ajax')) return next();

  res.redirect = (a, b) => {
    const url = typeof a === 'number' ? b : a;
    const flash = req.session && req.session.flash;
    const pesan = flash && flash.error_msg && flash.error_msg[0];
    if (!pesan) return res.json({ redirect: url }); // berhasil

    delete flash.error_msg; // sudah ditampilkan di form, jangan muncul lagi di halaman lain
    return res.json({ error: pesan, field: tebakKolom(pesan) });
  };
  next();
};
