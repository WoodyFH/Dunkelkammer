"""Schwarz-Weiß-Filme und der Printfilm 2302 für die App.

Die App rechnet mit drei Farbschichten. Ein Schwarz-Weiß-Film wird als drei
gleiche Schichten abgelegt, deren Silber zusammen die Dichte ergibt. Quellen:

- reference/bw/*.json: aus den Datenblättern der Hersteller digitalisiert
  (Näherung), die Adresse steht in jeder Datei.
- reference/bw/spektrafilm/: Double-X und 2302 aus dem Zweig "dev" von
  spektrafilm (CC BY-SA 4.0).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from spektrafilm.runtime.params_builder import _HALATION_PRESETS
from spektrafilm.runtime.pipeline import SimulationPipeline
from spektrafilm.utils.fast_gaussian_filter import _EXPONENTIAL_GAUSSIAN_FITS

import export_data as base

SOURCE = Path(__file__).parent / "bw"
PAPER = "kodak_2302"
PHOTO_PAPER = "ilford_multigrade"
NORMAL = 2  # Spalte der normalen Entwicklungszeit in den Profilen von spektrafilm
FOG = 0.03  # Grundschleier des Korns, wie bei den Farbfilmen
UNIFORMITY = 0.98
LAYER_SCALE = np.array([2.0, 1.0, 0.5])  # Kristallgröße je Teilschicht
APERTURE_UM2 = np.pi * 24.0**2  # Messblende der Körnigkeit, 48 µm


def load(name: str) -> dict:
    return json.loads((SOURCE / name).read_text(encoding="utf-8"))


def column(values, index: int) -> np.ndarray:
    return np.array([[row[index]] for row in values], dtype=float)[:, 0]


def three(values: np.ndarray) -> list:
    return base.clean(np.repeat(np.asarray(values, dtype=float)[:, None], 3, axis=1))


def layers_of(curve: np.ndarray, doublex: dict) -> np.ndarray:
    """Dichte auf drei Teilschichten verteilt, im Verhältnis wie bei Double-X."""
    data = doublex["data"]
    layers = np.nan_to_num(np.array(data["density_curves_layers"], dtype=float)[:, :, NORMAL])
    total = layers.sum(axis=1)
    reference = np.nan_to_num(column(data["density_curves"], NORMAL))
    level = reference / reference.max()
    share = layers / np.maximum(total, 1e-6)[:, None]
    order = np.argsort(level)
    at = curve / curve.max()
    fractions = np.stack(
        [np.interp(at, level[order], share[order, k]) for k in range(3)], axis=1
    )
    fractions /= np.maximum(fractions.sum(axis=1), 1e-6)[:, None]
    return curve[:, None] * fractions


def particle_area(curve: np.ndarray, layers: np.ndarray, rms: float) -> float:
    """Kristallfläche, mit der das Modell bei Dichte 1,0 die Körnigkeit des
    Datenblatts trifft (Poisson je Teilschicht, 48-µm-Blende)."""
    peak = layers.max(axis=0)
    fraction = peak / peak.sum()
    fog = fraction * FOG
    top = peak + fog
    at = np.array([np.interp(1.0, curve, layers[:, k]) for k in range(3)])
    probability = (at + fog) / top
    saturation = 1 - probability * UNIFORMITY
    variance = np.sum(top**2 * probability * saturation * LAYER_SCALE / (APERTURE_UM2 * fraction))
    return float((rms / 1000) ** 2 / variance)


def curve_set(curve: np.ndarray, doublex: dict) -> dict:
    layers = layers_of(curve, doublex)
    return {
        "densityCurves": three(curve),
        "densityCurvesNormalized": three(curve),
        "densityCurvesBeforeCouplers": three(curve),
        # [Stützstelle][Teilschicht][Farbschicht]
        "densityCurvesLayers": np.repeat(layers[:, :, None], 3, axis=2).tolist(),
    }


def films(doublex: dict):
    """Alle Schwarz-Weiß-Filme in gleicher Form."""
    data = doublex["data"]
    yield "bw_doublex", {
        "name": doublex["info"]["name"], "use": "cine", "rms": 14,
        "base": column(data["base_density"], NORMAL),
        "sensitivity": 10 ** np.array(data["log_sensitivity"], dtype=float)[:, 0],
        "development": {
            stop: np.nan_to_num(column(data["density_curves"], NORMAL + stop)) for stop in (-1, 0, 1, 2)
        },
    }
    for path in sorted(SOURCE.glob("bw_*.json")):
        film = load(path.name)
        yield path.stem, {
            "name": film["name"], "use": "still", "rms": film["rms"],
            "base": np.full(81, film["base"]),
            "sensitivity": 10 ** np.array(
                [np.nan if v is None else v for v in film["logSensitivity"]], dtype=float
            ),
            "development": {int(k): np.array(v) for k, v in film["development"].items()},
        }


def export() -> list[str]:
    doublex = load("spektrafilm/kodak_doublex.json")
    log_exposure = np.asarray(doublex["data"]["log_exposure"], dtype=float)
    # Ein Tageslicht-Kinofilm liefert Referenzlicht (D55) und übrige Kennwerte.
    params = base.base_params("kodak_vision3_250d", "kodak_2383")
    pipeline = SimulationPipeline(params)
    white = base._illuminant_to_xy("D55")
    from_input = base.colour.RGB_to_XYZ(
        np.eye(3), base.colour.RGB_COLOURSPACES[base.INPUT_SPACE],
        illuminant=white, chromatic_adaptation_transform="CAT16",
    ).T
    illuminant, to_output = base.viewing(params.film)
    halation = params.film_render.halation
    grain = params.film_render.grain
    even = lambda values: [float(np.mean(values))] * 3  # alle Kanäle gleich, sonst Farbsäume

    names = []
    # Der absolute Pegel zählt: Mittelgrau soll den Film mit 1 belichten. Die
    # digitalisierten Kurven sind nur relativ, sie werden unter D55 auf den
    # gemessenen Double-X geeicht.
    light = np.asarray(base.standard_illuminant("D55"))
    response = lambda s: float(np.sum(np.nan_to_num(s) * light))
    reference = response(10 ** np.array(doublex["data"]["log_sensitivity"], dtype=float)[:, 0])
    for stock, film in films(doublex):
        names.append(stock)
        level = film["sensitivity"] * reference / response(film["sensitivity"])
        sensitivity = np.nan_to_num(np.repeat(level[:, None], 3, axis=1))
        tc_lut = pipeline._lut_service.get_filming_tc_lut(sensitivity)
        base.write_f16(base.OUT / "film" / f"{stock}.tc.f16", tc_lut)
        normal = film["development"][0]
        layers = layers_of(normal, doublex)
        presets = {}
        for name in ("strong", "weak", "no"):
            preset = _HALATION_PRESETS[(film["use"], name)]
            presets[name] = {"strength": even(preset["strength"]), "firstSigmaUm": even(preset["sigma_h"])}
        base.write_json(base.OUT / "film" / f"{stock}.json", {
            "stock": stock,
            "name": film["name"],
            "type": "negative",
            "bw": True,
            "printStock": PAPER,
            "lutSize": tc_lut.shape[0],
            "inputToXyz": from_input.tolist(),
            "logExposure": [float(log_exposure[0]), float(log_exposure[-1])],
            **curve_set(normal, doublex),
            # Echte Entwicklungszeiten für Push und Pull.
            "development": {
                str(stop): curve_set(curve, doublex)
                for stop, curve in film["development"].items() if stop != 0
            },
            "couplerMatrix": np.zeros((3, 3)).tolist(),
            "channelDensity": np.full((81, 3), 1 / 3).tolist(),
            "baseDensity": base.clean(film["base"]),
            "neutralFilters": {PAPER: [0.0, 0.0, 0.0], PHOTO_PAPER: [0.0, 0.0, 0.0]},
            "viewingIlluminant": illuminant.tolist(),
            "xyzToOutput": to_output,
            "antihalation": "strong",
            "halation": {
                "presets": presets,
                "bounces": halation.halation_n_bounces,
                "bounceDecay": halation.halation_bounce_decay,
                "scatterCoreUm": even(halation.scatter_core_um),
                "scatterTailUm": even(halation.scatter_tail_um),
                "scatterTailWeight": even(halation.scatter_tail_weight),
                "boostRange": halation.boost_range,
                "protectEv": halation.protect_ev,
            },
            "couplerDiffusion": {"sizeUm": 0, "tailUm": 0, "tailWeight": 0},
            "grain": {
                "particleAreaUm2": particle_area(normal, layers, film["rms"]),
                "particleScale": [1.0, 1.0, 1.0],
                "particleScaleLayers": LAYER_SCALE.tolist(),
                "densityMin": [FOG] * 3,
                "uniformity": [UNIFORMITY] * 3,
                "blurPixels": grain.blur,
                "blurDyeClouds": grain.blur_dye_clouds_um,
            },
            "glarePercent": params.print_render.glare.percent,
            "unsharpMask": list(params.scanner.unsharp_mask),
            "exponentialFit": _EXPONENTIAL_GAUSSIAN_FITS[3].tolist(),
        })
        area = particle_area(normal, layers, film["rms"])
        print(f"{stock:16s} RMS {film['rms']:5.1f} Kristallfläche {area:.3f} µm²")
    export_paper()
    return names


def export_paper() -> None:
    profile = load(f"spektrafilm/{PAPER}.json")
    data = profile["data"]
    log_exposure = np.asarray(data["log_exposure"], dtype=float)
    curve = np.nan_to_num(column(data["density_curves"], NORMAL))
    write_paper(PAPER, profile["info"]["name"], profile, log_exposure, curve,
                column(data["base_density"], NORMAL))
    # Fotopapier: die Kurve aus dem Datenblatt (Näherung). Die Empfindlichkeit
    # stammt vom 2302, bei einem neutralen Silbernegativ ändert sie nichts.
    measured = load("paper_multigrade.json")
    density = np.interp(log_exposure, measured["logExposure"], measured["density"])
    write_paper(PHOTO_PAPER, measured["name"], profile, log_exposure, density - density.min(),
                np.full(81, density.min()))


def write_paper(stock, name, profile, log_exposure, curve, base_density) -> None:
    data = profile["data"]
    # Mittelgrau soll bei Belichtung 0 auf dem Abzug Mittelgrau sein (18,4 %).
    visible = float(np.nanmean(base_density[4:65]))
    at = float(np.interp(-np.log10(0.184) - visible, np.maximum.accumulate(curve), log_exposure))
    illuminant = base.standard_illuminant(profile["info"]["viewing_illuminant"])
    cmfs = np.asarray(base.STANDARD_OBSERVER_CMFS[:])
    xy = base.colour.XYZ_to_xy(illuminant @ cmfs / np.sum(illuminant * cmfs[:, 1]))
    sensitivity = np.nan_to_num(10 ** np.array(data["log_sensitivity"], dtype=float)[:, 0])
    base.write_json(base.OUT / "paper" / f"{stock}.json", {
        "stock": stock,
        "name": name,
        "logExposure": [float(log_exposure[0] - at), float(log_exposure[-1] - at)],
        "sensitivity": np.repeat(sensitivity[:, None], 3, axis=1).tolist(),
        "densityCurves": three(curve),
        "channelDensity": np.full((81, 3), 1 / 3).tolist(),
        "baseDensity": base.clean(base_density),
        "viewingIlluminant": np.asarray(illuminant).tolist(),
        "xyzToOutput": {
            key: base.colour.XYZ_to_RGB(np.eye(3), base.colour.RGB_COLOURSPACES[space], illuminant=xy).T.tolist()
            for key, space in base.OUTPUT_SPACES.items()
        },
    })
