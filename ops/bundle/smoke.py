"""압축본 시험. 압축본의 Python으로 실행한다(CI):
    Windows: dist\\Paperloom\\python\\python.exe ops\\bundle\\smoke.py
    리눅스·macOS: dist/Paperloom/python/bin/python3 ops/bundle/smoke.py (리눅스 CI는 Python이 깔리지 않은 컨테이너 안에서)

- (Windows) python313._pth가 격리 모드를 켜는지
- 두 모델을 실제로 여는지(onnxruntime과 모델 파일). (Windows) 그때 MSVC 런타임(msvcp140*.dll)을 압축본에서 읽는지. 러너에는
  VC++ 재배포 패키지가 깔려 있어 import가 되는 것만으로는 그 패키지가 없는 PC에서도 도는지 알 수 없다
- 실행기(paperloom.launcher)가 서버와 브리지를 켜고 웹을 내주는지(Claude Code는 없어도 된다). 리눅스·macOS는 실행 스크립트
  (Paperloom.sh·Paperloom.command)로 켜고, PYTHONPATH와 현재 폴더에 가짜 paperloom을 두어 압축본의 패키지만 쓰는지 본다
"""

import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from paperloom import __version__
from paperloom.bootstrap.config import load_settings
from paperloom.documents import layout_model, ocr_model

WINDOWS = sys.platform == "win32"
BUNDLE = Path(sys.executable).parents[1 if WINDOWS else 2]  # python\python.exe, python/bin/python3
CONFIG = BUNDLE / "config" / "paperloom.yaml"


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")  # Windows는 격리 모드라 CI의 PYTHONUTF8을 보지 않는다
    if WINDOWS:
        assert sys.flags.isolated, "python313._pth가 격리 모드를 켜지 않았습니다"
    settings = load_settings(CONFIG)
    # 실행기처럼 설정의 포트를 쓴다. 8000이 이미 쓰이는 PC에서는 압축본의 config/paperloom.yaml에서 port·claude_code_url을 바꿔 시험한다
    web, bridge = f"http://127.0.0.1:{settings.app.port}", settings.app.claude_code_url.rstrip("/")
    layout = layout_model.LayoutModel(layout_model.model_file(settings), settings.layout.device).load()
    ocr = ocr_model.OcrModel(ocr_model.model_file(settings), settings.ocr.device).load()
    print(f"모델을 열었습니다: 레이아웃 {layout}, 글줄 인식 {ocr}")
    if WINDOWS:
        loaded = {name: path for name in ("msvcp140.dll", "msvcp140_1.dll") if (path := loaded_module(name))}
        assert loaded, "onnxruntime이 MSVC 런타임을 읽지 않았습니다"
        for name, path in loaded.items():
            assert path.parent.samefile(Path(sys.executable).parent), f"{name}을 압축본 밖에서 읽었습니다: {path}"

    decoy = Path(tempfile.mkdtemp())
    try:
        if WINDOWS:
            launcher = subprocess.Popen([sys.executable, "-m", "paperloom.launcher", "--config", str(CONFIG), "--no-browser"])
        else:
            (decoy / "paperloom").mkdir()
            (decoy / "paperloom" / "__init__.py").write_text("raise SystemExit('압축본 밖의 paperloom을 읽었습니다')\n", encoding="utf-8")
            script = BUNDLE / ("Paperloom.command" if sys.platform == "darwin" else "Paperloom.sh")
            environment = {**os.environ, "PYTHONPATH": str(decoy)}
            launcher = subprocess.Popen([str(script), "--no-browser"], cwd=decoy, env=environment)
        try:
            health = wait_json(f"{web}/api/v1/health", launcher)
            assert health["version"] == __version__ and health["layout_model"] and health["ocr_model"], health
            assert wait_json(f"{bridge}/health", launcher)["bridge"] == "paperloom-claude-code"
            with urllib.request.urlopen(web, timeout=10) as page:
                assert b'<div id="root">' in page.read()
        finally:
            launcher.terminate()
            launcher.wait(30)
    finally:
        shutil.rmtree(decoy, ignore_errors=True)
    print("압축본 시험을 통과했습니다.")


def loaded_module(name: str) -> Path | None:
    """이 프로세스가 읽은 DLL의 경로. 읽지 않았으면 None"""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetModuleHandleW.argtypes = [ctypes.c_wchar_p]
    kernel32.GetModuleHandleW.restype = ctypes.c_void_p
    kernel32.GetModuleFileNameW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint32]
    handle = kernel32.GetModuleHandleW(name)
    if not handle:
        return None
    buffer = ctypes.create_unicode_buffer(32768)
    kernel32.GetModuleFileNameW(handle, buffer, len(buffer))
    return Path(buffer.value)


def wait_json(url: str, launcher: subprocess.Popen, timeout: float = 60) -> dict:
    deadline = time.monotonic() + timeout
    while True:
        assert launcher.poll() is None, f"실행기가 끝났습니다(종료 코드 {launcher.returncode})"
        try:
            with urllib.request.urlopen(url, timeout=10) as response:
                return json.loads(response.read())
        except (urllib.error.URLError, ConnectionError):
            if time.monotonic() > deadline:
                raise
            time.sleep(0.5)


if __name__ == "__main__":
    main()
