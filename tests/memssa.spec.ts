import { expect, test } from '@playwright/test';

test('Memory SSA: one variable for all of memory, walking back to the write, through a φ, and one edge too few', async ({ page }) => {
  await page.goto('/?lab=memssa');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('放在内存里的变量，能不能也这样？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('ms-ladder');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const card = page.getByRole('region', { name: '这一版的运行结果', exact: true });
  const graph = page.getByLabel('main 的内存版本，可横向滚动');
  const row = (text: string) => graph.locator('tbody tr', { hasText: text });
  const chips = (n: number) => page.getByRole('list', { name: `第 ${n} 行的读写`, exact: true }).getByRole('listitem');

  // Which instructions touch memory, then the versions next to them.
  await expect(status).toHaveText('哪些指令碰内存');
  await expect(counts).toHaveText('3 个版本来自写，1 个来自 φ · 读内存 17 → 5 次');
  await expect(row('x = 5').locator('td').last()).toHaveText('写');
  await expect(row('t3 = limit').locator('td').last()).toHaveText('读');
  await next.click();
  await expect(status).toHaveText('给内存编版本号');
  await expect(graph.locator('tbody td:nth-child(4)').filter({ hasText: '=' })).toHaveText([
    '0 = liveOnEntry', '1 = MemoryDef(0)', '2 = MemoryDef(1)', '3 = MemoryPhi(2, 4)', '4 = MemoryDef(3)',
  ]);
  await expect(row('MemoryPhi').locator('td').nth(2)).toHaveText('第一次进来是 2、转完一圈回来是 4');

  // Equal versions, then walking back over writes that cannot matter.
  await next.click();
  await expect(status).toHaveText('版本 · 只比版本号');
  await expect(here).toContainText('读内存从 17 次变成 10 次，写内存还是 5 次。');
  await expect(chips(11)).toHaveText(['x 不用读：值和第 10 行的一样']);
  await next.click();
  await expect(status).toHaveText('往回走 · 跳过碰不到的写');
  await expect(here).toContainText('第 10 行读 x，看到的是版本 2（第 9 行的写）。往回走，跳过 1 次碰不到它的写。最后停在版本 1（第 8 行的写）。');
  const steps = page.getByLabel('往回走的每一步，可横向滚动').locator('tbody tr');
  await expect(steps.locator('td:nth-child(4)')).toHaveText(['改不到它，跳过', '可能改到它，停下']);
  await next.click();
  await expect(chips(10)).toHaveText(['x 不用读：值和第 8 行的一样']);
  await expect(chips(12)).toHaveText(['limit 要读：往回找，停在第 12 行的 φ']);

  // Through the φ at the loop header; choosing another read shows its own walk.
  await next.click();
  await expect(status).toHaveText('往回走 · 穿过 φ');
  await expect(steps.locator('td:nth-child(2)')).toHaveText(['3 = MemoryPhi(2, 4)', '2 = MemoryDef(1)', '1 = MemoryDef(0)', '0 = liveOnEntry', '4 = MemoryDef(3)']);
  await expect(page.locator('.ms-walk tr.ms-found td').nth(1)).toHaveText('0 = liveOnEntry');
  await expect(graph.locator('tr.ms-from')).toContainText('t3 = limit');
  const choose = page.getByLabel('选一处读');
  await choose.selectOption({ label: '第 16 行读 x（看到版本 3）' });
  await expect(page.getByRole('region', { name: '往回走', exact: true }).getByRole('status')).toHaveText('第 16 行读 x，看到的是版本 3（第 12 行的 φ）。往回走，跳过 1 次碰不到它的写。最后停在版本 3（第 12 行的 φ）。');
  await expect(page.locator('.ms-walk tr.ms-found td').last()).toHaveText('几条边的答案不同，停在 φ');
  await next.click();
  await expect(status).toHaveText('版本 · 穿过 φ');
  await expect(chips(12)).toHaveText(['limit 提到循环外面读一次']);
  await expect(card.locator('dd')).toHaveText(['读 5 次，写 5 次；照写执行时读 17 次，写 5 次', '执行了 36 条', '没有', '输出 5, 5, 8, 6 · 正常结束，返回 0', '和参考执行一致']);

  // Downwards: y = 6 has no reader left. Then the version that looks at one edge only.
  await next.click();
  await expect(status).toHaveText('往下走 · 找没人读的写');
  await expect(page.getByLabel('每次写有没有人读，可横向滚动').locator('tbody tr').nth(1).locator('td')).toHaveText(['9', 'y', '没有：一直到程序结束都没有人读。', '5']);
  await next.click();
  await expect(here).toContainText('删掉了 1 次写：第 9 行。');
  await next.click();
  await expect(status).toHaveText('版本 · φ 只看一条边（故意写错）');
  await expect(card.locator('dd').nth(3)).toHaveText('输出 5, 5, 5, 6 · 正常结束，返回 0');
  await expect(card.locator('dd').last()).toHaveText('和参考执行不同');
  await next.click();
  await expect(status).toHaveText('六个版本对照');
  const compare = page.getByLabel('六个版本的读写次数，可横向滚动');
  await expect(compare.locator('tbody td:nth-child(3)')).toHaveText(['17', '10', '9', '5', '5', '1']);
  await expect(compare.locator('tr.al-bad td').first()).toHaveText('φ 只看一条边（故意写错）');
  await expect(page.getByLabel('每次读的改写点，可横向滚动').locator('td.ms-wrong')).toHaveText(['1', '1']);

  // Edit the program as the challenge asks.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('带指针的程序代码', { exact: true });
  await picker.selectOption('ms-branch');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(compare.locator('tbody td:nth-child(3)')).toHaveText(['5', '5', '5', '3', '3', '2']);
  await editor.fill((await editor.inputValue()).replace('x = 8;', 'y = 8;'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(compare.locator('tbody td:nth-child(3)')).toHaveText(['5', '5', '5', '2', '2', '2']);
  await expect(compare.locator('tbody td:nth-child(4)')).toHaveText(['3', '3', '3', '3', '2', '3']);
  await editor.fill('int main() {\n  int b = 1;\n  int *p = &b;\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('b 是局部变量：本页只能取全局变量的地址');

  // Calls: one only reads, the other writes. Several functions name the read's function in the picker.
  await picker.selectOption('ms-call');
  await expect(row('call bonus(i)').locator('td').last()).toHaveText('调用：只读 {limit}');
  await expect(row('call note()').locator('td').last()).toHaveText('调用：可能写 {count}');
  await next.click();
  await expect(page.getByLabel('两种编法的版本个数，可横向滚动').locator('tbody tr').last().locator('td')).toHaveText(['main', '2 + 1', '2 + 2', '1']);

  // Narrow screen and keyboard only: the unread write stays because the pointer may be null.
  await picker.selectOption('ms-null');
  await page.setViewportSize({ width: 320, height: 740 });
  await slider.focus();
  await page.keyboard.press('End');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await expect(status).toHaveText('六个版本对照');
  await expect(chips(13)).toHaveText(['*p 照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误']);
  expect(await fits()).toBe(true);
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('往下走 · 找没人读的写');
  await expect(page.getByLabel('每次写有没有人读，可横向滚动')).toContainText('可指针可能是 null，留着。');
  expect(await fits()).toBe(true);
  for (let k = 0; k < 2; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('往回走 · 穿过 φ');
  expect(await fits()).toBe(true);
});

test('lab 55 follows lab 47 on the backend route, opens with the ladder and says where its material comes from', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 55 内存 SSA' }).click();
  await expect(page).toHaveURL(/lab=memssa/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ms-ladder');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('第 07 讲');
  await expect(source).toContainText('2026-12-15');
  await expect(source).toContainText('这次没有重新读取原书');
  await expect(source.getByRole('link', { name: /MemorySSA\.md/ })).toHaveAttribute('href', /llvm-project\/blob\/main\/llvm\/docs\/MemorySSA\.md$/);
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: /^C 要看 \*p 会不会改到 x/ }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
