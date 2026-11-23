require('dotenv').config();
const express = require('express');
const session = require('express-session');
const flash = require('connect-flash');
const methodOverride = require('method-override');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const { Op } = require('sequelize');

const Kegiatan = require('./models/Kegiatan');
const { checkAuth, checkMemberAuth } = require('./middleware/auth');
const { csrfProtection } = require('./middleware/csrf');
const { globalLimiter, authLimiter, registerLimiter, submitLimiter } = require('./middleware/ratelimiter');

const app = express();

const isProd = process.env.NODE_ENV === 'production';
// Cookie "secure" hanya dikirim lewat HTTPS. Di produksi yang sudah HTTPS isi COOKIE_SECURE=true
const useHttps = process.env.COOKIE_SECURE
  ? process.env.COOKIE_SECURE === 'true'
  : isProd;
const SESSION_COOKIE_NAME = 'taveja.sid';

// ------------------------------------------------------------
// 0. Validasi konfigurasi: server menolak jalan tanpa secret yang kuat
// ------------------------------------------------------------
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error('FATAL: SESSION_SECRET di file .env belum diisi atau kurang dari 32 karakter.');
  console.error('Buat dengan: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  process.exit(1);
}

// Jika di belakang Nginx / Cloudflare / hosting (reverse proxy), isi TRUST_PROXY=1 di .env
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
app.set('sessionCookieName', SESSION_COOKIE_NAME);

// ------------------------------------------------------------
// 1. View Engine
// ------------------------------------------------------------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ------------------------------------------------------------
// 2. Header keamanan (helmet) + Content Security Policy
// ------------------------------------------------------------
// CATATAN: view saat ini masih memakai script/handler inline (onclick, onchange, onerror),
// jadi 'unsafe-inline' masih diperlukan. Jika kelak seluruh script dipindah ke file .js,
// hapus 'unsafe-inline' agar perlindungan XSS lebih ketat.
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
      fontSrc: ["'self'", 'data:', 'https://cdn.jsdelivr.net'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://placehold.co'],
      connectSrc: ["'self'"],
      // Hapus yang tidak dipakai. Ini untuk embed peta/video jika ada di halaman beranda/jadwal.
      frameSrc: ["'self'", 'https://www.google.com', 'https://maps.google.com', 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"], // mencegah situs lain menanam halaman Anda di iframe (clickjacking)
      // Hanya aktif jika situs benar-benar HTTPS (jika tidak, semua aset akan gagal dimuat)
      upgradeInsecureRequests: useHttps ? [] : null,
    },
  },
  // 'same-origin' = Referer hanya dikirim ke situs sendiri (dibutuhkan untuk "kembali ke halaman form")
  referrerPolicy: { policy: 'same-origin' },
}));

// ------------------------------------------------------------
// 3. File statis (sebelum limiter, session, dan logging agar ringan)
// ------------------------------------------------------------
// File upload yang disimpan di disk permanen (hanya aktif jika UPLOAD_DIR diisi)
if (process.env.UPLOAD_DIR) {
  app.use('/uploads', express.static(path.join(process.env.UPLOAD_DIR, 'public_uploads'), {
    dotfiles: 'ignore',
    maxAge: isProd ? '1d' : 0,
  }));
}
app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'ignore',
  maxAge: isProd ? '1d' : 0,
}));

// Browser selalu meminta favicon; jawab singkat tanpa membuat session
app.get('/favicon.ico', (req, res) => res.status(204).end());

// Log request. Token CSRF di query string disembunyikan dari log.
morgan.token('safe-url', (req) => req.originalUrl.replace(/([?&]_csrf=)[^&]*/g, '$1[DISEMBUNYIKAN]'));
app.use(morgan(isProd
  ? ':remote-addr :method :safe-url :status :res[content-length] - :response-time ms'
  : ':method :safe-url :status :response-time ms'));

app.use(globalLimiter);

// ------------------------------------------------------------
// 4. Body parser & method override
// ------------------------------------------------------------
app.use(express.urlencoded({ extended: true, limit: '100kb', parameterLimit: 100 }));
app.use(express.json({ limit: '100kb' }));
app.use(methodOverride('_method')); // hanya dibaca untuk request POST: ?_method=DELETE

// ------------------------------------------------------------
// 5. Session (disimpan di database) & Flash
// ------------------------------------------------------------
let store;
try {
  // Sesuaikan path jika file koneksi Sequelize Anda berbeda
  const dbModule = require('./config/database');
  const sequelize = dbModule.sequelize || dbModule;
  const SequelizeStore = require('connect-session-sequelize')(session.Store);
  store = new SequelizeStore({
    db: sequelize,
    tableName: 'sessions',
    expiration: 24 * 60 * 60 * 1000,
    checkExpirationInterval: 15 * 60 * 1000,
  });
  store.sync().catch((err) => console.error('Gagal membuat tabel sessions:', err.message));
} catch (err) {
  if (isProd) {
    console.error('FATAL: penyimpanan session di database gagal disiapkan:', err.message);
    process.exit(1);
  }
  console.warn('[PERINGATAN] Session memakai MemoryStore (hilang saat server restart):', err.message);
}

app.use(session({
  name: SESSION_COOKIE_NAME,           // nama bawaan "connect.sid" mengungkap bahwa ini Express
  secret: process.env.SESSION_SECRET,
  store,                               // undefined = MemoryStore (hanya untuk development)
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,       // 24 jam
    httpOnly: true,                    // tidak bisa dibaca oleh JavaScript di browser
    sameSite: 'lax',                   // cookie tidak ikut terkirim pada POST dari situs lain
    secure: useHttps,
  },
}));
app.use(flash());

