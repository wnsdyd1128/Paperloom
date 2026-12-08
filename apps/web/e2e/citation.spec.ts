/**
 * 인용 내보내기 (2026-12-08 사용자 결정: IEEE·ACM·BibTeX, 리더 머리와 서재 줄). 출판 정보는 서지 조회가 채우지만 E2E 설정은
 * 밖으로 묻지 않으므로 논문 정보 고치기(REST·창)로 넣는다. 다른 시험과 겹치지 않게 합성 PDF 끝에 주석 한 줄을 붙인 논문을 쓰고
 * (실행 사이에는 같은 논문이다), 시험마다 처음 값으로 되돌린다. 이름·게재처·DOI는 합성이다.
 */
import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

import { FIXTURE_DIR, openFixture, uploadPdf } from "./fixture";

const FILE = "citation-study.pdf";
const BYTES = Buffer.concat([readFileSync(new URL("text-mixed.pdf", FIXTURE_DIR)), Buffer.from("\n% citation test\n")]);
const TITLE = "Synthetic Citation Study";
const JOURNAL = {
  title: TITLE,
  authors: ["Ada Lovelace", "Jun-Yong Park"],
  year: 2022,
  doi: "10.1234/synthetic.5678",
  publication: {
    type: "article",
    venue: "Synthetic Transactions on Caches",
    volume: "21",
    issue: "2",
    pages: "1-29",
    article_number: "12",
    publisher: "Synthetic Press",
    month: 3,
  },
};
const IEEE =
  'A. Lovelace and J.-Y. Park, "Synthetic Citation Study," Synthetic Transactions on Caches, vol. 21, no. 2, Art. no. 12, Mar. 2022, doi: 10.1234/synthetic.5678.';
const ACM =
  "Ada Lovelace and Jun-Yong Park. 2022. Synthetic Citation Study. Synthetic Transactions on Caches 21, 2, Article 12 (March 2022), 29 pages. " +
  "https://doi.org/10.1234/synthetic.5678";

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "dpr-1", "인용 글은 화면 배율과 무관하다");
});

async function prepare(page: Page) {
  const uploaded = await uploadPdf(page, BYTES, FILE);
  expect((await page.request.put(`/api/v1/papers/${uploaded.paperId}/metadata`, { data: JOURNAL })).status()).toBe(200);
  return uploaded;
}

