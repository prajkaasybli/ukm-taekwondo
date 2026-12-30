const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// Data diri. Akun dan hak akses (role) ada di tabel user.
const Anggota = sequelize.define('Anggota', {
  id_anggota: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  id_user: { type: DataTypes.INTEGER, allowNull: false, unique: true }, // FK ke user
  nama: { type: DataTypes.STRING(100), allowNull: false },
  nim: { type: DataTypes.STRING(20), unique: true },
  jurusan: DataTypes.STRING(50),
  fakultas: DataTypes.STRING(20),
  angkatan: DataTypes.STRING(10),
  sabuk: DataTypes.STRING(30),
  foto: DataTypes.STRING(255),
  no_hp: DataTypes.STRING(15),
  status: DataTypes.STRING(20),
  tanggal_daftar: DataTypes.DATEONLY,
  jabatan: DataTypes.STRING(100),
  periode: DataTypes.STRING(20),
  foto_pengurus: DataTypes.STRING(255),
}, {
  tableName: 'anggota',
  timestamps: false,
});

module.exports = Anggota;
