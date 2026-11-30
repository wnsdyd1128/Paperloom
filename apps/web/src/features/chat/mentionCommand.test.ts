import { describe, expect, it } from "vitest";

import { matchingPapers, mentionAt, withoutMention } from "./mentionCommand";

const PAPERS = [{ title: "Navigation Study (synthetic)" }, { title: "Prodigy cache scheduling" }, { title: "Paperloom text fixture digital" }];

describe("mentionCommand", () => {
  it("글자 자리 앞이 글 맨 앞이나 빈칸 뒤의 `@낱말`일 때만 고르는 중이다", () => {
    expect(mentionAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(mentionAt("두 논문 @nav", 9)).toEqual({ start: 5, end: 9, query: "nav" });
    expect(mentionAt("첫 줄\n@dig", 8)).toEqual({ start: 4, end: 8, query: "dig" });
    expect(mentionAt("me@example.com", 14)).toBeNull(); // 글자 뒤에 붙은 @
    expect(mentionAt("@nav 비교", 8)).toBeNull(); // 낱말을 지나 빈칸 뒤
    expect(mentionAt("@@", 2)).toBeNull();
    expect(mentionAt("", 0)).toBeNull();
  });

  it("낱말 가운데에서 고르면 그 낱말 끝까지가 지울 자리이고, 글보다 먼 글자 자리는 글 끝으로 본다", () => {
    expect(mentionAt("@navigation 비교", 4)).toEqual({ start: 0, end: 11, query: "nav" });
    expect(mentionAt("@cache", 99)).toEqual({ start: 0, end: 6, query: "cache" });
  });

  it("제목의 낱말이 친 글로 시작하는 논문을 먼저, 제목에 든 논문을 그다음에 보인다", () => {
    expect(matchingPapers(PAPERS, "")).toEqual(PAPERS);
    expect(matchingPapers(PAPERS, "DIG")).toEqual([PAPERS[2], PAPERS[1]]); // "digital"로 시작하는 논문이 "Prodigy"보다 먼저
    expect(matchingPapers(PAPERS, "nav")).toEqual([PAPERS[0]]);
    expect(matchingPapers(PAPERS, "zzz")).toEqual([]);
  });

  it("고른 `@낱말`을 지우고 겹친 빈칸은 하나만 남긴다", () => {
    expect(withoutMention("@nav 비교해 주세요", { start: 0, end: 4, query: "nav" })).toEqual({ text: "비교해 주세요", caret: 0 });
    expect(withoutMention("두 논문 @nav 비교", { start: 5, end: 9, query: "nav" })).toEqual({ text: "두 논문 비교", caret: 5 });
    expect(withoutMention("두 논문 @nav", { start: 5, end: 9, query: "nav" })).toEqual({ text: "두 논문 ", caret: 5 });
    expect(withoutMention("첫 줄\n@dig\n둘째", { start: 4, end: 8, query: "dig" })).toEqual({ text: "첫 줄\n\n둘째", caret: 4 });
  });
});
