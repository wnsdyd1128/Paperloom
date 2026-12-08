"""papers·source_versions SQL. 호출자가 트랜잭션 경계를 정한다."""

import json
import sqlite3
import uuid

from paperloom.documents.models import PaperOut, Publication, SourceVersionOut, VersionOut
from paperloom.documents.titles import looks_like_filename

# 단일 사용자 로컬 모드의 소유자. 인증 주체 연결은 W07에서 한다.
LOCAL_OWNER_ID = "local"

_SELECT_PAPER = """
SELECT p.paper_id, p.title, p.authors_json, p.year, p.doi, p.publication_json, p.created_at, p.last_opened_at,
       (SELECT json_group_array(name) FROM (
           SELECT t.name FROM paper_tags AS pt JOIN tags AS t ON t.tag_id = pt.tag_id
           WHERE pt.paper_id = p.paper_id ORDER BY t.name)) AS tags_json,
       (SELECT COUNT(*) FROM annotations AS n JOIN anchors AS a ON a.anchor_id = n.anchor_id
           JOIN source_versions AS sv ON sv.version_id = a.version_id
           WHERE sv.paper_id = p.paper_id AND n.owner_id = p.owner_id) AS annotation_count,
       (SELECT COUNT(DISTINCT r.chat_session) FROM answers AS r JOIN context_packets AS k ON k.packet_id = r.packet_id
           WHERE r.owner_id = p.owner_id AND r.discarded_at IS NULL AND r.chat_session IS NOT NULL
             AND json_extract(k.content_json, '$.project') IS NULL
             AND EXISTS (SELECT 1 FROM json_each(k.content_json, '$.sources') AS s
                         WHERE json_extract(s.value, '$.paper_id') = p.paper_id)) AS conversation_count,
       v.version_id, v.sha256, v.size_bytes, v.page_count, v.status, v.status_reason,
       v.created_at AS version_created_at
FROM papers AS p JOIN source_versions AS v ON v.version_id = p.current_version_id
"""


def insert_paper(
    connection: sqlite3.Connection,
    *,
    paper_id: str,
    version_id: str,
    title: str,
    sha256: str,
    size_bytes: int,
    page_count: int,
    storage_ref: str,
    status: str,
    created_at: str,
) -> None:
    connection.execute(
        "INSERT INTO papers (paper_id, owner_id, title, current_version_id, created_at) VALUES (?, ?, ?, ?, ?)",
        (paper_id, LOCAL_OWNER_ID, title, version_id, created_at),
    )
    connection.execute(
        "INSERT INTO source_versions (version_id, paper_id, sha256, size_bytes, page_count, storage_ref, status, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (version_id, paper_id, sha256, size_bytes, page_count, storage_ref, status, created_at),
    )


def find_paper_id_by_sha256(connection: sqlite3.Connection, sha256: str) -> str | None:
    row = connection.execute("SELECT paper_id FROM source_versions WHERE sha256 = ?", (sha256,)).fetchone()
    return row["paper_id"] if row else None


def list_papers(connection: sqlite3.Connection) -> list[PaperOut]:
    # 최근에 연 것 먼저, 연 적이 없으면 등록한 때로 (U6 서재)
    rows = connection.execute(_SELECT_PAPER + " ORDER BY COALESCE(p.last_opened_at, p.created_at) DESC, p.paper_id").fetchall()
    return [_to_paper(row) for row in rows]


def get_paper(connection: sqlite3.Connection, paper_id: str) -> PaperOut | None:
    row = connection.execute(_SELECT_PAPER + " WHERE p.paper_id = ?", (paper_id,)).fetchone()
    return _to_paper(row) if row else None


def get_version(connection: sqlite3.Connection, version_id: str) -> VersionOut | None:
    row = connection.execute(
        "SELECT v.version_id, v.paper_id, v.sha256, v.size_bytes, v.page_count, v.status, v.status_reason, v.created_at"
        " FROM source_versions AS v JOIN papers AS p ON p.paper_id = v.paper_id"
        " WHERE v.version_id = ? AND p.owner_id = ?",
        (version_id, LOCAL_OWNER_ID),
    ).fetchone()
    return VersionOut(**dict(row)) if row else None


def get_storage_ref(connection: sqlite3.Connection, version_id: str) -> str | None:
    row = connection.execute("SELECT storage_ref FROM source_versions WHERE version_id = ?", (version_id,)).fetchone()
    return row["storage_ref"] if row else None


