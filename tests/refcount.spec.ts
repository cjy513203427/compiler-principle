import { expect, test } from '@playwright/test';

test('reference counting: naive insertion replayed with real counts, then pairs, borrowing and moves against one run', async ({ page }) => {
  await page.goto('/?lab=refcount');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('引用计数要靠一次次 +1、−1 维持，这些加减由谁写进程序？哪些可以省掉？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('rc-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const card = page.getByRole('region', { name: '这一版的加减', exact: true });
  const heap = page.getByLabel('活着的对象，可横向滚动');
  const params = page.getByLabel('对象形参，可横向滚动');
  const line = (n: number) => page.getByRole('list', { name: `第 ${n} 行的加减`, exact: true }).getByRole('listitem');
  const same = '一致：输出相同，没有用到已回收的对象，也没有泄漏';
  await expect(status).toHaveText('版本 · 朴素插入');
  await expect(counts).toHaveText('2 个函数 · 1 个对象 · 加减 31 次 → 1 次');
  await expect(card.locator('dd')).toHaveText([
    '3 处 +1、4 处 −1', '15 次 +1、16 次 −1，其中 0 次要加锁', '1 个，同时活着的最多 1 个', '输出 60 · main 返回 0', same,
  ]);
  await expect(line(7)).toHaveText(['+1 r（暂存）×5', '−1 r（用完）×5', '+1 r（暂存）×5', '−1 r（用完）×5', '−1 r（形参，函数结束）×5']);
  await expect(line(14)).toHaveText(['+1 a（传给 area 的形参 r）×5']);

  // The naive version runs with real counts: every holder adds one.
  await next.click();
  await expect(status).toHaveText('朴素插入 · 第 10 行');
  await expect(here).toContainText('第 10 行 new 出 Rect#1，计数从 1 开始：算出来的这个值拿着它。');
  await expect(heap.locator('tbody tr td')).toHaveText(['Rect#1', '1', '—']);
  await next.click();
  await expect(status).toHaveText('朴素插入 · 第 14 行');
  await expect(page.locator('.rc-active')).toHaveText('+1 a（传给 area 的形参 r）×5');
  await expect(heap.locator('tbody tr td')).toHaveText(['Rect#1', '2', 'a']);
  await next.click();
  await expect(status).toHaveText('朴素插入 · 第 7 行');
  await expect(here).toContainText('+1 r（暂存）：Rect#1 的计数 2 → 3。');
  await expect(heap.locator('tbody tr td')).toHaveText(['Rect#1', '3', 'a（main）、r']);

  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('五个版本对照');
  const compare = page.getByLabel('五个版本的加减次数，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['版本', '计数加减次数', '要加锁', '回收 / 同时最多', '回收时间', '判定']);
  await expect(row('朴素插入')).toHaveText(['朴素插入', '31', '0', '1 / 1', '—', same]);
  await expect(row('成对消去')).toHaveText(['成对消去', '11', '0', '1 / 1', '相同', same]);
  await expect(row('借用')).toHaveText(['借用', '1', '0', '1 / 1', '相同', same]);
  await expect(page.getByRole('region', { name: '五个版本对照', exact: true })).toContainText('不做任何计数执行一遍：输出 60 · main 返回 0');
  await expect(here).toContainText('这段程序的对象都不会被别的线程拿到，转交后的一版一次锁也不用加。');
  await expect(page.getByRole('heading', { name: '程序 · 转交后的一版' })).toBeVisible();

  // Pair elimination strikes through the temporaries; borrowing drops the argument and the parameter.
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 成对消去');
  await expect(here).toContainText('删掉 2 对。运行时比上一版少做 20 次加减。');
  await expect(line(7).locator('del')).toHaveText(['+1 r（暂存）', '−1 r（用完）', '+1 r（暂存）', '−1 r（用完）']);
  await expect(line(7).locator('.rc-by')).toHaveText(Array(4).fill('成对消去删掉'));
  await expect(page.getByText('删掉的加减在程序里划了线，后面标着是哪一步删掉的；×后面是执行次数。')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('版本 · 借用');
  await expect(params.locator('tbody tr td')).toHaveText(['area', 'r', '借用', '函数里没有给它重新赋值，调用期间由调用者拿着']);
  await expect(line(14).locator('.rc-by')).toHaveText(['借用删掉']);
  await expect(card.locator('dd').first()).toHaveText('0 处 +1、1 处 −1');

  // The challenge: once area reassigns r, the function has to own it again.
  const editor = page.getByLabel('对象程序代码', { exact: true });
  const code = await editor.inputValue();
  await editor.fill(code.replace('  return r.w * r.h;', '  int s = r.w * r.h;\n  r = null;\n  return s;'));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('2 个函数 · 1 个对象 · 加减 31 次 → 11 次');
  await slider.focus();
  await page.keyboard.press('End');
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 借用');
  await expect(params.locator('tbody tr td')).toHaveText(['area', 'r', '自己拿着', '第 8 行给它重新赋值']);
  await expect(here).toContainText('唯一的对象形参，area 的 r，在第 8 行被重新赋值，仍由函数自己拿着');

  // A global changed during the call: borrowing holds it, unprotected borrowing reads a freed object.
  await picker.selectOption('rc-global');
  await expect(counts).toHaveText('2 个函数 · 1 个对象 · 加减 5 次 → 3 次');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('不保护的借用')).toHaveText(['不保护的借用', '1', '1', '1 / 1', '—', '出错：用到了已经回收的对象']);
  await expect(compare.locator('tr.rc-bad td:first-child')).toHaveText(['不保护的借用']);
  await expect(here).toContainText('转交后的一版里，每一次加减碰到的对象都可能被别的线程拿到，都要加锁。');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('不保护的借用 · 第 8 行');
  await expect(here).toContainText('Box#1 已经回收，程序却还在读它的字段 v。');
  await expect(page.getByRole('region', { name: '这一步的对象', exact: true })).toContainText('这时没有活着的对象。');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 不保护的借用');
  await expect(line(12)).toHaveText(['+1 cur（传给 use 的形参 b）不保护的借用删掉×1']);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 借用');
  await expect(line(12)).toHaveText(['+1 cur（调用期间拿着）×1', '−1 cur（调用结束）借用新增×1']);

  // Walking a list: the last read of list hands its share over, so the nodes go earlier.
  await picker.selectOption('rc-chain');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('最后一次使用时转交')).toHaveText(['最后一次使用时转交', '5', '0', '3 / 3', '3 个更早', same]);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 最后一次使用时转交');
  const moves = page.getByRole('region', { name: '转交', exact: true });
  await expect(moves.getByRole('listitem')).toHaveText(['第 17 行：list 以后不再读，把它那一份直接交出去']);
  await expect(moves).toContainText('3 个对象比朴素插入更早回收。');
  await expect(line(17)).toHaveText(['+1 list（传给 sum 的形参 n）最后一次使用时转交删掉×1']);
  await expect(line(18)).toHaveText(['−1 list（离开作用域）']);

  // Dialect errors come from lab 34's checker.
  await editor.fill('class P {\n  int x;\n}\nint main() {\n  P a = new P(1);\n  P b = new P(1);\n  if (a == b) {\n    print(1);\n  }\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('本页不比较对象引用：== 和 != 只用于 int 和 bool。');

  // Narrow screen and keyboard only: a field read and then lent out.
  await picker.selectOption('rc-field');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('不保护的借用 · 第 10 行');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 借用');
  const reason = '函数里没有给它重新赋值，调用期间由调用者拿着';
  await expect(params.locator('tbody tr td')).toHaveText(['take', 'h', '借用', reason, 'take', 'b', '借用', reason]);
  await expect(line(14)).toHaveText([
    '+1 h（传给 take 的形参 h）借用删掉×1',
    '+1 h（暂存）成对消去删掉×1',
    '+1 h.box（调用期间拿着）×1',
    '−1 h（用完）成对消去删掉×1',
    '−1 h.box（调用结束）借用新增×1',
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 44 follows lab 34 on the backend route, opens with borrowing and cites lecture 32', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 44 引用计数的插入与省略' }).click();
  await expect(page).toHaveURL(/lab=refcount/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('rc-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 32 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-14');
  await expect(page.locator('.reading-source')).toContainText('LOAD_FAST_BORROW');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A use 能改掉全局变量 cur，对象可能只剩借来的 b 指着，而借用不算持有者', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
