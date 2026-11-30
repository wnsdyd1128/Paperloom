import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnswerMarkdown } from "./AnswerMarkdown";

const html = (markdown: string) => renderToStaticMarkup(createElement(AnswerMarkdown, { markdown, canCite: () => false, onCite: () => undefined }));

describe("답변 Markdown", () => {
  it("물결표 하나는 범위 표기(3~6개)이고 취소선은 물결표 두 개만이다", () => {
    const rendered = html("평균 10.6~14.4마이크로초(앱 3~6개)이고 ~~지운 글~~이다");
    expect(rendered).toContain("10.6~14.4마이크로초(앱 3~6개)");
    expect(rendered).toContain("<del>지운 글</del>");
    expect(rendered.match(/<del>/g)).toHaveLength(1);
  });
});
