/** 논문 정보 고치기 칸 읽기 (U4, 사용자 결정 D5). 서버 검사(PaperMetadataIn)와 같은 규칙을 먼저 알려 준다. */
import type { PaperMetadata, Publication, PublicationType } from "../library/api";

/** 출판 정보 칸 (2026-12-08 인용 내보내기). 이름은 Publication과 같다. */
type PublicationForm = Readonly<{ [Key in keyof Publication]: string }>;

export type MetadataForm = Readonly<{ title: string; authors: string; year: string; doi: string }> & PublicationForm;
type Field = keyof MetadataForm;

const DOI = /^10\.\d{4,9}\/\S+$/;
// 붙여 넣은 DOI 주소·접두는 떼어 낸다.
const DOI_PREFIX = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i;
// 판 번호 없는 arXiv 번호 (documents.models.ARXIV_PATTERN). 붙여 넣은 주소·접두와 판 번호는 떼어 낸다.
const ARXIV = /^(\d{4}\.\d{4,5}|[A-Za-z][A-Za-z.-]*\/\d{7})$/;
const ARXIV_PREFIX = /^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)/i;
const ARXIV_VERSION = /(?:v\d+)?(?:\.pdf)?$/i;

const PUBLICATION_TYPES: readonly PublicationType[] = ["article", "inproceedings", "preprint", "chapter", "report", "misc"];
// 출판 정보 글의 길이 한도 (documents.models)와 넘었을 때 알릴 말(권·호·쪽·논문 번호는 한 줄에 있어 칸 이름을 밝힌다)
const TEXT_LIMITS = {
  venue: [500, "게재처는 500자까지입니다."],
  publisher: [300, "출판사는 300자까지입니다."],
  volume: [50, "권은 50자까지입니다."],
  issue: [50, "호는 50자까지입니다."],
  pages: [50, "쪽은 50자까지입니다."],
  article_number: [50, "논문 번호는 50자까지입니다."],
} as const;

export function readMetadataForm(form: MetadataForm): { ok: true; value: PaperMetadata } | { ok: false; errors: Partial<Record<Field, string>> } {
  const errors: Partial<Record<Field, string>> = {};
  const title = form.title.trim();
  if (!title) errors.title = "제목을 쓰세요.";
  else if (title.length > 500) errors.title = "제목은 500자까지입니다.";

  const authors = form.authors
    .split("\n")
    .map((author) => author.trim())
    .filter(Boolean);
  if (authors.length > 100 || authors.some((author) => author.length > 300)) errors.authors = "저자는 100명, 한 사람 300자까지입니다.";

  const yearText = form.year.trim();
  const year = yearText ? Number(yearText) : null;
  if (year !== null && !(/^\d{4}$/.test(yearText) && year >= 1000 && year <= 2100)) errors.year = "연도는 1000–2100의 네 자리 숫자입니다.";

  const doi = form.doi.trim().replace(DOI_PREFIX, "") || null;
  if (doi !== null && (!DOI.test(doi) || doi.length > 200)) errors.doi = "DOI는 10.으로 시작합니다(예: 10.1145/3487581).";

  const text = (name: keyof typeof TEXT_LIMITS) => {
    const value = form[name].trim();
    const [limit, message] = TEXT_LIMITS[name];
    if (value.length > limit) errors[name] = message;
    return value || null;
  };
  const type = PUBLICATION_TYPES.find((item) => item === form.type) ?? null;
  const month = form.month ? Number(form.month) : null;
  if (month !== null && !(Number.isInteger(month) && month >= 1 && month <= 12)) errors.month = "월은 1–12입니다.";
  const arxiv = form.arxiv.trim().replace(ARXIV_PREFIX, "").replace(ARXIV_VERSION, "") || null;
  if (arxiv !== null && !ARXIV.test(arxiv)) errors.arxiv = "arXiv 번호는 2401.01234 꼴입니다.";
  const publication: Publication = {
    type,
    venue: text("venue"),
    volume: text("volume"),
    issue: text("issue"),
    pages: text("pages"),
    article_number: text("article_number"),
    publisher: text("publisher"),
    month,
    arxiv,
  };

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: { title, authors, year, doi, publication } };
}

export function metadataForm(metadata: PaperMetadata): MetadataForm {
  const { publication } = metadata;
  const text = (value: string | number | null) => (value === null ? "" : String(value));
  return {
    title: metadata.title,
    authors: metadata.authors.join("\n"),
    year: text(metadata.year),
    doi: metadata.doi ?? "",
    type: text(publication.type),
    venue: text(publication.venue),
    volume: text(publication.volume),
    issue: text(publication.issue),
    pages: text(publication.pages),
    article_number: text(publication.article_number),
    publisher: text(publication.publisher),
    month: text(publication.month),
    arxiv: text(publication.arxiv),
  };
}
