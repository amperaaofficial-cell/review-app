"""Build a source ZIP from Git-visible files, excluding private/local artifacts.

Run `python tools/package_source.py` for a manifest check, or add
`--output .cache/release-source.zip`. Does not modify local environment files.
"""
import argparse
from pathlib import Path, PurePosixPath
import re
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED = {".git", ".cache", ".venv", "venv", "node_modules", "__pycache__", "build", "build-vite",
            "dist", "coverage", ".local-backups", ".local-migrations", "memory", ".screenshots", "test_reports"}


def allowed(name):
    path = PurePosixPath(name)
    if any(part in EXCLUDED or part.startswith((".cache", ".local-")) for part in path.parts):
        return False
    lower = path.name.lower()
    if lower in (".env.example", ".env.staging.example", ".env.production.example"):
        return True
    return not (lower == ".env" or lower.startswith(".env.") or lower.endswith((".env", ".pem", ".key", ".pyc", ".zip", ".tar", ".gz", ".log"))
                or "credentials" in lower or "token.json" in lower)


def private_values(root=ROOT):
    # Compare in memory; never emit values, matching lines, or environment files.
    values = set()
    for folder in (root, root / "backend", root / "frontend"):
        for env in folder.glob(".env*"):
            if env.name in (".env.example", ".env.staging.example", ".env.production.example") or not env.is_file():
                continue
            for line in env.read_text(encoding="utf-8-sig").splitlines():
                key, sep, value = line.partition("=")
                if sep and re.search(r"SECRET|PASSWORD|TOKEN|API_KEY|ACCESS_KEY|MONGO_URL|DATABASE_URL", key, re.I):
                    value = value.strip().strip("\"'")
                    if len(value) >= 8:
                        values.add(value.encode())
    return values


def source_files(root=ROOT):
    names = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=root).decode().split("\0")
    return sorted({name for name in names if name and allowed(name) and (root / name).is_file()})


def package(output=None, root=ROOT):
    files = source_files(root)
    secrets = private_values(root)
    for name in files:
        source = root / name
        if source.is_symlink() or not source.resolve().is_relative_to(root.resolve()):
            raise ValueError("Source package contains an unsupported link")
        content = source.read_bytes()
        if any(value in content for value in secrets):
            raise ValueError(f"Private environment value detected in source file: {name}")
    if output:
        target = Path(output).resolve()
        if not target.is_relative_to(root.resolve()) or target.suffix != ".zip":
            raise ValueError("Output must be a ZIP inside the repository")
        if target.relative_to(root.resolve()).as_posix() in files:
            raise ValueError("Output cannot overwrite a source file")
        target.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name in files:
                archive.write(root / name, name)
    return len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output")
    args = parser.parse_args()
    try:
        print(f"Source package verified: {package(args.output)} files; private environment and local artifacts excluded")
    except ValueError as error:
        raise SystemExit(str(error)) from None
