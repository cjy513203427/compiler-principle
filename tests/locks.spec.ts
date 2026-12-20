import { expect, test } from '@playwright/test';

test('lock elimination: six versions, locks on parameters, a lost update, nesting and coarsening', async ({ page }) => {
  await page.goto('/?lab=locks');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一个对象只有一个线程拿得到，给它加锁还有用吗？哪些锁可以放心去掉？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('locks-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const blocks = page.getByLabel('每个 synchronized 块在六个版本里的处理，可横向滚动');
  const blockRow = (text: string) => blocks.locator('tbody tr', { hasText: `synchronized (${text})` }).locator('td');

  // The blocks and what each version will do with them.
  await expect(status).toHaveText('synchronized 块');
  await expect(counts).toHaveText('3 个 synchronized 块 · 2 个线程 · 每个线程连续执行 3 条指令');
  await expect(here).toContainText('照写加锁的执行进出 synchronized 块 18 次，加锁、解锁一共 36 次原子操作，线程等锁 2 次，输出 406, 8, 6。');
  const versions = page.getByLabel('六个版本怎样决定去掉哪些锁，可横向滚动');
  await expect(versions.locator('tbody tr td:first-child')).toHaveText(['照写加锁', '只看本函数', '逃逸分析', '看形参从哪里来', '再合并相邻与嵌套的锁', '把 spawn 当成普通调用']);
  await expect(versions.locator('tbody tr').nth(5).locator('td')).toHaveText(['把 spawn 当成普通调用', '逃逸分析，把 spawn 当成普通调用', '去看每个调用者', '去掉重入，合并相邻', '故意做错']);
  await expect(blockRow('b')).toHaveText(['synchronized (b)add，第 10–13 行', 'add 的形参 b 指向的对象', '加锁', '加锁', '加锁', '消除', '消除', '消除']);
  await expect(blockRow('c')).toHaveText(['synchronized (c)work，第 21–26 行', 'work 的形参 c 指向的对象', '加锁', '加锁', '加锁', '加锁', '加锁', '消除']);
  await expect(blockRow('mine')).toHaveText(['synchronized (mine)work，第 29–31 行', 'Buffer#1（第 17 行）', '加锁', '加锁', '消除', '消除', '消除', '消除']);

  // Keeping every lock: main waits for the counter T1 holds.
  await next.click();
  await expect(status).toHaveText('照写加锁');
  await expect(here).toContainText('执行时真正加锁 18 次、解锁 18 次，线程等锁 2 次。');
  await next.click();
  await expect(status).toHaveText('照写加锁 · 等锁');
  await expect(here).toContainText('main 要进第 21 行的 synchronized 块，可 Counter@1 的锁在 T1 手里，只好等它解锁。');
  const threads = page.getByLabel('每个线程在哪里、拿着哪些锁，可横向滚动');
  await expect(threads.locator('tbody tr').first().locator('td')).toHaveText(['main', 'work，第 21 行', '等 Counter@1 的锁', '—']);
  await expect(threads.locator('tbody tr').nth(1).locator('td')).toHaveText(['T1', 'work，第 22 行', '运行中', 'Counter@1（第 21 行，加了锁）']);
  await expect(page.getByLabel('对象的锁和字段，可横向滚动').locator('tbody tr td')).toHaveText(['Counter@1', 'T1', 'n = 0', 'main']);
  const timeline = page.getByRole('list', { name: '这一刻前后各线程做的事' });
  await expect(timeline.locator('li.locks-now')).toHaveText('main第 21 行等 Counter@1 的锁，它在 T1 手里');
  await expect(page.locator('.locks-code .code-row.current')).toContainText('synchronized (c) {');

  // A lock on a parameter goes once every caller passes a thread-local object; spawn passes a shared one.
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('看形参从哪里来');
  await expect(here).toContainText('这一版消除了 2 个块的锁。执行时真正加锁 8 次、解锁 8 次，线程等锁 2 次。每条指令执行的先后顺序都和照写加锁的执行完全相同，输出也一样；少了 20 次原子操作。');
  const decisions = page.getByLabel('看形参从哪里来：每个块的处理和理由，可横向滚动');
  await expect(decisions.locator('tbody tr').nth(1).locator('td')).toHaveText(['synchronized (c)work，第 21 行', '加锁', 'work 的形参 c 指向的对象：第 36 行用 spawn 启动 work，对象来自另一个线程', '8 / 8 / 8']);
  const params = page.getByLabel('每个引用形参收到的对象是不是线程私有的，可横向滚动');
  await expect(params.locator('tbody tr').first().locator('td')).toHaveText(['add(b)', '是', '每个调用者传进来的都是线程私有的对象']);
  await expect(params.locator('tbody tr').nth(1).locator('td')).toHaveText(['work(c)', '不是', '第 36 行用 spawn 启动 work，对象来自另一个线程']);
  await expect(page.locator('.locks-code .code-row', { hasText: 'synchronized (b) {' })).toContainText('这一版：消除');

  // Treating spawn as a call removes the counter's lock: two threads in the critical section, then a lost update.
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('把 spawn 当成普通调用 · 两个线程同时在临界区里');
  await expect(here).toContainText('main 进了第 21 行锁 Counter@1 的块，T1 还在第 21 行锁 Counter@1 的块里：两个线程同时在临界区里。');
  await expect(threads.locator('tbody tr td:last-child')).toHaveText(['Counter@1（第 21 行，锁已去掉）', 'Counter@1（第 21 行，锁已去掉）']);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('把 spawn 当成普通调用 · 丢失更新');
  await expect(here).toContainText('main 在第 22 行写 Counter@1.n = 3：它在第 22 行读到的是 2，之后 T1 已经把它改成 3，T1 的这次更新被覆盖了。');
  await expect(timeline.locator('li.locks-now')).toHaveText('main第 22 行写 Counter@1.n = 3');

  // The comparison.
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  await expect(here).toContainText('对照：4 个正确的优化版本里，4 个执行的指令和先后顺序都与照写加锁完全相同。');
  const compare = page.getByLabel('六个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(row('原子操作合计')).toHaveText(['原子操作合计', '36', '36', '32', '16', '16', '0']);
  await expect(row('指令的先后顺序')).toHaveText(['指令的先后顺序', '—', '相同', '相同', '相同', '相同', '不同']);
  await expect(row('输出')).toHaveText(['输出', '406, 8, 6', '406, 8, 6', '406, 8, 6', '406, 8, 6', '406, 8, 6', '406, 6']);
  await expect(row('与照写加锁对照')).toHaveText(['与照写加锁对照', '—', '一致', '一致', '一致', '一致', '不一致']);
  const result = page.getByRole('region', { name: '六个版本的对照', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('正确的版本与照写加锁的执行一致；故意做错的版本打破了互斥');
  await expect(result.locator('.locks-findings li')).toHaveCount(3);

  // Nested blocks on the same variable only re-enter; merging drops the inner pair.
  await picker.selectOption('locks-nested');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('其中重入')).toHaveText(['其中重入', '8', '8', '8', '8', '0', '0']);
  await expect(row('原子操作合计')).toHaveText(['原子操作合计', '32', '32', '32', '32', '16', '0']);
  // The inner block of the two that lock a.
  await expect(blocks.locator('tbody tr').nth(1).locator('td').nth(6)).toHaveText('重入，去掉');

  // Back-to-back blocks are merged: half the atomic operations, one wait fewer, the same order.
  await picker.selectOption('locks-coarsen');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('原子操作合计')).toHaveText(['原子操作合计', '32', '32', '32', '32', '16', '0']);
  await expect(row('线程等锁')).toHaveText(['线程等锁', '5', '5', '5', '5', '4', '0']);
  await expect(row('指令的先后顺序')).toHaveText(['指令的先后顺序', '—', '相同', '相同', '相同', '相同', '不同']);

  // The same output can still be wrong: the audit catches the overlap, and another quantum shows it in the output.
  await picker.selectOption('locks-bank');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('与照写加锁对照')).toHaveText(['与照写加锁对照', '—', '一致', '一致', '一致', '一致', '输出一致，但互斥被打破']);
  const editor = page.getByLabel('多线程程序与调度的设置', { exact: true });
  const bank = await editor.inputValue();
  await editor.fill(bank.replace('quantum=3', 'quantum=4'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(counts).toHaveText('2 个 synchronized 块 · 2 个线程 · 每个线程连续执行 4 条指令');
  await expect(row('输出').last()).toHaveText('90, 90, 100, 100, 90, 90');
  await expect(row('与照写加锁对照')).toHaveText(['与照写加锁对照', '—', '一致', '一致', '一致', '一致', '不一致']);

  // Without the spawn, every caller of append passes its own buffer.
  await picker.selectOption('locks-params');
  const code = await editor.inputValue();
  await editor.fill(code.replace('  spawn worker(both);\n', ''));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('原子操作合计')).toHaveText(['原子操作合计', '14', '14', '14', '0', '0', '0']);

  // Errors name what could not be read.
  await editor.fill(code.replace('// threads quantum=4', '// threads quantum=0'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('quantum 需要在 1–50 之间。');
  await editor.fill(code.replace('synchronized (b) {', 'synchronized (b) print(1); {'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('synchronized 的主体需要花括号。');

  // Narrow screen and keyboard only.
  await picker.selectOption('locks-intro');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 2; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('照写加锁 · 等锁');
  await expect(timeline.locator('li.locks-now')).toHaveText('main第 21 行等 Counter@1 的锁，它在 T1 手里');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('原子操作合计')).toHaveText(['原子操作合计', '36', '36', '32', '16', '16', '0']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 50 follows lab 49 on the backend route, opens with two threads and cites lecture 15 and HotSpot', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 50 锁消除与锁粗化' }).click();
  await expect(page).toHaveURL(/lab=locks/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('locks-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 15 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-11');
  await expect(page.locator('.reading-source')).toContainText('EliminateNestedLocks');
  await expect(page.getByLabel('阅读衔接')).toContainText('49 并发收集与写屏障');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 不是全局逃逸的对象：不逃逸或参数逃逸', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
