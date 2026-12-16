"""Liest die Gradation 2 aus dem Diagramm des Multigrade-Datenblatts (s6.png ist der Ausschnitt)."""
import json, os
import numpy as np
from PIL import Image
a = np.array(Image.open('s6.png').convert('L')) < 128
def runs(x):
    ys = np.where(a[40:392, x])[0] + 40
    out = []
    for y in ys:
        if out and y - out[-1][-1] <= 1: out[-1].append(y)
        else: out.append([y])
    return [float(np.mean(r)) for r in out]
# Gradation 2 ist bei x = 540 die zweite Linie von oben, von dort in beide Richtungen verfolgen.
start = 540
grid = {316, 317, 396, 397, 398, 476, 477, 478, 557, 558, 559, 638, 639, 640}
track = {start: runs(start)[1]}
for step in (3, -3):
    x, y, slope = start, track[start], -2.4
    while 320 <= x + step <= 620:
        x += step
        if x in grid: x += 1 if step > 0 else -1
        want = y + slope * step
        r = runs(x)
        if r:
            near = min(r, key=lambda v: abs(v - want))
            if abs(near - want) < 7: slope = 0.6 * slope + 0.4 * (near - y) / step; y = near
            else: y = want
        track[x] = y
pts = sorted(track.items())
xs = np.array([(x - 477) / 162 for x, _ in pts]); ds = np.array([(390 - y) / 165 for _, y in pts])
print(" ".join(f"{u:.2f}:{v:.2f}" for u, v in list(zip(xs, ds))[::6]))
ds = np.maximum.accumulate(ds)
json.dump({
    "name": "Ilford Multigrade RC, Gradation 2",
    "source": "https://www.freestylephoto.com/pdf/product_pdfs/ilford/Ilford_MGIVRC.pdf",
    "note": "Kurve aus dem Diagramm abgelesen, Näherung",
    "logExposure": [round(float(v), 4) for v in xs], "density": [round(float(v), 4) for v in ds],
}, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'paper_multigrade.json'), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
