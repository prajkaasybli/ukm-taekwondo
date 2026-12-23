const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// MariaDB menyimpan JSON sebagai teks, jadi hasil bacanya perlu di-parse
const kolomJson = (nama) => ({
  type: DataTypes.JSON,
  defaultValue: [],
  get() {
    const nilai = this.getDataValue(nama);
    return typeof nilai === 'string' ? JSON.parse(nilai) : nilai || [];
  },
});

const Kegiatan = sequelize.define('Kegiatan', {
  id_kegiatan: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_user: { type: DataTypes.INTEGER, allowNull: false }, // FK ke user (admin pembuat)
  nama_kegiatan: { type: DataTypes.STRING(150), allowNull: false },
  jenis: { type: DataTypes.STRING(50), allowNull: false },
  // 'kejuaraan', 'internal', atau 'latihan' (jadwal latihan)
  tipe: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'internal' },
  tanggal: { type: DataTypes.DATEONLY, allowNull: true }, // latihan tidak punya tanggal
  hari: { type: DataTypes.STRING(15), allowNull: true },
  waktu: { type: DataTypes.STRING(20), allowNull: true },
  lokasi: { type: DataTypes.STRING(100), allowNull: false },
  deskripsi: { type: DataTypes.TEXT, allowNull: true },
  link_wa: { type: DataTypes.STRING(500), allowNull: true },
  foto: { type: DataTypes.STRING(255), allowNull: true },
  file_penjelasan: { type: DataTypes.STRING(255), allowNull: true },
  ada_pendaftaran: { type: DataTypes.TINYINT, defaultValue: 0 },
  link_pendaftaran: { type: DataTypes.STRING(500), allowNull: true },
  lampiran: kolomJson('lampiran'),
  persyaratan: kolomJson('persyaratan'),
  peserta: kolomJson('peserta'),
}, {
  tableName: 'kegiatan',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

module.exports = Kegiatan;