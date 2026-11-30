"""프로젝트 대화의 packet 근거 (2026-11-30 사용자 결정: "카드와 지침만 넣고 사용자가 따로 명시하면 그때 기존 서재에서 읽는 것처럼").

늘 넣는 것은 프로젝트의 지침과 넣은 논문들의 카드다(편당 1–2천 자). 논문 본문은 사용자가 원문을 붙인 논문만 Reader의 논문 본문
범위처럼 쪽마다 근거(paper_text)로 넣는다(논문마다 본문 한도까지). 파일을 읽는 도구는 켜지 않는다(ADR 0003 그대로).

근거는 모든 논문의 글이 있는 쪽마다 하나다(논문 차례 = 프로젝트에 넣은 차례, 그 안에서 쪽 차례). 본문을 붙이지 않은 쪽은 글 없이
(paper_page) 두고, 문단 차례(block_ids)는 Reader의 논문 본문과 같게(그 쪽의 모든 문단) 둔다. 그래서 번호는 원문을 붙였는지와
상관없이 같다: 한 대화가 앞 차례에 받은 원문의 [근거 n¶m]을 뒤 차례(새 packet)에 써도 같은 문단이다. 번호는 논문을 넣고 뺄 때만
바뀐다(뒤에 넣은 논문은 앞 번호를 바꾸지 않는다). 카드 줄의 [근거 n¶m]은 카드를 뽑은 packet의 번호라 같은 문단을 찾아 이 packet의
번호로 바꿔 둔다. 답이 그 표시를 옮겨 쓰면 그 논문의 그 문단을 가리킨다(answers.service가 다른 packet처럼 푼다).
모델·외부 서비스를 호출하지 않는다.
"""

import json
import sqlite3
from collections.abc import Callable

from paperloom.answers.service import map_citations
from paperloom.context import repository as packets
from paperloom.context.builder import VersionText, page_texts
from paperloom.context.models import Evidence, Excluded, Limits, PacketProject, PacketProjectPaper, Source
from paperloom.paper_cards.models import FIELDS
from paperloom.projects.service import load_project

ALL_TEXT = 10**9  # 쪽 글을 자르지 않고 읽을 때의 한도(원문 한도는 아래에서 논문마다 따로 센다)

# 판본과 쪽들(None이면 모든 쪽) → 그 쪽들의 문단(context.service.version_text)
ReadText = Callable[[sqlite3.Connection, str, list[int] | None], VersionText]


class ProjectPacketError(Exception):
    def __init__(self, message: str, details: dict) -> None:
        super().__init__(message)
        self.message = message
        self.details = details


def project_context(
    connection: sqlite3.Connection, project_id: str, full_text_papers: list[str], budget: int, read_text: ReadText
) -> tuple[list[Evidence], Limits, list[Source], PacketProject]:
    """(근거, 한도, 출처, 지침·카드). 출처는 프로젝트의 모든 논문이다(카드가 없는 논문도 제목은 보낸다).
    budget은 원문을 붙인 논문마다의 본문 한도다. 한도에 걸린 논문은 그 쪽부터 본문이 빠지고(근거는 글 없이 남는다)
    "넣지 않음"에 그 쪽이 남는다."""
    project = load_project(connection, project_id)
    if project is None:
        raise ProjectPacketError("프로젝트를 찾을 수 없습니다.", {"field": "project_id"})
    members = {item.paper.paper_id for item in project.papers}
    strangers = [paper_id for paper_id in full_text_papers if paper_id not in members]
    if strangers:
        raise ProjectPacketError("프로젝트에 든 논문만 원문을 붙일 수 있습니다.", {"field": "full_text_papers", "paper_ids": strangers})
    evidence: list[Evidence] = []
    excluded: list[Excluded] = []
    sources: list[Source] = []
    papers: list[PacketProjectPaper] = []
    used = 0
    for number, item in enumerate(project.papers, start=1):
        paper, card = item.paper, item.card
        version_id, source_ref = paper.current_version.version_id, f"src_{number}"
        sources.append(Source(source_ref=source_ref, paper_id=paper.paper_id, title=paper.title, version_id=version_id, sha256=paper.current_version.sha256))
        card_evidence = _card_evidence(connection, card.packet_id) if card else []
        lines = {name: [line.text for line in getattr(card.fields, name)] for name in FIELDS} if card else {}
        attached = paper.paper_id in full_text_papers
        pages, spent, left_out = _pages(read_text(connection, version_id, None), version_id, source_ref, budget if attached else None)
        used += spent
        excluded += left_out
        first = len(evidence) + 1
        evidence += [page.model_copy(update={"evidence_id": f"e{first + offset}"}) for offset, page in enumerate(pages)]
        numbers = {page.page_index: (first + offset, page.block_ids) for offset, page in enumerate(pages)}
        rewritten = {name: [map_citations(text, _renumber(card_evidence, numbers)) for text in texts] for name, texts in lines.items()}
        papers.append(PacketProjectPaper(source_ref=source_ref, card=rewritten if card else None, card_created_at=card.created_at if card else None, full_text=attached))
    limits = Limits(
        max_text_chars=budget * len(full_text_papers),
        used_text_chars=used,
        max_images=0,
        used_images=0,
        truncated=any(page.truncated for page in evidence) or any(item.reason == "text_budget" for item in excluded),
        excluded=excluded,
    )
    return evidence, limits, sources, PacketProject(project_id=project.project_id, name=project.name, instructions=project.instructions, papers=papers)


