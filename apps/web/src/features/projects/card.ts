/** 논문 카드 항목과 프로젝트 화면의 작은 규칙들 (2026-11-29 사용자 요청). 순수 함수다. */

import type { Citation } from "../answers/api";
import type { Paper } from "../library/api";
import type { CardField, CardItem, ProjectPaper } from "./api";

/** 비교표의 열 차례와 이름 (서버 paper_cards/models.py FIELDS와 같은 차례) */
export const CARD_FIELDS: readonly Readonly<{ field: CardField; label: string }>[] = [
  { field: "goal", label: "목표·문제" },
  { field: "method", label: "기법" },
  { field: "data", label: "데이터·지표" },
  { field: "results", label: "주요 결과" },
  { field: "limitations", label: "한계" },
];

/** 본문을 읽을 수 있는 논문만 카드를 만든다(추출 전·실패한 논문은 보낼 본문이 없다) */
export function canMakeCard(paper: Paper): boolean {
  return paper.current_version.status === "INDEXED" || paper.current_version.status === "PARTIAL";
}

/** 카드가 없고 만들 수 있는 논문(넣은 차례) */
export function missingCards(papers: readonly ProjectPaper[]): readonly ProjectPaper[] {
  return papers.filter((item) => item.card === null && canMakeCard(item.paper));
}

/** 칸에 보일 카드 글. [근거 n¶m] 표시는 빼고 줄 끝의 쪽 단추(citedPages)로 보인다(칸마다 근거 표시가 여럿이면 글이 읽히지 않는다) */
export function lineText(item: CardItem): string {
  return item.text.replace(/\s*\[근거[^\]]*\]/g, "").trim();
}

export type CitedPage = Readonly<{ page: number; citation: Citation; paragraphs: readonly number[] }>;

/** 줄의 근거를 쪽마다 하나로 모은다(근거가 나온 차례): 쪽 번호(1부터), 누르면 여는 그 쪽의 첫 근거, 짚은 문단들 */
export function citedPages(item: CardItem): readonly CitedPage[] {
  const pages = new Map<number, { citation: Citation; paragraphs: number[] }>();
  for (const citation of item.citations) {
    const page = pages.get(citation.page_index);
    if (!page) pages.set(citation.page_index, { citation, paragraphs: citation.paragraph === null ? [] : [citation.paragraph] });
    else if (citation.paragraph !== null && !page.paragraphs.includes(citation.paragraph)) page.paragraphs.push(citation.paragraph);
  }
  return [...pages].map(([pageIndex, page]) => ({ page: pageIndex + 1, ...page }));
}

/** 논문 넣기 창의 거르기: 모든 낱말이 제목이나 저자 이름에 있는 논문(대소문자 무시). 빈 검색어면 모두 */
export function matchesQuery(paper: Paper, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = [paper.title, ...paper.authors].join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/**
 * 프로젝트 화면의 검색(머리 검색 칸, 2026-11-30 사용자 요청 "프로젝트 안을 찾게"): 모든 낱말이 제목·저자·카드 글 어딘가에 있는 논문
 * (대소문자 무시, 낱말마다 다른 칸에 있어도 된다). 카드 글은 칸에 보이는 글이다(근거 표시는 뺀다). 빈 검색어면 모두
 */
export function matchesProjectPaper(item: ProjectPaper, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lines = item.card ? CARD_FIELDS.flatMap(({ field }) => item.card!.fields[field].map(lineText)) : [];
  const haystack = [item.paper.title, ...item.paper.authors, ...lines].join("\n").toLowerCase();
  return words.every((word) => haystack.includes(word));
}
