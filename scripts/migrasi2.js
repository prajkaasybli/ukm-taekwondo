// Pakai: node scripts/migrasi2.js   (3 tabel -> 4 tabel, HANYA di database salinan)
require('dotenv').config();
const mysql = require('mysql2/promise');

const KOLOM = [
  'nama', 'nim', 'jurusan', 'fakultas', 'angkatan', 'sabuk', 'foto', 'no_hp',
  'status', 'tanggal_daftar', 'jabatan', 'periode', 'foto_pengurus',
];
const daftar = KOLOM.join(', ');

const LANGKAH = [
  `CREATE TABLE anggota (
    id_anggota INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NOT NULL UNIQUE,
    nama VARCHAR(100) NOT NULL,
    nim VARCHAR(20) UNIQUE,
    jurusan VARCHAR(50), fakultas VARCHAR(20), angkatan VARCHAR(10),
    sabuk VARCHAR(30), foto VARCHAR(255), no_hp VARCHAR(15),
    status VARCHAR(20), tanggal_daftar DATE,
    jabatan VARCHAR(100), periode VARCHAR(20), foto_pengurus VARCHAR(255),
    CONSTRAINT fk_agt_user FOREIGN KEY (id_user) REFERENCES \`user\`(id_user) ON DELETE CASCADE
  )`,
  // id_anggota = id_user lama, supaya relasi prestasi tidak berubah
  `INSERT INTO anggota (id_anggota, id_user, ${daftar})
   SELECT id_user, id_user, ${daftar} FROM \`user\`
   WHERE role <> 'admin' OR nim IS NOT NULL OR jabatan IS NOT NULL
      OR id_user IN (SELECT id_user FROM prestasi)`,
  'ALTER TABLE prestasi DROP FOREIGN KEY fk_prs_user',
  'ALTER TABLE prestasi CHANGE id_user id_anggota INT NOT NULL',
  `ALTER TABLE prestasi ADD CONSTRAINT fk_prs_agt FOREIGN KEY (id_anggota)
   REFERENCES anggota(id_anggota) ON DELETE CASCADE`,
  'ALTER TABLE prestasi ADD COLUMN id_kegiatan INT NULL AFTER id_anggota',
  `ALTER TABLE prestasi ADD CONSTRAINT fk_prs_kgt FOREIGN KEY (id_kegiatan)
   REFERENCES kegiatan(id_kegiatan)`,
  'ALTER TABLE prestasi MODIFY nama_kejuaraan VARCHAR(150) NULL',
  'ALTER TABLE prestasi MODIFY tahun INT NULL',
  ...KOLOM.map((k) => `ALTER TABLE \`user\` DROP COLUMN ${k}`),
];

(async () => {
  if (!/uji|taveja2/i.test(process.env.DB_NAME || '')) {
    console.error('DIBATALKAN: DB_NAME harus database salinan (mengandung "uji").');
    process.exit(1);
  }
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    ssl: process.env.DB_SSL === 'true'
      ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      : undefined,
  });
  let i = 0;
  try {
    for (; i < LANGKAH.length; i++) await db.query(LANGKAH[i]);
    console.log('MIGRASI SELESAI.');
  } catch (err) {
    console.error(`GAGAL di langkah ${i + 1}:`, err.sqlMessage || err.message);
    console.error('Buat ulang database salinan sebelum menjalankan lagi.');
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