def update_metadata(
    connection: sqlite3.Connection,
    paper_id: str,
    *,
    title: str,
    authors: list[str],
    year: int | None,
    doi: str | None,
    publication: dict | None = None,
) -> bool:
    """사용자가 고친 논문 정보. 지운 DOI는 빈 글로 두어 본문 추출이 다시 채우지 않는다(fill_doi). 아직 서지 조회를 하지 않았으면
    하지 않게 적어 둔다(지운 저자·연도도 다시 채우지 않는다). 출판 정보는 None이면 그대로 두고, 아직 묻지 않았는데(NULL) 모두
    비었으면 조회가 채우게 NULL로 둔다: 조회 전에 제목만 고쳐도 게재처 등은 채워진다. 논문이 없으면 False."""
    stored = None if publication is None else _publication_json(publication)
    cursor = connection.execute(
        "UPDATE papers SET title = ?, authors_json = ?, year = ?, doi = ?, metadata_lookup = COALESCE(metadata_lookup, 'edited'),"
        " publication_json = CASE WHEN ? IS NULL OR (? = '{}' AND publication_json IS NULL) THEN publication_json ELSE ? END"
        " WHERE paper_id = ? AND owner_id = ?",
        (title, json.dumps(authors, ensure_ascii=False), year, doi or "", stored, stored, stored, paper_id, LOCAL_OWNER_ID),
    )
    return cursor.rowcount == 1


def _publication_json(publication: dict) -> str:
    """출판 정보(Publication의 dict)에서 모르는 값을 뺀 JSON"""
    return json.dumps({key: value for key, value in publication.items() if value is not None}, ensure_ascii=False)


def set_tags(connection: sqlite3.Connection, paper_id: str, names: list[str], now: str) -> None:
    """논문의 태그를 names로 바꾼다. 대소문자만 다른 이름은 이미 있는 태그(그 이름)를 쓰고, 아무 논문에도 없는 태그는 지운다."""
    connection.execute("DELETE FROM paper_tags WHERE paper_id = ?", (paper_id,))
    for name in names:
        row = connection.execute("SELECT tag_id FROM tags WHERE owner_id = ? AND name = ?", (LOCAL_OWNER_ID, name)).fetchone()
        tag_id = row["tag_id"] if row else str(uuid.uuid4())
        if row is None:
            connection.execute(
                "INSERT INTO tags (tag_id, owner_id, name, created_at) VALUES (?, ?, ?, ?)", (tag_id, LOCAL_OWNER_ID, name, now)
            )
        connection.execute("INSERT OR IGNORE INTO paper_tags (paper_id, tag_id) VALUES (?, ?)", (paper_id, tag_id))
    connection.execute("DELETE FROM tags WHERE owner_id = ? AND tag_id NOT IN (SELECT tag_id FROM paper_tags)", (LOCAL_OWNER_ID,))


def rename_tag(connection: sqlite3.Connection, name: str, new_name: str) -> bool:
    """태그 이름을 바꾼다(그 태그가 붙은 모든 논문). 대소문자만 다르면 이름만 바꾸고, 이미 있는 다른 태그 이름이면 그 태그로
    합친다(그 태그의 이름을 쓴다). 태그가 없으면 False."""
    row = connection.execute("SELECT tag_id FROM tags WHERE owner_id = ? AND name = ?", (LOCAL_OWNER_ID, name)).fetchone()
    if row is None:
        return False
    target = connection.execute(
        "SELECT tag_id FROM tags WHERE owner_id = ? AND name = ? AND tag_id != ?", (LOCAL_OWNER_ID, new_name, row["tag_id"])
    ).fetchone()
    if target is None:
        connection.execute("UPDATE tags SET name = ? WHERE tag_id = ?", (new_name, row["tag_id"]))
        return True
    connection.execute(
        "INSERT OR IGNORE INTO paper_tags (paper_id, tag_id) SELECT paper_id, ? FROM paper_tags WHERE tag_id = ?", (target["tag_id"], row["tag_id"])
    )
    connection.execute("DELETE FROM paper_tags WHERE tag_id = ?", (row["tag_id"],))
    connection.execute("DELETE FROM tags WHERE tag_id = ?", (row["tag_id"],))
    return True


def delete_tag(connection: sqlite3.Connection, name: str) -> bool:
    """태그를 모든 논문에서 떼고 지운다(논문은 그대로). 태그가 없으면 False."""
    row = connection.execute("SELECT tag_id FROM tags WHERE owner_id = ? AND name = ?", (LOCAL_OWNER_ID, name)).fetchone()
    if row is None:
        return False
    connection.execute("DELETE FROM paper_tags WHERE tag_id = ?", (row["tag_id"],))
    connection.execute("DELETE FROM tags WHERE tag_id = ?", (row["tag_id"],))
    return True


