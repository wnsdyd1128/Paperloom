/**
 * 프로젝트 화면 (2026-11-29 사용자 요청: Claude 프로젝트처럼 논문을 묶고 그 안에서 여러 논문을 나란히 본다).
 * 이름·지침(연구 질문·정리 기준), 넣은 논문과 논문 카드 비교표. 카드는 이 PC의 Claude Code 브리지가 논문 본문 전체를 읽고
 * 만든다(구독 사용량). 한 번에 한 편씩 만들고, "빠진 카드 만들기"는 카드가 없는 논문을 차례로 만든다. 카드를 만드는 줄은 이 화면 밖
 * (cardQueue.ts)에 있어 다른 화면으로 넘어가도 이어지고, 돌아오면 만드는 중인 논문이 그대로 보인다(2026-11-30 사용자 요청).
 * 오른쪽은 프로젝트 대화다(2026-11-30 사용자 요청 "프로젝트에서도 대화 기능"): Reader의 대화 칸과 같은 칸이고, 지침과 카드를 늘
 * 보내며 원문은 사용자가 붙인 논문만 보낸다(ChatPanel owner "project"). 머리의 "대화"로 열고 닫는다.
 */
// 대화 칸(ChatPanel) 모양은 Reader 사이드바와 같은 reader.css에 있다(대화 탭 ChatTab.tsx도 이렇게 불러온다)
import "../reader/reader.css";
import "./projects.css";

import { type FormEvent, useEffect, useRef, useState } from "react";

import { confirmAction } from "../../shared/ConfirmDialog";
import { ApiError } from "../../shared/http";
import { Icon } from "../../shared/Icon";
import type { Citation } from "../answers/api";
import type { Artifact } from "../artifacts/artifact";
import { ArtifactWindow } from "../artifacts/ArtifactWindow";
import { type Bridge, bridgeState } from "../chat/BridgeStatus";
import { type ChatOwner, ChatPanel } from "../chat/ChatPanel";
import type { Paper } from "../library/api";
import { useSideWidth } from "../reader/SideResizer";
import { AddPapersDialog } from "./AddPapersDialog";
import {
  addPapers,
  deleteProject,
  getProject,
  MAX_INSTRUCTIONS_CHARS,
  MAX_NAME_CHARS,
  type PaperCard,
  type Project,
  type ProjectPaper,
  removePaper,
  updateProject,
} from "./api";
import { matchesProjectPaper, missingCards } from "./card";
import { enqueueCards, onCardMade, useCardWork } from "./cardQueue";
import { CardTable } from "./CardTable";

type State = Readonly<{ kind: "loading" }> | Readonly<{ kind: "ready"; project: Project }> | Readonly<{ kind: "missing" }> | Readonly<{ kind: "failed" }>;

type Props = Readonly<{
  projectId: string;
  bridge: Bridge;
  /** 머리 검색 칸의 글: 모든 낱말이 제목·저자·카드 글에 있는 논문만 비교표에 보인다. 비었으면 모두 */
  query: string;
  onClearQuery: () => void;
  /** 그 검색어로 서재 전체(제목)를 찾는다(서재 화면으로 간다) */
  onSearchLibrary: (query: string) => void;
  onBack: () => void;
  onOpenPaper: (paper: Paper) => void;
  onOpenCitation: (citation: Citation) => void;
}>;

const CHAT_KEY = "paperloom.project.chat"; // 대화 칸을 닫아 두었는지(이 브라우저에서만 기억하는 편의 설정)

function storedChatOpen(): boolean {
  try {
    return localStorage.getItem(CHAT_KEY) !== "closed";
  } catch {
    return true;
  }
}

/** 프로젝트 대화가 보는 프로젝트: 원문을 붙일 논문과, 지침·논문·카드를 마지막으로 바꾼 때(그 뒤 첫 질문은 카드를 다시 보낸다) */
function chatOwner(project: Project): ChatOwner {
  const changes = [project.updated_at, ...project.papers.flatMap((item) => (item.card ? [item.card.created_at] : []))];
  return {
    kind: "project",
    projectId: project.project_id,
    papers: project.papers.map((item) => ({ paperId: item.paper.paper_id, title: item.paper.title })),
    changedAt: changes.reduce((latest, at) => (at > latest ? at : latest)),
  };
}

