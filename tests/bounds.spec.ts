import { expect, test } from '@playwright/test';

test('bounds-check elimination: proof chains, loop splitting and four runs compared', async ({ page }) => {
  await page.goto('/?lab=bounds');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('循环条件已经保证下标不越界');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('bounds-basic');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('数组与循环');
  await expect(page.locator('.loopopt-status span')).toHaveText('输入：n = 12');
  const setup = page.getByRole('region', { name: '数组与循环', exact: true });
  await expect(setup).toContainText('int 数组，长度 n，初值 i * 3');
  await expect(setup.getByLabel('循环，可横向滚动').locator('tbody td')).toHaveText([
    '循环 1（第 5 行）',
    'for (i = 0; i < n; i++)',
    '1',
    '3 处',
  ]);
  await expect(here).toContainText('编译时不知道的输入：n；这一次运行时的值是 n = 12。');

  // Every check is proved from the declarations and the loop header, without knowing n.
  await next.click();
  await expect(status).toHaveText('循环 1 · 哪些检查能去掉');
  const checks = page.getByRole('region', { name: '哪些检查能去掉', exact: true });
  await expect(checks.getByLabel('已知的不等式，可横向滚动').locator('tbody tr')).toHaveCount(5);
  await expect(checks.getByLabel('已知的不等式，可横向滚动').locator('tbody tr').nth(4).locator('td')).toHaveText([
    '5',
    'i ≤ n - 1',
    '第 5 行：循环条件 i < n',
  ]);
  const verdicts = checks.getByLabel('边界检查与结论，可横向滚动').locator('tbody tr');
  await expect(verdicts).toHaveCount(6);
  await expect(verdicts.nth(0).locator('td')).toHaveText(['第 6 行 写 c[i]', '下界 0 ≤ i', '证明成立，去掉', '0 ≤ i（用到第 4 条）']);
  await expect(verdicts.nth(1).locator('td')).toHaveText([
    '第 6 行 写 c[i]',
    '上界 i < c.length',
    '证明成立，去掉',
    'i ≤ n - 1 ≤ c.length - 1（用到第 3、5 条）',
  ]);

  await next.click();
  await expect(status).toHaveText('循环 1 · 运行');
  const runs = page.getByRole('region', { name: '运行这个循环', exact: true }).getByLabel('这个循环在四种做法里的检查次数，可横向滚动');
  await expect(runs.locator('tbody tr').nth(0).locator('td')).toHaveText(['每次都检查', '1', '12', '72', '0']);
  await expect(runs.locator('tbody tr').nth(1).locator('td')).toHaveText(['只靠证明', '1', '12', '0', '0']);

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  const compare = page.getByLabel('四种做法的执行对照，可横向滚动');
  // Anchored: the comparison row also contains 正常结束.
  const cells = (label: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${label}`) }).locator('td');
  await expect(cells('执行的边界检查')).toHaveText(['执行的边界检查', '72', '0', '0', '0']);
  await expect(cells('与每次都检查对照')).toHaveText(['与每次都检查对照', '—', '一致', '一致', '一致']);
  await expect(page.getByRole('region', { name: '四种做法的对照' })).toContainText('去掉检查的两种做法，结果和停下的位置都与每次都检查一致');

  // An offset from an input cannot be proved; splitting the loop removes the checks from the main range.
  await picker.selectOption('bounds-offset');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(verdicts.nth(3).locator('td')).toHaveText([
    '第 5 行 读 a[i + k]',
    '上界 i + k < a.length',
    '交给拆分循环',
    '要证明的式子里同时有 i、k、a.length，写不成“x ≤ y + 常数”的样子。拆分循环：主体满足 i ≤ a.length - k - 1',
  ]);
  await expect(verdicts.nth(5).locator('td').last()).toHaveText('i ≤ n - 1 ≤ a.length - 5 ≤ a.length - 1（用到第 1、4 条）');
  await page.keyboard.press('ArrowRight');
  const run = page.getByRole('region', { name: '运行这个循环', exact: true });
  await expect(run.locator('.bounds-list li')).toHaveText(['a[i + k] 下界：主体满足 i ≥ -k', 'a[i + k] 上界：主体满足 i ≤ a.length - k - 1']);
  await expect(run).toContainText('前段 0 轮、主体 12 轮、后段 0 轮');
  await expect(runs.locator('tbody tr').nth(2).locator('td')).toHaveText(['证明 + 拆分循环', '1', '12', '0', '2']);

  // With k = 5 the last round is in the post range and stops exactly where checking every time does.
  const editor = page.getByLabel('数组循环与输入');
  await editor.fill('// input n=12 k=5\nint a[n + 4] = i * i;\nint b[n];\nfor (i = 0; i < n; i++) {\n  b[i] = a[i + k] - a[i];\n}');
  await editor.press('Control+Enter');
  await expect(page.locator('.loopopt-status span')).toHaveText('输入：n = 12, k = 5');
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('循环 1 · 运行');
  await expect(here).toContainText('主体先不检查地执行了 11 轮，接着在带检查的那一段照原样报错。');
  await page.keyboard.press('End');
  await expect(cells('结束')).toHaveText([
    '结束',
    '第 5 行 a[i + k] 越界：下标 16，长度 16（i = 11）',
    '第 5 行 a[i + k] 越界：下标 16，长度 16（i = 11）',
    '第 5 行 a[i + k] 越界：下标 16，长度 16（i = 11）',
    '正常结束',
  ]);
  await expect(cells('与每次都检查对照').last()).toHaveText(
    '不一致：停在“正常结束”，每次都检查时停在“第 5 行 a[i + k] 越界：下标 16，长度 16（i = 11）”；b[11] 是 -96，每次都检查时是 0',
  );

  // Without checks, one round too many writes into the next array.
  await picker.selectOption('bounds-off-by-one');
  await slider.focus();
  await page.keyboard.press('End');
  const memory = page.getByLabel('执行以后的数组和标量，可横向滚动');
  await expect(memory.locator('thead th')).toHaveText(['名字', '每次都检查', '不检查']);
  await expect(memory.locator('tbody tr', { hasText: /^b/ }).locator('td')).toHaveText([
    'b',
    '100, 101, 102, 103, 104, 105, 106, 107',
    '80, 101, 102, 103, 104, 105, 106, 107',
  ]);

  // Programs outside the dialect are explained before anything runs.
  await editor.fill('int a[4];\nfor (i = 0; i > 4; i++) {\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('i++ 的循环要用 < 或 <= 判断。');

  await picker.selectOption('bounds-indirect');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  await expect(status).toHaveText('循环 1 · 哪些检查能去掉');
  await expect(verdicts.nth(4).locator('td').last()).toHaveText('下标里有数组元素 idx[i]，它的值要到运行时才知道');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('循环 1 · 运行');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  await expect(cells('执行的边界检查')).toHaveText(['执行的边界检查', '68', '44', '44', '0']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 39 follows loop vectorization on the backend route, opens with three arrays and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 39 边界检查消除' }).click();
  await expect(page).toHaveURL(/lab=bounds/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('bounds-basic');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('Bounds-checking elimination');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page
    .getByRole('button', { name: 'B 不能：只能推出 i + 1 ≤ n，也就是 i + 1 ≤ a.length，要证的是 i + 1 ≤ a.length - 1', exact: true })
    .click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
