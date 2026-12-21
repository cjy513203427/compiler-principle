import { expect, test } from '@playwright/test';

test('induction variable elimination: test replacement, exit values, liveness against aggressive dead code elimination', async ({ page }) => {
  await page.goto('/?lab=ivelim');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('强度削减以后，只用来数轮数的 i 还要留着吗？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('ive-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ivelim-status strong');
  const counts = page.locator('.ivelim-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('源程序代码');
  const facts = (label: string) => page.getByRole('region', { name: `循环 ${label} 的归纳变量`, exact: true });
  const code = (name: string) => page.getByRole('list', { name: `“${name}”这一版的代码`, exact: true });
  const marks = page.getByRole('list', { name: '从起点出发的标记', exact: true });

  // After strength reduction: i * 4 became sr0, but i still drives the test.
  await expect(status).toHaveText('强度削减以后');
  await expect(counts).toHaveText('1 个循环 · 1 个换掉了检查 · 原始代码执行 256 条字节码');
  await expect(here).toContainText('从实验 25 强度削减以后的代码出发（15 条，原始代码 13 条），找到 1 个 while 循环。');
  await expect(code('强度削减').getByRole('listitem').nth(2)).toContainText('sr0 = v0_i * 4');
  await expect(code('强度削减').getByRole('listitem').nth(2)).toContainText('强度削减改写');
  await expect(code('强度削减').locator('code').nth(4)).toHaveText('t0 = v0_i < 10');
  await expect(page.getByRole('region', { name: '这一版的代码' })).toContainText('原始代码里被换掉的指令：t1 = v0_i * 4');

  // Linear function test replacement: i < 10 becomes sr0 < 40.
  await next.click();
  await expect(status).toHaveText('线性函数测试替换');
  await expect(here).toContainText('v0_i < 10 与 sr0 < 40 同真同假。检查改成 t0 = sr0 < 40。');
  await expect(facts('L0')).toContainText('v0_i，从 0 开始，每次 +1');
  await expect(facts('L0')).toContainText('sr0 = v0_i * 4');
  await expect(facts('L0')).toContainText('t0 = sr0 < 40');
  await expect(code('测试替换').getByRole('listitem').nth(4)).toContainText('t0 = sr0 < 40');
  await expect(code('测试替换').getByRole('listitem').nth(4)).toContainText('新');

  // Nothing reads i after the loop, so no exit value is needed.
  await next.click();
  await expect(status).toHaveText('出口值替换');
  await expect(here).toContainText('循环之后不再读 v0_i，不用补出口值。');
  await expect(facts('L0')).toContainText('更新 10 次后是 10；循环之后不再读');

  // Liveness keeps the update: it feeds only itself.
  await next.click();
  await expect(status).toHaveText('只按活跃性删');
  await expect(here).toContainText('这一版删掉 0 条。v0_i 的更新留下了');
  await expect(code('只按活跃性删').locator('code').nth(9)).toHaveText('t3 = v0_i + 1');
  await expect(code('只按活跃性删').getByRole('listitem').filter({ hasText: '活着：v0_i' }).first()).toBeVisible();

  // Marking from the roots never reaches the update of i.
  await next.click();
  await expect(status).toHaveText('积极的无用代码删除');
  await expect(page.getByRole('region', { name: '从起点出发的标记' }).getByRole('heading', { level: 3 })).toHaveText('从起点出发的标记：6 条起点，2 条删掉');
  await expect(here).toContainText('6 条起点，一共标记了 13 条，没标记的 2 条全部删掉。');
  await expect(marks.getByRole('listitem').filter({ hasText: 'print v1_s' })).toContainText('一定有用的起点');
  await expect(marks.getByRole('listitem').filter({ hasText: 'sr0 = sr0 + 4' })).toContainText('标记到');
  await expect(marks.getByRole('listitem').filter({ hasText: 't3 = v0_i + 1' })).toContainText('没标记，删掉');
  await expect(marks.getByRole('listitem').filter({ hasText: 'v0_i = t3' })).toContainText('没标记，删掉');

  // The eliminated version, then the deliberately wrong one that happens to be right here.
  await next.click();
  await expect(status).toHaveText('归纳变量消除');
  await expect(here).toContainText('执行的字节码从 280 条（强度削减）变成 220 条，加减从 30 次变成 20 次；循环里同时活着的变量最多 3 个（强度削减 4 个）。');
  await expect(code('归纳变量消除').locator('code')).toHaveText([
    'v0_i = 0', 'v1_s = 0', 'sr0 = v0_i * 4', 'L0:', 't0 = sr0 < 40', 'ifFalse t0 goto L1', 't1 = sr0',
    't2 = v1_s + t1', 'v1_s = t2', 'sr0 = sr0 + 4', 'goto L0', 'L1:', 'print v1_s',
  ]);
  await expect(page.getByRole('region', { name: '这一版的代码' })).toContainText('强度削减那一版里、这一版没有的指令：t0 = v0_i < 10；t3 = v0_i + 1；v0_i = t3');
  await next.click();
  await expect(status).toHaveText('不看乘数正负');
  await expect(here).toContainText('这个程序里乘数都是正数，照抄碰巧是对的');

  // The comparison, and the code of each version picked with the keyboard.
  await next.click();
  await expect(status).toHaveText('执行与核对');
  const compare = page.getByLabel('六个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '原始代码', '强度削减', '测试替换', '只按活跃性删', '归纳变量消除', '不看乘数正负']);
  await expect(row('执行的字节码')).toHaveText(['执行的字节码', '256', '280', '280', '280', '220', '220']);
  await expect(row('加减')).toHaveText(['加减', '20', '30', '30', '30', '20', '20']);
  await expect(row('乘除')).toHaveText(['乘除', '10', '1', '1', '1', '1', '1']);
  await expect(row('循环里同时活着最多')).toHaveText(['循环里同时活着最多', '3', '4', '4', '4', '3', '3']);
  await expect(row('与原始代码对照')).toHaveText(['与原始代码对照', '—', '一致', '一致', '一致', '一致', '一致']);
  const result = page.getByRole('region', { name: '六个版本的对照', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('各版本的输出与报错一致');
  const shown = page.getByRole('combobox', { name: '查看哪一版的代码', exact: true });
  await expect(shown).toHaveValue('adce');
  await shown.focus();
  await page.keyboard.press('ArrowUp');
  await expect(shown).toHaveValue('liveness');
  await expect(code('只按活跃性删').locator('code').nth(10)).toHaveText('v0_i = t3');

  // A negative factor turns the comparison around; copying it skips the loop.
  await picker.selectOption('ive-negative');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('乘数是负数，两边同乘 -3 不等号要反过来：v0_i < 10 与 sr0 > -30 同真同假。');
  await expect(facts('L0')).toContainText('t1 = sr0 > -30');
  await page.keyboard.press('End');
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('有版本与原始代码不一致');
  await expect(row('输出（最后 30 项）')).toHaveText(['输出（最后 30 项）', '-60', '-60', '-60', '-60', '-60', '0']);
  await expect(row('与原始代码对照')).toHaveText(['与原始代码对照', '—', '一致', '一致', '一致', '一致', '不一致']);
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('不看乘数正负');
  await expect(here).toContainText('乘数是负数的检查变成了 t1 = sr0 < -30，执行结果与原始代码不同（原始代码：输出了 -60；这一版：输出了 0）。');

  // i is read after the loop: the exit value is -2, the first value that fails i > 0.
  await picker.selectOption('ive-after');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('出口值替换');
  await expect(here).toContainText('v0_i 从 10 开始，每次更新 -3，更新 4 次以后第一次让条件不成立，值是 -2');
  await expect(facts('L0')).toContainText('更新 4 次后是 -2；循环之后还读，补上出口值');
  await page.keyboard.press('ArrowRight');
  await expect(code('只按活跃性删').getByRole('listitem').filter({ hasText: 'v0_i = -2' })).toContainText('新');
  await page.keyboard.press('End');
  await expect(row('执行的字节码')).toHaveText(['执行的字节码', '114', '126', '126', '128', '104', '104']);
  await expect(row('输出（最后 30 项）')).toHaveText(['输出（最后 30 项）', '110, -2', '110, -2', '110, -2', '110, -2', '110, -2', '110, -2']);

  // print(i) inside the loop keeps the update.
  await picker.selectOption('ive-used');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('v0_i 在循环里还有别的用处：print v0_i。');
  await expect(facts('L0')).toContainText('print v0_i');
  await page.keyboard.press('End');
  await expect(row('执行的字节码')).toHaveText(['执行的字节码', '146', '160', '160', '160', '160', '160']);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(here).toContainText('这个程序里没有归纳变量被整个删掉。');

  // Both counters of a nested loop go.
  await picker.selectOption('ive-nested');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的字节码')).toHaveText(['执行的字节码', '472', '500', '500', '500', '410', '410']);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(here).toContainText('v1_i、v2_j 的更新被删掉了');

  // Without a multiplication there is no holder variable to test.
  await picker.selectOption('ive-counter');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('循环 L0 的检查用 v0_i，可强度削减没有给 v0_i 乘常数的结果开保存变量');

  // An edited program: step -5 gives the exit value 0 after 2 updates.
  await picker.selectOption('ive-after');
  const after = await editor.inputValue();
  await editor.fill(after.replace('i = i - 3;', 'i = i - 5;'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('更新 2 次以后第一次让条件不成立，值是 0');
  await page.keyboard.press('End');
  await expect(row('输出（最后 30 项）')).toHaveText(['输出（最后 30 项）', '75, 0', '75, 0', '75, 0', '75, 0', '75, 0', '75, 0']);

  // A program without loops.
  await editor.fill('int a = 1;\nprint(a);');
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(here).toContainText('程序里没有 while 循环，没有归纳变量可以消除。');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('程序里没有 while 循环，没有归纳变量要删。');

  // Narrow screen and keyboard only.
  await picker.selectOption('ive-intro');
  await page.setViewportSize({ width: 320, height: 740 });
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(facts('L0')).toContainText('t0 = sr0 < 40');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('积极的无用代码删除');
  await expect(marks.getByRole('listitem').filter({ hasText: 'v0_i = t3' })).toContainText('没标记，删掉');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('执行的字节码')).toHaveText(['执行的字节码', '256', '280', '280', '280', '220', '220']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 53 follows lab 25 on the backend route, opens with the counting i and cites lecture 07, GCC and LLVM', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 53 归纳变量消除' }).click();
  await expect(page).toHaveURL(/lab=ivelim/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ive-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-07');
  await expect(page.locator('.reading-source')).toContainText('tree-ssa-loop-ivopts.cc');
  await expect(page.locator('.reading-source')).toContainText('ADCE.cpp');
  await expect(page.getByLabel('阅读衔接')).toContainText('25 强度削减与循环倒置');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 下一轮的更新要读 i，回到循环头时 i 总是活着', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
