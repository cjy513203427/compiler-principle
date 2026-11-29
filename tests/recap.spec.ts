import { expect, test, type Page } from '@playwright/test';

const recap = (page: Page) => page.locator('#reading-recap');
const inViewport = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.top >= -1 && box.top < innerHeight;
  });
const readingTab = (page: Page, name: string) =>
  page.locator('.lesson-tabs').getByRole('button', { name, exact: true });

test('a recap sends the reader to the step that explains a term and back again', async ({ page }) => {
  await page.goto('/?lab=ssa');
  await readingTab(page, '原理笔记').click();
  await expect(recap(page).getByRole('heading', { name: '开始之前' })).toBeVisible();
  const frontier = recap(page).locator('dl > div').filter({ hasText: '支配边界' });
  await expect(frontier).toContainText('Dominance frontier');
  await expect(frontier.locator('dd').first()).not.toBeEmpty();
  await expect(recap(page)).toContainText('这一站会新讲');
  await expect(recap(page)).toContainText('φ');

  const link = frontier.getByRole('button', { name: '实验 09 · 第 6 步 →' });
  await expect(link).toHaveAccessibleDescription(/支配边界/);
  await link.click();
  await expect(page).toHaveURL(/lab=dominance/);
  await expect(readingTab(page, '原理笔记')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#reading-step-6')).toBeFocused();
  expect(await inViewport(page, '#reading-step-6')).toBe(true);
  await expect(page.locator('#reading-step-6')).toContainText('支配边界');

  // The way back sits at the end of that step and nowhere else.
  const back = page.getByRole('button', { name: '← 读完了，回到实验 13「静态单赋值」' });
  await expect(back).toHaveCount(1);
  await expect(page.locator('#reading-step-6').getByRole('button', { name: /读完了/ })).toBeVisible();
  // Keyboard: the button is reachable and Enter follows it.
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/lab=ssa/);
  await expect(readingTab(page, '原理笔记')).toHaveAttribute('aria-pressed', 'true');
  await expect(recap(page)).toBeFocused();
  expect(await inViewport(page, '#reading-recap')).toBe(true);

  // Moving on normally forgets the way back.
  await frontier.getByRole('button', { name: '实验 09 · 第 6 步 →' }).click();
  await expect(page.getByRole('button', { name: /读完了/ })).toBeVisible();
  // Switching tabs within the lab keeps it.
  await readingTab(page, '复述自测').click();
  await readingTab(page, '原理笔记').click();
  await expect(page.getByRole('button', { name: /读完了/ })).toBeVisible();
  await page.getByRole('button', { name: '先学：07 控制流图', exact: true }).click();
  await expect(page).toHaveURL(/lab=cfg/);
  await readingTab(page, '原理笔记').click();
  await page.getByRole('button', { name: '继续：09 支配关系', exact: true }).click();
  await expect(page).toHaveURL(/lab=dominance/);
  await readingTab(page, '原理笔记').click();
  await expect(page.locator('#reading-step-6')).toBeVisible();
  await expect(page.getByRole('button', { name: /读完了/ })).toHaveCount(0);
});

test('the first lab needs nothing earlier and lists what it explains', async ({ page }) => {
  await page.goto('/?lab=lex');
  await readingTab(page, '原理笔记').click();
  await expect(recap(page)).toContainText('这是第一站，不需要任何基础');
  await expect(recap(page).locator('dl')).toHaveCount(0);
  await expect(recap(page).locator('.recap-new')).toContainText('编译器、词法分析、扫描器');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const [lang, start, step] of [
  ['en', 'Before you start', 'Lab 09 · step 6'],
  ['de', 'Bevor du anfängst', 'Experiment 09 · Schritt 6'],
] as const) {
  test(`the recap works in ${lang} without Chinese`, async ({ page }) => {
    await page.goto(`/${lang}/?lab=ssa`);
    await page.locator('.lesson-tabs button').nth(1).click();
    await expect(recap(page).getByRole('heading', { name: start })).toBeVisible();
    expect(await recap(page).innerText()).not.toMatch(/[　-〿一-鿿＀-￯]/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await recap(page).getByRole('button', { name: `${step} →` }).click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/\\?lab=dominance`));
    await expect(page.locator('#reading-step-6')).toBeFocused();
    await expect(page.locator('#reading-step-6 .recap-return')).toBeVisible();
    expect(await page.locator('#reading-step-6 .recap-return').innerText()).not.toMatch(/[一-鿿]/);
  });
}
