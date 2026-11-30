"""프로젝트와 논문 카드 (2026-11-29 사용자 요청: Claude 프로젝트처럼 서재의 논문을 묶고, 논문마다 목표·기법을 정리해 나란히 본다).

프로젝트는 이름·지침과 넣은 논문(넣은 차례)이다. 논문은 여러 프로젝트에 들 수 있고, 프로젝트를 지워도 논문과 카드는 남는다.
카드는 판본마다 하나이고, 글의 [근거 n¶m]은 카드를 뽑은 packet(그 판본의 논문 본문)으로 풀어 쪽·문단을 가리킨다.
"""

import sqlite3
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from paperloom.bootstrap.app import create_app
from paperloom.bootstrap.config import AppSettings, Settings

FIXTURE_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "pdf-layout"
EMPTY_FIELDS = {"goal": [], "method": [], "data": [], "results": [], "limitations": []}


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    return tmp_path / "data"


@pytest.fixture
def app(data_dir):
    return create_app(Settings(app=AppSettings(mode="test", data_dir=data_dir)))


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app)


def upload(app, client: TestClient, name: str) -> dict:
    response = client.post(
        "/api/v1/papers",
        content=(FIXTURE_DIR / name).read_bytes(),
        headers={"Content-Type": "application/pdf", "X-Paperloom-Filename": quote(name)},
    )
    assert response.status_code == 201, response.text
    while app.state.parsing.run_next():
        pass
    return response.json()


@pytest.fixture
def papers(app, client) -> list[dict]:
    return [upload(app, client, "text-navigation.pdf"), upload(app, client, "text-digital.pdf")]


def create(client: TestClient, name: str, instructions: str = "") -> dict:
    response = client.post("/api/v1/projects", json={"name": name, "instructions": instructions})
    assert response.status_code == 201, response.text
    return response.json()


def paper_packet(client: TestClient, version_id: str) -> dict:
    response = client.post("/api/v1/context-packets", json={"intent": "summarize", "question": "카드", "scope": "paper", "version_id": version_id})
    assert response.status_code == 201, response.text
    return response.json()


def test_a_project_keeps_its_name_instructions_and_papers_in_the_order_they_were_added(client, papers):
    project = create(client, "  캐시 스케줄링  ", "각 논문의 목표와 기법을 비교한다")
    assert (project["name"], project["instructions"], project["paper_count"], project["papers"]) == ("캐시 스케줄링", "각 논문의 목표와 기법을 비교한다", 0, [])
    url = f"/api/v1/projects/{project['project_id']}/papers"

    first = client.post(url, json={"paper_ids": [papers[1]["paper_id"]]})
    assert first.status_code == 200, first.text
    both = client.post(url, json={"paper_ids": [papers[0]["paper_id"], papers[1]["paper_id"]]}).json()  # 이미 든 논문은 그대로

    assert both["paper_count"] == 2
    assert [item["paper"]["paper_id"] for item in both["papers"]] == [papers[1]["paper_id"], papers[0]["paper_id"]]
    assert [item["card"] for item in both["papers"]] == [None, None]
    assert both["papers"][0]["paper"]["title"] == papers[1]["title"]  # 서재 줄과 같은 논문 정보
    assert client.get(f"/api/v1/projects/{project['project_id']}").json() == both


def test_projects_are_listed_most_recently_changed_first_and_names_are_unique_ignoring_case(client, papers):
    older = create(client, "Older")
    newer = create(client, "Newer")
    assert [item["name"] for item in client.get("/api/v1/projects").json()["projects"]] == ["Newer", "Older"]
    client.post(f"/api/v1/projects/{older['project_id']}/papers", json={"paper_ids": [papers[0]["paper_id"]]})
    listed = client.get("/api/v1/projects").json()["projects"]
    assert [(item["name"], item["paper_count"]) for item in listed] == [("Older", 1), ("Newer", 0)]

    duplicate = client.post("/api/v1/projects", json={"name": "older"})
    assert (duplicate.status_code, duplicate.json()["code"]) == (409, "PROJECT_EXISTS")
    renamed = client.patch(f"/api/v1/projects/{newer['project_id']}", json={"name": "OLDER"})
    assert (renamed.status_code, renamed.json()["code"]) == (409, "PROJECT_EXISTS")


