"""Rechnet Graukeil, Farbtafel und Nachtpunkt mit dem gepinnten spektrafilm.

Pro Fall und Tap entsteht eine rohe Float32-Datei (Zeilen, Spalten, 3), dazu
eine meta.json. So lassen sich die Werte ohne Zusatzpakete in TypeScript lesen.
"""

from __future__ import annotations

import json
from pathlib import Path

import colour
import numpy as np

from spektrafilm import digest_params, init_params
from spektrafilm.runtime.pipeline import SimulationPipeline

OUT = Path(__file__).parent / "out"
TAPS = ["log_e_film", "cmy_film", "log_e_print", "cmy_print", "rgb_out"]
INPUT_SPACE = "ITU-R BT.2020"  # linear, wie unser Arbeitsfarbraum
OUTPUT_SPACE = "sRGB"
MIDGRAY = 0.184


def gray_wedge() -> np.ndarray:
    """Eine Zeile Neutralgrau von -7 bis +7 EV um Mittelgrau in halben Stufen."""
    values = MIDGRAY * 2.0 ** np.arange(-7, 7.5, 0.5)
    return np.repeat(values[None, :, None], 3, axis=2)


def color_chart() -> np.ndarray:
    """Die 24 Felder des ColorChecker als 4 x 6 Pixel."""
    chart = colour.CCS_COLOURCHECKERS["ColorChecker24 - After November 2014"]
    xyY = np.array(list(chart.data.values()))
    rgb = colour.XYZ_to_RGB(
        colour.xyY_to_XYZ(xyY),
        colour.RGB_COLOURSPACES[INPUT_SPACE],
        illuminant=chart.illuminant,
        chromatic_adaptation_transform="CAT16",
    )
    return np.clip(rgb, 0, None).reshape(4, 6, 3)


def night_point(size: int = 1024) -> np.ndarray:
    """Heller Fleck auf fast schwarzem Grund, für das Radialprofil der Halation."""
    y, x = np.mgrid[:size, :size] - (size - 1) / 2
    image = np.full((size, size, 3), 0.002)
    image[np.hypot(x, y) <= 4] = 40.0
    return image


def run(name: str, image: np.ndarray, film: str, paper: str, *,
        spatial: bool, halation: tuple[str, str] | None = None,
        film_format_mm: float = 35.0) -> None:
    params = init_params(film, paper)
    if halation:
        # Das Preset hängt an den Angaben im Profil.
        params.film.info.use, params.film.info.antihalation = halation
    params.io.input_color_space = INPUT_SPACE
    params.io.input_cctf_decoding = False
    params.io.output_color_space = OUTPUT_SPACE
    params.camera.auto_exposure = False
    params.camera.film_format_mm = film_format_mm
    params.debug.deactivate_stochastic_effects = True
    params.debug.deactivate_spatial_effects = not spatial
    params = digest_params(params)

    pipeline = SimulationPipeline(params)
    target = OUT / name
    target.mkdir(parents=True, exist_ok=True)
    shapes = {"input": list(image.shape)}
    image.astype("<f4").tofile(target / "input.f32")

    for tap in TAPS:
        value = np.asarray(pipeline.process(image, collect=tap), dtype="<f4")
        value.tofile(target / f"{tap}.f32")
        shapes[tap] = list(value.shape)
        print(f"{name:28s} {tap:12s} min {np.nanmin(value):8.3f}  max {np.nanmax(value):8.3f}")

    halation_params = params.film_render.halation
    meta = {
        "film": film,
        "paper": paper,
        "inputColorSpace": INPUT_SPACE,
        "outputColorSpace": OUTPUT_SPACE,
        "spatialEffects": spatial,
        "filmFormatMm": film_format_mm,
        "halation": {
            "strength": halation_params.halation_strength,
            "firstSigmaUm": halation_params.halation_first_sigma_um,
        },
        "neutralFiltersCmy": [
            params.enlarger.c_filter_neutral,
            params.enlarger.m_filter_neutral,
            params.enlarger.y_filter_neutral,
        ],
        "shapes": shapes,
    }
    (target / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def main() -> None:
    portra = ("kodak_portra_400", "kodak_portra_endura")
    tungsten = ("kodak_vision3_500t", "kodak_2383")
    # Gleiche Pixelgröße auf dem Film wie ein Export der X-T1 (rund 7,1 µm).
    crop_mm = 35.0 * 1024 / 4934

    run("graukeil_portra400", gray_wedge(), *portra, spatial=False)
    run("farbtafel_portra400", color_chart(), *portra, spatial=False)
    run("nachtpunkt_500t", night_point(), *tungsten, spatial=True, film_format_mm=crop_mm)
    run("nachtpunkt_500t_ohne_schutz", night_point(), *tungsten, spatial=True,
        halation=("cine", "no"), film_format_mm=crop_mm)


if __name__ == "__main__":
    main()
