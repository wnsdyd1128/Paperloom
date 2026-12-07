"""설치 계약: 압축본(ops/bundle/build.py)이 잠금 파일·Docker 이미지·실행기·CI·README와 맞아야 한다 (2026-10-29, 리눅스·macOS 2026-12-07).

압축본은 잠금 파일(requirements.lock)의 wheel을 그대로 넣으므로 모든 대상의 Python이 그 잠금을 만든 Python과 같은 판(3.13)이어야 한다.
Paperloom.cmd는 cmd가 바르게 읽도록 ASCII·CRLF로 쓰고, 리눅스·macOS의 실행 스크립트는 환경변수로 압축본의 Python을 격리한다.
리눅스·macOS 압축본은 실행 권한과 Python의 심볼릭 링크를 지키도록 tar.gz로 묶는다.
"""

import importlib.util
import io
import os
import re
import tarfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
POSIX_ONLY = pytest.mark.skipif(os.name == "nt", reason="실행 권한·심볼릭 링크는 리눅스·macOS 파일 시스템에서 만든다(CI 백엔드 시험)")


def build_script():
    spec = importlib.util.spec_from_file_location("bundle_build", REPO_ROOT / "ops" / "bundle" / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_bundle_python_is_the_python_of_the_locks_and_the_image():
    build = build_script()
    for lock in ("requirements.lock", "requirements-dev.lock"):
        text = (REPO_ROOT / "backend" / lock).read_text(encoding="utf-8")
        assert re.search(r"pip-compile with Python (\d+\.\d+)", text).group(1) == build.PYTHON_MINOR, lock
    dockerfile = (REPO_ROOT / "ops" / "compose" / "Dockerfile").read_text(encoding="utf-8")
    assert re.search(r"^FROM python:(\d+\.\d+)-slim", dockerfile, re.MULTILINE).group(1) == build.PYTHON_MINOR
    assert build.PYTHON_URL.startswith("https://api.nuget.org/") and re.fullmatch(r"[0-9a-f]{64}", build.PYTHON_SHA256)
    for target in build.TARGETS.values():
        assert build.PYTHON_VERSION in target.python_url, target.name
        assert re.fullmatch(r"[0-9a-f]{64}", target.python_sha256), target.name
        assert target.windows or target.python_url.startswith("https://github.com/astral-sh/python-build-standalone/"), target.name
    assert len({target.python_sha256 for target in build.TARGETS.values()}) == len(build.TARGETS)  # 옮겨 적다 겹치지 않았다


def test_the_launcher_script_is_ascii_crlf_and_starts_the_launcher_with_the_bundle_config():
    launcher = build_script().LAUNCHER
    launcher.encode("ascii")
    assert "\n" not in launcher.replace("\r\n", "")
    assert '-m paperloom.launcher --config "%~dp0config\\paperloom.yaml"' in launcher
    assert importlib.util.find_spec("paperloom.launcher") is not None


def test_the_posix_launcher_runs_the_bundle_python_isolated_with_the_bundle_config():
    launcher = build_script().POSIX_LAUNCHER
    launcher.encode("ascii")
    assert launcher.startswith("#!/bin/sh\n") and "\r" not in launcher
    assert "unset PYTHONPATH PYTHONHOME" in launcher
    assert "export PYTHONNOUSERSITE=1 PYTHONSAFEPATH=1" in launcher
    assert 'exec "$here/python/bin/python3" -m paperloom.launcher --config "$here/config/paperloom.yaml" "$@"' in launcher


@pytest.mark.parametrize(
    ("system", "machine", "name"),
    [("win32", "AMD64", "windows-x64"), ("linux", "x86_64", "linux-x64"), ("linux", "aarch64", "linux-arm64"), ("darwin", "arm64", "macos-arm64")],
)
def test_the_target_follows_the_os_and_the_cpu(system, machine, name):
    assert build_script().target_for(system, machine).name == name


def test_intel_macs_have_no_bundle():
    with pytest.raises(SystemExit):
        build_script().target_for("darwin", "x86_64")


def test_ci_builds_and_the_readme_links_every_bundle():
    build = build_script()
    ci = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert set(re.findall(r"^\s+- target: (\S+)$", ci, re.MULTILINE)) == set(build.TARGETS)
    readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
    for target in build.TARGETS.values():
        assert f"releases/latest/download/{target.archive}" in readme, target.archive


@POSIX_ONLY
def test_the_tar_archive_keeps_executable_bits_and_symlinks_without_the_builder(tmp_path):
    root = tmp_path / "Paperloom"
    (root / "python" / "bin").mkdir(parents=True)
    executable = root / "python" / "bin" / "python3.13"
    executable.write_text("#!/bin/sh\n", encoding="utf-8")
    executable.chmod(0o755)
    (root / "python" / "bin" / "python3").symlink_to("python3.13")
    build_script().archive(root, tmp_path / "Paperloom-linux-x64.tar.gz")
    with tarfile.open(tmp_path / "Paperloom-linux-x64.tar.gz") as bundle:
        member = bundle.getmember("Paperloom/python/bin/python3.13")
        link = bundle.getmember("Paperloom/python/bin/python3")
    assert member.mode & 0o111 and (member.uid, member.uname) == (0, "")
    assert link.issym() and link.linkname == "python3.13"


@POSIX_ONLY
def test_the_standalone_python_is_unpacked_without_pip_and_headers(tmp_path):
    package = tmp_path / "python.tar.gz"
    with tarfile.open(package, "w:gz") as archive:
        for name in ("python/bin/python3.13", "python/bin/pip3", "python/include/python3.13/Python.h",
                     "python/lib/python3.13/os.py", "python/lib/python3.13/site-packages/pip/__init__.py"):
            member = tarfile.TarInfo(name)
            member.mode = 0o755
            archive.addfile(member, io.BytesIO(b""))
        link = tarfile.TarInfo("python/bin/python3")
        link.type, link.linkname = tarfile.SYMTYPE, "python3.13"
        archive.addfile(link)
    build_script().unpack_standalone(package, tmp_path / "Paperloom")
    python = tmp_path / "Paperloom" / "python"
    assert sorted(path.relative_to(python).as_posix() for path in python.rglob("*") if not path.is_dir()) == [
        "bin/python3", "bin/python3.13", "lib/python3.13/os.py",
    ]
    assert (python / "bin" / "python3").is_symlink() and os.access(python / "bin" / "python3.13", os.X_OK)