/** 그 논문의 카드를 바꾼 화면 상태(그 논문이 이 프로젝트에 없거나 아직 읽는 중이면 그대로) */
function withCard(state: State, paperId: string, card: PaperCard): State {
  if (state.kind !== "ready") return state;
  return { kind: "ready", project: { ...state.project, papers: state.project.papers.map((item) => (item.paper.paper_id === paperId ? { ...item, card } : item)) } };
}

export function ProjectPage({ projectId, bridge, query, onClearQuery, onSearchLibrary, onBack, onOpenPaper, onOpenCitation }: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const work = useCardWork();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(storedChatOpen);
  const [artifact, setArtifact] = useState<Readonly<{ artifact: Artifact; nonce: number }> | null>(null);
  const side = useSideWidth();
  const latest = useRef(0); // 마지막으로 보낸 프로젝트 읽기. 늦게 온 앞 응답이 새 상태를 덮지 않는다

  useEffect(() => {
    const load = (first: boolean) => {
      const asked = ++latest.current;
      getProject(projectId)
        .then((project) => {
          if (asked === latest.current) setState({ kind: "ready", project });
        })
        .catch((error) => {
          if (asked !== latest.current) return;
          const failed: State = error instanceof ApiError && error.status === 404 ? { kind: "missing" } : { kind: "failed" };
          setState((current) => (first || current.kind !== "ready" ? failed : current)); // 다시 읽기가 실패하면 보이던 표를 둔다
        });
    };
    setState({ kind: "loading" });
    // 카드를 저장하면(이 화면을 떠나 있는 동안 저장했으면 돌아와 읽는 중일 수 있다) 바로 그 줄에 넣고 프로젝트를 다시 읽는다
    const stop = onCardMade((paperId, card) => {
      setState((current) => withCard(current, paperId, card));
      load(false);
    });
    load(true);
    return stop;
  }, [projectId]);

  if (state.kind === "loading") return <p className="muted">프로젝트를 불러오는 중…</p>;
  if (state.kind === "missing") {
    return (
      <p className="status error">
        프로젝트를 찾을 수 없습니다. 지워졌을 수 있습니다.{" "}
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          프로젝트 목록
        </button>
      </p>
    );
  }
  if (state.kind === "failed") return <p className="status error">프로젝트를 불러오지 못했습니다. 백엔드 연결을 확인하세요.</p>;
  const { project } = state;
  const missing = missingCards(project.papers);
  const searching = query.trim() !== "";
  const shownPapers = searching ? project.papers.filter((item) => matchesProjectPaper(item, query)) : project.papers;
  const running = work.making.size > 0 || work.queued.size > 0;
  const bridgeOff = bridgeState(bridge) === "offline" ? "Claude Code 브리지가 꺼져 있습니다. 설정에서 켜는 방법을 보세요." : null;

  const show = (next: Project) => setState({ kind: "ready", project: next });

  /** 카드를 만드는 줄에 넣는다(cardQueue.ts). 한 편이 실패하면 그 줄에 까닭을 두고 다음 편으로 간다(브리지가 꺼졌으면 멈춘다) */
  function make(items: readonly ProjectPaper[], force: boolean) {
    enqueueCards(
      items.map((item) => ({ paperId: item.paper.paper_id, versionId: item.paper.current_version.version_id, force })),
      bridge,
    );
  }

  function makeMissing() {
    const question = `${missing.length}편의 카드를 차례로 만듭니다. 논문마다 본문 전체를 이 PC의 Claude Code에 보냅니다(구독 사용량). 계속할까요?`;
    if (missing.length === 1 || window.confirm(question)) make(missing, false);
  }

  /** 넣었으면 창을 닫고 null, 못 넣었으면 창에 보일 까닭 */
  async function add(paperIds: readonly string[]): Promise<string | null> {
    try {
      show(await addPapers(project.project_id, paperIds));
      setAdding(false);
      return null;
    } catch (error) {
      return error instanceof ApiError ? error.message : "논문을 넣지 못했습니다. 백엔드 연결을 확인하세요.";
    }
  }

  async function remove(item: ProjectPaper) {
    try {
      await removePaper(project.project_id, item.paper.paper_id);
      // 그사이 만든 카드를 잃지 않게 지금 상태에서 뺀다
      setState((current) => {
        if (current.kind !== "ready") return current;
        const papers = current.project.papers.filter((other) => other.paper.paper_id !== item.paper.paper_id);
        return { kind: "ready", project: { ...current.project, papers, paper_count: papers.length } };
      });
    } catch {
      setNotice("논문을 빼지 못했습니다.");
    }
  }

  async function removeProject() {
    const question = { title: "프로젝트를 지울까요?", subject: project.name, body: "논문과 카드는 서재에 남고, 이 프로젝트의 대화는 지웁니다.", confirmLabel: "지우기" };
    if (!(await confirmAction(question))) return;
    try {
      await deleteProject(project.project_id);
      onBack();
    } catch {
      setNotice("프로젝트를 지우지 못했습니다.");
    }
  }

  function toggleChat() {
    setChatOpen((open) => {
      try {
        localStorage.setItem(CHAT_KEY, open ? "closed" : "open");
      } catch {
        // 기억하지 못해도 이번 화면에서는 바뀐다
      }
      return !open;
    });
  }

  return (
    <div className="project-layout">
      <div className="project-main-wrap">
        <div className="project-main">
          <section className="shelf project" aria-labelledby="project-heading">
            <button type="button" className="btn btn-ghost project-back" onClick={onBack}>
              <Icon name="chevronLeft" size={15} />
              프로젝트
            </button>
            <div className="shelf-head">
              <ProjectName project={project} onSaved={show} />
              <div className="shelf-tools">
                <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>
                  <Icon name="plus" size={15} />
                  논문 넣기
                </button>
                {/* 빠진 카드가 없으면 단추도 없다(못 누르는 큰 단추가 머리에 남지 않게) */}
                {missing.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={running || bridgeOff !== null}
                    title={bridgeOff ?? "카드가 없는 논문의 카드를 차례로 만듭니다 (Claude Code, 구독 사용량)"}
                    onClick={makeMissing}
                  >
                    <Icon name="sparkles" size={15} />
                    빠진 카드 만들기 ({missing.length}편)
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-pressed={chatOpen}
                  title={chatOpen ? "대화 칸 닫기" : "이 프로젝트의 논문들에 대해 Claude와 대화합니다 (Claude Code, 구독 사용량)"}
                  onClick={toggleChat}
                >
                  <Icon name="chat" size={15} />
                  대화
                </button>
                <button type="button" className="btn btn-icon project-delete" aria-label="프로젝트 지우기" title="프로젝트 지우기 (논문은 서재에 남습니다)" onClick={() => void removeProject()}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </div>
            {notice && (
              <p className="status error" role="alert">
                {notice}
              </p>
            )}
            <Instructions project={project} onSaved={show} />
            {searching && project.papers.length > 0 && (
              <p className="search-status project-search-status" role="status">
                {shownPapers.length === 0
                  ? "이 프로젝트에서 찾은 논문이 없습니다. 모든 낱말이 제목·저자·카드 글에 있어야 합니다."
                  : `이 프로젝트에서 ${shownPapers.length}편을 찾았습니다 (모두 ${project.papers.length}편).`}
                <button type="button" className="btn btn-ghost" onClick={onClearQuery}>
                  검색 지우기
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => onSearchLibrary(query)}>
                  서재 전체에서 찾기
                </button>
              </p>
            )}
            {project.papers.length === 0 ? (
              <div className="project-empty">
                <p className="muted">아직 넣은 논문이 없습니다. "논문 넣기"로 서재의 논문을 넣으면 논문마다 카드를 만들어 목표·기법·데이터·결과·한계를 나란히 볼 수 있습니다.</p>
              </div>
            ) : (
              shownPapers.length > 0 && (
                <CardTable
                  papers={shownPapers}
                  work={work}
                  blocked={bridgeOff ?? (running ? "다른 논문의 카드를 만드는 중입니다." : null)}
                  onOpenPaper={onOpenPaper}
                  onOpenCitation={onOpenCitation}
                  onMakeCard={(item, force) => make([item], force)}
                  onRemove={(item) => void remove(item)}
                />
              )
            )}
            {adding && <AddPapersDialog members={new Set(project.papers.map((item) => item.paper.paper_id))} onAdd={add} onClose={() => setAdding(false)} />}
          </section>
        </div>
        {/* 답의 아티팩트는 비교표 위에 겹쳐 연다(Reader에서 본문 위에 여는 것과 같다). 여러 논문이라 논문 그림 번호는 쓰지 않는다 */}
        {artifact && <ArtifactWindow key={artifact.nonce} artifact={artifact.artifact} versionId={null} onClose={() => setArtifact(null)} />}
      </div>
      {/* 닫아도 대화·입력이 남도록 숨기기만 한다 */}
      <aside className="project-chat" hidden={!chatOpen} aria-label="프로젝트 대화" style={{ width: side.width }}>
        {side.handle}
        <ChatPanel
          owner={chatOwner(project)}
          bridge={bridge}
          visible={chatOpen}
          onShowCitation={onOpenCitation}
          onOpenArtifact={(opened) => setArtifact({ artifact: opened, nonce: Date.now() })}
        />
      </aside>
    </div>
  );
}

