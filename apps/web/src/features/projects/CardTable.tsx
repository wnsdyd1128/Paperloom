/**
 * 프로젝트의 논문 카드 비교표 (2026-11-29 사용자 요청: 여러 논문의 목표·기법을 나란히 본다). 줄은 논문(넣은 차례), 열은 카드
 * 항목이다. 줄 끝의 쪽 단추(p.3)를 누르면 그 논문의 그 문단을 연다. 칸이 넓어 표는 옆으로 밀리고, 논문 열은 붙어 있다.
 * 칸은 몇 줄까지만 보인다(2026-11-29 실제 카드에서 논문 한 줄이 838px였다 → 사용자 결정 "프롬프트와 칸 둘 다"). 넘치는 칸이 있는
 * 논문은 논문 열의 "펼치기"로 그 줄 전체를 펼친다(같은 논문의 항목을 함께 읽는다).
 */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { Icon } from "../../shared/Icon";
import { relativeTime } from "../../shared/time";
import type { Citation } from "../answers/api";
import { AnswerMarkdown } from "../answers/AnswerMarkdown";
import type { Paper } from "../library/api";
import { paperMeta } from "../library/paperMeta";
import type { CardItem, ProjectPaper } from "./api";
import { CARD_FIELDS, canMakeCard, citedPages, lineText } from "./card";

/** 논문 줄의 카드 상태: 만드는 중이거나 실패한 까닭 */
export type CardWork = Readonly<{ making: ReadonlySet<string>; queued: ReadonlySet<string>; errors: ReadonlyMap<string, string> }>;

type Props = Readonly<{
  papers: readonly ProjectPaper[];
  work: CardWork;
  /** 카드를 만들 수 없는 까닭(브리지가 꺼짐 등). 만들 수 있으면 null */
  blocked: string | null;
  onOpenPaper: (paper: Paper) => void;
  onOpenCitation: (citation: Citation) => void;
  onMakeCard: (item: ProjectPaper, force: boolean) => void;
  onRemove: (item: ProjectPaper) => void;
}>;

