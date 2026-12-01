"""Canonical topic keys for comparisons only; stored tags stay untouched."""
import re


_TOPIC_SEPARATORS = r"[\s-]+"


def normalize_topic(value):
    if not isinstance(value, str):
        return ""
    return re.sub(_TOPIC_SEPARATORS, "_", value.strip().lower())


def normalized_topic_expression(value):
    """MongoDB equivalent of normalize_topic, including invalid-value handling."""
    text = {"$toLower": {"$trim": {"input": {"$cond": [
        {"$eq": [{"$type": value}, "string"]}, value, ""]}}}}
    return {"$reduce": {
        "input": {"$regexFindAll": {"input": text, "regex": r"[\s-]+|[^\s-]+"}},
        "initialValue": "",
        "in": {"$concat": ["$$value", {"$cond": [
            {"$regexMatch": {"input": "$$this.match", "regex": _TOPIC_SEPARATORS}},
            "_", "$$this.match"]}]},
    }}
