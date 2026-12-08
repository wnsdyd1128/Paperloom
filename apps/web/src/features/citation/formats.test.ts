import { describe, expect, it } from "vitest";

import type { Publication } from "../library/api";
import { bibtexKey, citationHtml, citationText, type CitedPaper, formatCitation, missingParts } from "./formats";
import { publicationSummary } from "./labels";
import { initials, parseName } from "./names";

// 이름·게재처·DOI는 합성이다
const NONE: Publication = { type: null, venue: null, volume: null, issue: null, pages: null, article_number: null, publisher: null, month: null, arxiv: null };

const JOURNAL: CitedPaper = {
  title: "Synthetic Scheduling for Embedded Caches",
  authors: ["Ada Lovelace", "Alan Turing", "Jun-Yong Park"],
  year: 2022,
  doi: "10.1234/synthetic.5678",
  publication: {
    ...NONE,
    type: "article",
    venue: "Synthetic Transactions on Embedded Systems",
    volume: "21",
    issue: "2",
    pages: "1-29",
    article_number: "12",
    publisher: "Synthetic Press",
    month: 3,
  },
};

const CONFERENCE: CitedPaper = {
  title: "On Compilers & Caches?",
  authors: ["Grace Hopper", "Ludwig van Beethoven"],
  year: 2019,
  doi: null,
  publication: { ...NONE, type: "inproceedings", venue: "Proceedings of the Synthetic Workshop", pages: "36 – 44", publisher: "Synthetic Press" },
};

const PREPRINT: CitedPaper = {
  title: "A Synthetic Transformer",
  authors: ["Author One", "Author Two", "Author Three", "Author Four", "Author Five", "Author Six", "Author Seven"],
  year: 2024,
  doi: "10.48550/arXiv.2401.01234",
  publication: { ...NONE, type: "preprint" },
};

const BARE: CitedPaper = { title: "Untitled Notes", authors: [], year: null, doi: null, publication: NONE };

describe("parseName·initials", () => {
  it("마지막 낱말이 성, 쉼표가 있으면 성 먼저, 이음말은 성에 붙고 한 낱말은 모두 성이다", () => {
    expect(parseName(" Ada  Lovelace ")).toEqual({ given: "Ada", family: "Lovelace" });
    expect(parseName("García Márquez, Gabriel")).toEqual({ given: "Gabriel", family: "García Márquez" });
    expect(parseName("Ludwig van Beethoven")).toEqual({ given: "Ludwig", family: "van Beethoven" });
    expect(parseName("박준용")).toEqual({ given: "", family: "박준용" });
  });

  it("머리글자: 붙임표 이름과 이미 머리글자인 이름", () => {
    expect(initials("Jun-Yong")).toBe("J.-Y.");
    expect(initials("J. R. R.")).toBe("J. R. R.");
    expect(initials("ada mary")).toBe("A. M.");
    expect(initials("")).toBe("");
  });
});

describe("IEEE", () => {
  it("학술지: 머리글자 저자, 따옴표 안 쉼표, 기울인 게재처, 논문 번호, 달, DOI", () => {
    const runs = formatCitation(JOURNAL, "ieee");
    expect(citationText(runs)).toBe(
      'A. Lovelace, A. Turing, and J.-Y. Park, "Synthetic Scheduling for Embedded Caches," Synthetic Transactions on Embedded Systems, ' +
        "vol. 21, no. 2, Art. no. 12, Mar. 2022, doi: 10.1234/synthetic.5678.",
    );
    expect(runs.filter((run) => run.italic).map((run) => run.text)).toEqual(["Synthetic Transactions on Embedded Systems"]);
  });

  it("학회: in 게재처, 해, 쪽 범위(줄표), ?로 끝난 제목에는 쉼표를 붙이지 않는다", () => {
    expect(citationText(formatCitation(CONFERENCE, "ieee"))).toBe(
      'G. Hopper and L. van Beethoven, "On Compilers & Caches?" in Proceedings of the Synthetic Workshop, 2019, pp. 36–44.',
    );
  });

  it("학술지 논문 번호가 없으면 쪽, 한 쪽이면 p.", () => {
    const pages = { ...JOURNAL, publication: { ...JOURNAL.publication, article_number: null } };
    expect(citationText(formatCitation(pages, "ieee"))).toContain("no. 2, pp. 1–29, Mar. 2022");
    const single = { ...JOURNAL, publication: { ...JOURNAL.publication, article_number: null, pages: "7" } };
    expect(citationText(formatCitation(single, "ieee"))).toContain("no. 2, p. 7, Mar. 2022");
  });

  it("일곱 명부터 첫 저자 et al., arXiv DOI는 arXiv 번호로", () => {
    expect(citationText(formatCitation(PREPRINT, "ieee"))).toBe('A. One et al., "A Synthetic Transformer," 2024, arXiv:2401.01234.');
  });

  it("아는 것이 제목뿐이면 제목만", () => {
    expect(citationText(formatCitation(BARE, "ieee"))).toBe('"Untitled Notes."');
  });
});

