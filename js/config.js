// =====================================================================
// TETAPAN KAJIAN
// =====================================================================
const params = new URLSearchParams(location.search);

export const CONFIG = {
  // Mod pembangun (?dev=1): tiada kamera, gaze disimulasi dengan sentuhan,
  // speech ditaip, tiada sekatan jarak antara sesi. JANGAN guna untuk data sebenar.
  DEV: params.get('dev') === '1',
  // Untuk ujian sahaja: ?dev=1&devbackend=1 membenarkan mod dev menghantar data ke Sheets/Firebase
  DEV_BACKEND: params.get('devbackend') === '1',
  // Untuk ujian automatik dalam mod AR sahaja (tidak mengubah data)
  TEST: params.get('test') === '1' || params.get('testhand') === '1',

  // Fail sasaran MindAR (kad marker). Cetak assets/card.png.
  MARKER_SRC: 'assets/card.mind',

  // Berapa lama (ms) nod perlu berada di tengah skrin untuk dikira sebagai
  // jawapan gaze. PERKARA TERBUKA dalam spesifikasi: tetapkan selepas uji cuba.
  GAZE_DWELL_MS: 1500,

  // Jadual: Hari 0, 1, 7. Jarak minimum (hari) sebelum sesi seterusnya dibuka.
  // REKA BENTUK SATU SESI (Dis 2026, dipersetujui SV): data awal untuk menentukan
  // parameter modaliti (gaze, touch, gesture) dan beban kognitif. Tiada Hari 1/7.
  SESSION_DAYS: [0],
  // Hari 1 dibuka 12 jam selepas Hari 0; Hari 7 dibuka 4.5 hari selepas Hari 1
  // (tetingkap Hari 7 dalam spesifikasi: Hari 6 hingga 9).
  MIN_GAP_DAYS: [null],

  // Kriteria 5/5 setiap subtopik. Peraturan uji cuba: jika purata sesi Hari 0
  // melebihi 45 minit, tukar kepada 4 (80%) SEBELUM pilot sebenar, bukan di tengahnya.
  // Kriteria 80% (4 daripada 5 betul setiap subtopik). Kriteria 100% boleh
  // menghasilkan skor yang kurang boleh dipercayai; Murre & Chessa (2023)
  // mencadangkan kriteria lebih rendah seperti 80%.
  CRITERION: 4,

  // Had masa aktif (minit) dari mula Uji hingga akhir Ulang Kaji. Bila dicapai,
  // Ulang Kaji dihentikan selepas pusingan semasa, kemudian terus ke Paas dan NASA-TLX.
  SESSION_CAP_MIN: 40,
  CONSENT_VERSION: 'v1-2026-11',
  APP_VERSION: '2.1.1',
};

if (CONFIG.DEV) CONFIG.MIN_GAP_DAYS = [null];
// Ujian sahaja: ?dev=1&capmin=0.5 untuk menguji had masa dengan cepat
if (CONFIG.DEV && params.get('capmin')) CONFIG.SESSION_CAP_MIN = Number(params.get('capmin'));
