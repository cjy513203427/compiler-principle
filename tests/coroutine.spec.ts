import { expect, test } from '@playwright/test';

test('coroutines: a stack each, a state machine, what to save, shared slots and the run', async ({ page }) => {
  await page.goto('/?lab=coroutine');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('函数停在半路，栈帧已经拆了，下次怎样从原处接着执行？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('co-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.co-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });

  await expect(status).toHaveText('中间代码');
  await expect(page.locator('.co-status span')).toHaveText('协程 2 个 · 恢复 7 次 · 存 28 → 10 次 · 最多占 8 → 4 格');
  const listing = page.getByRole('list', { name: 'range(from, to) 的中间代码' });
  await expect(listing.getByRole('listitem').nth(4)).toHaveText('5yield i挂起点 1');

  // A stack for each: control goes back and forth, nothing is saved.
  await next.click();
  await expect(status).toHaveText('各有自己的栈');
  await expect(page.getByRole('img', { name: '第 1 到第 12 次创建、恢复、挂起或结束' })).toBeVisible();
  await expect(page.getByRole('region', { name: '“各有自己的栈”的运行结果' })).toContainText('10 22 36');

  // The state machine that saves every register.
  await next.click();
  const machine = page.getByRole('list', { name: 'range 的状态机 · 整帧搬走' });
  await expect(machine.getByRole('listitem').first()).toHaveText('1switch state { 0 → S0, 1 → S1 }');
  await expect(machine.locator('.co-save')).toHaveCount(4);

  // Suspension point 1: `to` is read only after going round the loop.
  await slider.fill('4');
  await expect(status).toHaveText('挂起点 1 要存什么');
  const live = page.getByRole('region', { name: '每个变量要不要存' }).locator('tbody tr');
  await expect(live.nth(0).locator('td')).toHaveText(['from', '不存', '后面不再读它']);
  await expect(live.nth(1).locator('td')).toHaveText(['to', '存', '绕回循环开头以后，第 3 条要读它：t1 = i < to只扫一遍的那一版会漏掉它']);
  await expect(live.nth(3).locator('td')).toHaveText(['t1', '不存', '读之前会重新赋值，旧的值用不上']);

  // from and i take turns in one slot, and to is not saved again.
  await next.click();
  const shared = page.getByRole('region', { name: 'range 的帧：2 格 · 合用格子' });
  await expect(shared.locator('tbody tr').nth(0).locator('td')).toHaveText(['from', 'i']);
  await next.click();
  await expect(page.getByRole('region', { name: '每个状态存什么、取什么' }).locator('tbody tr').nth(1).locator('td')).toHaveText(['1', 'i', 'to', 'to i']);
  await expect(page.getByRole('list', { name: 'range 的状态机 · 没变就不再存' }).locator('.co-save')).toHaveCount(1);

  // The run: both coroutines keep their own frame.
  await slider.fill('12');
  await expect(here).toContainText('#2 给出 10，状态记成 1，然后返回。存进帧里：i = 10。to 从上次取回以后没有改过，不用再存。');
  const frames = page.getByRole('region', { name: '每个协程的帧' }).locator('tbody tr');
  await expect(frames.nth(0).locator('td')).toHaveText(['#1 range(1, 4)', '1', '[0] 1[1] 4']);
  await expect(frames.nth(1).locator('td')).toHaveText(['#2 range(10, 13)', '1', '[0] 10[1] 13']);

  // The careless version, and every version picked with the keyboard in the comparison.
  await slider.fill('23');
  await expect(page.getByRole('region', { name: '“活跃性只扫一遍（故意写错）”的运行结果' })).toContainText('range 恢复以后读 to，可是挂起时没有存它。');
  await next.click();
  await expect(status).toHaveText('六种做法的对照');
  const compare = page.getByRole('region', { name: '六种做法的对照', exact: true });
  const row = (label: string) => compare.locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('存进帧的次数')).toHaveText(['存进帧的次数', '0', '28', '16', '16', '10', '6']);
  await expect(row('range 的变量占几格')).toHaveText(['range 的变量占几格', '4', '4', '3', '2', '2', '3']);
  const pick = page.getByLabel('查看哪一种做法');
  await pick.focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('region', { name: '“活跃性只扫一遍（故意写错）”的运行结果' })).toContainText('应该是 10 22 36');
});

test('keeping one more variable alive makes the frame larger', async ({ page }) => {
  await page.goto('/?lab=coroutine');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const editor = page.getByLabel('协程程序代码', { exact: true });
  await page.getByLabel('选择一个观察角度').selectOption('co-report');
  await slider.fill('8');
  await expect(page.getByRole('region', { name: 'report 的帧：2 格 · 合用格子' })).toBeVisible();

  // The challenge: net is read again at the end.
  await editor.fill((await editor.inputValue()).replace('  yield total - half;', '  print(net);\n  yield total - half;'));
  await expect(page.getByText('程序已修改。改写成状态机后更新右侧结果。')).toBeVisible();
  await page.getByRole('button', { name: '改写成状态机' }).click();
  await slider.fill('8');
  const slots = page.getByRole('region', { name: 'report 的帧：3 格 · 合用格子' });
  await expect(slots).toBeVisible();
  await expect(slots.locator('tbody tr td:nth-child(5)')).toHaveText(['net', 'total', 'half']);

  // Nested coroutines: a coroutine that has resumed another one waits for it.
  await page.getByLabel('选择一个观察角度').selectOption('co-tree');
  await slider.fill('14');
  await expect(here).toContainText('恢复 #3：状态是 0，跳到 S0。');
  await expect(page.getByRole('region', { name: '每个协程的帧' }).locator('tbody td:nth-child(2)')).toHaveText(['在等下一层', '在等下一层', '正在执行']);

  // Mistakes are reported at their place.
  await editor.fill('gen one() { yield 1; }\nint x = one();');
  await page.getByRole('button', { name: '改写成状态机' }).click();
  await expect(page.getByRole('alert')).toContainText('这里需要整数，得到的是协程。用 value(…) 取它给出的值。');
});

test('lab 58 fits a phone, sits after lab 41 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=coroutine');
  await page.getByLabel('选择一个观察角度').selectOption('co-tree');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const step of ['0', '1', '2', '6', '7', '8', '40', '50']) {
    await slider.fill(step);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  // The arrow of the current step is scrolled into sight although the lanes do not all fit.
  await slider.fill('16');
  const arrow = page.locator('.co-figure .current');
  await expect(arrow).toHaveCount(1);
  await expect.poll(async () => {
    const box = (await arrow.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 390;
  }).toBe(true);

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 58 协程与状态机' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label')));
  // Lab 76 stands between them; its own test says that it follows lab 41.
  expect(names.indexOf('打开实验 58 协程与状态机')).toBe(names.findIndex((name) => name?.startsWith('打开实验 76 ')) + 1);
  expect(names.indexOf('打开实验 58 协程与状态机')).toBe(names.findIndex((name) => name?.endsWith(' 闭包与自由变量')) + 2);
  await button.click();
  await expect(page).toHaveURL(/lab=coroutine/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 34 讲');
  await expect(source.getByRole('link', { name: /CoroFrame\.cpp/ })).toHaveAttribute('href', /llvm-project/);
  await expect(source.getByRole('link', { name: /stack\.go/ })).toBeVisible();
  await expect(source.getByRole('link', { name: /preempt\.go/ })).toHaveAttribute('href', /runtime\/preempt\.go$/);
});
