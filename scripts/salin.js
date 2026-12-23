// Pakai: node scripts/salin.js  (menyalin tabel dari SUMBER ke DB_NAME)
require('dotenv').config();
const mysql = require('mysql2/promise');

const SUMBER = 'ukm_taekwondo';
const TABEL = ['Admin', 'Anggota', 'Jadwal_latihan', 'Kegiatan', 'Kegiatan_Lampiran',
  'Kegiatan_Persyaratan', 'Pendaftaran_anggota', 'Pendaftaran_Kegiatan',
  'Pengumpulan_Persyaratan', 'Prestasi', 'Struktur_Organisasi'];

(async () => {
  if (process.env.DB_NAME === SUMBER) {
    console.error('STOP: DB_NAME masih database asli. Isi dengan ukm_uji.');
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
  try {
    for (const t of TABEL) {
      await db.query('CREATE TABLE IF NOT EXISTS ?? LIKE ??.??', [t, SUMBER, t]);
      await db.query('INSERT IGNORE INTO ?? SELECT * FROM ??.??', [t, SUMBER, t]);
      const [[{ jumlah }]] = await db.query('SELECT COUNT(*) AS jumlah FROM ??', [t]);
      console.log(`${t}: ${jumlah} baris`);
    }
    console.log('SALIN SELESAI.');
  } catch (err) {
    console.error('GAGAL:', err.sqlMessage || err.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
