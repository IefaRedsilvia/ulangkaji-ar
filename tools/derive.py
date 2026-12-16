#!/usr/bin/env python3
"""
Tukar data mentah v3 (kad perbuatan + suara) kepada jadual analisis (CSV).

Input (pilih satu):
  - fail JSON {koleksi: {id: rekod}}: output op=export (ADMIN_TOKEN) atau
    fail sandaran daripada telefon
  - fail CSV tab item_responses yang dimuat turun daripada Google Sheets
    (File > Download > Comma-separated values, ketika tab item_responses dibuka)

Output (folder):
  responses_clean.csv   cubaan PERTAMA setiap soalan, daripada satu larian
                        sahaja bagi setiap pelajar x sesi, + memory_score
  fuzzy_rows.csv        satu baris = pelajar x soalan.
                        Input (Sesi 1): wrong_part, keyakinan, masa, hint...
                        Output (Sesi 2): betul?, keyakinan, memory_score
  participants.csv      satu baris = pelajar: kumpulan, skor Sesi 1 dan 2, jarak hari
  summary_condition.csv purata mengikut kumpulan (ar / touch) x sesi

Peraturan:
  - Jika pelajar mengulang sesi dengan kod yang sama (run_id berbeza), larian
    LENGKAP pertama (6 soalan) diambil; jika tiada yang lengkap, larian
    dengan jawapan paling banyak.
  - memory_score (dokumen SV): 0 jika salah; 0.5 jika betul tetapi kurang
    yakin; 1 jika betul dan yakin. "Yakin" = confidence >= YAKIN (lalai 3,
    iaitu "Very sure"). Tukar dengan --yakin 2 jika SV mahu "A little sure"
    turut dikira yakin.
  - Sesi 1: jawapan dengan hint ditanda (hint_used) supaya boleh diasingkan.

Guna: python3 tools/derive.py data.json out_folder [--yakin 3]
      python3 tools/derive.py item_responses.csv out_folder
"""
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from statistics import mean, median

QUESTIONS = ["home", "open", "share", "rotate", "return", "close"]


def truthy(v):
    if isinstance(v, bool):
        return v
    return str(v).strip().lower() in ("true", "1", "yes")


def num(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def load(path):
    if path.lower().endswith(".csv"):
        with open(path, encoding="utf-8-sig") as f:
            return {"item_responses": list(csv.DictReader(f)), "sessions": [], "participants": []}
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    return {k: list(v.values()) if isinstance(v, dict) else v for k, v in d.items()}


def write_csv(path, rows):
    keys = []
    for r in rows:
        for k in r:
            if k not in keys:
                keys.append(k)
    with open(path, "w", newline="", encoding="utf-8") as f:
        if not keys:
            return
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)


def memory_score(correct, conf, yakin):
    if not correct:
        return 0.0
    return 1.0 if (conf or 0) >= yakin else 0.5


def avg(xs):
    xs = [x for x in xs if x is not None]
    return round(mean(xs), 3) if xs else None


