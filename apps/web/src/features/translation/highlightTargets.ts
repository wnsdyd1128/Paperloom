/**
 * 번역본만 보기의 하이라이트 자리 (2026-12-18 오너 요청). 하이라이트는 원문 낱말에 칠한 것이라 그 자리의 번역문 낱말과 맞지 않는다.
 * 그래서 PDF 번역본 내보내기(backend pdf_export/translated.py highlight_targets, 사용자 결정)와 같게 하이라이트가 걸친 원문
 * 문장 묶음을 찾아 그 번역문 전체에 칠한다. 인용을 그 쪽 번역한 문단 글에서 공백·하이픈·합자·대소문자를 빼고 찾는다.
 */
import type { Quad } from "../reader/geometry";
import { IGNORED } from "./locate";
import { groupKey, type SentenceGroup } from "./sentences";

/** 한 쪽의 하이라이트: 저장된 원문 위치(인용·앞뒤 글·quad)와 색. 짝인 번역 문장이 없으면 quad 자리에 칠한다 */
export type PageHighlight = Readonly<{ annotationId: string; color: string; quote: string; prefix: string; suffix: string; quads: readonly Quad[] }>;

/** 번역한 문단: 원문 문단 글과 번역 문장 묶음(원문 범위) */
export type TargetBlock = Readonly<{ blockId: string; text: string; groups: readonly SentenceGroup[] }>;

const CONTEXT = 30; // 같은 인용이 여럿일 때 견줄 앞뒤 글 길이(접은 글자 수)

/** 견줄 글(NFKC·소문자, 공백·하이픈 뺌)과 그 글자마다 원래 글의 자리(UTF-16) */
function fold(text: string): { folded: string; origins: number[] } {
  let folded = "";
  const origins: number[] = [];
  let index = 0;
  for (const char of text) {
    for (const item of char.normalize("NFKC").toLowerCase()) {
      if (IGNORED.test(item)) continue;
      folded += item;
      for (let unit = 0; unit < item.length; unit++) origins.push(index);
    }
    index += char.length;
  }
  return { folded, origins };
}

/** 인용이 걸친 문장 묶음들의 키(sentences.groupKey). 찾지 못하면 빈 목록. 같은 인용이 여럿이면 앞뒤 글이 맞는 자리를 고른다. */
export function highlightTargets(quote: string, prefix: string, suffix: string, blocks: readonly TargetBlock[]): string[] {
  const target = fold(quote).folded;
  if (!target) return [];
  let text = "";
  const owners: { block: number; origin: number }[] = []; // 접은 글자마다 (문단 차례, 문단 text 안 자리)
  blocks.forEach((block, number) => {
    const { folded, origins } = fold(block.text);
    text += folded;
    owners.push(...origins.map((origin) => ({ block: number, origin })));
  });
  const starts: number[] = [];
  for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + 1)) starts.push(at);
  if (starts.length === 0) return [];
  const before = fold(prefix).folded.slice(-CONTEXT);
  const after = fold(suffix).folded.slice(0, CONTEXT);
  const context = (start: number) =>
    Number(before !== "" && text.slice(0, start).endsWith(before)) + Number(after !== "" && text.slice(start + target.length).startsWith(after));
  const best = starts.reduce((chosen, start) => (context(start) > context(chosen) ? start : chosen)); // 같으면 앞 자리
  const touched = new Map<number, number[]>();
  for (const { block, origin } of owners.slice(best, best + target.length)) touched.set(block, [...(touched.get(block) ?? []), origin]);
  const keys: string[] = [];
  for (const [number, origins] of touched) {
    const low = Math.min(...origins);
    const high = Math.max(...origins) + 1;
    const block = blocks[number];
    block.groups.forEach((group, index) => {
      if (group.ranges.some(([start, end]) => start < high && low < end)) keys.push(groupKey(block.blockId, index));
    });
  }
  return keys;
}