// ------------------------------------------------------------
// 6. Proteksi CSRF
// ------------------------------------------------------------
app.use(csrfProtection);

// ------------------------------------------------------------
// 7. Variabel global untuk view
// ------------------------------------------------------------
app.use((req, res, next) => {
  res.locals.success_msg = req.flash('success_msg');
  res.locals.error_msg = req.flash('error_msg');

  // Kirim isi session KE VIEW tanpa data internal (cookie, token CSRF, flash, dll.)
  const { cookie: _c, csrfToken: _t, flash: _f, lastActivity: _l, ...publicSession } = req.session;
  res.locals.user = publicSession;
  next();
});

// ------------------------------------------------------------
// 8. Pembatas percobaan (hanya untuk POST)
// ------------------------------------------------------------
app.post('/admin/login', authLimiter);
app.post('/anggota/login', authLimiter);
app.post('/anggota/register', registerLimiter);
app.post('/prestasi/submit', submitLimiter);

// ------------------------------------------------------------
// 9. Lapisan pengaman tambahan (defense in depth)
// ------------------------------------------------------------
// Walaupun route lupa memakai middleware, semua alamat ".../admin/..." tetap butuh login admin
app.use(/^\/(kegiatan|jadwal|prestasi|struktur|anggota|daftar)\/admin(\/|$)/, checkAuth);
// Halaman khusus anggota
app.use(/^\/prestasi\/(submit|my-submissions)(\/|$)/, checkMemberAuth);

// ------------------------------------------------------------
// 10. Routes
// ------------------------------------------------------------
app.use('/admin', require('./routes/adminRoutes'));
app.use('/anggota', require('./routes/anggotaRoutes'));
app.use('/anggota', require('./routes/anggotaAuthRoutes'));
app.use('/jadwal', require('./routes/jadwalRoutes'));
app.use('/kegiatan', require('./routes/kegiatanRoutes'));
app.use('/prestasi', require('./routes/prestasiRoutes'));
app.use('/daftar', require('./routes/pendaftaranRoutes'));
app.use('/struktur', require('./routes/strukturRoutes'));

// Home
app.get('/', async (req, res) => {
  try {
    // Tanggal hari ini menurut WIB (toISOString() memakai UTC sehingga pukul 00.00-07.00 WIB masih "kemarin")
    const hariIni = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

    const kegiatanTerbaru = await Kegiatan.findAll({
      limit: 3,
      order: [['tanggal', 'ASC']],
      where: { tanggal: { [Op.gte]: hariIni } },
    });

    res.render('public/index', { title: 'Home - TAVEJA', kegiatanTerbaru });
  } catch (err) {
    console.error('Home route error:', err);
    res.render('public/index', { title: 'Home - TAVEJA', kegiatanTerbaru: [] });
  }
});

// ------------------------------------------------------------
// 11. 404 & Error handler
// ------------------------------------------------------------
function errorPage(res, status, title, message) {
  res.status(status).send(`<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - TAVEJA</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light"><div class="container text-center py-5">
<h1 class="display-4 fw-bold text-success">${status}</h1>
<h4 class="mb-3">${title}</h4><p class="text-muted">${message}</p>
<a href="/" class="btn btn-success">Kembali ke Beranda</a></div></body></html>`);
}

// Kembali ke halaman asal (hanya alamat di situs ini, mencegah open redirect)
function safeBack(req, fallback = '/') {
  try {
    const ref = req.get('Referer');
    if (!ref) return fallback;
    const url = new URL(ref);
    if (url.host !== req.get('host')) return fallback;
    const target = url.pathname + url.search;
    return target.startsWith('/') && !target.startsWith('//') ? target : fallback;
  } catch (e) {
    return fallback;
  }
}

app.use((req, res) => {
  errorPage(res, 404, 'Halaman Tidak Ditemukan', 'Halaman yang Anda cari tidak ada atau sudah dipindahkan.');
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  // Token CSRF salah / kedaluwarsa
  if (err.code === 'EBADCSRFTOKEN') {
    req.flash('error_msg', 'Formulir sudah kedaluwarsa atau tidak valid. Silakan coba kirim ulang.');
    return res.redirect(safeBack(req));
  }

  // Kesalahan upload (ukuran, format, isi file)
  if (err.isUploadError || err.name === 'MulterError') {
    const pesan = {
      LIMIT_FILE_SIZE: 'Ukuran file terlalu besar',
      LIMIT_UNEXPECTED_FILE: 'File yang diunggah tidak dikenali',
      LIMIT_FILE_COUNT: 'Jumlah file terlalu banyak',
    }[err.code] || (err.isUploadError ? err.message : 'Upload file gagal');
    req.flash('error_msg', pesan);
    return res.redirect(safeBack(req));
  }

  // Kesalahan dari klien (JSON rusak, body terlalu besar, dll.)
  const status = err.status || err.statusCode || 500;
  if (status >= 400 && status < 500) {
    return errorPage(res, status, 'Permintaan Tidak Valid', 'Permintaan Anda tidak dapat diproses.');
  }

  console.error(err.stack);
  return errorPage(res, 500, 'Terjadi Kesalahan Server', 'Maaf, terjadi kesalahan. Silakan coba beberapa saat lagi.');
});

module.exports = app;
