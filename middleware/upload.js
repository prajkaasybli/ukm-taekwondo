
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA_ROOT = process.env.UPLOAD_DIR;
const UPLOAD_ROOT = DATA_ROOT
  ? path.join(DATA_ROOT, 'public_uploads')
  : path.join(__dirname, '..', 'public', 'uploads');
const PRIVATE_ROOT = DATA_ROOT
  ? path.join(DATA_ROOT, 'private_uploads')
  : path.join(__dirname, '..', 'private_uploads');
  const rootFor = (isPrivate) => (isPrivate ? PRIVATE_ROOT : UPLOAD_ROOT);  
  const MB = 1024 * 1024;

const TYPES = {
  image: {
    exts: ['.jpg', '.jpeg', '.png'],
    mimes: ['image/jpeg', 'image/png'],
    maxBytes: 5 * MB,
    message: 'Hanya file gambar JPG atau PNG (maksimal 5MB) yang diperbolehkan',
  },
  // Sertifikat kejuaraan: foto/scan atau PDF
  sertifikat: {
    exts: ['.jpg', '.jpeg', '.png', '.pdf'],
    mimes: ['image/jpeg', 'image/png', 'application/pdf', 'application/octet-stream'],
    maxBytes: 10 * MB,
    message: 'Sertifikat harus berformat JPG, PNG, atau PDF (maksimal 10MB)',
  },
  // Berkas persyaratan yang dikumpulkan anggota (KTP, KTM, surat izin, bukti bayar, dll.)
  berkas: {
    exts: ['.jpg', '.jpeg', '.png', '.pdf', '.doc', '.docx'],
    mimes: [
      'image/jpeg',
      'image/png',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
    ],
    maxBytes: 10 * MB,
    message: 'Berkas harus berformat JPG, PNG, PDF, atau DOC/DOCX (maksimal 10MB)',
  },
  document: {
    exts: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'],
    mimes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/octet-stream', // sebagian browser mengirim tipe ini; isi file tetap dicek di bawah
    ],
    maxBytes: 10 * MB,
    message: 'Dokumen harus berformat PDF, DOC, XLS, atau PPT (maksimal 10MB)',
  },
};

