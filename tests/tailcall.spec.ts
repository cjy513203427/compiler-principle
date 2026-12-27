import { expect, test } from '@playwright/test';

test('tail calls: judge each call, rewrite tail recursion, drop leaf frames and compare five runs', async ({ page }) => {
  await page.goto('/?lab=tailcall');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('哪些可以省掉');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('tail-sum');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('降成三地址 IR');
  await next.click();
  await expect(status).toHaveText('判断尾调用');
  await expect(here).toContainText('sum 做的最后一件事就是调用自己');
  await expect(page.getByLabel('每一处调用的判断，可横向滚动')).toContainText('尾递归');
  await next.click();
  await next.click();
  await expect(status).toHaveText('尾递归改成循环');
  await expect(page.getByLabel('sum 改写后的三地址 IR')).toContainText('goto Lstart');
  await next.click();
  await next.click();
  await expect(status).toHaveText('栈帧布局');
  await expect(here).toContainText('放得进 rsp 下方 128 字节的 red zone');
  const optimized = page.getByLabel('sum 的 x86-64 机器代码：机器代码 · 优化后');
  await expect(optimized).toContainText('mov QWORD PTR [rsp - 8], rdi');
  await expect(optimized).not.toContainText('push rbp');
  await expect(page.getByLabel('sum 的 x86-64 机器代码：机器代码 · 每次建栈帧')).toContainText('push rbp');
  // Folded range checks open up on request.
  await expect(optimized).not.toContainText('movabs r11');
  await page.getByLabel('折叠安全检查').uncheck();
  await expect(optimized).toContainText('movabs r11');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('执行与核对');
  const check = page.getByLabel('尾调用优化行为核对');
  await expect(check).toContainText('五个版本的输出与错误都和实验 16 的 VM 一致');
  const cell = (row: number, column: number) => check.locator('tbody tr').nth(row).locator('td').nth(column);
  await expect(cell(0, 3)).toHaveText('11');
  await expect(cell(2, 3)).toHaveText('1');
  await expect(cell(4, 4)).toHaveText('2');
  await expect(cell(3, 5)).toHaveText('728 字节');
  await expect(cell(4, 5)).toHaveText('72 字节');
  await expect(cell(3, 6)).toHaveText('60');
  await expect(cell(4, 6)).toHaveText('5');

  // Tail calls between two functions become jumps; only that version finishes even(41).
  await page.getByLabel('选择一个观察角度').selectOption('tail-mutual');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(check).toContainText('有版本达到上限');
  await expect(cell(0, 2)).toHaveText('达到上限');
  await expect(cell(4, 1)).toHaveText('true, false');
  await expect(cell(4, 4)).toHaveText('2');
  await page.getByLabel('查看的函数').selectOption({ label: 'even' });
  await expect(page.getByLabel('even 的 x86-64 机器代码：机器代码 · 优化后')).toContainText('jmp odd');

  // Lecture 39: the compiler adds the accumulating parameter, and refuses where another order would overflow.
  await page.getByLabel('选择一个观察角度').selectOption('tail-book');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('能不能换次序');
  await expect(page.getByLabel('要证明的范围，可横向滚动').locator('tbody tr').first()).toContainText('2 到 5');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('fact 改写后的三地址 IR')).toContainText('acc = acc * x#0');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cell(2, 3)).toHaveText('1');
  await expect(cell(4, 1)).toHaveText('120');
  await page.getByLabel('选择一个观察角度').selectOption('tail-order');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cell(4, 1)).toHaveText('9007199254740991');
  await expect(check).toContainText('如果硬给它加上累积参数');
  await expect(check).toContainText('和原来的程序不一样');

  // An edited program goes through the same analysis: seven parameters do not fit in registers.
  const editor = page.getByLabel('函数程序代码');
  await editor.fill('int wide(int a, int b, int c, int d, int e, int f, int g) {\n  return a + g;\n}\nprint(wide(1, 2, 3, 4, 5, 6, 7));');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('超过 System V 用寄存器传递的 6 个');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(check).toContainText('执行过的版本，输出与错误都和实验 16 的 VM 一致');
  await expect(cell(4, 8)).toHaveText('跳过');

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider', { name: '当前步骤' })).toHaveValue('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 31 follows lab 22 in the backend route, opens with its own program and cites lecture 07', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 31 尾调用与叶子函数' }).click();
  await expect(page).toHaveURL(/lab=tailcall/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('tail-sum');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 07 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-09');
  await expect(page.locator('.reading-source')).toContainText('foptimize-sibling-calls');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B return gcd(b, a - a / b * b);', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
