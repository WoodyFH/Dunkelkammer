"""Radiale Profile und Streuanteile der Diffusionsfilter aus spektrafilm, für die Tests."""
import json
import sys
from pathlib import Path

import numpy as np
from spektrafilm.model.diffusion import (
    DIFFUSION_FILTER_FAMILIES,
    _strength_to_scatter,
    diffusion_filter_radial_profile,
)

radii = [1.0, 5.0, 20.0, 50.0, 100.0, 300.0, 1000.0, 3000.0]
cases = []
for family in DIFFUSION_FILTER_FAMILIES:
    for scale, warmth in [(1.0, 0.0), (1.5, 0.5), (0.6, -0.8)]:
        profile = diffusion_filter_radial_profile(
            np.array(radii), family=family, spatial_scale=scale, halo_warmth=warmth
        )
        cases.append(
            {
                "family": family,
                "scale": scale,
                "warmth": warmth,
                "total": profile["total_per_channel"].tolist(),
            }
        )

strengths = [0.0625, 0.125, 0.25, 0.3, 0.5, 1.0, 1.5, 2.0, 3.0]
scatter = {
    family: [_strength_to_scatter(s, family) for s in strengths]
    for family in DIFFUSION_FILTER_FAMILIES
}
out = {"radii": radii, "cases": cases, "strengths": strengths, "scatter": scatter}
target = Path(sys.argv[1])
target.write_text(json.dumps(out), encoding="utf-8")
print("geschrieben:", target, len(cases), "Fälle")
