import { expect, test } from '@playwright/test';

test('control-flow optimization unswitches, simplifies, unrolls, straightens and checks all five runs', async ({ page }) => {
  await page.goto('/?lab=flowopt');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('少做几次');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('unswitch-mode');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('准备');
  await next.click();
  await expect(status).toHaveText('反分支');
  await expect(page.getByLabel('这一步已经判断过的循环，可横向滚动')).toContainText('L2');
  await expect(page.getByLabel('反分支以后的代码')).toContainText('us0 = v0_mode > 0');
  await next.click();
  await next.click();
  await expect(status).toHaveText('循环简化');
  await expect(here).toContainText('v1_n 的新值不是“自己加减一个常数”，算不出要转几轮。');
  for (let i = 0; i < 5; i++) await next.click();
  await expect(status).toHaveText('循环展开');
  await expect(here).toContainText('接下来 4 轮都满足条件，等于这一轮开始时 v3_i < 17');
  await expect(page.getByLabel('循环展开以后的代码')).toContainText('L2au:');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('执行与核对');
  const check = page.getByLabel('控制流优化行为核对');
  await expect(check).toContainText('五个版本的输出与错误一致');
  const cell = (row: number, column: number) => check.locator('tbody tr').nth(row).locator('td').nth(column);
  await expect(cell(0, 3)).toHaveText('46');
  await expect(cell(1, 3)).toHaveText('27');
  await expect(cell(3, 3)).toHaveText('13');
  await expect(cell(3, 1)).toHaveText('79');
  await expect(cell(4, 6)).toHaveText('190');

  // A condition that may divide by zero stays in the loop; the loop that never runs becomes one goto.
  await page.getByLabel('选择一个观察角度').selectOption('unswitch-trap');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByText('反分支：改写 0 处，保留 1 处').click();
  await expect(page.getByLabel('五个版本的代码')).toContainText('条件里有可能报错的算术');
  await expect(check).toContainText('五个版本的输出与错误一致');
  await expect(cell(4, 6)).toHaveText('7');

  await page.getByLabel('选择一个观察角度').selectOption('simplify-short');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cell(2, 2)).toHaveText('6');
  await expect(cell(4, 2)).toHaveText('1');
  await expect(cell(4, 4)).toHaveText('0');

  // An edited program goes through the same analysis: doubling is not a constant step.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int i = 1;\nwhile (i < 100) {\n  i = i * 2;\n}\nprint(i);');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByText('循环简化：改写 0 处，保留 1 处').click();
  await expect(page.getByLabel('五个版本的代码')).toContainText('新值不是“自己加减一个常数”');
  await expect(check).toContainText('五个版本的输出与错误一致');
  await expect(cell(0, 6)).toHaveText('128');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 30 sits in the backend route after lab 25 and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 30 控制流优化' }).click();
  await expect(page).toHaveURL(/lab=flowopt/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-09');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A i < 24', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
