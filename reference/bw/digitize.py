"""Liest die Kurven aus den Datenblättern und schreibt bw_*.json daneben.

Aufruf in einem Ordner mit den PDFs (trix400.pdf, tmax400.pdf, hp5.pdf,
delta100.pdf, foma400.pdf, Adressen in den erzeugten Dateien). Braucht numpy und
pdftotext. Die Lage der Diagramme ist für genau diese Ausgaben eingetragen.
"""
import json, numpy as np, curves as c, os
OUT = os.path.dirname(os.path.abspath(__file__))
dx = json.load(open(OUT + "/spektrafilm/kodak_doublex.json"))
AXIS = np.array(dx["data"]["log_exposure"])
WL = np.array(dx["data"]["wavelengths"], float)

def pts(name, pg, idx, fx, fy):
    p = c.candidates(name, pg)[idx]
    a = sorted((fx(x), fy(y)) for x, y in p)
    xs = np.array([u for u, _ in a]); ys = np.array([v for _, v in a])
    xs, i = np.unique(xs, return_index=True)
    return xs, ys[i]

def resample(xs, ys):
    """Auf die Achse von spektrafilm: unten halten, oben mit auslaufender Steigung."""
    out = np.interp(AXIS, xs, ys)
    slope = (ys[-1] - np.interp(xs[-1] - 0.3, xs, ys)) / 0.3
    over = AXIS > xs[-1]
    out[over] = ys[-1] + slope * 0.8 * (1 - np.exp(-(AXIS[over] - xs[-1]) / 0.8))
    return np.maximum.accumulate(out)

def develop(curves):
    """Je Stufe (xs in log H, ys als Dichte). Ausgerichtet wird die normale Stufe:
    der Empfindlichkeitspunkt (Schleier + 0,1) liegt bei log E = -1,1, wie bei
    spektrafilms Double-X."""
    xs, ys = curves[0]
    base = ys.min()
    shift = -1.1 - np.interp(base + 0.1, ys, xs)
    out = {}
    for stop, (xs, ys) in curves.items():
        y = resample(xs + shift, ys)
        out[str(stop)] = [round(float(v), 4) for v in y - y.min()]
    return out, round(float(base), 3), float(shift)

def spectrum(xs, ys, source_k=None):
    """Log-Empfindlichkeit auf 380..780 nm, außerhalb der Messung null."""
    logs = ys.astype(float)
    if source_k:  # Keilspektrogramm enthält die Farbe der Lampe
        wl = xs * 1e-9
        planck = wl**-5 / (np.exp(1.4388e-2 / (wl * source_k)) - 1)
        logs = logs - np.log10(planck / np.interp(560e-9, wl, planck))
    values = np.interp(WL, xs, logs)
    values -= np.nanmax(values[(WL >= xs.min()) & (WL <= xs.max())])
    return [round(float(v), 3) if xs.min() - 2 <= w <= xs.max() + 2 else None for w, v in zip(WL, values)]

films = {}
tx = lambda x: -4 + (x - 149) / 59.2
ty = lambda y: (402 - y) / 74
films["bw_trix400"] = dict(
    name="Kodak Tri-X 400", iso=400, rms=17, rmsSource="Datenblatt",
    source="https://kodakprofessional.com/sites/default/files/wysiwyg/film/f4017_trix_320400.pdf",
    note="D-76, 6, 8, 10 und 12 Minuten",
    curves={0: pts("trix400", 9, 2, tx, ty), -1: pts("trix400", 9, 1, tx, ty),
            1: pts("trix400", 9, 3, tx, ty), 2: pts("trix400", 9, 0, tx, ty)},
    spectrum=spectrum(*pts("trix400", 8, 1, lambda x: 250 + (x - 120) / 32.1 * 50, lambda y: -y / 60.5)))
mx = lambda x: -4 + (x - 156) / 59
my = lambda y: (411 - y) / 74
films["bw_tmax400"] = dict(
    name="Kodak T-Max 400", iso=400, rms=10, rmsSource="Datenblatt",
    source="https://www.freestylephoto.com/pdf/product_pdfs/kodak/Kodak_Tmax400.pdf",
    note="D-76, 6, 8 und 11 Minuten",
    curves={0: pts("tmax400", 9, 1, mx, my), -1: pts("tmax400", 9, 0, mx, my), 1: pts("tmax400", 9, 2, mx, my)},
    spectrum=spectrum(*pts("tmax400", 11, 1, lambda x: 250 + (x - 137) / 32.1 * 50, lambda y: -y / 60.5)))
