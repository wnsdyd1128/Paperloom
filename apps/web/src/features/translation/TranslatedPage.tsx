/**
 * 레이아웃 유지 번역 쪽 (U7, 시안 Reader v3 "원문과 나란히 · 레이아웃 유지"): 원문 쪽 그림 위에 문단 상자마다 그 자리에
 * 번역문을 맞춰 넣는다. 그림·표는 원문 그대로다(그림 안 글자는 번역하지 않는다). 번역문은 원문 글꼴 크기·줄 간격·굵게·기울임을
 * 따르고(2026-10-03 사용자 요청), 문장(묶음)마다 나뉘어 마우스를 올리면 그 문장과 원문 문장을 함께 강조한다(onHover).
 * 쪽 그림은 화면에 들어올 때만 그린다.
 * 번역을 기다리는 동안은 번역될 문단의 줄 자리가 숨 쉬고, 보는 동안 번역이 도착하면 문단이 읽는 차례로 한 번 나타난다
 * (2026-11-16 사용자 요청). 저장된 번역을 읽었거나 화면 밖에서 번역된 쪽은 움직이지 않고 바로 보인다.
 * 번역본만 보기에서는 하이라이트를 걸친 원문 문장의 번역문에 칠하고(짝이 없으면 원문 자리), 고른 번역 문장을 표시한다(2026-12-18 오너 요청).
 */
import type { PDFDocumentProxy, PageViewport, RenderTask } from "pdfjs-dist";
import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { springEasing } from "../../shared/spring";
import type { TextBlock } from "../library/api";
import { boxToQuad, quadToCssRect } from "../reader/geometry";
import { highlightTargets, type PageHighlight } from "./highlightTargets";
import type { LinkedSentence } from "./linkedSentence";
import { useLayoutScale } from "./TranslationControls";
import { StyledText } from "./TranslationText";
import { groupKey, type SentenceGroup, sentenceGroups } from "./sentences";
import { blockFrame, singleLineRoom, translatableBlocks, wholeMark } from "./typeset";
import type { PageEntry } from "./useTranslation";

/** 도착한 문단이 나타나는 spring(Motion Studies spring-fade 420/32)과 문단 사이 간격(--stagger 45ms). 긴 쪽도 0.6초 안에 다 시작한다 */
const ARRIVE = springEasing(420, 32);
const ARRIVE_STYLE = { "--arrive-ease": ARRIVE.easing, "--arrive-time": `${ARRIVE.duration.toFixed(3)}s` } as CSSProperties;
const STAGGER_MS = 45;
const MAX_STAGGERED = 12;

/**
 * 원문 문장 강조: 그 쪽·문단(글과 줄 상자)과 문단 text 안 범위들. null이면 지운다. 문단을 함께 실어, 별도 탭의 강조를
 * 원문 탭이 번역을 읽지 않고도 그린다.
 */
export type SourceHover = Readonly<{ pageIndex: number; block: Pick<TextBlock, "block_id" | "text" | "regions">; ranges: SentenceGroup["ranges"] }> | null;

const MIN_FONT = 4; // px

