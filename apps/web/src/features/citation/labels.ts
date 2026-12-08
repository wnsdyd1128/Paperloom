/** 출판 정보를 사람이 읽게 쓰기 (논문 정보 창, 인용 창). */
import type { Publication, PublicationType } from "../library/api";

export const PUBLICATION_TYPE_LABELS: Readonly<Record<PublicationType, string>> = {
  article: "학술지 논문",
  inproceedings: "학회 논문",
  preprint: "프리프린트",
  chapter: "책의 장",
  report: "기술 보고서",
  misc: "그 밖",
};

/** 한 줄 요약. 예: "학술지 논문 · Synthetic Journal · 21권 2호 · 1–29쪽". 아는 값이 없으면 빈 글 */
export function publicationSummary(publication: Publication): string {
  const numbers = [publication.volume && `${publication.volume}권`, publication.issue && `${publication.issue}호`].filter(Boolean).join(" ");
  return [
    publication.type && PUBLICATION_TYPE_LABELS[publication.type],
    publication.venue,
    numbers,
    publication.article_number && `논문 ${publication.article_number}`,
    publication.pages && `${publication.pages.replace(/\s*[-‐‑–—]+\s*/g, "–")}쪽`,
    publication.arxiv && `arXiv:${publication.arxiv}`,
    publication.publisher,
  ]
    .filter(Boolean)
    .join(" · ");
}
