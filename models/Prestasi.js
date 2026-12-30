const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Prestasi = sequelize.define('Prestasi', {
  id_prestasi: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_anggota: { type: DataTypes.INTEGER, allowNull: false }, // FK ke anggota (peraih)
  id_kegiatan: { type: DataTypes.INTEGER, allowNull: true }, // FK ke kegiatan (kejuaraan)
  // nama_kejuaraan dan tahun hanya diisi jika id_kegiatan kosong
  nama_kejuaraan: { type: DataTypes.STRING(150), allowNull: true },
  tingkat: { type: DataTypes.STRING(50), allowNull: false },
  juara: { type: DataTypes.STRING(20), allowNull: false },
  tahun: { type: DataTypes.INTEGER, allowNull: true },
  deskripsi: { type: DataTypes.TEXT, allowNull: true },
  foto: { type: DataTypes.STRING(255), allowNull: true },
  // Disimpan di private_uploads/sertifikat, hanya untuk admin dan anggota yang login
  sertifikat: { type: DataTypes.STRING(255), allowNull: true },
  status: {
    type: DataTypes.ENUM('pending', 'approved', 'rejected'),
    allowNull: false,
    defaultValue: 'pending',
  },
  submitted_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
  tableName: 'prestasi',
  timestamps: false,
});

module.exports = Prestasi;