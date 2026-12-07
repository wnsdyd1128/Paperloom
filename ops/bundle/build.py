"""이 PC의 OS용 Paperloom 압축본을 만든다. Python·의존성·웹·모델을 모두 넣어 사용자는 Claude Code만 준비하면 된다.

실행(저장소 루트, 개발 환경은 README의 개발 절. 웹을 먼저 빌드한다: apps/web에서 npm ci, npm run build):
    Windows: backend\\.venv\\Scripts\\python.exe ops\\bundle\\build.py
    리눅스·macOS: backend/.venv/bin/python ops/bundle/build.py
결과는 dist/Paperloom-<대상>.zip(Windows)·.tar.gz(리눅스·macOS)이고 안에 Paperloom 폴더가 있다. 푼 폴더가 dist/Paperloom에 남는다.
대상(TARGETS): windows-x64, linux-x64·linux-arm64(glibc 2.28 이상), macos-arm64(macOS 14 이상). Intel Mac은 onnxruntime이 wheel을
내지 않아 없다(Docker로 쓴다). CI(.github/workflows/ci.yml)가 대상마다 그 OS의 러너에서 만들어 ops/bundle/smoke.py로 시험하고,
릴리스(release.yml)가 GitHub Release에 붙인다.

- Python: Windows는 Python 재단이 nuget.org에 올리는 64비트 Windows Python(python 패키지). 리눅스·macOS는 python.org가 앱에 넣을
  Python을 내지 않아 python-build-standalone(Astral, uv가 쓰는 빌드)의 install_only_stripped를 쓴다. 판과 sha256을 고정한다.
  C 헤더·링크 라이브러리·pip는 뺀다(실행에 쓰지 않는다).
- 의존성: requirements.lock(Docker 이미지와 같은 잠금)을 --require-hashes로, 대상 플랫폼용 wheel만 받아 넣는다.
- MSVC 런타임(Windows): onnxruntime은 msvcp140.dll·msvcp140_1.dll을 쓰는데 Python에는 vcruntime140*.dll만 있다. VC++ 재배포
  패키지를 깔지 않은 PC에서도 돌도록 Visual Studio의 재배포 폴더(Microsoft.VC14x.CRT)에서 python.exe 옆에 복사한다(앱 폴더 배포).
- 격리: 압축본의 Python이 사용자 PC의 PYTHONPATH·사용자 site-packages를 보지 않게 한다. Windows는 python313._pth(이 파일이
  있으면 Python이 격리 모드로 돈다), 리눅스·macOS는 실행 스크립트가 환경변수로 막는다(POSIX_LAUNCHER). 본문 추출 하위
  프로세스(sys.executable)도 같다.
- 리눅스·macOS는 실행 권한과 Python의 심볼릭 링크(bin/python3 → python3.13)를 지키려고 zip 대신 tar.gz로 묶는다. 그래서 그
  OS에서 만든다(Windows에 풀면 둘 다 사라진다).
- 웹·모델: ops/config/bundle.yaml이 가리키는 자리에 넣는다. 모델은 코드가 고정한 주소·sha256(documents.layout_model·ocr_model)으로 받는다.
- 받은 파일은 dist/cache에 두고 다음 빌드에 다시 쓴다.
"""

import argparse
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from paperloom import __version__
from paperloom.bootstrap.config import load_settings
from paperloom.documents import layout_model, ocr_model
from paperloom.infrastructure.onnx_models import download

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend"

PYTHON_VERSION = "3.13.17"  # requirements*.lock을 만든 Python과 같은 3.13 (tests/contract/test_bundle.py)
PYTHON_URL = f"https://api.nuget.org/v3-flatcontainer/python/{PYTHON_VERSION}/python.{PYTHON_VERSION}.nupkg"
PYTHON_SHA256 = "dce409744b088f94c6e37ba41f8100c384c27e029e843237364c602d30d475e5"  # nuget.org 카탈로그의 SHA-512와 맞춰 봤다(2026-10-29)
PYTHON_MINOR = ".".join(PYTHON_VERSION.split(".")[:2])
PYTHON_TAG = PYTHON_MINOR.replace(".", "")
SKIPPED = ("include/", "libs/", "Lib/site-packages/")  # nupkg의 tools/ 아래에서 넣지 않는 것. site-packages는 여기서 채운다
MSVC_RUNTIME = ("msvcp140.dll", "msvcp140_1.dll")
# PYTHON_VERSION이 든 python-build-standalone 릴리스. sha256은 GitHub의 파일 digest와 릴리스의 SHA256SUMS가 같은 것을 확인했다(2026-12-07)
STANDALONE_RELEASE = "20261021"
STANDALONE_SKIPPED = ("python/include/", f"python/lib/python{PYTHON_MINOR}/site-packages/", "python/bin/pip")


