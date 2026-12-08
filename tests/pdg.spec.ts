import { expect, test, type Page } from '@playwright/test';

async function forward(page: Page, times: number) {
  const next = page.getByRole('button', { name: '下一步', exact: true });
  for (let index = 0; index < times; index++) await next.click();
}

test('postdominators, control and data dependences, and a slice checked on the VM', async ({ page }) => {
  await page.goto('/?lab=pdg');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('能不能直接画成图');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('pdg-foo');
  const status = page.locator('.pdg-view .loopopt-status');
  await expect(status.locator('strong')).toHaveText('后支配');
  await expect(status.locator('span')).toHaveText('4 个基本块 · 6 条语句 · 数据依赖 4 条 · 1 条 print');
  const blocks = page.getByLabel('基本块与后支配集合，可横向滚动');
  await expect(blocks.locator('tbody tr')).toHaveCount(5);

  // The first visit, B3, keeps only Exit's set and itself.
  await forward(page, 1);
  const visit = page.getByLabel('这一次处理', { exact: true });
  await expect(visit.getByRole('heading', { level: 3 })).toHaveText('第 1 轮处理 B3');
  await expect(visit).toContainText('B0、B1、B2');
  await expect(blocks.locator('tr.current')).toContainText('B3');

  await forward(page, 8);
  await expect(page.getByRole('heading', { name: '后支配集合与直接后支配者' })).toBeVisible();
  await expect(blocks.locator('tbody tr').first()).toContainText('B0、B3、Exit');

  await forward(page, 1);
  await expect(status.locator('strong')).toHaveText('控制依赖');
  const walk = page.getByLabel('沿后支配树往上走', { exact: true });
  await expect(walk.getByRole('heading', { level: 3 })).toHaveText('边 B0 → B2（false）');
  await expect(walk.getByLabel('从 B2 沿后支配树往上走')).toContainText('B0 的直接后支配者，停');

  await forward(page, 2);
  const nodes = page.getByLabel('依赖图的节点，可横向滚动');
  await expect(nodes.locator('tbody tr')).toHaveCount(6);
  await expect(nodes.locator('tbody tr').nth(3)).toContainText('第 3 行的 true 边');
  await expect(nodes.locator('tbody tr').nth(5)).toContainText('v1_b ← 第 4、6 行');

  await forward(page, 1);
  await expect(status.locator('strong')).toHaveText('依赖图');
  await expect(page.getByLabel('数据依赖，可横向滚动').locator('tbody tr')).toHaveCount(4);
  await forward(page, 1);
  await expect(page.getByRole('img', { name: /^程序依赖图：6 个语句节点和入口.*数据依赖边 4 条$/ })).toBeVisible();

  await forward(page, 1);
  await expect(status.locator('strong')).toHaveText('切片');
  const slice = page.getByLabel('切片', { exact: true });
  await expect(slice.getByRole('heading', { level: 3 })).toHaveText('以第 8 行的 print(b); 为准则：留下 5 / 6 条语句');
  await expect(slice.getByLabel('进入切片的原因，可横向滚动')).not.toContainText('int b = 0;');
  const run = page.getByLabel('切片的执行对照', { exact: true });
  await expect(run.getByRole('heading', { level: 3 })).toHaveText('切片的输出和原程序里这条 print 一致');
  await expect(run.locator('tbody tr td:nth-child(3)')).toHaveText(['12', '12']);

  await page.getByRole('button', { name: '看最终结果' }).click();
  const summary = page.getByLabel('小结', { exact: true });
  await expect(summary).toContainText('4 个基本块加 Exit，2 轮后不再变化');
  await expect(summary).toContainText('第 8 行 print(b);：留下 5 / 6 条语句，输出一致');

  await page.getByLabel('选择一个观察角度').selectOption('pdg-weiser');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(summary).toContainText('15 条，其中 4 条经回边');
  await expect(summary).toContainText('第 10 行 print(sum);：留下 7 / 10 条语句，输出一致');
  await expect(summary).toContainText('第 11 行 print(prod);：留下 7 / 10 条语句，输出一致');

  // The original never stops, so the slice is only listed beside it.
  await page.getByLabel('选择一个观察角度').selectOption('pdg-forever');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  await expect(page.getByLabel('切片的执行对照', { exact: true }).getByRole('heading', { level: 3 }))
    .toHaveText('原程序没有正常结束，只能并排列出');
  await expect(page.getByLabel('切片', { exact: true }).getByRole('heading', { level: 3 })).toContainText('留下 2 / 5 条语句');

  // An edited program goes through the same analysis.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int a = 1;\nint b = 2;\nprint(a + 1);\nprint(b);');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(summary).toContainText('第 3 行 print(a + 1);：留下 2 / 4 条语句，输出一致');
  await expect(summary).toContainText('第 4 行 print(b);：留下 2 / 4 条语句，输出一致');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('程序依赖图，可在图内滚动').focus();
  await expect(page.getByLabel('程序依赖图，可在图内滚动')).toBeFocused();
});

test('lab 29 opens from the learning route and cites lecture 06', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 29 程序依赖图' }).click();
  await expect(page).toHaveURL(/lab=pdg/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 06 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-08');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 入口（Entry）', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
