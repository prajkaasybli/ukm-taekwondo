// Pakai: node scripts/migrasi.js   (JALANKAN DI DATABASE SALINAN DULU)
require('dotenv').config();
const mysql = require('mysql2/promise');

const SKEMA = [
  'RENAME TABLE `Kegiatan` TO `old_Kegiatan`, `Prestasi` TO `old_Prestasi`',

  `CREATE TABLE \`user\` (
    id_user INT AUTO_INCREMENT PRIMARY KEY,
    role ENUM('admin','anggota','pengunjung') NOT NULL DEFAULT 'pengunjung',
    username VARCHAR(50) UNIQUE,
    email VARCHAR(100) UNIQUE,
    password VARCHAR(255),
    nama VARCHAR(100) NOT NULL,
    nim VARCHAR(20) UNIQUE,
    jurusan VARCHAR(50), fakultas VARCHAR(20), angkatan VARCHAR(10),
    sabuk VARCHAR(30), foto VARCHAR(255), no_hp VARCHAR(15),
    status VARCHAR(20), tanggal_daftar DATE,
    jabatan VARCHAR(100), periode VARCHAR(20), foto_pengurus VARCHAR(255),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE \`kegiatan\` (
    id_kegiatan INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    nama_kegiatan VARCHAR(150) NOT NULL,
    jenis VARCHAR(50) NOT NULL,
    tipe VARCHAR(20) NOT NULL DEFAULT 'internal',
    tanggal DATE, hari VARCHAR(15), waktu VARCHAR(20),
    lokasi VARCHAR(100) NOT NULL,
    deskripsi TEXT, link_wa VARCHAR(500), foto VARCHAR(255),
    file_penjelasan VARCHAR(255),
    ada_pendaftaran TINYINT DEFAULT 0,
    link_pendaftaran VARCHAR(500),
    lampiran JSON, persyaratan JSON, peserta JSON,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_kgt_user FOREIGN KEY (id_user) REFERENCES \`user\`(id_user)
  )`,

  `CREATE TABLE \`prestasi\` (
    id_prestasi INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL,
    nama_kejuaraan VARCHAR(150) NOT NULL,
    tingkat VARCHAR(50) NOT NULL,
    juara VARCHAR(20) NOT NULL,
    tahun INT NOT NULL,
    deskripsi TEXT, foto VARCHAR(255), sertifikat VARCHAR(255),
    status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
    submitted_by INT,
    CONSTRAINT fk_prs_user FOREIGN KEY (id_user) REFERENCES \`user\`(id_user) ON DELETE CASCADE
  )`,
];

// Salin baris (objek) ke tabel baru
// Kolom lama yang tidak ada di tabel baru dilewati dan dilaporkan.
const dilewati = new Set();
async function insert(db, tabel, data) {
  const [kolom] = await db.query('SHOW COLUMNS FROM ??', [tabel]);
  const ada = new Set(kolom.map((k) => k.Field));
  const bersih = {};
  for (const [nama, nilai] of Object.entries(data)) {
    if (ada.has(nama)) bersih[nama] = nilai;
    else dilewati.add(`${tabel}.${nama}`);
  }
  await db.query('INSERT INTO ?? SET ?', [tabel, bersih]);
}