@dataclass(frozen=True)
class Target:
    name: str
    python_url: str
    python_sha256: str
    # pip --platform. pip는 manylinux_2_28을 받으면 더 낮은 manylinux를 보지 않아 모두 적는다(macosx는 낮은 판까지 스스로 본다)
    platforms: tuple[str, ...]

    @property
    def windows(self) -> bool:
        return self.name.startswith("windows")

    @property
    def archive(self) -> str:
        """README의 내려받기 주소(releases/latest/download/…)가 판마다 같도록 판을 넣지 않는다."""
        return f"Paperloom-{self.name}.{'zip' if self.windows else 'tar.gz'}"

    @property
    def launcher(self) -> str:
        """두 번 눌러 켜는 파일. macOS의 Finder는 .command를 터미널에서 연다."""
        return {"windows": "Paperloom.cmd", "macos": "Paperloom.command"}.get(self.name.split("-")[0], "Paperloom.sh")


def _standalone(triple: str, sha256: str) -> tuple[str, str]:
    base = f"https://github.com/astral-sh/python-build-standalone/releases/download/{STANDALONE_RELEASE}"
    return f"{base}/cpython-{PYTHON_VERSION}+{STANDALONE_RELEASE}-{triple}-install_only_stripped.tar.gz", sha256


def _manylinux(arch: str) -> tuple[str, ...]:
    """onnxruntime·numpy·pillow가 manylinux_2_28(glibc 2.28)까지 올라간다. 나머지는 더 낮은 태그만 낸다."""
    return tuple(f"{tag}_{arch}" for tag in ("manylinux_2_28", "manylinux_2_27", "manylinux_2_17", "manylinux2014"))


TARGETS = {
    target.name: target
    for target in (
        Target("windows-x64", PYTHON_URL, PYTHON_SHA256, ("win_amd64",)),
        Target(
            "linux-x64",
            *_standalone("x86_64-unknown-linux-gnu", "f829adc9d888e76c8801b4799ed444188d35239fcae3a9808a99ec5cb0d8d92c"),
            _manylinux("x86_64"),
        ),
        Target(
            "linux-arm64",
            *_standalone("aarch64-unknown-linux-gnu", "c6857c65b996701a5da104cbb49b35249c0c026dc0664239b04f7156aa88326a"),
            _manylinux("aarch64"),
        ),
        Target(
            "macos-arm64",
            *_standalone("aarch64-apple-darwin", "8dc60610a82f1e73be7faf964383e02520f95f6e39592a5c37c3809f5a7b798e"),
            ("macosx_14_0_arm64",),  # onnxruntime 1.31의 macOS wheel이 14.0부터다
        ),
    )
}

# cmd는 배치 파일을 OEM 코드 페이지로 읽고 줄 끝이 LF뿐이면 잘못 읽을 수 있어 ASCII·CRLF로 쓴다. 실패하면 창을 닫기 전에 멈춘다
LAUNCHER = "\r\n".join([
    "@echo off",
    "rem Starts Paperloom (server and Claude Code bridge) and opens it in the browser. Close this window to stop it.",
    "rem Your library is kept outside this folder, in .paperloom\\data under your user folder.",
    "title Paperloom",
    '"%~dp0python\\python.exe" -m paperloom.launcher --config "%~dp0config\\paperloom.yaml"',
    "if errorlevel 1 pause",
    "",
])

