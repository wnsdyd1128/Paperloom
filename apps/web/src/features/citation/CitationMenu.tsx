/**
 * 인용 내보내기 창 (2026-12-08 사용자 결정): 리더 머리와 서재 줄의 인용 단추로 연다. IEEE·ACM·BibTeX 가운데 고른 형식의 인용을
 * 미리 보이고, 복사하거나(IEEE·ACM은 게재처를 기울인 HTML도 함께 넣어 문서 편집기에 붙이면 기울임이 남는다) 파일(.txt·.bib)로
 * 내려받는다. 바깥을 누르거나 Esc로 닫는다. 인용은 논문 정보와 출판 정보로 만들고, 빠진 값은 논문 정보에서 채운다.
 */
import { useEffect, useRef, useState } from "react";

import { Icon } from "../../shared/Icon";
import { paperFileName } from "../reader/pdfExport";
import { CITATION_STYLES, citationHtml, type CitationStyle, citationText, type CitedPaper, formatCitation, missingParts, type Run } from "./formats";
import "./citation.css";

type Props = Readonly<{
  paper: CitedPaper;
  /** 단추 모양: 리더 머리(head)나 서재 줄(row) */
  place: "head" | "row";
}>;

type Status = Readonly<{ kind: "done" | "error"; text: string }>;

export function CitationMenu({ paper, place }: Props) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CitationStyle>("ieee");
  const [status, setStatus] = useState<Status | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const runs = formatCitation(paper, style);
  const missing = missingParts(paper);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>(".citation-button")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function copy() {
    try {
      await copyCitation(runs, style);
      setStatus({ kind: "done", text: "복사했습니다." });
    } catch {
      setStatus({ kind: "error", text: "복사하지 못했습니다. 이 주소에서는 클립보드를 쓸 수 없으면 내려받기를 쓰세요." });
    }
  }

  function download() {
    const { extension } = CITATION_STYLES.find((item) => item.style === style)!;
    const url = URL.createObjectURL(new Blob([citationText(runs)], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = paperFileName(paper.title, extension);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className={`citation-menu is-${place}`} ref={ref}>
      <button
        type="button"
        className={place === "head" ? "btn btn-icon head-icon citation-button" : "btn btn-icon citation-button"}
        aria-label={place === "head" ? "인용 내보내기" : `${paper.title} 인용 내보내기`}
        title="인용 내보내기: IEEE·ACM·BibTeX"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setStatus(null);
          setOpen((value) => !value);
        }}
      >
        <Icon name="quote" size={place === "head" ? 17 : 14} />
      </button>
      {open && (
        <div className="citation" role="dialog" aria-label="인용 내보내기">
          <p className="citation-title">인용 내보내기</p>
          <div className="seg citation-styles" role="radiogroup" aria-label="형식">
            {CITATION_STYLES.map((item) => (
              <label key={item.style} className="seg-opt">
                <input
                  type="radio"
                  name={`citation-style-${place}`}
                  checked={style === item.style}
                  onChange={() => {
                    setStyle(item.style);
                    setStatus(null);
                  }}
                />
                {item.label}
              </label>
            ))}
          </div>
          {style === "bibtex" ? (
            <pre className="citation-preview is-code">{citationText(runs)}</pre>
          ) : (
            <p className="citation-preview">
              {runs.map((run, index) => (run.italic ? <i key={index}>{run.text}</i> : <span key={index}>{run.text}</span>))}
            </p>
          )}
          {missing.length > 0 && <p className="citation-hint">{missing.join("·")}를 몰라 인용에서 뺐습니다. 논문 정보에서 채울 수 있습니다.</p>}
          {status && (
            <p className={status.kind === "error" ? "status error" : "citation-done"} role={status.kind === "error" ? "alert" : "status"}>
              {status.text}
            </p>
          )}
          <div className="citation-actions">
            <button type="button" className="btn btn-plain" onClick={download}>
              <Icon name="download" size={15} />
              내려받기
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              <Icon name="copy" size={15} />
              복사
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 글로 복사한다. IEEE·ACM은 기울임을 살린 HTML도 함께 넣는다. 클립보드 API는 보안 출처(localhost·https)에서만 있다. */
async function copyCitation(runs: readonly Run[], style: CitationStyle): Promise<void> {
  const text = citationText(runs);
  if (style !== "bibtex" && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const item = new ClipboardItem({
      "text/plain": new Blob([text], { type: "text/plain" }),
      "text/html": new Blob([citationHtml(runs)], { type: "text/html" }),
    });
    await navigator.clipboard.write([item]);
    return;
  }
  if (!navigator.clipboard?.writeText) throw new Error("클립보드를 쓸 수 없습니다");
  await navigator.clipboard.writeText(text);
}
