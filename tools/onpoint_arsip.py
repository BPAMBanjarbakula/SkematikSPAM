"""Arsip data logger flowmeter Onpoint (DN900 IPA Pinus & Offtake Pematang) untuk GeoSPAM Bakula.

Sumber: fungsi Netlify /.netlify/functions/onpoint?mode=range (kredensial Onpoint hanya di Netlify).
Hasil (di folder tujuan, mis. cabang `telemetri`):
  arsip/onpoint/YYYY-MM.csv   data per 15 menit, semua kanal (waktu WITA)
  arsip/onpoint_harian.csv    ringkasan harian: debit rata-rata/min/maks, volume totalizer, kesehatan logger
Pemakaian:
  python onpoint_arsip.py <folder_tujuan>            # perbarui bulan berjalan (+ bulan lalu di awal bulan)
  python onpoint_arsip.py <folder_tujuan> --semua    # isi ulang semua bulan sejak data pertama (Jul 2023)
"""
import csv, json, os, sys, time, urllib.request
from datetime import datetime, timedelta, timezone

API = os.environ.get("ONPOINT_API", "https://geospambanjarbakula.netlify.app/.netlify/functions/onpoint")
WITA = timezone(timedelta(hours=8))
ST = ["dn900", "pematang"]
KANAL = [("flow", "debit_lps"), ("cons", "totalizer_m3"), ("batt", "baterai_v"), ("rssi", "sinyal_dbm"), ("temp", "suhu_c"), ("sub", "terendam")]
KOLOM = ["waktu_wita"] + [f"{s}_{n}" for s in ST for _, n in KANAL]


def ambil(url, coba=4):
    for i in range(coba):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "geospam-arsip"}), timeout=90) as r:
                return json.load(r)
        except Exception as e:  # server Onpoint/Netlify kadang lambat
            if i == coba - 1:
                raise
            print("ulang", url, e)
            time.sleep(10 * (i + 1))


def bulan_list(a, b):
    y, m = a.year, a.month
    while (y, m) <= (b.year, b.month):
        yield y, m
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def unduh_bulan(y, m):
    awal = datetime(y, m, 1)
    akhir = (datetime(y + 1, 1, 1) if m == 12 else datetime(y, m + 1, 1)) - timedelta(days=1)
    d = ambil(f"{API}?mode=range&from={awal:%Y-%m-%d}&to={akhir:%Y-%m-%d}")
    if "error" in d:
        raise RuntimeError(d["error"])
    # tolak data di luar bulan yang diminta (pernah terjadi: cache CDN mengembalikan bulan lain)
    a_ms, b_ms = awal.replace(tzinfo=WITA).timestamp() * 1000, (akhir + timedelta(days=1)).replace(tzinfo=WITA).timestamp() * 1000
    rows = [r for r in d["rows"] if a_ms <= r[0] < b_ms]
    if d["rows"] and len(rows) < len(d["rows"]) * 0.5:
        raise RuntimeError(f"data {y}-{m:02d} tidak cocok dengan bulan yang diminta ({len(rows)}/{len(d['rows'])} baris), tidak ditulis")
    baris = {}
    for t, nama, v in rows:
        st, k = nama.split("_", 1)
        kol = f"{st}_{dict(KANAL)[k]}"
        baris.setdefault(t, {})[kol] = v
    return baris


def tulis_bulan(path, baris):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(KOLOM)
        for t in sorted(baris):
            r = baris[t]
            w.writerow([datetime.fromtimestamp(t / 1000, WITA).strftime("%Y-%m-%d %H:%M")] + [("" if r.get(k) is None else r[k]) for k in KOLOM[1:]])


def baca_semua(folder):
    data = []
    for fn in sorted(os.listdir(folder)):
        if fn.endswith(".csv"):
            with open(os.path.join(folder, fn)) as f:
                data += list(csv.DictReader(f))
    return data