films["bw_hp5"] = dict(
    name="Ilford HP5 Plus", iso=400, rms=16, rmsSource="Schätzung",
    source="https://mail.kennethleegallery.com/pdf/HP5Plus.pdf",
    note="Ilfotec HC 1+31, 6,5 Minuten",
    curves={0: pts("hp5", 5, 0, lambda x: (x - 522) / 66, lambda y: (697 - y) / 65.3)},
    spectrum=spectrum(*pts("hp5", 1, 0, lambda x: 400 + (x - 565) / 41.8 * 50, lambda y: (783 - y) / 83), source_k=2850))
# Die Kurve von Delta 100 liegt als Rasterbild vor, die Punkte sind abgelesen.
delta_x = np.array([0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0])
delta_y = np.array([0.085, 0.086, 0.09, 0.13, 0.35, 0.65, 1.0, 1.44, 1.82])
films["bw_delta100"] = dict(
    name="Ilford Delta 100", iso=100, rms=9, rmsSource="Schätzung",
    source="https://www.macodirect.de/media/pdf/1d/5d/2c/ID108_Datenblatt_e.pdf",
    note="Kurve aus dem Datenblatt abgelesen",
    curves={0: (delta_x, delta_y)},
    spectrum=spectrum(*pts("delta100", 1, 0, lambda x: 400 + (x - 558) / 42 * 50, lambda y: (592 - y) / 87), source_k=2850))

# Fomapan: drei Kurven als Doppellinien in vielen Stücken. Je Spalte die
# Höhen bündeln, die mittlere Kurve ist die normale Entwicklung.
import pdfvec as v
out, _, box, _ = v.page("foma400.pdf", 2)
allp = []
for o in out:
    p = [((x - box[0]) * 1.6, (box[3] - y) * 1.6) for x, y in o["p"]]
    for (ax, ay), (bx, by) in zip(p, p[1:]):
        if not (531 < ax < 783 and 531 < bx < 783 and 405 < ay < 668 and 405 < by < 668): continue
        if abs(ax - bx) < 0.3 or abs(ay - by) < 0.05 and abs(ax - bx) > 60: continue
        for t in np.linspace(0, 1, 12): allp.append((ax + (bx - ax) * t, ay + (by - ay) * t))
foma = {0: [], 1: [], 2: []}
for gx in range(534, 782, 6):
    ys = sorted(y for x, y in allp if abs(x - gx) < 1.6)
    groups = []
    for y in ys:
        if groups and y - groups[-1][-1] < 3.9: groups[-1].append(y)
        else: groups.append([y])
    if len(groups) != 3: continue
    for k, g in enumerate(groups): foma[k].append((gx, float(np.mean(g))))
fx = lambda x: (x - 550) / 88
fy = lambda y: (673 - y) / 87.5
line = lambda k: (np.array([fx(x) for x, _ in foma[k]]), np.array([fy(y) for _, y in foma[k]]))
print("Fomapan Stützstellen", len(foma[1]))
spec_pts = []
for p in c.candidates("foma400", 2)[:5]: spec_pts += p
sx = np.array([400 + (x - 570) / 40.5 * 50 for x, y in spec_pts]); sy = np.array([(318 - y) / 54 for x, y in spec_pts])
grid = np.arange(np.ceil(sx.min() / 5) * 5, sx.max(), 5)
sv = np.array([sy[abs(sx - g) < 3].mean() if (abs(sx - g) < 3).any() else np.nan for g in grid])
ok = ~np.isnan(sv)
films["bw_fomapan400"] = dict(
    name="Fomapan 400", iso=400, rms=17.5, rmsSource="Datenblatt",
    source="https://www.freestylephoto.com/static/pdf/product_pdfs/foma/Fomapan_400.pdf",
    note="Microphen, drei Entwicklungszeiten, die flachste als normal",
    curves={0: line(2), 1: line(1), 2: line(0)},
    spectrum=spectrum(grid[ok], sv[ok]))

for key, film in films.items():
    development, base, shift = develop(film.pop("curves"))
    data = dict(film, base=base, development=development, logSensitivity=film["spectrum"])
    del data["spectrum"]
    json.dump(data, open(f"{OUT}/{key}.json", "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    n = np.array(development["0"])
    at = lambda x: float(np.interp(x, AXIS, n))
    s = {int(w): v for w, v in zip(WL, data["logSensitivity"]) if v is not None and w % 50 == 0}
    print(f"{key}: Schleier {base} Dmax {n.max():.2f} D(-1.1) {at(-1.1):.2f} D(0) {at(0):.2f} D(1) {at(1):.2f} | Verschiebung {shift:.2f} | Stufen {sorted(development)} | {s}")
