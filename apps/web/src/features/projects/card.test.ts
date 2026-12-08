import { describe, expect, it } from "vitest";

import type { Citation } from "../answers/api";
import type { Paper, VersionStatus } from "../library/api";
import type { PaperCard, ProjectPaper } from "./api";
import { canMakeCard, citedPages, lineText, matchesProjectPaper, matchesQuery, missingCards } from "./card";

function paper(id: string, status: VersionStatus = "INDEXED", title = `Paper ${id}`, authors: string[] = []): Paper {
  return {
    paper_id: id,
    title,
    authors,
    year: null,
    doi: null,
    publication: { type: null, venue: null, volume: null, issue: null, pages: null, article_number: null, publisher: null, month: null, arxiv: null },
    created_at: "2026-11-29T00:00:00Z",
    current_version: { version_id: `v-${id}`, sha256: "", size_bytes: 1, page_count: 1, status, status_reason: null, created_at: "" },
    tags: [],
    last_opened_at: null,
    annotation_count: 0,
    conversation_count: 0,
  };
}

const citation = (number: number, paragraph: number | null): Citation => ({
  number,
  paragraph,
  evidence_id: `e${number}`,
  role: "paper_text",
  page_index: number - 1,
  paper_id: "p",
  version_id: "v",
  anchor_id: "",
  block_id: paragraph ? `b${number}-${paragraph}` : `b${number}`,
});

const card = { fields: { goal: [], method: [], data: [], results: [], limitations: [] } } as unknown as PaperCard;

describe("논문 카드", () => {
  it("본문을 읽을 수 있는 논문만 카드를 만든다", () => {
    expect(["INDEXED", "PARTIAL", "READY_TO_READ", "PARSING", "FAILED"].map((status) => canMakeCard(paper("a", status as VersionStatus)))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("빠진 카드는 카드가 없고 만들 수 있는 논문이다(넣은 차례)", () => {
    const items: ProjectPaper[] = [
      { paper: paper("a"), card, added_at: "1" },
      { paper: paper("b"), card: null, added_at: "2" },
      { paper: paper("c", "FAILED"), card: null, added_at: "3" },
      { paper: paper("d", "PARTIAL"), card: null, added_at: "4" },
    ];
    expect(missingCards(items).map((item) => item.paper.paper_id)).toEqual(["b", "d"]);
  });

  it("칸 글에서 근거 표시를 빼고, 근거는 쪽마다 하나로 모은다(첫 근거를 연다)", () => {
    const item = { text: "목표다.[근거 2¶1] 기법은 $x$이다 [근거 1¶3, 근거 2¶4–5]", citations: [citation(2, 1), citation(1, 3), citation(2, 4), citation(2, 1)] };
    expect(lineText(item)).toBe("목표다. 기법은 $x$이다");
    expect(citedPages(item).map(({ page, citation: first, paragraphs }) => [page, first.block_id, paragraphs])).toEqual([
      [2, "b2-1", [1, 4]],
      [1, "b1-3", [3]],
    ]);
    expect(citedPages({ text: "x", citations: [citation(3, null)] })).toEqual([{ page: 3, citation: citation(3, null), paragraphs: [] }]);
  });

  it("논문 넣기 창은 모든 낱말이 제목이나 저자에 있는 논문을 보인다", () => {
    const attention = paper("a", "INDEXED", "Attention Is All You Need", ["Ashish Vaswani", "Noam Shazeer"]);
    expect(matchesQuery(attention, "")).toBe(true);
    expect(matchesQuery(attention, "  attention  vaswani ")).toBe(true);
    expect(matchesQuery(attention, "attention bert")).toBe(false);
    expect(matchesQuery(attention, "SHAZ")).toBe(true);
  });

  it("프로젝트 검색은 모든 낱말이 제목·저자·카드 글 어딘가에 있는 논문을 보인다(근거 표시는 찾지 않는다)", () => {
    const fields = { ...card.fields, method: [{ text: "LLC way partitioning과 MBA를 함께 쓴다 [근거 3¶2]", citations: [] }] };
    const item = { paper: paper("c", "INDEXED", "CoPart", ["Jinsu Park"]), card: { ...card, fields }, added_at: "" } as ProjectPaper;
    expect(matchesProjectPaper(item, "")).toBe(true);
    expect(matchesProjectPaper(item, "copart mba")).toBe(true); // 제목과 카드에 나뉘어 있어도 된다
    expect(matchesProjectPaper(item, "park partitioning")).toBe(true);
    expect(matchesProjectPaper(item, "근거")).toBe(false);
    expect(matchesProjectPaper(item, "copart dram")).toBe(false);
    expect(matchesProjectPaper({ ...item, card: null }, "mba")).toBe(false); // 카드가 없으면 제목·저자만
  });
});
