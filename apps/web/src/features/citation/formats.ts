/**
 * 인용 내보내기의 형식 (2026-12-08 사용자 결정: IEEE·ACM·BibTeX). 논문 정보(제목·저자·연도·DOI)와 출판 정보로 만든다.
 * - IEEE: IEEE Reference Guide. 저자는 머리글자와 성, 일곱 명부터 첫 저자 et al. 학술지는 쪽 대신 논문 번호(Art. no.)를 먼저 쓴다.
 * - ACM: ACM Reference Format(acmart). 저자는 모두 이름 성 차례, 해는 저자 뒤, DOI는 https://doi.org/ 주소.
 * - BibTeX: 유형마다 @article·@inproceedings·@incollection·@techreport·@misc. 저자는 "성, 이름", arXiv는 eprint.
 * 없는 값은 그 부분을 뺀다. 유형을 모르면 arXiv 번호가 있으면 프리프린트, 게재처가 있으면 학술지, 아니면 그 밖으로 본다.
 */
import type { Paper, PublicationType } from "../library/api";
import { fullName, initials, parseName } from "./names";

export type CitationStyle = "ieee" | "acm" | "bibtex";

export const CITATION_STYLES: readonly Readonly<{ style: CitationStyle; label: string; extension: string }>[] = [
  { style: "ieee", label: "IEEE", extension: "txt" },
  { style: "acm", label: "ACM", extension: "txt" },
  { style: "bibtex", label: "BibTeX", extension: "bib" },
];

/** 인용문 조각. italic이면 기울여 쓴다(학술지·학회 이름). 글로 복사하면 그냥 글자, HTML로 복사하면 <i>다. */
export type Run = Readonly<{ text: string; italic?: boolean }>;

export type CitedPaper = Pick<Paper, "title" | "authors" | "year" | "doi" | "publication">;

export function formatCitation(paper: CitedPaper, style: CitationStyle): Run[] {
  if (style === "ieee") return merge(ieee(paper));
  if (style === "acm") return merge(acm(paper));
  return [{ text: bibtex(paper) }];
}

export function citationText(runs: readonly Run[]): string {
  return runs.map((run) => run.text).join("");
}

export function citationHtml(runs: readonly Run[]): string {
  return runs.map((run) => (run.italic ? `<i>${escapeHtml(run.text)}</i>` : escapeHtml(run.text))).join("");
}

/** 인용에 쓰지 못한 값: 유형별로 있어야 할 게재처·해가 없으면 알린다(논문 정보에서 채운다). */
export function missingParts(paper: CitedPaper): string[] {
  const type = citedType(paper);
  return [
    paper.authors.length === 0 && "저자",
    paper.year === null && "연도",
    (type === "article" || type === "inproceedings" || type === "chapter") && !paper.publication.venue && "게재처",
  ].filter((part): part is string => Boolean(part));
}

/** 인용의 한 부분. 거짓 같은 값(없는 값: null·""·0 등)은 뺀다 */
type Part = Run | string | null | undefined | false | 0;

const IEEE_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
const ACM_MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
const BIBTEX_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;

function ieee(paper: CitedPaper): Run[] {
  const { publication: p } = paper;
  const type = citedType(paper);
  const arxiv = arxivNumber(paper);
  const date = p.month && paper.year ? `${IEEE_MONTHS[p.month - 1]} ${paper.year}` : paper.year && String(paper.year);
  const pages = p.pages && (isRange(p.pages) ? `pp. ${dashed(p.pages)}` : `p. ${p.pages}`);
  const doi = paper.doi && !(type === "preprint" && arxiv) && `doi: ${paper.doi}`;
  const venue: Run | null = p.venue ? { text: p.venue, italic: true } : null;
  let parts: (Part | readonly Run[])[];
  if (type === "article") {
    parts = [venue, p.volume && `vol. ${p.volume}`, p.issue && `no. ${p.issue}`, p.article_number ? `Art. no. ${p.article_number}` : pages, date, doi];
  } else if (type === "inproceedings" || type === "chapter") {
    parts = [venue && [{ text: "in " }, venue], type === "chapter" && p.publisher, date, pages, doi];
  } else if (type === "preprint") {
    parts = [date, arxiv ? `arXiv:${arxiv}` : venue, doi];
  } else if (type === "report") {
    parts = [p.publisher, "Tech. Rep.", date, doi];
  } else {
    parts = [venue, p.publisher, date, doi];
  }
  const authors = ieeeAuthors(paper.authors);
  const title = paper.title.trim();
  const rest = join(parts, ", ");
  // 제목 뒤 쉼표는 따옴표 안에 둔다. 제목이 ?·!로 끝나면 쉼표를 붙이지 않는다
  const quoted = rest.length === 0 ? `"${withPeriod(title)}"` : `"${title}${/[?!]$/.test(title) ? "" : ","}" `;
  return [{ text: `${authors ? `${authors}, ` : ""}${quoted}` }, ...rest, ...(rest.length > 0 && !endsWithStop(rest) ? [{ text: "." }] : [])];
}

