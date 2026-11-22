const { Sequelize } = require('sequelize');
require('dotenv').config();

// SSL hanya diaktifkan jika DB_SSL=true (dipakai di Render/TiDB)
const useSSL = process.env.DB_SSL === 'true';

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASS,
  {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    dialect: 'mysql',
    logging: process.env.NODE_ENV === 'development',
    pool: {
      max: 10,
      min: 0,
      acquire: 30000,
      idle: 10000
    },
    dialectOptions: {
      connectTimeout: 60000,
      ...(useSSL && {
        ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }
      })
    }
  }
);

const testConnection = async () => {
  try {
    await sequelize.authenticate();
    console.log('Database connected successfully');
    return true;
  } catch (err) {
    console.error('Unable to connect to database:', err);
    return false;
  }
};

module.exports = sequelize;