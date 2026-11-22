const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// File persyaratan dari admin. Disimpan di private_uploads/kegiatan/lampiran
const KegiatanLampiran = sequelize.define('KegiatanLampiran', {
  id_lampiran: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_kegiatan: { type: DataTypes.INTEGER, allowNull: false },
  nama: { type: DataTypes.STRING(150), allowNull: false },   // nama yang tampil / nama saat diunduh
  file: { type: DataTypes.STRING(255), allowNull: false },   // nama file acak di server
}, {
  tableName: 'Kegiatan_Lampiran',
  timestamps: false,
});

module.exports = KegiatanLampiran;
