// Kirim form tanpa memuat ulang halaman. Kalau salah isi: modal tetap terbuka,
// isian (termasuk file) tidak hilang, kursor pindah ke kolom yang salah.
(function () {
  function bersihkan(form) {
    form.querySelectorAll('.pesan-form').forEach(function (el) { el.remove(); });
    form.querySelectorAll('.is-invalid').forEach(function (el) { el.classList.remove('is-invalid'); });
  }

  function tampilkan(form, pesan, nama) {
    var kolom = nama && form.elements[nama];
    if (kolom && !kolom.tagName) kolom = kolom[0]; // radio button
    if (kolom && kolom.type === 'hidden') kolom = null;

    var box = document.createElement('div');
    box.className = 'pesan-form ' + (kolom ? 'text-danger small mt-1' : 'alert alert-danger');
    box.setAttribute('role', 'alert');
    box.textContent = pesan;

    if (!kolom) {
      form.prepend(box);
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    kolom.classList.add('is-invalid');
    (kolom.closest('.input-group') || kolom).after(box);
    kolom.scrollIntoView({ behavior: 'smooth', block: 'center' });
    kolom.focus({ preventScroll: true });
    kolom.addEventListener('input', function () {
      kolom.classList.remove('is-invalid');
      box.remove();
    }, { once: true });
  }

  document.addEventListener('submit', function (e) {
    var form = e.target;
    // defaultPrevented = dibatalkan script lain (misalnya confirm dijawab "Batal")
    if (e.defaultPrevented || form.method !== 'post') return;
    // Form berisi tombol saja (hapus, approve, logout) dikirim seperti biasa
    if (!form.querySelector('input:not([type=hidden]), select, textarea')) return;
    e.preventDefault();
    if (form.dataset.mengirim) return; // cegah klik ganda
    form.dataset.mengirim = '1';
    bersihkan(form);

    var data = new FormData(form);
    if (e.submitter && e.submitter.name) data.append(e.submitter.name, e.submitter.value);

    fetch(form.getAttribute('action') || location.href, {
      method: 'POST',
      headers: { 'X-Form-Ajax': '1' },
      body: form.enctype === 'multipart/form-data' ? data : new URLSearchParams(data),
    })
      .then(function (res) { return res.json(); })
      .then(function (hasil) {
        if (hasil.error) {
          delete form.dataset.mengirim;
          return tampilkan(form, hasil.error, hasil.field);
        }
        var tujuan = new URL(hasil.redirect, location.href);
        // Kalau hanya beda #bagian, browser tidak memuat ulang sendiri
        if (tujuan.pathname === location.pathname && tujuan.search === location.search) {
          history.replaceState(null, '', tujuan);
          location.reload();
        } else {
          location.assign(tujuan);
        }
      })
      .catch(function () {
        delete form.dataset.mengirim;
        tampilkan(form, 'Gagal mengirim. Periksa koneksi, lalu coba lagi.');
      });
  });
})();