function ieeeAuthors(authors: readonly string[]): string {
  const names = authors.map((author) => {
    const name = parseName(author);
    return [initials(name.given), name.family].filter(Boolean).join(" ");
  });
  if (names.length > 6) return `${names[0]} et al.`;
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function acm(paper: CitedPaper): Run[] {
  const { publication: p } = paper;
  const type = citedType(paper);
  const arxiv = arxivNumber(paper);
  const pageCount = p.article_number && p.pages ? countPages(p.pages) : null;
  const venue: Run | null = p.venue ? { text: p.venue, italic: true } : null;
  const sentences: Run[][] = [];
  if (type === "article") {
    // *Commun. ACM* 50, 1 (Jan. 2007), 36–44. / *ACM Trans. …* 21, 2, Article 12 (March 2022), 29 pages.
    const numbers = [p.volume, p.issue, p.article_number && `Article ${p.article_number}`].filter(Boolean).join(", ");
    const date = paper.year ? `(${p.month ? `${ACM_MONTHS[p.month - 1]} ` : ""}${paper.year})` : "";
    const afterVenue = [numbers, date].filter(Boolean).join(" ");
    const lead: Run[] = venue ? [venue, ...(afterVenue ? [{ text: ` ${afterVenue}` }] : [])] : afterVenue ? [{ text: afterVenue }] : [];
    const tail = p.article_number ? pageCount && `${pageCount} pages` : p.pages && dashed(p.pages);
    sentences.push(join([lead, tail], ", "));
  } else if (type === "inproceedings" || type === "chapter") {
    // In *Proceedings of …*. ACM, 1–10. / ACM, Article 12, 10 pages.
    if (venue) sentences.push([{ text: "In " }, venue]);
    const where = p.article_number ? [`Article ${p.article_number}`, pageCount && `${pageCount} pages`] : [p.pages && dashed(p.pages)];
    sentences.push(join([p.publisher, ...where], ", "));
  } else if (type === "preprint") {
    sentences.push(arxiv ? [{ text: `arXiv:${arxiv}` }] : join([venue, p.publisher], ". "));
  } else if (type === "report") {
    sentences.push([{ text: "Technical Report" }], join([p.publisher], ""));
  } else {
    sentences.push(join([venue], ""), join([p.publisher], ""));
  }
  const authors = paper.authors.map((author) => fullName(parseName(author)));
  const head = [authors.length > 0 && listWithAnd(authors), paper.year && String(paper.year), paper.title.trim()]
    .filter((part): part is string => Boolean(part))
    .map((part) => withPeriod(part))
    .join(" ");
  const body = sentences.filter((runs) => runs.length > 0).flatMap((runs) => [{ text: " " }, ...runs, { text: endsWithStop(runs) ? "" : "." }]);
  const link = paper.doi ? `https://doi.org/${paper.doi}` : arxiv && `https://arxiv.org/abs/${arxiv}`;
  return [{ text: head }, ...body, ...(link ? [{ text: ` ${link}` }] : [])];
}

function listWithAnd(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function bibtex(paper: CitedPaper): string {
  const { publication: p } = paper;
  const type = citedType(paper);
  const arxiv = arxivNumber(paper);
  const entry: Record<PublicationType, string> = {
    article: "article",
    inproceedings: "inproceedings",
    chapter: "incollection",
    report: "techreport",
    preprint: "misc",
    misc: "misc",
  };
  const venueField = type === "article" ? "journal" : type === "inproceedings" || type === "chapter" ? "booktitle" : type === "report" ? null : "howpublished";
  const fields: [string, string | null, boolean?][] = [
    ["author", paper.authors.map((author) => bibName(author)).join(" and ") || null],
    ["title", paper.title.trim()],
    [venueField ?? "", venueField && !(type === "preprint" && arxiv) ? p.venue : null],
    ["year", paper.year === null ? null : String(paper.year)],
    ["month", p.month ? BIBTEX_MONTHS[p.month - 1] : null, true],
    ["volume", p.volume],
    ["number", p.issue],
    ["pages", p.pages && p.pages.replace(/\s*[-‐‑–—]+\s*/g, "--")],
    ["articleno", p.article_number],
    [type === "report" ? "institution" : "publisher", p.publisher],
    ["doi", paper.doi],
    ["eprint", arxiv],
    ["archivePrefix", arxiv && "arXiv"],
  ];
  const lines = fields
    .filter((field): field is [string, string, boolean?] => Boolean(field[0] && field[1]))
    .map(([name, value, bare]) => {
      // DOI·eprint는 주소로 쓰이므로 TeX 특수 문자를 바꾸지 않는다(밑줄이 든 DOI)
      const text = bare ? value : `{${name === "doi" || name === "eprint" ? value : escapeTex(value)}}`;
      return `  ${name} = ${text},`;
    });
  return `@${entry[type]}{${bibtexKey(paper)},\n${lines.join("\n")}\n}\n`;
}

/** BibTeX 저자: "성, 이름". 한 낱말 이름은 그대로 */
function bibName(author: string): string {
  const name = parseName(author);
  return escapeTex(name.given ? `${name.family}, ${name.given}` : name.family);
}

const KEY_STOP_WORDS = new Set(["a", "an", "the", "on", "of", "in", "for", "to", "and", "with", "towards", "toward"]);

/** 인용 키: 첫 저자 성 + 해 + 제목의 첫 낱말(관사 등 빼고), 로마자 소문자만. 예: lovelace2022synthetic. 모두 비면 paper */
export function bibtexKey(paper: Pick<CitedPaper, "title" | "authors" | "year">): string {
  const ascii = (text: string) =>
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const family = paper.authors.length > 0 ? ascii(parseName(paper.authors[0]).family) : "";
  const word = paper.title
    .split(/\s+/)
    .map(ascii)
    .find((item) => item && !KEY_STOP_WORDS.has(item));
  return `${family}${paper.year ?? ""}${word ?? ""}` || "paper";
}

function citedType(paper: CitedPaper): PublicationType {
  const { publication: p } = paper;
  return p.type ?? (arxivNumber(paper) ? "preprint" : p.venue ? "article" : "misc");
}

/** 출판 정보의 arXiv 번호, 없으면 arXiv DOI(10.48550/arXiv.…)의 번호 */
function arxivNumber(paper: CitedPaper): string | null {
  return paper.publication.arxiv ?? paper.doi?.match(ARXIV_DOI)?.[1] ?? null;
}

function isRange(pages: string): boolean {
  return /\S\s*[-‐‑–—]+\s*\S/.test(pages);
}

function dashed(pages: string): string {
  return pages.replace(/\s*[-‐‑–—]+\s*/g, "–");
}

/** "1-29" → 29. 숫자 범위가 아니면 null */
function countPages(pages: string): number | null {
  const match = pages.match(/^\s*(\d+)\s*[-‐‑–—]+\s*(\d+)\s*$/);
  if (!match) return null;
  const count = Number(match[2]) - Number(match[1]) + 1;
  return count > 0 ? count : null;
}

function withPeriod(text: string): string {
  return /[.?!]$/.test(text) ? text : `${text}.`;
}

function endsWithStop(runs: readonly Run[]): boolean {
  return /[.?!]$/.test(runs[runs.length - 1]?.text ?? "");
}

/** 빈 조각을 빼고 사이에 separator를 둔다 */
function join(parts: readonly (Part | readonly Run[])[], separator: string): Run[] {
  const runs = parts
    .map((part): Run[] => (Array.isArray(part) ? [...part] : !part ? [] : typeof part === "string" ? [{ text: part }] : [part as Run]))
    .filter((group) => group.length > 0);
  return runs.flatMap((group, index) => (index === 0 ? group : [{ text: separator }, ...group]));
}

/** 기울임이 같은 이웃 조각을 하나로 */
function merge(runs: readonly Run[]): Run[] {
  const merged: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];
    if (last && Boolean(last.italic) === Boolean(run.italic)) merged[merged.length - 1] = { ...last, text: last.text + run.text };
    else merged.push(run);
  }
  return merged;
}

const TEX_SPECIAL: Record<string, string> = {
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

function escapeTex(text: string): string {
  return Array.from(text, (char) => (char === String.fromCharCode(92) ? "\\textbackslash{}" : (TEX_SPECIAL[char] ?? char))).join("");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
