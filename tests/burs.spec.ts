import { expect, test } from '@playwright/test';

test('instruction selection: trees, rules, costs from the leaves up, the state table and both machines', async ({ page }) => {
  await page.goto('/?lab=burs');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('编译器怎样保证挑到的是最省的一种？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('bu-ladder');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const totals = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const result = page.getByRole('region', { name: '这一版的运行结果', exact: true });
  const own = (line: number) => page.getByRole('list', { name: `第 ${line} 行的指令`, exact: true }).getByRole('listitem');
  const picked = page.locator('.bu-code-table tbody tr:not(.bu-total) td:nth-child(2)');

  // Trees and rules.
  await expect(status).toHaveText('语句变成树');
  await expect(totals).toHaveText('8 棵树，37 个节点 · x86 的代价 47 → 18 · ARM 的代价 45 → 24');
  await expect(page.getByRole('img', { name: '「s = y + x * 9」的树，6 个节点', exact: true })).toBeVisible();
  await expect(page.getByLabel('每条语句的树，可横向滚动').locator('tbody tr.current td').nth(1)).toHaveText('s = y + x * 9');
  await next.click();
  await expect(status).toHaveText('机器的规则表');
  const arm = page.getByLabel('ARM 的规则表，可横向滚动').locator('tbody tr');
  await expect(arm).toHaveCount(36);
  await expect(arm.filter({ hasText: 'mla tmp' }).locator('td')).toHaveText(['tmp', 'prod + reg', 'mla tmp, prod, reg', '3']);
  await page.getByText('x86 的规则：36 条').click();
  await expect(page.getByLabel('x86 的规则表，可横向滚动').locator('tbody tr').first()).toBeVisible();

  // One instruction per node, then the largest tile first.
  await next.click();
  await expect(status).toHaveText('ARM · 一个节点一条指令');
  await expect(picked).toHaveText(['mov t1, #9', 'mul t2, x, t1', 'add s, y, t2']);
  await next.click();
  await expect(status).toHaveText('ARM · 最大吞进');
  await expect(here).toContainText('第一条挑的是 mla，一次盖住 4 个节点。一共 2 条指令，代价 4。');
  await expect(page.getByRole('img', { name: '「s = y + x * 9」的树，6 个节点，分成 2 块', exact: true })).toBeVisible();
  await expect(picked).toHaveText(['mov t1, #9', 'mla s, x, t1, y']);
  await expect(own(6)).toHaveText(['mov t1, #9', 'mla s, x, t1, y']);

  // Dynamic programming: one node at a time, then the instructions.
  for (let k = 0; k < 4; k++) await next.click();
  await expect(status).toHaveText('从叶子往上算');
  await expect(here).toContainText('第 4 / 6 个节点：「x * 9」。');
  const tried = page.locator('.bu-candidates tbody tr');
  await expect(tried.filter({ hasText: 'tmp ← reg × odd' }).locator('td')).toHaveText(['tmp ← reg × odd', '1 + reg 0 + odd 0', '1', '留下']);
  await expect(tried.filter({ hasText: 'tmp ← reg × reg' }).locator('td')).toHaveText(['tmp ← reg × reg', '3 + reg 0 + reg 1', '4', '有更省的']);
  for (let k = 0; k < 3; k++) await next.click();
  await expect(status).toHaveText('ARM · 动态规划');
  await expect(here).toContainText('一共 2 条指令，代价 2。比最大吞进省 2。');
  await expect(picked).toHaveText(['add t1, x, x, lsl #3', 'add s, y, t1']);

  // The table that replaces the comparisons, and the other machine.
  await next.click();
  await expect(status).toHaveText('把比较提前做完');
  await expect(page.locator('.bu-work tbody tr').nth(1).locator('td')).toHaveText(['ARM', '544 次', '37 次', '86 个状态，435 格']);
  await next.click();
  await expect(status).toHaveText('x86 · 动态规划');
  await expect(picked).toHaveText(['lea s, [x + x*8]', 'add s, y']);

  // The version that overwrites a variable, then all of them side by side.
  await next.click();
  await expect(status).toHaveText('x86 · 忘了保护变量（故意写错）');
  await expect(here).toContainText('整段程序的代价和动态规划一样，光看代价看不出毛病。第 6 行的 add y, t1 改掉了变量 y。');
  await expect(result.locator('dd')).toHaveText(['18，共执行 9 条指令；读内存 2 次，写 1 次', 'y，第 6 行的 add y, t1', '37, 56, 37；应该是 37, 56, 10', '不一致']);
  await next.click();
  await expect(status).toHaveText('两台机器、四个版本对照');
  const compare = page.getByLabel('各版本的代价，可横向滚动').locator('tbody');
  await expect(compare.locator('td:nth-child(4)')).toHaveText(['47', '19', '18', '18', '45', '26', '24', '24']);
  await expect(compare.locator('tr.bu-bad')).toHaveCount(1);

  // Any statement, machine and version can be inspected.
  const choice = page.getByRole('region', { name: '自己挑一棵树看', exact: true }).getByRole('combobox');
  await choice.nth(0).selectOption({ label: '第 7 行：[&a + i * 4] = [&a + i * 4] * 8' });
  await choice.nth(1).selectOption('x86');
  await expect(picked).toHaveText(['mov t1, [a + i*4]', 'shl t1, 3', 'mov [a + i*4], t1']);
  await choice.nth(2).selectOption('munch');
  await expect(picked).toHaveText(['imul t1, [a + i*4], 8', 'mov [a + i*4], t1']);

  // A cheaper multiplication changes the choice.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('直线程序代码', { exact: true });
  await editor.fill(`cost imul 1;\n${await editor.inputValue()}`);
  await editor.press('Control+Enter');
  await expect(totals).toHaveText('8 棵树，37 个节点 · x86 的代价 37 → 17 · ARM 的代价 45 → 24');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(choice.nth(0)).toHaveValue('3');

  // Errors: a required instruction, and something this language does not have.
  await editor.fill('without mov;\nprint(1);');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('mov 不能去掉：没有它，有的树就盖不住了。');
  await editor.fill('int x = 1;\nwhile (x) x = 0;');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('本页只有一条接一条执行的语句，没有 while。');

  // Narrow screen and keyboard only: the output only matches by luck.
  await picker.selectOption('bu-memory');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('两台机器、四个版本对照');
  await expect(compare.locator('tr.bu-bad td').nth(2)).toHaveText('输出碰巧一样，变量已经错了');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expect(here).toContainText('整段程序的代价比动态规划还少 3，看起来更省。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 48 sits after lab 22 on the backend route, opens with the ladder and cites lecture 08', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 48 指令选择：怎样才最省' }).click();
  await expect(page).toHaveURL(/lab=burs/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('bu-ladder');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 08 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-15');
  await expect(page.locator('.reading-source')).toContainText('iburg');
  await expect(page.locator('.reading-source')).toContainText('Arm 官方手册的网页没有读到正文');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 只说明在这棵树、这张代价表上，最大吞进恰好也最省', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
