require('dotenv').config();
const fs = require('fs');
const mysql = require('mysql2/promise');

(async () => {
  const file = process.argv[2];
  if (!file) {
    console.error('Pemakaian: node scripts/importSql.js C:\\backup\\ukm.sql');
    process.exit(1);
  }

  let sql = fs.readFileSync(file, 'utf8');

  // Pembersihan jaga-jaga agar cocok dengan TiDB
  sql = sql
    .replace(/^\s*CREATE DATABASE[^;]*;\s*$/gim, '')   // jangan buat database baru
    .replace(/^\s*USE\s+[^;]*;\s*$/gim, '')            // jangan pindah database
    .replace(/utf8mb4_uca1400_[a-z_]+/gi, 'utf8mb4_general_ci')
    .replace(/utf8mb4_unicode_520_ci/gi, 'utf8mb4_general_ci');

  sql = 'SET FOREIGN_KEY_CHECKS=0;\n' + sql + '\nSET FOREIGN_KEY_CHECKS=1;';

  console.log(`Menyambung ke ${process.env.DB_HOST} / ${process.env.DB_NAME} ...`);
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    multipleStatements: true,
    connectTimeout: 60000,
    ssl: process.env.DB_SSL === 'true'
      ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      : undefined,
  });

  try {
    await conn.query(sql);
    console.log('IMPOR SELESAI.');
    const [rows] = await conn.query('SHOW TABLES');
    console.log('Tabel di database:', rows.map((r) => Object.values(r)[0]).join(', '));
  } catch (err) {
    console.error('GAGAL:', err.sqlMessage || err.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
})();