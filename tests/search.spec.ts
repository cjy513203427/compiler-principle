import { expect, test, type Page } from '@playwright/test';

const dialog = (page: Page, name = '全站搜索') => page.getByRole('dialog', { name });
const inViewport = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.top >= -1 && box.top < innerHeight;
  });

test('the keyboard opens search, walks the results and lands on the explaining step', async ({ page }) => {
  await page.goto('/?lab=lex');
  // “/” typed into the program editor stays in the editor.
  const editor = page.locator('textarea').first();
  await editor.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('/');
  await expect(dialog(page)).toBeHidden();
  await page.locator('h1').first().focus();
  await page.keyboard.press('/');
  const box = dialog(page).getByRole('combobox');
  await expect(box).toBeFocused();
  await expect(dialog(page).getByRole('status')).toContainText('输入一个词');
  await page.keyboard.type('先区分两个栈');
  const options = dialog(page).getByRole('option');
  await expect(options.first()).toContainText('讲解步骤');
  await expect(options.first()).toContainText('实验 16 · 函数与调用栈 · 第 2 步');
  await expect(options.first().locator('mark').first()).toHaveText('先区分两个栈');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  if ((await options.count()) > 1) {
    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowUp');
  }
  await expect(box).toHaveAttribute('aria-activedescendant', (await options.first().getAttribute('id'))!);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/lab=functions/);
  await expect(page.locator('.lesson-tabs').getByRole('button', { name: '原理笔记', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#reading-step-2')).toBeFocused();
  expect(await inViewport(page, '#reading-step-2')).toBe(true);
  // Ctrl+K reopens with the last query; Esc closes.
  await page.keyboard.press('Control+k');
  await expect(box).toHaveValue('先区分两个栈');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
});

test('terms, appendix topics, recall checks and the reader’s own notes are all found', async ({ page }) => {
  await page.goto('/?lab=notes');
  await page.getByLabel('控制流图的笔记').fill('我的私房比喻：基本块像一节车厢');
  const open = async (query: string) => {
    await page.getByRole('button', { name: '搜索', exact: true }).click();
    await dialog(page).getByRole('combobox').fill(query);
  };

  await open('私房比喻');
  const mine = dialog(page).getByRole('option').first();
  await expect(mine).toContainText('我的笔记');
  await expect(mine).toContainText('实验 07 · 控制流图');
  await page.getByLabel('控制流图的笔记').evaluate((el) => el.blur());
  await mine.click();
  await expect(page.getByLabel('控制流图的笔记')).toBeFocused();

  await open('栈帧');
  const term = dialog(page).getByRole('option').first();
  await expect(term).toContainText('术语');
  await expect(term).toContainText('术语表 · 实验 16 细讲');
  await term.click();
  await expect(page).toHaveURL(/\?lab=glossary$/);
  await expect(page.getByLabel('搜索术语')).toHaveValue('栈帧');
  await expect(page.locator('[id^="glossary-term-"]:focus dt')).toContainText('栈帧');

  await open('CMP 做减法');
  await dialog(page).getByRole('option').first().click();
  await expect(page).toHaveURL(/asm=branch/);
  await expect(page.getByRole('button', { name: '原理与边界' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('CMP 做减法，但不保存差值')).toBeVisible();

  await open('执行 return 后');
  const recall = dialog(page).getByRole('option').first();
  await expect(recall).toContainText('复述自测');
  await recall.click();
  await expect(page).toHaveURL(/lab=functions/);
  await expect(page.locator('.lesson-tabs').getByRole('button', { name: '复述自测', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await open('没有这个词也没有那个词');
  await expect(dialog(page).getByRole('status')).toContainText('没有找到');
  await expect(dialog(page).getByRole('option')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '关闭' }).click();
  await expect(dialog(page)).toBeHidden();
});

for (const [lang, name, query, closeLabel] of [
  ['en', 'Search the site', 'stack frame', 'Close'],
  ['de', 'Website durchsuchen', 'Stack-Frame', 'Schließen'],
] as const) {
  test(`search works in ${lang} on any screen and shows no Chinese`, async ({ page }) => {
    await page.goto(`/${lang}/?lab=cfg`);
    await page.locator('.search-button').click();
    const panel = dialog(page, name);
    await expect(panel).toBeVisible();
    for (const example of await panel.locator('.search-chip').allTextContents()) expect(example).not.toMatch(/[一-鿿]/);
    await panel.getByRole('combobox').fill(query);
    const first = panel.getByRole('option').first();
    await expect(first).toBeVisible();
    expect(await panel.innerText()).not.toMatch(/[　-〿一-鿿＀-￯]/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await panel.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await first.click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/\\?lab=`));
    await page.locator('.search-button').click();
    await panel.getByRole('button', { name: closeLabel }).click();
    await expect(panel).toBeHidden();
  });
}
