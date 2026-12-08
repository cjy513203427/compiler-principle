import { expect, test, type Locator, type Page } from '@playwright/test';

/** Presses “下一步” with the keyboard until the target shows up. */
async function stepTo(page: Page, target: Locator) {
  const next = page.getByRole('button', { name: '下一步', exact: true });
  for (let i = 0; i < 40 && !(await target.isVisible()); i++) {
    await next.focus();
    await page.keyboard.press('Enter');
  }
  await expect(target).toBeVisible();
}
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('the book grammar is rewritten from EBNF, split into four parts and derived', async ({ page }) => {
  await page.goto('/?lab=contextfree');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一套语法规则由哪几样东西组成');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('cf-book');
  await expect(page.locator('.cf-phases [aria-current="step"]')).toHaveText('写法');
  await expect(page.getByLabel('写下的规则')).toContainText('其中 EBNF 13 条');

  const rewrite = page.getByLabel('改写 EBNF');
  await stepTo(page, rewrite);
  await expect(rewrite.locator('.g-card-head')).toContainText('第 1 / 2 处改写');
  await expect(rewrite.locator('.cf-rules li.active')).toContainText('blockStmts');
  await expect(rewrite).toContainText('blockStmts -> stmt blockStmts');

  const parts = page.getByLabel('文法的四个部分');
  await stepTo(page, parts);
  await expect(page.locator('.cf-phases [aria-current="step"]')).toHaveText('四个部分');
  await expect(parts.locator('.cf-chip.start')).toHaveText('start');

  const shapes = page.getByLabel('每条产生式的形状');
  await stepTo(page, shapes);
  await expect(shapes.locator('.g-card-head')).toContainText('上下文无关文法');
  await expect(shapes.locator('tr.highlight-row')).toHaveCount(1);
  await expect(shapes.locator('.cf-cfg.current .cf-here')).toBeVisible();

  const leftmost = page.getByLabel('最左推导', { exact: true });
  await stepTo(page, leftmost);
  await expect(page.locator('.step-explanation p')).toContainText('实验 11 的 LL(1)');
  await expect(leftmost.locator('.cf-derivation li').first()).toHaveText('start');
  await expect(leftmost.locator('.cf-derivation li').last()).toContainText('return b ;');
  await expect(leftmost.locator('.g-tree')).toBeVisible();

  await page.getByRole('button', { name: '看最终结果' }).click();
  const summary = page.getByLabel('小结');
  await expect(summary).toContainText('恰好 1 棵');
  await expect(summary.locator('.cf-bnf')).toContainText('blockStmts -> stmt blockStmts | ε');
  await expect(summary.locator('.cf-bnf')).toContainText('varInitializer -> = exp');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole('slider', { name: '当前步骤' }).fill('0');
  await stepTo(page, page.getByLabel('最左推导', { exact: true }));
  expect(await fitsWidth(page)).toBe(true);
});

test('a regular grammar becomes an NFA and a DFA; a linear one does not', async ({ page }) => {
  await page.goto('/?lab=contextfree');
  const presets = page.getByLabel('选择一个观察角度');
  await presets.selectOption('cf-right');
  await expect(page.locator('.cf-phases li')).toHaveCount(5);
  const nfa = page.getByLabel('从文法画出的 NFA');
  await stepTo(page, nfa);
  await expect(nfa.locator('.g-card-head')).toContainText('开始状态 S0');
  await expect(nfa).toContainText('S1 —b→ #1');
  const dfa = page.getByLabel('子集构造得到的 DFA');
  await stepTo(page, dfa);
  await expect(dfa.locator('tbody tr').nth(2)).toContainText('{S1, #1}');
  await expect(dfa.locator('.cf-run-state')).toHaveCount(6);
  await expect(dfa.locator('.cf-verdict')).toHaveText('接受这串输入');

  // Only the notation decides: the book's S0 -> a S1 b c is linear, so no automaton is drawn.
  await presets.selectOption('cf-linear');
  await expect(page.locator('.cf-phases li')).toHaveCount(4);
  const shapes = page.getByLabel('每条产生式的形状');
  await stepTo(page, shapes);
  await expect(shapes.locator('tr.highlight-row')).toContainText('S0 → a S1 b c');
  await expect(shapes.locator('.cf-linear.current .cf-here')).toBeVisible();
  await expect(page.locator('.step-explanation p')).toContainText('两边都有终结符');

  await page.setViewportSize({ width: 320, height: 740 });
  await presets.selectOption('cf-right');
  await stepTo(page, page.getByLabel('子集构造得到的 DFA'));
  expect(await fitsWidth(page)).toBe(true);
});

test('an ambiguous grammar shows two trees and where the leftmost derivations part', async ({ page }) => {
  await page.goto('/?lab=contextfree');
  await page.getByLabel('选择一个观察角度').selectOption('cf-ambiguous');
  const card = page.getByLabel('解析树有几棵');
  await stepTo(page, card);
  await expect(card.locator('.cf-verdict')).toHaveText('有歧义');
  await expect(card.locator('.cf-tree-pair .g-tree')).toHaveCount(2);
  const compare = card.getByLabel('两种最左推导的对照，可横向滚动');
  await expect(compare.locator('tr.highlight-row th')).toHaveText('1');
  await expect(compare.locator('tr.highlight-row')).toContainText('e → e + e');
  await expect(compare.locator('tr.highlight-row')).toContainText('e → e * e');
  await expect(page.locator('.step-explanation p')).toContainText('从第 1 步开始不同');

  await page.getByLabel('选择一个观察角度').selectOption('cf-layered');
  await stepTo(page, card);
  await expect(card.locator('.cf-verdict')).toHaveText('没有歧义');
});

test('edited grammars are analyzed and malformed ones are reported', async ({ page }) => {
  await page.goto('/?lab=contextfree');
  const editor = page.getByLabel('文法与输入');
  await editor.fill("digits : [0-9]+ ;\n%%\n42");
  await page.getByRole('button', { name: '分析文法' }).click();
  const rewrite = page.getByLabel('改写 EBNF');
  await stepTo(page, rewrite);
  await expect(rewrite.locator('.g-card-head strong')).toHaveText('至少一次');
  await expect(rewrite.locator('.cf-rewrite li')).toHaveText(['digits1 -> [0-9] digits1', 'digits1 -> ε']);

  await editor.fill("s : 'a ;\n%%\na");
  await page.getByRole('button', { name: '分析文法' }).click();
  await expect(page.locator('.diagnostic')).toContainText('引号没有配对');
});

test('lab 27 follows lab 12 in the front-end route and cites lecture 03', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 27 上下文无关文法' }).click();
  await expect(page).toHaveURL(/lab=contextfree/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 03 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-08');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B S -> a S | b', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