# 리눅스·macOS의 실행 스크립트. 격리는 Windows의 ._pth 대신 환경변수로 한다: -I는 본문 추출 하위 프로세스(sys.executable)에
# 이어지지 않지만 환경변수는 이어진다. PYTHONSAFEPATH는 -m이 현재 폴더를 sys.path 앞에 넣지 않게 한다
POSIX_LAUNCHER = "\n".join([
    "#!/bin/sh",
    "# Starts Paperloom (server and Claude Code bridge) and opens it in the browser. Press Ctrl+C or close this window to stop it.",
    "# Your library is kept outside this folder, in .paperloom/data under your home folder.",
    'here="$(cd "$(dirname "$0")" && pwd)"',
    "# Use only this folder's Python packages: not PYTHONPATH, the user's site-packages or the current folder.",
    "unset PYTHONPATH PYTHONHOME",
    "export PYTHONNOUSERSITE=1 PYTHONSAFEPATH=1",
    'exec "$here/python/bin/python3" -m paperloom.launcher --config "$here/config/paperloom.yaml" "$@"',
    "",
])

NOTICES = """Paperloom {version} {target} 압축본에 함께 든 것과 그 라이선스

- Paperloom: MIT License (LICENSE.txt)
{python}
- Python 패키지 ({site}): 패키지마다 *.dist-info 폴더에 라이선스가 있습니다
- PP-DocLayout_plus-L, PP-OCRv6_small_rec (models 폴더, PaddlePaddle): Apache License 2.0
  https://huggingface.co/PaddlePaddle/PP-DocLayout_plus-L_onnx
  https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx
- Wanted Sans 글꼴 (web 폴더, 번역본 PDF에 넣는 paperloom 패키지의 pdf_export/fonts 폴더): SIL Open Font License 1.1 ({ofl})
- PDF.js (web 폴더): Apache License 2.0
"""
WINDOWS_PYTHON_NOTICE = """- Python {python} (python 폴더): Python Software Foundation License (python\\LICENSE.txt)
- Microsoft Visual C++ 런타임 (python 폴더의 vcruntime140.dll·vcruntime140_1.dll·msvcp140.dll·msvcp140_1.dll):
  Microsoft Visual Studio 사용 조건의 재배포 가능 코드"""
STANDALONE_PYTHON_NOTICE = """- Python {python} (python 폴더, python-build-standalone {release} 빌드): Python Software Foundation License
  (python/lib/python{minor}/LICENSE.txt). 함께 든 OpenSSL·SQLite·Tcl/Tk 같은 라이브러리의 라이선스는 그 빌드의 안내를 봅니다:
  https://github.com/astral-sh/python-build-standalone/releases/tag/{release}"""


