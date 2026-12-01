/**
 * 프로젝트 (2026-11-29 사용자 요청: Claude 프로젝트처럼 서재의 논문을 묶고, 논문마다 목표·기법을 정리한 카드를 나란히 본다).
 * 만들기 → 논문 넣기 창 → 카드 만들기(가짜 Claude Code CLI) → 근거 칩으로 원문 열기 → 지침·이름 → 논문 빼기 → 프로젝트 지우기.
 * E2E 데이터 폴더는 실행 사이에 남으므로 프로젝트 이름에 실행마다 다른 꼬리를 붙이고, 카드는 이미 있으면 다시 만든다.
 */
import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

import { fakeRuns, FIXTURE_DIR, uploadPdf } from "./fixture";

const pdf = (name: string) => readFileSync(new URL(name, FIXTURE_DIR));

/** 본문 추출이 끝날 때까지 기다린다(카드는 본문을 읽을 수 있는 논문만 만든다) */
async function extracted(page: Page, paperId: string) {
  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/papers/${paperId}`)).json()).current_version.status, { timeout: 60_000 })
    .toMatch(/^(INDEXED|PARTIAL)$/);
}

test("프로젝트: 만들고, 서재의 논문을 넣고, 카드를 만들어 근거로 원문을 열고, 지침·이름을 바꾸고, 논문을 빼고, 지운다", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  const digital = await uploadPdf(page, pdf("text-digital.pdf"), "text-digital.pdf");
  const mixed = await uploadPdf(page, pdf("text-mixed.pdf"), "text-mixed.pdf");
  await extracted(page, digital.paperId);
  await extracted(page, mixed.paperId);
  const name = `E2E 프로젝트 ${Date.now()}`;

  // 1) 머리의 "프로젝트" → "새 프로젝트" 창에서 이름과 지침을 적어 만들면 그 프로젝트가 열린다(2026-11-30: 머리의 이름 칸 대신 창)
  await page.goto("/");
  await page.getByRole("navigation", { name: "화면" }).getByRole("button", { name: "프로젝트" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.getByRole("button", { name: "새 프로젝트", exact: true }).click();
  const creating = page.getByRole("dialog", { name: "새 프로젝트" });
  await expect(creating.getByLabel("이름")).toBeFocused();
  await expect(creating.getByRole("button", { name: "만들기" })).toBeDisabled(); // 이름이 있어야 만든다
  await page.keyboard.press("Escape"); // 적은 글이 없으면 Esc로 닫는다
  await expect(creating).toHaveCount(0);
  await page.getByRole("button", { name: "새 프로젝트", exact: true }).click();
  await creating.getByLabel("이름").fill(name);
  await creating.getByLabel("지침").fill("목표와 기법을 견준다");
  await creating.getByRole("button", { name: "만들기" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  const projectId = page.url().split("/projects/")[1];
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByLabel("지침")).toHaveValue("목표와 기법을 견준다");
  await expect(page.getByText("아직 넣은 논문이 없습니다.")).toBeVisible();
  // 같은 이름(대소문자 무시)으로 또 만들면 창 안에 까닭을 보이고 창은 남는다
  await page.goBack();
  await page.getByRole("button", { name: "새 프로젝트", exact: true }).click();
  await creating.getByLabel("이름").fill(name.toUpperCase());
  await creating.getByRole("button", { name: "만들기" }).click();
  await expect(creating.getByRole("alert")).toHaveText("같은 이름의 프로젝트가 있습니다.");
  await creating.getByRole("button", { name: "취소" }).click();
  await expect(creating).toHaveCount(0);
  await page.locator(`li[data-project-id="${projectId}"] .project-row`).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));

  // 2) 논문 넣기 창: 거르고 두 편을 골라 넣으면 넣은 차례로 비교표에 줄이 생긴다
  await page.getByRole("button", { name: "논문 넣기" }).click();
  const dialog = page.getByRole("dialog", { name: "논문 넣기" });
  await dialog.getByLabel("넣을 논문 찾기").fill("fixture digital");
  await expect(dialog.locator(`li[data-paper-id="${mixed.paperId}"]`)).toHaveCount(0);
  await dialog.locator(`li[data-paper-id="${digital.paperId}"] input`).check();
  await dialog.getByLabel("넣을 논문 찾기").fill("");
  await dialog.locator(`li[data-paper-id="${mixed.paperId}"] input`).check();
  await dialog.getByRole("button", { name: "2편 넣기" }).click();
  await expect(dialog).toHaveCount(0);
  const rows = page.locator(".card-table tbody tr");
  await expect(rows).toHaveCount(2);
  expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-paper-id")))).toEqual([digital.paperId, mixed.paperId]);
  await expect(page.locator(".shelf-count").first()).toHaveText("2편");
  // 다시 열면 이미 든 논문은 고른 채로 막혀 있다
  await page.getByRole("button", { name: "논문 넣기" }).click();
  await expect(dialog.locator(`li[data-paper-id="${digital.paperId}"] input`)).toBeChecked();
  await expect(dialog.locator(`li[data-paper-id="${digital.paperId}"] input`)).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // 3) 카드 만들기(데이터 폴더에 카드가 남았으면 다시 만들기): 가짜 CLI가 논문 본문을 받아 다섯 항목을 준다
  const digitalRow = page.locator(`tr[data-paper-id="${digital.paperId}"]`);
  const before = fakeRuns().length;
  await digitalRow.getByRole("button", { name: /카드 (다시 )?만들기$/ }).click();
  await expect(digitalRow.locator('td[data-field="goal"]')).toContainText("의 목표", { timeout: 30_000 });
  await expect(digitalRow.locator('td[data-field="method"] li')).toHaveCount(2);
  await expect(digitalRow.locator('td[data-field="limitations"]')).toHaveText("찾지 못함");
  await expect(digitalRow.getByRole("button", { name: /카드 다시 만들기$/ })).toBeVisible();
  const runs = fakeRuns().slice(before);
  expect(runs).toHaveLength(1);
  expect(runs[0].system_prompt).toContain("여러 논문을 나란히 견주도록");
  expect(runs[0].message.message.content.map((block) => block.text ?? "").join("")).toContain("## 카드 (JSON)");

  // 칸은 몇 줄까지만 보인다: 넘치는 칸(가짜 CLI의 긴 데이터 줄)이 있으면 논문 열의 펼치기로 그 줄을 모두 펼치고 다시 접는다
  const data = digitalRow.locator('td[data-field="data"]');
  const height = () => data.locator(".card-lines").evaluate((list) => Math.round(list.getBoundingClientRect().height));
  await expect(data).toHaveAttribute("data-clipped", "true");
  await expect(digitalRow.locator('td[data-field="goal"]')).not.toHaveAttribute("data-clipped");
  const folded = await height();
  await digitalRow.getByRole("button", { name: "펼치기" }).click();
  await expect(digitalRow.getByRole("button", { name: "접기" })).toHaveAttribute("aria-expanded", "true");
  expect(await height()).toBeGreaterThan(folded + 20);
  await digitalRow.getByRole("button", { name: "접기" }).click();
  await expect.poll(height).toBe(folded);
  await expect(page.locator(`tr[data-paper-id="${mixed.paperId}"]`).getByRole("button", { name: "펼치기" })).toHaveCount(0); // 카드가 없는 줄

  // 4) 칸의 근거 칩을 누르면 그 논문의 그 문단을 연다
  await digitalRow.locator('td[data-field="goal"] .cite-chip').first().click();
  await expect(page).toHaveURL(new RegExp(`/reader/${digital.paperId}\\?version=${digital.versionId}&page=1&block=`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(digitalRow.locator('td[data-field="goal"]')).toContainText("의 목표"); // 카드는 저장되어 있다

  // 5) 지침은 칸을 떠나면 저장되고 새로고침해도 남는다
  const instructions = page.getByLabel("지침");
  await instructions.fill("캐시 간섭을 줄이는 기법 비교");
  await page.getByRole("heading", { name }).click();
  await expect(page.getByText("저장했습니다")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("지침")).toHaveValue("캐시 간섭을 줄이는 기법 비교");

  // 6) 이름 바꾸기: 같은 이름(대소문자 무시)의 프로젝트가 있으면 알린다
  const other = `${name} 다른`;
  const created = await page.request.post("/api/v1/projects", { data: { name: other } });
  expect(created.status()).toBe(201);
  await page.getByRole("button", { name: "프로젝트 이름 바꾸기" }).click();
  await page.getByLabel("프로젝트 이름").fill(other.toUpperCase());
  await page.getByLabel("프로젝트 이름").press("Enter");
  await expect(page.getByRole("alert")).toHaveText("같은 이름의 프로젝트가 있습니다.");
  await page.getByLabel("프로젝트 이름").fill(`${name} 고침`);
  await page.getByLabel("프로젝트 이름").press("Enter");
  await expect(page.getByRole("heading", { name: `${name} 고침` })).toBeVisible();
  expect((await page.request.delete(`/api/v1/projects/${(await created.json()).project_id}`)).status()).toBe(204);

  // 7) 프로젝트에서 빼도 서재에는 남는다
  await page.locator(`tr[data-paper-id="${mixed.paperId}"]`).getByRole("button", { name: /프로젝트에서 빼기$/ }).click();
  await expect(rows).toHaveCount(1);
  expect((await page.request.get(`/api/v1/papers/${mixed.paperId}`)).status()).toBe(200);

  // 8) 프로젝트 지우기: 묻고 지운 뒤 목록으로 간다. 논문과 카드는 남는다
  await page.getByRole("button", { name: "프로젝트 지우기" }).click();
  await page.getByRole("alertdialog", { name: "프로젝트를 지울까요?" }).getByRole("button", { name: "지우기" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.locator(`li[data-project-id="${projectId}"]`)).toHaveCount(0);
  expect((await page.request.get(`/api/v1/projects/${projectId}`)).status()).toBe(404);
  expect((await page.request.get(`/api/v1/versions/${digital.versionId}/card`)).status()).toBe(200);
});

test("프로젝트 대화: 지침과 카드로 묻고, 원문을 붙이면 그 본문을 한 번 보내고, 근거로 그 논문의 문단을 연다", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  const digital = await uploadPdf(page, pdf("text-digital.pdf"), "text-digital.pdf");
  const mixed = await uploadPdf(page, pdf("text-mixed.pdf"), "text-mixed.pdf");
  await extracted(page, digital.paperId);
  await extracted(page, mixed.paperId);
  const project = await (await page.request.post("/api/v1/projects", { data: { name: `E2E 대화 ${Date.now()}`, instructions: "목표와 기법을 표로 견준다" } })).json();
  await page.request.post(`/api/v1/projects/${project.project_id}/papers`, { data: { paper_ids: [digital.paperId, mixed.paperId] } });
  // digital 카드: 카드 packet의 근거 2(2쪽)를 짚는다. 프로젝트 packet에서도 digital이 첫 논문이라 같은 번호다
  const cardPacket = await (await page.request.post("/api/v1/context-packets", { data: { intent: "summarize", question: "카드", scope: "paper", version_id: digital.versionId } })).json();
  const fields = { goal: ["디지털 논문의 목표 [근거 2¶1]"], method: [], data: [], results: [], limitations: [] };
  const card = await page.request.put(`/api/v1/versions/${digital.versionId}/card`, { data: { packet_id: cardPacket.packet_id, model: "sonnet", language: "ko", fields } });
  expect(card.status()).toBe(200);

  await page.goto(`/projects/${project.project_id}`);
  const chat = page.getByRole("complementary", { name: "프로젝트 대화" });
  await expect(chat.getByText("이 프로젝트의 지침과 논문 카드를 바탕으로")).toBeVisible();
  await expect(chat.getByRole("button", { name: "범위" })).toHaveCount(0); // 범위 대신 원문 붙이기

  // 1) 첫 질문은 지침과 카드를 보낸다(원문·파일 도구 없이)
  let before = fakeRuns().length;
  await chat.getByLabel("질문").fill("두 논문의 목표를 견줘 주세요");
  await chat.getByLabel("질문").press("Enter");
  await expect(chat.locator(".chat-turn:not(.is-pending) .chat-answer")).toHaveCount(1, { timeout: 30_000 });
  let [run] = fakeRuns().slice(before);
  let sent = run.message.message.content.map((block) => block.text ?? "").join("");
  expect(sent).toContain("## 프로젝트 「");
  expect(sent).toContain("목표와 기법을 표로 견준다");
  expect(sent).toContain("  - 디지털 논문의 목표 [근거 2¶1]");
  expect(sent).not.toContain("## 원문");
  expect(run.args[run.args.indexOf("--tools") + 1]).toBe("Skill");

  // 2) 원문을 붙이면 그 논문의 본문을 함께 보내고, 질문 위에 그 논문이 보인다
  await chat.getByRole("button", { name: /^원문 붙이기/ }).click();
  await page.getByRole("menuitemcheckbox", { name: /fixture digital/ }).click();
  await page.keyboard.press("Escape");
  await expect(chat.getByLabel("원문을 붙인 논문")).toContainText("fixture digital");
  before = fakeRuns().length;
  await chat.getByLabel("질문").fill("원문에서 방법을 찾아 주세요");
  await chat.getByLabel("질문").press("Enter");
  await expect(chat.locator(".chat-turn:not(.is-pending) .chat-answer")).toHaveCount(2, { timeout: 30_000 });
  [run] = fakeRuns().slice(before);
  sent = run.message.message.content.map((block) => block.text ?? "").join("");
  expect(sent).toContain("## 원문 (사용자가 붙인 논문)");
  expect(sent).toMatch(/### \[근거 1\] 논문 본문 · Paperloom text fixture digital \(synthetic\) · 1쪽/);
  await expect(chat.locator(".chat-turn").nth(1).locator(".chat-full-text")).toContainText("fixture digital");
  // 이 대화에 보낸 원문은 다시 고를 수 없다
  await chat.getByRole("button", { name: /^원문 붙이기/ }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /fixture digital/ })).toBeDisabled();
  await page.keyboard.press("Escape");

  // 3) 답의 근거 표시를 누르면 그 논문의 그 쪽 문단을 연다. 프로젝트 대화는 그 논문의 대화 목록에 들지 않는다
  await chat.locator(".chat-turn").first().locator(".chat-answer .cite-chip").first().click();
  await expect(page).toHaveURL(new RegExp(`/reader/${digital.paperId}\\?version=${digital.versionId}&page=1&block=`));
  const paperAnswers = (await (await page.request.get(`/api/v1/answers?paper_id=${digital.paperId}&limit=200`)).json()).answers;
  expect(paperAnswers.filter((answer: { project_id?: string | null }) => answer.project_id === project.project_id)).toHaveLength(0);
  await page.goBack();
  await expect(chat.locator(".chat-turn:not(.is-pending) .chat-answer")).toHaveCount(2); // 돌아오면 그 대화가 그대로다

  // 4) 머리의 "대화"로 대화 칸을 닫고 연다. 프로젝트를 지우면 그 대화의 답도 버린다
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(chat).toBeHidden();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(chat).toBeVisible();
  expect((await page.request.delete(`/api/v1/projects/${project.project_id}`)).status()).toBe(204);
  const left = (await (await page.request.get(`/api/v1/answers?project_id=${project.project_id}`)).json()).answers;
  expect(left).toHaveLength(0);
});

test("프로젝트 대화의 @와 스킬: @로 원문을 붙이고, /로 부른 스킬은 지침·카드와 붙인 원문 뒤 마지막에 명령을 둔다", async ({ page }, testInfo) => {
  // 2026-11-30 사용자 요청: 프로젝트 대화에서도 스킬을 쓰고, 입력칸에 @를 치면 원문 붙이기가 뜬다
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  const digital = await uploadPdf(page, pdf("text-digital.pdf"), "text-digital.pdf");
  const mixed = await uploadPdf(page, pdf("text-mixed.pdf"), "text-mixed.pdf");
  await extracted(page, digital.paperId);
  await extracted(page, mixed.paperId);
  const project = await (await page.request.post("/api/v1/projects", { data: { name: `E2E 스킬 ${Date.now()}` } })).json();
  await page.request.post(`/api/v1/projects/${project.project_id}/papers`, { data: { paper_ids: [digital.paperId, mixed.paperId] } });

  await page.goto(`/projects/${project.project_id}`);
  const chat = page.getByRole("complementary", { name: "프로젝트 대화" });
  const input = chat.getByRole("textbox", { name: "질문" });
  const mentions = chat.getByRole("listbox", { name: "원문을 붙일 논문" });
  const chips = chat.getByLabel("원문을 붙인 논문");
  const note = chat.locator(".chat-skill-note");
  await expect(input).toHaveAttribute("placeholder", "무엇이든 질문하세요 (/로 스킬, @로 원문)");

  // 1) 원문을 붙이지 않은 스킬은 지침·카드로만 돈다고 알린다
  await input.fill("/review-paper ");
  await expect(chat.locator(".chat-skill-chip")).toHaveText("/review-paper");
  await expect(note).toHaveText("/review-paper 스킬: 원문 없이 지침·카드로 실행합니다 · 논문을 읽는 스킬은 @로 원문을 붙이세요 · 검색어가 웹 검색으로 나갑니다");
  await input.press("Backspace"); // 칩을 뺀다
  await expect(chat.locator(".chat-skill-chip")).toHaveCount(0);

  // 2) @낱말: 제목에 맞는 논문만 뜨고, Enter로 고르면 그 낱말을 지우고 원문 칩을 붙인다
  await input.fill("두 논문 @dig");
  await expect(mentions.getByRole("option")).toHaveText([/fixture digital/]);
  await input.press("Enter");
  await expect(mentions).toHaveCount(0);
  await expect(input).toHaveValue("두 논문 ");
  await expect(chips).toContainText("fixture digital");
  // @만 치면 모든 논문이 뜬다: 붙일 수 있는 논문이 먼저이고, 이미 붙인 논문은 뒤에서 고르지 못한다
  await input.pressSequentially("@");
  await expect(mentions.getByRole("option")).toHaveCount(2);
  await expect(mentions.getByRole("option").first()).toContainText("fixture mixed");
  await expect(mentions.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await expect(mentions.getByRole("option").last()).toHaveAttribute("aria-disabled", "true");
  await input.press("Escape"); // 닫으면 글을 바꿀 때까지 닫혀 있다
  await expect(mentions).toHaveCount(0);
  await input.pressSequentially("m");
  await mentions.getByRole("option", { name: /fixture mixed/ }).click(); // 눌러도 고른다
  await expect(chips.getByRole("listitem")).toHaveCount(2);
  await expect(input).toHaveValue("두 논문 ");
  await expect(input).toBeFocused();
  await chips.getByRole("button", { name: /fixture mixed.* 원문 빼기$/ }).click();
  await expect(chips.getByRole("listitem")).toHaveCount(1);

  // 3) /로 고른 스킬은 붙인 원문과 함께 보내고, 명령을 마지막 글 블록에 둔다. 그 차례에만 스킬의 도구를 켠다
  await input.fill("/");
  await expect(chat.getByRole("listbox", { name: "스킬" }).getByRole("option")).toHaveCount(3);
  await input.fill("/rev");
  await input.press("Tab");
  await expect(chat.locator(".chat-skill-chip")).toHaveText("/review-paper");
  await expect(note).toHaveText("/review-paper 스킬: 지침·카드와 붙인 원문으로 실행합니다 · 검색어가 웹 검색으로 나갑니다");
  await input.fill("Q1");
  const before = fakeRuns().length;
  await input.press("Enter");
  const turn = chat.locator(".chat-turn:not(.is-pending)").last();
  await expect(turn.locator(".chat-prompt-skill")).toHaveText("/review-paper", { timeout: 30_000 });
  await expect(turn.locator(".chat-full-text")).toContainText("fixture digital");
  const [run] = fakeRuns().slice(before);
  const content = run.message.message.content;
  expect(content.at(-1)).toEqual({ type: "text", text: "/review-paper Q1" });
  expect(content.at(-2)!.text).toContain("## 원문 (사용자가 붙인 논문)");
  expect(run.args[run.args.indexOf("--tools") + 1]).toBe("Skill,WebSearch,WebFetch");

  expect((await page.request.delete(`/api/v1/projects/${project.project_id}`)).status()).toBe(204);
});

test("프로젝트 대화의 아티팩트: 원문을 붙인 논문의 그림 주소에 판본이 붙어, 프로젝트 화면에서도 원본 그림을 그린다", async ({ page }, testInfo) => {
  // 2026-11-30 사용자 요청 "그림도 받으면 되잖아": 프로젝트 화면의 아티팩트 창은 보고 있는 판본이 없으므로 주소가 판본을 든다
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  const figures = await uploadPdf(page, pdf("figures.pdf"), "figures.pdf"); // "Figure 1. Synthetic bar chart with three bars."
  await extracted(page, figures.paperId);
  const project = await (await page.request.post("/api/v1/projects", { data: { name: `E2E 그림 ${Date.now()}` } })).json();
  await page.request.post(`/api/v1/projects/${project.project_id}/papers`, { data: { paper_ids: [figures.paperId] } });

  await page.goto(`/projects/${project.project_id}`);
  const chat = page.getByRole("complementary", { name: "프로젝트 대화" });
  const input = chat.getByRole("textbox", { name: "질문" });
  await input.fill("@");
  await input.press("Enter"); // 하나뿐인 논문의 원문을 붙인다
  await expect(chat.getByLabel("원문을 붙인 논문").getByRole("listitem")).toHaveCount(1);
  const before = fakeRuns().length;
  await input.fill("(원본 그림) 발표 슬라이드에 그림을 넣어 주세요"); // 가짜 CLI가 받은 목록의 주소와 목록에 없는 번호 99를 쓴다
  await input.press("Enter");
  const turn = chat.locator(".chat-turn:not(.is-pending)").last();
  await expect(turn.locator(".artifact-card")).toHaveCount(2, { timeout: 30_000 });
  const sent = fakeRuns().slice(before)[0].message.message.content.at(-1)!.text!;
  expect(sent).toContain("## 원문을 붙인 논문의 그림");
  expect(sent).toContain(`- paperloom-figure:${figures.versionId}/1 · p.1 · Figure 1. Synthetic bar chart with three bars.`);

  const frame = page.frameLocator(".artifact-frame");
  await turn.getByRole("button", { name: "아티팩트 열기: 그림 슬라이드" }).click();
  const figure = frame.locator("img.figure");
  await expect(figure).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect.poll(() => figure.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(100);
  await expect(frame.locator("#missing")).toHaveAttribute("src", /^data:image\/svg\+xml/); // 판본 없는 번호는 찾을 판본이 없다
  await page.keyboard.press("Escape");

  expect((await page.request.delete(`/api/v1/projects/${project.project_id}`)).status()).toBe(204);
});

test("카드 만들기를 누르고 다른 화면으로 나갔다 돌아와도 만드는 중인 카드가 보이고 남은 카드도 차례로 만든다", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  // 이 실행에만 쓰는 사본 두 편(같은 글에 끝 꼬리만 달라 다른 파일이다): 카드가 없는 논문이어야 "빠진 카드 만들기"가 뜬다
  const base = pdf("text-digital.pdf");
  const run = Date.now();
  const copies = [];
  for (const tag of ["a", "b"]) copies.push(await uploadPdf(page, Buffer.concat([base, Buffer.from(`\n% e2e card queue ${run} ${tag}\n`)]), `queue-${tag}.pdf`));
  for (const copy of copies) await extracted(page, copy.paperId);
  const project = await (await page.request.post("/api/v1/projects", { data: { name: `E2E 카드 줄 ${run}` } })).json();
  await page.request.post(`/api/v1/projects/${project.project_id}/papers`, { data: { paper_ids: copies.map((copy) => copy.paperId) } });
  // 브리지가 카드를 천천히 만들게 요청을 늦춘다: 그사이 다른 화면으로 나간다
  await page.route("**/paper-card", async (route) => {
    if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });

  await page.goto(`/projects/${project.project_id}`);
  const [first, second] = copies.map((copy) => page.locator(`tr[data-paper-id="${copy.paperId}"]`));
  page.once("dialog", (question) => void question.accept());
  await page.getByRole("button", { name: "빠진 카드 만들기 (2편)" }).click();
  await expect(first.getByRole("status")).toHaveText("카드 만드는 중…");
  await expect(second).toContainText("차례를 기다리는 중");

  // 서재로 나갔다 돌아와도 만드는 중·기다리는 줄이 보인다(예전에는 화면을 떠나면 줄이 멈추고 표시가 사라졌다)
  await page.getByRole("navigation", { name: "화면" }).getByRole("button", { name: "서재" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/projects/${project.project_id}$`));
  await expect(page.locator(".card-table .card-state").first()).toBeVisible();
  // 남은 카드까지 차례로 만들어 표에 넣는다
  await expect(first.locator('td[data-field="goal"]')).toContainText("의 목표", { timeout: 30_000 });
  await expect(second.locator('td[data-field="goal"]')).toContainText("의 목표", { timeout: 30_000 });
  await expect(page.locator(".card-table .card-state")).toHaveCount(0);

  await page.unroute("**/paper-card");
  expect((await page.request.delete(`/api/v1/projects/${project.project_id}`)).status()).toBe(204);
  for (const copy of copies) expect((await page.request.delete(`/api/v1/papers/${copy.paperId}`)).status()).toBe(204);
});

