import "./fullTextPicker.css";

import { useEffect, useRef, useState } from "react";

import { Icon } from "../../shared/Icon";
import { approxPages } from "../settings/api";

type Props = Readonly<{
  papers: readonly Readonly<{ paperId: string; title: string }>[];
  /** 이번 질문에 원문을 붙인 논문 */
  chosen: readonly string[];
  /** 이 대화에 이미 원문을 보낸 논문(다시 보내지 않는다) */
  sent: ReadonlySet<string>;
  max: number;
  /** 논문마다의 본문 한도(설정) */
  paperChars: number;
  onChange: (chosen: readonly string[]) => void;
}>;

/**
 * 프로젝트 대화 입력칸의 "원문 붙이기" (2026-11-30 사용자 결정: 카드와 지침만 보내고, 사용자가 따로 고른 논문만 그 본문을
 * 서재 대화처럼 함께 보낸다). 누르면 프로젝트의 논문 목록이 입력칸 위로 열리고, 고른 논문은 입력칸 위의 칩이 된다.
 * 이 대화에 이미 보낸 원문은 고를 수 없다(다시 보내지 않는다). 바깥을 누르거나 Esc로 닫는다.
 */
export function FullTextPicker({ papers, chosen, sent, max, paperChars, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>(".full-text-button")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLButtonElement>(".full-text-menu button:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (paperId: string) => onChange(chosen.includes(paperId) ? chosen.filter((item) => item !== paperId) : [...chosen, paperId]);
  const full = chosen.length >= max;
  return (
    <div className="full-text-picker" ref={ref}>
      <button
        type="button"
        className="chip-select full-text-button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`고른 논문의 본문을 이 질문과 함께 보냅니다(논문마다 앞쪽부터 ${paperChars.toLocaleString("ko-KR")}자, 약 ${approxPages(paperChars)}쪽)`}
        disabled={papers.length === 0}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="fileText" size={14} />
        원문 붙이기{chosen.length > 0 ? ` · ${chosen.length}` : ""}
      </button>
      {open && (
        <div className="menu-popover full-text-menu" role="menu" aria-label="원문을 붙일 논문">
          <p className="full-text-menu-head">
            본문을 함께 보낼 논문 · 한 번에 {max}편까지
          </p>
          {papers.map((paper) => {
            const already = sent.has(paper.paperId);
            const checked = chosen.includes(paper.paperId);
            return (
              <button
                key={paper.paperId}
                type="button"
                role="menuitemcheckbox"
                aria-checked={already || checked}
                disabled={already || (full && !checked)}
                title={already ? "이 대화에 이미 보낸 원문입니다" : paper.title}
                onClick={() => toggle(paper.paperId)}
              >
                <span className="full-text-check" aria-hidden="true">
                  {(already || checked) && <Icon name="check" size={13} />}
                </span>
                <span className="full-text-title">{paper.title}</span>
                {already && <span className="menu-meta">보냄</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