def _card_evidence(connection: sqlite3.Connection, packet_id: str) -> list[dict]:
    """카드를 뽑은 packet의 근거(카드 글의 번호가 가리키는 것)"""
    row = packets.get_packet(connection, packet_id)
    return json.loads(row["content_json"])["evidence"] if row else []


def _pages(text: VersionText, version_id: str, source_ref: str, budget: int | None) -> tuple[list[Evidence], int, list[Excluded]]:
    """한 논문의 글이 있는 쪽마다 근거(쪽 차례, 번호는 아직 붙이지 않음), 넣은 본문 글자 수, 넣지 않은 것. budget이 None이면 원문을
    붙이지 않은 논문이다: 모든 쪽이 글 없이 있다. 아니면 앞쪽부터 한도까지 본문이고, 한도 뒤의 쪽은 글 없이 있다."""
    found, _, missing = page_texts(text, None, ALL_TEXT, source_ref, version_id, 1)
    if budget is None:
        return [_without_text(page) for page in found], 0, []
    pages, excluded = [], [item.model_copy(update={"version_id": version_id}) for item in missing]
    remaining = budget
    for page in found:
        if remaining > 0:
            content = page.text[:remaining]
            remaining -= len(content)
            # 문단 차례는 자르지 않는다: 카드가 이 쪽의 뒤 문단을 짚었을 수 있다
            pages.append(page.model_copy(update={"text": content, "truncated": len(content) < len(page.text)}))
            continue
        if not any(item.reason == "text_budget" for item in excluded):
            excluded.append(Excluded(role="paper_text", anchor_id="", page_index=page.page_index, reason="text_budget", version_id=version_id))
        pages.append(_without_text(page))
    return pages, budget - remaining, excluded


def _without_text(page: Evidence) -> Evidence:
    """본문을 보내지 않은 쪽: 문단 차례만 남긴다(카드의 근거 표시를 그 문단으로 푼다)"""
    return page.model_copy(update={"role": "paper_page", "text": "", "truncated": False, "regions": [], "section": None, "quality_flags": []})


def _renumber(card_evidence: list[dict], numbers: dict[int, tuple[int, list[str]]]) -> Callable[[int, int | None, int | None], str | None]:
    """카드 packet의 (번호, 문단, 범위 끝) → 이 packet의 항목 글. 문단은 같은 문단(block_id)을 찾는다. 다시 추출해 그 문단이
    없어졌으면 쪽만 짚고, 그 쪽이 없으면(번호가 카드 packet에 없음) 그 항목을 뺀다."""

    def replace(number: int, paragraph: int | None, end: int | None) -> str | None:
        if not 1 <= number <= len(card_evidence):
            return None
        source = card_evidence[number - 1]
        target = numbers.get(source["page_index"])
        if target is None:
            return None
        new_number, blocks = target

        def moved(paragraph: int | None) -> int | None:
            ids = source.get("block_ids") or []
            if paragraph is None or not 1 <= paragraph <= len(ids) or ids[paragraph - 1] not in blocks:
                return None
            return blocks.index(ids[paragraph - 1]) + 1

        start = moved(paragraph)
        last = moved(end) if start else None
        if start and last and last > start:
            return f"{new_number}¶{start}–{last}"
        return f"{new_number}¶{start}" if start else str(new_number)

    return replace
