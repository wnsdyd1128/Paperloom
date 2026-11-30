"""프로젝트 대화 (2026-11-30 사용자 요청 "프로젝트에서도 대화 기능이 있었으면 해", 결정 "카드와 지침만 넣고 사용자가 따로 명시하면
그때 기존 서재에서 읽는 것처럼 읽어").

프로젝트 대화의 packet(범위 project)은 지침과 넣은 논문들의 카드를 늘 담고, 사용자가 원문을 붙인 논문만 Reader의 논문 본문처럼
쪽마다 근거로 담는다. 근거는 모든 논문의 글이 있는 쪽마다 하나라 번호는 원문을 붙였는지와 상관없다. 카드 줄의 [근거 n¶m]은 이
packet의 번호로 바꿔 두어, 답이 옮겨 쓰면 그 논문의 그 문단을 가리킨다.
프로젝트 대화는 프로젝트에 딸린다: 논문마다의 대화·답변 화면에는 나오지 않고, 프로젝트를 지우면 버린다.
"""

import uuid

from test_projects import EMPTY_FIELDS, app, client, create, data_dir, paper_packet, papers, upload  # noqa: F401 (pytest fixture)


def add(client, project: dict, *members: dict) -> dict:
    response = client.post(f"/api/v1/projects/{project['project_id']}/papers", json={"paper_ids": [paper["paper_id"] for paper in members]})
    assert response.status_code == 200, response.text
    return response.json()


def put_card(client, paper: dict, **fields: list[str]) -> dict:
    version_id = paper["current_version"]["version_id"]
    packet = paper_packet(client, version_id)
    body = {"packet_id": packet["packet_id"], "model": "sonnet", "language": "ko", "fields": {**EMPTY_FIELDS, **fields}}
    response = client.put(f"/api/v1/versions/{version_id}/card", json=body)
    assert response.status_code == 200, response.text
    return packet


def ask(client, project: dict, full_text: list[dict] = (), **extra):
    body = {"intent": "ask", "question": "두 논문의 기법을 견줘 주세요", "scope": "project", "project_id": project["project_id"]}
    return client.post("/api/v1/context-packets", json={**body, "full_text_papers": [paper["paper_id"] for paper in full_text], **extra})