def test_renaming_or_rewriting_instructions_changes_only_what_was_sent(client):
    project = create(client, "읽기 모임", "처음 지침")
    url = f"/api/v1/projects/{project['project_id']}"
    assert client.patch(url, json={"instructions": "  고친 지침  "}).json()["instructions"] == "고친 지침"
    renamed = client.patch(url, json={"name": "읽기 모임 2"}).json()
    assert (renamed["name"], renamed["instructions"]) == ("읽기 모임 2", "고친 지침")
    assert client.patch(url, json={}).status_code == 422
    assert client.patch(url, json={"name": "   "}).status_code == 422
    assert client.patch("/api/v1/projects/none", json={"name": "x"}).status_code == 404


def test_removing_a_paper_or_deleting_a_project_keeps_the_paper_in_the_library(client, papers):
    project = create(client, "묶음")
    url = f"/api/v1/projects/{project['project_id']}"
    client.post(f"{url}/papers", json={"paper_ids": [paper["paper_id"] for paper in papers]})

    assert client.delete(f"{url}/papers/{papers[0]['paper_id']}").status_code == 204
    assert [item["paper"]["paper_id"] for item in client.get(url).json()["papers"]] == [papers[1]["paper_id"]]
    assert client.delete(f"{url}/papers/{papers[0]['paper_id']}").status_code == 204  # 이미 뺀 논문

    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
    assert client.delete(url).status_code == 404
    assert {paper["paper_id"] for paper in client.get("/api/v1/papers").json()["papers"]} == {paper["paper_id"] for paper in papers}


def test_adding_an_unknown_paper_adds_nothing_and_a_project_holds_at_most_fifty_papers(client, papers, data_dir):
    project = create(client, "한도")
    url = f"/api/v1/projects/{project['project_id']}/papers"
    unknown = client.post(url, json={"paper_ids": [papers[0]["paper_id"], "nope"]})
    assert (unknown.status_code, unknown.json()["code"], unknown.json()["details"]) == (422, "UNKNOWN_PAPER", {"paper_ids": ["nope"]})
    assert client.get(f"/api/v1/projects/{project['project_id']}").json()["paper_count"] == 0
    assert client.post("/api/v1/projects/none/papers", json={"paper_ids": [papers[0]["paper_id"]]}).status_code == 404

    # 서재에 49편이 더 있는 것처럼 프로젝트에 자리를 채운다(외래 키 없이)
    with closing(sqlite3.connect(data_dir / "paperloom.sqlite3")) as connection, connection:
        connection.executemany(
            "INSERT INTO project_papers (project_id, paper_id, added_at) VALUES (?, ?, 'then')", [(project["project_id"], f"filler-{index}") for index in range(49)]
        )
    full = client.post(url, json={"paper_ids": [paper["paper_id"] for paper in papers]})
    assert (full.status_code, full.json()["code"], full.json()["details"]) == (422, "TOO_MANY_PAPERS", {"max": 50, "count": 51})
    assert client.post(url, json={"paper_ids": [papers[0]["paper_id"]]}).json()["paper_count"] == 50


def test_a_card_resolves_its_evidence_marks_to_the_paragraphs_of_the_packet_it_came_from(client, papers):
    version = papers[0]["current_version"]["version_id"]
    assert (client.get(f"/api/v1/versions/{version}/card").json()["code"]) == "NO_CARD"
    packet = paper_packet(client, version)
    first_page = packet["evidence"][0]
    fields = EMPTY_FIELDS | {
        "goal": ["캐시 모델을 소개한다 [근거 1¶2]", "근거 없는 줄"],
        "method": ["없는 근거 [근거 99] 와 없는 문단 [근거 1¶90]"],
    }
    saved = client.put(f"/api/v1/versions/{version}/card", json={"packet_id": packet["packet_id"], "model": "sonnet", "language": "ko", "fields": fields})
    assert saved.status_code == 200, saved.text
    card = saved.json()
    assert (card["version_id"], card["paper_id"], card["packet_id"], card["language"], card["model"]) == (version, papers[0]["paper_id"], packet["packet_id"], "ko", "sonnet")
    goal = card["fields"]["goal"]
    assert [item["text"] for item in goal] == fields["goal"]
    assert [(c["number"], c["paragraph"], c["page_index"], c["block_id"]) for c in goal[0]["citations"]] == [(1, 2, first_page["page_index"], first_page["block_ids"][1])]
    assert goal[1]["citations"] == []
    # packet에 없는 번호는 위치가 없고, 근거에 없는 문단은 그 쪽(문단 없이)을 가리킨다
    method = card["fields"]["method"][0]["citations"]
    assert [(c["number"], c["paragraph"], c["block_id"]) for c in method] == [(1, None, first_page["block_id"])]
    assert client.get(f"/api/v1/versions/{version}/card").json() == card

    # 프로젝트는 논문마다 지금 판본의 카드를 함께 준다
    project = create(client, "카드")
    shown = client.post(f"/api/v1/projects/{project['project_id']}/papers", json={"paper_ids": [paper["paper_id"] for paper in papers]}).json()
    assert [item["card"] for item in shown["papers"]] == [card, None]


