import { expect, test } from '@playwright/test';

test('loop optimization finds induction variables, reduces strength, inverts loops and checks all three runs', async ({ page }) => {
  await page.goto('/?lab=loopopt');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('换成加法');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('iv-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  await next.click();
  await expect(status).toHaveText('找归纳变量');
  await next.click();
  await next.click();
  await expect(page.getByLabel('循环 L0 里被赋值的变量，可横向滚动')).toContainText('[1, 10]');
  await next.click();
  await expect(status).toHaveText('能不能削减');
  await expect(page.getByLabel('循环 L0 里的乘法，可横向滚动')).toContainText('sr0');
  await next.click();
  await expect(page.getByLabel('强度削减以后的代码')).toContainText('sr0 = sr0 + 2');
  await next.click();
  await expect(status).toHaveText('循环倒置');
  await expect(page.getByLabel('循环倒置以后的代码')).toContainText('ifFalse inv0 goto L0b');

  await page.getByRole('button', { name: '看最终结果' }).click();
  const check = page.getByLabel('循环优化行为核对');
  await expect(check).toContainText('三个版本的输出与错误一致');
  const cell = (row: number, column: number) => check.locator('tbody tr').nth(row).locator('td').nth(column);
  await expect(cell(0, 1)).toHaveText('9');
  await expect(cell(1, 1)).toHaveText('1');
  await expect(cell(1, 2)).toHaveText('18');
  await expect(cell(1, 3)).toHaveText('9');
  await expect(cell(2, 3)).toHaveText('0');

  await page.getByLabel('选择一个观察角度').selectOption('iv-overflow');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByText('循环 L0：0 处乘法削减，已倒置').click();
  await expect(page.getByLabel('三个版本的代码')).toContainText('超出安全整数范围');

  await page.getByLabel('选择一个观察角度').selectOption('inv-trap');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(check).toContainText('三个版本的输出与错误一致');
  await expect(check.locator('tbody tr').nth(2)).toContainText('除数不能为 0');

  // An edited program goes through the same analysis: here the factor is not a constant.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int k = 3;\nint n = 0;\nwhile (n < 2) {\n  k = k + n;\n  n = n + 1;\n}\nint i = 0;\nwhile (i < 4) {\n  print(i * k);\n  i = i + 1;\n}');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByText('循环 L2：0 处乘法削减，已倒置').click();
  await expect(page.getByLabel('三个版本的代码')).toContainText('另一个乘数不是编译时已知的常数');
  await expect(check).toContainText('三个版本的输出与错误一致');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 25 sits in the backend route after lab 19 and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 25 强度削减与循环倒置' }).click();
  await expect(page).toHaveURL(/lab=loopopt/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-07');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'C 6', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
