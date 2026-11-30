import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../shared/http";
import type { PaperCard } from "./api";
import { cardWork, enqueueCards, onCardMade } from "./cardQueue";

const calls: { versionId: string; force: boolean; settle: (card: PaperCard | Error) => void }[] = [];
vi.mock("./api", () => ({
  makeCard: (_url: string, versionId: string, force: boolean) =>
    new Promise<PaperCard>((resolve, reject) => calls.push({ versionId, force, settle: (card) => (card instanceof Error ? reject(card) : resolve(card)) })),
}));

const bridge = { resolveUrl: async () => "http://bridge", markOffline: vi.fn() };
const card = (versionId: string) => ({ version_id: versionId }) as PaperCard;
const job = (id: string, force = false) => ({ paperId: id, versionId: `v-${id}`, force });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = (set: ReadonlySet<string>) => [...set];

afterEach(async () => {
  while (calls.length > 0) {
    calls.shift()!.settle(card("left"));
    await settled();
  }
});

describe("cardQueue", () => {
  it("화면 없이도 넣은 차례로 한 편씩 만들고, 만든 카드를 알린다", async () => {
    const made: string[] = [];
    const stop = onCardMade((paperId, saved) => made.push(`${paperId}:${saved.version_id}`));
    enqueueCards([job("a"), job("b", true)], bridge);
    await settled();
    expect([ids(cardWork().making), ids(cardWork().queued)]).toEqual([["a"], ["b"]]);
    expect(calls.map((call) => [call.versionId, call.force])).toEqual([["v-a", false]]); // 한 번에 한 편

    calls.shift()!.settle(card("v-a"));
    await settled();
    expect([ids(cardWork().making), ids(cardWork().queued)]).toEqual([["b"], []]);
    expect(calls.map((call) => [call.versionId, call.force])).toEqual([["v-b", true]]);

    calls.shift()!.settle(card("v-b"));
    await settled();
    expect([ids(cardWork().making), ids(cardWork().queued), made]).toEqual([[], [], ["a:v-a", "b:v-b"]]);
    stop();
  });

  it("만드는 중이거나 기다리는 논문은 다시 넣지 않고, 실패하면 까닭을 두고 다음 편으로 간다", async () => {
    enqueueCards([job("c"), job("d")], bridge);
    await settled();
    enqueueCards([job("c"), job("d")], bridge); // 같은 논문을 또 눌렀다
    expect(ids(cardWork().queued)).toEqual(["d"]);

    calls.shift()!.settle(new ApiError(502, { code: "BAD_CARD", message: "카드 응답을 읽지 못했습니다.", request_id: "", retryable: false }));
    await settled();
    expect(cardWork().errors.get("c")).toBe("카드 응답을 읽지 못했습니다.");
    expect(ids(cardWork().making)).toEqual(["d"]);

    enqueueCards([job("c")], bridge); // 다시 넣으면 앞 실패를 지운다
    expect(cardWork().errors.has("c")).toBe(false);
  });

  it("브리지가 꺼졌으면 브리지에 알리고 기다리던 논문을 비운다", async () => {
    enqueueCards([job("e"), job("f")], bridge);
    await settled();
    calls.shift()!.settle(new ApiError(0, { code: "BRIDGE_OFFLINE", message: "브리지에 연결할 수 없습니다.", request_id: "", retryable: true }));
    await settled();
    expect(bridge.markOffline).toHaveBeenCalled();
    expect([ids(cardWork().making), ids(cardWork().queued), cardWork().errors.get("e")]).toEqual([[], [], "브리지에 연결할 수 없습니다."]);
    expect(calls).toEqual([]); // f는 만들지 않았다
  });
});
