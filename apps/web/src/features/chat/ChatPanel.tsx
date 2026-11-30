import { type ClipboardEvent, type DragEvent, type FormEvent, Fragment, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Icon } from "../../shared/Icon";
import { formatTime, relativeTime } from "../../shared/time";
import type { Anchor } from "../annotations/api";
import { type Answer, type AnswerContext, type Citation, discardAnswer, listAnswers } from "../answers/api";
import type { Artifact } from "../artifacts/artifact";
import { AnswerMarkdown } from "../answers/AnswerMarkdown";
import { findCitation } from "../answers/citations";
import { type ContextPacket, createPacket, EVIDENCE_ROLE_LABELS, type Intent } from "../context/api";
import { formatMathForCopy } from "../../shared/mathCopy";
import { approxPages } from "../settings/api";
import { usePreferences } from "../settings/PreferencesProvider";
import { askClaude, cancelClaude, CHAT_MODELS, type ChatModel, type ChatSkill, listSkills, MAX_QUESTION_CHARS } from "./api";
import { type Bridge, BridgeStatus } from "./BridgeStatus";
import { type AttachedImage, imageFiles, MAX_CHAT_IMAGES, prepareImage } from "./chatImages";
import { PROMPT_STATUS_LABELS, type PromptStatus, usePromptBox } from "./promptBox";
import { finishTurn, onTurnFinished, runningTurn, startTurn, type TurnOutcome, updateTurn, useRunningTurn } from "./runningTurn";
import {
  conversationTurns,
  deleteSession,
  type ForkDraft,
  listSessionMeta,
  recordFork,
  renameSession,
  type Session,
  type SessionMeta,
  type SessionOwner,
  sessionsOf,
} from "./sessions";
import { invokedSkill, matchingSkills, skillPrompt, skillQuery, splitSkill } from "./skillCommand";
import { SkillChip } from "./SkillChip";
import { MOTION_STYLE, StreamingAnswer } from "./StreamingAnswer";
import { FullTextPicker } from "./FullTextPicker";
import { matchingPapers, mentionAt, withoutMention } from "./mentionCommand";
import { type ChatScope, planProjectTurn, planTurn, sentFullText } from "./turnPlan";

/**
 * Reader가 대화 칸에 넘기는 일. nonce가 바뀔 때마다 한 번 처리하고, 대화 목록을 받은 뒤에 처리한다.
 * - ask: 이 packet으로 바로 묻는다.
 * - attach: 고른 위치를 입력칸에 붙인다. text가 있으면 입력칸에 넣는다(원문 위 질문 창을 옮긴 경우).
 * - open: 그 대화를 연다(원문 위 대화를 사이드바로 옮긴 경우).
 * - summary: 지금 대화에서 논문 본문 범위로 3줄 요약을 묻는다(머리의 "3줄 요약", A9).
 */
export type ChatRequest =
  | Readonly<{ kind: "ask"; packet: ContextPacket; nonce: number }>
  | Readonly<{ kind: "attach"; anchor: Anchor; text?: string; nonce: number }>
  | Readonly<{ kind: "open"; sessionId: string; nonce: number }>
  | Readonly<{ kind: "summary"; nonce: number }>;

export const SUMMARY_QUESTION = "이 논문을 세 줄로 요약해 주세요. 해결하려는 문제, 핵심 방법, 주요 결과를 한 줄씩 쓰세요.";

// 논문 본문 한도는 설정(기본 설정 · 논문 본문 한도)에서 온다. 서버도 같은 설정으로 자른다.
const SCOPES: readonly Readonly<{ value: ChatScope; label: string; title: (paperChars: number) => string }>[] = [
  { value: "paper", label: "논문 본문", title: (paperChars) => `논문 본문을 앞쪽부터 ${paperChars.toLocaleString("ko-KR")}자(한 단 논문 약 ${approxPages(paperChars)}쪽)까지 함께 보냅니다. 한 대화에 한 번만 보냅니다` },
  { value: "page", label: "현재 쪽", title: () => "지금 보고 있는 쪽의 본문을 함께 보냅니다. 한 대화에 쪽마다 한 번만 보냅니다" },
];
const SCOPE_KEY = "paperloom.chat.scope"; // 이 브라우저에서만 기억하는 편의 설정

function storedScope(): ChatScope {
  try {
    // 예전에 기억한 "선택만"(2026-10-04에 뺐다)은 논문 본문으로 연다
    return localStorage.getItem(SCOPE_KEY) === "page" ? "page" : "paper";
  } catch {
    return "paper";
  }
}

/** 프로젝트 대화의 논문 하나(원문 붙이기 목록) */
export type ChatProjectPaper = Readonly<{ paperId: string; title: string }>;

/**
 * 대화가 딸린 곳. 논문은 Reader 사이드바 대화(범위 논문 본문·현재 쪽, 고른 위치 붙이기, 스킬), 프로젝트는 프로젝트 화면 대화
 * (2026-11-30 사용자 요청: 지침과 논문 카드를 늘 보내고, 사용자가 원문을 붙인 논문만 그 본문을 보낸다. 스킬도 쓴다).
 */
export type ChatOwner =
  | Readonly<{
      kind: "paper";
      paperId: string;
      /** 범위(논문 본문·현재 쪽)의 본문을 읽을 논문 버전 */
      versionId: string;
      /** 지금 보고 있는 쪽 (0부터). 범위 "현재 쪽"이 보낸다 */
      pageIndex: number;
    }>
  | Readonly<{
      kind: "project";
      projectId: string;
      /** 원문을 붙일 수 있는 논문(넣은 차례) */
      papers: readonly ChatProjectPaper[];
      /** 프로젝트(지침·논문·카드)를 마지막으로 바꾼 때. 그 뒤의 첫 질문은 바뀐 지침·카드를 다시 보낸다 */
      changedAt: string;
    }>;

const NO_SESSIONS: ReadonlySet<string> = new Set();
const MAX_FULL_TEXT = 3; // 한 차례에 원문을 붙이는 논문 수 (backend context.models MAX_FULL_TEXT_PAPERS)

type Props = Readonly<{
  owner: ChatOwner;
  bridge: Bridge;
  request?: ChatRequest | null;
  /** 이 패널이 보이는지. 보이게 되면 입력칸에 포커스를 둔다 */
  visible: boolean;
  /** 원문 위 창에서 이어지는 대화. 사이드바 대화 목록에서 뺀다 */
  hiddenSessions?: ReadonlySet<string>;
  onShowCitation: (citation: Citation) => void;
  /** 질문 위 인용(고른 위치)을 눌렀을 때 */
  onShowAnchor?: (anchorId: string) => void;
  /** 답의 쪽 표기(p.19)를 눌렀을 때. 없으면 쪽 표기는 글자로만 보인다(프로젝트 대화는 어느 논문의 쪽인지 모른다) */
  onShowPage?: (pageNumber: number) => void;
  /** 답 안의 아티팩트를 열 때 (Reader 본문 위 창) */
  onOpenArtifact: (artifact: Artifact) => void;
  /** 답을 버렸을 때 (선택 설명·질문 목록이 그 대화의 차례 수를 맞춘다) */
  onDiscarded?: (answer: Answer) => void;
  /** 대화 이름을 바꿨을 때·대화를 지웠을 때 (원문 위에서 옮겨 온 대화면 선택 설명·질문 목록도 맞춘다) */
  onSessionRenamed?: (sessionId: string, title: string) => void;
  onSessionDeleted?: (sessionId: string) => void;
  /** 이 대화를 새 탭으로 분리한다(지금 대화의 ID, 새 대화면 null). 없으면 분리 단추가 없다(이미 분리한 탭) */
  onDetach?: (sessionId: string | null) => void;
}>;

