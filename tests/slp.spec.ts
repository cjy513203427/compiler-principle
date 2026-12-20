import { expect, test } from '@playwright/test';

test('SLP vectorization: six versions, trees per group, a swapped addition, extracts and a memory dependence', async ({ page }) => {
  await page.goto('/?lab=slp');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('没有循环，几条做同样事情的语句能合成一条向量指令吗？合了一定更快吗？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('slp-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('直线代码与向量宽度', { exact: true });

  // The program, its seeds and the six versions.
  await expect(status).toHaveText('程序与种子');
  await expect(counts).toHaveText('26 条标量指令 · 1 串种子 · 向量宽度 4');
  await expect(here).toContainText('程序先降低成 26 条标量指令：读数组 12 条、运算 7 条、写数组 6 条、print 1 条；常数直接写在指令里，不另算。');
  await expect(here).toContainText('这里有 1 串：a[0 .. 5]（第 5、6、7、8、9、10 行）。');
  const versions = page.getByLabel('六个版本怎样向量化，可横向滚动');
  await expect(versions.locator('tbody tr td:first-child')).toHaveText(['只用标量', '只试整组', '也试更窄的组', '再调换操作数', '不看代价', '不检查内存依赖']);
  await expect(versions.locator('tbody tr').nth(2).locator('td')).toHaveText(['也试更窄的组', '4、2', '—', '小于 0 才向量化', '检查', '正确']);
  await expect(versions.locator('tbody tr').nth(5).locator('td')).toHaveText(['不检查内存依赖', '4、2', '调换', '小于 0 才向量化', '不检查', '故意做错']);

  // Groups of four: the swapped addition forces both operands to be gathered.
  await next.click();
  await expect(status).toHaveText('只试整组 · 建树');
  const group = page.getByRole('combobox', { name: /^这一版试的 \d+ 组写$/ });
  await expect(group.locator('option')).toHaveText(['第 1 组：a[0 .. 3]，代价 +2，不划算', '第 2 组：a[1 .. 4]，代价 +1，不划算', '第 3 组：a[2 .. 5]，代价 +1，不划算']);
  const decision = page.locator('.slp-decision');
  await expect(decision).toHaveText('代价 +2 ≥ 0，不划算，保留标量。');
  const tree = (range: string) => page.getByLabel(`${range} 的树，可横向滚动`).locator('tbody tr');
  await expect(tree('a[0 .. 3]').nth(2).locator('td')).toHaveText(['3', '拼起来（4 条）', 'b[0]', 'b[1]', 'c[2]', 'b[3]', '+4', '读的不是同一个数组']);
  await expect(tree('a[0 .. 3]').last().locator('td').nth(-2)).toHaveText('+2');
  // The next group, picked with the keyboard, mixes + and *.
  await group.focus();
  await page.keyboard.press('ArrowDown');
  await expect(group).toHaveValue('1');
  await expect(tree('a[1 .. 4]').nth(1).locator('td').last()).toHaveText('运算不同：+ + + *');
  await expect(page.locator('.slp-source .code-row.current')).toHaveCount(4);

  // Narrower groups start at the first group of two that pays off.
  await next.click();
  await next.click();
  await expect(status).toHaveText('也试更窄的组 · 建树');
  await expect(group).toHaveValue('3');
  await expect(decision).toHaveText('代价 −4 < 0，向量化。');
  await next.click();
  await expect(status).toHaveText('也试更窄的组 · 代码');
  await expect(here).toContainText('也试更窄的组的代码一共执行 20 条指令：标量 12 条，向量 7 条，拼起来、广播和常数向量 1 条，从向量里取出 0 条。比标量执行少 6 条，和代价模型算的一样。');

  // Swapping the operands of lane 2 lines all four lanes up.
  await next.click();
  await expect(status).toHaveText('再调换操作数 · 建树');
  await expect(decision).toHaveText('代价 −12 < 0，向量化。');
  await expect(tree('a[0 .. 3]').nth(1).locator('td').nth(4)).toHaveText('c[2] + b[2]（两边换过）');
  await expect(tree('a[0 .. 3]').nth(2).locator('td').nth(1)).toHaveText('向量读 b[0 .. 3]');
  await expect(page.locator('.slp-source .code-row', { hasText: 'a[2] = c[2] + b[2];' })).toContainText('这一版：向量写 a[0 .. 3]');
  await next.click();
  await expect(status).toHaveText('再调换操作数 · 代码');
  const vectorCode = page.getByRole('list', { name: '再调换操作数的代码', exact: true });
  await expect(vectorCode.locator('code')).toHaveText([
    'v1 = vload b[0 .. 3]', 'v2 = vload c[0 .. 3]', 'v3 = v1 + v2', 'vstore a[0 .. 3], v3',
    'v4 = vload b[4 .. 5]', 'v5 = splat 2', 'v6 = v4 * v5', 'vstore a[4 .. 5], v6',
    't1 = load a[0]', 't2 = load a[5]', 't3 = t1 + t2', 'print t3',
  ]);

  // The comparison.
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  const compare = page.getByLabel('六个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '26', '26', '20', '12', '12', '12']);
  await expect(row('向量化的组')).toHaveText(['向量化的组', '—', '—', 'a[0 .. 1]、a[4 .. 5]', 'a[0 .. 3]、a[4 .. 5]', 'a[0 .. 3]、a[4 .. 5]', 'a[0 .. 3]、a[4 .. 5]']);
  await expect(row('与标量执行对照')).toHaveText(['与标量执行对照', '—', '一致', '一致', '一致', '一致', '一致']);
  const result = page.getByRole('region', { name: '六个版本的对照', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('各个版本的输出和数组都与标量执行一致');

  // Gathering c costs 4 but still pays; ignoring the cost vectorizes the group that does not.
  await picker.selectOption('slp-gather');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '36', '31', '31', '31', '33', '31']);
  await expect(row('代价模型算出省下')).toHaveText(['代价模型算出省下', '—', '5', '5', '5', '3', '5']);

  // x and y are needed by print: extracting them eats the savings, until the print goes.
  await picker.selectOption('slp-extract');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('只试整组 · 建树');
  // The replay opens on the group this version vectorizes; the one before it did not pay off.
  await expect(group).toHaveValue('1');
  await expect(decision).toHaveText('代价 −2 < 0，向量化。');
  await group.focus();
  await page.keyboard.press('ArrowUp');
  await expect(decision).toHaveText('代价 0 ≥ 0，不划算，保留标量。');
  await expect(page.locator('.slp-extracts li')).toHaveText(['x（#3 的通道 0），给第 11 行的 x * y 用', 'y（#3 的通道 1），给第 11 行的 x * y 用']);
  const extract = await editor.inputValue();
  await editor.fill(extract.replace('\nprint(x * y);', ''));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '12', '8', '8', '8', '8', '8']);

  // Line 8 reads a[0] and writes b[1] between the two stores: they cannot go together.
  await picker.selectOption('slp-memory');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('再调换操作数 · 建树');
  await expect(group.locator('option')).toHaveText(['第 1 组：c[0 .. 1]，代价 −2，向量化', '第 2 组：a[0 .. 1]，不能放在一起执行']);
  await group.focus();
  await page.keyboard.press('ArrowDown');
  await expect(decision).toHaveText('这几条写不能放在一起执行：第 7 行写 a[0] → 第 8 行读 a[0] → 第 8 行的 a[0] * 2 → 第 8 行写 b[1] → 第 9 行读 b[1] → 第 9 行的 b[1] + 1 → 第 9 行写 a[1]');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('正确的版本与标量执行一致；故意做错的版本算错了');
  await expect(row('输出')).toHaveText(['输出', '11', '11', '11', '11', '11', '7']);
  await expect(row('与标量执行对照')).toHaveText(['与标量执行对照', '—', '一致', '一致', '一致', '一致', '不一致']);
  await expect(here).toContainText('不检查内存依赖的一版把不能放在一起的指令放在了一起，算错了：输出的第 1 个数：标量执行是 11，这一版是 7。');

  // A wider vector turns the unrolled loop into one group.
  await picker.selectOption('slp-unrolled');
  const unrolled = await editor.inputValue();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '45', '17', '17', '17', '17', '17']);
  await editor.fill(unrolled.replace('width=4', 'width=8'));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('45 条标量指令 · 1 串种子 · 向量宽度 8');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '45', '11', '11', '11', '11', '11']);

  // Errors say what could not be read.
  await editor.fill(unrolled.replace('width=4', 'width=3'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('width 只能是 2 / 4 / 8。');
  await editor.fill('int a[2];\na[i] = 1;');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('下标只能写整数，例如 a[2]。');

  // Narrow screen and keyboard only.
  await picker.selectOption('slp-intro');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('再调换操作数 · 建树');
  await expect(decision).toHaveText('代价 −12 < 0，向量化。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '26', '26', '20', '12', '12', '12']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 51 follows lab 38 on the backend route, opens with the swapped addition and cites lecture 07 and LLVM', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 51 SLP 向量化' }).click();
  await expect(page).toHaveURL(/lab=slp/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('slp-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('SLPVectorizer.cpp');
  await expect(page.getByLabel('阅读衔接')).toContainText('38 循环向量化');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A −8：向量写、向量加法、向量读各省 3 条，常数 1 要广播，多 1 条', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