export function CardTable({ papers, work, blocked, onOpenPaper, onOpenCitation, onMakeCard, onRemove }: Props) {
  return (
    <div className="card-table-wrap">
      <table className="table card-table">
        <thead>
          <tr>
            <th scope="col" className="col-paper">
              논문
            </th>
            {CARD_FIELDS.map(({ field, label }) => (
              <th key={field} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {papers.map((item) => (
            <PaperRow
              key={item.paper.paper_id}
              item={item}
              work={work}
              blocked={blocked}
              onOpenPaper={onOpenPaper}
              onOpenCitation={onOpenCitation}
              onMakeCard={onMakeCard}
              onRemove={onRemove}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaperRow({ item, work, blocked, onOpenPaper, onOpenCitation, onMakeCard, onRemove }: Omit<Props, "papers"> & Readonly<{ item: ProjectPaper }>) {
  const { paper, card } = item;
  const id = paper.paper_id;
  const making = work.making.has(id);
  const queued = work.queued.has(id);
  const error = work.errors.get(id);
  const unreadable = !canMakeCard(paper);
  const reason = blocked ?? (unreadable ? "본문을 읽을 수 있는 논문만 카드를 만듭니다(본문 추출 전이거나 실패)." : null);
  const row = useRef<HTMLTableRowElement>(null);
  const [expanded, setExpanded] = useState(false);
  const clipped = useClippedCells(row, expanded, card);
  return (
    <tr ref={row} data-paper-id={id} aria-busy={making || undefined} data-expanded={expanded || undefined}>
      <th scope="row" className="card-paper">
        <button type="button" className="link-button card-paper-title" title={paper.title} onClick={() => onOpenPaper(paper)}>
          {paper.title}
        </button>
        <p className="paper-meta">
          {paperMeta(paper)}
          {card && !making && !queued && <span title={card.model ? `${card.model} · ${card.created_at}` : card.created_at}> · 카드 {relativeTime(card.created_at)}</span>}
        </p>
        {error && (
          <p className="status error card-error" role="alert">
            {error}
          </p>
        )}
        {/* 카드 상태·만들기와 펼치기(넘치는 칸이 있을 때만)가 왼쪽, 다시 만들기·빼기는 줄에 마우스·포커스가 올 때만 오른쪽에 */}
        <div className="card-paper-foot">
          {making ? (
            <span className="card-state" role="status">
              <Icon name="loader" size={13} />
              카드 만드는 중…
            </span>
          ) : queued ? (
            <span className="card-state muted">차례를 기다리는 중</span>
          ) : (
            card === null && (
              <button type="button" className="btn btn-secondary card-make" title={reason ?? "Claude Code(구독 사용량)로 이 논문의 카드를 만듭니다"} disabled={reason !== null} onClick={() => onMakeCard(item, false)}>
                <Icon name="sparkles" size={14} />
                카드 만들기
              </button>
            )
          )}
          {(expanded || clipped.size > 0) && (
            <button type="button" className="btn btn-ghost card-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <Icon name={expanded ? "chevronUp" : "chevronDown"} size={14} />
              {expanded ? "접기" : "펼치기"}
            </button>
          )}
          <span className="card-row-tools">
            {card && !making && !queued && (
              <button type="button" className="btn btn-icon" aria-label={`${paper.title} 카드 다시 만들기`} title={reason ?? "카드 다시 만들기 (Claude Code, 구독 사용량)"} disabled={reason !== null} onClick={() => onMakeCard(item, true)}>
                <Icon name="rotate" size={14} />
              </button>
            )}
            <button type="button" className="btn btn-icon card-remove" aria-label={`${paper.title} 프로젝트에서 빼기`} title="프로젝트에서 빼기 (서재에는 남습니다)" onClick={() => onRemove(item)}>
              <Icon name="x" size={14} />
            </button>
          </span>
        </div>
      </th>
      {/* 카드가 없으면 다섯 칸을 하나로 합쳐 한 번만 말한다 */}
      {card === null ? (
        <td className="card-cell card-empty" colSpan={CARD_FIELDS.length}>
          {!making && <span className="muted">아직 카드가 없습니다.</span>}
        </td>
      ) : CARD_FIELDS.map(({ field, label }) => (
        <td key={field} className="card-cell" data-field={field} data-clipped={clipped.has(field) || undefined}>
          {card.fields[field].length === 0 ? (
            <span className="muted card-none" title={`논문에서 ${label}을(를) 찾지 못했습니다`}>
              찾지 못함
            </span>
          ) : (
            <ul className="card-lines">
              {card.fields[field].map((line, index) => (
                <li key={index}>
                  <CardLine line={line} onOpenCitation={onOpenCitation} />
                </li>
              ))}
            </ul>
          )}
        </td>
      ))}
    </tr>
  );
}

/**
 * 접힌 줄에서 내용이 칸 높이를 넘는 항목들. 펼친 동안에는 그대로 두어(펼치면 넘치지 않는다) 접기 단추가 남는다.
 * 창 폭이 바뀌어 줄이 다시 나뉘면 다시 잰다.
 */
function useClippedCells(row: RefObject<HTMLTableRowElement | null>, expanded: boolean, card: unknown): ReadonlySet<string> {
  const [clipped, setClipped] = useState<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || expanded) return;
    const lists = [...element.querySelectorAll<HTMLElement>(".card-lines")];
    const measure = () => {
      const next = new Set(lists.filter((list) => list.scrollHeight > list.clientHeight + 1).map((list) => list.closest("td")?.dataset.field ?? ""));
      setClipped((current) => (current.size === next.size && [...next].every((field) => current.has(field)) ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    lists.forEach((list) => observer.observe(list));
    return () => observer.disconnect();
  }, [row, expanded, card]);
  return clipped;
}

/** 카드 한 줄: 근거 표시를 뺀 글(수식은 그린다) 뒤에 근거가 있는 쪽 단추. 누르면 그 쪽의 첫 근거 문단을 연다 */
function CardLine({ line, onOpenCitation }: Readonly<{ line: CardItem; onOpenCitation: (citation: Citation) => void }>) {
  return (
    <div className="card-line">
      <AnswerMarkdown markdown={lineText(line)} canCite={() => false} onCite={() => undefined} />
      {citedPages(line).map(({ page, citation, paragraphs }) => (
        <button
          key={page}
          type="button"
          className="cite-chip is-page card-cite"
          title={`원문 ${page}쪽${paragraphs.length > 0 ? ` ${paragraphs.map((paragraph) => `¶${paragraph}`).join("·")}` : ""} 보기`}
          onClick={() => onOpenCitation(citation)}
        >
          p.{page}
        </button>
      ))}
    </div>
  );
}
