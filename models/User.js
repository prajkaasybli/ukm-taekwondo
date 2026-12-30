const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const bcrypt = require('bcryptjs');

const User = sequelize.define('User', {
  id_user: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  role: { type: DataTypes.ENUM('admin', 'anggota', 'pengunjung'), allowNull: false, defaultValue: 'pengunjung' },
  username: { type: DataTypes.STRING(50), unique: true },
  email: { type: DataTypes.STRING(100), unique: true },
  password: DataTypes.STRING(255),
}, {
  tableName: 'user',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

User.prototype.comparePassword = function (password) {
  return this.password ? bcrypt.compare(password, this.password) : Promise.resolve(false);
};

module.exports = User;
