"""Exportiert aus dem gepinnten spektrafilm alles, was die App zur Laufzeit braucht.

Filmabhängige, aber reglerunabhängige Größen (vor allem die Tabelle der
spektralen Rekonstruktion) werden mit spektrafilms eigenen Funktionen
berechnet. Alles, was an Reglern hängt, rechnet die App selbst.

Ausgabe: public/data/. Abgeleitet aus Profilen unter CC BY-SA 4.0.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import colour
import numpy as np

from spektrafilm import digest_params, init_params
from spektrafilm.config import STANDARD_OBSERVER_CMFS
from spektrafilm.model.color_filters import custom_dichroic_filters
from spektrafilm.model.couplers import (
    compute_density_curves_before_dir_couplers,
    compute_dir_couplers_matrix,
)
from spektrafilm.model.illuminants import standard_illuminant
from spektrafilm.runtime.params_builder import _HALATION_PRESETS
from spektrafilm.runtime.pipeline import SimulationPipeline
from spektrafilm.utils.fast_gaussian_filter import _EXPONENTIAL_GAUSSIAN_FITS
from spektrafilm.utils import gamut_compression as gamut
from spektrafilm.utils.morph_curves import apply_print_curves_morph
from spektrafilm.utils.spectral_upsampling import _illuminant_to_xy

ROOT = Path(__file__).parent.parent
OUT = ROOT / "public" / "data"

# (Film, Papier). Phase 3: Portra 400 und Vision3 500T.
STOCKS = [
    ("kodak_portra_400", "kodak_portra_endura"),
    ("kodak_vision3_500t", "kodak_2383"),
]
INPUT_SPACE = "ITU-R BT.2020"
OUTPUT_SPACES = {"srgb": "sRGB", "display-p3": "Display P3"}


def clean(array: np.ndarray) -> list:
    """NaN wird zu null, damit die App die Wellenlänge gezielt ausblenden kann."""
    values = np.asarray(array, dtype=float)
    return np.where(np.isfinite(values), values, None).tolist()


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{path.relative_to(ROOT)}  {path.stat().st_size / 1024:.0f} KB")


def write_f32(path: Path, array: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    np.asarray(array, dtype="<f4").tofile(path)
    print(f"{path.relative_to(ROOT)}  {path.stat().st_size / 1024:.0f} KB")


def base_params(film: str, paper: str):
    params = init_params(film, paper)
    params.io.input_color_space = INPUT_SPACE
    params.camera.auto_exposure = False
    params.debug.deactivate_stochastic_effects = True
    return digest_params(params)


def export_film(film: str, paper: str) -> None:
    params = base_params(film, paper)
    pipeline = SimulationPipeline(params)
    profile = params.film

    log_exposure = np.asarray(profile.data.log_exposure)
    assert np.allclose(np.diff(log_exposure), np.diff(log_exposure)[0]), "Achse nicht gleichmäßig"

    sensitivity = np.nan_to_num(10 ** profile.data.log_sensitivity)
    tc_lut = pipeline._lut_service.get_filming_tc_lut(sensitivity)
    write_f32(OUT / "film" / f"{film}.tc.f32", tc_lut)

    couplers = params.film_render.dir_couplers
    matrix = compute_dir_couplers_matrix(couplers) * couplers.amount
    curves = np.asarray(profile.data.density_curves)
    normalized = curves - np.nanmin(curves, axis=0)
    before = compute_density_curves_before_dir_couplers(
        normalized, log_exposure, matrix, positive=profile.info.type == "positive"
    )

    white = _illuminant_to_xy(profile.info.reference_illuminant)
    from_input = colour.RGB_to_XYZ(
        np.eye(3), colour.RGB_COLOURSPACES[INPUT_SPACE],
        illuminant=white, chromatic_adaptation_transform="CAT16",
    ).T

    halation = params.film_render.halation
    grain = params.film_render.grain
    glare = params.print_render.glare
    layers = np.asarray(profile.data.density_curves_layers)
    presets = {
        name: {
            "strength": list(_HALATION_PRESETS[(profile.info.use, name)]["strength"]),
            "firstSigmaUm": list(_HALATION_PRESETS[(profile.info.use, name)]["sigma_h"]),
        }
        for name in ("strong", "weak", "no")
    }
    write_json(OUT / "film" / f"{film}.json", {
        "stock": film,
        "name": profile.info.name,
        "type": profile.info.type,
        "printStock": paper,
        "lutSize": tc_lut.shape[0],
        "inputToXyz": from_input.tolist(),
        "logExposure": [float(log_exposure[0]), float(log_exposure[-1])],
        "densityCurves": clean(curves),
        "densityCurvesNormalized": clean(normalized),
        "densityCurvesBeforeCouplers": clean(before),
        "couplerMatrix": matrix.tolist(),
        "channelDensity": clean(profile.data.channel_density),
        "baseDensity": clean(profile.data.base_density),
        "neutralFiltersCmy": [
            params.enlarger.c_filter_neutral,
            params.enlarger.m_filter_neutral,
            params.enlarger.y_filter_neutral,
        ],
        # [Stützstelle][Teilschicht][Farbschicht]
        "densityCurvesLayers": clean(layers),
        "antihalation": profile.info.antihalation,
        "halation": {
            "presets": presets,
            "bounces": halation.halation_n_bounces,
            "bounceDecay": halation.halation_bounce_decay,
            "scatterCoreUm": list(halation.scatter_core_um),
            "scatterTailUm": list(halation.scatter_tail_um),
            "scatterTailWeight": list(halation.scatter_tail_weight),
            "boostRange": halation.boost_range,
            "protectEv": halation.protect_ev,
        },
        "couplerDiffusion": {
            "sizeUm": couplers.diffusion_size_um,
            "tailUm": couplers.diffusion_tail_um,
            "tailWeight": couplers.diffusion_tail_weight,
        },
        "grain": {
            "particleAreaUm2": grain.particle_area_um2,
            "particleScale": list(grain.particle_scale),
            "particleScaleLayers": list(grain.particle_scale_layers),
            "densityMin": list(grain.density_min),
            "uniformity": list(grain.uniformity),
            "blurPixels": grain.blur,
            "blurDyeClouds": grain.blur_dye_clouds_um,
        },
        "glarePercent": glare.percent,
        "unsharpMask": list(params.scanner.unsharp_mask),
        # Summe aus Gaußkurven, die eine exponentielle Verteilung nachbildet:
        # [Gewicht, Sigma im Verhältnis zur Abklinglänge]
        "exponentialFit": _EXPONENTIAL_GAUSSIAN_FITS[3].tolist(),
    })


def export_paper(film: str, paper: str) -> None:
    params = base_params(film, paper)
    profile = params.print
    log_exposure = np.asarray(profile.data.log_exposure)
    curves = apply_print_curves_morph(
        log_exposure,
        profile.data.density_curves_model,
        params.print_render.density_curves_morph,
        profile_type=profile.info.type,
    )

    illuminant = standard_illuminant(profile.info.viewing_illuminant)
    cmfs = np.asarray(STANDARD_OBSERVER_CMFS[:])
    xyz_white = illuminant @ cmfs / np.sum(illuminant * cmfs[:, 1])
    white = colour.XYZ_to_xy(xyz_white)
    to_output = {
        key: colour.XYZ_to_RGB(np.eye(3), colour.RGB_COLOURSPACES[name], illuminant=white).T.tolist()
        for key, name in OUTPUT_SPACES.items()
    }

    write_json(OUT / "paper" / f"{paper}.json", {
        "stock": paper,
        "name": profile.info.name,
        "logExposure": [float(log_exposure[0]), float(log_exposure[-1])],
        "sensitivity": np.nan_to_num(10 ** profile.data.log_sensitivity).tolist(),
        "densityCurves": clean(curves),
        "channelDensity": clean(profile.data.channel_density),
        "baseDensity": clean(profile.data.base_density),
        "viewingIlluminant": np.asarray(illuminant).tolist(),
        "xyzToOutput": to_output,
    })


def export_common() -> None:
    outputs = {}
    for key, name in OUTPUT_SPACES.items():
        space = colour.RGB_COLOURSPACES[name]
        white = np.asarray(space.whitepoint)
        lightness, hue, table = gamut._get_output_c_max_table("cam16ucs", name)
        write_f32(OUT / f"cmax-{key}.f32", table)
        outputs[key] = {
            "rgbToXyz": colour.RGB_to_XYZ(np.eye(3), space, illuminant=white).T.tolist(),
            "xyzToRgb": colour.XYZ_to_RGB(np.eye(3), space, illuminant=white).T.tolist(),
            "whiteXyz": gamut._output_cs_whitepoint_xyz(name).tolist(),
            "whiteJp": gamut._cam16ucs_white_Jp(name),
            "lightnessGrid": [float(lightness[0]), float(lightness[-1]), len(lightness)],
            "hueCount": len(hue),
        }

    spec = base_params(*STOCKS[0]).io.output_gamut_compress
    assert spec.algorithm == "cam16ucs"
    write_json(OUT / "common.json", {
        "cmfs": np.asarray(STANDARD_OBSERVER_CMFS[:]).tolist(),
        "enlargerIlluminant": np.asarray(standard_illuminant("TH-KG3")).tolist(),
        "dichroicFilters": np.asarray(custom_dichroic_filters.filters).tolist(),
        "gamut": {"knee": list(spec.knee), "lightness": list(spec.lightness_compression)},
        "adaptingLuminance": gamut._CAM16UCS_L_A,
        "backgroundLuminance": gamut._CAM16UCS_Y_B,
        "output": outputs,
    })


def main() -> None:
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    export_common()
    for film, paper in STOCKS:
        export_film(film, paper)
        export_paper(film, paper)
    shutil.copy(ROOT / "SPEKTRAFILM_LICENSE.txt", OUT / "SPEKTRAFILM_LICENSE.txt")
    shutil.copy(Path(__file__).parent / "CHANGELOG.txt", OUT / "CHANGELOG.txt")


if __name__ == "__main__":
    main()
