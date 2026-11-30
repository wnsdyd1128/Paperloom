"""프로젝트 만들기·바꾸기·논문 넣고 빼기 (2026-11-29 사용자 요청). 모델을 부르지 않는다."""

import sqlite3
import uuid
from contextlib import closing
from pathlib import Path

from paperloom.documents import repository as documents
from paperloom.documents.repository import LOCAL_OWNER_ID
from paperloom.infrastructure.clock import utc_now
from paperloom.infrastructure.database.sqlite import connect
from paperloom.paper_cards.service import CardService
from paperloom.projects.models import MAX_PROJECT_PAPERS, ProjectIn, ProjectOut, ProjectPaper, ProjectPatch, ProjectSummary

_SUMMARY = """
SELECT p.project_id, p.name, p.instructions, p.created_at, p.updated_at,
       (SELECT COUNT(*) FROM project_papers AS m WHERE m.project_id = p.project_id) AS paper_count
FROM projects AS p
"""


class ProjectExists(Exception):
    """같은 이름의 프로젝트가 있다."""


class UnknownPapers(Exception):
    def __init__(self, paper_ids: list[str]) -> None:
        super().__init__(", ".join(paper_ids))
        self.paper_ids = paper_ids


class TooManyPapers(Exception):
    def __init__(self, count: int) -> None:
        super().__init__(str(count))
        self.count = count


class ProjectService:
    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path

    def summaries(self) -> list[ProjectSummary]:
        with closing(connect(self._db_path)) as connection:
            rows = connection.execute(f"{_SUMMARY} WHERE p.owner_id = ? ORDER BY p.updated_at DESC, p.name", (LOCAL_OWNER_ID,)).fetchall()
        return [ProjectSummary(**dict(row)) for row in rows]

    def create(self, body: ProjectIn) -> ProjectOut:
        project_id, now = str(uuid.uuid4()), utc_now()
        with closing(connect(self._db_path)) as connection, connection:
            try:
                connection.execute(
                    "INSERT INTO projects (project_id, owner_id, name, instructions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (project_id, LOCAL_OWNER_ID, body.name, body.instructions, now, now),
                )
            except sqlite3.IntegrityError:
                raise ProjectExists() from None
        return self._get(project_id)

    def get(self, project_id: str) -> ProjectOut | None:
        with closing(connect(self._db_path)) as connection:
            return load_project(connection, project_id)

    def update(self, project_id: str, patch: ProjectPatch) -> ProjectOut | None:
        with closing(connect(self._db_path)) as connection, connection:
            if not _exists(connection, project_id):
                return None
            changes = {key: value for key, value in (("name", patch.name), ("instructions", patch.instructions)) if value is not None}
            assignments = ", ".join(f"{key} = ?" for key in changes)
            try:
                connection.execute(f"UPDATE projects SET {assignments}, updated_at = ? WHERE project_id = ?", (*changes.values(), utc_now(), project_id))
            except sqlite3.IntegrityError:
                raise ProjectExists() from None
        return self._get(project_id)

    def delete(self, project_id: str) -> bool:
        """프로젝트와 그 대화를 지운다(대화의 답은 버린다: 다른 대화를 지울 때와 같이 지우지 않고 버린 때를 남긴다). 논문과 카드는
        서재에 남는다."""
        with closing(connect(self._db_path)) as connection, connection:
            if not _exists(connection, project_id):
                return False
            connection.execute(
                "UPDATE answers SET discarded_at = ? WHERE discarded_at IS NULL AND packet_id IN"
                " (SELECT packet_id FROM context_packets WHERE json_extract(content_json, '$.project.project_id') = ?)",
                (utc_now(), project_id),
            )
            connection.execute("DELETE FROM project_chat_titles WHERE project_id = ?", (project_id,))
            connection.execute("DELETE FROM project_papers WHERE project_id = ?", (project_id,))
            connection.execute("DELETE FROM projects WHERE project_id = ?", (project_id,))
        return True

    def add_papers(self, project_id: str, paper_ids: list[str]) -> ProjectOut | None:
        """논문을 넣는다(넣은 차례 끝에). 이미 든 논문은 그대로다. 서재에 없는 논문이 있으면 아무것도 넣지 않는다."""
        wanted = list(dict.fromkeys(paper_ids))
        with closing(connect(self._db_path)) as connection, connection:
            if not _exists(connection, project_id):
                return None
            missing = [paper_id for paper_id in wanted if documents.get_paper(connection, paper_id) is None]
            if missing:
                raise UnknownPapers(missing)
            members = {row["paper_id"] for row in connection.execute("SELECT paper_id FROM project_papers WHERE project_id = ?", (project_id,))}
            new = [paper_id for paper_id in wanted if paper_id not in members]
            if len(members) + len(new) > MAX_PROJECT_PAPERS:
                raise TooManyPapers(len(members) + len(new))
            now = utc_now()
            connection.executemany("INSERT INTO project_papers (project_id, paper_id, added_at) VALUES (?, ?, ?)", [(project_id, paper_id, now) for paper_id in new])
            if new:
                connection.execute("UPDATE projects SET updated_at = ? WHERE project_id = ?", (now, project_id))
        return self._get(project_id)

    def remove_paper(self, project_id: str, paper_id: str) -> bool:
        """논문을 프로젝트에서 뺀다(서재에서 지우지 않는다). 프로젝트가 없으면 False. 들지 않은 논문이면 그대로 True."""
        with closing(connect(self._db_path)) as connection, connection:
            if not _exists(connection, project_id):
                return False
            removed = connection.execute("DELETE FROM project_papers WHERE project_id = ? AND paper_id = ?", (project_id, paper_id)).rowcount
            if removed:
                connection.execute("UPDATE projects SET updated_at = ? WHERE project_id = ?", (utc_now(), project_id))
        return True

    def _get(self, project_id: str) -> ProjectOut:
        project = self.get(project_id)
        assert project is not None
        return project


def _exists(connection: sqlite3.Connection, project_id: str) -> bool:
    return connection.execute("SELECT 1 FROM projects WHERE project_id = ? AND owner_id = ?", (project_id, LOCAL_OWNER_ID)).fetchone() is not None


def load_project(connection: sqlite3.Connection, project_id: str) -> ProjectOut | None:
    """연결 안에서 프로젝트를 읽는다(프로젝트 대화의 packet도 이것으로 지침·논문·카드를 읽는다, context.project)."""
    row = connection.execute(f"{_SUMMARY} WHERE p.project_id = ? AND p.owner_id = ?", (project_id, LOCAL_OWNER_ID)).fetchone()
    if row is None:
        return None
    members = connection.execute(
        "SELECT paper_id, added_at FROM project_papers WHERE project_id = ? ORDER BY added_at, rowid", (project_id,)
    ).fetchall()
    papers = []
    for member in members:
        paper = documents.get_paper(connection, member["paper_id"])
        if paper is not None:
            card = CardService.find(connection, paper.current_version.version_id)
            papers.append(ProjectPaper(paper=paper, card=card, added_at=member["added_at"]))
    return ProjectOut(**dict(row), papers=papers)
