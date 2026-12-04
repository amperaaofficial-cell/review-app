"""Validated runtime budgets and safe command timing; never log command bodies."""
import logging
import os
import re
from pymongo.monitoring import CommandListener
from deployment_config import environment, publicly_hosted


def production():
    return environment() == "production" or publicly_hosted()


def integer(name, default, low, high):
    value = int(os.environ.get(name, default))
    if not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}")
    return value


def mongo_options():
    return {"maxPoolSize": integer("MONGO_MAX_POOL_SIZE", 10, 1, 100), "minPoolSize": 0,
        "connectTimeoutMS": integer("MONGO_CONNECT_TIMEOUT_MS", 5000, 100, 60000),
        "serverSelectionTimeoutMS": integer("MONGO_SELECTION_TIMEOUT_MS", 5000, 100, 60000),
        "socketTimeoutMS": integer("MONGO_SOCKET_TIMEOUT_MS", 30000, 1000, 300000),
        "waitQueueTimeoutMS": integer("MONGO_WAIT_QUEUE_TIMEOUT_MS", 5000, 100, 60000),
        "event_listeners": [SafeCommandTiming()]}


class SafeCommandTiming(CommandListener):
    def started(self, event):
        pass

    def succeeded(self, event):
        duration = event.duration_micros / 1000
        if duration >= float(os.environ.get("MONGO_SLOW_COMMAND_MS", "250")):
            logging.getLogger("database.timing").info("command=%s duration_ms=%.2f", event.command_name, duration)

    def failed(self, event):
        logging.getLogger("database.timing").warning("command=%s failed duration_ms=%.2f", event.command_name, event.duration_micros / 1000)


class SafeAccessLog(logging.Filter):
    """Uvicorn logs its URL argument verbatim, including capability credentials."""
    def filter(self, record):
        if isinstance(record.args, tuple) and len(record.args) == 5:
            args = list(record.args)
            # OAuth codes, reset links and feedback capabilities may be queries.
            path = str(args[2]).partition("?")[0]
            path = re.sub(r"(/service-receipts/)[^/]+", r"\1[redacted]", path)
            args[2] = path
            record.args = tuple(args)
        return True


def configure_safe_logging():
    access = logging.getLogger("uvicorn.access")
    if not any(isinstance(item, SafeAccessLog) for item in access.filters):
        access.addFilter(SafeAccessLog())
    # Outbound request URLs can contain provider authorization codes. Application
    # diagnostics emit fixed messages and command durations instead.
    logging.getLogger("httpx").setLevel(logging.WARNING)
