/**
 * 서재·프로젝트·답변 화면의 틀 (U6, 시안 Library): 머리(로고, 서재/프로젝트/답변/설정, Claude Code 상태, 제목 검색, PDF 등록)와
 * 화면 어디에나 PDF를 끌어다 놓는 받침. 제목 검색은 서재 표를 거르고 찾은 낱말을 표시한다(D1: 검색 패널을 뺐다).
 * 검색 대상을 저자로 바꾸면 저자 이름으로 찾는다. 서재에서 Ctrl+F(Mac은 Cmd+F)는 브라우저 찾기 대신 검색 칸으로 간다
 * (2026-11-25 사용자 요청).
 */
import "./library.css";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

import { ApiError } from "../../shared/http";
import { Icon } from "../../shared/Icon";
import { Toast } from "../../shared/Toast";
import type { Citation } from "../answers/api";
import { ConversationsPage } from "../answers/ConversationsPage";
import { bridgeState, useBridge } from "../chat/BridgeStatus";
import { BundlesPage } from "../export/BundlesPage";
import { ExportDialog } from "../export/ExportDialog";
import { wikiExportShown } from "../export/draft";
import { useOutbox } from "../export/useOutbox";
import { ProjectPage } from "../projects/ProjectPage";
import { ProjectsPage } from "../projects/ProjectsPage";
import { navigationKeyAction } from "../reader/navigationKeys";
import { search, type SnippetPart } from "../search/api";
import { SettingsDialog } from "../settings/SettingsDialog";
import type { Conversation } from "../threads/api";
import type { Paper } from "./api";
import { searchAuthors } from "./authorSearch";
import { FileDrop } from "./FileDrop";
import { LibraryPage } from "./LibraryPage";
import { useLibrary } from "./useLibrary";

/** 검색 대상 (2026-11-25 사용자 요청). 제목은 서버가 찾고(IMPL §7.1), 저자는 받아 둔 서재 목록에서 찾는다(authorSearch.ts) */
type SearchField = "title" | "author";

const FIELD_COPY: Record<SearchField, Readonly<{ option: string; label: string; placeholder: string; hint: string }>> = {
  title: { option: "제목", label: "제목 검색어", placeholder: "논문 제목 검색", hint: "제목의 낱말 (앞부분만 써도 됩니다). Enter로 찾습니다 (Ctrl+F)" },
  author: { option: "저자", label: "저자 검색어", placeholder: "저자 검색", hint: "저자 이름의 일부. Enter로 찾습니다 (Ctrl+F)" },
};

type Search =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; hits: ReadonlyMap<string, readonly SnippetPart[]> }>
  /** 저자 검색: 찾은 논문은 지금 서재 목록에서 그때그때 셈한다(논문을 지우거나 저자를 고치면 따라 바뀐다) */
  | Readonly<{ kind: "authors"; query: string }>
  | Readonly<{ kind: "failed"; message: string }>;

type View = "library" | "projects" | "answers" | "bundles";

type Props = Readonly<{
  view: View;
  /** 프로젝트 화면(view projects)에서 연 프로젝트. 없으면 프로젝트 목록 */
  projectId: string | null;
  onView: (view: View) => void;
  /** 프로젝트를 연다. null이면 프로젝트 목록으로 */
  onOpenProject: (projectId: string | null) => void;
  onOpenPaper: (paper: Paper) => void;
  onOpenConversation: (conversation: Conversation) => void;
  onOpenCitation: (citation: Citation) => void;
}>;

