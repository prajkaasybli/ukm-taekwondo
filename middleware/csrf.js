// ============================================
// MIDDLEWARE CSRF (synchronizer token berbasis session)
// ============================================
// Cara kerja:
//  - Setiap session punya satu token acak (req.session.csrfToken).
//  - Token tersedia di semua view sebagai variabel `csrfToken`.
//  - Setiap request selain GET/HEAD/OPTIONS wajib membawa token yang sama lewat:
//      1. field form tersembunyi   : <input type="hidden" name="_csrf" value="<%= csrfToken %>">
//      2. query string (?_csrf=...) : dipakai untuk form multipart/form-data (upload file),
//                                     karena body-nya baru dibaca oleh multer SETELAH middleware ini
//      3. header "x-csrf-token"     : untuk fetch/AJAX
//
// Mode rollout (opsional) lewat .env:
//   CSRF_MODE=enforce (default) -> request tanpa token yang benar ditolak (403)
//   CSRF_MODE=report            -> hanya dicatat di log, request tetap diproses
//                                  (pakai sementara saat Anda menambahkan token ke semua form)

const crypto = require('crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MODE = (process.env.CSRF_MODE || 'enforce').toLowerCase();

function sameToken(supplied, expected) {
  if (typeof supplied !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

exports.csrfProtection = (req, res, next) => {
  if (!req.session) {
    return next(new Error('Middleware CSRF membutuhkan express-session yang dipasang lebih dulu'));
  }

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) return next();

  const supplied =
    (req.body && req.body._csrf) ||
    (req.query && req.query._csrf) ||
    req.get('x-csrf-token');

  if (sameToken(supplied, req.session.csrfToken)) return next();

  if (MODE === 'report') {
    console.warn(`[CSRF-REPORT] Token tidak valid: ${req.method} ${req.path}`);
    return next();
  }

  const err = new Error('Token CSRF tidak valid');
  err.code = 'EBADCSRFTOKEN';
  err.status = 403;
  return next(err);
};
