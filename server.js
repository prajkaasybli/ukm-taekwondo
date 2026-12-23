require('dotenv').config();

const app = require('./app');
const sequelize = require('./config/database');

// 1. Import Model
const User = require('./models/User');
const Kegiatan = require('./models/Kegiatan');
const Prestasi = require('./models/Prestasi');

// 2. Relasi
// Admin (user) membuat banyak kegiatan dan jadwal latihan
User.hasMany(Kegiatan, { foreignKey: 'id_user', as: 'kegiatanDibuat' });
Kegiatan.belongsTo(User, { foreignKey: 'id_user', as: 'pembuat' });

// Anggota (user) punya banyak prestasi
User.hasMany(Prestasi, { foreignKey: 'id_user', as: 'daftarPrestasi' });
Prestasi.belongsTo(User, { foreignKey: 'id_user', as: 'peraih' });

// 3. Jalankan Server
const PORT = process.env.PORT || 3000;

const startServer = async () => {
  try {
    // Hanya cek koneksi. Struktur tabel diatur oleh migrasi.js, bukan sequelize.sync
    await sequelize.authenticate();
    console.log('✅ Database connected');

    app.listen(PORT, () => {
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

startServer();