export function LibraryShell({ view, projectId, onView, onOpenProject, onOpenPaper, onOpenConversation, onOpenCitation }: Props) {
  const library = useLibrary(onOpenPaper);
  const bridge = useBridge();
  const outbox = useOutbox();
  // Wiki로 내보내기는 개발 중이라 설정(wiki.enabled)이 켜져 있을 때만 보인다. 꺼져 있으면 /bundles도 서재를 보인다
  const wikiExport = wikiExportShown(outbox.outbox);
  const shown = view === "bundles" && !wikiExport ? "library" : view;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exporting, setExporting] = useState<readonly Paper[] | null>(null);
  const [query, setQuery] = useState("");
  const [field, setField] = useState<SearchField>("title");
  const [found, setFound] = useState<Search>({ kind: "idle" });
  // 프로젝트 화면에서는 머리 검색 칸이 그 프로젝트의 비교표를 적는 대로 거른다(2026-11-30 사용자 요청 "프로젝트 안을 찾게").
  // 서재 검색어와 따로 두고, 다른 프로젝트를 열면 비운다
  const inProject = view === "projects" && projectId !== null;
  const [projectQuery, setProjectQuery] = useState("");
  useEffect(() => setProjectQuery(""), [projectId]);
  const authorHits = useMemo(() => (found.kind === "authors" ? searchAuthors(library.papers, found.query) : null), [found, library.papers]);
  const dragging = useFileDrop((files) => startUpload(files));
  const fileInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const state = bridgeState(bridge);
  // 리더의 본문 찾기와 같은 키다. 답변·bundle 화면과 설정·내보내기 창이 열려 있는 동안에는 브라우저 찾기를 그대로 둔다
  // (제목 검색은 서재 표·프로젝트 비교표만 거르고, 창 뒤의 칸으로 포커스가 가면 안 된다: 프로젝트 화면의 논문 넣기 창 등).
  const findsTitles = (shown === "library" || inProject) && !settingsOpen && exporting === null;
  useEffect(() => {
    if (!findsTitles) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (navigationKeyAction(event) !== "find" || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      searchInput.current?.focus();
      searchInput.current?.select(); // 다시 누르면 적어 둔 검색어를 골라 바로 바꿔 쓸 수 있다
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [findsTitles]);
  // 빈 서재의 받침에서 시작한 올리기는 첫 논문이 표에 들어와도 결과를 다 보여 줄 때까지 받침을 둔다
  const [heldInline, setHeldInline] = useState(false);
  const emptyShelf = shown === "library" && library.list.kind === "ready" && library.papers.length === 0;
  const inlineDrop = emptyShelf || (shown === "library" && heldInline);
  const overlay = !inlineDrop && (dragging || library.uploadStatus.kind !== "idle");

  function startUpload(files: File[]) {
    if (emptyShelf) setHeldInline(true);
    void library.upload(files);
  }

  function settleUpload() {
    setHeldInline(false);
    library.settleUpload();
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    void runSearch(field, query);
  }

  /** 검색 대상을 바꾸면 적어 둔 검색어로 바로 다시 찾는다 */
  function changeField(next: SearchField) {
    setField(next);
    void runSearch(next, query);
  }

  async function runSearch(target: SearchField, text: string) {
    if (!text.trim()) {
      setFound({ kind: "idle" });
      return;
    }
    onView("library");
    if (target === "author") {
      setFound({ kind: "authors", query: text });
      return;
    }
    setFound({ kind: "loading" });
    try {
      const result = await search(text);
      setFound({ kind: "ready", hits: new Map(result.papers.map((hit) => [hit.paper_id, hit.title])) });
    } catch (error) {
      const message =
        error instanceof ApiError && error.body.code === "INVALID_QUERY" ? error.message : "검색하지 못했습니다. 백엔드 연결을 확인하세요.";
      setFound({ kind: "failed", message });
    }
  }

  function clearSearch() {
    setQuery("");
    setFound({ kind: "idle" });
  }

  return (
    <div className="library-shell">
      <header className="library-head">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <h1 className="brand-name">Paperloom</h1>
        </span>
        <nav className="library-nav" aria-label="화면">
          <button type="button" aria-current={shown === "library" ? "page" : undefined} onClick={() => onView("library")}>
            서재
          </button>
          <button type="button" aria-current={view === "projects" ? "page" : undefined} onClick={() => (projectId ? onOpenProject(null) : onView("projects"))}>
            프로젝트
          </button>
          <button type="button" aria-current={view === "answers" ? "page" : undefined} onClick={() => onView("answers")}>
            답변
          </button>
          {wikiExport && (
            <button type="button" aria-current={view === "bundles" ? "page" : undefined} onClick={() => onView("bundles")}>
              내보낸 bundle
            </button>
          )}
          <button type="button" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            설정
          </button>
        </nav>
        <div className="library-head-right">
          {/* 색만으로 구분하지 않도록 상태를 글로도 쓴다 (IMPL §10.4). 누르면 설정의 연결 상태와 켜는 명령을 본다 */}
          <button
            type="button"
            className="bridge-indicator"
            data-state={state}
            title={state === "offline" ? "Claude Code 브리지가 꺼져 있습니다. 누르면 켜는 방법을 봅니다." : "Claude Code (이 PC, 구독 사용량)"}
            onClick={() => setSettingsOpen(true)}
          >
            <span className="bridge-dot" aria-hidden="true" />
            Claude Code{state === "offline" ? " 꺼짐" : state === "checking" ? " 확인 중" : " (이 PC)"}
          </button>
          <form role="search" className="title-search" onSubmit={(event) => (inProject ? event.preventDefault() : void onSearch(event))}>
            <Icon name="search" size={15} />
            {inProject ? (
              <span className="search-scope" title="이 프로젝트의 논문만 찾습니다. 서재 전체는 찾은 결과 줄의 단추로 찾습니다">
                프로젝트
              </span>
            ) : (
              <select className="input search-field" aria-label="검색 대상" value={field} onChange={(event) => changeField(event.target.value as SearchField)}>
                <option value="title">{FIELD_COPY.title.option}</option>
                <option value="author">{FIELD_COPY.author.option}</option>
              </select>
            )}
            <input
              ref={searchInput}
              type="search"
              aria-label={inProject ? "이 프로젝트에서 찾기" : FIELD_COPY[field].label}
              aria-keyshortcuts="Control+F"
              placeholder={inProject ? "제목·저자·카드에서 찾기" : FIELD_COPY[field].placeholder}
              title={inProject ? "제목·저자·카드 글의 낱말. 적는 대로 비교표를 거릅니다 (Ctrl+F)" : FIELD_COPY[field].hint}
              value={inProject ? projectQuery : query}
              onChange={(event) => {
                if (inProject) {
                  setProjectQuery(event.target.value);
                  return;
                }
                setQuery(event.target.value);
                if (!event.target.value) setFound({ kind: "idle" });
              }}
            />
          </form>
          <button type="button" className="btn btn-primary upload-button" disabled={library.uploading} onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={15} />
            PDF 등록
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            hidden
            aria-label="PDF 파일"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = ""; // 같은 파일을 다시 고를 수 있게
              if (files.length > 0) startUpload(files);
            }}
          />
        </div>
      </header>
      <div className="library-notices">
        {shown === "library" && <SearchStatus found={found} authorCount={authorHits?.size ?? 0} onClear={clearSearch} />}
      </div>
      <main className="library-main">
        {shown === "library" && (
          <LibraryPage
            library={library}
            hits={found.kind === "ready" ? found.hits : null}
            authorHits={authorHits}
            wikiExport={wikiExport}
            exportProblem={outbox.problem}
            dropZone={
              inlineDrop ? (
                <FileDrop status={library.uploadStatus} near={dragging} onPick={() => fileInput.current?.click()} onSettled={settleUpload} />
              ) : null
            }
            onOpen={onOpenPaper}
            onExport={setExporting}
          />
        )}
        {shown === "projects" &&
          (projectId ? (
            <ProjectPage
              key={projectId}
              projectId={projectId}
              bridge={bridge}
              query={projectQuery}
              onClearQuery={() => setProjectQuery("")}
              onSearchLibrary={(text) => {
                setField("title");
                setQuery(text);
                void runSearch("title", text);
              }}
              onBack={() => onOpenProject(null)}
              onOpenPaper={onOpenPaper}
              onOpenCitation={onOpenCitation}
            />
          ) : (
            <ProjectsPage onOpen={onOpenProject} />
          ))}
        {shown === "answers" && <ConversationsPage onOpen={onOpenConversation} onOpenCitation={onOpenCitation} />}
        {shown === "bundles" && <BundlesPage />}
      </main>
      {overlay && (
        <div className="drop-overlay" data-dragging={dragging || undefined} aria-hidden="true">
          <FileDrop status={library.uploadStatus} near={dragging} onSettled={settleUpload} />
        </div>
      )}
      <Toast notice={library.notice} onClose={library.dismissNotice} />
      {settingsOpen && <SettingsDialog bridge={bridge} onClose={() => setSettingsOpen(false)} />}
      {exporting && (
        <ExportDialog
          papers={exporting}
          onClose={() => setExporting(null)}
          onShowHistory={() => {
            setExporting(null);
            onView("bundles");
          }}
        />
      )}
    </div>
  );
}

