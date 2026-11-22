// ============================================
// DAFTAR FAKULTAS & KATEGORI PERTANDINGAN
// Ubah di SINI jika ada perubahan (fakultas baru, kelas berat berbeda, dll.).
// ============================================

// Fakultas UPN Veteran Jakarta. Yang disimpan di database & diekspor adalah `kode` (singkatan).
const FAKULTAS = [
  { kode: 'FEB', nama: 'Fakultas Ekonomi dan Bisnis' },
  { kode: 'FH', nama: 'Fakultas Hukum' },
  { kode: 'FT', nama: 'Fakultas Teknik' },
  { kode: 'FIK', nama: 'Fakultas Ilmu Komputer' },
  { kode: 'FIKES', nama: 'Fakultas Ilmu Kesehatan' },
  { kode: 'FISIP', nama: 'Fakultas Ilmu Sosial dan Ilmu Politik' },
  { kode: 'FK', nama: 'Fakultas Kedokteran' },
];

const KODE_FAKULTAS = FAKULTAS.map((f) => f.kode);

// Pomsae: pilihan lanjutan
const POMSAE = ['Individu Putra', 'Individu Putri', 'Pair', 'Beregu'];

// Kyourugi (kelas senior, berat badan dalam kg). U = di bawah (under), O = di atas (over)
const KYOURUGI = {
  Putra: ['U54', 'U58', 'U63', 'U68', 'U74', 'U80', 'U87', 'O87'],
  Putri: ['U46', 'U49', 'U53', 'U57', 'U62', 'U67', 'U73', 'O73'],
};

// Validasi pilihan kategori dari form. Mengembalikan { kategori, sub_kategori } atau { error }.
function parseKategori(body) {
  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  const kategori = s(body.kategori);

  if (kategori === 'Pomsae') {
    const sub = s(body.pomsae_nomor);
    if (!POMSAE.includes(sub)) return { error: 'Pilih nomor Pomsae (Individu Putra/Putri, Pair, atau Beregu)' };
    return { kategori, sub_kategori: sub };
  }

  if (kategori === 'Kyourugi') {
    const gender = s(body.kyourugi_gender);
    const kelas = s(body.kyourugi_kelas);
    if (!KYOURUGI[gender]) return { error: 'Pilih Putra atau Putri untuk Kyourugi' };
    if (!KYOURUGI[gender].includes(kelas)) return { error: 'Pilih kelas pertandingan Kyourugi yang sesuai' };
    return { kategori, sub_kategori: `${kelas} ${gender}` };
  }

  return { error: 'Pilih kategori pertandingan (Pomsae atau Kyourugi)' };
}

// Teks untuk tabel/ekspor, mis. "Senior U58 Putra" atau "Pomsae Individu Putra"
function labelKategori(kategori, sub) {
  if (!kategori) return '-';
  if (kategori === 'Kyourugi') return sub ? `Senior ${sub}` : 'Kyourugi';
  if (kategori === 'Pomsae') return sub ? `Pomsae ${sub}` : 'Pomsae';
  return [kategori, sub].filter(Boolean).join(' ');
}

module.exports = { FAKULTAS, KODE_FAKULTAS, POMSAE, KYOURUGI, parseKategori, labelKategori };
