const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const bcrypt = require('bcryptjs');

const User = sequelize.define('User', {
  id_user: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  role: { type: DataTypes.ENUM('admin', 'anggota', 'pengunjung'), allowNull: false, defaultValue: 'pengunjung' },
  username: { type: DataTypes.STRING(50), unique: true },
  email: { type: DataTypes.STRING(100), unique: true },
  password: DataTypes.STRING(255),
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
  tableName: 'user',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

User.prototype.comparePassword = function (password) {
  return this.password ? bcrypt.compare(password, this.password) : Promise.resolve(false);
};

module.exports = User;
