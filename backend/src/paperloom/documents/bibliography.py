"""논문 서지 조회 (2026-11-16 사용자 결정: D5의 "외부 조회 없음"을 바꿔, 비어 있는 저자·연도를 DOI·arXiv 번호로 물어 채운다).

DOI가 있으면 Crossref(api.crossref.org)에, 없거나 Crossref에 없으면 첫 쪽의 arXiv 번호로 arXiv API(export.arxiv.org)에 묻는다.
arXiv DOI(10.48550/arXiv.…)는 Crossref에 없으므로 arXiv에 묻는다. 밖으로 나가는 것은 이 식별자뿐이다.
arXiv 번호는 여백의 세로 표기(arXiv:1706.03762v7 [cs.CL] 2 Aug 2023)에 있다. 이 표기는 글자마다 문단이 되고(side_text) 읽는
차례가 쪽 위에서 아래라, 아래에서 위로(돌린 방향에 따라 위에서 아래로) 이어 읽는다. 서재의 arXiv 논문 넷에서 맞았다.
연도는 Crossref의 issued(처음 나온 해), arXiv의 published(첫 판을 올린 해)다.
2026-12-08 사용자 결정(인용 내보내기)으로 출판 정보(documents.models.Publication: 유형·게재처·권·호·쪽·논문 번호·출판사·월·
arXiv 번호)도 읽는다. 같은 응답에 들어 있어 더 묻지 않는다.
"""

import html
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree
from dataclasses import dataclass, field

from paperloom import __version__
from paperloom.documents.block_kinds import REFERENCE, SIDE_TEXT
from paperloom.documents.models import ARXIV_PATTERN, MAX_NUMBER, MAX_PUBLISHER, MAX_VENUE

_ARXIV = re.compile(r"arXiv:\s*(\d{4}\.\d{4,5}|[a-z][a-z.-]*/\d{7})(?:v\d+)?", re.IGNORECASE)
_ARXIV_DOI = re.compile(r"^10\.48550/arxiv\.(.+)$", re.IGNORECASE)
_ATOM = "{http://www.w3.org/2005/Atom}"
MAX_AUTHORS = 100  # 논문 정보 고치기(documents.models.MetadataIn)와 같은 한도
MAX_NAME = 300
TIMEOUT_SECONDS = 15
MAX_BYTES = 10_000_000  # Crossref 응답은 참고문헌 목록까지 담아 수백 KB가 되기도 한다


_ARXIV_ABS = re.compile(r"/abs/(.+?)(?:v\d+)?$")
_MARKUP = re.compile(r"<[^>]+>")  # Crossref 글에 든 JATS·HTML 태그(<i>, <sub> 등)
# Crossref 유형 → Publication.type. 목록에 없는 유형(책·학위논문·데이터 등)은 misc다.
_CROSSREF_TYPES = {
    "journal-article": "article",
    "proceedings-article": "inproceedings",
    "posted-content": "preprint",
    "book-chapter": "chapter",
    "book-section": "chapter",
    "book-part": "chapter",
    "report": "report",
    "report-component": "report",
}


@dataclass(frozen=True)
class Record:
    authors: list[str]
    year: int | None
    publication: dict = field(default_factory=dict)  # Publication의 값 가운데 아는 것만


def find_arxiv_id(blocks: list[dict]) -> str | None:
    """첫 쪽 문단(text·regions·quality_flags, 읽는 차례)에서 arXiv 번호(판 번호 없이). 없으면 None."""
    side = sorted(
        (block for block in blocks if SIDE_TEXT in block["quality_flags"] and block["regions"]),
        key=lambda block: min(region[1] for region in block["regions"]),
    )
    stamps = ["".join(block["text"] for block in reversed(side)), "".join(block["text"] for block in side)]
    # 가로 글(머리글의 "Preprint. arXiv:…" 등)도 보되, 참고문헌이 인용한 다른 논문의 번호는 집지 않는다
    for text in [*stamps, *(block["text"] for block in blocks if REFERENCE not in block["quality_flags"])]:
        if match := _ARXIV.search(text):
            return match.group(1)
    return None