test("프로젝트 안 검색: 머리 검색 칸이 비교표를 제목·저자·카드 글로 적는 대로 거르고, 서재 전체 검색으로도 갈 수 있다", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "dpr-1", "프로젝트 화면은 DPR과 무관하다");
  const digital = await uploadPdf(page, pdf("text-digital.pdf"), "text-digital.pdf");
  const mixed = await uploadPdf(page, pdf("text-mixed.pdf"), "text-mixed.pdf");
  await extracted(page, digital.paperId);
  await extracted(page, mixed.paperId);
  const run = Date.now();
  const project = await (await page.request.post("/api/v1/projects", { data: { name: `E2E 검색 ${run}` } })).json();
  await page.request.post(`/api/v1/projects/${project.project_id}/papers`, { data: { paper_ids: [digital.paperId, mixed.paperId] } });
  const cardPacket = await (await page.request.post("/api/v1/context-packets", { data: { intent: "summarize", question: "카드", scope: "paper", version_id: digital.versionId } })).json();
  const word = `카드낱말${run}`;
  const fields = { goal: [], method: [`${word} 기법을 쓴다 [근거 1¶1]`], data: [], results: [], limitations: [] };
  expect((await page.request.put(`/api/v1/versions/${digital.versionId}/card`, { data: { packet_id: cardPacket.packet_id, model: "sonnet", language: "ko", fields } })).status()).toBe(200);

  await page.goto(`/projects/${project.project_id}`);
  const rows = page.locator(".card-table tbody tr");
  await expect(rows).toHaveCount(2);
  const search = page.getByRole("searchbox", { name: "이 프로젝트에서 찾기" });
  await page.keyboard.press("Control+f"); // 프로젝트 화면에서도 Ctrl+F가 이 칸으로 간다
  await expect(search).toBeFocused();

  // 적는 대로 거른다(Enter 없이). 서재로 가지 않는다
  await search.fill("fixture mixed");
  await expect(rows).toHaveCount(1);
  await expect(page.locator(`tr[data-paper-id="${mixed.paperId}"]`)).toBeVisible();
  await expect(page.locator(".project-search-status")).toContainText("1편을 찾았습니다 (모두 2편)");
  await search.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/projects/${project.project_id}$`));
  // 카드 글에서도 찾는다
  await search.fill(word);
  await expect(rows).toHaveCount(1);
  await expect(page.locator(`tr[data-paper-id="${digital.paperId}"]`)).toBeVisible();
  // 없으면 그렇다고 알리고, 검색 지우기로 모두 보인다
  await search.fill(`${word} 없는낱말`);
  await expect(page.locator(".project-search-status")).toContainText("찾은 논문이 없습니다");
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "검색 지우기" }).click();
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(2);

  // 서재 전체에서 찾기: 그 검색어로 서재 제목 검색을 하고 서재로 간다
  await search.fill("fixture digital");
  await page.getByRole("button", { name: "서재 전체에서 찾기" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("searchbox", { name: "제목 검색어" })).toHaveValue("fixture digital");
  await expect(page.locator(".search-status")).toContainText("제목에서");

  expect((await page.request.delete(`/api/v1/projects/${project.project_id}`)).status()).toBe(204);
});
