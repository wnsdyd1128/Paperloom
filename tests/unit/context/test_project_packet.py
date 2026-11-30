"""프로젝트 대화 packet의 쪽 근거 (2026-11-30, context.project): 글이 있는 쪽마다 근거가 있어 번호가 원문을 붙였는지와 상관없다.
원문을 붙인 논문은 앞쪽부터 본문 한도까지 글이 있고, 나머지 쪽은 글 없이 문단 차례만 있다. 카드 줄의 근거 표시는 같은 문단을
찾아 이 packet의 번호로 바꾼다."""

from paperloom.answers.service import map_citations
from paperloom.context.builder import Block, VersionText
from paperloom.context.project import _pages, _renumber


def block(block_id: str, page: int, text: str) -> Block:
    return Block(block_id, page, text, ((0.1, 0.4, 0.9, 0.42),), (), line_height=0.02)


TEXT = VersionText(
    extracted=True,
    pages={0: ("usable", ()), 1: ("usable", ()), 2: ("usable", ())},
    blocks=[block("a", 0, "A" * 30), block("b", 0, "B" * 30), block("c", 1, "C" * 30), block("d", 2, "D" * 30)],
)


def test_an_attached_paper_fills_the_limit_from_the_front_and_keeps_later_pages_without_text():
    pages, spent, excluded = _pages(TEXT, "v", "src_1", 40)

    assert spent == 40
    assert [(page.page_index, page.role) for page in pages] == [(0, "paper_text"), (1, "paper_page"), (2, "paper_page")]
    first, later, last = pages
    assert (first.text, first.truncated, first.block_ids) == ("A" * 30 + "\n\n" + "B" * 8, True, ["a", "b"])  # 문단 차례는 자르지 않는다
    assert (later.text, later.block_ids, later.regions, last.block_ids) == ("", ["c"], [], ["d"])
    assert [(item.page_index, item.reason, item.version_id) for item in excluded] == [(1, "text_budget", "v")]  # 한도에 걸린 쪽부터


def test_a_paper_without_attached_text_has_every_page_without_text():
    pages, spent, excluded = _pages(TEXT, "v", "src_1", None)

    assert (spent, excluded) == (0, [])
    assert [(page.page_index, page.role, page.text, page.block_ids) for page in pages] == [
        (0, "paper_page", "", ["a", "b"]),
        (1, "paper_page", "", ["c"]),
        (2, "paper_page", "", ["d"]),
    ]


def test_card_marks_move_to_the_same_paragraphs_under_this_packets_numbers():
    card = [{"page_index": 0, "block_ids": ["a", "b"]}, {"page_index": 2, "block_ids": ["gone", "d"]}]
    numbers = {0: (5, ["a", "b"]), 2: (6, ["d"])}
    replace = _renumber(card, numbers)

    line = "목표다 [근거 1¶2]. 범위 [근거 1¶1–2, 근거 2¶1] 그리고 [근거 2¶2], 모르는 [근거 9]."
    # 다시 추출해 없어진 문단은 쪽만, 카드 packet에 없는 번호는 뺀다(남은 항목이 없으면 표시를 지운다)
    assert map_citations(line, replace) == "목표다 [근거 5¶2]. 범위 [근거 5¶1–2, 6] 그리고 [근거 6¶1], 모르는."