const LIST_LIMIT = 200;

/**
 * Reader 오른쪽 사이드바의 "Claude와 대화" (ADR 0003, 시안 3a–3c). 논문마다 대화가 이어진다: 입력칸에서 묻거나,
 * 고른 위치를 붙여 묻는다. 답은 생성되는 대로 Markdown으로 보이고, 근거 번호·쪽 표기를 누르면 원문 위치로 간다.
 * 모델은 이 PC의 Claude Code가 사용자의 Claude 구독 사용량으로 실행한다. 질문과 답은 검토 전 답변으로 남는다.
 * 답을 만드는 중에는 보내기 단추가 중단 단추다. 만드는 중인 차례는 runningTurn.ts가 들고 있어, 서재로 나갔다 돌아와도
 * 그 대화에서 이어 보인다. 갈래는 지금 대화를 이어받은 새 대화이고, 이어받은 차례를 흐리게
 * 보인다.
 * 머리의 "새 탭으로 분리"는 지금 대화를 별도 탭(ChatTab.tsx)으로 옮긴다 (2026-11-09 사용자 요청). 그 탭도 이 칸을 쓴다.
 * 질문에 이미지를 붙일 수 있다: 입력칸에 붙여 넣기, 이 칸에 끌어 놓기, 이미지 단추 (2026-11-10 사용자 요청, chatImages.ts).
 * 입력칸 첫 글자가 `/`이면 Paperloom 스킬 목록이 뜬다(↑↓로 고르고 Enter·Tab으로 넣고 Esc로 닫는다, 2026-11-19 사용자 결정
 * "B+C", skillCommand.ts). 스킬 질문은 범위와 상관없이 논문 본문과 함께 보낸다(스킬이 논문 전체를 읽는다).
 * 고른 스킬 이름은 입력칸 앞의 칩이 되고 글에는 인자만 남는다(SkillChip.tsx, 2026-11-19 사용자 요청). ×나 맨 앞에서
 * Backspace로 뺀다. 보낼 때 `/이름 인자`로 합친다. 보낸 질문 말풍선에서도 스킬 이름은 칩으로 보인다.
 * 프로젝트 화면의 대화(owner.kind "project", 2026-11-30)도 이 칸이다: 범위·고른 위치 대신 "원문 붙이기"(FullTextPicker.tsx)나 입력칸의
 * `@`(mentionCommand.ts, 2026-11-30 사용자 요청)로 고른 논문의 본문을 함께 보낸다(planProjectTurn). 스킬도 쓴다: 범위를 바꾸지 않고
 * 지침·카드와 붙인 원문으로 보내며, 논문 한 편을 읽는 스킬은 원문을 붙인 논문을 읽는다(각 SKILL.md의 "프로젝트 대화에서").
 */
