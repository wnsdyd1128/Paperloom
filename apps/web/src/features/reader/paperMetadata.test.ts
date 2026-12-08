import { describe, expect, it } from "vitest";

import type { Publication } from "../library/api";
import { type MetadataForm, metadataForm, readMetadataForm } from "./paperMetadata";

const NO_PUBLICATION: Publication = {
  type: null,
  venue: null,
  volume: null,
  issue: null,
  pages: null,
  article_number: null,
  publisher: null,
  month: null,
  arxiv: null,
};

const form = (changes: Partial<MetadataForm> = {}): MetadataForm => ({
  ...metadataForm({ title: "Cache Paper", authors: [], year: null, doi: null, publication: NO_PUBLICATION }),
  ...changes,
});

describe("readMetadataForm", () => {
  it("앞뒤 빈칸을 지우고, 저자는 줄마다 하나(빈 줄은 뺌), 빈 연도·DOI는 없음이다", () => {
    expect(readMetadataForm(form({ title: "  Cache Paper ", authors: " Jun Xiao \n\n Andy D. Pimentel\n", year: " 2022 ", doi: " 10.1145/3487581 " }))).toEqual({
      ok: true,
      value: { title: "Cache Paper", authors: ["Jun Xiao", "Andy D. Pimentel"], year: 2022, doi: "10.1145/3487581", publication: NO_PUBLICATION },
    });
    expect(readMetadataForm(form())).toEqual({ ok: true, value: { title: "Cache Paper", authors: [], year: null, doi: null, publication: NO_PUBLICATION } });
  });

  it("DOI 주소·doi: 접두를 붙여 넣어도 DOI만 남긴다", () => {
    for (const doi of ["https://doi.org/10.1145/3487581", "http://dx.doi.org/10.1145/3487581", "doi:10.1145/3487581", "DOI: 10.1145/3487581"]) {
      expect(readMetadataForm(form({ doi }))).toMatchObject({ ok: true, value: { doi: "10.1145/3487581" } });
    }
  });

  it("맞지 않는 값은 칸마다 까닭을 준다", () => {
    expect(readMetadataForm(form({ title: "  ", year: "22", doi: "abc" }))).toEqual({
      ok: false,
      errors: { title: "제목을 쓰세요.", year: "연도는 1000–2100의 네 자리 숫자입니다.", doi: "DOI는 10.으로 시작합니다(예: 10.1145/3487581)." },
    });
    expect(readMetadataForm(form({ year: "2101" }))).toMatchObject({ ok: false, errors: { year: expect.any(String) } });
    expect(readMetadataForm(form({ authors: "x".repeat(301) }))).toMatchObject({ ok: false, errors: { authors: expect.any(String) } });
  });

  it("출판 정보: 앞뒤 빈칸을 지우고 빈 칸은 없음, 월은 숫자다", () => {
    const filled = form({ type: "article", venue: " Synthetic Journal ", volume: "21", issue: " 2", pages: "1-29", article_number: "12", publisher: "ACM", month: "3" });
    expect(readMetadataForm(filled)).toMatchObject({
      ok: true,
      value: {
        publication: { type: "article", venue: "Synthetic Journal", volume: "21", issue: "2", pages: "1-29", article_number: "12", publisher: "ACM", month: 3, arxiv: null },
      },
    });
  });

  it("arXiv 주소·접두와 판 번호를 떼어 낸다", () => {
    for (const arxiv of ["2401.01234", "arXiv:2401.01234v2", "https://arxiv.org/abs/2401.01234v3", "https://arxiv.org/pdf/2401.01234v1.pdf"]) {
      expect(readMetadataForm(form({ arxiv }))).toMatchObject({ ok: true, value: { publication: { arxiv: "2401.01234" } } });
    }
    expect(readMetadataForm(form({ arxiv: "hep-th/9901001v1" }))).toMatchObject({ ok: true, value: { publication: { arxiv: "hep-th/9901001" } } });
  });

  it("출판 정보의 맞지 않는 값도 칸마다 까닭을 준다", () => {
    expect(readMetadataForm(form({ arxiv: "1706", month: "13", venue: "v".repeat(501), pages: "1".repeat(51) }))).toEqual({
      ok: false,
      errors: { arxiv: "arXiv 번호는 2401.01234 꼴입니다.", month: "월은 1–12입니다.", venue: "게재처는 500자까지입니다.", pages: "쪽은 50자까지입니다." },
    });
  });

  it("고치기 칸은 저장된 값을 글로 채운다", () => {
    const publication: Publication = { ...NO_PUBLICATION, type: "inproceedings", venue: "Proc. Synthetic", month: 11 };
    expect(metadataForm({ title: "T", authors: ["A", "B"], year: 2020, doi: "10.1/x", publication })).toMatchObject({
      authors: "A\nB",
      year: "2020",
      type: "inproceedings",
      venue: "Proc. Synthetic",
      month: "11",
      volume: "",
    });
  });
});