describe("ACM", () => {
  it("학술지: 이름 성 저자, 해, 권·호·논문 번호(달 해), 쪽 수, DOI 주소", () => {
    const runs = formatCitation(JOURNAL, "acm");
    expect(citationText(runs)).toBe(
      "Ada Lovelace, Alan Turing, and Jun-Yong Park. 2022. Synthetic Scheduling for Embedded Caches. Synthetic Transactions on Embedded Systems " +
        "21, 2, Article 12 (March 2022), 29 pages. https://doi.org/10.1234/synthetic.5678",
    );
    expect(runs.filter((run) => run.italic).map((run) => run.text)).toEqual(["Synthetic Transactions on Embedded Systems"]);
  });

  it("논문 번호가 없는 학술지는 쪽 범위", () => {
    const pages = { ...JOURNAL, publication: { ...JOURNAL.publication, article_number: null, month: 1 } };
    expect(citationText(formatCitation(pages, "acm"))).toContain("Systems 21, 2 (Jan. 2022), 1–29. https://doi.org");
  });

  it("학회: In 게재처. 출판사, 쪽. 제목이 ?로 끝나면 마침표를 더하지 않는다", () => {
    expect(citationText(formatCitation(CONFERENCE, "acm"))).toBe(
      "Grace Hopper and Ludwig van Beethoven. 2019. On Compilers & Caches? In Proceedings of the Synthetic Workshop. Synthetic Press, 36–44.",
    );
  });

  it("프리프린트: arXiv 번호와 DOI 주소", () => {
    expect(citationText(formatCitation(PREPRINT, "acm"))).toBe(
      "Author One, Author Two, Author Three, Author Four, Author Five, Author Six, and Author Seven. 2024. A Synthetic Transformer. arXiv:2401.01234. " +
        "https://doi.org/10.48550/arXiv.2401.01234",
    );
  });

  it("DOI가 없는 arXiv 논문은 arXiv 주소", () => {
    const paper = { ...PREPRINT, doi: null, publication: { ...NONE, arxiv: "2401.01234" } };
    expect(citationText(formatCitation(paper, "acm"))).toMatch(/arXiv:2401\.01234\. https:\/\/arxiv\.org\/abs\/2401\.01234$/);
  });

  it("복사용 HTML은 게재처를 기울이고 특수 문자를 바꾼다", () => {
    expect(citationHtml(formatCitation(CONFERENCE, "acm"))).toBe(
      "Grace Hopper and Ludwig van Beethoven. 2019. On Compilers &amp; Caches? In <i>Proceedings of the Synthetic Workshop</i>. Synthetic Press, 36–44.",
    );
  });
});

