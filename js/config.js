// =====================================================================
// TETAPAN KAJIAN (v3: kad perbuatan + suara, berasaskan prototaip SV)
// =====================================================================
const params = new URLSearchParams(location.search);

export const CONFIG = {
  // Mod pembangun (?dev=1): data TIDAK dihantar ke Sheets (kekal dalam telefon).
  // JANGAN guna untuk data sebenar.
  DEV: params.get('dev') === '1',
  // Untuk ujian sahaja: ?dev=1&devbackend=1 membenarkan mod dev menghantar ke Sheets
  DEV_BACKEND: params.get('devbackend') === '1',
  // Ujian automatik sahaja: kamera palsu (kad dipilih melalui window.__seen)
  TEST: params.get('test') === '1',
  // Fail sasaran MindAR untuk enam kad perbuatan (cetak kad-perbuatan.pdf)
  MARKER_SRC: 'assets/action-cards.mind',

  // ID peserta = nombor matrik (contoh A123456). Kumpulan (ar/touch) ikut pilihan pelajar di skrin
  // "Do you have the six printed cards?", seperti prototaip SV.
  PID_RE: /^[A-Z]{1,3}\d{4,8}$/,

  // Bilangan sesi: Sesi 1 (belajar + 6 teka-teki) dan Sesi 2 (6 teka-teki ingatan)
  SESSIONS: 2,

  // Label kajian dalam data
  STUDY: 'usability',
  CONSENT_VERSION: 'v3-usability-2026-12',
  APP_VERSION: '3.1.0',
};
