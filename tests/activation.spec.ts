import { expect, test } from '@playwright/test';

test('activation records: lay out memory, run both machines frame by frame and compare their costs', async ({ page }) => {
  await page.goto('/?lab=activation');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('内层函数要用外层函数的变量');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('activation-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('布局');
  await expect(page.locator('.loopopt-status span')).toHaveText('代码 37 条（显示表 43 条） · 3 个函数 · 0 个全局变量');
  await expect(here).toContainText('先排内存：代码区从 0 开始放 37 条指令（显示表的做法要 43 条）');
  await expect(page.getByLabel('内存布局，可横向滚动')).toContainText('启动代码 0–4');
  await next.click();
  await expect(here).toContainText('foo：深度 1，写在最外层；1 个参数、1 个局部变量，栈帧共 6 格。');
  await expect(page.getByLabel('foo 的栈帧格式，可横向滚动')).toContainText('调用者压入空值：foo 写在最外层');

  // The book's example: bar calls foo, so foo's control link points to bar's frame.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('运行');
  await expect(here).toContainText('bar 调用 foo：新栈帧的 fp = 986。控制链接指向调用者 bar 的栈帧（991），访问链接为空：foo 写在最外层。');
  const stack = page.getByLabel('栈上的每一格，可滚动');
  await expect(stack).toContainText('foo 的栈帧 · fp = 986');
  const marked = stack.locator('tbody tr.current');
  await expect(marked).toHaveCount(2);
  await expect(marked.nth(0)).toContainText('foo 的访问链接');
  await expect(marked.nth(1)).toContainText('986 ← fp');
  await expect(marked.nth(1)).toContainText('foo 的控制链接指向 bar 的栈帧');

  // The same moment on the display machine: the old d[1] is saved where the access link would be.
  await page.getByRole('radio', { name: '显示表' }).check();
  await expect(here).toContainText('显示表：d[1] 的旧值');
  await expect(page.getByRole('list', { name: '显示表的代码' })).toContainText('SETD 1');
  await expect(marked.nth(0)).toContainText('foo 的d[1] 的旧值');
  await page.getByRole('radio', { name: '访问链接' }).check();

  // Recursion inside sum: the control link follows the caller, the access link stays on sum.
  await picker.selectOption('activation-recursive');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('add 调用 add：新栈帧的 fp = 980。控制链接指向调用者 add 的栈帧（985），访问链接指向 sum 的栈帧（991）。两条链接指向不同的栈帧。');
  await expect(here).toContainText('访问链接：调用者从自己的栈帧沿访问链接走 1 步，经过 991，压入它。');
  await expect(marked.nth(0)).toContainText('add 的访问链接指向 sum 的栈帧');
  await expect(marked.nth(1)).toContainText('add 的控制链接指向 add 的栈帧');

  // Deep reads in a loop: the display reads less, yet costs more on each call.
  await picker.selectOption('activation-display');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  await expect(here).toContainText('访问链接一共走了 63 步，显示表读了 21 次');
  const compare = page.getByLabel('两种做法的执行对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: label }).locator('td');
  await expect(cells('找外层栈帧时读内存')).toHaveText(['找外层栈帧时读内存', '63', '21']);
  await expect(cells('调用和返回时维护的读写')).toHaveText(['调用和返回时维护的读写', '4（读 0，写 4）', '20（读 8，写 12）']);
  await expect(cells('与直接解释语法树对照')).toHaveText(['与直接解释语法树对照', '一致', '一致']);
  await expect(page.getByRole('region', { name: '两种做法的对照' })).toContainText('两种做法的输出、报错和返回值都与直接解释语法树一致');

  // Recursion without an exit runs out of stack on both machines.
  await picker.selectOption('activation-overflow');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(here).toContainText('程序没有正常结束。栈溢出：栈只有 400 格（地址 600–999），这次调用放不下了。');
  await expect(page.getByRole('region', { name: '两种做法的对照' })).toContainText('没有正常结束，暂不能判定行为一致');
  await expect(cells('最多同时几个栈帧')).toHaveText(['最多同时几个栈帧', '80', '80']);
  await expect(cells('栈最多用了几格')).toHaveText(['栈最多用了几格', '400', '400']);

  // Lexical scope: a function cannot see its caller's variables.
  await picker.selectOption('activation-scope');
  await expect(page.getByRole('alert')).toContainText('这里看不到 a');

  // An edited program runs through the same compiler and both machines.
  const editor = page.getByLabel('嵌套函数程序代码');
  await editor.fill('int main() {\n  int a = 4;\n  int twice(int k) {\n    return a * k;\n  }\n  print(twice(5));\n  return 0;\n}');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(here).toContainText('main 返回 0。找外层变量：访问链接一共走了 1 步，显示表读了 1 次');
  await expect(cells('输出')).toHaveText(['输出', '20', '20']);

  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 33 follows lab 16 in the middle route, opens with the book example and cites lecture 05', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 33 活动记录与访问链接' }).click();
  await expect(page).toHaveURL(/lab=activation/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('activation-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 05 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-10');
  await expect(page.locator('.reading-source')).toContainText('psABI');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B outer 的栈帧', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
