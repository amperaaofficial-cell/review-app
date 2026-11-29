"""Operational ordering pauses, independent of feature entitlements and QR routing."""

def service_flags(store):
    features = store.get("features") or {}
    locks = store.get("action_permissions") or {}
    accepting = store.get("ordering_enabled", True) is not False
    return {
        kind: bool(accepting and features.get("menu_catalog") and features.get(feature)
                   and locks.get(module, {}).get("create") is not False)
        for kind, feature, module in (("order", "ordering", "orders"), ("room", "room_bookings", "room_bookings"))
    }