/** 요소가 스크롤 영역(root, 없으면 문서 창)의 앞뒤 400px 안에 들어왔는지 */
export function useInView(ref: RefObject<HTMLElement | null>, root: RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([item]) => setVisible(item.isIntersecting), { root: root.current, rootMargin: "400px 0px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref, root]);
  return visible;
}

type Props = Readonly<{
  pdfDocument: PDFDocumentProxy;
  pageIndex: number;
  /** 원문 쪽의 viewport (CSS px, 배율·회전) */
  viewport: PageViewport;
  /** 원문 쪽 상자의 실제 크기(PDF.js가 화면 픽셀 단위로 내린 크기). 있으면 쪽 내용을 이 크기에 맞춰 늘이고 줄인다(원문 쪽과 같게) */
  size?: PageSize;
  entry: PageEntry | undefined;
  /** 쪽 그림을 그리기 시작할 범위의 스크롤 영역(없으면 문서 창) */
  root: RefObject<HTMLElement | null>;
  onVisible: (pageIndex: number) => void;
  onHover: (hover: SourceHover) => void;
  /** 원문 문장에 마우스를 올린 동안 강조할 번역 문장(다른 쪽이면 무시) */
  linked?: LinkedSentence;
  /** 쪽 위에 보일 안내(번역 전·번역 중·실패) */
  message: string | null;
  /** 번역본만: 이 쪽의 하이라이트 */
  highlights?: readonly PageHighlight[];
  /** 번역본만: 고른 번역 문장 묶음들(sentences.groupKey) */
  picked?: ReadonlySet<string>;
}>;

export type PageSize = Readonly<{ width: number; height: number }>;

const NONE: ReadonlySet<string> = new Set();

export function TranslatedPage({ pdfDocument, pageIndex, viewport, size, entry, root, onVisible, onHover, linked, message, highlights, picked = NONE }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visible = useInView(ref, root);
  const [scale] = useLayoutScale();

  useEffect(() => {
    if (visible) onVisible(pageIndex);
  }, [visible, pageIndex, onVisible]);

  // 원문 쪽 그림(이 배율·회전, 화면 밀도에 맞춰)
  useEffect(() => {
    if (!visible) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    void pdfDocument.getPage(pageIndex + 1).then((page) => {
      if (cancelled) return;
      const ratio = window.devicePixelRatio || 1;
      const scaled = page.getViewport({ scale: viewport.scale * ratio, rotation: viewport.rotation });
      const canvas = canvasRef.current!;
      canvas.width = Math.round(scaled.width);
      canvas.height = Math.round(scaled.height);
      task = page.render({ canvas, viewport: scaled });
      task.promise.catch(() => undefined); // 다시 그리면 앞 그리기는 취소된다
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, pdfDocument, pageIndex, viewport.scale, viewport.rotation]);

  // 이 쪽을 보는 동안 번역이 도착했을 때만 문단을 차례로 보인다(그리기 전에 정해 번역문이 한 번 먼저 보이지 않게)
  const status = entry?.status;
  const previous = useRef(status);
  const [arriving, setArriving] = useState(false);
  useLayoutEffect(() => {
    if (previous.current === "translating" && status === "ready" && visible) setArriving(true);
    else if (status !== "ready") setArriving(false);
    previous.current = status;
  }, [status, visible]);

  const ready = entry?.status === "ready" ? entry : null;
  const blocks = ready ? new Map(ready.blocks.map((block) => [block.block_id, block])) : null;
  const translated = ready && blocks ? ready.translation.blocks.flatMap((item) => (blocks.has(item.block_id) ? [{ item, block: blocks.get(item.block_id)! }] : [])) : [];
  const waiting = entry?.status === "translating" && entry.blocks ? translatableBlocks(entry.blocks) : [];
  const covered = ready ? translated.map(({ block }) => block) : waiting;
  // 번역본만: 하이라이트마다 걸친 원문 문장의 번역 묶음에 칠하고, 짝이 없으면(그림 영역·번역하지 않은 문단·번역 전 쪽) 원문 자리에 칠한다
  const painted = useMemo(() => {
    const colors = new Map<string, string>();
    const unplaced: PageHighlight[] = [];
    const targets = ready
      ? ready.translation.blocks.flatMap((item) => {
          const block = ready.blocks.find((candidate) => candidate.block_id === item.block_id);
          return block ? [{ blockId: block.block_id, text: block.text, groups: sentenceGroups(item.sentences) }] : [];
        })
      : [];
    for (const highlight of highlights ?? []) {
      const keys = highlightTargets(highlight.quote, highlight.prefix, highlight.suffix, targets);
      if (keys.length === 0) unplaced.push(highlight);
      for (const key of keys) colors.set(key, highlight.color);
    }
    return { colors, unplaced };
  }, [ready, highlights]);
  return (
    <div
      ref={ref}
      className="translated-page"
      data-page-index={pageIndex}
      style={{ ...ARRIVE_STYLE, width: size?.width ?? viewport.width, height: size?.height ?? viewport.height }}
    >
      <div
        className="translated-page-content"
        style={{
          width: viewport.width,
          height: viewport.height,
          transform: size ? `scale(${size.width / viewport.width}, ${size.height / viewport.height})` : undefined,
        }}
      >
        <canvas ref={canvasRef} className="translated-page-canvas" aria-hidden="true" />
        {/* 원문 글을 가리는 흰 바탕은 번역문 아래 층에 따로 둔다: 문단 상자가 겹쳐도(큰 첫 글자 등) 뒤 문단 바탕이 앞 문단 번역을 가리지 않는다 */}
        <div className="translated-masks" aria-hidden="true">
          {covered.map((block) => {
            const frame = blockFrame(blockLines(block, viewport), block.font_size, viewport.scale, scale);
            return <div key={block.block_id} className="translated-mask" style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }} />;
          })}
        </div>
        {waiting.length > 0 && (
          <div className="translated-waiting" aria-hidden="true">
            {waiting.flatMap((block) =>
              blockLines(block, viewport).map((line, index) => (
                <span
                  key={`${block.block_id}:${index}`}
                  className="translated-skeleton"
                  style={{ left: line.left, top: line.top + (line.bottom - line.top) * 0.25, width: line.right - line.left, height: (line.bottom - line.top) * 0.5 }}
                />
              )),
            )}
          </div>
        )}
        {translated.map(({ item, block }, index) => (
          <TranslatedBlockBox
            key={item.block_id}
            block={block}
            groups={sentenceGroups(item.sentences)}
            viewport={viewport}
            scale={scale}
            arriveDelay={arriving ? Math.min(index, MAX_STAGGERED) * STAGGER_MS : null}
            linkedGroup={linked?.pageIndex === pageIndex && linked.blockId === block.block_id ? linked.group : null}
            colors={painted.colors}
            picked={picked}
            onHover={(ranges) => onHover(ranges && { pageIndex, block: { block_id: block.block_id, text: block.text, regions: block.regions }, ranges })}
          />
        ))}
        {painted.unplaced.length > 0 && (
          <div className="translated-highlights" aria-hidden="true">
            {painted.unplaced.flatMap((highlight) =>
              highlight.quads.map((quad, index) => {
                const rect = quadToCssRect(viewport, quad);
                return (
                  <div
                    key={`${highlight.annotationId}:${index}`}
                    className="translated-highlight"
                    data-color={highlight.color}
                    data-annotation-id={highlight.annotationId}
                    style={{ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top }}
                  />
                );
              }),
            )}
          </div>
        )}
      </div>
      {message && <p className="translated-page-message">{message}</p>}
    </div>
  );
}

/** 문단 줄 상자(CSS px) */
function blockLines(block: TextBlock, viewport: PageViewport) {
  return block.regions.map((region) => quadToCssRect(viewport, boxToQuad({ u0: region[0], v0: region[1], u1: region[2], v1: region[3] })));
}

function TranslatedBlockBox({
  block,
  groups,
  viewport,
  scale,
  arriveDelay,
  linkedGroup,
  colors,
  picked,
  onHover,
}: Readonly<{
  block: TextBlock;
  groups: readonly SentenceGroup[];
  viewport: PageViewport;
  scale: number;
  /** 보는 동안 도착한 번역이면 나타나기 시작까지의 늦춤(ms). 아니면 null(바로 보인다) */
  arriveDelay: number | null;
  linkedGroup: number | null;
  /** 하이라이트 색(sentences.groupKey → 색)과 고른 묶음(번역본만) */
  colors: ReadonlyMap<string, string>;
  picked: ReadonlySet<string>;
  onHover: (ranges: SentenceGroup["ranges"] | null) => void;
}>) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = blockFrame(blockLines(block, viewport), block.font_size, viewport.scale, scale);
  const text = groups.map((group) => group.text).join(" ");

  // 원문 크기(× 배율)에서 시작해 상자에 넘치면 넘치지 않을 때까지 글꼴만 줄인다. 글꼴은 React 밖에서 바꾼다(다시 그려도 그대로).
  useLayoutEffect(() => {
    const element = ref.current!;
    let size = frame.fontSize;
    element.style.fontSize = `${size}px`;
    const overflows = () => element.scrollWidth > element.clientWidth + 1 || (!frame.single && element.scrollHeight > element.clientHeight + 1);
    while (size > MIN_FONT && overflows()) {
      size = Math.max(MIN_FONT, size * 0.95);
      element.style.fontSize = `${size}px`;
    }
  }, [frame.fontSize, frame.single, frame.width, frame.height, text]);

  // 한 줄 문단(제목 등)은 번역이 원문보다 길면 그 단 안에서 늘려 한 줄로 둔다(상자 폭에 맞추면 글자가 너무 작아진다).
  const room = singleLineRoom(frame, viewport.width);
  const placed: CSSProperties = frame.single
    ? { left: frame.left, top: frame.top, minWidth: frame.width, width: "max-content", maxWidth: room, height: frame.height, lineHeight: frame.lineHeight }
    : { left: frame.left, top: frame.top, width: frame.width, height: frame.height, lineHeight: frame.lineHeight };
  const style: CSSProperties = arriveDelay === null ? placed : { ...placed, animationDelay: `${arriveDelay}ms` };
  const mark = wholeMark(block);
  const className = [
    "translated-block",
    frame.single && "is-single",
    mark.includes("b") && "is-bold",
    mark.includes("i") && "is-italic",
    arriveDelay !== null && "is-arriving",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div ref={ref} className={className} style={style} data-block-id={block.block_id}>
      {groups.map((group, index) => {
        const key = groupKey(block.block_id, index);
        return (
          <span
            key={index}
            className={["translated-sentence", index === linkedGroup && "is-linked", picked.has(key) && "is-picked"].filter(Boolean).join(" ")}
            data-group={index}
            data-color={colors.get(key)}
            onMouseEnter={() => onHover(group.ranges)}
            onMouseLeave={() => onHover(null)}
          >
            <StyledText text={group.text} />{" "}
          </span>
        );
      })}
    </div>
  );
}
