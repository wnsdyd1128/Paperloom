/**
 * 논문 카드를 만드는 줄 (2026-11-30 사용자 요청: 카드 만들기를 누르고 다른 화면으로 넘어가도 끊기지 않게). 프로젝트 화면(ProjectPage)이
 * 아니라 이 모듈이 줄을 들고 있어, 서재·Reader로 나갔다 돌아와도 만드는 중·기다리는 논문이 그대로 보이고 남은 논문도 차례로 만든다
 * (대화의 runningTurn.ts와 같은 까닭). 카드는 판본마다 하나라 어느 프로젝트에서 눌렀든 같은 줄이고, 한 번에 한 편이다(브리지도
 * 한 번에 한 편을 만든다). 이 탭 안에서만 이어진다: 새로고침하면 기다리던 논문은 잊는다(지금 만드는 한 편은 브리지가 끝까지 저장한다).
 */
import { useSyncExternalStore } from "react";

import { ApiError } from "../../shared/http";
import { makeCard, type PaperCard } from "./api";
import type { CardWork } from "./CardTable";

export type CardJob = Readonly<{ paperId: string; versionId: string; force: boolean }>;
/** 줄이 쓰는 브리지: 주소와, 브리지가 꺼졌을 때 알릴 곳(화면이 사라졌어도 부를 수 있다) */
export type CardBridge = Readonly<{ resolveUrl: () => Promise<string>; markOffline: () => void }>;

let work: CardWork = { making: new Set(), queued: new Set(), errors: new Map() };
const jobs: CardJob[] = [];
let running = false;
const changeListeners = new Set<() => void>();
const madeListeners = new Set<(paperId: string, card: PaperCard) => void>();

/** 줄에 넣는다(넣은 차례로 한 편씩). 이미 만드는 중이거나 기다리는 논문은 다시 넣지 않는다. 넣은 논문의 앞 실패는 지운다. */
export function enqueueCards(items: readonly CardJob[], bridge: CardBridge): void {
  const fresh = items.filter((item) => !work.making.has(item.paperId) && !work.queued.has(item.paperId));
  if (fresh.length === 0) return;
  const ids = new Set(fresh.map((item) => item.paperId));
  jobs.push(...fresh);
  update({ queued: new Set([...work.queued, ...ids]), errors: new Map([...work.errors].filter(([id]) => !ids.has(id))) });
  if (!running) void run(bridge);
}

/** 카드를 만들어 저장했을 때(이 탭의 줄). 프로젝트 화면이 그 논문의 카드를 다시 읽는다 */
export function onCardMade(listener: (paperId: string, card: PaperCard) => void): () => void {
  madeListeners.add(listener);
  return () => void madeListeners.delete(listener);
}

/** 만드는 중·기다리는 논문과 실패한 까닭 */
export function cardWork(): CardWork {
  return work;
}

/** cardWork. 바뀌면 다시 그린다 */
export function useCardWork(): CardWork {
  return useSyncExternalStore(subscribe, cardWork);
}

async function run(bridge: CardBridge): Promise<void> {
  running = true;
  try {
    let url: string;
    try {
      url = await bridge.resolveUrl();
    } catch {
      fail("Claude Code 브리지 주소를 알 수 없습니다. 백엔드 연결을 확인하세요.");
      return;
    }
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { paperId } = job;
      update({ making: new Set([...work.making, paperId]), queued: without(work.queued, paperId) });
      let offline = false;
      try {
        const card = await makeCard(url, job.versionId, job.force);
        for (const listener of madeListeners) listener(paperId, card);
      } catch (error) {
        offline = error instanceof ApiError && error.body.code === "BRIDGE_OFFLINE";
        if (offline) bridge.markOffline();
        update({ errors: new Map(work.errors).set(paperId, error instanceof ApiError ? error.message : "카드를 만들지 못했습니다.") });
      }
      update({ making: without(work.making, paperId) });
      if (offline) {
        jobs.length = 0; // 브리지가 꺼졌으면 남은 논문도 만들 수 없다
        update({ queued: new Set() });
      }
    }
  } finally {
    running = false;
  }
}

/** 기다리던 논문 모두에 까닭을 두고 줄을 비운다 */
function fail(message: string): void {
  const ids = jobs.splice(0).map((job) => job.paperId);
  update({ queued: new Set(), errors: new Map([...work.errors, ...ids.map((id): [string, string] => [id, message])]) });
}

function without(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return new Set([...ids].filter((other) => other !== id));
}

function update(next: Partial<CardWork>): void {
  work = { ...work, ...next };
  for (const listener of changeListeners) listener();
}

function subscribe(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}
