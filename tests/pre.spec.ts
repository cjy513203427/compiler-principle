import { expect, test } from '@playwright/test';

test('partial redundancy elimination inserts on edges, value numbering follows the dominator tree, and all runs agree', async ({ page }) => {
  await page.goto('/?lab=pre');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('汇合以后');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('pre-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.pre-status strong');
  await next.click();
  await expect(status).toHaveText('公共子表达式消除');
  await expect(page.getByLabel('公共子表达式消除以后的代码')).toBeVisible();
  await next.click();
  await expect(status).toHaveText('部分冗余消除');
  const edges = page.getByLabel('合流块 L1 的前驱，可横向滚动');
  await expect(edges.locator('tbody tr').nth(1)).toContainText('没算过');
  await expect(edges.locator('tbody tr').nth(1)).toContainText('紧挨合流块之前');
  await next.click();
  await expect(page.getByLabel('第 1 轮补算以后的代码')).toContainText('pre0 = v0_x + 4');
  await next.click();
  await expect(status).toHaveText('全局值编号');
  await expect(page.getByLabel('值编号表，可横向滚动')).toContainText('#5');

  await page.getByRole('button', { name: '看最终结果' }).click();
  const check = page.getByLabel('冗余消除行为核对');
  await expect(check).toContainText('各版本的输出与错误一致');
  const operations = check.locator('tbody tr td:nth-child(2)');
  await expect(operations).toHaveText(['4', '4', '3', '4']);

  await page.getByLabel('选择一个观察角度').selectOption('pre-critical');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.getByLabel('部分冗余消除以后的代码')).toContainText('ifFalse v1_c goto Lp0');

  await page.getByLabel('选择一个观察角度').selectOption('pre-trap');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(check).toContainText('各版本的输出与错误一致');
  await expect(check.locator('tbody tr').nth(2)).toContainText('除数不能为 0');
  await page.getByText('部分冗余消除：1 个合流处的计算').click();
  await expect(page.getByLabel('各版本的代码')).toContainText('不插入');

  await page.getByLabel('选择一个观察角度').selectOption('gvn-book');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByText('全局值编号：1 处改为复制').click();
  await expect(page.getByLabel('各版本的代码')).toContainText('#3 + #4');
  await expect(operations).toHaveText(['4', '4', '4', '3']);

  // An edited program goes through the same analysis: the loop condition invariant moves in front of the loop.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int a = 2;\nint b = 3;\nint i = 0;\nwhile (i < a * b) {\n  print(a * b);\n  i = i + 1;\n}');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.locator('.pre-status')).toContainText('补算 1 次');
  await expect(check).toContainText('各版本的输出与错误一致');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 26 follows lab 25 in the backend route and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 26 部分冗余消除与全局值编号' }).click();
  await expect(page).toHaveURL(/lab=pre/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-08');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 不能，then 分支不支配汇合处；要先用部分冗余消除补算', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
