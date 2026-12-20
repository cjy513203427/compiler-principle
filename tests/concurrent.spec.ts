import { expect, test } from '@playwright/test';

test('concurrent marking: seven versions, a stack scanned too late, the hybrid barrier and pause lengths', async ({ page }) => {
  await page.goto('/?lab=concurrent');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('收集器和程序同时运行，程序还在改引用。怎样才不会把还在用的对象收走？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('concurrent-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const threads = page.getByLabel('每个线程的栈和栈上的引用，可横向滚动');
  const heap = page.getByLabel('堆里的对象和颜色，可横向滚动');
  const object = (name: string) => heap.locator('tbody tr', { hasText: new RegExp(`^${name}\\d`) }).locator('td');
  const thread = (name: string) => threads.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');

  // Lowering: every field write and allocation is one instruction; only writes into objects get a barrier.
  await expect(status).toHaveText('线程与指令');
  await expect(counts).toHaveText('堆 1536 字节 · 用到 50% 开始标记 · 每 3 条指令收集器做一份工作 · 每个线程连续执行 4 条');
  await expect(here).toContainText('一共 44 条指令。这段程序一共跑了 2 个线程。');
  await expect(here).toContainText('不收集的那次执行申请了 48 个对象、1536 字节，输出 1266, 66。');
  const versions = page.getByLabel('七个版本的写屏障和扫栈方式，可横向滚动');
  await expect(versions.locator('tbody tr td:first-child')).toHaveText([
    '停下整个世界', '并发标记，不加屏障', '插入屏障，不重扫栈', '插入屏障 + 结束时重扫栈', '删除屏障 + 开始时扫完全部栈', '删除屏障，栈一个一个扫', '混合屏障',
  ]);
  await expect(versions.locator('tbody tr').nth(3).locator('td')).toHaveText(['插入屏障 + 结束时重扫栈', '插入屏障：涂灰写进去的对象', '一个一个扫，结束时停下所有线程重扫', '正确']);
  await expect(versions.locator('tbody tr').nth(5).locator('td')).toHaveText(['删除屏障，栈一个一个扫', '删除屏障：涂灰被覆盖的对象', '一个一个扫，每次只停一个线程', '故意做错']);
  await expect(versions.locator('tbody tr').nth(6).locator('td')).toHaveText(['混合屏障', '删除屏障；栈还没扫时也做插入屏障', '一个一个扫，每次只停一个线程', '正确']);
  const functions = page.getByLabel('每个函数降低以后的指令，可横向滚动');
  await expect(functions.locator('tbody tr').first().locator('td')).toHaveText(['build', '33', '6 个变量 + 17 个临时值', '10、11']);
  await expect(functions.locator('tbody tr').nth(1).locator('td')).toHaveText(['worker', '4', '1 个变量 + 2 个临时值', '—']);

  // Stopping the world: one kind of pause, and each one marks every live object.
  await next.click();
  await expect(status).toHaveText('停下整个世界');
  await expect(here).toContainText('这次运行做了 10 轮：停下所有线程 10 次，最长一次工作量 32，合计 271。');
  const pauses = page.getByRole('region', { name: '每次停顿', exact: true });
  await expect(pauses.getByRole('heading', { level: 3 })).toHaveText('停下整个世界：每次停顿的工作量');
  await expect(pauses.getByRole('list', { name: '停下所有线程的每次停顿' }).getByRole('listitem')).toHaveCount(10);
  await expect(pauses.getByRole('list', { name: '停下所有线程的每次停顿' }).getByRole('listitem').first()).toHaveText('整轮一次做完18');
  await next.click();
  await expect(status).toHaveText('停下整个世界 · 整轮一次做完');
  await expect(here).toContainText('第 1 轮：堆用到了设定的比例，停下所有线程，从根出发标记全部存活对象，停顿工作量 18；回收 10 个对象。');

  // The deletion barrier with stacks scanned one by one: T1 keeps Node#21 only on its unscanned stack.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('End');
  for (let k = 0; k < 19; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('删除屏障，栈一个一个扫 · 没被涂灰');
  await expect(here).toContainText('第 10 行往 Node#25.next 写入白色的 Node#21：Node#25 已经标完，删除屏障只管被覆盖的旧值。这个线程的栈还没扫，等扫到时栈上可能已经没有 Node#21 了。');
  await expect(thread('T1')).toHaveText(['T1', 'build，第 10 行', '没扫', 'build.list → Node#21、build.temp → Node#24、build.t5（new Node(base + i, li…） → Node#25']);
  await expect(thread('main')).toHaveText(['main', 'build，第 10 行', '没扫', 'build.list → Node#22、build.temp → Node#23']);
  await expect(object('Node#25')).toHaveText(['Node#25', '32', '黑', 'next → Node#21']);
  await expect(object('Node#21')).toHaveText(['Node#21', '32', '白', 'next → Node#17']);
  await expect(heap.locator('tr.current td:first-child')).toHaveText(['Node#21']);
  await expect(page.getByText('还有 7 个对象没有列出。')).toBeVisible();
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('删除屏障，栈一个一个扫 · 收错了对象');
  await expect(here).toContainText('第 1 轮标记结束时 Node#21 还是白色，要被回收，可程序还拿得到它：T1 · build 的 list → Node#29.next → Node#25.next → Node#21。');

  // The hybrid barrier shades the new value too while this thread's stack is unscanned.
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('混合屏障 · 写屏障');
  await expect(here).toContainText('第 10 行往 Node#25.next 写引用：这个线程的栈还没扫，插入屏障也起作用，涂灰了写进去的 Node#21。');
  await expect(object('Node#21')).toHaveText(['Node#21', '32', '灰', 'next → Node#17']);
  await expect(page.getByText('灰色对象（待处理，先进先出）：Node#21')).toBeVisible();

  // The comparison: the same run with no collection is the reference.
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  await expect(here).toContainText('停下所有线程的最长一次停顿：停下整个世界 32，插入屏障 + 重扫 4，删除屏障 + 开始时扫栈 4，混合屏障 0。收错了对象的版本：删除屏障，栈一个一个扫。');
  const compare = page.getByLabel('七个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th').first()).toHaveText('项目');
  await expect(row('收集轮数')).toHaveText(['收集轮数', '10', '3', '3', '3', '3', '1', '3']);
  await expect(row('最长一次停顿')).toHaveText(['最长一次停顿', '32', '4', '0', '4', '4', '0', '0']);
  await expect(row('停顿合计')).toHaveText(['停顿合计', '271', '12', '0', '12', '12', '0', '0']);
  await expect(row('只停一个线程扫栈')).toHaveText(['只停一个线程扫栈', '—', '—', '6 次，最长 3', '6 次，最长 3', '—', '2 次，最长 2', '6 次，最长 3']);
  await expect(row('写屏障执行 / 涂灰')).toHaveText(['写屏障执行 / 涂灰', '—', '—', '23 / 2', '23 / 2', '22 / 0', '8 / 0', '23 / 2']);
  await expect(row('浮动垃圾')).toHaveText(['浮动垃圾', '0', '16', '15', '15', '16', '3', '15']);
  await expect(row('输出')).toHaveText(['输出', '1266, 66', '1266, 66', '1266, 66', '1266, 66', '1266, 66', '无', '1266, 66']);
  await expect(row('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '一致', '一致', '一致', '收错了对象', '一致']);
  const result = page.getByRole('region', { name: '七个版本的对照', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toHaveText('正确的版本与不收集的执行一致；故意做错的版本收错了对象');
  await expect(result).toContainText('四个正确的版本从没回收过程序还拿得到的对象。');

  // A new thread takes over an object: its stack starts black, so the parent's unscanned stack must shade it.
  await picker.selectOption('concurrent-spawn');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '收错了对象', '一致', '一致', '收错了对象', '一致']);
  for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('混合屏障 · 写屏障');
  await expect(here).toContainText('第 21 行启动新线程：父线程的栈还没扫，交给新线程的 Box#2 先涂灰。');

  // Deep stacks: the hybrid barrier never stops every thread for a stack; each scan stops one thread.
  await picker.selectOption('concurrent-stacks');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('最长一次停顿')).toHaveText(['最长一次停顿', '120', '79', '0', '79', '79', '0', '0']);
  await expect(row('只停一个线程扫栈')).toHaveText(['只停一个线程扫栈', '—', '—', '21 次，最长 27', '21 次，最长 27', '—', '21 次，最长 27', '21 次，最长 27']);

  // Floating garbage: the deletion barrier keeps everything reachable at the start until the next cycle.
  await picker.selectOption('concurrent-floating');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('浮动垃圾')).toHaveText(['浮动垃圾', '0', '0', '0', '0', '15', '15', '15']);

  // The collector falls behind: with every=3 instead of 20 it keeps up and the hybrid barrier needs no long pause.
  await picker.selectOption('concurrent-pressure');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('最长一次停顿')).toHaveText(['最长一次停顿', '13', '7', '7', '9', '7', '0', '7']);
  const editor = page.getByLabel('多线程程序与堆的设置', { exact: true });
  const code = await editor.inputValue();
  await editor.fill(code.replace('every=20', 'every=3'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('最长一次停顿')).toHaveText(['最长一次停顿', '13', '2', '0', '3', '2', '0', '0']);
  await expect(counts).toHaveText('堆 640 字节 · 用到 50% 开始标记 · 每 3 条指令收集器做一份工作 · 每个线程连续执行 4 条');

  // Errors name what could not be read.
  await editor.fill(code.replace('every=20', 'evry=20'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('堆的设置写成 // heap size=512 trigger=50 every=3 quantum=4，看不懂「evry=20」。');
  await editor.fill(code.replace('  Node keep = null;', '  Node keep = null;\n  spawn 3;'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('spawn 后面写一次函数调用，例如 spawn worker(list);');

  // Narrow screen and keyboard only.
  await picker.selectOption('concurrent-late');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('End');
  for (let k = 0; k < 9; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('混合屏障 · 写屏障');
  await expect(here).toContainText('第 12 行往 Obj#5.next 写引用：这个线程的栈还没扫，插入屏障也起作用，涂灰了写进去的 Obj#2。');
  await expect(thread('main')).toHaveText(['main', 'main，第 12 行', '没扫', 'main.w → Obj#2、main.t → Obj#3、main.t2 → Obj#4、main.t14（new Obj(9, w)） → Obj#5']);
  await expect(object('Obj#5')).toHaveText(['Obj#5', '32', '黑', 'next → Obj#2']);
  await expect(page.getByText('灰色对象（待处理，先进先出）：Obj#1、Obj#2')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '一致', '一致', '一致', '收错了对象', '一致']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 49 follows lab 45 on the backend route, opens with two threads and cites lecture 32 and the Go proposal', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 49 并发收集与写屏障' }).click();
  await expect(page).toHaveURL(/lab=concurrent/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('concurrent-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 32 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-12');
  await expect(page.locator('.reading-source')).toContainText('17503');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 把 x.f 原来指向的对象涂灰；当前线程的栈还没扫时，也把 p 涂灰', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
