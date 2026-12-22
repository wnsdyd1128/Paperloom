"""Paperloom 전용 Claude Code CLI(dedicated): 이 PC의 claude와 섞이지 않는지.

사용자 폴더는 임시 폴더로 바꾸고, 내려받기는 작은 파일로 대신한다. 실제 CLI·네트워크·사용량은 쓰지 않는다."""

import hashlib
import json
import os
import re
import sys
from pathlib import Path

import pytest

from paperloom import launcher
from paperloom.integrations.claude_code import dedicated
from paperloom.integrations.claude_code.__main__ import claude_cli
from paperloom.integrations.claude_code.cli import ClaudeCli, ClaudeNotReady

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"
FAKE = [sys.executable, str(FIXTURES / "fake_claude" / "fake_claude.py")]
BINARY = b"pinned claude"


@pytest.fixture
def home(tmp_path, monkeypatch) -> Path:
    """임시 사용자 폴더. PATH에는 이 PC의 claude가 있다."""
    folder = tmp_path / "home"
    host = tmp_path / "host-bin" / ("claude.exe" if os.name == "nt" else "claude")
    host.parent.mkdir()
    host.write_bytes(b"host claude")
    host.chmod(0o755)
    folder.mkdir()
    for name in ("HOME", "USERPROFILE"):
        monkeypatch.setenv(name, str(folder))
    monkeypatch.setenv("PATH", str(host.parent))
    for name in ("PAPERLOOM_CLAUDE_CLI", "PAPERLOOM_CLAUDE_WORK_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(dedicated, "SHA256", hashlib.sha256(BINARY).hexdigest())
    return folder


@pytest.fixture
def release(tmp_path, monkeypatch) -> Path:
    """내려받을 파일(고정한 판 대신)."""
    source = tmp_path / "release" / "claude.exe"
    source.parent.mkdir()
    source.write_bytes(BINARY)
    monkeypatch.setattr(dedicated, "URL", source.as_uri())
    return source


def host_sessions(home: Path) -> Path:
    folder = home / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(home / ".paperloom" / "claude-chat"))
    (folder / "one" / "tool-results").mkdir(parents=True)
    (folder / "one.jsonl").write_text("host one", encoding="utf-8")
    (folder / "one" / "tool-results" / "page.pdf").write_bytes(b"pdf")
    other = home / ".claude" / "projects" / "C--other-project"
    other.mkdir()
    (other / "secret.jsonl").write_text("not paperloom", encoding="utf-8")
    (home / ".claude" / ".credentials.json").write_text("host login", encoding="utf-8")
    return folder


def files(folder: Path) -> dict[str, bytes]:
    return {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob("*") if path.is_file()}


def test_without_the_dedicated_folder_the_host_claude_is_used_as_before(home, monkeypatch):
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", "host-config")
    cli = claude_cli()
    assert not cli.dedicated
    assert Path(cli._command[0]).read_bytes() == b"host claude"
    assert cli.work_dir == home / ".paperloom" / "claude-chat"


def test_the_dedicated_claude_wins_over_the_one_on_the_path(home, release):
    dedicated.setup()
    cli = claude_cli()
    assert cli.dedicated and cli._command == [str(home / ".paperloom" / "claude" / "bin" / "claude.exe")]


def test_an_explicit_path_still_comes_first(home, release, monkeypatch):
    dedicated.setup()
    monkeypatch.setenv("PAPERLOOM_CLAUDE_CLI", "my-claude")
    cli = claude_cli()
    assert not cli.dedicated and cli._command == ["my-claude"]


@pytest.mark.parametrize("content", [None, b"broken"])
def test_a_missing_or_broken_dedicated_claude_is_an_error_not_the_host_one(home, content, capsys):
    executable = home / ".paperloom" / "claude" / "bin" / "claude.exe"
    executable.parent.mkdir(parents=True)
    if content is not None:
        executable.write_bytes(content)
    cli = claude_cli()
    with pytest.raises(ClaudeNotReady) as error:
        cli.check_ready()
    assert error.value.code == "CLAUDE_NOT_INSTALLED" and "dedicated setup" in error.value.message
    launcher._report(cli)
    assert "code.claude.com" not in capsys.readouterr().out  # 이 PC에 claude를 깔라고 안내하지 않는다
    assert dedicated.login() == 1


