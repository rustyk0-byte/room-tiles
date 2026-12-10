"""A device's details from HA's device registry.

A child device (HA 2026.12) has no maker, model, versions, serial number or
connections of its own - its parent device has them. Reading them off a
child is deprecated (gone in HA 2027.9), so they're read here: the device's
own, or its parent's for a child.
"""

from __future__ import annotations

from typing import Any


def parent_id(dev: Any) -> str | None:
    """The parent device's id of a child device; None for any other."""
    return getattr(dev, "parent_device_id", None) or None


def device_attr(reg: Any, dev: Any, name: str, default: Any = None) -> Any:
    """`name` (manufacturer, model, sw_version...) of `dev` - a child
    device's from its parent (up the chain)."""
    seen: set[str] = set()
    while dev is not None:
        parent = parent_id(dev)
        if parent is None:
            return getattr(dev, name, default)
        if parent in seen:
            return default
        seen.add(parent)
        dev = reg.async_get(parent)
    return default
