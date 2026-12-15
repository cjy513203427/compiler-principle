import { expect, test } from '@playwright/test';

test('alias analysis: points-to sets from coarse to fine, saved reads and writes, and a version that assumes no overlap', async ({ page }) => {
  await page.goto('/?lab=alias');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('两个名字可能指向同一块内存。编译器怎样知道它们会不会是同一个？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('al-ladder');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const card = page.getByRole('region', { name: '这一版的运行结果', exact: true });
  const main = page.getByLabel('main 的指令，可横向滚动');
  const through = page.getByLabel('每处经过指针的读写可能碰到谁，可横向滚动');
  const chips = (n: number) => page.getByRole('list', { name: `第 ${n} 行的读写`, exact: true }).getByRole('listitem');
  const same = '和参考执行一致';

  // Globals live in memory; only x, y and z ever have their address taken.
  await expect(status).toHaveText('内存与地址');
  await expect(counts).toHaveText('17 处读写内存，5 处经过指针 · 读内存 11 → 0 次');
  const memory = page.getByLabel('内存里的变量，可横向滚动');
  await expect(memory.locator('tbody tr').first().locator('td')).toHaveText(['n', 'int', '1', '否']);
  await expect(memory.locator('tbody tr').nth(4).locator('td')).toHaveText(['p', 'int *', '&x', '否']);

  // Without analysis nearly everything is read again; n is safe once untaken addresses are ruled out.
  await next.click();
  await expect(status).toHaveText('版本 · 不做分析');
  await expect(chips(17)).toHaveText(['n 要读：第 14 行可能改过它']);
  await next.click();
  await expect(status).toHaveText('版本 · 看谁取过地址');
  await expect(here).toContainText('读内存从 11 次变成 7 次，写内存从 6 次变成 5 次。');
  await expect(chips(17)).toHaveText(['n 不用读：值和第 12 行的一样']);
  await expect(chips(18)).toHaveText(['z 要读：第 14 行可能改过它']);

  // Pointer assignments, then Steensgaard's merge and its version.
  await next.click();
  await expect(status).toHaveText('指针赋值');
  const assignments = page.getByLabel('指针赋值，可横向滚动').locator('tbody tr');
  await expect(assignments).toHaveCount(5);
  await expect(assignments.last().locator('td')).toHaveText(['11', 'main.t = q', '复制指针']);
  await next.click();
  await expect(status).toHaveText('合并式 · 合成一组');
  await expect(page.locator('tr.al-merged td')).toHaveText(['11', 'main.t = q', '{x}', '{y}', '{x, y}']);
  await next.click();
  await expect(status).toHaveText('版本 · 合并式（Steensgaard）');
  await expect(card.locator('dd')).toHaveText([
    '读 5 次，写 3 次；不做分析时读 11 次，写 6 次', '执行了 16 条', '没有', '输出 10, 20, 30, 30, 50 · 正常结束，返回 0', same,
  ]);
  await expect(chips(18)).toHaveText(['z 不用读：值和第 14 行的一样']);
  await expect(main.locator('tbody tr', { hasText: 'n = 10' }).locator('td')).toHaveText(['', '12', 'n = 10', '删掉：没有人从内存里读它']);

  // Andersen's rounds and version, then one set per position.
  await next.click();
  await expect(status).toHaveText('包含式 · 反复传');
  const rounds = page.getByLabel('包含式的过程，可横向滚动');
  await expect(rounds.locator('tbody tr').first().locator('td')).toHaveText(['p', '{x}', '{x, y}']);
  await expect(rounds.locator('td.al-wide')).toHaveText(['{x, y}', '{x, y}']);
  await next.click();
  await expect(status).toHaveText('版本 · 包含式（Andersen）');
  await expect(chips(21)).toHaveText(['p 不用读：值和第 10 行的一样', '*p 只可能是 x，直接访问它；要读：第 20 行可能改过它']);
  await next.click();
  await expect(status).toHaveText('版本 · 按语句顺序');
  await expect(here).toContainText('有 1 处的集合比包含式小，例如第 20 行的 *t：{x, y} 变成 {y}。');
  await expect(main.locator('tbody tr:not(.al-gone) td:nth-child(3)')).toHaveText(['print 10', 'print 20', 'print 30', 'print 30', 'print 50', 'return 0']);

  // Assuming no overlap reads the stale 15; the comparison shows all six side by side.
  await next.click();
  await expect(status).toHaveText('版本 · 当作从不重叠（故意写错）');
  await expect(here).toContainText('第 18 行的 z 用了 15，内存里应该是 20；这样错了 3 次。结果：和参考执行不同。');
  await expect(page.locator('.al-chip.al-stale')).toHaveText(['z 不用读：值和第 13 行的一样']);
  await next.click();
  await expect(status).toHaveText('六个版本对照');
  const compare = page.getByLabel('六个版本的读写次数，可横向滚动');
  await expect(compare.locator('thead th')).toHaveText(['版本', '判定', '读内存', '写内存', '执行的指令', '用过旧值']);
  await expect(compare.locator('tbody td:nth-child(3)')).toHaveText(['11', '7', '5', '4', '0', '2']);
  await expect(compare.locator('tr.al-bad td')).toHaveText(['当作从不重叠（故意写错）', '和参考执行不同', '2', '0', '8', '3']);
  await expect(through.locator('tbody tr').nth(3).locator('td')).toHaveText(['20', '写 *t', '{y}', '{x, y, z, null}', '{x, y}', '{x, y}', '{y}']);

  // One body serves both calls; without the second call p and q no longer meet.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('带指针的程序代码', { exact: true });
  await picker.selectOption('al-add2');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(compare.locator('tbody td:nth-child(3)')).toHaveText(['8', '8', '8', '8', '8', '6']);
  await editor.fill((await editor.inputValue()).replace('  add2(&b, &b);\n  print(b);\n', ''));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('7 处读写内存，6 处经过指针 · 读内存 4 → 3 次');

  // A pointer into the array itself: the factor changes in the middle of the loop.
  await picker.selectOption('al-overlap');
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(here).toContainText('第 7 行的 *k 用了 30，内存里应该是 900；这样错了 3 次。');
  await expect(card.locator('dd').nth(3)).toHaveText('输出 600, 1200 · 正常结束，返回 0');

  // Errors: the address of a local variable, and pointer arithmetic.
  const overlap = await editor.inputValue();
  await editor.fill(overlap.replace('scale(&a[2]);', 'int b = 3;\n  scale(&b);'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('b 是局部变量：本页只能取全局变量的地址');
  await editor.fill(overlap.replace('* *k;', '* *(k + 1);'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('本页没有指针加减，指针只能用 == 和 != 比较。');

  // Narrow screen and keyboard only: the useless store stays because the pointer may be null.
  await picker.selectOption('al-null');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('六个版本对照');
  await expect(page.getByRole('region', { name: '六个版本对照', exact: true })).toContainText('输出 1, 2, 3 · 第 13 行报错：空指针：写入时指针是 null。');
  await expect(chips(13)).toHaveText(['*p 照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('包含式 · 反复传');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 47 sits after lab 39 on the backend route, opens with the ladder and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 47 别名分析与指针' }).click();
  await expect(page).toHaveURL(/lab=alias/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('al-ladder');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-15');
  await expect(page.locator('.reading-source')).toContainText('Alias Analysis Infrastructure');
  await expect(page.locator('.reading-source')).toContainText('没有读到原文');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 证明了 p 和 q 的指向集合没有共同的变量', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
