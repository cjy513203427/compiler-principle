import { expect, test } from '@playwright/test';

test('lazy code motion: anticipation, hoisting, earliest and latest placement, lab 26 and the wrong speculation', async ({ page }) => {
  await page.goto('/?lab=lcm');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一个计算可以挪到哪里？挪得越早越好吗？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('lcm-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.lcm-status strong');
  const counts = page.locator('.lcm-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('源程序代码');
  const pick = page.getByRole('combobox', { name: '表达式', exact: true });
  const facts = (text: string) => page.getByLabel(`${text} 在每条指令之前的事实，可横向滚动`).locator('tbody tr');
  const code = (name: string) => page.getByRole('list', { name: `“${name}”这一版的代码`, exact: true });

  // The program: 20 instructions, a * b computed twice on the then path.
  await expect(status).toHaveText('原始代码');
  await expect(counts).toHaveText('20 条指令 · 5 个表达式 · 原始代码执行 6 次运算');
  await expect(here).toContainText('原始三地址代码 20 条，其中 6 条二元运算，按字面是 5 个不同的表达式，1 个不止算一处，3 个可能报错（算术溢出或除零）。');
  await expect(code('原始').locator('code').nth(15)).toHaveText('t3 = v0_a * v1_b');

  // Anticipated: from the first if on, every path computes a * b; after the last computation nothing does.
  await next.click();
  await expect(status).toHaveText('预期与可用');
  await expect(pick).toHaveValue('2');
  await expect(pick.locator('option')).toHaveText(['v0_a < v1_b（1 处）', 'v1_b < 5（1 处）', 'v0_a * v1_b（2 处，可能报错）', 'v2_x + v3_y（1 处，可能报错）', 't4 + v6_z（1 处，可能报错）']);
  await expect(here).toContainText('下拉框先选了 v0_a * v1_b：它在 14 条指令之前是预期的。');
  await expect(page.getByLabel('v0_a * v1_b 在每条指令之前的事实，可横向滚动').locator('thead th')).toHaveText(['行', '指令', '预期']);
  await expect(facts('v0_a * v1_b').nth(1).locator('td')).toHaveText(['1', 'v1_b = 7', '—']);
  await expect(facts('v0_a * v1_b').nth(8).locator('td')).toHaveText(['8', 'ifFalse v4_p goto L0', '是']);
  await expect(facts('v0_a * v1_b').nth(16).locator('td')).toHaveText(['16', 'v6_z = t3', '—']);

  // Code hoisting puts a * b before the first branch and turns both computations into copies.
  await next.click();
  await expect(status).toHaveText('代码提升');
  await expect(page.getByRole('region', { name: '这一版的代码' }).getByRole('heading', { level: 3 })).toHaveText('“代码提升”这一版：执行 5 次运算，代码里写着 5 条运算');
  await expect(page.locator('.lcm-hoists li')).toHaveText(['v0_a * v1_b 提到第 9 行的分支之前，存进 h0；第 10、16 行改成复制。']);
  await expect(code('代码提升').getByRole('listitem').nth(8)).toContainText('h0 = v0_a * v1_b');
  await expect(code('代码提升').getByRole('listitem').nth(8)).toContainText('新算');
  await expect(code('代码提升').getByRole('listitem').nth(8)).toContainText('活着：h0');

  // Available, then the earliest edge: right after b gets its value.
  await next.click();
  await expect(here).toContainText('v0_a * v1_b 在 5 条指令之前是可用的。');
  await expect(facts('v0_a * v1_b').nth(10).locator('td')).toHaveText(['10', 'v2_x = t2', '是', '是']);
  await next.click();
  await expect(status).toHaveText('最早放置');
  await expect(facts('v0_a * v1_b').nth(2).locator('td')).toHaveText(['2', 'v2_x = 0', '是', '—', '从第 1 行落下']);
  await next.click();
  await expect(here).toContainText('最早放置的代码执行了 5 次运算（原始 6 次）。新变量一共活了 27 条指令');
  await expect(code('最早放置').getByRole('listitem').nth(4)).toContainText('h2 = v0_a * v1_b');
  await expect(code('最早放置').getByRole('listitem').nth(4)).toContainText('活着：h0, h1, h2');

  // Postponable: pushed down to the then computation and the critical edge from the first ifFalse.
  await next.click();
  await expect(status).toHaveText('最晚放置');
  await expect(page.getByLabel('v0_a * v1_b 在每条指令之前的事实，可横向滚动').locator('thead th')).toHaveText(['行', '指令', '预期', '可用', '最早插在这条之前', '可推迟', '最晚插在这条之前', '这一处计算']);
  await expect(facts('v0_a * v1_b').nth(9).locator('td')).toHaveText(['9', 't2 = v0_a * v1_b', '是', '—', '', '是', '', '留在原地，存进新变量']);
  await expect(facts('v0_a * v1_b').nth(11).locator('td')).toHaveText(['11', 'L0:', '是', '—', '', '—', '从第 8 行跳来，新建一块', '']);
  await expect(facts('v0_a * v1_b').nth(15).locator('td').last()).toHaveText('改成复制');
  await next.click();
  await expect(here).toContainText('新变量只活了 9 条指令（最早放置 27 条）。有 1 个插入点在关键边上，各新建了一个块。');
  await expect(code('最晚放置').locator('code')).toHaveText([
    'v0_a = 6', 'v1_b = 7', 'v2_x = 0', 'v3_y = 0', 't0 = v0_a < v1_b', 'v4_p = t0', 't1 = v1_b < 5', 'v5_q = t1',
    'ifFalse v4_p goto Lm0', 'h0 = v0_a * v1_b', 't2 = h0', 'v2_x = t2', 'goto L0', 'Lm0:', 'h0 = v0_a * v1_b', 'L0:',
    'ifFalse v5_q goto L1', 'v3_y = v1_b', 'L1:', 't3 = h0', 'v6_z = t3', 't4 = v2_x + v3_y', 't5 = t4 + v6_z', 'print t5',
  ]);
  await expect(code('最晚放置').getByRole('listitem').nth(9)).toContainText('留下，存进新变量');
  await expect(code('最晚放置').getByRole('listitem').nth(12)).toContainText('跳过新块');
  await expect(code('最晚放置').getByRole('listitem').nth(13)).toContainText('新块');

  // Lab 26 finds nothing to insert; the deliberately wrong version is harmless here.
  await next.click();
  await expect(status).toHaveText('合流处补算（实验 26）');
  await expect(here).toContainText('执行 6 次运算，比最晚放置多 1 次。');
  await next.click();
  await expect(status).toHaveText('一边要算就提前');
  await expect(here).toContainText('这个程序里提前的计算分支两边都要算，和代码提升一样，没有做错。');

  // The comparison, and the code of each version picked with the keyboard.
  await next.click();
  await expect(status).toHaveText('执行与核对');
  const compare = page.getByLabel('六个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '原始', '代码提升', '合流处补算（实验 26）', '最早放置', '最晚放置', '一边要算就提前']);
  await expect(row('执行的运算')).toHaveText(['执行的运算', '6', '5', '6', '5', '5', '5']);
  await expect(row('代码里写着的运算')).toHaveText(['代码里写着的运算', '6', '5', '6', '5', '6', '5']);
  await expect(row('新变量活的指令数')).toHaveText(['新变量活的指令数', '0', '8', '0', '27', '9', '8']);
  await expect(row('与原始代码对照')).toHaveText(['与原始代码对照', '—', '一致', '一致', '一致', '一致', '一致']);
  const result = page.getByRole('region', { name: '六个版本的对照', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('各版本的输出与报错一致');
  const shown = page.getByRole('combobox', { name: '查看哪一版的代码', exact: true });
  await expect(shown).toHaveValue('lazy');
  await shown.focus();
  await page.keyboard.press('ArrowUp');
  await expect(shown).toHaveValue('busy');
  await expect(code('最早放置').locator('code').nth(2)).toHaveText('h0 = v0_a < v1_b');

  // Moving a / d before the if divides by zero: it is not anticipated there.
  await picker.selectOption('lcm-guard');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(pick).toHaveValue('0');
  await pick.focus();
  await page.keyboard.press('ArrowDown');
  await expect(pick).toHaveValue('1');
  await expect(facts('v0_a / v1_d').nth(5).locator('td')).toHaveText(['5', 'ifFalse v3_ok goto L0', '—']);
  await expect(facts('v0_a / v1_d').nth(6).locator('td')).toHaveText(['6', 't1 = v0_a / v1_d', '是']);
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('一边要算就提前');
  await expect(page.locator('.lcm-hoists li.lcm-lacking')).toHaveText('v0_a / v1_d 提到第 6 行的分支之前，存进 h0；第 7 行改成复制。分支后有 1 条路本来不算它。');
  await expect(here).toContainText('执行结果与原始代码不同（原始代码：输出了 0；这一版：什么也没输出，然后报错“整数除法的除数不能为 0。”）。');
  await page.keyboard.press('End');
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('有版本与原始代码不一致');
  await expect(row('停止状态')).toHaveText(['停止状态', '正常结束', '正常结束', '正常结束', '正常结束', '正常结束', '整数除法的除数不能为 0。']);
  await expect(row('与原始代码对照')).toHaveText(['与原始代码对照', '—', '一致', '一致', '一致', '一致', '不一致']);

  // a < b may cross print(1); a * b, which overflows, may not.
  await picker.selectOption('lcm-print');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(pick).toHaveValue('2');
  await expect(facts('v0_a < v1_b').nth(12).locator('td')).toHaveText(['12', 'print 1', '是']);
  await pick.selectOption('1');
  await expect(facts('v0_a * v1_b').nth(12).locator('td')).toHaveText(['12', 'print 1', '—']);
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(here).toContainText('（原始代码：输出了 1、false，然后报错“计算结果超出安全整数范围。”；这一版：什么也没输出，然后报错“计算结果超出安全整数范围。”）。');

  // The loop invariant moves before the loop only while the path that skips the loop computes it too.
  await picker.selectOption('lcm-loop');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的运算')).toHaveText(['执行的运算', '15', '15', '15', '12', '12', '15']);
  const loop = await editor.inputValue();
  await editor.fill(loop.replace('print(s + a * b);', 'print(s);'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('执行的运算')).toHaveText(['执行的运算', '13', '13', '13', '13', '13', '14']);

  // Computing comparisons early keeps two more variables live through the loop.
  await picker.selectOption('lcm-lifetime');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('同时活着最多')).toHaveText(['同时活着最多', '5', '5', '5', '7', '5', '8']);
  await expect(row('新变量活的指令数')).toHaveText(['新变量活的指令数', '0', '0', '0', '39', '0', '20']);

  // A program without binary operations has nothing to move.
  await editor.fill('int a = 1;\nprint(a);');
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('这个程序里没有二元运算，没有可以挪动的计算。');
  await expect(page.getByRole('region', { name: '逐条指令的事实' })).toContainText('这个程序里没有二元运算。');

  // Narrow screen and keyboard only.
  await picker.selectOption('lcm-intro');
  await page.setViewportSize({ width: 320, height: 740 });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 6; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('最晚放置');
  await expect(facts('v0_a * v1_b').nth(11).locator('td').nth(6)).toHaveText('从第 8 行跳来，新建一块');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(code('最晚放置').getByRole('listitem').nth(13)).toContainText('新块');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('执行的运算')).toHaveText(['执行的运算', '6', '5', '6', '5', '5', '5']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 52 follows lab 26 on the backend route, opens with the repeat behind an if and cites lecture 07 and GCC', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 52 代码提升与懒惰代码移动' }).click();
  await expect(page).toHaveURL(/lab=lcm/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('lcm-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-08');
  await expect(page.locator('.reading-source')).toContainText('lcm.cc');
  await expect(page.getByLabel('阅读衔接')).toContainText('26 部分冗余消除与全局值编号');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 新变量从算出来到用完的距离更短，占着寄存器的时间更少', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
