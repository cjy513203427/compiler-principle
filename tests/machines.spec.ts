import { expect, test } from '@playwright/test';

test('stack vs register machines: compile each statement twice, run both machines and compare their counts', async ({ page }) => {
  await page.goto('/?lab=machines');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('谁要执行的指令更少');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('machines-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  const stackCode = page.getByRole('list', { name: '栈机代码' });
  const registerCode = page.getByRole('list', { name: '寄存器机代码' });
  await expect(status).toHaveText('编译');
  await expect(page.locator('.loopopt-status span')).toHaveText('栈机 15 条 · 24 字节 ｜ 寄存器机 7 条 · 28 字节');
  await next.click();
  await next.click();
  // print(2 + 3 * 5): the book's post-order code against three register instructions.
  await expect(here).toContainText('后序遍历依次经过');
  await expect(stackCode.locator('.code-row.current code')).toHaveText(['PUSH 2', 'PUSH 3', 'PUSH 5', 'MUL', 'ADD', 'PRINT']);
  await expect(registerCode.locator('.code-row.current code')).toHaveText(['MUL r2, 3, 5', 'ADD r2, 2, r2', 'PRINT r2']);
  await expect(stackCode).toContainText('栈深 2 → 3');
  await expect(page.locator('.machines-meta').first()).toContainText('操作数栈最深 3 格');

  // The loop: one iteration takes 13 stack instructions and 5 register instructions.
  await page.getByLabel('选择一个观察角度').selectOption('machines-loop');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('运行');
  await expect(here).toContainText('运行 while (i < 10)：栈机执行 4 条，寄存器机执行 2 条。');
  await expect(page.getByLabel('栈机这一段执行的指令')).toContainText('JF 17');
  await page.keyboard.press('ArrowRight');
  const registerSteps = page.getByLabel('寄存器机这一段执行的指令');
  await expect(registerSteps).toContainText('ADD r0, r0, r1');
  await expect(registerSteps).toContainText('r0（sum）← 0');
  await expect(page.getByLabel('栈机这一段执行的指令')).toContainText('局部变量 0（sum）← 0');
  await expect(page.getByLabel('栈机的局部变量，可横向滚动')).toContainText('sum');
  await expect(page.getByLabel('寄存器机的寄存器，可横向滚动')).toContainText('临时');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  await expect(here).toContainText('栈机执行 141 条，寄存器机执行 56 条，少 85 条');
  const check = page.getByLabel('栈机与寄存器机行为核对');
  await expect(check).toContainText('两台机器的输出与错误都和实验 06 的 VM 一致');
  const cell = (row: number, column: number) => check.locator('tbody tr').nth(row).locator('td').nth(column);
  await expect(cell(0, 1)).toHaveText('141');
  await expect(cell(0, 2)).toHaveText('87');
  await expect(cell(0, 3)).toHaveText('31');
  await expect(cell(0, 4)).toHaveText('21');
  await expect(cell(1, 1)).toHaveText('56');
  await expect(cell(1, 2)).toHaveText('2');
  await expect(cell(1, 4)).toHaveText('21');
  await expect(cell(1, 7)).toHaveText('45');
  await expect(cell(2, 1)).toHaveText('215');
  const sizes = page.getByLabel('两种代码的大小，可横向滚动');
  await expect(sizes.locator('tbody tr').nth(0)).toContainText('37 字节');
  await expect(sizes.locator('tbody tr').nth(1)).toContainText('36 字节');

  // A deep expression: fewer instructions, yet more bytes for the register machine.
  await page.getByLabel('选择一个观察角度').selectOption('machines-deep');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(sizes.locator('tbody tr').nth(0)).toContainText('41 字节');
  await expect(sizes.locator('tbody tr').nth(0)).toContainText('操作数栈 4 格');
  await expect(sizes.locator('tbody tr').nth(1)).toContainText('52 字节');
  await expect(sizes.locator('tbody tr').nth(1)).toContainText('寄存器 7 个（临时 3 个）');

  // Both machines stop at the same division by zero.
  await page.getByLabel('选择一个观察角度').selectOption('machines-trap');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(check).toContainText('两台机器的输出与错误都和实验 06 的 VM 一致');
  await expect(cell(0, 7)).toHaveText('4, 6, 12');
  await expect(cell(1, 8)).toHaveText('整数除法的除数不能为 0。');

  // An edited program goes through the same compilers: the quiz answer, two register instructions.
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int x = 7;\nint y = 3;\nx = y * 2 + 1;\nprint(x);');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cell(0, 1)).toHaveText('13');
  await expect(cell(1, 1)).toHaveText('6');
  await expect(cell(1, 7)).toHaveText('7');
  await page.locator('.machines-view details summary').click();
  await expect(page.locator('.machines-view details').getByRole('list', { name: '寄存器机代码' })).toContainText('ADD r0, r2, 1');

  // A loop that never ends stops both machines at the budget.
  await editor.fill('int i = 0;\nwhile (true) {\n  i = i + 1;\n}');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(here).toContainText('至少一台机器到达 2000 条指令的上限');
  await expect(check).toContainText('达到上限，暂不能判定行为一致');
  await expect(cell(1, 9)).toHaveText('达到上限，未判定');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 32 follows lab 06 in the middle route, opens with the book examples and cites lecture 05', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 32 栈机与寄存器机' }).click();
  await expect(page).toHaveURL(/lab=machines/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('machines-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 05 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-09');
  await expect(page.locator('.reading-source')).toContainText('Lua 5.0');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 2 条', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
