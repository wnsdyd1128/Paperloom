/**
 * 번역본만 보기에서 번역문을 고르기 (2026-12-18 오너 요청: 원문 보기와 같은 선택 메뉴). 번역문과 원문은 낱말이 아니라 문장
 * 묶음으로만 이어지므로(sentences.ts), 고른 글이 걸친 번역 문장 묶음의 원문 문장 전체를 원문 선택으로 바꾼다. 그래서
 * 하이라이트·주석·설명·번역·질문은 원문 보기에서 그 문장을 고른 것과 같은 원문 위치(anchor)로 저장되고 원문 글을 Claude에 보낸다.
 */
import type { TextBlock } from "../library/api";
import type { CssRect } from "../reader/geometry";
import type { PageSelection, PageTarget, ReaderSelection, TranslatedPick } from "../reader/selection";
import type { TranslatedBlock } from "./api";
import { groupKey, sentenceGroups } from "./sentences";
import { sourceQuads } from "./sourceHighlight";
import type { PageEntry } from "./useTranslation";

/** 번역 쪽의 번역 문장 요소(TranslatedPage가 data-group을 단다) */
function sentenceElement(root: ParentNode, pick: TranslatedPick): Element | null {
  return root.querySelector(
    `.translated-page[data-page-index="${pick.pageIndex}"] .translated-block[data-block-id="${CSS.escape(pick.blockId)}"] .translated-sentence[data-group="${pick.group}"]`,
  );
}

/** 고른 범위가 공백 아닌 글자를 하나라도 덮은 번역 문장 묶음들(쪽·글 차례). root는 번역 쪽들을 담은 층이다. */
export function pickedSentences(range: Range, root: Element): TranslatedPick[] {
  const picks: TranslatedPick[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(".translated-sentence[data-group]")) {
    if (!range.intersectsNode(element)) continue;
    // 다음 문장의 첫머리에서 끝난 선택처럼 공백만 걸친 문장은 뺀다
    const part = document.createRange();
    part.selectNodeContents(element);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
    if (!part.toString().trim()) continue;
    const blockId = element.closest<HTMLElement>(".translated-block")?.dataset.blockId;
    const pageIndex = Number(element.closest<HTMLElement>(".translated-page")?.dataset.pageIndex);
    if (blockId === undefined || !Number.isInteger(pageIndex)) continue;
    picks.push({ pageIndex, blockId, group: Number(element.dataset.group) });
  }
  return picks;
}

type SourcePart<T> = Readonly<{ block: T; start: number; end: number }>;

/**
 * 한 쪽에서 고른 묶음들의 원문. 문단마다 고른 묶음들의 원문 범위를 처음부터 끝까지 잇고(parts), 인용(quote)과 그 앞뒤 글
 * (첫 문단 앞, 끝 문단 뒤. 원문 선택의 prefix·suffix처럼 공백을 하나로 줄인다)을 만든다. 고른 묶음이 그 쪽 번역에 없으면 null.
 */
export function pickedSource<T extends Pick<TextBlock, "block_id" | "text">>(
  picks: readonly Pick<TranslatedPick, "blockId" | "group">[],
  blocks: readonly T[],
  translated: readonly TranslatedBlock[],
  context: number,
): Readonly<{ quote: string; prefix: string; suffix: string; parts: readonly SourcePart<T>[] }> | null {
  const picked = new Set(picks.map((pick) => groupKey(pick.blockId, pick.group)));
  const parts: SourcePart<T>[] = [];
  for (const item of translated) {
    const block = blocks.find((candidate) => candidate.block_id === item.block_id);
    if (!block) continue;
    const ranges = sentenceGroups(item.sentences).flatMap((group, index) => (picked.has(groupKey(item.block_id, index)) ? group.ranges : []));
    if (ranges.length === 0) continue;
    parts.push({ block, start: Math.min(...ranges.map(([start]) => start)), end: Math.max(...ranges.map(([, end]) => end)) });
  }
  if (parts.length === 0) return null;
  const tidy = (text: string) => text.replace(/\s+/g, " ");
  const first = parts[0];
  const last = parts[parts.length - 1];
  return {
    quote: tidy(parts.map((part) => part.block.text.slice(part.start, part.end)).join(" ")).trim(),
    prefix: tidy(first.block.text.slice(0, first.start)).slice(-context).trimStart(),
    suffix: tidy(last.block.text.slice(last.end)).slice(0, context).trimEnd(),
    parts,
  };
}

type Lookup = Readonly<{
  resolvePage: (pageIndex: number) => PageTarget | null;
  entry: (pageIndex: number) => PageEntry | undefined;
  /** prefix·suffix 길이(anchor.v1) */
  context: number;
}>;

/** 번역문을 고른 범위 → 그 원문 문장들의 선택. 번역한 쪽의 번역 문장을 하나도 고르지 않았으면 null */
export function translatedSelection(range: Range, root: Element, { resolvePage, entry, context }: Lookup): ReaderSelection | null {
  const picks = pickedSentences(range, root);
  const pageIndexes = [...new Set(picks.map((pick) => pick.pageIndex))].sort((a, b) => a - b);
  const pages: PageSelection[] = [];
  const sources: NonNullable<ReturnType<typeof pickedSource>>[] = [];
  for (const pageIndex of pageIndexes) {
    const ready = entry(pageIndex);
    const target = resolvePage(pageIndex);
    if (ready?.status !== "ready" || !target) continue;
    const source = pickedSource(
      picks.filter((pick) => pick.pageIndex === pageIndex),
      ready.blocks,
      ready.translation.blocks,
      context,
    );
    if (!source) continue;
    const quads = source.parts.flatMap((part) => sourceQuads(target, { pageIndex, block: part.block, ranges: [[part.start, part.end]] }));
    pages.push({ pageIndex, quads, fragments: [] });
    sources.push(source);
  }
  if (pages.length === 0) return null;
  // 여러 쪽에 걸치면 저장하지 못하므로(원문 선택과 같다) 앞뒤 글은 두지 않는다
  const single = sources.length === 1 ? sources[0] : null;
  return {
    kind: "text",
    text: sources.map((source) => source.quote).join(" "),
    displayQuote: null,
    prefix: single?.prefix ?? "",
    suffix: single?.suffix ?? "",
    pages,
    translated: picks,
  };
}

/** 고른 번역 문장들을 감싸는 화면(client) 사각형. 선택 메뉴를 번역문 곁에 띄운다. 화면에 없으면 null */
export function pickedRect(root: ParentNode, picks: readonly TranslatedPick[]): CssRect | null {
  const rects = picks.flatMap((pick) => [...(sentenceElement(root, pick)?.getClientRects() ?? [])]).filter((rect) => rect.width > 0 && rect.height > 0);
  if (rects.length === 0) return null;
  return {
    left: Math.min(...rects.map((rect) => rect.left)),
    top: Math.min(...rects.map((rect) => rect.top)),
    right: Math.max(...rects.map((rect) => rect.right)),
    bottom: Math.max(...rects.map((rect) => rect.bottom)),
  };
}