/** 프로젝트 이름. 연필을 누르면 고치고 Enter로 저장, Esc로 그만둔다 */
function ProjectName({ project, onSaved }: Readonly<{ project: Project; onSaved: (project: Project) => void }>) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next || next === project.name) {
      setEditing(false);
      return;
    }
    try {
      onSaved(await updateProject(project.project_id, { name: next }));
      setEditing(false);
      setError(null);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "이름을 바꾸지 못했습니다.");
    }
  }

  if (editing) {
    return (
      <form className="shelf-title project-rename" onSubmit={(event) => void save(event)}>
        <input
          className="input"
          aria-label="프로젝트 이름"
          maxLength={MAX_NAME_CHARS}
          value={name}
          autoFocus
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.stopPropagation();
              setName(project.name);
              setEditing(false);
              setError(null);
            }
          }}
        />
        <button type="submit" className="btn btn-secondary">
          저장
        </button>
        {error && (
          <span className="status error" role="alert">
            {error}
          </span>
        )}
      </form>
    );
  }
  return (
    <div className="shelf-title">
      <h2 id="project-heading">{project.name}</h2>
      <span className="shelf-count">{project.paper_count}편</span>
      <button
        type="button"
        className="btn btn-icon"
        aria-label="프로젝트 이름 바꾸기"
        title="이름 바꾸기"
        onClick={() => {
          setName(project.name);
          setEditing(true);
        }}
      >
        <Icon name="pencil" size={14} />
      </button>
    </div>
  );
}

