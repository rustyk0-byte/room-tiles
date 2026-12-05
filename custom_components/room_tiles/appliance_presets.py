"""Brand presets for appliance profiles: appliance_presets.json (shared with
the apps - each brand's notes are there; the fields are appliance.Preset's).
Adding a brand = a preset there + its finder in appliance_detect.py + its row
in docs/SUPPORTED.md (keep that page in step: status, tested models, its
column in the features-by-model table).
"""

from __future__ import annotations

from typing import Any

from .appliance import SHARED, Preset

# fields that are sets of raw states (lists in the file)
_SETS = ("off", "paused", "error", "no_time", "hold", "running")


def _preset(d: dict[str, Any]) -> Preset:
    d = {**SHARED["defaults"], **d}
    return Preset(
        **{k: frozenset(v) if k in _SETS else tuple(v) if k == "confirmed_models" else v for k, v in d.items()},
    )


PRESETS: dict[str, Preset] = {p.id: p for p in (_preset(d) for g in SHARED["groups"] for d in g["presets"])}
