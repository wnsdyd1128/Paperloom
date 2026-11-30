/**
 * 프로젝트 목록 (2026-11-29 사용자 요청: Claude 프로젝트처럼 서재의 논문을 묶는다). 최근에 바꾼 프로젝트가 먼저다(서버 차례).
 * 이름을 적어 새 프로젝트를 만들면 그 프로젝트를 연다.
 */
import "./projects.css";

import { type FormEvent, useEffect, useState } from "react";

import { ApiError } from "../../shared/http";
import { Icon } from "../../shared/Icon";
import { formatTime, relativeTime } from "../../shared/time";
import { createProject, listProjects, MAX_NAME_CHARS, type ProjectSummary } from "./api";

type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; items: readonly ProjectSummary[] }> | Readonly<{ kind: "failed" }>;

export function ProjectsPage({ onOpen }: Readonly<{ onOpen: (projectId: string) => void }>) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listProjects()
      .then((items) => setState({ kind: "ready", items }))
      .catch(() => setState({ kind: "failed" }));
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      onOpen((await createProject(name.trim())).project_id);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "프로젝트를 만들지 못했습니다. 백엔드 연결을 확인하세요.");
      setBusy(false);
    }
  }

  return (
    <section className="shelf projects" aria-labelledby="projects-heading">
      <div className="shelf-head">
        <div className="shelf-title">
          <h2 id="projects-heading">프로젝트</h2>
          {state.kind === "ready" && <span className="shelf-count">{state.items.length}개</span>}
        </div>
        <form className="project-create" onSubmit={(event) => void create(event)}>
          <input
            className="input"
            aria-label="새 프로젝트 이름"
            placeholder="새 프로젝트 이름"
            maxLength={MAX_NAME_CHARS}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            <Icon name="plus" size={15} />
            만들기
          </button>
        </form>
      </div>
      {error && (
        <p className="status error" role="alert">
          {error}
        </p>
      )}
      {state.kind === "loading" && <p className="muted">프로젝트를 불러오는 중…</p>}
      {state.kind === "failed" && <p className="status error">프로젝트를 불러오지 못했습니다. 백엔드 연결을 확인하세요.</p>}
      {state.kind === "ready" && state.items.length === 0 && (
        <p className="muted project-empty">
          아직 프로젝트가 없습니다. 이름을 적고 만들기를 누르세요. 프로젝트에 서재의 논문을 넣고, 논문마다 목표·기법·데이터·결과·한계를 정리한
          카드를 만들어 나란히 봅니다.
        </p>
      )}
      {state.kind === "ready" && state.items.length > 0 && (
        <ol className="project-list">
          {state.items.map((item) => (
            <li key={item.project_id} data-project-id={item.project_id}>
              <button type="button" className="project-row" onClick={() => onOpen(item.project_id)}>
                <span className="project-name">{item.name}</span>
                <span className="project-count">{item.paper_count}편</span>
                <time className="project-when" dateTime={item.updated_at} title={formatTime(item.updated_at)}>
                  {relativeTime(item.updated_at)}
                </time>
                {item.instructions && <span className="project-instructions">{item.instructions}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
