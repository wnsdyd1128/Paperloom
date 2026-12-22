"""Paperloom 전용 Claude Code CLI (2026-12-22 사용자 요청: 이 PC에 깔린 claude와 분리한다).

- 배치: ~/.paperloom/claude/bin의 실행 파일과 ~/.paperloom/claude/config(CLAUDE_CONFIG_DIR: 설정·로그인·세션). 이 폴더가 있으면
  브리지는 이 CLI만 쓴다(__main__.claude_cli). 되돌리려면 폴더를 지우거나 이름을 바꾼다.
- `python -m paperloom.integrations.claude_code.dedicated setup`: 고정한 판(VERSION)을 받아 sha256을 확인하고, 이 PC의 claude에 쌓인
  Paperloom 대화 세션을 전용 설정 폴더로 복사한다. 다시 실행해도 전용 폴더에 이미 있는 세션은 덮어쓰지 않는다.
- `... dedicated login`: 전용 설정 폴더에 claude.ai 구독 계정으로 로그인한다. 로그인은 사용자가 직접 한다.
- 공식 설치 프로그램(claude install)은 ~/.local/bin과 PATH의 claude를 바꾸므로 쓰지 않는다. 이 PC의 claude 실행 파일·설정·로그인은
  읽거나 바꾸지 않는다(세션 폴더만 읽는다).
- 판을 올리려면 VERSION과 SHA256(https://downloads.claude.ai/claude-code-releases/<판>/manifest.json)을 함께 바꾼다.
"""

import argparse
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

from paperloom.infrastructure.onnx_models import download, sha256
from paperloom.integrations.claude_code.cli import DEDICATED_COMMAND, child_env

VERSION = "2.1.355"
SHA256 = "c00fd28083c4f6156959eab0e4fa419bd8d4a66604368fdec09aad74e8c653e0"  # win32-x64
URL = f"https://downloads.claude.ai/claude-code-releases/{VERSION}/win32-x64/claude.exe"


def root() -> Path:
    return Path.home() / ".paperloom" / "claude"


def executable() -> Path:
    return root() / "bin" / "claude.exe"


def config_dir() -> Path:
    return root() / "config"


def default_work_dir() -> Path:
    """Claude Code를 실행하는 폴더. 세션 폴더 이름이 이 경로에서 나와, 전용 CLI도 같은 폴더를 써야 복사한 대화를 이어 묻는다."""
    return Path.home() / ".paperloom" / "claude-chat"


def command() -> list[str] | None:
    """전용 CLI의 실행 명령. 실행 파일이 없거나 고정한 판의 파일이 아니면(손상) None."""
    path = executable()
    return [str(path)] if path.is_file() and sha256(path) == SHA256 else None


def copy_sessions() -> tuple[int, int]:
    """이 PC의 claude에 쌓인 Paperloom 세션을 전용 설정 폴더로 복사한다. (복사한 파일 수, 이미 있어 둔 파일 수)."""
    name = re.sub(r"[^A-Za-z0-9]", "-", str(default_work_dir()))  # Claude Code가 작업 폴더 경로로 만드는 폴더 이름
    source, target = Path.home() / ".claude" / "projects" / name, config_dir() / "projects" / name
    copied = kept = 0
    for path in sorted(source.rglob("*")):
        if not path.is_file():
            continue
        to = target / path.relative_to(source)
        if to.exists():
            kept += 1
            continue
        to.parent.mkdir(parents=True, exist_ok=True)
        partial = to.with_name(to.name + ".part")  # 복사하다 끊긴 파일이 다음 실행에서 이미 있는 세션으로 보이지 않게 한다
        shutil.copy2(path, partial)
        partial.replace(to)
        copied += 1
    return copied, kept


def setup() -> None:
    config_dir().mkdir(parents=True, exist_ok=True)
    download(URL, SHA256, executable(), f"Claude Code {VERSION}")
    copied, kept = copy_sessions()
    print(f"이전 대화 세션 파일 {copied}개를 복사했습니다(이미 있어 그대로 둔 파일 {kept}개).")
    print(f"준비됐습니다: {executable()}")
    print(f"처음이면 {DEDICATED_COMMAND} login으로 로그인하고, Paperloom을 다시 켜세요.")


def login() -> int:
    if (cli := command()) is None:
        print(f"전용 Claude Code가 없거나 손상됐거나 판이 다릅니다. 먼저 {DEDICATED_COMMAND} setup을 실행하세요.")
        return 1
    return subprocess.run([*cli, "auth", "login", "--claudeai"], env=child_env(config_dir())).returncode


def main() -> int:
    parser = argparse.ArgumentParser(prog=DEDICATED_COMMAND, description="Paperloom 전용 Claude Code를 준비한다")
    parser.add_argument("action", choices=("setup", "login"), help="setup: 내려받기와 세션 복사, login: 전용 폴더에 로그인")
    action = parser.parse_args().action
    if os.name != "nt" or platform.machine() != "AMD64":
        print("전용 Claude Code 준비는 Windows x64에서만 됩니다.")
        return 1
    if action == "login":
        return login()
    setup()
    return 0


if __name__ == "__main__":
    sys.exit(main())
