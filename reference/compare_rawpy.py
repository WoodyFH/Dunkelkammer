"""Vergleicht unsere lineare Entwicklung (WASM) pixelweise mit rawpy (nativ).

Vorher `node reference/dump_ours.mjs <stufe>` laufen lassen.
"""

from __future__ import annotations

import json
from pathlib import Path

import colour
import numpy as np
import rawpy

ROOT = Path(__file__).parent.parent
DUMPS = Path(__file__).parent / "out" / "decode"


def develop(path: Path, quality: str) -> np.ndarray:
    # Über ein Dateiobjekt, weil LibRaw unter Windows an Umlauten im Pfad scheitern kann.
    with path.open("rb") as handle, rawpy.imread(handle) as raw:
        xtrans = raw.raw_pattern.shape[0] == 6
        # Dieselbe Zuordnung wie demosaicFor() in src/raw/decode.ts.
        number = {"preview": 0, "full": 2, "fine": 3}[quality] if xtrans else 3
        demosaic = rawpy.DemosaicAlgorithm(number)
        return raw.postprocess(
            use_camera_wb=True,
            output_color=rawpy.ColorSpace.Rec2020,
            output_bps=16,
            gamma=(1, 1),
            no_auto_bright=True,
            adjust_maximum_thr=0.0,
            highlight_mode=rawpy.HighlightMode.Clip,
            demosaic_algorithm=demosaic,
            half_size=not xtrans and quality == "preview",
        )


def delta_e(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    space = colour.RGB_COLOURSPACES["ITU-R BT.2020"]

    def lab(rgb: np.ndarray) -> np.ndarray:
        xyz = colour.RGB_to_XYZ(rgb / 65535.0, space, apply_cctf_decoding=False)
        return colour.XYZ_to_Lab(xyz, space.whitepoint)

    return colour.delta_E(lab(a), lab(b), method="CIE 2000")


def main() -> None:
    rows = []
    for meta_path in sorted(DUMPS.glob("*.json")):
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        ours = np.fromfile(meta_path.with_suffix(".u16"), dtype="<u2")
        ours = ours.reshape(meta["height"], meta["width"], 3)
        theirs = develop(ROOT / "testdata" / meta["name"], meta["quality"])
        if theirs.shape != ours.shape:
            print(f"{meta['name']}: Größen weichen ab, {ours.shape} gegen {theirs.shape}")
            continue

        difference = np.abs(ours.astype(np.int32) - theirs.astype(np.int32))
        # Jedes fünfte Pixel in beiden Richtungen reicht für die Farbstatistik.
        de = delta_e(ours[::5, ::5], theirs[::5, ::5])
        rows.append(
            (
                meta["name"],
                meta["quality"],
                difference.mean(),
                np.percentile(difference, 99.9),
                difference.max(),
                de.mean(),
                de.max(),
                100 * np.mean(difference > 0),
            )
        )

    print(f"{'Datei':24s} {'Stufe':7s} {'Mittel':>8s} {'99,9 %':>8s} {'Max':>7s}"
          f" {'dE Mittel':>10s} {'dE Max':>8s} {'ungleich':>9s}")
    for name, quality, mean, p999, maximum, de_mean, de_max, unequal in rows:
        print(f"{name:24s} {quality:7s} {mean:8.3f} {p999:8.1f} {maximum:7d}"
              f" {de_mean:10.4f} {de_max:8.3f} {unequal:8.2f}%")


if __name__ == "__main__":
    main()