/** 지침: 연구 질문·정리 기준. 칸을 떠나면 저장한다 */
function Instructions({ project, onSaved }: Readonly<{ project: Project; onSaved: (project: Project) => void }>) {
  const [text, setText] = useState(project.instructions);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  async function save() {
    if (text.trim() === project.instructions) return;
    setStatus("saving");
    try {
      const saved = await updateProject(project.project_id, { instructions: text });
      onSaved(saved);
      setText(saved.instructions);
      setStatus("saved");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="project-instructions-field">
      <div className="project-instructions-head">
        <label htmlFor="project-instructions">지침</label>
        <span className="project-save-state" role="status">
          {status === "saving" ? "저장하는 중…" : status === "saved" ? "저장했습니다" : status === "failed" ? "저장하지 못했습니다. 다시 칸을 떠나면 저장합니다." : ""}
        </span>
      </div>
      {/* 쉬는 동안은 테두리 없는 글이고, 마우스를 올리면 면이, 고칠 때는 입력 칸이 된다. 높이는 글을 따른다 */}
      <textarea
        id="project-instructions"
        className="input"
        rows={1}
        maxLength={MAX_INSTRUCTIONS_CHARS}
        placeholder="이 프로젝트의 연구 질문이나 정리 기준을 적어 두세요 (예: 캐시 간섭을 줄이는 스케줄링 기법 비교)"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setStatus("idle");
        }}
        onBlur={() => void save()}
      />
    </div>
  );
}