test("리더: 인용 창에서 IEEE·ACM·BibTeX를 미리 보고, 기울임을 살려 복사하거나 논문 제목으로 내려받는다", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await prepare(page);
  await openFixture(page, BYTES, FILE);

  const button = page.getByRole("button", { name: "인용 내보내기" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "인용 내보내기" });
  const preview = dialog.locator(".citation-preview");
  await expect(preview).toHaveText(IEEE);
  await expect(preview.locator("i")).toHaveText("Synthetic Transactions on Caches");
  await expect(dialog.locator(".citation-hint")).toHaveCount(0);

  await dialog.getByRole("button", { name: "복사" }).click();
  await expect(dialog.getByRole("status")).toHaveText("복사했습니다.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(IEEE);
  const html = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType("text/html")).text();
  });
  expect(html).toContain("<i>Synthetic Transactions on Caches</i>");

  // 디자인 시스템의 구간 선택은 input이 숨어 있어 이름표를 누른다
  await dialog.getByText("ACM", { exact: true }).click();
  await expect(preview).toHaveText(ACM);
  await expect(dialog.getByRole("status")).toHaveCount(0); // 형식을 바꾸면 복사 알림을 지운다

  await dialog.getByText("BibTeX", { exact: true }).click();
  await expect(preview).toContainText("@article{lovelace2022synthetic,");
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "내려받기" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`${TITLE}.bib`);
  const text = readFileSync(await download.path(), "utf-8");
  expect(text).toMatch(/^@article\{lovelace2022synthetic,\n {2}author = \{Lovelace, Ada and Park, Jun-Yong\},\n/);
  expect(text).toContain("  journal = {Synthetic Transactions on Caches},\n");
  expect(text).toContain("  month = mar,\n");
  expect(text).toContain("  pages = {1--29},\n");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("논문 정보에서 출판 정보를 고치면 다시 열어도 남고 인용에 바로 쓰인다", async ({ page }) => {
  const { paperId } = await prepare(page);
  await openFixture(page, BYTES, FILE);

  await page.getByRole("button", { name: "논문 정보" }).click();
  const info = page.getByRole("dialog", { name: "논문 정보" });
  await expect(info).toContainText("학술지 논문 · Synthetic Transactions on Caches · 21권 2호 · 논문 12 · 1–29쪽 · Synthetic Press");

  await info.getByRole("button", { name: "고치기" }).click();
  await expect(info.getByLabel(/^유형/)).toHaveValue("article");
  await expect(info.getByLabel(/^월/)).toHaveValue("3");
  await info.getByLabel(/^유형/).selectOption({ label: "학회 논문" });
  await info.getByLabel(/게재처/).fill("Proceedings of the Synthetic Workshop");
  await info.getByLabel(/^권/).fill("");
  await info.getByLabel(/^호/).fill("");
  await info.getByLabel(/^논문 번호/).fill("");
  await info.getByLabel(/^쪽/).fill("36-44");
  await info.getByLabel(/^arXiv 번호/).fill("1706");
  await info.getByRole("button", { name: "저장" }).click();
  await expect(info).toContainText("arXiv 번호는 2401.01234 꼴입니다.");
  await info.getByLabel(/^arXiv 번호/).fill("arXiv:2401.01234v2");
  await info.getByRole("button", { name: "저장" }).click();
  await expect(info).toContainText("학회 논문 · Proceedings of the Synthetic Workshop · 36–44쪽 · arXiv:2401.01234 · Synthetic Press");

  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: "인용 내보내기" }).click();
  await expect(page.getByRole("dialog", { name: "인용 내보내기" }).locator(".citation-preview")).toHaveText(
    'A. Lovelace and J.-Y. Park, "Synthetic Citation Study," in Proceedings of the Synthetic Workshop, Mar. 2022, pp. 36–44, doi: 10.1234/synthetic.5678.',
  );
  const saved = await (await page.request.get(`/api/v1/papers/${paperId}`)).json();
  expect(saved.publication).toEqual({
    type: "inproceedings",
    venue: "Proceedings of the Synthetic Workshop",
    volume: null,
    issue: null,
    pages: "36-44",
    article_number: null,
    publisher: "Synthetic Press",
    month: 3,
    arxiv: "2401.01234",
  });
});

test("서재: 줄 끝 인용 단추로 그 논문의 인용을 열고, 모르는 값은 알린다", async ({ page }) => {
  const { paperId } = await prepare(page);
  await page.goto("/");
  const row = page.locator(`tr[data-paper-id="${paperId}"]`);
  await row.hover();
  await row.getByRole("button", { name: `${TITLE} 인용 내보내기` }).click();
  const dialog = row.getByRole("dialog", { name: "인용 내보내기" });
  await expect(dialog.locator(".citation-preview")).toHaveText(IEEE);
  await dialog.getByText("BibTeX", { exact: true }).click();
  await expect(dialog.locator(".citation-preview")).toContainText("@article{lovelace2022synthetic,");
  await page.mouse.click(5, 5); // 바깥을 누르면 닫힌다
  await expect(dialog).toHaveCount(0);

  // 저자·연도를 모르면 빼고 알린다
  const bare = { ...JOURNAL, authors: [], year: null };
  expect((await page.request.put(`/api/v1/papers/${paperId}/metadata`, { data: bare })).status()).toBe(200);
  await page.reload();
  await row.hover();
  await row.getByRole("button", { name: `${TITLE} 인용 내보내기` }).click();
  await expect(dialog.locator(".citation-hint")).toHaveText("저자·연도를 몰라 인용에서 뺐습니다. 논문 정보에서 채울 수 있습니다.");
  await expect(dialog.locator(".citation-preview")).toHaveText(
    '"Synthetic Citation Study," Synthetic Transactions on Caches, vol. 21, no. 2, Art. no. 12, doi: 10.1234/synthetic.5678.',
  );
});