def identifiers(doi: str | None, blocks: list[dict]) -> list[tuple[str, str]]:
    """물을 차례: ("doi", DOI), ("arxiv", 번호). doi는 논문의 DOI(없거나 사용자가 지웠으면 None·빈 글), blocks는 첫 쪽 문단."""
    found: list[tuple[str, str]] = []
    if doi and (match := _ARXIV_DOI.match(doi)):
        found.append(("arxiv", match.group(1)))
    elif doi:
        found.append(("doi", doi))
    if (arxiv := find_arxiv_id(blocks)) and ("arxiv", arxiv) not in found:
        found.append(("arxiv", arxiv))
    return found


def crossref_record(body: dict) -> Record:
    """Crossref works 응답의 저자, 처음 나온 해, 출판 정보. 월은 해와 같은 날짜에서 읽는다."""
    message = body.get("message") or {}
    authors = [_crossref_name(author) for author in message.get("author") or []]
    year = month = None
    for key in ("issued", "published", "published-print", "published-online", "created"):
        parts = (message.get(key) or {}).get("date-parts") or []
        if parts and parts[0] and isinstance(parts[0][0], int):
            year = parts[0][0]
            month = parts[0][1] if len(parts[0]) > 1 and isinstance(parts[0][1], int) and 1 <= parts[0][1] <= 12 else None
            break
    kind = message.get("type")
    publication = {
        "type": _CROSSREF_TYPES.get(kind, "misc") if isinstance(kind, str) and kind else None,
        "venue": _text((message.get("container-title") or [None])[0], MAX_VENUE),
        "volume": _text(message.get("volume"), MAX_NUMBER),
        "issue": _text(message.get("issue"), MAX_NUMBER),
        "pages": _text(message.get("page"), MAX_NUMBER),
        "article_number": _text(message.get("article-number"), MAX_NUMBER),
        "publisher": _text(message.get("publisher"), MAX_PUBLISHER),
        "month": month,
    }
    return _record(authors, year, publication)


def _text(value: object, limit: int) -> str | None:
    """Crossref 글: 태그와 HTML 개체를 풀고 빈칸을 하나로 모아 limit 글자로 자른다. 글이 아니거나 비었으면 None."""
    if not isinstance(value, str | int):
        return None
    text = " ".join(html.unescape(_MARKUP.sub("", str(value))).split())[:limit].strip()
    return text or None


def _crossref_name(author: dict) -> str:
    if author.get("name"):  # 단체 저자
        return author["name"]
    return " ".join(part for part in (author.get("given"), author.get("family")) if part)


def arxiv_record(text: str) -> Record | None:
    """arXiv API(Atom) 응답의 저자, 첫 판을 올린 해, 프리프린트 번호(판 번호 없이). 그런 번호가 없으면 None."""
    entry = ElementTree.fromstring(text).find(f"{_ATOM}entry")
    if entry is None:
        return None
    entry_id = entry.findtext(f"{_ATOM}id") or ""
    if "/api/errors" in entry_id:
        return None
    authors = [author.findtext(f"{_ATOM}name") or "" for author in entry.findall(f"{_ATOM}author")]
    published = (entry.findtext(f"{_ATOM}published") or "")[:4]
    # 저장한 출판 정보는 읽을 때 다시 검사하므로(Publication) 꼴이 맞는 번호만 둔다
    number = match.group(1) if (match := _ARXIV_ABS.search(entry_id)) and re.match(ARXIV_PATTERN, match.group(1)) else None
    record = _record(authors, int(published) if published.isdigit() else None, {"type": "preprint", "arxiv": number})
    return record if record.authors or record.year else None


def _record(authors: list[str], year: int | None, publication: dict | None = None) -> Record:
    names = [" ".join(name.split())[:MAX_NAME] for name in authors]
    return Record(
        [name for name in names if name][:MAX_AUTHORS],
        year if year is not None and 1000 <= year <= 2100 else None,
        {key: value for key, value in (publication or {}).items() if value is not None},
    )


def fetch(kind: str, value: str) -> Record | None:
    """식별자(identifiers의 한 항목)로 서지를 묻는다. 그런 논문이 없으면 None.
    네트워크·서버 오류는 OSError, 알아볼 수 없는 응답은 ValueError·ElementTree.ParseError다(나중에 다시 묻는다)."""
    if kind == "doi":
        try:
            body = _get("https://api.crossref.org/works/" + urllib.parse.quote(value, safe="/"))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            raise
        return crossref_record(json.loads(body))
    return arxiv_record(_get("https://export.arxiv.org/api/query?" + urllib.parse.urlencode({"id_list": value})).decode("utf-8"))


def _get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": f"Paperloom/{__version__}"})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read(MAX_BYTES)
