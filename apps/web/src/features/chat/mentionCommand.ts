/**
 * 프로젝트 대화 입력칸의 `@` 원문 붙이기 (2026-11-30 사용자 요청). 순수 함수다.
 * 글자 자리 바로 앞이 글 맨 앞이나 빈칸 뒤의 `@낱말`이면 원문을 붙일 논문을 고르는 중이다. 고르면 그 `@낱말`을 글에서 지우고
 * 그 논문을 "원문 붙이기"(FullTextPicker.tsx)로 고른 것과 같이 입력칸 위 칩으로 붙인다(스킬 이름이 칩이 되는 것과 같다).
 */

/** 고르는 중인 `@낱말`: 글에서의 자리(start는 `@`, end는 낱말 끝)와 글자 자리까지 친 낱말 */
export type Mention = Readonly<{ start: number; end: number; query: string }>;

/** 글자 자리(caret)에서 고르는 중인 `@낱말`. 아니면 null(메일 주소처럼 글자 뒤에 붙은 `@`는 아니다) */
export function mentionAt(text: string, caret: number): Mention | null {
  const at = Math.min(caret, text.length);
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, at));
  if (!match) return null;
  const rest = /^[^\s@]*/.exec(text.slice(at))![0]; // 낱말 가운데에서 골라도 그 낱말을 모두 지운다
  return { start: match.index + match[1].length, end: at + rest.length, query: match[2] };
}

/** 제목의 낱말이 친 글로 시작하는 논문을 먼저, 그다음 제목에 그 글이 든 논문. 대소문자는 가리지 않는다 */
export function matchingPapers<T extends Readonly<{ title: string }>>(papers: readonly T[], query: string): readonly T[] {
  const typed = query.toLocaleLowerCase();
  const title = (paper: T) => paper.title.toLocaleLowerCase();
  const starts = papers.filter((paper) => title(paper).split(/\s+/).some((word) => word.startsWith(typed)));
  return [...starts, ...papers.filter((paper) => !starts.includes(paper) && title(paper).includes(typed))];
}

/** 고른 `@낱말`을 지운 글과 그 자리의 글자 자리. 지운 자리 앞뒤의 빈칸이 겹치면 하나만 남긴다 */
export function withoutMention(text: string, mention: Mention): Readonly<{ text: string; caret: number }> {
  const before = text.slice(0, mention.start);
  const after = text.slice(mention.end);
  const joined = (before === "" || /\s$/.test(before)) && after.startsWith(" ") ? after.slice(1) : after;
  return { text: before + joined, caret: before.length };
}
