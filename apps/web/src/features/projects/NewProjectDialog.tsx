/**
 * 새 프로젝트 창 (2026-11-30 사용자 요청: 목록 머리의 이름 칸 대신 창에서 이름과 지침을 함께 적는다). 이름은 꼭 적고 지침은 비워도
 * 된다(프로젝트 화면에서 나중에 고친다). 만들면 부른 쪽이 그 프로젝트를 연다. Esc·닫기·취소로 닫고, 바깥을 누르면 적은 글이 없을 때만
 * 닫는다(적던 지침을 잃지 않게).
 */
import { type FormEvent, useEffect, useRef, useState } from "react";

import { ApiError } from "../../shared/http";
import { Icon } from "../../shared/Icon";
import { createProject, MAX_INSTRUCTIONS_CHARS, MAX_NAME_CHARS, type Project } from "./api";

type Props = Readonly<{
  onCreated: (project: Project) => void;
  onClose: () => void;
}>;

export function NewProjectDialog({ onCreated, onClose }: Props) {
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const written = name.trim() !== "" || instructions.trim() !== "";

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    nameField.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(await createProject(name.trim(), instructions.trim()));
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "프로젝트를 만들지 못했습니다. 백엔드 연결을 확인하세요.");
      setBusy(false);
      nameField.current?.focus();
    }
  }

  return (
    <div className="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && !written && onClose()}>
      <form className="new-project-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title" onSubmit={(event) => void create(event)}>
        <header className="add-papers-head">
          <h2 id="new-project-title">새 프로젝트</h2>
          <button type="button" className="btn btn-icon" aria-label="새 프로젝트 닫기" title="닫기 (Esc)" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="new-project-body">
          <div className="new-project-field">
            <label htmlFor="new-project-name">이름</label>
            <input
              ref={nameField}
              id="new-project-name"
              className="input"
              maxLength={MAX_NAME_CHARS}
              placeholder="예: 캐시 간섭 스케줄링"
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="new-project-field">
            <label htmlFor="new-project-instructions">
              지침 <span className="new-project-optional">선택</span>
            </label>
            <textarea
              id="new-project-instructions"
              className="input"
              rows={5}
              maxLength={MAX_INSTRUCTIONS_CHARS}
              placeholder="이 프로젝트의 연구 질문이나 정리 기준을 적어 두세요 (예: 캐시 간섭을 줄이는 스케줄링 기법을 견주고, 평가 지표가 같은지 확인한다)"
              aria-describedby="new-project-instructions-hint"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
            <p id="new-project-instructions-hint" className="new-project-hint">
              프로젝트 대화에서 질문마다 함께 보냅니다. 프로젝트 화면에서 언제든 고칠 수 있습니다.
            </p>
          </div>
          {error && (
            <p className="status error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="add-papers-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            {busy ? "만드는 중…" : "만들기"}
          </button>
        </footer>
      </form>
    </div>
  );
}
