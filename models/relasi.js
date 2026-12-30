// Semua relasi antar tabel
const User = require('./User');
const Anggota = require('./Anggota');
const Kegiatan = require('./Kegiatan');
const Prestasi = require('./Prestasi');

User.hasOne(Anggota, { foreignKey: 'id_user', as: 'profil' });
Anggota.belongsTo(User, { foreignKey: 'id_user', as: 'akun' });

User.hasMany(Kegiatan, { foreignKey: 'id_user', as: 'kegiatanDibuat' });
Kegiatan.belongsTo(User, { foreignKey: 'id_user', as: 'pembuat' });

Anggota.hasMany(Prestasi, { foreignKey: 'id_anggota', as: 'daftarPrestasi' });
Prestasi.belongsTo(Anggota, { foreignKey: 'id_anggota', as: 'peraih' });

Kegiatan.hasMany(Prestasi, { foreignKey: 'id_kegiatan', as: 'hasil' });
Prestasi.belongsTo(Kegiatan, { foreignKey: 'id_kegiatan', as: 'kegiatan' });
