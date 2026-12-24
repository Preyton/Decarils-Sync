#!/usr/bin/env python3
"""Собирает YouTrack-приложение из строго определённого набора файлов."""
from pathlib import Path
import argparse
import hashlib
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
FILES = (
    "manifest.json", "settings.json", "entity-extensions.json", "icon.svg",
    "repos.js", "github.js", "merge.js", "mapping.js", "sync.js", "check.js", "source.js", "journal.js", "state.js",
    "widgets/mapping/index.html",
)
LICENSE_FILES = ("LICENSE", "NOTICE")


def inspect_sources():
    """Проверяем, что ZIP не захватит новые файлы, настройки или секреты."""
    actual = {p.relative_to(APP).as_posix() for p in APP.rglob("*") if p.is_file()}
    if actual != set(FILES):
        raise SystemExit(f"Непредусмотренный состав app/: {actual ^ set(FILES)}")
    selected = {name: APP / name for name in FILES}
    selected.update({name: ROOT / name for name in LICENSE_FILES})
    if any(p.is_symlink() or not p.is_file() for p in selected.values()):
        raise SystemExit("Отсутствует файл или обнаружена символическая ссылка")
    manifest = json.loads(selected["manifest.json"].read_text("utf-8"))
    settings = json.loads(selected["settings.json"].read_text("utf-8"))
    config = settings["properties"]
    assert manifest["name"] == "decarils-sync"
    assert manifest["version"] == json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    assert manifest["icon"] in selected
    for widget in manifest["widgets"]:
        assert "widgets/" + widget["indexPath"] in selected
    for name in ("enabled", "syncText", "syncState", "autoLink"):
        assert config[name]["default"] is False
    assert config["githubToken"]["format"] == "secret"
    assert config["youTrackReadToken"]["format"] == config["sharedGithubToken"]["format"] == "secret"
    assert all(v["x-scope"] == ("GLOBAL" if k in ("autoLink", "youTrackReadToken", "sharedGithubToken", "sharedGithubRepositories") else "PROJECT") for k,v in config.items())
    assert all("default" not in config[name] for name in ("githubToken", "youTrackReadToken", "sharedGithubToken", "writerGroup", "repository"))
    return manifest["version"], selected


def verify_archive(path, selected):
    """Перечисление и побайтовое сравнение распакованного содержимого."""
    with zipfile.ZipFile(path, "r") as archive:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted(selected)
        assert all(archive.read(name) == source.read_bytes() for name, source in selected.items())
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    checksum = path.with_suffix(".zip.sha256")
    assert checksum.read_text("ascii") == f"{digest}  {path.name}\n"
    print(f"ZIP: {path.name}; {len(selected)} файлов; SHA-256 {digest}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="только проверить готовый ZIP и SHA-256")
    args = parser.parse_args()
    version, selected = inspect_sources()
    path = ROOT / "dist" / f"Decarils-Sync-{version}.zip"
    if not args.check:
        path.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name in sorted(selected):
                info = zipfile.ZipInfo(name, date_time=(2026, 12, 24, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, selected[name].read_bytes())
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        path.with_suffix(".zip.sha256").write_text(f"{digest}  {path.name}\n", encoding="ascii")
    verify_archive(path, selected)


if __name__ == "__main__":
    main()