def save_answer(client, packet: dict, markdown: str, session: str | None = None) -> dict:
    handed = client.patch(f"/api/v1/context-packets/{packet['packet_id']}", json={"status": "HANDED_OFF", "handoff_method": "claude_code"})
    assert handed.status_code == 200, handed.text
    body = {"markdown": markdown, "prompt": packet["question"], "session_id": session or str(uuid.uuid4())}
    response = client.post(f"/api/v1/context-packets/{packet['packet_id']}/answers", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def carded_project(client, papers) -> dict:
    """navigation(글이 있는 쪽 4)·digital(5) 프로젝트. 이 packet의 근거는 navigation 1–4쪽 → 1–4, digital 1–5쪽 → 5–9다.
    navigation 카드는 1·2쪽을, digital 카드는 2쪽을 짚는다(카드 packet의 근거 n = n쪽)."""
    navigation, digital = papers
    project = create(client, "캐시 스케줄링", "목표와 기법을 표로 견준다")
    add(client, project, navigation, digital)
    put_card(client, navigation, goal=["navigation의 목표 [근거 2¶3]"], method=["navigation의 기법 [근거 1¶2–3]"], limitations=["없는 근거 [근거 9]"])
    put_card(client, digital, results=["digital의 결과 [근거 2¶4]"])
    return project


def test_a_project_packet_holds_the_instructions_and_every_card_with_marks_in_its_own_numbers(client, papers):
    navigation, digital = papers
    project = carded_project(client, papers)

    response = ask(client, project)

    assert response.status_code == 201, response.text
    packet = response.json()
    assert (packet["scope"], packet["project"]["name"], packet["project"]["instructions"]) == ("project", "캐시 스케줄링", "목표와 기법을 표로 견준다")
    assert [source["paper_id"] for source in packet["sources"]] == [navigation["paper_id"], digital["paper_id"]]
    # 본문을 붙이지 않아 모든 쪽이 글 없이 있다
    assert [(item["source_ref"], item["page_index"], item["role"], item["text"]) for item in packet["evidence"]] == [
        *(("src_1", page, "paper_page", "") for page in range(4)),
        *(("src_2", page, "paper_page", "") for page in range(5)),
    ]
    cards = [paper["card"] for paper in packet["project"]["papers"]]
    assert (cards[0]["goal"], cards[0]["method"], cards[0]["limitations"]) == (
        ["navigation의 목표 [근거 2¶3]"],
        ["navigation의 기법 [근거 1¶2–3]"],
        ["없는 근거"],  # 카드 packet에 없는 번호는 뺀다
    )
    assert cards[1]["results"] == ["digital의 결과 [근거 6¶4]"]
    assert [paper["full_text"] for paper in packet["project"]["papers"]] == [False, False]

    text = client.get(f"/api/v1/context-packets/{packet['packet_id']}/export.md", params={"images": "attached"}).text
    assert "## 프로젝트 「캐시 스케줄링」" in text and "목표와 기법을 표로 견준다" in text
    assert f"### 논문 2. {digital['title']}" in text and "  - digital의 결과 [근거 6¶4]" in text
    assert "- 데이터·지표: 논문에서 찾지 못함" in text
    assert "## 원문" not in text  # 붙인 원문이 없다


def test_an_answer_that_copies_card_marks_points_to_those_papers_paragraphs(client, papers):
    navigation, digital = papers
    project = carded_project(client, papers)
    packet = ask(client, project).json()

    answer = save_answer(client, packet, "digital은 결과가 낫다 [근거 6¶4]. navigation은 [근거 1¶2]를 쓴다.")

    reader = {paper["paper_id"]: paper_packet(client, paper["current_version"]["version_id"]) for paper in papers}
    found = [(item["paper_id"], item["page_index"], item["block_id"], item["role"]) for item in answer["citations"]]
    assert found == [
        (digital["paper_id"], 1, reader[digital["paper_id"]]["evidence"][1]["block_ids"][3], "paper_page"),
        (navigation["paper_id"], 0, reader[navigation["paper_id"]]["evidence"][0]["block_ids"][1], "paper_page"),
    ]
    assert (answer["project_id"], answer["full_text_papers"]) == (project["project_id"], [])
    attached = save_answer(client, ask(client, project, [digital]).json(), "원문을 봤다 [근거 6¶4]", answer["session_id"])
    assert attached["full_text_papers"] == [digital["paper_id"]]  # 웹이 같은 대화에 그 원문을 다시 보내지 않는다


def test_attaching_a_paper_sends_its_pages_like_the_reader_paper_scope_under_the_same_numbers(client, papers):
    navigation, digital = papers
    project = carded_project(client, papers)
    before = ask(client, project).json()

    packet = ask(client, project, [digital]).json()

    reader = paper_packet(client, digital["current_version"]["version_id"])
    attached = [item for item in packet["evidence"] if item["source_ref"] == "src_2"]
    assert [(item["role"], item["page_index"], item["text"], item["block_ids"]) for item in attached] == [
        ("paper_text", item["page_index"], item["text"], item["block_ids"]) for item in reader["evidence"]
    ]
    # 원문을 붙여도 번호는 같다: 앞 차례에 받은 근거 표시를 다음 차례에 써도 같은 문단이다
    assert [(item["page_index"], item["block_ids"]) for item in packet["evidence"]] == [(item["page_index"], item["block_ids"]) for item in before["evidence"]]
    assert packet["project"]["papers"][1]["card"]["results"] == ["digital의 결과 [근거 6¶4]"]
    assert packet["limits"]["used_text_chars"] == sum(len(item["text"]) for item in attached)
    text = client.get(f"/api/v1/context-packets/{packet['packet_id']}/export.md").text
    assert "## 원문 (사용자가 붙인 논문)" in text
    assert f"### [근거 5] 논문 본문 · {digital['title']} · 1쪽" in text
    assert f"### [근거 1] 논문 본문 · {navigation['title']}" not in text  # 붙이지 않은 논문의 쪽은 글에 없다


def test_a_project_packet_is_only_for_a_project_and_the_papers_in_it(client, papers, app):
    navigation, digital = papers
    project = create(client, "한 편")
    add(client, project, navigation)

    assert ask(client, project, [digital]).json()["details"]["field"] == "full_text_papers"  # 프로젝트에 없는 논문
    assert ask(client, {"project_id": "nope"}).json()["details"]["field"] == "project_id"
    assert ask(client, project, version_id=navigation["current_version"]["version_id"]).status_code == 422
    assert ask(client, project, [navigation, navigation]).status_code == 422
    assert ask(client, project, [navigation], scope="paper").status_code == 422  # 원문 붙이기는 프로젝트 범위에만
    many = [upload(app, client, name) for name in ("text-mixed.pdf", "text-tight.pdf", "text-parts.pdf")]
    add(client, project, *many)
    assert ask(client, project, [navigation, *many]).status_code == 422  # 한 차례에 셋까지


def test_project_answers_belong_to_the_project_and_not_to_each_papers_conversations(client, papers):
    navigation, digital = papers
    project = carded_project(client, papers)
    session = str(uuid.uuid4())
    save_answer(client, ask(client, project).json(), "첫 답 [근거 1]", session)

    listed = client.get("/api/v1/answers", params={"project_id": project["project_id"]}).json()["answers"]
    assert [answer["session_id"] for answer in listed] == [session]
    assert client.get("/api/v1/answers", params={"paper_id": navigation["paper_id"]}).json()["answers"] == []
    assert client.get("/api/v1/conversations").json()["conversations"] == []  # 답변 화면은 논문의 대화만
    assert [paper["conversation_count"] for paper in client.get("/api/v1/papers").json()["papers"]] == [0, 0]


def test_a_project_conversation_is_renamed_and_forked_within_its_project(client, papers):
    navigation, _ = papers
    project = carded_project(client, papers)
    parent, fork = str(uuid.uuid4()), str(uuid.uuid4())
    first = save_answer(client, ask(client, project).json(), "첫 답", parent)
    save_answer(client, ask(client, project).json(), "갈래 답", fork)
    owner = {"project_id": project["project_id"]}

    assert client.put(f"/api/v1/chat-sessions/{parent}/title", json={**owner, "title": "  기법   비교 "}).json()["title"] == "기법 비교"
    forked = client.put(f"/api/v1/chat-sessions/{fork}/fork", json={**owner, "parent_session_id": parent, "title": "갈래", "fork_answer_id": first["answer_id"]})
    assert forked.status_code == 200, forked.text

    sessions = client.get("/api/v1/chat-sessions", params=owner).json()["sessions"]
    assert sorted((item["session_id"], item["title"], item["parent_session_id"]) for item in sessions) == sorted([(parent, "기법 비교", None), (fork, "갈래", parent)])
    assert client.get("/api/v1/chat-sessions", params={"paper_id": navigation["paper_id"]}).json()["sessions"] == []
    # 논문 대화로는 이 대화를 고치지 못하고, 논문과 프로젝트는 하나만 준다
    assert client.put(f"/api/v1/chat-sessions/{parent}/title", json={"paper_id": navigation["paper_id"], "title": "x"}).status_code == 404
    assert client.put(f"/api/v1/chat-sessions/{parent}/title", json={**owner, "paper_id": navigation["paper_id"], "title": "x"}).status_code == 422
    assert client.get("/api/v1/chat-sessions").status_code == 422


def test_deleting_a_paper_keeps_project_conversations_and_deleting_the_project_discards_them(client, papers):
    navigation, digital = papers
    project = carded_project(client, papers)
    session = str(uuid.uuid4())
    save_answer(client, ask(client, project).json(), "답 [근거 6]", session)
    client.put(f"/api/v1/chat-sessions/{session}/title", json={"project_id": project["project_id"], "title": "이름"})

    assert client.delete(f"/api/v1/papers/{digital['paper_id']}").status_code == 204
    kept = client.get("/api/v1/answers", params={"project_id": project["project_id"]}).json()["answers"]
    assert [answer["session_id"] for answer in kept] == [session]  # 다른 논문을 견준 대화는 남는다

    assert client.delete(f"/api/v1/projects/{project['project_id']}").status_code == 204
    assert client.get("/api/v1/answers", params={"session_id": session}).json()["answers"] == []
    assert client.get("/api/v1/chat-sessions", params={"project_id": project["project_id"]}).json()["sessions"] == []
