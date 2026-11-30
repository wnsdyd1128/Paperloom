"""논문 카드 브리지 `POST /paper-card` (2026-11-29 사용자 요청: 프로젝트에서 논문마다 목표·기법을 정리해 나란히 본다).

받는 것은 버전 ID뿐이다. 브리지가 그 판본의 논문 본문 packet을 Core에서 만들어 보내고, 다섯 항목을 JSON으로 받아 검사한 뒤
Core에 저장한다. 저장된 카드는 다시 실행하지 않는다(다시 만들기만). 가짜 Claude Code CLI(tests/fixtures/fake_claude)로
확인한다. 실제 모델·사용량은 쓰지 않는다.
"""

import json
import socket
import sqlite3
import sys
import threading
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

import pytest
import uvicorn
from fastapi.testclient import TestClient

from paperloom.bootstrap.app import create_app
from paperloom.bootstrap.config import AppSettings, Settings
from paperloom.integrations.claude_code.app import build_app
from paperloom.integrations.claude_code.cli import ClaudeCli
from paperloom.integrations.claude_code.core import CoreClient
from paperloom.integrations.claude_code.paper_card import BadCard, parse_card

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"
FAKE = [sys.executable, str(FIXTURES / "fake_claude" / "fake_claude.py")]
WEB = "http://127.0.0.1:8000"


@pytest.fixture(scope="module")
def core(tmp_path_factory):
    """Core(127.0.0.1 임의 포트)와 본문을 추출한 text-navigation.pdf·text-digital.pdf, 글자 층이 없는 text-image-only.pdf의 버전"""
    data_dir = tmp_path_factory.mktemp("core") / "data"
    app = create_app(Settings(app=AppSettings(mode="test", data_dir=data_dir)))
    client = TestClient(app)
    versions = {}
    for name in ("text-navigation.pdf", "text-digital.pdf", "text-image-only.pdf"):
        paper = client.post(
            "/api/v1/papers",
            content=(FIXTURES / "pdf-layout" / name).read_bytes(),
            headers={"Content-Type": "application/pdf", "X-Paperloom-Filename": quote(name)},
        ).json()
        versions[name] = paper["current_version"]["version_id"]
    while app.state.parsing.run_next():
        pass
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", lifespan="off"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started:
        assert time.monotonic() < deadline
        time.sleep(0.05)
    yield {
        "url": f"http://127.0.0.1:{port}", "client": client, "data_dir": data_dir,
        "navigation": versions["text-navigation.pdf"], "digital": versions["text-digital.pdf"], "image_only": versions["text-image-only.pdf"],
    }
    server.should_exit = True
    thread.join(5)


@pytest.fixture
def fake_log(tmp_path, monkeypatch) -> Path:
    log = tmp_path / "fake-claude.jsonl"
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(log))
    return log


@pytest.fixture
def bridge(core, tmp_path, fake_log) -> TestClient:
    app = build_app(ClaudeCli(FAKE, tmp_path / "work"), CoreClient(core["url"]), {WEB}, 8001)
    return TestClient(app, base_url="http://127.0.0.1:8001", headers={"Origin": WEB})


@pytest.fixture(autouse=True)
def fresh(core):
    """카드는 Core에 남으므로 시험마다 지우고, 설정은 기본값으로 둔다."""
    client = core["client"]
    defaults = client.get("/api/v1/settings").json()
    yield
    client.put("/api/v1/settings", json=defaults)
    with closing(sqlite3.connect(core["data_dir"] / "paperloom.sqlite3")) as connection, connection:
        connection.execute("DELETE FROM paper_cards")


def runs(log: Path) -> list[dict]:
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []


def message_text(run: dict) -> str:
    [text] = [block["text"] for block in run["message"]["message"]["content"] if block["type"] == "text"]
    return text


