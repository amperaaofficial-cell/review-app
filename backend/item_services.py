"""Resolve service types for current and legacy catalog items."""
import re


def item_service_kind(item):
    # Explicit choices always win, including display-only items.
    if item.get("service_kind"):
        return item["service_kind"]
    # Older room records predate service_kind. Require both a room name and
    # a nightly duration so ordinary food and service items remain unchanged.
    if (re.search(r"\b(room|suite)\b", item.get("name") or "", re.IGNORECASE)
            and re.fullmatch(r"\s*\d+\s+nights?\s*", item.get("duration") or "", re.IGNORECASE)):
        return "room"
    return "menu"