def main() -> None:
    target = host_target()
    parser = argparse.ArgumentParser(prog="python ops/bundle/build.py", description=f"이 PC({target.name})용 Paperloom 압축본을 만든다")
    parser.add_argument("--out", type=Path, default=REPO_ROOT / "dist", help="결과 폴더 (기본 dist)")
    if target.windows:
        parser.add_argument("--vc-runtime", type=Path, help="msvcp140.dll·msvcp140_1.dll이 든 폴더 (기본: Visual Studio의 재배포 폴더)")
    args = parser.parse_args()
    if sys.version_info[:2] != tuple(map(int, PYTHON_MINOR.split("."))):
        raise SystemExit(f"Python {PYTHON_MINOR}로 실행하세요(넣는 패키지의 .pyc를 이 Python이 만든다).")
    web = REPO_ROOT / "apps" / "web" / "dist"
    if not (web / "index.html").is_file():
        raise SystemExit("웹을 먼저 빌드하세요: apps/web에서 npm ci, npm run build")
    if target.windows:
        runtime = args.vc_runtime or visual_studio_runtime()
        if missing := [name for name in MSVC_RUNTIME if not (runtime / name).is_file()]:
            raise SystemExit(f"{runtime}에 {', '.join(missing)}이 없습니다.")
    out = args.out.resolve()
    cache, root = out / "cache", out / "Paperloom"
    if root.exists():
        shutil.rmtree(root)

    python = root / "python"
    package = cache / target.python_url.rsplit("/", 1)[1]
    download(target.python_url, target.python_sha256, package, f"Python {PYTHON_VERSION}")
    if target.windows:
        unpack_python(package, python)
        for name in MSVC_RUNTIME:
            shutil.copy2(runtime / name, python / name)
        (python / f"python{PYTHON_TAG}._pth").write_text("Lib\nDLLs\nLib\\site-packages\nimport site\n", encoding="utf-8")
        site = python / "Lib" / "site-packages"
    else:
        unpack_standalone(package, root)
        site = python / "lib" / f"python{PYTHON_MINOR}" / "site-packages"
    install_packages(site, target)

    config = root / "config" / "paperloom.yaml"
    config.parent.mkdir()
    shutil.copy2(REPO_ROOT / "ops" / "config" / "bundle.yaml", config)
    settings = load_settings(config)
    shutil.copytree(web, settings.app.web_dist_dir)
    models = [
        (layout_model.MODEL_URL, layout_model.MODEL_SHA256, settings.layout.model_path),
        (ocr_model.MODEL_URL, ocr_model.MODEL_SHA256, settings.ocr.model_path),
        (ocr_model.DICTIONARY_URL, ocr_model.DICTIONARY_SHA256, settings.ocr.model_path.with_name("inference.yml")),
    ]
    for url, checksum, path in models:
        relative = path.relative_to(root)  # 설정이 압축본 밖을 가리키면 여기서 멈춘다
        download(url, checksum, cache / relative, relative.as_posix())
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(cache / relative, path)

    launcher = root / target.launcher
    shutil.copy2(REPO_ROOT / "LICENSE", root / "LICENSE.txt")
    (root / "licenses").mkdir()
    shutil.copy2(REPO_ROOT / "apps" / "web" / "src" / "shared" / "theme" / "fonts" / "OFL.txt", root / "licenses" / "Wanted-Sans-OFL.txt")
    if target.windows:
        launcher.write_bytes(LAUNCHER.encode("ascii"))
        python_notice = WINDOWS_PYTHON_NOTICE.format(python=PYTHON_VERSION)
        notices = NOTICES.format(
            version=__version__, target=target.name, python=python_notice, site="python\\Lib\\site-packages",
            ofl="licenses\\Wanted-Sans-OFL.txt",
        )
        # 메모장이 예전 Windows에서도 UTF-8로 읽도록 BOM을 붙인다
        (root / "THIRD-PARTY.txt").write_text(notices.replace("\n", "\r\n"), encoding="utf-8-sig", newline="")
    else:
        launcher.write_bytes(POSIX_LAUNCHER.encode("ascii"))
        launcher.chmod(0o755)
        python_notice = STANDALONE_PYTHON_NOTICE.format(python=PYTHON_VERSION, release=STANDALONE_RELEASE, minor=PYTHON_MINOR)
        notices = NOTICES.format(
            version=__version__, target=target.name, python=python_notice, site=f"python/lib/python{PYTHON_MINOR}/site-packages",
            ofl="licenses/Wanted-Sans-OFL.txt",
        )
        (root / "THIRD-PARTY.txt").write_text(notices, encoding="utf-8", newline="\n")
    archive(root, out / target.archive)
    print(f"만들었습니다: {out / target.archive} ({(out / target.archive).stat().st_size / 1e6:.0f}MB)")


def host_target() -> Target:
    return target_for(sys.platform, platform.machine())


def target_for(system: str, machine: str) -> Target:
    """sys.platform·platform.machine()에 맞는 대상. 없으면 멈춘다."""
    os_name = {"win32": "windows", "linux": "linux", "darwin": "macos"}.get(system, system)
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(machine.lower(), machine.lower())
    name = f"{os_name}-{arch}"
    if name not in TARGETS:
        raise SystemExit(f"{name}용 압축본은 만들지 않습니다(대상: {', '.join(TARGETS)}). Intel Mac은 onnxruntime wheel이 없어 Docker로 씁니다.")
    return TARGETS[name]


