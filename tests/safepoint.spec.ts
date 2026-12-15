import { expect, test } from '@playwright/test';

test('safepoints and stack maps: a derived pointer moved with its base, polls, live maps and a version that stops anywhere', async ({ page }) => {
  await page.goto('/?lab=safepoint');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('搬动对象的收集器要把程序里的旧地址全部改掉。它怎么知道哪些位置放着地址？又该在哪里停下？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('sp-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const card = page.getByRole('region', { name: '这一版的安全点', exact: true });
  const roots = page.getByLabel('每一帧的栈图，可横向滚动');
  const chips = (n: number) => page.getByRole('list', { name: `第 ${n} 行的安全点`, exact: true }).getByRole('listitem');
  const same = '一致：输出相同，没有用到旧地址';

  // Lowering: p.next's address is computed before the new on the right, so it lives across a safepoint.
  await expect(status).toHaveText('降低以后的指令');
  await expect(counts).toHaveText('1 个函数 · 堆的一半 192 字节 · 最长等待 89 → 10 条指令');
  await expect(here).toContainText('共 51 条指令、5 个派生指针。其中 1 个在用完之前要经过安全点');
  const main = page.getByLabel('main 的指令，可横向滚动');
  await expect(main.locator('tbody tr').nth(16).locator('td')).toHaveText(['16', '13', 't11 = p + 24', '', '', '']);
  await expect(main.locator('tbody tr').nth(21).locator('td')).toHaveText([
    '21', '13', 't16 = new Node(t14, t15)', '申请对象 new Node(i + junk.v, …', 'head、p、junk、t11（&p.next，基址 p）', 'head、p、t11（&p.next，基址 p）',
  ]);
  await expect(main.locator('tbody tr').nth(29).locator('td')).toHaveText(['29', '11', 'poll', '回边轮询', 'head、p', 'head、p']);

  // Only allocations: requests from the other thread wait for the next new.
  await next.click();
  await expect(status).toHaveText('版本 · 只在申请对象处停');
  await expect(card.locator('dd')).toHaveText([
    '3 处：3 处申请对象，0 处轮询',
    '3 张（含 0 个调用点），一共 6 项',
    '3 次：堆满 1 次，别的线程请求 2 次',
    '最长 89 条指令（到程序结束也没停下），轮询检查 0 次',
    '搬动 11 次对象，回收 3 个，改了 10 个位置（字段地址 2 个）',
    '输出 1010 · main 返回 0',
    same,
  ]);
  await expect(chips(13)).toHaveText(['申请对象 new Node(i + junk.v, …栈图：head、p、junk、t11（&p.next，基址 p）']);
  await expect(chips(11)).toHaveCount(0);
  await next.click();
  await expect(status).toHaveText('版本 · 回边和函数入口轮询');
  await expect(here).toContainText('新增 3 处轮询，运行时检查了 10 次。最长等待从 89 条指令降到 10 条。');
  await expect(chips(11)).toHaveText(['回边轮询栈图：head、p']);
  await next.click();
  await expect(status).toHaveText('版本 · 栈图只记活着的引用');
  await expect(here).toContainText('栈图从 10 项减到 8 项。');
  await expect(chips(20)).toHaveText(['回边轮询栈图：p']);

  // Collection 2 stops at the new: t11 is recomputed from p's new address.
  await next.click();
  await next.click();
  await expect(status).toHaveText('栈图只记活着的引用 · 第 2 次收集');
  await expect(here).toContainText('停在第 13 行申请对象 new Node(i + junk.v, …。搬走 3 个对象，回收 2 个，按栈图改了 3 个位置。其中 1 个是字段地址');
  await expect(roots.locator('thead th')).toHaveText(['帧', '停在', '位置', '收集前', '收集后']);
  await expect(roots.locator('tbody tr').nth(1).locator('td')).toHaveText(['', '', 'p', '@2096', '@1032']);
  await expect(roots.locator('tr.sp-derived td')).toHaveText(['', '', 't11 = &p.next', '@2120', '@1056']);
  await expect(page.getByRole('list', { name: '搬走的对象' }).getByRole('listitem')).toHaveText([
    'Node#1 @2000 → @1000', 'Node#5 @2096 → @1032', 'Node#3 @2032 → @1064',
  ]);
  await expect(page.getByText('回收：Node#4、Node#6')).toBeVisible();

  // Stopping anywhere: the collector only knows the variables in scope, so t11 keeps the old address.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('随时停下 · 第 2 次收集');
  await expect(roots.locator('tbody tr').first().locator('td')).toHaveText(['main', '第 13 行的指令中间（不是安全点）', 'head', '@2000', '@1000']);
  await expect(roots.locator('tr.sp-missed td')).toHaveText(['', '', 't11 = &p.next', '@2120', '没改：收集器不知道']);
  await expect(here).toContainText('1 个临时值或字段地址里也放着地址，收集器不知道，没有改。');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('随时停下 · 第 13 行');
  await expect(here).toContainText('第 13 行：t11 = &p.next 还是旧地址 @2120，可 Node#5 早已搬走（现在在 @1032），这里没有跟着改。');
  await expect(page.getByRole('region', { name: '这时的堆', exact: true })).toContainText('堆的这一半已用 160 字节。');

  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('五个版本对照');
  const compare = page.getByLabel('五个版本的安全点与收集，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['版本', '可以停的地方', '栈图项数', '轮询检查', '收集', '搬动对象', '最长等待', '判定']);
  await expect(row('只在申请对象处停')).toHaveText(['只在申请对象处停', '3', '6', '0', '3', '11', '89', same]);
  await expect(row('回边和函数入口轮询')).toHaveText(['回边和函数入口轮询', '6', '10', '10', '6', '26', '10', same]);
  await expect(row('栈图只记活着的引用')).toHaveText(['栈图只记活着的引用', '6', '8', '10', '5', '14', '10', same]);
  await expect(row('隔几轮才轮询')).toHaveText(['隔几轮才轮询', '6', '8', '1', '2', '5', '89', same]);
  await expect(row('随时停下')).toHaveText(['随时停下', '每条指令', '6', '0', '2', '6', '0', '出错：用到了没跟着改的旧地址']);
  await expect(compare.locator('tr.sp-bad td:first-child')).toHaveText(['随时停下']);
  await expect(page.getByRole('region', { name: '五个版本对照', exact: true })).toContainText('从不收集、堆不限大小执行一遍：输出 1010 · main 返回 0');
  await expect(here).toContainText('最长等待依次是 89、10、10、89 条指令；轮询检查依次是 0、10、10、1 次。');

  // The challenge: once the new result is kept in a variable first, no field address crosses a safepoint.
  const editor = page.getByLabel('对象程序代码', { exact: true });
  const code = await editor.inputValue();
  await editor.fill(code.replace('    p.next = new Node(i + junk.v, null);', '    Node fresh = new Node(i + junk.v, null);\n    p.next = fresh;'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(status).toHaveText('降低以后的指令');
  await expect(here).toContainText('这段程序里的派生指针都是算出来马上就用，中间不经过安全点。');

  // A loop without allocation: the other thread waits 2310 instructions until polls are added.
  await picker.selectOption('sp-loop');
  await expect(counts).toHaveText('1 个函数 · 堆的一半 256 字节 · 最长等待 2310 → 10 条指令');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('只在申请对象处停')).toHaveText(['只在申请对象处停', '2', '1', '0', '1', '1', '2310', same]);
  await expect(row('回边和函数入口轮询').nth(3)).toHaveText('201');
  await expect(row('隔几轮才轮询').nth(3)).toHaveText('26');
  await expect(row('隔几轮才轮询').nth(6)).toHaveText('94');
  await expect(row('隔几轮才轮询').last()).toHaveText(same);

  // Directive errors name the item they could not read.
  await editor.fill(code.replace('// heap size=192 every=30 poll=8', '// heap size=192 every=30 pol=8'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('堆的设置写成 // heap size=256 every=40 poll=8，看不懂「pol=8」。');

  // Narrow screen and keyboard only: four frames, each with its own stack map.
  await picker.selectOption('sp-frames');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('栈图只记活着的引用 · 第 1 次收集');
  await expect(roots.locator('tbody tr td:first-child')).toHaveText(['main', 'walk', 'walk', 'walk', '']);
  await expect(roots.locator('tbody tr').first().locator('td')).toHaveText(['main', '调用 walk(new Node(100, nu…', '栈图里没有放着地址的位置']);
  await expect(roots.locator('tbody tr').nth(1).locator('td')).toHaveText(['walk', '调用 walk(mine, n - 1)', 'mine', '@1064', '@2000']);
  await expect(roots.locator('tbody tr').nth(3).locator('td')).toHaveText(['walk', '第 13 行申请对象 new Pair(new Node(7, …', 't5 = new Node(7, null)', '@1128', '@2064']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Home');
  await expect(status).toHaveText('降低以后的指令');
  await expect(page.getByLabel('walk 的指令，可横向滚动').locator('tbody tr').nth(27).locator('td')).toHaveText([
    '27', '17', 't23 = walk(mine, t22)', '调用 walk(mine, n - 1)', 'keep、mine', 'mine',
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 45 follows lab 35 on the backend route, opens with the book example and cites lecture 32', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 45 安全点与栈图' }).click();
  await expect(page).toHaveURL(/lab=safepoint/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('sp-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 32 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-14');
  await expect(page.locator('.reading-source')).toContainText('Statepoints');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 这个 new 的栈图要记下 t11 和它的基址 p，收集器按 p 的新地址加 24 重新算出 t11', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
