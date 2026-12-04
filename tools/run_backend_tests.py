"""Run isolated backend regressions; refuse remotely hosted/database targets."""
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
LEGACY_HTTP = {"test_amperaa_api.py", "test_core.py", "test_v3_i18n_analytics.py", "test_v3_phases.py", "test_v3_retest_iter5.py"}


def main():
    uri = urlsplit(os.environ.get("MONGO_URL", ""))
    if (os.environ.get("ENVIRONMENT") != "development" or os.environ.get("DEPLOYMENT_TARGET") != "local"
            or os.environ.get("RUN_REVIEW_DB_TESTS") != "1" or uri.scheme != "mongodb"
            or uri.hostname not in ("127.0.0.1", "localhost") or not os.environ.get("DB_NAME", "").startswith("unused_")):
        raise SystemExit("Tests require explicit local development mode, RUN_REVIEW_DB_TESTS=1, loopback MongoDB and an unused_* DB_NAME")
    files = sorted(path for path in (ROOT / "backend/tests").glob("test_*.py") if path.name not in LEGACY_HTTP)
    for path in files:
        if "import requests" in path.read_text(encoding="utf-8-sig"):
            raise SystemExit("A new shared-HTTP suite needs explicit isolated test configuration: " + path.name)
    print(f"Running {len(files)} isolated modules; five historical shared-HTTP modules excluded", flush=True)
    return subprocess.call([sys.executable, "-m", "pytest", *[str(path) for path in files], "-q", *sys.argv[1:]], cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