def test_a_dedicated_claude_without_a_login_says_how_to_log_in(home, tmp_path, monkeypatch):
    monkeypatch.setenv("FAKE_CLAUDE_AUTH", "none")
    with pytest.raises(ClaudeNotReady) as error:
        ClaudeCli(FAKE, tmp_path / "work", config_dir=tmp_path / "config").check_ready()
    assert error.value.code == "CLAUDE_NOT_LOGGED_IN" and "dedicated login" in error.value.message


@pytest.mark.parametrize("separate", [True, False])
def test_the_dedicated_claude_gets_none_of_the_host_claude_environment(tmp_path, monkeypatch, separate):
    log = tmp_path / "log.jsonl"
    host = {"CLAUDECODE": "1", "CLAUDE_CONFIG_DIR": "host-config", "CLAUDE_CODE_ENTRYPOINT": "cli"}
    for name in [name for name in os.environ if name.startswith("CLAUDE")]:
        monkeypatch.delenv(name)
    monkeypatch.delenv("DISABLE_UPDATES", raising=False)
    for name, value in {**host, "FAKE_CLAUDE_LOG": str(log), "ANTHROPIC_API_KEY": "sk-no", "CLAUDE_CODE_OAUTH_TOKEN": "no"}.items():
        monkeypatch.setenv(name, value)
    config = tmp_path / "config"
    cli = ClaudeCli(FAKE, tmp_path / "work", config_dir=config if separate else None)
    *_, result = cli.run([{"type": "text", "text": "q"}])
    assert not result["is_error"]
    [run] = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
    assert run["env"] == []
    assert run["claude_env"] == ({"CLAUDE_CONFIG_DIR": str(config), "DISABLE_UPDATES": "1"} if separate else host)
    assert run["args"][run["args"].index("--setting-sources") + 1] == "project" and "--safe-mode" in run["args"]


def test_setup_copies_only_paperloom_sessions_and_leaves_the_host_alone(home, release):
    source = host_sessions(home)
    before = files(home / ".claude")
    dedicated.setup()
    config = home / ".paperloom" / "claude" / "config"
    assert files(config) == {f"projects/{source.name}/{name}": data for name, data in files(source).items()}  # 로그인·다른 프로젝트는 없다
    assert files(home / ".claude") == before


def test_setup_again_keeps_the_sessions_already_there(home, release):
    source = host_sessions(home)
    dedicated.setup()
    copied = home / ".paperloom" / "claude" / "config" / "projects" / source.name
    (copied / "one.jsonl").write_text("continued in paperloom", encoding="utf-8")
    (source / "two.jsonl").write_text("host two", encoding="utf-8")
    assert dedicated.copy_sessions() == (1, 2)
    assert (copied / "one.jsonl").read_text(encoding="utf-8") == "continued in paperloom"
    assert (copied / "two.jsonl").read_text(encoding="utf-8") == "host two"


def test_a_download_with_another_hash_is_not_installed(home, release):
    release.write_bytes(b"tampered")
    with pytest.raises(SystemExit):
        dedicated.setup()
    assert not dedicated.executable().exists() and dedicated.command() is None


def test_login_runs_the_dedicated_claude_in_its_own_folder(home, release, monkeypatch):
    dedicated.setup()
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", "host-config")
    calls = []

    def run(arguments, env):
        calls.append((arguments, env["CLAUDE_CONFIG_DIR"]))
        return type("Done", (), {"returncode": 0})()

    monkeypatch.setattr(dedicated.subprocess, "run", run)
    assert dedicated.login() == 0
    root = home / ".paperloom" / "claude"
    assert calls == [([str(root / "bin" / "claude.exe"), "auth", "login", "--claudeai"], str(root / "config"))]