def main(src, out, yakin=3):
    os.makedirs(out, exist_ok=True)
    d = load(src)
    raw = d.get("item_responses", [])

    # ---- pilih satu larian bagi setiap pelajar x sesi
    runs = defaultdict(lambda: defaultdict(list))  # (pid, session) -> run_id -> rows
    for r in raw:
        key = (str(r.get("pid")), int(num(r.get("session")) or 1))
        runs[key][str(r.get("run_id") or "-")].append(r)
    chosen = {}
    for key, by_run in runs.items():
        def info(item):
            rid, rows = item
            qs = {x.get("question") for x in rows if int(num(x.get("attempt")) or 1) == 1}
            first_at = min(str(x.get("at") or x.get("client_iso") or "") for x in rows)
            return (len(qs) < len(QUESTIONS), -len(qs), first_at)
        rid, rows = sorted(by_run.items(), key=info)[0]
        chosen[key] = (rid, rows, len(by_run))

    clean = []
    attempts = defaultdict(int)  # (pid, session, question) -> bilangan cubaan
    for (pid, sess), (rid, rows, nruns) in chosen.items():
        for x in rows:
            attempts[(pid, sess, x.get("question"))] += 1
        for x in rows:
            if int(num(x.get("attempt")) or 1) != 1:
                continue
            correct = truthy(x.get("correct")) if x.get("correct") not in (None, "") else x.get("wrong_part") == "none"
            conf = num(x.get("confidence"))
            clean.append({
                "pid": pid,
                "session": sess,
                "day": num(x.get("day")),
                "condition": x.get("condition"),
                "run_id": rid,
                "runs_for_session": nruns,
                "question": x.get("question"),
                "position": x.get("position"),
                "card": x.get("card"),
                "word": x.get("word"),
                "correct_word": x.get("correct_word"),
                "wrong_part": x.get("wrong_part"),
                "card_ok": x.get("wrong_part") in ("none", "word"),
                "word_ok": x.get("wrong_part") in ("none", "card"),
                "correct": correct,
                "confidence": conf,
                "memory_score": memory_score(correct, conf, yakin),
                "rt_ms": num(x.get("rt_ms")),
                "card_ms": num(x.get("card_ms")),
                "word_ms": num(x.get("word_ms")),
                "hint_used": truthy(x.get("hint_used")),
                "answer_input": x.get("answer_input"),
                "speech_retries": num(x.get("speech_retries")),
                "speech_errors": x.get("speech_errors"),
                "marker_lost_ms": num(x.get("marker_lost_ms")),
                "attempts_used": attempts[(pid, sess, x.get("question"))],
                "why_text": x.get("why_text"),
            })
    clean.sort(key=lambda r: (r["pid"], r["session"], int(num(r["position"]) or 0)))
    write_csv(os.path.join(out, "responses_clean.csv"), clean)

    # ---- fuzzy_rows: Sesi 1 = input (IF), Sesi 2 = output (THEN)
    by = {(r["pid"], r["session"], r["question"]): r for r in clean}
    pids = sorted({r["pid"] for r in clean})
    fuzzy = []
    for pid in pids:
        for q in QUESTIONS:
            a, b = by.get((pid, 1, q)), by.get((pid, 2, q))
            if not a:
                continue
            fuzzy.append({
                "pid": pid,
                "condition": a["condition"],
                "question": q,
                "in_wrong_part": a["wrong_part"],
                "in_card_ok": a["card_ok"],
                "in_word_ok": a["word_ok"],
                "in_confidence": a["confidence"],
                "in_rt_ms": a["rt_ms"],
                "in_hint_used": a["hint_used"],
                "in_attempts_used": a["attempts_used"],
                "in_speech_retries": a["speech_retries"],
                "in_marker_lost_ms": a["marker_lost_ms"],
                "gap_days": b["day"] if b else None,
                "out_correct": b["correct"] if b else None,
                "out_wrong_part": b["wrong_part"] if b else None,
                "out_confidence": b["confidence"] if b else None,
                "out_memory_score": b["memory_score"] if b else None,
                "has_session2": bool(b),
            })
    write_csv(os.path.join(out, "fuzzy_rows.csv"), fuzzy)

    # ---- participants
    sess_rows = {(str(s.get("pid")), int(num(s.get("session")) or 0)): s for s in d.get("sessions", [])}
    parts = []
    for pid in pids:
        row = {"pid": pid}
        for s in (1, 2):
            rs = [r for r in clean if r["pid"] == pid and r["session"] == s]
            row["condition"] = row.get("condition") or (rs[0]["condition"] if rs else None)
            row[f"s{s}_n"] = len(rs)
            row[f"s{s}_correct"] = sum(r["correct"] for r in rs) if rs else None
            row[f"s{s}_memory_score"] = round(sum(r["memory_score"] for r in rs), 2) if rs else None
            row[f"s{s}_mean_conf"] = avg([r["confidence"] for r in rs])
            row[f"s{s}_median_rt_s"] = round(median([r["rt_ms"] for r in rs if r["rt_ms"] is not None]) / 1000, 2) if any(r["rt_ms"] is not None for r in rs) else None
            ss = sess_rows.get((pid, s), {})
            row[f"s{s}_duration_min"] = round(num(ss.get("duration_ms")) / 60000, 2) if num(ss.get("duration_ms")) else None
            row[f"s{s}_puzzles_min"] = round(num(ss.get("puzzles_ms")) / 60000, 2) if num(ss.get("puzzles_ms")) else None
            rts = [r["rt_ms"] for r in rs if r["rt_ms"] is not None]
            row[f"s{s}_answer_total_s"] = round(sum(rts) / 1000, 1) if rts else None
        for s in (1, 2):
            rs = [r for r in clean if r["pid"] == pid and r["session"] == s]
            row[f"s{s}_condition"] = rs[0]["condition"] if rs else None
        row["s1_hints"] = sum(r["hint_used"] for r in clean if r["pid"] == pid and r["session"] == 1)
        s2 = [r for r in clean if r["pid"] == pid and r["session"] == 2]
        row["gap_days"] = s2[0]["day"] if s2 else None
        parts.append(row)
    write_csv(os.path.join(out, "participants.csv"), parts)

    # ---- ringkasan mengikut kumpulan x sesi
    summ = []
    for cond in sorted({r["condition"] for r in clean if r["condition"]}):
        for s in (1, 2):
            rs = [r for r in clean if r["condition"] == cond and r["session"] == s]
            if not rs:
                continue
            wp = Counter(r["wrong_part"] for r in rs)
            summ.append({
                "condition": cond,
                "session": s,
                "students": len({r["pid"] for r in rs}),
                "answers": len(rs),
                "accuracy": avg([1.0 if r["correct"] else 0.0 for r in rs]),
                "mean_memory_score": avg([r["memory_score"] for r in rs]),
                "mean_confidence": avg([r["confidence"] for r in rs]),
                "median_rt_s": round(median([r["rt_ms"] for r in rs if r["rt_ms"] is not None]) / 1000, 2),
                "wrong_none": wp.get("none", 0),
                "wrong_card": wp.get("card", 0),
                "wrong_word": wp.get("word", 0),
                "wrong_both": wp.get("both", 0),
                "hint_rate": avg([1.0 if r["hint_used"] else 0.0 for r in rs]),
            })
    write_csv(os.path.join(out, "summary_condition.csv"), summ)
    print(f"{len(clean)} jawapan (cubaan pertama), {len(pids)} pelajar, {len(fuzzy)} baris fuzzy -> {out}")


if __name__ == "__main__":
    args = sys.argv[1:]
    y = 3
    if "--yakin" in args:
        i = args.index("--yakin")
        y = int(args[i + 1])
        del args[i:i + 2]
    if len(args) != 2:
        print(__doc__)
        sys.exit(1)
    main(args[0], args[1], y)
