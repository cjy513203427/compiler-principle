import { expect, test, type Page } from '@playwright/test';

async function forward(page: Page, times: number) {
  const next = page.getByRole('button', { name: '下一步', exact: true });
  for (let index = 0; index < times; index++) await next.click();
}

test('one program at four levels, in three written forms, and as a DAG per block', async ({ page }) => {
  await page.goto('/?lab=irforms');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('换好几种写法');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('irf-book');
  const status = page.locator('.irforms-view .loopopt-status strong');
  await expect(status).toHaveText('四个层次');
  const levels = page.getByLabel('四个层次的对照，可横向滚动');
  await expect(levels).toContainText('12 个节点');
  await expect(levels.locator('tbody tr')).toHaveCount(4);

  await forward(page, 2);
  await expect(page.getByLabel('这条语句在各层的样子')).toContainText('int b = (2 + a) + a * 3;');
  await expect(page.getByLabel('这条语句的三地址代码')).toContainText('t0 = 2 + v0_a');
  await expect(page.getByLabel('这条语句的字节码')).toContainText('STORE t0');
  await expect(page.getByLabel('这条语句的 x86-64 汇编')).toContainText('lea rcx, [rax + 2]');
  await expect(page.getByLabel('这条语句的语法树', { exact: true })).toContainText('int b =');
  await expect(page.getByLabel('每条语句在各层的条数，可横向滚动').locator('tr.current')).toContainText('14');

  await forward(page, 2);
  await expect(status).toHaveText('三种写法');
  await expect(page.getByLabel('四元式，可横向滚动').locator('tbody tr')).toHaveCount(6);
  await forward(page, 1);
  const triples = page.getByLabel('三元式，可横向滚动');
  await expect(triples.locator('tbody tr').nth(3)).toContainText('(1)');
  await expect(triples.locator('tbody tr').nth(3)).toContainText('t2');
  await forward(page, 1);
  const runs = page.getByLabel('两种字节码的执行对照', { exact: true });
  await expect(runs).toContainText('两种字节码的输出与报错一致');
  await expect(runs.locator('tbody tr td:nth-child(3)')).toHaveText(['19', '13']);

  await forward(page, 2);
  await expect(status).toHaveText('有向无环图');
  const dag = page.getByLabel('基本块 B0 的 DAG', { exact: true });
  await expect(dag.locator('svg.irf-dag')).toBeVisible();
  await expect(dag.getByLabel('DAG 的节点，可横向滚动').locator('tbody tr')).toHaveCount(3);
  await expect(dag.getByLabel('DAG 的节点，可横向滚动').locator('tr.current')).toContainText('n1 + n0');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.getByLabel('小结', { exact: true })).toContainText('树共 9 个节点 → DAG 共 6 个节点');

  await page.getByLabel('选择一个观察角度').selectOption('irf-reassign');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  const summary = page.getByLabel('基本块 B0 的 DAG', { exact: true });
  await expect(summary).toContainText('树 13 个节点 → DAG 7 个节点');
  await expect(summary.getByLabel('DAG 的节点，可横向滚动').locator('tbody tr')).toHaveCount(7);

  // An edited program goes through the same analysis.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int x = 4;\nint y = x * x + x * x;\nprint(y);');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.getByLabel('小结', { exact: true })).toContainText('树共 9 个节点 → DAG 共 3 个节点');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 28 opens the program representation route and cites lecture 06', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 28 中间代码的层次与形态' }).click();
  await expect(page).toHaveURL(/lab=irforms/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 06 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-08');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'C 逆波兰式', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