def harian(data, path):
    per = {}
    for r in data:
        per.setdefault(r["waktu_wita"][:10], []).append(r)
    hari = sorted(per)
    f = lambda x: None if x in ("", None) else float(x)
    out, tot_akhir = [], {}
    for h in hari:
        rows = per[h]
        rec = {"tanggal": h}
        for s in ST:
            q = [f(r[f"{s}_debit_lps"]) for r in rows if f(r[f"{s}_debit_lps"]) is not None]
            c = [f(r[f"{s}_totalizer_m3"]) for r in rows if f(r[f"{s}_totalizer_m3"])]
            b = [f(r[f"{s}_baterai_v"]) for r in rows if f(r[f"{s}_baterai_v"])]
            g = [f(r[f"{s}_sinyal_dbm"]) for r in rows if f(r[f"{s}_sinyal_dbm"])]
            tp = [f(r[f"{s}_suhu_c"]) for r in rows if f(r[f"{s}_suhu_c"])]
            rec[f"{s}_debit_rata_lps"] = round(sum(q) / len(q), 1) if q else ""
            rec[f"{s}_debit_min_lps"] = round(min(q), 1) if q else ""
            rec[f"{s}_debit_maks_lps"] = round(max(q), 1) if q else ""
            rec[f"{s}_jam_data"] = round(len(q) / 4, 2)
            # volume dari totalizer: selisih nilai terakhir hari ini dengan nilai terakhir hari sebelumnya
            vol = ""
            if c:
                prev = tot_akhir.get(s)
                if prev is not None and c[-1] >= prev and c[-1] - prev < 200000:
                    vol = round(c[-1] - prev)
                tot_akhir[s] = c[-1]
            rec[f"{s}_volume_m3"] = vol
            rec[f"{s}_volume_dari_debit_m3"] = round(sum(q) / len(q) * 86.4) if q and len(q) >= 80 else ""
            rec[f"{s}_baterai_min_v"] = round(min(b), 2) if b else ""
            rec[f"{s}_sinyal_rata_dbm"] = round(sum(g) / len(g)) if g else ""
            rec[f"{s}_suhu_maks_c"] = round(max(tp), 1) if tp else ""
        out.append(rec)
    if os.path.exists(path):  # pertahankan ringkasan lama untuk hari yang data mentahnya belum/tidak ada
        ada = {r["tanggal"] for r in out}
        with open(path) as fi:
            lama = [r for r in csv.DictReader(fi) if r["tanggal"] not in ada]
        if lama:
            out = sorted(out + lama, key=lambda r: r["tanggal"])
    with open(path, "w", newline="") as fo:
        w = csv.DictWriter(fo, fieldnames=list(out[0].keys()))
        w.writeheader()
        w.writerows(out)
    return len(out)


def perlu_ulang_awal(path, y, m):
    """File bulan berjalan belum ada / berisi bulan lain -> ambil penuh."""
    if not os.path.exists(path):
        return True
    with open(path) as f:
        t = [r["waktu_wita"] for r in csv.DictReader(f)]
    return not t or any(x[:7] != f"{y}-{m:02d}" for x in t)


def unduh_tambahan(path, y, m, now):
    """Ambil sejak data terakhir di file (minimal 2 hari terakhir) lalu gabung; celah saat server putus ikut terisi."""
    lama = {}
    with open(path) as f:
        for r in csv.DictReader(f):
            t = int(datetime.strptime(r["waktu_wita"], "%Y-%m-%d %H:%M").replace(tzinfo=WITA).timestamp() * 1000)
            lama[t] = {k: (None if v == "" else float(v)) for k, v in r.items() if k != "waktu_wita"}
    akhir_lama = datetime.fromtimestamp(max(lama) / 1000, WITA).replace(tzinfo=None, hour=0, minute=0)
    mulai = max(datetime(y, m, 1), min((now - timedelta(days=2)).replace(tzinfo=None), akhir_lama))
    d = ambil(f"{API}?mode=range&from={mulai:%Y-%m-%d}&to={now:%Y-%m-%d}")
    if "error" in d:
        raise RuntimeError(d["error"])
    a_ms = datetime(y, m, 1, tzinfo=WITA).timestamp() * 1000
    for t, nama, v in d["rows"]:
        if t < a_ms:
            continue
        st, k = nama.split("_", 1)
        lama.setdefault(t, {})[f"{st}_{dict(KANAL)[k]}"] = v
    return lama


def perlu_ulang(path, y, m):
    if not os.path.exists(path):
        return True
    with open(path) as f:
        t = [r["waktu_wita"] for r in csv.DictReader(f)]
    ym = f"{y}-{m:02d}"
    akhir = ((datetime(y + 1, 1, 1) if m == 12 else datetime(y, m + 1, 1)) - timedelta(days=1)).strftime("%Y-%m-%d")
    return not t or any(x[:7] != ym for x in t) or max(t)[:10] < akhir


def main(dst, semua=False):
    folder = os.path.join(dst, "arsip", "onpoint")
    os.makedirs(folder, exist_ok=True)
    now = datetime.now(WITA)
    if semua:
        first = ambil(f"{API}?mode=first")["first"]
        mulai = datetime.fromtimestamp(first / 1000, WITA)
    else:
        mulai = now - timedelta(days=3)  # bulan berjalan, plus bulan lalu bila awal bulan
    daftar = list(bulan_list(mulai, now))
    if not semua:  # 3 bulan terakhir yang filenya hilang/salah isi/belum lengkap diambil ulang (mis. setelah server Onpoint putus)
        for y, m in bulan_list(now - timedelta(days=92), now):
            if (y, m) not in daftar and perlu_ulang(os.path.join(folder, f"{y}-{m:02d}.csv"), y, m):
                daftar.insert(0, (y, m))
    for y, m in daftar:
        path = os.path.join(folder, f"{y}-{m:02d}.csv")
        if not semua and (y, m) == (now.year, now.month) and not perlu_ulang_awal(path, y, m):
            baris = unduh_tambahan(path, y, m, now)   # hemat: bulan berjalan cukup 2 hari terakhir, digabung dengan file
        else:
            baris = unduh_bulan(y, m)
        if baris:
            tulis_bulan(path, baris)
        print(f"{y}-{m:02d}: {len(baris)} baris")
    n = harian(baca_semua(folder), os.path.join(dst, "arsip", "onpoint_harian.csv"))
    print("harian:", n, "hari")


if __name__ == "__main__":
    main(sys.argv[1], "--semua" in sys.argv)
