const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// Satu baris = satu persyaratan yang sudah dikumpulkan satu pendaftar
const PengumpulanPersyaratan = sequelize.define('PengumpulanPersyaratan', {
  id_pengumpulan: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_pendaftaran_kegiatan: { type: DataTypes.INTEGER, allowNull: false },
  id_persyaratan: { type: DataTypes.INTEGER, allowNull: false },
  file: { type: DataTypes.STRING(255), allowNull: true },
  link: { type: DataTypes.STRING(500), allowNull: true },
  tanggal_kumpul: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, {
  tableName: 'Pengumpulan_Persyaratan',
  timestamps: false,
});

module.exports = PengumpulanPersyaratan;
