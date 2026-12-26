"""One example appliance per brand preset, as its integration lists it in
Home Assistant. Adding a brand: one line here per preset (CONTRIBUTING.md
"Add a brand or model") - test_appliance_detect.py checks that Room Tiles
finds it, test_supported_doc.py that docs/SUPPORTED.md has it.

Only what a finder reads: the platform, the unique id's ending, the
translation key, the device's maker and model. Made-up ids - never a real
serial number.
"""

from custom_components.room_tiles.appliance_detect import Dev, Ent

_HC = "HAID-1-BSH.Common.Status.OperationState"


def _dev(name: str, maker: str, model: str) -> Dev:
    return Dev("dev", name, maker, model)


# preset id -> (its device, its entities)
SAMPLES: dict[str, tuple[Dev, list[Ent]]] = {
    "lg_thinq_washer": (_dev("Washer", "LGE", "WM4000 (DEVICE_WASHER)"), [Ent("sensor.a", "lg_thinq", "1_current_state", "current_state", "dev")]),
    "lg_thinq_dryer": (_dev("Dryer", "LGE", "DLE4000 (DEVICE_DRYER)"), [Ent("sensor.a", "lg_thinq", "1_current_state", "current_state", "dev")]),
    "ge_home_dishwasher": (_dev("Dishwasher", "GE Appliances", "GDT665"), [Ent("sensor.a", "ge_home", "1_dishwasher_cycle_state", None, "dev")]),
    "fp_dishdrawer": (_dev("Drawer", "Fisher & Paykel", "DD60"), [Ent("sensor.a", "ge_home", "1_dishwasher_cycle_state", None, "dev")]),
    "ge_home_washer": (
        _dev("Washer", "GE Appliances", "GFW850"),
        [Ent("sensor.a", "ge_home", "1_laundry_machine_state", None, "dev"), Ent("sensor.b", "ge_home", "1_laundry_washer_soil_level", None, "dev")],
    ),
    "ge_home_dryer": (
        _dev("Dryer", "GE Appliances", "GFD85"),
        [Ent("sensor.a", "ge_home", "1_laundry_machine_state", None, "dev"), Ent("sensor.b", "ge_home", "1_laundry_dryer_dryness_level", None, "dev")],
    ),
    "smartthings_washer": (_dev("Washer", "Samsung", "WF45"), [Ent("sensor.a", "smartthings", "1", "washer_job_state", "dev")]),
    "smartthings_dryer": (_dev("Dryer", "Samsung", "DVE45"), [Ent("sensor.a", "smartthings", "1", "dryer_job_state", "dev")]),
    "smartthings_dishwasher": (_dev("Dishwasher", "Samsung", "DW80"), [Ent("sensor.a", "smartthings", "1", "dishwasher_job_state", "dev")]),
    "whirlpool_washer": (_dev("Washer", "Whirlpool", "WTW8127"), [Ent("sensor.a", "whirlpool", "1", "washer_state", "dev")]),
    "whirlpool_dryer": (_dev("Dryer", "Whirlpool", "WED8127"), [Ent("sensor.a", "whirlpool", "1", "dryer_state", "dev")]),
    "home_connect_washer": (
        _dev("Machine", "BOSCH", "WAW285"),
        [Ent("sensor.a", "home_connect", _HC, None, "dev"), Ent("select.b", "home_connect", "HAID-1-LaundryCare.Washer.Option.Temperature", None, "dev")],
    ),
    "home_connect_dryer": (
        _dev("Machine", "BOSCH", "WTG865"),
        [Ent("sensor.a", "home_connect", _HC, None, "dev"), Ent("select.b", "home_connect", "HAID-1-LaundryCare.Dryer.Option.DryingTarget", None, "dev")],
    ),
    "home_connect_dishwasher": (
        _dev("Machine", "BOSCH", "SHX88"),
        [Ent("sensor.a", "home_connect", _HC, None, "dev"), Ent("switch.b", "home_connect", "HAID-1-Dishcare.Dishwasher.Option.ExtraDry", None, "dev")],
    ),
    "miele_washer": (_dev("Machine", "Miele", "Washing machine"), [Ent("sensor.a", "miele", "1-state_status", "status", "dev")]),
    "miele_dryer": (_dev("Machine", "Miele", "Tumble dryer"), [Ent("sensor.a", "miele", "1-state_status", "status", "dev")]),
    "miele_dishwasher": (_dev("Machine", "Miele", "Dishwasher"), [Ent("sensor.a", "miele", "1-state_status", "status", "dev")]),
    "matter_washer": (
        _dev("Laundry", "Acme", "A-1"),
        [Ent("sensor.a", "matter", "1-1-OperationalState-96-4", "operational_state", "dev"), Ent("select.b", "matter", "1-1-Spin-83-1", "laundry_washer_spin_speed", "dev")],
    ),
    "matter_dryer": (_dev("Dryer", "Acme", "A-2"), [Ent("sensor.a", "matter", "1-1-OperationalState-96-4", "operational_state", "dev")]),
    "matter_dishwasher": (
        _dev("Kitchen", "Acme", "A-3"),
        [Ent("sensor.a", "matter", "1-1-OperationalState-96-4", "operational_state", "dev"), Ent("select.b", "matter", "1-1-MatterDishwasherMode-89-1", "mode", "dev")],
    ),
}
