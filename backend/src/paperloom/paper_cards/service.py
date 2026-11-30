"""논문 카드 읽기·저장 (2026-11-29 사용자 요청). 모델을 부르지 않는다.

카드는 판본마다 하나이고 다시 만들면 바뀐다. 카드 글의 [근거 n¶m]은 읽을 때 카드를 뽑은 packet의 근거로 풀어 원문 위치
(쪽·문단)를 붙인다(답변과 같은 방식, answers.service). packet에 없는 번호는 위치 없이 글자로 남는다.
"""

import json
from contextlib import closing
from pathlib import Path

from paperloom.answers.models import Citation
from paperloom.answers.service import cited_items
from paperloom.context import repository as packets
from paperloom.documents import repository as documents
from paperloom.infrastructure.clock import utc_now
from paperloom.infrastructure.database.sqlite import connect
from paperloom.paper_cards.models import FIELDS, CardFieldsOut, CardItem, PaperCardIn, PaperCardOut


class VersionNotFound(Exception):
    """판본이 없다."""


class InvalidCard(Exception):
    def __init__(self, message: str, details: dict) -> None:
        super().__init__(message)
        self.message = message
        self.details = details


class CardService:
    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path

    def get(self, version_id: str) -> PaperCardOut | None:
        """그 판본의 카드. 만들지 않았으면 None."""
        with closing(connect(self._db_path)) as connection:
            if documents.get_version(connection, version_id) is None:
                raise VersionNotFound()
            return self.find(connection, version_id)

    def put(self, version_id: str, body: PaperCardIn) -> PaperCardOut:
        """카드를 바꾼다. packet은 이 판본의 논문 본문(범위 paper)이어야 한다."""
        with closing(connect(self._db_path)) as connection, connection:
            if documents.get_version(connection, version_id) is None:
                raise VersionNotFound()
            row = packets.get_packet(connection, body.packet_id)
            content = json.loads(row["content_json"]) if row else None
            if content is None or content.get("scope") != "paper" or [source["version_id"] for source in content["sources"]] != [version_id]:
                raise InvalidCard("카드는 이 판본의 논문 본문 문맥에서 뽑아야 합니다.", {"field": "packet_id"})
            connection.execute(
                "INSERT INTO paper_cards (version_id, packet_id, language, model, fields_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (version_id) DO UPDATE SET packet_id = excluded.packet_id, language = excluded.language,"
                " model = excluded.model, fields_json = excluded.fields_json, created_at = excluded.created_at",
                (version_id, body.packet_id, body.language, body.model, body.fields.model_dump_json(), utc_now()),
            )
        saved = self.get(version_id)
        assert saved is not None
        return saved

    @staticmethod
    def find(connection, version_id: str) -> PaperCardOut | None:
        """연결 안에서 카드를 읽는다(프로젝트 화면이 논문마다 부른다)."""
        row = connection.execute(
            "SELECT c.packet_id, c.language, c.model, c.fields_json, c.created_at, k.content_json, v.paper_id"
            " FROM paper_cards AS c JOIN context_packets AS k ON k.packet_id = c.packet_id"
            " JOIN source_versions AS v ON v.version_id = c.version_id WHERE c.version_id = ?",
            (version_id,),
        ).fetchone()
        if row is None:
            return None
        content = json.loads(row["content_json"])
        stored = json.loads(row["fields_json"])
        fields = {name: [CardItem(text=text, citations=_citations(text, content)) for text in stored[name]] for name in FIELDS}
        return PaperCardOut(
            version_id=version_id,
            paper_id=row["paper_id"],
            packet_id=row["packet_id"],
            language=row["language"],
            model=row["model"],
            created_at=row["created_at"],
            fields=CardFieldsOut(**fields),
        )


def _citations(text: str, content: dict) -> list[Citation]:
    """글의 [근거 n¶m] 가운데 packet에 있는 근거. 문단이 그 근거에 없으면 문단 없이(그 쪽) 가리킨다."""
    evidence = content["evidence"]
    papers = {source["source_ref"]: source["paper_id"] for source in content["sources"]}
    found = []
    for number, paragraph in cited_items(text):
        if not 1 <= number <= len(evidence):
            continue
        item = evidence[number - 1]
        blocks = item.get("block_ids") or []
        paragraph = paragraph if paragraph and paragraph <= len(blocks) else None
        citation = Citation(
            number=number,
            paragraph=paragraph,
            evidence_id=item["evidence_id"],
            role=item["role"],
            page_index=item["page_index"],
            paper_id=papers[item["source_ref"]],
            version_id=item["version_id"],
            anchor_id=item["anchor_id"],
            block_id=blocks[paragraph - 1] if paragraph else item["block_id"],
        )
        if citation not in found:
            found.append(citation)
    return found