def test_a_card_is_made_from_the_whole_paper_text_and_saved_with_its_evidence(core, bridge, fake_log):
    response = bridge.post("/paper-card", json={"version_id": core["digital"]})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["cached"] is False
    card = body["card"]
    assert (card["version_id"], card["language"], card["model"]) == (core["digital"], "ko", "sonnet")
    assert core["client"].get(f"/api/v1/versions/{core['digital']}/card").json() == card

    [run] = runs(fake_log)
    text = message_text(run)
    # 쪽마다 ¶번호가 붙은 논문 본문 packet 글 뒤에 카드 형식을 다시 적는다
    assert text.startswith("# 논문 근거와 질문 (Paperloom)") and "> ¶1 " in text
    assert "## 카드 (JSON)" in text and text.index("## 범위와 출처") < text.index("## 카드 (JSON)")
    packet = core["client"].get(f"/api/v1/context-packets/{card['packet_id']}").json()
    assert (packet["scope"], packet["intent"], packet["status"], packet["handoff_method"]) == ("paper", "summarize", "HANDED_OFF", "claude_code")
    pages = [item for item in packet["evidence"] if item["role"] == "paper_text"]
    assert len(pages) > 1  # 6쪽 논문의 글 있는 쪽 모두

    # 가짜 CLI: 목표 줄에 논문 제목과 [근거 1¶1], 결과 줄에 마지막 근거 번호
    goal = card["fields"]["goal"][0]
    assert goal["text"].endswith("의 목표 [근거 1¶1]")
    assert [(c["number"], c["paragraph"], c["block_id"]) for c in goal["citations"]] == [(1, 1, pages[0]["block_ids"][0])]
    assert card["fields"]["results"][0]["citations"][0]["page_index"] == pages[-1]["page_index"]
    assert [item["text"] for item in card["fields"]["method"]] == ["가짜 기법 [근거 1¶2]", "둘째 기법 줄"]
    assert card["fields"]["limitations"] == []


def test_the_card_run_uses_the_card_rules_without_tools_and_the_settings(core, bridge, fake_log):
    client = core["client"]
    defaults = client.get("/api/v1/settings").json()
    client.put("/api/v1/settings", json={
        **defaults, "default_model": "haiku", "answer_language": "en",
        "prompts": {**defaults["prompts"], "summary": "요약 개인화", "explain": "설명용 개인화"},
    })
    card = bridge.post("/paper-card", json={"version_id": core["navigation"]}).json()["card"]
    assert (card["language"], card["model"]) == ("en", "haiku")
    [run] = runs(fake_log)
    args = run["args"]
    assert args[args.index("--model") + 1] == "haiku" and args[args.index("--effort") + 1] == "medium"
    assert "--safe-mode" in args and args[args.index("--tools") + 1] == ""  # 도구 없이(쪽 번역과 같은 격리)
    prompt = run["system_prompt"]
    assert prompt.startswith("당신은 연구자가 여러 논문을 나란히 견주도록") and "[근거 3¶2]" in prompt
    assert "1–3줄" in prompt and "100자 안팎" in prompt and "근거 1–2개" in prompt  # 비교표 칸에 맞춘 길이
    # 한계는 기법의 기술적 약점보다 연구로서의 학술적 한계다(2026-11-30 사용자 요청)
    assert "limitations: 연구로서의 학술적 한계" in prompt and "기술적 약점" in prompt
    assert "영어(English)로" in prompt and "요약 개인화" in prompt and "설명용 개인화" not in prompt


def test_a_saved_card_is_not_made_again_unless_asked(core, bridge, fake_log):
    first = bridge.post("/paper-card", json={"version_id": core["navigation"]}).json()
    again = bridge.post("/paper-card", json={"version_id": core["navigation"]}).json()
    assert again["cached"] is True and again["card"] == first["card"]
    assert len(runs(fake_log)) == 1
    forced = bridge.post("/paper-card", json={"version_id": core["navigation"], "force": True}).json()
    assert forced["cached"] is False and forced["card"]["packet_id"] != first["card"]["packet_id"]
    assert len(runs(fake_log)) == 2