def extracting(connection: sqlite3.Connection, paper_id: str) -> bool:
    """그 논문의 본문을 worker가 지금 추출하는 중(RUNNING)인지"""
    return connection.execute(
        "SELECT 1 FROM parse_runs AS r JOIN source_versions AS v ON v.version_id = r.version_id WHERE v.paper_id = ? AND r.status = 'RUNNING'",
        (paper_id,),
    ).fetchone() is not None


def delete_paper(connection: sqlite3.Connection, paper_id: str) -> list[str] | None:
    """논문과 그 논문의 모든 기록을 지우고 원본 파일 자리(storage_ref)를 돌려준다. 논문이 없으면 None (2026-10-05 서재 지우기).
    외래 키가 연쇄 삭제를 하지 않으므로 다른 모듈의 표도 여기서 딸린 것부터 지운다: 문맥(출처에 그 논문이 든 packet)과
    그 답변(질문에 붙인 이미지 포함)·예전 공유 허락, 대화·대화 이름, 원문 위치와 주석, 쪽 번역, 추출한 본문(검색 색인은 트리거가 지운다)·추출 작업,
    태그(다른 논문에 없는 태그는 함께), 논문 카드(카드가 packet을 가리키므로 packet보다 먼저)와 프로젝트에 든 자리(프로젝트는 남는다).
    프로젝트 대화의 packet은 남긴다: 출처가 프로젝트의 모든 논문이라 지우면 다른 논문을 견준 대화가 통째로 사라진다. 그 대화에서 이
    논문을 짚은 근거는 더는 열리지 않는다(2026-11-30).
    본문 추출 중(RUNNING)인지는 호출자가 먼저 본다."""
    if connection.execute("SELECT 1 FROM papers WHERE paper_id = ? AND owner_id = ?", (paper_id, LOCAL_OWNER_ID)).fetchone() is None:
        return None
    versions = connection.execute("SELECT version_id, storage_ref FROM source_versions WHERE paper_id = ?", (paper_id,)).fetchall()
    connection.execute("DELETE FROM paper_cards WHERE version_id IN (SELECT version_id FROM source_versions WHERE paper_id = ?)", (paper_id,))
    connection.execute("DELETE FROM project_papers WHERE paper_id = ?", (paper_id,))
    packets = [
        row["packet_id"]
        for row in connection.execute(
            "SELECT packet_id FROM context_packets AS p WHERE json_extract(p.content_json, '$.project') IS NULL"
            " AND EXISTS (SELECT 1 FROM json_each(p.content_json, '$.sources') AS s WHERE json_extract(s.value, '$.paper_id') = ?)",
            (paper_id,),
        )
    ]
    for packet_id in packets:
        connection.execute("DELETE FROM answer_images WHERE answer_id IN (SELECT answer_id FROM answers WHERE packet_id = ?)", (packet_id,))
        connection.execute("DELETE FROM answers WHERE packet_id = ?", (packet_id,))
        connection.execute("DELETE FROM share_grants WHERE resource_type = 'packet' AND resource_id = ?", (packet_id,))
        connection.execute("DELETE FROM context_packets WHERE packet_id = ?", (packet_id,))
    connection.execute("DELETE FROM chat_threads WHERE paper_id = ?", (paper_id,))
    connection.execute("DELETE FROM chat_titles WHERE paper_id = ?", (paper_id,))
    for version in versions:
        connection.execute("DELETE FROM annotations WHERE anchor_id IN (SELECT anchor_id FROM anchors WHERE version_id = ?)", (version["version_id"],))
        for table in ("anchors", "page_translations", "text_blocks", "pages", "parse_runs"):  # 문단·쪽이 추출 작업을 가리킨다
            connection.execute(f"DELETE FROM {table} WHERE version_id = ?", (version["version_id"],))
    connection.execute("DELETE FROM paper_tags WHERE paper_id = ?", (paper_id,))
    connection.execute("DELETE FROM tags WHERE owner_id = ? AND tag_id NOT IN (SELECT tag_id FROM paper_tags)", (LOCAL_OWNER_ID,))
    connection.execute("DELETE FROM source_versions WHERE paper_id = ?", (paper_id,))  # papers.current_version_id는 커밋 때 확인한다
    connection.execute("DELETE FROM papers WHERE paper_id = ?", (paper_id,))
    return [version["storage_ref"] for version in versions]


def mark_opened(connection: sqlite3.Connection, paper_id: str, now: str) -> bool:
    """Reader로 연 때를 남긴다. 논문이 없으면 False."""
    cursor = connection.execute(
        "UPDATE papers SET last_opened_at = ? WHERE paper_id = ? AND owner_id = ?", (now, paper_id, LOCAL_OWNER_ID)
    )
    return cursor.rowcount == 1


