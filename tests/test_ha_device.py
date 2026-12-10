"""A device's maker, model...: a child device's (HA 2026.12) from its parent."""

from types import SimpleNamespace

from custom_components.room_tiles.ha_device import device_attr, parent_id


class _Reg:
    def __init__(self, *devs):
        self.devs = {d.id: d for d in devs}

    def async_get(self, dev_id):
        return self.devs.get(dev_id)


def test_a_child_device_reads_its_parents_maker_and_model():
    hub = SimpleNamespace(id="hub", manufacturer="Jandy", model="iQ20")
    child = SimpleNamespace(id="pump", parent_device_id="hub")  # (no maker of its own)
    reg = _Reg(hub, child)
    assert device_attr(reg, child, "manufacturer") == "Jandy"
    assert device_attr(reg, child, "model") == "iQ20"
    assert device_attr(reg, hub, "model") == "iQ20"
    assert parent_id(child) == "hub" and parent_id(hub) is None


def test_a_missing_parent_or_a_loop_gives_the_default():
    lost = SimpleNamespace(id="a", parent_device_id="gone")
    assert device_attr(_Reg(lost), lost, "model", "") == ""
    x = SimpleNamespace(id="x", parent_device_id="y")
    y = SimpleNamespace(id="y", parent_device_id="x")
    assert device_attr(_Reg(x, y), x, "model") is None
    assert device_attr(_Reg(), None, "model") is None
