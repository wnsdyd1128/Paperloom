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

  // 1) 머리의 "프로젝트"에서 이름을 적어 만들면 그 프로젝트가 열린다
  await page.goto("/");
  await page.getByRole("navigation", { name: "화면" }).getByRole("button", { name: "프로젝트" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.getByLabel("새 프로젝트 이름").fill(name);
  await page.getByRole("button", { name: "만들기" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  const projectId = page.url().split("/projects/")[1];
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("아직 넣은 논문이 없습니다.")).toBeVisible();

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
  page.once("dialog", (question) => void question.accept());
  await page.getByRole("button", { name: "프로젝트 지우기" }).click();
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
