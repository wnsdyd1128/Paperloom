/**
 * 프로젝트 목록 (2026-11-29 사용자 요청: Claude 프로젝트처럼 서재의 논문을 묶는다). 최근에 바꾼 프로젝트가 먼저다(서버 차례).
 * "새 프로젝트" 창에서 이름과 지침을 적어 만들면 그 프로젝트를 연다(2026-11-30 사용자 요청: 머리의 이름 칸 대신 창).
 */
import "./projects.css";

import { useEffect, useState } from "react";

import { Icon } from "../../shared/Icon";
import { formatTime, relativeTime } from "../../shared/time";
import { listProjects, type ProjectSummary } from "./api";
import { NewProjectDialog } from "./NewProjectDialog";

type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; items: readonly ProjectSummary[] }> | Readonly<{ kind: "failed" }>;

export function ProjectsPage({ onOpen }: Readonly<{ onOpen: (projectId: string) => void }>) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    listProjects()
      .then((items) => setState({ kind: "ready", items }))
      .catch(() => setState({ kind: "failed" }));
  }, []);

  return (
    <section className="shelf projects" aria-labelledby="projects-heading">
      <div className="shelf-head">
        <div className="shelf-title">
          <h2 id="projects-heading">프로젝트</h2>
          {state.kind === "ready" && <span className="shelf-count">{state.items.length}개</span>}
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} />
          새 프로젝트
        </button>
      </div>
      {state.kind === "loading" && <p className="muted">프로젝트를 불러오는 중…</p>}
      {state.kind === "failed" && <p className="status error">프로젝트를 불러오지 못했습니다. 백엔드 연결을 확인하세요.</p>}
      {state.kind === "ready" && state.items.length === 0 && (
        <p className="muted project-empty">
          아직 프로젝트가 없습니다. 새 프로젝트를 눌러 이름과 지침을 적으세요. 프로젝트에 서재의 논문을 넣고, 논문마다
          목표·기법·데이터·결과·한계를 정리한 카드를 만들어 나란히 보고, 그 논문들에 대해 Claude와 대화합니다.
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
      {creating && <NewProjectDialog onCreated={(project) => onOpen(project.project_id)} onClose={() => setCreating(false)} />}
    </section>
  );
}
