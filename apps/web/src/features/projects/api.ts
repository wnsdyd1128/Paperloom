/**
 * 프로젝트와 논문 카드 REST (backend projects/routes.py · paper_cards/routes.py, 2026-11-29 사용자 요청).
 * 카드는 이 PC의 Claude Code 브리지가 만든다(`POST /paper-card`). Core는 읽기와 저장만 한다.
 */

import { ApiError, expectOk, jsonRequest, parseJson, postJson } from "../../shared/http";
import type { Citation } from "../answers/api";
import type { Paper } from "../library/api";

export type CardField = "goal" | "method" | "data" | "results" | "limitations";

/** 카드 한 줄: 글과 그 글에 쓴 근거 가운데 문맥에 있는 것 */
export type CardItem = Readonly<{ text: string; citations: readonly Citation[] }>;

export type PaperCard = Readonly<{
  version_id: string;
  paper_id: string;
  packet_id: string;
  language: "ko" | "en";
  model: string | null;
  created_at: string;
  fields: Readonly<Record<CardField, readonly CardItem[]>>;
}>;

export type ProjectSummary = Readonly<{
  project_id: string;
  name: string;
  instructions: string;
  paper_count: number;
  created_at: string;
  updated_at: string;
}>;

export type ProjectPaper = Readonly<{ paper: Paper; card: PaperCard | null; added_at: string }>;

export type Project = ProjectSummary & Readonly<{ papers: readonly ProjectPaper[] }>;

/** 서버 한도 (projects/models.py) */
export const MAX_NAME_CHARS = 60;
export const MAX_INSTRUCTIONS_CHARS = 4_000;
export const MAX_PROJECT_PAPERS = 50;

const base = "/api/v1/projects";
const one = (projectId: string) => `${base}/${encodeURIComponent(projectId)}`;

export async function listProjects(): Promise<readonly ProjectSummary[]> {
  return (await parseJson<{ projects: ProjectSummary[] }>(await fetch(base))).projects;
}

/** 같은 이름(대소문자 무시)이 있으면 409 PROJECT_EXISTS */
export async function createProject(name: string, instructions = ""): Promise<Project> {
  return parseJson<Project>(await postJson(base, { name, instructions }));
}

export async function getProject(projectId: string): Promise<Project> {
  return parseJson<Project>(await fetch(one(projectId)));
}

export async function updateProject(projectId: string, patch: Readonly<{ name?: string; instructions?: string }>): Promise<Project> {
  return parseJson<Project>(await fetch(one(projectId), jsonRequest("PATCH", patch)));
}

/** 프로젝트만 지운다. 논문과 카드는 서재에 남는다 */
export async function deleteProject(projectId: string): Promise<void> {
  await expectOk(await fetch(one(projectId), { method: "DELETE" }));
}

/** 이미 든 논문은 그대로다. 50편을 넘으면 422 TOO_MANY_PAPERS */
export async function addPapers(projectId: string, paperIds: readonly string[]): Promise<Project> {
  return parseJson<Project>(await fetch(`${one(projectId)}/papers`, jsonRequest("POST", { paper_ids: paperIds })));
}

/** 프로젝트에서만 뺀다(서재에서 지우지 않는다) */
export async function removePaper(projectId: string, paperId: string): Promise<void> {
  await expectOk(await fetch(`${one(projectId)}/papers/${encodeURIComponent(paperId)}`, { method: "DELETE" }));
}

/**
 * 브리지에 판본 하나의 카드를 만들게 한다. 저장된 카드가 있으면 실행하지 않고 그 카드를 준다(force면 다시 만든다).
 * 실패하면 ApiError(code: BUSY·NO_TEXT·BAD_CARD·CLAUDE_FAILED·BRIDGE_OFFLINE 등).
 */
export async function makeCard(bridgeUrl: string, versionId: string, force = false): Promise<PaperCard> {
  let response: Response;
  try {
    response = await fetch(`${bridgeUrl}/paper-card`, jsonRequest("POST", { version_id: versionId, force }));
  } catch {
    throw new ApiError(0, { code: "BRIDGE_OFFLINE", message: "Claude Code 브리지에 연결할 수 없습니다. 브리지를 켜 주세요.", request_id: "", retryable: true });
  }
  return (await parseJson<{ card: PaperCard }>(response)).card;
}
