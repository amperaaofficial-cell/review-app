"""Private files stay local; archives reject copied environment secrets."""
import importlib.util
from pathlib import Path
from unittest.mock import patch
import zipfile

import pytest

spec = importlib.util.spec_from_file_location("package_source", Path(__file__).resolve().parents[2] / "tools" / "package_source.py")
packaging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packaging)


@pytest.mark.parametrize("path", ["backend/.env", "frontend/.env.production", "backend/private.env", ".cache - Copy/secrets.txt", ".local-migrations - Copy/data.json", "frontend/build/main.js", "backend/.venv/config", "credentials.json", "private.key"])
def test_private_and_generated_files_are_never_packaged(path):
    assert not packaging.allowed(path)


def test_archive_preserves_examples_and_rejects_copied_secret(tmp_path):
    (tmp_path / "backend").mkdir()
    secret = "Synthetic-private-value-for-packaging-test-only"
    (tmp_path / "backend/.env").write_text("JWT_SECRET=" + secret)
    (tmp_path / "backend/.env.example").write_text("JWT_SECRET=REPLACE_WITH_RANDOM_SECRET")
    (tmp_path / "app.py").write_text("safe = True")
    files = ["app.py", "backend/.env.example"]
    assert packaging.allowed("backend/.env.example")
    with patch.object(packaging, "source_files", return_value=files):
        assert packaging.package(tmp_path / "safe.zip", root=tmp_path) == 2
        with zipfile.ZipFile(tmp_path / "safe.zip") as archive:
            assert sorted(archive.namelist()) == sorted(files)
            assert all(secret.encode() not in archive.read(name) for name in archive.namelist())
        (tmp_path / "app.py").write_text("copied_value = " + repr(secret))
        with pytest.raises(ValueError, match="Private environment value detected"):
            packaging.package(tmp_path / "unsafe.zip", root=tmp_path)
        assert not (tmp_path / "unsafe.zip").exists()