export function ChatPanel({ owner, bridge, request = null, visible, hiddenSessions = NO_SESSIONS, onShowCitation, onShowAnchor, onShowPage, onOpenArtifact, onDiscarded, onSessionRenamed, onSessionDeleted, onDetach }: Props) {
  // 만드는 중인 차례·답 저장 소식의 열쇠(runningTurn.ts). 논문은 논문 ID, 프로젝트는 "project:" 앞붙이
  const turnKey = owner.kind === "paper" ? owner.paperId : `project:${owner.projectId}`;
  const sessionOwner: SessionOwner = owner.kind === "paper" ? { paper_id: owner.paperId } : { project_id: owner.projectId };
  const [answers, setAnswers] = useState<readonly Answer[]>([]); // 이 논문(프로젝트)의 대화 답, 오래된 것부터
  // 답을 처음 받는 동안은 지금 대화(가장 최근 대화)를 아직 모른다. 그동안 패널을 aria-busy로 둔다.
  const [loading, setLoading] = useState(true);
  // undefined: 아직 고르지 않음(가장 최근 대화를 연다), null: 새 대화. 답을 만드는 중에 돌아왔으면 그 차례의 대화를 연다
  const [chosen, setChosen] = useState<string | null | undefined>(() => {
    const turn = runningTurn(turnKey);
    return turn ? turn.session : undefined;
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [meta, setMeta] = useState<ReadonlyMap<string, SessionMeta>>(new Map()); // 이름·갈라져 나온 대화
  const [fork, setFork] = useState<ForkDraft | null>(() => runningTurn(turnKey)?.fork ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const pending = useRunningTurn(turnKey);
  const [attachments, setAttachments] = useState<readonly Anchor[]>([]);
  const [fullText, setFullText] = useState<readonly string[]>([]); // 프로젝트 대화: 원문을 붙인 논문
  const [images, setImages] = useState<readonly AttachedImage[]>([]); // 질문에 붙인 이미지
  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState<ChatScope>(storedScope);
  const [model, setModel] = useState<ChatModel | null>(null);
  const [skills, setSkills] = useState<readonly ChatSkill[]>([]); // 브리지가 아는 Paperloom 스킬
  const [skillIndex, setSkillIndex] = useState(0); // `/` 목록에서 고른 줄
  const [skillsClosed, setSkillsClosed] = useState<string | null>(null); // Esc로 목록을 닫은 때의 입력칸 글
  const [skillChip, setSkillChip] = useState<string | null>(null); // 입력칸 앞 칩의 스킬 이름
  const [caret, setCaret] = useState(0); // 입력칸의 글자 자리(`@` 목록이 그 앞의 낱말을 본다)
  const [mentionIndex, setMentionIndex] = useState(0); // `@` 목록에서 고른 줄
  const [mentionsClosed, setMentionsClosed] = useState<string | null>(null); // Esc로 `@` 목록을 닫은 때의 입력칸 글
  const caretTo = useRef<number | null>(null); // `@`로 논문을 고른 뒤 둘 글자 자리
  const { preferences } = usePreferences();
  const [error, setError] = useState<string | null>(null);
  // 끝난 차례의 결과: 입력칸 위 상태 줄이 잠깐 보인다
  const [finished, setFinished] = useState<TurnOutcome["kind"] | null>(null);
  const handled = useRef<number | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const squareRef = useRef<HTMLSpanElement>(null);
  const promptStatus: PromptStatus = pending ? (pending.text ? "writing" : "thinking") : finished;
  usePromptBox(
    { input: inputRef, status: statusRef, arrow: arrowRef, square: squareRef },
    { question, busy: pending !== null, status: promptStatus, onStatusClosed: () => setFinished(null) },
  );

  const reload = () =>
    listAnswers({ ...(owner.kind === "paper" ? { paperId: owner.paperId } : { projectId: owner.projectId }), origin: "claude_code", limit: LIST_LIMIT }).then((list) => {
      const ordered = [...list].reverse();
      setAnswers(ordered);
      return ordered;
    });

  const reloadMeta = () => listSessionMeta(sessionOwner).then(setMeta);

  useEffect(() => {
    setLoading(true);
    void reload()
      .catch(() => undefined)
      .finally(() => setLoading(false));
    void reloadMeta().catch(() => undefined);
  }, [turnKey]);

  // 이 논문의 차례가 끝나면(이 칸에서 물었든, 답을 만드는 중에 나갔다 돌아온 칸이든) 그 결과를 보인다.
  useEffect(
    () =>
      onTurnFinished((finished, turn, outcome) => {
        if (finished !== turnKey) return;
        setFinished(outcome.kind);
        if (outcome.kind === "done") {
          const { answer } = outcome;
          const created = answer.session_id;
          // 돌아온 칸이 처음 받은 목록에 이미 있을 수 있다
          setAnswers((current) => (current.some((item) => item.answer_id === answer.answer_id) ? current : [...current, answer]));
          if (turn.fork && created) {
            const link = { parent: turn.fork.parent, at: turn.fork.at };
            setMeta((current) => new Map(current).set(created, { title: turn.fork!.title, fork: link }));
            setFork(null);
          }
          setChosen(created);
        } else if (outcome.kind === "cancelled") {
          setNotice("답 만들기를 중단했습니다. 질문은 입력칸에 돌려 두었습니다.");
          // 인자 없이 보낸 스킬("/review-paper")도 칩으로 돌아오게 이름 뒤에 빈칸을 둔다(splitSkill)
          setQuestion((current) => current || (/^\/\S+$/.test(turn.prompt) ? `${turn.prompt} ` : turn.prompt));
          setImages((current) => (current.length > 0 ? current : turn.images));
          setFullText((current) => (current.length > 0 ? current : (turn.fullText ?? [])));
        } else {
          setError(outcome.message);
        }
      }),
    [turnKey],
  );

  const titles = new Map([...meta].map(([id, item]) => [id, item.title]));
  const links = new Map([...meta].flatMap(([id, item]) => (item.fork ? [[id, item.fork] as const] : [])));
  const sessions = sessionsOf(answers, titles).filter((item) => !hiddenSessions.has(item.id));
  const session = chosen === undefined ? (sessions[0]?.id ?? null) : chosen !== null && hiddenSessions.has(chosen) ? null : chosen;
  const sessionRef = useRef<string | null>(session);
  sessionRef.current = session;
  const forkRef = useRef<ForkDraft | null>(fork);
  forkRef.current = fork;

  useEffect(() => {
    // 대화 목록을 받기 전에는 지금 대화를 모른다(막 연 대화 탭이면 요약을 새 대화에 묻게 된다). 받은 뒤에 처리한다.
    if (!request || loading || handled.current === request.nonce) return;
    handled.current = request.nonce;
    if (request.kind === "ask") {
      void send(request.packet.packet_id, request.packet.question, packetQuote(request.packet));
    } else if (request.kind === "attach") {
      setAttachments((current) =>
        current.some((anchor) => anchor.anchor_id === request.anchor.anchor_id) ? current : [...current, request.anchor],
      );
      if (request.text) setQuestion(request.text);
      inputRef.current?.focus();
    } else if (request.kind === "summary") {
      if (pending) setError("앞 질문의 답을 만드는 중입니다. 끝난 뒤 다시 누르세요.");
      else void ask(SUMMARY_QUESTION, "paper", "summarize", false);
    } else {
      void Promise.all([reload(), reloadMeta()])
        .then(() => setChosen(request.sessionId))
        .catch(() => setError("대화를 불러오지 못했습니다."));
    }
  }, [request, loading]);

  // 사용자가 패널을 열 때만 입력칸에 포커스를 둔다. Reader를 처음 열 때는 본문이 포커스를 가진다(키보드 쪽 이동·선택 단축키).
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisible.current) inputRef.current?.focus();
    wasVisible.current = visible;
  }, [visible]);

  // 브리지가 준비되면 스킬 목록을 받는다(브리지를 다시 켜면 다시 받는다). 프로젝트 대화도 같은 스킬이다(2026-11-30 사용자 요청)
  const bridgeReady = bridge.health !== "checking" && bridge.health?.ready === true;
  useEffect(() => {
    if (!bridgeReady) return;
    let live = true;
    void bridge
      .resolveUrl()
      .then(listSkills)
      .then((found) => {
        if (live) setSkills(found);
      });
    return () => {
      live = false;
    };
  }, [bridgeReady]);

  // 글 맨 앞의 `/스킬 `은 칩으로 옮긴다(목록에서 고르기·직접 치기·붙여 넣기·돌려 둔 질문). 그리기 전에 옮겨 글이 비치지 않는다
  useLayoutEffect(() => {
    const split = splitSkill(question, skills);
    if (!split) return;
    setSkillChip(split.skill.name);
    setQuestion(split.rest);
  }, [question, skills]);

  // `@`로 논문을 고르면 지운 `@낱말` 자리에 글자 자리를 둔다(글을 바꾸면 브라우저는 글 끝으로 옮긴다)
  useLayoutEffect(() => {
    if (caretTo.current === null) return;
    inputRef.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  }, [question]);

  // 갈래면 이어받은 차례도 대화의 일부다(모델이 그 차례를 안다). 범위 본문을 다시 보낼지도 그것까지 보고 정한다.
  const { inherited, own } = conversationTurns(answers, session, links, fork && { parent: fork.parent, at: fork.at });
  const turns = [...inherited, ...own];
  const sentText = sentFullText(turns); // 프로젝트 대화: 이 대화에 이미 원문을 보낸 논문
  const paperTitle = (id: string) => (owner.kind === "project" ? owner.papers.find((paper) => paper.paperId === id)?.title : undefined) ?? "프로젝트에서 뺀 논문";

  // 새 답이 오면 맨 아래로 내린다. 만드는 중인 답은 칸 높이가 spring으로 늘어나므로 늘 때마다 내린다(StreamingAnswer).
  const scrollToEnd = () => {
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  };
  useEffect(scrollToEnd, [turns.length, pending?.text, session]);

  /**
   * 차례 하나를 브리지에 보낸다. 만드는 중인 차례와 그 결과는 runningTurn.ts를 거친다: 답을 받는 중에 이 칸이 사라져도
   * (서재로 나감) 답을 계속 받고, 돌아온 칸이 이어 보인다. 갈래 기록은 칸이 없어도 남긴다.
   */
  async function send(packetId: string, prompt: string, quote: readonly AnswerContext[], attached: readonly AttachedImage[] = [], originals: readonly string[] = []) {
    if (runningTurn(turnKey)) {
      setError("앞 질문의 답을 만드는 중입니다. 끝난 뒤 다시 보내세요.");
      return;
    }
    setError(null);
    setNotice(null);
    setFinished(null);
    const draft = forkRef.current; // 갈래면 원래 대화를 이어받은 새 대화로 묻는다
    const session = sessionRef.current;
    startTurn(turnKey, { prompt, quote, images: attached, text: "", runId: null, session, fork: draft, fullText: originals });
    let outcome = null as TurnOutcome | null;
    try {
      const url = await bridge.resolveUrl();
      const forking = draft ? { fork: true, ...(draft.at ? { fork_at: draft.at } : {}) } : {};
      const sending = attached.length > 0 ? { images: attached.map(({ media_type, data }) => ({ media_type, data })) } : {};
      const body = { packet_id: packetId, question: prompt, session_id: draft?.parent ?? session, model, ...forking, ...sending };
      await askClaude(url, body, (event) => {
        if (event.type === "start") updateTurn(turnKey, (turn) => ({ ...turn, runId: event.run_id }));
        if (event.type === "delta") updateTurn(turnKey, (turn) => ({ ...turn, text: turn.text + event.text }));
        if (event.type === "done") {
          outcome = { kind: "done", answer: event.answer };
          const created = event.answer.session_id;
          if (draft && created) {
            void recordFork(created, sessionOwner, { parent: draft.parent, at: draft.at }, draft.title).catch(() =>
              setError("갈래를 기록하지 못했습니다. 답은 저장됐습니다."),
            );
          }
        }
        if (event.type === "cancelled") outcome = { kind: "cancelled" };
        if (event.type === "error") {
          outcome = { kind: "error", message: event.message };
          if (event.code === "BRIDGE_OFFLINE") bridge.markOffline();
        }
      });
    } finally {
      // 흐름을 읽다 예외가 나도 차례를 끝낸다(남으면 이 논문에서 다시 묻지 못한다)
      finishTurn(turnKey, outcome ?? { kind: "error", message: "답을 받는 중에 연결이 끊겼습니다. 답이 저장됐는지 잠시 뒤 확인하세요." });
    }
  }

  async function stop() {
    const runId = pending?.runId;
    if (runId && !(await cancelClaude(await bridge.resolveUrl(), runId))) setError("이미 끝난 차례입니다.");
  }

  /**
   * 갈래를 시작한다. at이 없으면 지금 대화 전체를, 있으면 그 답(이어받은 차례면 그 답이 든 원래 대화의 그 답)까지를
   * 이어받는다. 첫 질문을 보내면 Claude Code가 새 대화를 만든다.
   */
  function startFork(at: Answer | null) {
    const parent = at?.session_id ?? session;
    if (!parent) return;
    setFork({ parent, at: at?.answer_id ?? null, title: `${title} (갈래)` });
    setChosen(null);
    setHistoryOpen(false);
    inputRef.current?.focus();
  }

  /**
   * 한 차례를 묻는다. 범위 본문을 이 대화에 이미 보냈으면 질문만, 아니면 새 packet으로 보낸다(turnPlan.ts).
   * 보내지 못하면 false를 돌려준다(입력칸 글은 그대로 둔다).
   */
  async function ask(prompt: string, askScope: ChatScope, intent: Intent = "ask", withAttachments = true): Promise<boolean> {
    const originals = owner.kind === "project" && withAttachments ? fullText.filter((id) => !sentText.has(id)) : [];
    const plan =
      owner.kind === "paper"
        ? planTurn({ question: prompt, scope: askScope, pageIndex: owner.pageIndex, versionId: owner.versionId, attachments: withAttachments ? attachments : [], turns, intent })
        : planProjectTurn({ question: prompt, projectId: owner.projectId, fullText: originals, turns, changedAt: owner.changedAt, intent });
    let packetId = plan.kind === "reuse" ? plan.packetId : "";
    let quote: readonly AnswerContext[] = [];
    if (plan.kind === "new") {
      try {
        const packet = await createPacket(plan.request);
        [packetId, quote] = [packet.packet_id, packetQuote(packet)];
      } catch {
        setError("질문을 만들지 못했습니다. 백엔드 연결을 확인하세요.");
        return false;
      }
    }
    const attached = withAttachments ? images : [];
    if (withAttachments) {
      setAttachments([]);
      setImages([]);
      setFullText([]);
    }
    await send(packetId, prompt, quote, attached, originals);
    return true;
  }

  /** 그림 파일을 질문에 붙인다(MAX_CHAT_IMAGES장까지). 읽지 못한 그림·넘친 그림은 알린다. */
  async function attachImages(files: readonly File[]) {
    if (files.length === 0) return;
    const room = MAX_CHAT_IMAGES - images.length;
    const results = await Promise.allSettled(files.slice(0, Math.max(0, room)).map(prepareImage));
    const prepared = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    setImages((current) => [...current, ...prepared].slice(0, MAX_CHAT_IMAGES));
    if (prepared.length < results.length) setError("읽지 못한 그림이 있습니다. PNG·JPEG 같은 이미지 파일을 붙이세요.");
    else if (files.length > room) setError(`이미지는 질문 하나에 ${MAX_CHAT_IMAGES}장까지 붙일 수 있습니다.`);
    inputRef.current?.focus();
  }

  // 화면 캡처처럼 그림만 복사했을 때만 붙인다. 글도 함께 복사했으면(표 칸·문서 조각) 글로 붙여 넣는다
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = imageFiles(event.clipboardData.files);
    if (files.length === 0 || event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    void attachImages(files);
  };

  const onDragOver = (event: DragEvent) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault(); // 놓기를 받는다(브라우저가 그림을 열지 않게)
  };

  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    const files = imageFiles(event.dataTransfer.files);
    if (files.length > 0) void attachImages(files);
    else setError("이미지 파일만 질문에 붙일 수 있습니다.");
  };

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const sent = skillPrompt(skillChip, question);
    const prompt = sent.trim();
    if (!prompt || pending) return;
    if (prompt.length > MAX_QUESTION_CHARS) {
      // 그대로 보내면 packet을 만들 때 막혀 "백엔드 연결을 확인하세요"로 보였다
      setError(`질문이 너무 깁니다. ${MAX_QUESTION_CHARS.toLocaleString("ko-KR")}자까지 보낼 수 있습니다(지금 ${prompt.length.toLocaleString("ko-KR")}자).`);
      return;
    }
    setQuestion("");
    setSkillChip(null);
    if (!(await ask(prompt, invokedSkill(prompt, skills) ? "paper" : scope))) setQuestion(sent); // 스킬은 다시 칩이 된다
  }

  // `/`로 시작하고 빈칸이 아직 없으면 스킬 이름을 고르는 중이다. Esc로 닫으면 그 글이 바뀔 때까지 닫아 둔다
  const query = skillQuery(question);
  const skillOptions = query === null || skillsClosed === question ? [] : matchingSkills(skills, query);
  const activeSkill = Math.min(skillIndex, Math.max(0, skillOptions.length - 1));
  const chipSkill = skills.find((skill) => skill.name === skillChip) ?? null;
  const typedSkill = chipSkill ?? (skillOptions.length === 0 ? invokedSkill(question.trim(), skills) : null);

  const skillNote =
    owner.kind === "paper"
      ? "논문 본문과 함께 보냅니다"
      : fullText.length > 0 || sentText.size > 0
        ? "지침·카드와 붙인 원문으로 실행합니다"
        : "원문 없이 지침·카드로 실행합니다 · 논문을 읽는 스킬은 @로 원문을 붙이세요";

  // 프로젝트 대화: 글자 자리 앞의 `@낱말`로 원문을 붙일 논문을 고른다. Esc로 닫으면 그 글이 바뀔 때까지 닫아 둔다
  const mention = owner.kind === "project" && mentionsClosed !== question ? mentionAt(question, caret) : null;
  const mentionOptions = mention && owner.kind === "project" ? mentionChoices(owner.papers, mention.query, fullText, sentText) : [];
  const activeMention = Math.min(mentionIndex, Math.max(0, mentionOptions.length - 1));

  const pickSkill = (skill: ChatSkill) => {
    setQuestion(`/${skill.name} `);
    setSkillIndex(0);
    inputRef.current?.focus();
  };

  /** 고른 논문의 원문을 붙이고 `@낱말`을 글에서 지운다. 붙일 수 없는 줄(붙임·보냄·한도)은 고르지 못한다 */
  const pickMention = (choice: MentionChoice) => {
    if (!mention || choice.blocked) return;
    const next = withoutMention(question, mention);
    caretTo.current = next.caret;
    setCaret(next.caret);
    setQuestion(next.text);
    setMentionIndex(0);
    setFullText((current) => [...current, choice.paper.paperId]);
    inputRef.current?.focus();
  };

  /** `/` 스킬 목록이나 `@` 논문 목록이 떠 있으면 ↑↓·Enter·Tab·Esc를 목록이 받는다 */
  const onListKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const list =
      skillOptions.length > 0
        ? { count: skillOptions.length, active: activeSkill, move: setSkillIndex, pick: () => pickSkill(skillOptions[activeSkill]), close: () => setSkillsClosed(question) }
        : mentionOptions.length > 0
          ? { count: mentionOptions.length, active: activeMention, move: setMentionIndex, pick: () => pickMention(mentionOptions[activeMention]), close: () => setMentionsClosed(question) }
          : null;
    if (!list || event.nativeEvent.isComposing) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      list.move((list.active + (event.key === "ArrowDown" ? 1 : list.count - 1)) % list.count);
    } else if (event.key === "Enter" || event.key === "Tab") {
      list.pick();
    } else if (event.key === "Escape") {
      event.stopPropagation(); // 본문의 Esc(고른 표시 지우기)로 가지 않는다
      list.close();
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  };

  const chooseScope = (value: ChatScope) => {
    setScope(value);
    try {
      localStorage.setItem(SCOPE_KEY, value);
    } catch {
      // 기억하지 못해도 이번 화면에서는 바뀐다
    }
  };

  const removeSkillChip = () => {
    setSkillChip(null);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onListKey(event)) return;
    // 글 맨 앞에서 Backspace는 앞의 스킬 칩을 뺀다
    const input = event.currentTarget;
    if (event.key === "Backspace" && skillChip && input.selectionStart === 0 && input.selectionEnd === 0 && !event.nativeEvent.isComposing) {
      event.preventDefault();
      removeSkillChip();
      return;
    }
    // 한글 조합 중의 Enter는 글자를 마무리하는 것이므로 보내지 않는다.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const discard = (answer: Answer) =>
    void discardAnswer(answer.answer_id)
      .then(() => {
        setAnswers((current) => current.filter((item) => item.answer_id !== answer.answer_id));
        onDiscarded?.(answer);
      })
      .catch(() => setError("답을 버리지 못했습니다."));

  async function rename(item: Session, title: string) {
    setRenaming(null);
    if (!title.trim() || title.trim() === item.title) return;
    try {
      const saved = await renameSession(item.id, sessionOwner, title);
      setMeta((current) => new Map(current).set(item.id, { title: saved, fork: current.get(item.id)?.fork ?? null }));
      onSessionRenamed?.(item.id, saved);
    } catch {
      setError("대화 이름을 바꾸지 못했습니다.");
    }
  }

  async function remove(item: Session) {
    if (!window.confirm(`"${item.title}" 대화를 지울까요? 답도 모두 버립니다.`)) return;
    try {
      await deleteSession(item.id);
    } catch {
      setError("대화를 지우지 못했습니다.");
      return;
    }
    setAnswers((current) => current.filter((answer) => answer.session_id !== item.id));
    if (item.id === session) setChosen(null);
    onSessionDeleted?.(item.id);
  }

  const choose = (id: string | null) => {
    setChosen(id);
    setFork(null);
    setHistoryOpen(false);
  };

  const health = bridge.health === "checking" ? null : bridge.health;
  const ready = health?.ready === true;
  const title = fork?.title ?? sessions.find((item) => item.id === session)?.title ?? "새 대화";
  return (
    <section className="chat-panel" aria-labelledby="chat-heading" aria-busy={loading} onDragOver={onDragOver} onDrop={onDrop}>
      <header className="side-head is-strong">
        <h2 id="chat-heading" className="side-title">
          Claude와 대화
        </h2>
        <button
          type="button"
          className="btn btn-icon side-tool"
          aria-label="대화 기록"
          aria-expanded={historyOpen}
          title="대화 기록"
          onClick={() => setHistoryOpen((open) => !open)}
          disabled={pending !== null}
        >
          <Icon name="history" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-icon side-tool"
          aria-label="갈래 만들기"
          title="지금 대화를 이어받은 새 대화(갈래)를 만듭니다. 원래 대화는 그대로 남습니다"
          onClick={() => startFork(null)}
          disabled={pending !== null || session === null}
        >
          <Icon name="fork" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-icon side-tool"
          aria-label="새 대화"
          title="새 대화"
          onClick={() => choose(null)}
          disabled={pending !== null || (session === null && fork === null)}
        >
          <Icon name="plus" size={16} />
        </button>
        {onDetach && (
          // 답을 만드는 중이면 분리하지 않는다: 만드는 중인 차례는 이 탭에만 있다(runningTurn.ts)
          <button
            type="button"
            className="btn btn-icon side-tool"
            aria-label="새 탭으로 분리"
            title="이 대화를 별도 탭으로 분리합니다. 원문 탭과 이어지고, 그 탭을 닫으면 사이드바로 돌아옵니다"
            onClick={() => onDetach(fork ? null : session)}
            disabled={pending !== null}
          >
            <Icon name="popOut" size={16} />
          </button>
        )}
      </header>
      <button type="button" className="chat-title-row" onClick={() => setHistoryOpen((open) => !open)} disabled={pending !== null} aria-label={`지금 대화: ${title}. 대화 기록 열기`}>
        <span className="chat-title">{title}</span>
        <Icon name={historyOpen ? "chevronUp" : "chevronDown"} size={14} />
      </button>
      {historyOpen && (
        <ul className="chat-history" aria-label={owner.kind === "paper" ? "이 논문의 대화" : "이 프로젝트의 대화"}>
          <li>
            <button type="button" className={session === null && fork === null ? "is-active" : undefined} onClick={() => choose(null)}>
              <span>새 대화</span>
            </button>
          </li>
          {sessions.map((item) => (
            <li key={item.id} className="chat-history-item" data-session-id={item.id}>
              {renaming === item.id ? (
                <RenameField title={item.title} onDone={(title) => void rename(item, title)} />
              ) : (
                <>
                  <button type="button" className={item.id === session ? "is-active" : undefined} onClick={() => choose(item.id)}>
                    <span>{item.title}</span>
                    <small>{relativeTime(item.updated)}</small>
                  </button>
                  <button type="button" className="chat-history-tool" aria-label={`${item.title} 이름 바꾸기`} title="이름 바꾸기" onClick={() => setRenaming(item.id)}>
                    <Icon name="pencil" size={13} />
                  </button>
                  <button type="button" className="chat-history-tool" aria-label={`${item.title} 지우기`} title="지우기" onClick={() => void remove(item)}>
                    <Icon name="trash" size={13} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!ready && <BridgeStatus bridge={bridge} />}
      <div className="chat-messages" ref={messagesRef} aria-live="polite">
        {turns.length === 0 && !pending && (owner.kind === "paper" ? <ChatGuide /> : <ProjectChatGuide />)}
        {turns.map((answer, index) => (
          <Fragment key={answer.answer_id}>
            {index === inherited.length && index > 0 && <ForkDivider />}
            <Turn
              answer={answer}
              inherited={index < inherited.length}
              showQuote={turns[index - 1]?.packet_id !== answer.packet_id}
              fullText={(answer.full_text_papers ?? []).map(paperTitle)}
              skills={skills}
              onShowCitation={onShowCitation}
              onShowAnchor={onShowAnchor}
              onShowPage={onShowPage}
              onOpenArtifact={onOpenArtifact}
              onDiscard={discard}
              onFork={pending ? null : startFork}
            />
          </Fragment>
        ))}
        {inherited.length > 0 && own.length === 0 && <ForkDivider />}
        {pending && (
          <div className="chat-turn is-pending" style={MOTION_STYLE}>
            <UserBubble
              prompt={pending.prompt}
              quote={pending.quote}
              fullText={(pending.fullText ?? []).map(paperTitle)}
              images={pending.images.map((image) => image.url)}
              skills={skills}
              onShowAnchor={onShowAnchor}
            />
            <div className="chat-answer">
              <StreamingAnswer text={pending.text} onGrow={scrollToEnd} />
            </div>
          </div>
        )}
      </div>
      {error && (
        <p className="status error chat-error" role="status">
          {error}
        </p>
      )}
      {notice && !error && (
        <p className="status chat-error" role="status">
          {notice}
        </p>
      )}
      <form className="chat-composer" onSubmit={(event) => void submit(event)}>
        {skillOptions.length > 0 && (
          <ul id="chat-skill-list" className="chat-skills" role="listbox" aria-label="스킬">
            {skillOptions.map((skill, index) => (
              <li
                key={skill.name}
                id={`chat-skill-${skill.name}`}
                role="option"
                aria-selected={index === activeSkill}
                className={index === activeSkill ? "is-active" : undefined}
                title={skill.description}
                // 누르는 동안 입력칸 포커스를 잃지 않게 한다
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickSkill(skill)}
              >
                <span className="chat-skill-name">/{skill.name}</span>
                <span className="chat-skill-hint">{skill.argument_hint}</span>
                <span className="chat-skill-description">{skill.description}</span>
                {skill.tools.length > 0 && <span className="chat-skill-tools">웹 검색과 학술 사이트 읽기를 씁니다</span>}
              </li>
            ))}
          </ul>
        )}
        {mentionOptions.length > 0 && (
          <div className="chat-skills chat-mentions">
            <p className="chat-mentions-head">원문 붙이기 · 고른 논문의 본문을 이 질문과 함께 보냅니다(한 번에 {MAX_FULL_TEXT}편까지)</p>
            <ul id="chat-mention-list" role="listbox" aria-label="원문을 붙일 논문">
              {mentionOptions.map((choice, index) => (
                <li
                  key={choice.paper.paperId}
                  id={`chat-mention-${choice.paper.paperId}`}
                  role="option"
                  aria-selected={index === activeMention}
                  aria-disabled={choice.blocked !== null || undefined}
                  className={index === activeMention ? "is-active" : undefined}
                  title={choice.paper.title}
                  onMouseDown={(event) => event.preventDefault()} // 누르는 동안 입력칸 포커스를 잃지 않게 한다
                  onClick={() => pickMention(choice)}
                >
                  <span className="chat-mention-title">{choice.paper.title}</span>
                  {choice.blocked && <span className="chat-mention-meta">{choice.blocked}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {typedSkill && (
          <p className="chat-skill-note" role="status">
            /{typedSkill.name} 스킬: {skillNote}
            {typedSkill.tools.length > 0 ? " · 검색어가 웹 검색으로 나갑니다" : ""}
          </p>
        )}
        <div className="chat-composer-box">
          {/* 답을 만드는 동안과 끝난 결과 (promptBox.ts). 같은 안내를 대화 칸이 알리므로 화면 낭독기에서는 숨긴다 */}
          <div ref={statusRef} className="chat-composer-status" data-tone={promptStatus ?? undefined} aria-hidden="true">
            <span className="chat-status-mark" />
            <span className="chat-status-label">{promptStatus ? PROMPT_STATUS_LABELS[promptStatus] : ""}</span>
          </div>
          {attachments.length > 0 && (
            <ul className="chat-attachments" aria-label="질문에 붙인 위치">
              {attachments.map((anchor) => (
                <li key={anchor.anchor_id} className="chat-chip">
                  <span>
                    <b>
                      {anchor.kind === "text" ? "선택" : (REGION_LABELS[anchor.kind] ?? "영역")} · p.{anchor.page_index + 1}
                    </b>{" "}
                    {anchor.kind === "text" ? excerpt(anchor.display_quote ?? anchor.quote, 80) : ""}
                  </span>
                  <button
                    type="button"
                    aria-label="붙인 위치 빼기"
                    onClick={() => setAttachments((current) => current.filter((item) => item.anchor_id !== anchor.anchor_id))}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {fullText.length > 0 && (
            <ul className="chat-attachments" aria-label="원문을 붙인 논문">
              {fullText.map((id) => (
                <li key={id} className="chat-chip">
                  <span>
                    <b>원문</b> {paperTitle(id)}
                  </span>
                  <button type="button" aria-label={`${paperTitle(id)} 원문 빼기`} onClick={() => setFullText((current) => current.filter((item) => item !== id))}>
                    <Icon name="x" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {images.length > 0 && (
            <ul className="chat-images" aria-label="질문에 붙인 이미지">
              {images.map((image, index) => (
                <li key={image.id} className="chat-image-chip">
                  <img src={image.url} alt={`붙인 이미지 ${index + 1}`} />
                  <button
                    type="button"
                    aria-label={`붙인 이미지 ${index + 1} 빼기`}
                    title="빼기"
                    onClick={() => setImages((current) => current.filter((item) => item.id !== image.id))}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="chat-input-row">
            <SkillChip name={skillChip} onRemove={removeSkillChip} />
            <textarea
              ref={inputRef}
              className="chat-input"
              aria-label="질문"
              rows={1} // 높이는 글을 따라 promptBox.ts가 정한다(잴 때 한 줄부터)
              value={question}
              placeholder={chipSkill ? chipSkill.argument_hint || "덧붙일 말 없이 보내도 됩니다" : inputHint(skills.length > 0, owner.kind === "project")}
              aria-controls={skillOptions.length > 0 ? "chat-skill-list" : mentionOptions.length > 0 ? "chat-mention-list" : undefined}
              aria-activedescendant={
                skillOptions.length > 0
                  ? `chat-skill-${skillOptions[activeSkill].name}`
                  : mentionOptions.length > 0
                    ? `chat-mention-${mentionOptions[activeMention].paper.paperId}`
                    : undefined
              }
              onChange={(event) => {
                setQuestion(event.target.value);
                setCaret(event.target.selectionStart);
                setSkillIndex(0);
                setMentionIndex(0);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
          </div>
          <div className="chat-composer-bar">
            <button
              type="button"
              className="btn btn-icon chat-attach"
              aria-label="이미지 붙이기"
              title={`이미지 붙이기 (${MAX_CHAT_IMAGES}장까지). 입력칸에 붙여 넣거나 이 칸에 끌어 놓아도 됩니다`}
              onClick={() => fileRef.current?.click()}
              disabled={images.length >= MAX_CHAT_IMAGES}
            >
              <Icon name="image" size={16} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              aria-label="붙일 이미지 파일"
              onChange={(event) => {
                void attachImages(imageFiles(event.target.files));
                event.target.value = ""; // 같은 파일을 다시 골라도 붙는다
              }}
            />
            {owner.kind === "paper" ? (
              <label className="chip-select" title={SCOPES.find((item) => item.value === scope)?.title(preferences.paper_text_chars)}>
                <span className="chip-select-label">범위:</span>
                <select aria-label="범위" value={scope} onChange={(event) => chooseScope(event.target.value as ChatScope)}>
                  {SCOPES.map((item) => (
                    <option key={item.value} value={item.value} title={item.title(preferences.paper_text_chars)}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={14} />
              </label>
            ) : (
              <FullTextPicker
                papers={owner.papers}
                chosen={fullText}
                sent={sentText}
                max={MAX_FULL_TEXT}
                paperChars={preferences.paper_text_chars}
                onChange={(next) => {
                  setFullText(next);
                  inputRef.current?.focus();
                }}
              />
            )}
            <label className="chip-select">
              <select aria-label="모델" value={model ?? ""} onChange={(event) => setModel((event.target.value || null) as ChatModel | null)}>
                {CHAT_MODELS.map((choice) => (
                  <option key={choice.label} value={choice.value ?? ""}>
                    {choice.value === null ? `${choice.label} (${CHAT_MODELS.find((item) => item.value === preferences.default_model)?.label})` : choice.label}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" size={14} />
            </label>
            <div className="chat-composer-send">
              {/* 한 단추가 보내기 화살표와 중단 사각형 사이를 spring으로 바뀐다 (promptBox.ts) */}
              <button
                type={pending ? "button" : "submit"}
                className={`send-button is-large is-morph${pending ? " is-stop" : ""}`}
                aria-label={pending ? "중단" : "보내기"}
                title={pending ? "답 만들기를 멈춥니다" : undefined}
                onClick={pending ? () => void stop() : undefined}
                disabled={pending ? pending.runId === null : !ready || !(question.trim() || skillChip)}
              >
                <span ref={arrowRef} className="send-glyph">
                  <Icon name="arrowUp" size={16} />
                </span>
                <span ref={squareRef} className="send-glyph send-square">
                  <Icon name="stop" size={14} />
                </span>
              </button>
            </div>
          </div>
        </div>
        <p className="chat-note">
          {owner.kind === "paper"
            ? "이 PC의 Claude Code · 구독 사용량. 고른 근거와 질문, 붙인 이미지가 Anthropic으로 전송됩니다."
            : "이 PC의 Claude Code · 구독 사용량. 지침·카드와 질문, 붙인 원문·이미지가 Anthropic으로 전송됩니다."}
        </p>
      </form>
    </section>
  );
}

/** 갈래가 이어받은 차례와 그 뒤 차례 사이 */
function ForkDivider() {
  return <p className="chat-fork-divider">여기서 갈라짐 · 위 차례는 원래 대화에서 이어받았습니다</p>;
}

function Turn({
  answer,
  inherited = false,
  showQuote,
  fullText,
  skills,
  onShowCitation,
  onShowAnchor,
  onShowPage,
  onOpenArtifact,
  onDiscard,
  onFork,
}: {
  answer: Answer;
  /** 갈래가 이어받은 차례: 흐리게 보이고 버리지 못한다(원래 대화의 답이다) */
  inherited?: boolean;
  showQuote: boolean;
  /** 프로젝트 대화: 이 차례 packet에 원문을 붙인 논문의 제목(질문 위 인용과 같이, 새 packet의 차례에만 보인다) */
  fullText: readonly string[];
  skills: readonly ChatSkill[];
  onShowCitation: (citation: Citation) => void;
  onShowAnchor?: (anchorId: string) => void;
  onShowPage?: (pageNumber: number) => void;
  onOpenArtifact: (artifact: Artifact) => void;
  onDiscard: (answer: Answer) => void;
  /** 이 답까지 이어받은 갈래를 시작한다. 답을 만드는 중이면 null */
  onFork: ((answer: Answer) => void) | null;
}) {
  const cite = (number: number, paragraph: number | null) => findCitation(answer.citations, number, paragraph);
  const { preferences } = usePreferences();
  return (
    <div className={inherited ? "chat-turn is-inherited" : "chat-turn"} data-answer-id={answer.answer_id}>
      <UserBubble
        prompt={answer.prompt ?? answer.question}
        quote={showQuote ? answer.context : []}
        fullText={showQuote ? fullText : []}
        images={answer.images ?? []}
        skills={skills}
        onShowAnchor={onShowAnchor}
      />
      <div className="chat-answer">
        <AnswerMarkdown
          markdown={answer.markdown}
          canCite={(number, paragraph) => cite(number, paragraph) !== undefined}
          onCite={(number, paragraph) => onShowCitation(cite(number, paragraph)!)}
          onPage={onShowPage}
          onOpenArtifact={onOpenArtifact}
        />
        {answer.unresolved_citations.length > 0 && (
          <p className="status error">문맥에 없는 근거 번호: {answer.unresolved_citations.map((number) => `근거 ${number}`).join(", ")}</p>
        )}
        <div className="chat-answer-bar">
          <span title={answer.citations.map((c) => `근거 ${c.number} · ${EVIDENCE_ROLE_LABELS[c.role] ?? "고른 영역"} · ${c.page_index + 1}쪽`).join("\n")}>
            {formatTime(answer.created_at)}
          </span>
          <button
            type="button"
            className="btn btn-icon answer-tool"
            aria-label="복사"
            title="답 복사"
            onClick={() => void navigator.clipboard?.writeText(formatMathForCopy(answer.markdown, preferences.math_delimiters))}
          >
            <Icon name="copy" size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon answer-tool"
            aria-label="여기서 갈래"
            disabled={!onFork || !answer.message_id}
            title={answer.message_id ? "여기서 갈래: 이 답까지 이어받은 새 대화를 만듭니다" : "이 기능 전에 저장한 답이라 여기서 갈라질 수 없습니다"}
            onClick={() => onFork?.(answer)}
          >
            <Icon name="fork" size={14} />
          </button>
          {!inherited && (
            <button
              type="button"
              className="btn btn-icon answer-tool"
              aria-label="버리기"
              title="이 답 버리기"
              onClick={() => {
                if (window.confirm("이 답을 버릴까요? 대화에서 사라집니다.")) onDiscard(answer);
              }}
            >
              <Icon name="trash" size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function UserBubble({
  prompt,
  quote,
  fullText = [],
  images,
  skills,
  onShowAnchor,
}: {
  prompt: string;
  quote: readonly AnswerContext[];
  /** 프로젝트 대화: 이 질문과 함께 원문을 보낸 논문의 제목 */
  fullText?: readonly string[];
  /** 질문에 붙인 이미지의 주소 */
  images: readonly string[];
  /** 맨 앞의 `/이름`이 이 스킬이면 입력칸처럼 칩으로 보인다(2026-11-19 사용자 요청). 브리지가 꺼져 목록이 없으면 글 그대로다 */
  skills: readonly ChatSkill[];
  onShowAnchor?: (anchorId: string) => void;
}) {
  const skill = invokedSkill(prompt, skills);
  return (
    <div className="chat-user">
      {images.length > 0 && (
        <div className="chat-user-images">
          {images.map((url, index) => (
            <img key={url} src={url} alt={`붙인 이미지 ${index + 1}`} loading="lazy" />
          ))}
        </div>
      )}
      {quote.map((item) => (
        <button key={item.anchor_id} type="button" className="chat-quote" onClick={() => onShowAnchor?.(item.anchor_id)} title="원문에서 보기">
          {item.image_url ? <img src={item.image_url} alt={`${item.page_index + 1}쪽 영역`} loading="lazy" /> : <span>{excerpt(item.text, 160)}</span>}
          <small>
            {item.kind === "text" ? "글" : (REGION_LABELS[item.kind] ?? "영역")} · {item.page_index + 1}쪽
          </small>
        </button>
      ))}
      {fullText.map((title) => (
        <p key={title} className="chat-quote chat-full-text">
          <span>{title}</span>
          <small>원문 · 논문 본문을 함께 보냄</small>
        </p>
      ))}
      <p className="chat-prompt answer-prompt">
        {skill ? (
          <>
            <span className="chat-prompt-skill">/{skill.name}</span>
            {prompt.slice(skill.name.length + 1)}
          </>
        ) : (
          prompt
        )}
      </p>
    </div>
  );
}

function ChatGuide() {
  const { preferences } = usePreferences();
  return (
    <div className="chat-guide">
      <p>아래 입력칸에 바로 물어보거나, 논문에서 글이나 그림을 고르세요. 고르면 곁에 메뉴가 뜹니다.</p>
      <ul>
        <li>
          아래 <strong>범위</strong>로 함께 보낼 본문을 고릅니다: 논문 본문(앞쪽부터 {preferences.paper_text_chars.toLocaleString("ko-KR")}자, 약 {approxPages(preferences.paper_text_chars)}쪽), 현재 쪽. 같은 대화에 한 번 보낸 본문은 다시
          보내지 않습니다.
        </li>
        <li>
          <strong>설명</strong>·<strong>번역</strong>·<strong>AI에게 질문</strong>은 고른 자리 위의 창에서 답합니다. 창의 <strong>사이드바로 옮기기</strong>로
          여기서 이어 갈 수 있습니다.
        </li>
        <li>
          질문에 <strong>Figure 3</strong>·<strong>그림 3</strong>처럼 그림 번호를 쓰면 그 원본 그림을 함께 보냅니다. 캡처한 이미지는 입력칸에 붙여 넣거나
          끌어 놓아 붙입니다.
        </li>
        <li>답의 "근거 1" 같은 근거 표시나 p.19 같은 쪽 표기를 누르면 원문 위치로 갑니다. [12] 같은 번호는 논문의 참고문헌입니다.</li>
      </ul>
    </div>
  );
}

function ProjectChatGuide() {
  const { preferences } = usePreferences();
  return (
    <div className="chat-guide">
      <p>이 프로젝트의 지침과 논문 카드를 바탕으로 여러 논문을 견주어 묻습니다.</p>
      <ul>
        <li>질문마다 지침과 모든 카드를 함께 보냅니다. 카드가 없는 논문은 제목만 보냅니다.</li>
        <li>
          카드에 없는 내용은 아래 <strong>원문 붙이기</strong>나 입력칸의 <strong>@</strong>로 그 논문의 본문을 함께 보냅니다(논문마다 앞쪽부터{" "}
          {preferences.paper_text_chars.toLocaleString("ko-KR")}자, 한 번에 {MAX_FULL_TEXT}편까지). 같은 대화에 한 번 보낸 원문은 다시 보내지 않습니다.
        </li>
        <li>
          입력칸을 <strong>/</strong>로 시작하면 스킬을 부릅니다. 논문 한 편을 읽는 스킬(쉽게 풀어 정리·메타 심사)은 원문을 붙인 논문을 읽습니다.
        </li>
        <li>답의 "근거 3¶2" 같은 근거 표시를 누르면 그 논문의 원문 문단이 열립니다.</li>
      </ul>
    </div>
  );
}

const REGION_LABELS: Readonly<Record<string, string>> = { figure: "그림", table: "표", equation: "수식", generic: "영역" };

/** 입력칸의 자리 표시 글: 쓸 수 있는 `/`·`@`를 알린다 */
function inputHint(hasSkills: boolean, mentions: boolean): string {
  const hints = [...(hasSkills ? ["/로 스킬"] : []), ...(mentions ? ["@로 원문"] : [])];
  return hints.length > 0 ? `무엇이든 질문하세요 (${hints.join(", ")})` : "무엇이든 질문하세요";
}

/** `@` 목록의 줄. blocked는 붙일 수 없는 까닭(이미 붙임·이 대화에 보냄·한도)이다 */
type MentionChoice = Readonly<{ paper: ChatProjectPaper; blocked: string | null }>;

/** 친 낱말에 맞는 논문. 붙일 수 있는 논문을 먼저, 붙일 수 없는 논문을 까닭과 함께 뒤에 둔다(원문 붙이기 목록과 같은 규칙) */
function mentionChoices(papers: readonly ChatProjectPaper[], query: string, chosen: readonly string[], sent: ReadonlySet<string>): readonly MentionChoice[] {
  const choices = matchingPapers(papers, query).map((paper) => ({
    paper,
    blocked: chosen.includes(paper.paperId) ? "붙임" : sent.has(paper.paperId) ? "이 대화에 보냄" : chosen.length >= MAX_FULL_TEXT ? `한 번에 ${MAX_FULL_TEXT}편까지` : null,
  }));
  return [...choices.filter((choice) => choice.blocked === null), ...choices.filter((choice) => choice.blocked !== null)];
}

function packetQuote(packet: ContextPacket): AnswerContext[] {
  return packet.evidence
    .filter((item) => item.role === "selected_text" || item.role === "selected_region")
    .map((item) => ({
      kind: item.role === "selected_text" ? "text" : (item.kind ?? "generic"),
      page_index: item.page_index,
      text: item.role === "selected_text" ? (item.display_text ?? item.text) : "",
      anchor_id: item.anchor_id,
      image_url: item.image?.url ?? null,
    }));
}

/** 대화마다 첫 질문을 제목으로, 최근 대화부터 */
/** 대화 이름 고치기 칸. Enter·칸 밖을 누르면 그 이름으로, Esc면 그대로 둔다. */
function RenameField({ title, onDone }: { title: string; onDone: (title: string) => void }) {
  const [value, setValue] = useState(title);
  // Esc 뒤 칸이 사라지며 blur가 또 와도 한 번만 끝낸다(고친 이름으로 저장하지 않는다).
  const done = useRef(false);
  const finish = (next: string) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  return (
    <input
      className="input chat-rename"
      aria-label="대화 이름"
      value={value}
      maxLength={200}
      autoFocus
      onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") finish(title);
      }}
    />
  );
}

function excerpt(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
