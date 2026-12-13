import { expect, test } from '@playwright/test';

test('loop vectorization: dependence distances, reordering, reductions, aliases and four runs compared', async ({ page }) => {
  await page.goto('/?lab=vectorize');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一条指令同时算 4 个数');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('vec-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('数组与循环');
  await expect(page.locator('.loopopt-status span')).toHaveText('宽度 16 · 一条向量指令算 16 个 int');
  const setup = page.getByRole('region', { name: '数组与循环', exact: true });
  await expect(setup).toContainText('第 1 行的设置：宽度 16。');
  await expect(setup).toContainText('int 数组，160 个元素');
  await expect(setup).toContainText('循环 1（第 4 行），1 条语句');

  // The book example: no array dependence, s is a reduction, every width is safe.
  await next.click();
  await expect(status).toHaveText('循环 1 · 依赖分析');
  const deps = page.getByRole('region', { name: '依赖分析', exact: true });
  await expect(deps).toContainText('没有两次访问会碰到同一个元素（至少一次是写）。');
  await expect(deps.getByLabel('循环里的标量，可横向滚动').locator('tbody td').first()).toHaveText('s');
  await expect(deps.getByLabel('循环里的标量，可横向滚动')).toContainText('归约');
  const widths = deps.getByLabel('每种宽度的结论，可横向滚动').locator('tbody tr');
  await expect(widths).toHaveCount(4);
  await expect(widths.nth(3).locator('td')).toHaveText(['16', '可以']);
  await expect(deps).toContainText('最大的安全宽度：16。');

  await next.click();
  await expect(status).toHaveText('循环 1 · 向量代码');
  const code = page.getByRole('region', { name: '向量代码', exact: true });
  await expect(code.getByLabel('循环 1 的标量代码').locator('.code-row code')).toHaveText(['t1 = load a[i]', 's = s + t1']);
  await expect(code.getByLabel('循环前执行的向量代码').locator('.code-row code')).toHaveText(['<s> = [s, 0, …, 0]']);
  await expect(code.getByLabel('每组执行的向量代码').locator('.code-row code')).toHaveText(['v1 = vload a[i .. i + 15]', '<s> = <s> + v1']);
  await expect(code.getByLabel('循环后执行的向量代码').locator('.code-row code')).toHaveText(['s = <s>[0] + <s>[1] + … + <s>[15]']);
  const loopRuns = code.getByLabel('这个循环在四种做法里怎么执行，可横向滚动');
  await expect(loopRuns.locator('tbody tr').first().locator('td')).toHaveText(['只用标量', '标量循环', '0', '160', '320']);
  await expect(loopRuns.locator('tbody tr').nth(1).locator('td')).toHaveText(['依赖分析 + 别名分析', '向量版本', '10', '0', '36']);
  await expect(here).toContainText('轮数正好分完，不需要收尾循环。');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  const compare = page.getByLabel('四种做法的执行对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: label }).locator('td');
  await expect(cells('执行的指令')).toHaveText(['执行的指令', '320', '36', '36', '36']);
  await expect(cells('与只用标量对照')).toHaveText(['与只用标量对照', '—', '一致', '一致', '一致']);
  await expect(page.getByRole('region', { name: '四种做法的对照' })).toContainText('两种检查过依赖的做法，结果都与只用标量一致');
  const memory = page.getByLabel('只用标量执行以后的数组和标量，可横向滚动');
  await expect(memory.locator('tbody tr', { hasText: /^s/ }).locator('td')).toHaveText(['s', '637']);

  // A pointer: alias analysis finds distance 8, the runtime check only sees an overlap.
  await picker.selectOption('vec-alias');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('循环 1 · 依赖分析');
  await expect(deps.getByLabel('数组依赖，可横向滚动').locator('tbody td')).toHaveText([
    'S1 写 p[i]',
    'S1 读 a[i]',
    '真依赖（经过指针）',
    '8',
    '距离 ≥ 4，落在不同的组里',
  ]);
  await page.keyboard.press('ArrowRight');
  await expect(loopRuns.locator('tbody tr').nth(2).locator('td')).toHaveText([
    '不做别名分析，运行时检查',
    '检查发现重叠，走标量版本',
    '0',
    '32',
    '97',
  ]);
  await expect(here).toContainText('这次检查发现重叠，整个循环走标量版本。');
  await page.keyboard.press('End');
  await expect(cells('执行的指令')).toHaveText(['执行的指令', '288', '146', '220', '75']);
  await expect(cells('与只用标量对照')).toHaveText(['与只用标量对照', '—', '一致', '一致', '不一致：a[10] 是 3，只用标量时是 10']);

  // A backward dependence is fixed by reordering; a cycle is not.
  await picker.selectOption('vec-reorder');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('宽度 4 下可以向量化，但要把语句排成 S2 → S1。');
  await expect(deps.getByLabel('数组依赖，可横向滚动').locator('tbody td').last()).toHaveText('要把 S2 挪到 S1 前面');
  await page.keyboard.press('ArrowRight');
  await expect(code.getByLabel('每组执行的向量代码').locator('.code-row code').first()).toHaveText('v1 = vload c[i .. i + 3]');
  await expect(code).toContainText('向量代码里语句的顺序：S2 → S1。');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('循环 2 · 依赖分析');
  await expect(here).toContainText('S1、S2 之间的依赖绕成了环');
  await expect(deps.getByLabel('每种宽度的结论，可横向滚动').locator('tbody tr').first().locator('td')).toHaveText(['2', '不行']);

  // An edited program and width go through the same four runs.
  const editor = page.getByLabel('数组循环与向量宽度');
  await editor.fill('// simd width=8\nint a[20] = i;\nint b[20];\nfor (i = 0; i < 20; i++) {\n  b[i] = a[i] * 2;\n}');
  await editor.press('Control+Enter');
  await expect(page.locator('.loopopt-status span')).toHaveText('宽度 8 · 一条向量指令算 8 个 int');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('向量循环组数')).toHaveText(['向量循环组数', '0', '2', '2', '2']);
  await expect(cells('标量循环轮数')).toHaveText(['标量循环轮数', '20', '4', '4', '4']);
  await expect(cells('执行的指令')).toHaveText(['执行的指令', '60', '19', '19', '19']);

  // Settings and indices out of range are explained before anything runs.
  await editor.fill('// simd width=3\nint a[4];');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('width 只能是 2 / 4 / 8 / 16。');
  await editor.fill('int a[4];\nfor (i = 0; i < 4; i++) {\n  a[i + 1] = 1;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('i = 3 时 a 的下标是 4，超出了 0–3。');

  await picker.selectOption('vec-scalars');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  await expect(status).toHaveText('循环 1 · 依赖分析');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('循环 1 · 向量代码');
  await expect(code.getByLabel('循环后执行的向量代码').locator('.code-row code')).toHaveText(['s = <s>[0] + <s>[1] + <s>[2] + <s>[3]', 't = <t>[3]']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('s 在这一轮写它之前就被读了');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  await expect(cells('与只用标量对照')).toHaveText(['与只用标量对照', '—', '一致', '一致', '不一致：c[1] 是 410，只用标量时是 411']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 38 follows instruction scheduling on the backend route, opens with the book example and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 38 循环向量化' }).click();
  await expect(page).toHaveURL(/lab=vectorize/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('vec-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('Auto-Vectorization in LLVM');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 不能：距离 2 小于宽度 4，同一组里后面的通道要读前面通道刚写的值', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
