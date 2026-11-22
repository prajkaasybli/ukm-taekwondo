// ============================================
// MIDDLEWARE AUTHENTICATION
// ============================================

// Batas tidak aktif (idle). Bisa diubah lewat .env
const ADMIN_IDLE_MS = (parseInt(process.env.ADMIN_IDLE_MINUTES, 10) || 60) * 60 * 1000;
const MEMBER_IDLE_MS = (parseInt(process.env.MEMBER_IDLE_MINUTES, 10) || 240) * 60 * 1000;
const TOUCH_INTERVAL_MS = 60 * 1000; // perbarui lastActivity maksimal 1x per menit (hemat tulis ke database)

// Halaman yang butuh login tidak boleh disimpan di cache browser,
// supaya tombol "Back" setelah logout tidak menampilkan halaman admin lagi.
function noStore(res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
}

// true = sesi masih aktif. Sekaligus memperbarui waktu aktivitas terakhir.
function stillActive(req, limitMs) {
  const now = Date.now();
  const last = req.session.lastActivity;
  if (last && now - last > limitMs) return false;
  if (!last || now - last > TOUCH_INTERVAL_MS) req.session.lastActivity = now;
  return true;
}

// Hapus seluruh isi sesi (data login lama ikut hilang), lalu arahkan ke halaman login dengan pesan
function expireSession(req, res, message, to) {
  req.session.regenerate((err) => {
    if (!err) req.flash('error_msg', message);
    res.redirect(to);
  });
}

// ---------- Admin ----------
exports.checkAuth = (req, res, next) => {
  if (req.session && req.session.adminLoggedIn) {
    if (stillActive(req, ADMIN_IDLE_MS)) {
      noStore(res);
      return next();
    }
    return expireSession(req, res, 'Sesi admin berakhir karena tidak ada aktivitas. Silakan login kembali', '/admin/login');
  }
  req.flash('error_msg', 'Silakan login untuk mengakses halaman ini');
  return res.redirect('/admin/login');
};

// Jika admin sudah login, jangan tampilkan halaman login lagi
exports.checkNotAuth = (req, res, next) => {
  if (req.session && !req.session.adminLoggedIn) {
    return next();
  }
  return res.redirect('/admin/dashboard');
};

// ---------- Anggota ----------
exports.checkMemberAuth = (req, res, next) => {
  if (req.session && req.session.isLoggedIn) {
    if (stillActive(req, MEMBER_IDLE_MS)) {
      noStore(res);
      return next();
    }
    return expireSession(req, res, 'Sesi Anda berakhir karena tidak ada aktivitas. Silakan login kembali', '/anggota/login');
  }
  req.flash('error_msg', 'Silakan login sebagai anggota untuk mengakses halaman ini');
  return res.redirect('/anggota/login');
};

// Untuk berkas yang boleh dilihat admin ATAU anggota yang login (mis. sertifikat prestasi).
// Admin yang sesinya masih aktif langsung lolos; selain itu diperlakukan sebagai anggota.
// res.locals.viewerIsAdmin = true hanya jika sesi admin benar-benar aktif (bukan sekadar bendera lama di sesi).
exports.checkViewerAuth = (req, res, next) => {
  if (req.session && req.session.adminLoggedIn && stillActive(req, ADMIN_IDLE_MS)) {
    res.locals.viewerIsAdmin = true;
    noStore(res);
    return next();
  }
  res.locals.viewerIsAdmin = false;
  return exports.checkMemberAuth(req, res, next);
};

// Jika anggota sudah login, jangan tampilkan halaman login/registrasi lagi
exports.checkNotMemberAuth = (req, res, next) => {
  if (req.session && !req.session.isLoggedIn) {
    return next();
  }
  return res.redirect('/prestasi/my-submissions');
};

// ---------- Helper sesi (dipakai di route login & logout) ----------

// Panggil SAAT LOGIN BERHASIL, menggantikan `req.session.adminLoggedIn = true` dst.
// Membuat ID sesi baru sehingga ID lama (yang mungkin sudah diketahui penyerang)
// tidak bisa dipakai lagi (mencegah session fixation).
//
//   await startSession(req, { adminLoggedIn: true, adminId: admin.id });
//   await startSession(req, { isLoggedIn: true, anggotaId: a.id, anggotaNama: a.nama });
exports.startSession = (req, data) =>
  new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, data, { lastActivity: Date.now() });
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });

// Panggil saat LOGOUT: hapus sesi di server dan cookie di browser.
//
//   await endSession(req, res);
//   res.redirect('/');
exports.endSession = (req, res) =>
  new Promise((resolve) => {
    const cookieName = req.app.get('sessionCookieName') || 'connect.sid';
    req.session.destroy(() => {
      res.clearCookie(cookieName);
      resolve();
    });
  });
