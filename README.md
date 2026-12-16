# Activity Lifecycle: kad perbuatan + suara (v3.0.0)

Apps ujian kebolehgunaan (usability test) berasaskan prototaip SV
(`lifecycle-action-cards.html`). Teras apps (peta lifecycle, telefon maya,
enam kad perbuatan, teka-teki Logcat) **sama seperti prototaip SV**. Tambahan:

| Tambahan | Butiran |
|---|---|
| Kod peserta | P01, P02, ... (bukan nombor matrik). Telefon ingat kod terakhir. |
| Mod | Seperti prototaip SV: semua pelajar guna kad bercetak + kamera + suara (**Open camera**). Butang **No cards? Use the screen** kekal sebagai pilihan sandaran; jawapan itu direkod `condition = touch`. |
| Sesi 1 (~12 min) | Persetujuan → Belajar 6 kad → Contoh → 6 teka-teki (kad, callback, yakin, perhati, terangkan). |
| Sesi 2 (~3 min) | Kod yang sama → 6 teka-teki, susunan dikocok, **tiada peta, tiada hint, tiada maklum balas**. Tarikh tidak ditetapkan; jarak hari dikira automatik. |
| Data | Setiap jawapan dihantar ke Google Sheets (baris gilir dalam telefon jika internet terputus). |
| Speech | Satu pengecam dikongsi (betulkan masalah cuba semula di iPhone), butang "tap here when done". |

Yang dibuang berbanding prototaip SV (untuk data yang bersih):
butang "I know this, go to the puzzles" (langkau belajar) dan "Try the puzzles
again" di skrin akhir.

## Fail

```
index.html                 markup + gaya (daripada prototaip SV)
js/main.js                 logik apps
js/cards-art.js            gambar enam kad (SVG)
js/config.js               tetapan kajian
js/store.js, js/util.js    penghantaran data (sama seperti v2)
js/sheets-config.js        URL + APP_TOKEN anda (JANGAN tulis ganti di GitHub)
js/firebase-config.js      tidak digunakan, tetapi diperlukan oleh store.js
assets/action-cards.mind   marker enam kad (daripada prototaip SV)
google-apps-script/Code.gs TIDAK BERUBAH, tidak perlu deploy semula
tools/derive.py            tukar data kepada CSV analisis
```

Cetak kad: `kad-perbuatan.pdf` (daripada SV), saiz 100%, kertas tebal/matte.

## Data dalam Google Sheets

Tab sedia ada digunakan; lajur baharu ditambah secara automatik.

- **item_responses**: satu baris = satu jawapan (pelajar × soalan × cubaan × sesi)
  `pid, session, day, condition (ar/touch), run_id, question, position,
  attempt, card, word, correct_word, wrong_part (none/card/word/both), correct,
  confidence (1–3), rt_ms, card_ms, word_ms, hint_used, hint_parts, answer_input
  (speech/touch), speech_heard, speech_retries, speech_errors, marker_lost_ms,
  cards_shown, why_text`
- **sessions**: satu baris setiap sesi (status, tempoh, susunan soalan, skor)
- **participants**: masa Sesi 1, sessions_completed, s1_condition, s2_condition
- **events**: mula/tamat sesi, kamera gagal, pilih skrin (chose_screen), tidak setuju

`rt_ms` = masa dari soalan dipaparkan hingga jawapan lengkap (kad + callback),
sebelum butang yakin. `day` = jarak hari sejak Sesi 1 bermula (2 titik perpuluhan).

## Analisis

```
python3 tools/derive.py item_responses.csv keluaran/
```
(CSV dimuat turun daripada tab item_responses, atau fail JSON export.)
Hasil: `responses_clean.csv`, `fuzzy_rows.csv` (Sesi 1 = input, Sesi 2 = output),
`participants.csv`, `summary_condition.csv`.
`memory_score`: 0 salah, 0.5 betul tetapi kurang yakin, 1 betul dan yakin
("Very sure"). Guna `--yakin 2` jika "A little sure" juga dikira yakin.

## Uji tanpa menghantar data

`index.html?dev=1` (data kekal dalam telefon). 