def test_a_card_must_come_from_the_whole_paper_text_of_that_version(client, papers):
    version, other = (paper["current_version"]["version_id"] for paper in papers)
    url = f"/api/v1/versions/{version}/card"
    page_packet = client.post("/api/v1/context-packets", json={"intent": "summarize", "question": "카드", "scope": "page", "version_id": version, "page_index": 0}).json()
    for packet_id in (paper_packet(client, other)["packet_id"], page_packet["packet_id"], "nope"):
        response = client.put(url, json={"packet_id": packet_id, "language": "ko", "fields": EMPTY_FIELDS})
        assert (response.status_code, response.json()["code"], response.json()["details"]) == (422, "INVALID_CARD", {"field": "packet_id"})
    packet_id = paper_packet(client, version)["packet_id"]
    too_many = EMPTY_FIELDS | {"goal": ["한 줄"] * 6}
    blank = EMPTY_FIELDS | {"goal": ["   "]}
    missing = {key: value for key, value in EMPTY_FIELDS.items() if key != "limitations"}
    for fields in (too_many, blank, missing):
        assert client.put(url, json={"packet_id": packet_id, "language": "ko", "fields": fields}).status_code == 422
    assert client.put("/api/v1/versions/none/card", json={"packet_id": packet_id, "language": "ko", "fields": EMPTY_FIELDS}).status_code == 404
    assert client.get("/api/v1/versions/none/card").json()["code"] == "NOT_FOUND"


def test_making_a_card_again_replaces_it(client, papers):
    version = papers[0]["current_version"]["version_id"]
    url = f"/api/v1/versions/{version}/card"
    client.put(url, json={"packet_id": paper_packet(client, version)["packet_id"], "language": "ko", "fields": EMPTY_FIELDS | {"goal": ["처음"]}})
    again = client.put(url, json={"packet_id": paper_packet(client, version)["packet_id"], "language": "en", "model": "opus", "fields": EMPTY_FIELDS | {"goal": ["again"]}}).json()
    assert (again["language"], again["model"], [item["text"] for item in again["fields"]["goal"]]) == ("en", "opus", ["again"])
    assert client.get(url).json() == again


def test_deleting_a_paper_removes_its_card_and_its_place_in_projects(client, papers, data_dir):
    version = papers[0]["current_version"]["version_id"]
    client.put(f"/api/v1/versions/{version}/card", json={"packet_id": paper_packet(client, version)["packet_id"], "language": "ko", "fields": EMPTY_FIELDS})
    project = create(client, "지우기")
    url = f"/api/v1/projects/{project['project_id']}"
    client.post(f"{url}/papers", json={"paper_ids": [paper["paper_id"] for paper in papers]})

    assert client.delete(f"/api/v1/papers/{papers[0]['paper_id']}").status_code == 204

    shown = client.get(url).json()
    assert (shown["paper_count"], [item["paper"]["paper_id"] for item in shown["papers"]]) == (1, [papers[1]["paper_id"]])
    with closing(sqlite3.connect(data_dir / "paperloom.sqlite3")) as connection:
        assert connection.execute("SELECT COUNT(*) FROM paper_cards").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM project_papers WHERE paper_id = ?", (papers[0]["paper_id"],)).fetchone()[0] == 0