def fill_doi(connection: sqlite3.Connection, paper_id: str, doi: str) -> None:
    """본문 추출이 찾은 DOI. 아직 DOI를 모르는(NULL) 논문만 채운다: 사용자가 고치거나 지운 값은 그대로 둔다."""
    connection.execute("UPDATE papers SET doi = ? WHERE paper_id = ? AND doi IS NULL", (doi, paper_id))


def titles_with_markup(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    """태그 모양(<…>)이 든 제목의 (paper_id, 제목). 메타데이터 제목을 그대로 저장한 예전 논문."""
    rows = connection.execute("SELECT paper_id, title FROM papers WHERE title LIKE '%<%>%'").fetchall()
    return [(row["paper_id"], row["title"]) for row in rows]


def filename_titles(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    """파일 이름에서 온 것 같은 제목(titles.looks_like_filename)의 (paper_id, 지금 버전 ID). 첫 쪽에서 제목을 찾기 전에 등록한 논문."""
    rows = connection.execute("SELECT paper_id, current_version_id, title FROM papers WHERE owner_id = ?", (LOCAL_OWNER_ID,)).fetchall()
    return [(row["paper_id"], row["current_version_id"]) for row in rows if looks_like_filename(row["title"])]


def fix_title(connection: sqlite3.Connection, paper_id: str, title: str) -> None:
    connection.execute("UPDATE papers SET title = ? WHERE paper_id = ?", (title, paper_id))


def papers_to_look_up(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    """저자·연도나 출판 정보의 서지 조회를 아직 하지 않았고 본문 추출이 끝난 논문의 paper_id, current_version_id, doi(먼저 올린
    것부터). 추출 중이면 DOI·첫 쪽 문단이 아직 없으므로 추출이 끝난 뒤에 본다."""
    return connection.execute(
        "SELECT p.paper_id, p.current_version_id, p.doi FROM papers AS p JOIN source_versions AS v ON v.version_id = p.current_version_id"
        " WHERE (p.metadata_lookup IS NULL OR p.publication_json IS NULL) AND v.status IN ('INDEXED', 'PARTIAL') ORDER BY p.created_at",
    ).fetchall()


def fill_bibliography(
    connection: sqlite3.Connection, paper_id: str, looked_up: str, authors: list[str], year: int | None, publication: dict
) -> None:
    """서지 조회 결과. 아직 묻지 않은 것만 채운다: 저자·연도는 metadata_lookup이 NULL일 때 비어 있는 것만 채우고 물은 식별자
    (looked_up)를 적는다. 출판 정보는 publication_json이 NULL일 때 적는다(찾지 못했으면 빈 정보). 그 사이 사용자가 정보를
    고쳤으면(metadata_lookup = edited, 출판 정보를 적었으면 그 값) 그것은 바꾸지 않는다. SET의 식은 모두 바꾸기 전 값을 본다."""
    connection.execute(
        "UPDATE papers SET authors_json = CASE WHEN metadata_lookup IS NULL AND authors_json = '[]' THEN ? ELSE authors_json END,"
        " year = CASE WHEN metadata_lookup IS NULL THEN COALESCE(year, ?) ELSE year END,"
        " publication_json = COALESCE(publication_json, ?), metadata_lookup = COALESCE(metadata_lookup, ?) WHERE paper_id = ?",
        (json.dumps(authors, ensure_ascii=False), year, _publication_json(publication), looked_up, paper_id),
    )


def papers_without_doi(connection: sqlite3.Connection) -> list[tuple[str, str]]:
    """DOI를 모르는 논문의 (paper_id, 지금 버전 ID)"""
    rows = connection.execute("SELECT paper_id, current_version_id FROM papers WHERE doi IS NULL").fetchall()
    return [(row["paper_id"], row["current_version_id"]) for row in rows]


def _to_paper(row: sqlite3.Row) -> PaperOut:
    return PaperOut(
        paper_id=row["paper_id"],
        title=row["title"],
        authors=json.loads(row["authors_json"]),
        year=row["year"],
        doi=row["doi"] or None,  # 빈 글은 사용자가 지운 DOI다
        publication=Publication.model_validate(json.loads(row["publication_json"] or "{}")),  # NULL은 아직 묻지 않았다
        created_at=row["created_at"],
        tags=json.loads(row["tags_json"]),
        last_opened_at=row["last_opened_at"],
        annotation_count=row["annotation_count"],
        conversation_count=row["conversation_count"],
        current_version=SourceVersionOut(
            version_id=row["version_id"],
            sha256=row["sha256"],
            size_bytes=row["size_bytes"],
            page_count=row["page_count"],
            status=row["status"],
            status_reason=row["status_reason"],
            created_at=row["version_created_at"],
        ),
    )
