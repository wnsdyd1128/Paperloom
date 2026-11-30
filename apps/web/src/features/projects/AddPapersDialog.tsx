/**
 * 프로젝트에 논문 넣기 창 (2026-11-29 사용자 요청). 서재의 논문을 제목·저자로 거르고 여러 편을 골라 한 번에 넣는다.
 * 이미 든 논문은 고른 채로 막아 둔다. 프로젝트 한도(50편)를 넘게는 고를 수 없다.
 */
import { useEffect, useRef, useState } from "react";

import { Icon } from "../../shared/Icon";
import { inSelectPicker } from "../../shared/selectPicker";
import { listPapers, type Paper } from "../library/api";
import { paperMeta } from "../library/paperMeta";
import { MAX_PROJECT_PAPERS } from "./api";
import { matchesQuery } from "./card";

type Props = Readonly<{
  /** 이미 프로젝트에 든 논문 */
  members: ReadonlySet<string>;
  /** 넣으면 null(창은 부른 쪽이 닫는다), 못 넣으면 그 까닭 */
  onAdd: (paperIds: readonly string[]) => Promise<string | null>;
  onClose: () => void;
}>;

type List = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; papers: readonly Paper[] }> | Readonly<{ kind: "failed" }>;

export function AddPapersDialog({ members, onAdd, onClose }: Props) {
  const [list, setList] = useState<List>({ kind: "loading" });
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const room = MAX_PROJECT_PAPERS - members.size;

  useEffect(() => {
    listPapers()
      .then((papers) => setList({ kind: "ready", papers }))
      .catch(() => setList({ kind: "failed" }));
  }, []);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    search.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !inSelectPicker(event)) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  const shown = list.kind === "ready" ? list.papers.filter((paper) => matchesQuery(paper, query)) : [];
  const toggle = (paperId: string) => {
    const next = new Set(chosen);
    if (!next.delete(paperId)) next.add(paperId);
    setChosen(next);
  };

  async function add() {
    setBusy(true);
    setError(null);
    const problem = await onAdd([...chosen]);
    if (problem !== null) {
      setError(problem);
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="add-papers-dialog" role="dialog" aria-modal="true" aria-labelledby="add-papers-title">
        <header className="add-papers-head">
          <h2 id="add-papers-title">논문 넣기</h2>
          <button type="button" className="btn btn-icon" aria-label="논문 넣기 닫기" title="닫기 (Esc)" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="add-papers-search">
          <Icon name="search" size={15} />
          <input
            ref={search}
            type="search"
            className="input"
            aria-label="넣을 논문 찾기"
            placeholder="제목이나 저자로 찾기"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="add-papers-body">
          {error && (
            <p className="status error" role="alert">
              {error}
            </p>
          )}
          {list.kind === "loading" && <p className="muted">서재를 불러오는 중…</p>}
          {list.kind === "failed" && <p className="status error">서재를 불러오지 못했습니다. 백엔드 연결을 확인하세요.</p>}
          {list.kind === "ready" && list.papers.length === 0 && <p className="muted">서재에 논문이 없습니다. 서재에서 PDF를 먼저 등록하세요.</p>}
          {list.kind === "ready" && list.papers.length > 0 && shown.length === 0 && <p className="muted">찾은 논문이 없습니다.</p>}
          <ul className="add-papers-list">
            {shown.map((paper) => {
              const member = members.has(paper.paper_id);
              const checked = member || chosen.has(paper.paper_id);
              const full = !checked && chosen.size >= room;
              return (
                <li key={paper.paper_id} data-paper-id={paper.paper_id}>
                  <label className={member || full ? "add-paper is-disabled" : "add-paper"} title={full ? `프로젝트에는 ${MAX_PROJECT_PAPERS}편까지 넣을 수 있습니다.` : undefined}>
                    <input type="checkbox" checked={checked} disabled={member || full} onChange={() => toggle(paper.paper_id)} />
                    <span className="add-paper-text">
                      <span className="add-paper-title">{paper.title}</span>
                      <span className="add-paper-meta">{member ? `이미 있음 · ${paperMeta(paper)}` : paperMeta(paper)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
        <footer className="add-papers-foot">
          <span className="muted">
            {members.size}편 들어 있음 · {MAX_PROJECT_PAPERS}편까지
          </span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || chosen.size === 0} onClick={() => void add()}>
            {busy ? "넣는 중…" : chosen.size > 0 ? `${chosen.size}편 넣기` : "넣기"}
          </button>
        </footer>
      </div>
    </div>
  );
}
