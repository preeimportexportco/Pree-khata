/* Pree Khata — boot-logo.js (v18 speed): runs right after the first screen's HTML.
   If the Super Admin uploaded a logo, it was remembered on this device last time → show it at once
   (no waiting for the app files or the database). */
(function () {
  try {
    var u = localStorage.getItem('pk.brand.logo'), img = document.getElementById('pk-splash-logo');
    if (img && u && /^(https:\/\/|data:image\/)/.test(u)) img.src = u;
  } catch (e) { /* private mode etc. — default logo stays */ }
})();