def visual_studio_runtime() -> Path:
    """Visual Studio 재배포 폴더의 64비트 MSVC 런타임(VC/Redist/MSVC/<판>/x64/Microsoft.VC14x.CRT). GitHub의 Windows 러너에 있다."""
    vswhere = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "Microsoft Visual Studio", "Installer", "vswhere.exe")
    if not vswhere.is_file():
        raise SystemExit("Visual Studio를 찾지 못했습니다. --vc-runtime으로 msvcp140.dll·msvcp140_1.dll이 든 폴더를 알려 주세요.")
    command = [str(vswhere), "-latest", "-products", "*", "-property", "installationPath"]
    installed = Path(subprocess.run(command, capture_output=True, text=True, check=True).stdout.strip())
    folders = [
        folder
        for folder in installed.glob("VC/Redist/MSVC/*/x64/Microsoft.VC14*.CRT")
        if re.fullmatch(r"\d+(\.\d+)*", folder.parents[1].name)  # 판 폴더(14.44.35112)만. v143 같은 별칭 폴더는 뺀다
    ]
    if not folders:
        raise SystemExit(f"{installed}에 MSVC 재배포 폴더가 없습니다. --vc-runtime으로 알려 주세요.")
    return max(folders, key=lambda folder: tuple(int(part) for part in folder.parents[1].name.split(".")))


def unpack_python(nupkg: Path, target: Path) -> None:
    """nupkg(zip)의 tools/ 아래를 target에 푼다. SKIPPED는 뺀다."""
    with zipfile.ZipFile(nupkg) as package:
        for item in package.infolist():
            name = PurePosixPath(item.filename)
            if item.is_dir() or name.parts[0] != "tools":
                continue
            relative = PurePosixPath(*name.parts[1:])
            if relative.as_posix().startswith(SKIPPED):
                continue
            destination = target.joinpath(*relative.parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with package.open(item) as source, destination.open("wb") as file:
                shutil.copyfileobj(source, file)


def unpack_standalone(package: Path, root: Path) -> None:
    """python-build-standalone의 tar.gz(안에 python 폴더)를 root에 푼다. STANDALONE_SKIPPED는 뺀다. 실행 권한과 심볼릭 링크를
    지키고, filter="data"가 압축 밖을 가리키는 경로·링크를 막는다."""
    with tarfile.open(package) as archive:
        members = [member for member in archive.getmembers() if not member.name.startswith(STANDALONE_SKIPPED)]
        archive.extractall(root, members=members, filter="data")


def install_packages(site: Path, target: Target) -> None:
    """requirements.lock의 대상 플랫폼용 wheel과 paperloom을 site에 넣는다."""
    pip = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location", "--target", str(site)]
    wheels = [
        *(option for tag in target.platforms for option in ("--platform", tag)),
        "--python-version", PYTHON_MINOR, "--implementation", "cp", "--abi", f"cp{PYTHON_TAG}", "--only-binary=:all:",
    ]
    subprocess.run([*pip, *wheels, "--require-hashes", "--no-deps", "-r", str(BACKEND / "requirements.lock")], check=True)
    with tempfile.TemporaryDirectory() as work:
        # 저장소의 backend에 빌드 찌꺼기(build·egg-info)를 남기지 않도록 복사본에서 설치한다
        source = Path(work) / "backend"
        shutil.copytree(BACKEND, source, ignore=shutil.ignore_patterns(".venv", "build", "*.egg-info", "__pycache__"))
        subprocess.run([*pip, "--no-deps", str(source)], check=True)
    for scripts in ("bin", "Scripts"):  # --target이 만든, 빌드한 PC의 Python을 가리키는 실행 스크립트
        shutil.rmtree(site / scripts, ignore_errors=True)


def archive(root: Path, target: Path) -> None:
    """root 폴더를 그 이름의 폴더째 묶는다. .zip이 아니면 tar.gz로, 실행 권한과 심볼릭 링크를 그대로 담는다."""
    target.unlink(missing_ok=True)
    if target.suffix == ".zip":
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as bundle:
            for path in sorted(root.rglob("*")):
                if path.is_file():
                    bundle.write(path, PurePosixPath(root.name, *path.relative_to(root).parts).as_posix())
        return
    with tarfile.open(target, "w:gz") as bundle:
        bundle.add(root, arcname=root.name, filter=_anonymous)


def _anonymous(member: tarfile.TarInfo) -> tarfile.TarInfo:
    """빌드한 PC의 사용자 이름·번호를 담지 않는다. 풀면 푼 사람의 것이 된다."""
    member.uid = member.gid = 0
    member.uname = member.gname = ""
    return member


if __name__ == "__main__":
    main()