// Ekstensi -> jenis isi file yang harus terdeteksi
const EXT_KIND = {
  '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png',
  '.pdf': 'pdf',
  '.doc': 'ole', '.xls': 'ole', '.ppt': 'ole',   // format Office lama (OLE2)
  '.docx': 'zip', '.xlsx': 'zip', '.pptx': 'zip', // format Office baru (ZIP)
};

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OLE_SIG = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const SIGNATURES = {
  jpeg: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => b.length >= 8 && b.subarray(0, 8).equals(PNG_SIG),
  pdf: (b) => b.indexOf('%PDF-') !== -1, // header PDF boleh berada di 1024 byte pertama
  ole: (b) => b.length >= 8 && b.subarray(0, 8).equals(OLE_SIG),
  zip: (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
};

// Batas ukuran & pesan per file, dicatat saat file disimpan (kunci = path file di disk).
// Diperlukan karena satu instance multer memakai batas terbesar untuk semua field, sedangkan
// tiap field punya batas sendiri (foto 5MB, sertifikat 10MB).
const fileRules = new Map();
function rememberRule(finalPath, type) {
  if (fileRules.size > 2000) fileRules.delete(fileRules.keys().next().value); // cegah membengkak
  fileRules.set(finalPath, { maxBytes: type.maxBytes, message: type.message });
}

function uploadError(message) {
  const err = new Error(message);
  err.isUploadError = true;
  return err;
}

function collectFiles(req) {
  if (req.file) return [req.file];
  if (Array.isArray(req.files)) return req.files;
  if (req.files && typeof req.files === 'object') return Object.values(req.files).flat();
  return [];
}

async function readHead(filePath, length = 1024) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

// Hapus semua file yang barusan diunggah pada request ini
function removeUploadedFiles(req) {
  return Promise.all(collectFiles(req).map((f) => {
    fileRules.delete(f.path);
    return fs.promises.unlink(f.path).catch(() => {});
  }));
}

// Path absolut file tersimpan, atau null jika tidak aman. `dir` dari kode Anda, `filename` dari database.
// Hanya nama file (tanpa folder) yang dipakai, sehingga nilai seperti "../../app.js" tidak bisa keluar folder.
function resolveStoredFile(dir, filename, isPrivate = false) {
  if (!filename) return null;
  const root = rootFor(isPrivate);
  const full = path.join(root, dir || '', path.basename(String(filename)));
  return full.startsWith(root + path.sep) ? full : null;
}

// Hapus satu file lama (mis. foto kegiatan sebelumnya). isPrivate = true untuk folder private_uploads.
function deleteStoredFile(dir, filename, isPrivate = false) {
  const full = resolveStoredFile(dir, filename, isPrivate);
  if (!full) return Promise.resolve();
  return fs.promises.unlink(full).catch(() => {});
}

// Jalankan SETELAH multer: cek isi file sebenarnya. File yang tidak lolos dihapus.
async function verifyUploads(req, res, next) {
  const files = collectFiles(req);
  if (files.length === 0) return next();

  try {
    for (const f of files) {
      const ext = path.extname(f.filename).toLowerCase();
      const kind = EXT_KIND[ext];
      const head = await readHead(f.path);

      if (!kind || !SIGNATURES[kind](head)) {
        throw uploadError('Isi file tidak sesuai dengan format yang diizinkan');
      }
      // Satu instance multer memakai batas terbesar untuk semua field, jadi batas tiap field dicek ulang di sini
      const rule = fileRules.get(f.path);
      if (rule) {
        if (f.size > rule.maxBytes) throw uploadError(rule.message);
      } else if (TYPES.image.exts.includes(ext) && f.size > TYPES.image.maxBytes) {
        throw uploadError(TYPES.image.message);
      }
    }
    for (const f of files) fileRules.delete(f.path);
    return next();
  } catch (err) {
    await removeUploadedFiles(req);
    return next(err);
  }
}

// rules: { namaField: { dir: 'sub/folder', type: 'image' | 'document' | 'sertifikat' | 'berkas', private?: true }, '*': {...} }
// Kunci '*' = aturan untuk field apa pun yang tidak disebut secara khusus.
// private: true = simpan di private_uploads/ (tidak bisa dibuka lewat alamat publik).
function createUpload(rules) {
  const pickRule = (fieldname) => rules[fieldname] || rules['*'];
  const maxBytes = Math.max(...Object.values(rules).map((r) => TYPES[r.type].maxBytes));

  const storage = multer.diskStorage({
    destination(req, file, cb) {
      const rule = pickRule(file.fieldname);
      const dir = path.join(rootFor(rule.private), rule.dir || '');
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename(req, file, cb) {
      // Nama acak; ekstensi sudah divalidasi di fileFilter. Nama asli dari pengguna tidak dipakai.
      const ext = path.extname(file.originalname).toLowerCase();
      const name = crypto.randomBytes(16).toString('hex') + ext;
      const rule = pickRule(file.fieldname);
      rememberRule(path.join(rootFor(rule.private), rule.dir || '', name), TYPES[rule.type]);
      cb(null, name);
    },
  });

  const fileFilter = (req, file, cb) => {
    const rule = pickRule(file.fieldname);
    if (!rule) return cb(uploadError('Field upload tidak diizinkan'));

    const type = TYPES[rule.type];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!type.exts.includes(ext) || !type.mimes.includes(file.mimetype)) {
      return cb(uploadError(type.message));
    }
    return cb(null, true);
  };

  return multer({
    storage,
    fileFilter,
    limits: { fileSize: maxBytes, files: 12, fields: 40, fieldSize: 256 * 1024, parts: 50 },
  });
}

// Default (kompatibel dengan kode lama): gambar saja ke public/uploads/
const upload = createUpload({ '*': { dir: '', type: 'image' } });

module.exports = upload;
module.exports.createUpload = createUpload;
module.exports.verifyUploads = verifyUploads;
module.exports.removeUploadedFiles = removeUploadedFiles;
module.exports.deleteStoredFile = deleteStoredFile;
module.exports.resolveStoredFile = resolveStoredFile;