function SearchStatus({ found, authorCount, onClear }: Readonly<{ found: Search; authorCount: number; onClear: () => void }>) {
  if (found.kind === "idle") return null;
  if (found.kind === "loading") return <p className="status pending">찾는 중…</p>;
  if (found.kind === "failed") {
    return (
      <p className="status error" role="status">
        {found.message}
      </p>
    );
  }
  const [place, count, rule] =
    found.kind === "authors" ? ["저자", authorCount, "모든 낱말이 한 저자의 이름에 있어야 합니다."] : ["제목", found.hits.size, "모든 낱말이 제목에 있어야 합니다."];
  return (
    <p className="search-status" role="status">
      {count === 0 ? `${place}에서 찾은 논문이 없습니다. ${rule}` : `${place}에서 ${count}편을 찾았습니다.`}
      <button type="button" className="btn btn-ghost" onClick={onClear}>
        검색 지우기
      </button>
    </p>
  );
}

/** 창 어디에나 파일을 끌어다 놓으면 받는다. 파일을 끄는 동안 true. 글이나 링크를 끄는 것은 무시한다. */
function useFileDrop(onFiles: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    let depth = 0; // dragenter·dragleave는 자식 요소마다 온다
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth++;
      setDragging(true);
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault(); // 놓기를 받는다(브라우저가 PDF를 열지 않게)
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      onFilesRef.current([...(event.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
  return dragging;
}
