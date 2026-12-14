import { expect, test } from '@playwright/test';

test('control-flow checks: reachability, missing return and definite assignment, then four approaches against the run', async ({ page }) => {
  await page.goto('/?lab=flowcheck');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('语法完全正确的函数，编译器为什么还说它缺少 return？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('fc-sign');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const state = page.getByRole('region', { name: '到这一步的状态', exact: true });
  const snapshot = page.getByLabel('到这一步的变量，可横向滚动');
  const listing = page.getByRole('list', { name: '程序', exact: true });
  await expect(status).toHaveText('开始检查 · 顶层');
  await expect(counts).toHaveText('1 个函数 · 0 个变量声明时没给值 · 本页报出 1 个错误');
  await expect(state).toContainText('这一步没有看得到的变量。');

  // Parameters have values from the start.
  await next.click();
  await expect(status).toHaveText('开始检查 · sign');
  await expect(here).toContainText('形参 n 一进来就有值。');
  await expect(snapshot.locator('tbody tr td')).toHaveText(['n', '形参', '有有变化']);
  await expect(listing.locator('[aria-current="true"]')).toContainText('func sign(n) {');

  // A return ends its path: what follows in the same block cannot be reached.
  await next.click();
  await next.click();
  await expect(status).toHaveText('return · 第 4 行');
  await expect(state.locator('.fc-reach')).toHaveText('走不到这里：第 4 行的 return 已经离开了这里。');
  await expect(snapshot.locator('tbody tr td').last()).toHaveText('不用管有变化');

  // The inner if has no else: the path where n < 0 is false reaches the end.
  await next.click();
  await next.click();
  await next.click();
  await expect(status).toHaveText('if 后面汇合 · 第 7 行');
  const merge = page.getByRole('region', { name: 'if 后面汇合', exact: true });
  await expect(merge.getByRole('heading', { level: 3 })).toHaveText('第 5 行那个 if 的两条路汇合');
  await expect(merge.locator('dt')).toHaveText(['then 那条路', '条件不成立（没有 else）', '只在一条路上赋过值']);
  await expect(merge.locator('dd')).toHaveText(['没有走到后面', '走到 if 后面', '—']);
  await next.click();
  await expect(merge.getByRole('heading', { level: 3 })).toHaveText('第 3 行那个 if 的两条路汇合');
  await expect(merge.locator('dt').nth(1)).toHaveText('else 那条路');
  await next.click();
  await expect(status).toHaveText('函数末尾 · sign');
  await expect(page.getByRole('region', { name: '函数末尾', exact: true })).toContainText('能走到：有的路径执行完函数体还没有 return。');
  await next.click();
  await expect(status).toHaveText('错误 · 第 8 行');
  await expect(page.getByRole('region', { name: '控制流错误', exact: true }).getByRole('heading', { level: 3 })).toHaveText('缺少 return');
  await expect(listing.locator('.fc-note')).toHaveText(['缺少 return']);

  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('四种做法与运行结果对照');
  const compare = page.getByLabel('四种做法的检查结果，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['做法', '检查结果', '和运行对照']);
  await expect(row('有一条路就算')).toHaveText(['有一条路就算', '通过', '漏掉']);
  await expect(compare.locator('tr.fc-missed td:first-child')).toHaveText(['有一条路就算']);
  await expect(row('本页的检查')).toHaveText(['本页的检查', '1 个错误：函数 sign 有的路径走到末尾也没有 return；每条路径都要返回一个值。', '提前发现']);
  const result = page.getByRole('region', { name: '四种做法与运行结果对照' });
  await expect(result).toContainText('执行一遍：输出 1, -1 · 第 8 行报错：函数 sign 执行到末尾也没有遇到 return，调用它的地方拿不到返回值。');
  await expect(here).toContainText('“有一条路就算”通过了，运行时却出了控制流错误');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('本页报出的错误');
  await expect(page.getByLabel('本页报出的错误，可横向滚动').locator('tbody tr td')).toHaveText([
    '8', 'sign', '缺少 return', '函数 sign 有的路径走到末尾也没有 return；每条路径都要返回一个值。',
  ]);
  const ends = page.getByLabel('每个函数的末尾能不能走到，可横向滚动');
  await expect(ends.locator('tr.fc-bad td')).toHaveText(['sign', '能', '缺少 return']);
  await expect(here).toContainText('函数 sign 的末尾能走到。');

  // The challenge: one more line makes every path return.
  const editor = page.getByLabel('程序代码', { exact: true });
  const code = await editor.inputValue();
  await editor.fill(code.replace('  }\n}\nprint', '  }\n  return 0;\n}\nprint'));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('1 个函数 · 0 个变量声明时没给值 · 没有控制流错误');
  await slider.focus();
  await page.keyboard.press('End');
  for (const name of ['有一条路就算', '本页的检查', '不看常量条件', 'if 也看常量条件']) await expect(row(name)).toHaveText([name, '通过', '通过']);
  await expect(result).toContainText('执行一遍：输出 1, -1, 0 · 正常结束');

  // while (true) without a break never ends; ignoring constants calls the end reachable.
  await picker.selectOption('fc-loop');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 7; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('离开循环 · 第 9 行');
  const exit = page.getByRole('region', { name: '离开循环', exact: true });
  await expect(exit.getByRole('heading', { level: 3 })).toHaveText('第 4 行的循环有哪些出口');
  await expect(exit.locator('dd')).toHaveText(['不会：条件是常量 true', '0 个', '—']);
  await expect(state.locator('.fc-reach')).toHaveText('走不到这里：第 4 行的 while 条件是常量 true，又没有能走到的 break。');
  await page.keyboard.press('End');
  await expect(row('本页的检查')).toHaveText(['本页的检查', '通过', '通过']);
  await expect(row('不看常量条件')).toHaveText(['不看常量条件', '1 个错误：函数 firstSquareAbove 有的路径走到末尾也没有 return；每条路径都要返回一个值。', '拒绝，运行没出错']);

  // if ignores its constant condition for reachability but not for definite assignment.
  await picker.selectOption('fc-ifconst');
  await expect(counts).toHaveText('1 个函数 · 1 个变量声明时没给值 · 本页报出 1 个错误');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('if 后面汇合 · 第 5 行');
  await expect(state.locator('.fc-reach')).toHaveText('按 Java 的可达规则能走到；可条件是常量，确定赋值把这里当作永远走不到，所有变量都算有值。');
  for (let k = 0; k < 6; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('if 后面汇合 · 第 10 行');
  await expect(here).toContainText('不过条件是常量 true，条件不成立的那条路其实永远不会走');
  await expect(snapshot.locator('tbody tr td')).toHaveText(['x', '变量', '有']);
  await page.keyboard.press('End');
  await expect(row('if 也看常量条件')).toHaveText(['if 也看常量条件', '1 个错误：第 11 行的分支执行不到：第 11 行 if 的条件是常量 false。', '拒绝，运行没出错']);

  // Assigned on one path only: the merge drops it, and the read is an error caught before the run.
  await picker.selectOption('fc-assign');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 10; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('if 后面汇合 · 第 13 行');
  await expect(merge.locator('dd')).toHaveText(['走到 if 后面', '走到 if 后面', 'bonus']);
  await expect(snapshot.locator('tr.fc-changed td')).toHaveText(['bonus', '变量', '还没有有变化']);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('错误 · 第 14 行');
  await expect(listing.locator('.fc-note')).toHaveText(['bonus 可能没赋值']);
  await page.keyboard.press('End');
  await expect(row('有一条路就算')).toHaveText(['有一条路就算', '通过', '漏掉']);
  await expect(result).toContainText('执行一遍：输出 1 · 第 14 行报错：读 bonus 时它还没有值。');

  // The exit where the condition is false carries the set from before the loop.
  await picker.selectOption('fc-loopvar');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 8; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('离开循环 · 第 10 行');
  await expect(exit.getByRole('heading', { level: 3 })).toHaveText('第 4 行的循环有哪些出口');
  await expect(exit.locator('dd')).toHaveText(['可以', '0 个', 'last']);

  // Dialect errors come first.
  await editor.fill('func f() {\n  func g() {\n    return 1;\n  }\n  return 1;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('函数只能写在最外层，不能写在函数、语句块、if 或 while 里。');
  await editor.fill('var k = 1;\nfunc f() {\n  return k;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('函数里看不到顶层的变量 k；本页的函数只能用自己的形参和变量。');

  // Narrow screen and keyboard only: a break in a function called from a loop.
  await picker.selectOption('fc-place');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('错误 · 第 4 行');
  await expect(page.getByRole('region', { name: '控制流错误', exact: true })).toContainText('第 4 行的 break 不在循环里；break 和 continue 只能写在本函数的循环里。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  for (const name of ['有一条路就算', '本页的检查', '不看常量条件', 'if 也看常量条件']) await expect(row(name).nth(2)).toHaveText('提前发现');
  await expect(result).toContainText('执行一遍：输出 1, 2, 3 · 第 4 行报错：break 不在循环里，运行到这里不知道该跳到哪里。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 43 follows lab 08 on the middle route, opens with a missing return and cites lecture 04', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 43 控制流检查' }).click();
  await expect(page).toHaveURL(/lab=flowcheck/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('fc-sign');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 04 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-14');
  await expect(page.locator('.reading-source')).toContainText('第 14.22 节');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page
    .getByRole('button', { name: 'A 检查不计算 i < 3 的值，只知道条件为假时也能离开循环，而那个出口上 last 还没赋过值', exact: true })
    .click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