describe("BibTeX", () => {
  it("학술지: @article, 성·이름 저자, 달 매크로, 쪽 --, 논문 번호, DOI", () => {
    expect(citationText(formatCitation(JOURNAL, "bibtex"))).toBe(
      [
        "@article{lovelace2022synthetic,",
        "  author = {Lovelace, Ada and Turing, Alan and Park, Jun-Yong},",
        "  title = {Synthetic Scheduling for Embedded Caches},",
        "  journal = {Synthetic Transactions on Embedded Systems},",
        "  year = {2022},",
        "  month = mar,",
        "  volume = {21},",
        "  number = {2},",
        "  pages = {1--29},",
        "  articleno = {12},",
        "  publisher = {Synthetic Press},",
        "  doi = {10.1234/synthetic.5678},",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("학회: @inproceedings, booktitle, TeX 특수 문자는 바꾼다", () => {
    const text = citationText(formatCitation(CONFERENCE, "bibtex"));
    expect(text).toMatch(/^@inproceedings\{hopper2019compilers,\n/);
    expect(text).toContain("  author = {Hopper, Grace and van Beethoven, Ludwig},\n");
    expect(text).toContain("  title = {On Compilers \\& Caches?},\n");
    expect(text).toContain("  booktitle = {Proceedings of the Synthetic Workshop},\n");
    expect(text).toContain("  pages = {36--44},\n");
  });

  it("프리프린트: @misc와 eprint, DOI의 밑줄은 그대로", () => {
    const text = citationText(formatCitation({ ...PREPRINT, doi: "10.48550/arXiv.2401.01234" }, "bibtex"));
    expect(text).toMatch(/^@misc\{one2024synthetic,/);
    expect(text).toContain("  eprint = {2401.01234},\n  archivePrefix = {arXiv},\n");
    const underscored = citationText(formatCitation({ ...JOURNAL, doi: "10.1007/978-3-030-01234-2_1" }, "bibtex"));
    expect(underscored).toContain("  doi = {10.1007/978-3-030-01234-2_1},\n");
  });

  it("유형별 항목: 책의 장 @incollection, 보고서 @techreport(institution)", () => {
    const chapter = citationText(formatCitation({ ...CONFERENCE, publication: { ...CONFERENCE.publication, type: "chapter" } }, "bibtex"));
    expect(chapter).toMatch(/^@incollection\{/);
    expect(chapter).toContain("  booktitle = {");
    const report = citationText(formatCitation({ ...BARE, publication: { ...NONE, type: "report", publisher: "Synthetic Lab" } }, "bibtex"));
    expect(report).toBe("@techreport{untitled,\n  title = {Untitled Notes},\n  institution = {Synthetic Lab},\n}\n");
  });

  it("인용 키는 로마자 소문자만, 모두 비면 paper", () => {
    expect(bibtexKey({ title: "Über formal unentscheidbare Sätze", authors: ["Kurt Gödel"], year: 1931 })).toBe("godel1931uber");
    expect(bibtexKey({ title: "The Art of Caches", authors: ["박준용"], year: 2026 })).toBe("2026art");
    expect(bibtexKey({ title: "캐시", authors: [], year: null })).toBe("paper");
  });
});

describe("유형을 모를 때와 빠진 값", () => {
  it("게재처가 있으면 학술지, arXiv 번호가 있으면 프리프린트로 본다", () => {
    const venue = { ...JOURNAL, publication: { ...JOURNAL.publication, type: null } };
    expect(citationText(formatCitation(venue, "bibtex"))).toMatch(/^@article\{/);
    const arxiv = { ...BARE, publication: { ...NONE, arxiv: "2401.01234" } };
    expect(citationText(formatCitation(arxiv, "bibtex"))).toMatch(/^@misc\{/);
  });

  it("저자·연도·(학술지·학회의) 게재처가 없으면 알린다", () => {
    expect(missingParts(JOURNAL)).toEqual([]);
    expect(missingParts(BARE)).toEqual(["저자", "연도"]);
    expect(missingParts({ ...CONFERENCE, publication: { ...CONFERENCE.publication, venue: null } })).toEqual(["게재처"]);
  });

  it("출판 정보 한 줄 요약", () => {
    expect(publicationSummary(JOURNAL.publication)).toBe("학술지 논문 · Synthetic Transactions on Embedded Systems · 21권 2호 · 논문 12 · 1–29쪽 · Synthetic Press");
    expect(publicationSummary(NONE)).toBe("");
  });
});
