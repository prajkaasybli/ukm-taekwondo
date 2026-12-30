// Pakai: node scripts/salin3.js <database_sumber>   (salin 3 tabel ke DB_NAME, sumber hanya dibaca)
require('dotenv').config();
const mysql = require('mysql2/promise');

(async () => {
  const sumber = process.argv[2];
  const tujuan = process.env.DB_NAME || '';
  if (!sumber || sumber === tujuan || !/uji|taveja2/i.test(tujuan)) {
    console.error('STOP: isi nama database sumber, dan DB_NAME harus database kosong mengandung "uji".');
    process.exit(1);
  }
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: tujuan,
    ssl: process.env.DB_SSL === 'true'
      ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      : undefined,
  });
  try {
    for (const t of ['user', 'kegiatan', 'prestasi']) { // urutan sesuai foreign key
      const [[skema]] = await db.query('SHOW CREATE TABLE ??.??', [sumber, t]);
      await db.query(skema['Create Table']);
      await db.query('INSERT INTO ?? SELECT * FROM ??.??', [t, sumber, t]);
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
