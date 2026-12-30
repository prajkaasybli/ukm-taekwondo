// Jika prestasi terhubung ke kegiatan, nama kejuaraan dan tahun diambil dari tabel kegiatan
exports.isiDariKegiatan = (d) => {
  if (d.kegiatan) {
    d.nama_kejuaraan = d.kegiatan.nama_kegiatan;
    d.tahun = Number(String(d.kegiatan.tanggal).slice(0, 4));
  }
  return d;
};