async function pindahData(db) {
  const ambil = async (sql) => (await db.query(sql))[0];

  // 1. Anggota: id lama dipertahankan supaya relasi tidak berubah
  for (const { id_anggota, ...a } of await ambil('SELECT * FROM `Anggota`')) {
    await insert(db, 'user', { ...a, id_user: id_anggota, role: 'anggota' });
  }
  // 2. Admin: dapat id baru
  for (const a of await ambil('SELECT * FROM `Admin`')) {
    await insert(db, 'user', {
      role: 'admin', username: a.username, password: a.password, nama: a.username,
      created_at: a.created_at, updated_at: a.updated_at,
    });
  }
  // 3. Pendaftar yang NIM-nya belum ada (ambil pendaftaran terbaru per NIM)
  const pendaftar = await ambil(`SELECT * FROM \`Pendaftaran_anggota\`
    WHERE id_pendaftaran IN (SELECT MAX(id_pendaftaran) FROM \`Pendaftaran_anggota\` GROUP BY nim)
      AND status <> 'Approved'
      AND nim NOT IN (SELECT nim FROM \`Anggota\`)`);
  for (const { id_pendaftaran, ...p } of pendaftar) {
    await insert(db, 'user', { ...p, role: 'pengunjung' });
  }
  // 4. Struktur organisasi -> kolom di user
  for (const s of await ambil('SELECT * FROM `Struktur_Organisasi` WHERE id_anggota IS NOT NULL ORDER BY id_struktur')) {
    await db.query('UPDATE `user` SET jabatan=?, periode=?, foto_pengurus=? WHERE id_user=?',
      [s.jabatan, s.periode, s.foto, s.id_anggota]);
  }

  // 5. Kegiatan + lampiran, persyaratan, peserta
  const [admin] = await ambil("SELECT MIN(id_user) AS id FROM `user` WHERE role='admin'");
  const lampiran = await ambil('SELECT * FROM `Kegiatan_Lampiran`');
  const syarat = await ambil('SELECT * FROM `Kegiatan_Persyaratan` ORDER BY urutan');
  const daftar = await ambil('SELECT * FROM `Pendaftaran_Kegiatan`');
  const kumpul = await ambil('SELECT * FROM `Pengumpulan_Persyaratan`');

  for (const k of await ambil('SELECT * FROM `old_Kegiatan`')) {
    const milik = (rows) => rows.filter((r) => r.id_kegiatan === k.id_kegiatan);
    const peserta = milik(daftar).map((d) => ({
      id_pendaftaran_kegiatan: d.id_pendaftaran_kegiatan,
      id_user: d.id_anggota,
      tanggal_daftar: d.tanggal_daftar,
      status: d.status,
      kategori: d.kategori,
      sub_kategori: d.sub_kategori,
      pengumpulan: kumpul
        .filter((p) => p.id_pendaftaran_kegiatan === d.id_pendaftaran_kegiatan)
        .map(({ id_persyaratan, file, link, tanggal_kumpul }) => ({ id_persyaratan, file, link, tanggal_kumpul })),
    }));
    await insert(db, 'kegiatan', {
      ...k,
      id_user: admin.id,
      lampiran: JSON.stringify(milik(lampiran).map(({ id_lampiran, nama, file }) => ({ id_lampiran, nama, file }))),
      persyaratan: JSON.stringify(milik(syarat).map(({ id_persyaratan, nama, urutan }) => ({ id_persyaratan, nama, urutan }))),
      peserta: JSON.stringify(peserta),
    });
  }
  // 6. Jadwal latihan -> kegiatan dengan tipe 'latihan'
  for (const j of await ambil('SELECT * FROM `Jadwal_latihan`')) {
    await insert(db, 'kegiatan', {
      id_user: admin.id, nama_kegiatan: `Latihan ${j.hari}`, jenis: 'Latihan', tipe: 'latihan',
      hari: j.hari, waktu: j.waktu, lokasi: j.lokasi, deskripsi: j.keterangan,
      lampiran: '[]', persyaratan: '[]', peserta: '[]',
      created_at: j.created_at, updated_at: j.updated_at,
    });
  }
  // 7. Prestasi
  for (const { id_anggota, ...p } of await ambil('SELECT * FROM `old_Prestasi`')) {
    await insert(db, 'prestasi', { ...p, id_user: id_anggota });
  }
}

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    dateStrings: true,
    ssl: process.env.DB_SSL === 'true'
      ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      : undefined,
  });
  try {
    for (const sql of SKEMA) await db.query(sql);
    await db.beginTransaction();
    await pindahData(db);
    await db.commit();
    console.log('MIGRASI SELESAI. Tabel lama belum dihapus.');
    if (dilewati.size) console.log('Kolom yang tidak disalin:', [...dilewati].join(', '));
  } catch (err) {
    await db.rollback().catch(() => {});
    console.error('GAGAL:', err.sqlMessage || err.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();