@pytest.mark.parametrize(("mode", "problem"), [("text-once", "답에 JSON 객체가 없습니다"), ("long-once", "goal.0")])
def test_an_unreadable_card_is_fixed_by_asking_once_more_in_the_same_conversation(core, bridge, fake_log, monkeypatch, mode, problem):
    monkeypatch.setenv("FAKE_CLAUDE_CARD", mode)  # 처음 답만 틀린다(JSON 아님, 한도를 넘는 줄)
    response = bridge.post("/paper-card", json={"version_id": core["navigation"]})
    assert response.status_code == 200, response.text
    first, again = runs(fake_log)
    assert again["args"][again["args"].index("--resume") + 1] == first["session"]
    text = message_text(again)
    assert text.startswith("## 카드 답을 읽지 못했습니다") and problem in text
    assert "# 논문 근거와 질문" not in text  # 논문 글은 다시 보내지 않는다(대화에 있다)


@pytest.mark.parametrize("mode", ["text", "long"])
def test_a_card_still_broken_after_asking_again_is_refused_and_not_saved(core, bridge, fake_log, monkeypatch, mode):
    monkeypatch.setenv("FAKE_CLAUDE_CARD", mode)
    response = bridge.post("/paper-card", json={"version_id": core["navigation"]})
    assert (response.status_code, response.json()["code"]) == (502, "BAD_CARD")
    assert core["client"].get(f"/api/v1/versions/{core['navigation']}/card").json()["code"] == "NO_CARD"
    assert len(runs(fake_log)) == 2


def test_a_paper_without_text_or_an_unknown_version_is_refused_without_running_claude(core, bridge, fake_log):
    response = bridge.post("/paper-card", json={"version_id": core["image_only"]})
    assert (response.status_code, response.json()["code"]) == (422, "NO_TEXT")
    unknown = bridge.post("/paper-card", json={"version_id": "no-such-version"})
    assert (unknown.status_code, unknown.json()["code"]) == (404, "NOT_FOUND")
    assert runs(fake_log) == []


def test_one_card_at_a_time_and_only_from_the_paperloom_web(core, bridge, monkeypatch):
    monkeypatch.setenv("FAKE_CLAUDE_SLOW", "2")
    results = {}
    slow = threading.Thread(target=lambda: results.setdefault("slow", bridge.post("/paper-card", json={"version_id": core["digital"]})))
    slow.start()
    time.sleep(0.8)
    busy = bridge.post("/paper-card", json={"version_id": core["navigation"]})
    # 카드를 만드는 동안에도 쪽 번역은 따로 돈다
    translated = bridge.post("/translate-page", json={"version_id": core["navigation"], "page_index": 0})
    slow.join(20)
    assert (busy.status_code, busy.json()["code"]) == (409, "BUSY")
    assert results["slow"].status_code == 200 and translated.status_code == 200
    other = TestClient(bridge.app, base_url="http://127.0.0.1:8001", headers={"Origin": "http://evil.example"})
    assert other.post("/paper-card", json={"version_id": core["navigation"]}).status_code == 403


def test_parsing_reads_a_fenced_answer_drops_blank_lines_and_names_what_is_wrong():
    fields = {"goal": ["목표", "  "], "method": [], "data": [], "results": [], "limitations": []}
    assert parse_card(f"```json\n{json.dumps(fields)}\n```")["goal"] == ["목표"]
    with pytest.raises(BadCard, match="limitations"):
        parse_card(json.dumps({key: value for key, value in fields.items() if key != "limitations"}))
    with pytest.raises(BadCard, match="title: Extra"):
        parse_card(json.dumps(fields | {"title": ["x"]}))
    with pytest.raises(BadCard, match="JSON 문법"):
        parse_card('{"goal": ["a",]}')
