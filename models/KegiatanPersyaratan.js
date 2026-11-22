const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// Daftar persyaratan yang harus dikumpulkan anggota untuk sebuah kegiatan
const KegiatanPersyaratan = sequelize.define('KegiatanPersyaratan', {
  id_persyaratan: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_kegiatan: { type: DataTypes.INTEGER, allowNull: false },
  nama: { type: DataTypes.STRING(150), allowNull: false },
  urutan: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, {
  tableName: 'Kegiatan_Persyaratan',
  timestamps: false,
});

module.exports = KegiatanPersyaratan;
