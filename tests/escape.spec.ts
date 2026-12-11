import { expect, test } from '@playwright/test';

test('escape analysis: lay out objects, replay the connection graph and compare four real runs', async ({ page }) => {
  await page.goto('/?lab=escape');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一个对象只在函数里用一下');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('escape-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('对象布局');
  await expect(page.locator('.loopopt-status span')).toHaveText('1 个类 · 1 处 new · 2 个函数 · 函数之间的摘要算了 1 轮');
  await expect(page.getByLabel('每个类的对象大小，可横向滚动')).toContainText('对象头 16 + 字段 8 = 24，按 8 对齐是 24');

  // The book's example: Person never leaves escapeTest.
  await next.click();
  await expect(status).toHaveText('连接图');
  await expect(here).toContainText('escapeTest 的连接图：1 个引用变量、1 个对象。');
  await expect(page.getByLabel('escapeTest 连接图里的对象，可横向滚动')).toContainText('NoEscape');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('四个版本对照');
  const compare = page.getByLabel('四个版本的执行对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: label }).locator('td');
  await expect(cells('堆上分配（次）')).toHaveText(['堆上分配（次）', '2', '0', '0', '0']);
  await expect(cells('放进栈帧（次）')).toHaveText(['放进栈帧（次）', '0', '2', '0', '0']);
  await expect(cells('读字段 / 写字段')).toHaveText(['读字段 / 写字段', '2 / 4', '2 / 4', '0 / 0', '0 / 0']);
  await expect(cells('与原始版本对照')).toHaveText(['与原始版本对照', '—', '一致', '一致', '一致']);
  const summary = page.getByRole('region', { name: '四个版本的对照' });
  await expect(summary).toContainText('四个版本的输出、报错和返回值都一致');
  await expect(summary).toContainText('放进栈帧的对象，在函数返回后没有再被读写');

  // The program card follows the replay to the last version but lets the reader switch.
  await expect(page.getByRole('radio', { name: '部分逃逸', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: '标量替换', exact: true }).check();
  const scalar = page.getByRole('list', { name: '标量替换版本的程序' });
  await expect(scalar).toContainText('int p_age = age;');
  await expect(scalar).toContainText('p.weight 没人读，不再保留');
  await page.getByRole('radio', { name: '原始', exact: true }).check();
  await expect(page.getByRole('list', { name: '原始程序' })).toContainText('Person#1 NoEscape');

  // Escaping spreads along a field.
  await picker.selectOption('escape-contagion');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('逃逸会传染');
  await expect(here).toContainText('Box#2 是 GlobalEscape，它的字段 p 指向 Point#1，所以 Point#1 也变成 GlobalEscape。');
  await expect(page.getByLabel('main 连接图里的对象，可横向滚动').locator('tbody tr.current')).toHaveCount(2);

  // Summaries across functions settle after two rounds.
  await picker.selectOption('escape-summary');
  await expect(page.locator('.loopopt-status span')).toContainText('函数之间的摘要算了 2 轮');

  // Partial escape: only the one iteration that escapes creates a heap object.
  await picker.selectOption('escape-partial');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('堆上分配（次）')).toHaveText(['堆上分配（次）', '50', '50', '50', '1']);
  await expect(cells('堆上分配（字节）')).toHaveText(['堆上分配（字节）', '1200', '1200', '1200', '24']);
  await expect(cells('其中物化（次）')).toHaveText(['其中物化（次）', '0', '0', '0', '1']);
  await expect(cells('输出')).toHaveText(['输出', '40425, 2401', '40425, 2401', '40425, 2401', '40425, 2401']);
  const partial = page.getByRole('list', { name: '部分逃逸版本的程序' });
  await expect(partial).toContainText('p_obj = new Point(p_x, p_y);');
  await expect(partial).toContainText('物化：p 要在这里逃逸，这时才在堆上真正创建对象。');

  // Errors stay errors after the rewrite.
  await picker.selectOption('escape-null');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('停止状态').nth(4)).toHaveText('空引用：读字段 value 时对象是 null。');
  await expect(summary).toContainText('四个版本的输出、报错和返回值都一致');

  // An edited program goes through the same analysis and runs.
  const editor = page.getByLabel('对象程序代码');
  await editor.fill('class Pair {\n  int a;\n  int b;\n}\nint main() {\n  Pair p = new Pair(3, 4);\n  print(p.a * p.b);\n  return 0;\n}');
  await editor.press('Control+Enter');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('输出')).toHaveText(['输出', '12', '12', '12', '12']);
  await expect(cells('堆上分配（次）')).toHaveText(['堆上分配（次）', '1', '0', '0', '0']);

  // The dialect explains what it does not accept.
  await editor.fill('class Point {\n  int x;\n  int y;\n}\nint main() {\n  Point p = new Point(1);\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('new Point 要按顺序给出 2 个字段的初值，实际给了 1 个。');

  await picker.selectOption('escape-fib');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 34 follows garbage collection in the last route, opens with the book example and cites lecture 15', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 34 逃逸分析与标量替换' }).click();
  await expect(page).toHaveURL(/lab=escape/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('escape-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 15 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-11');
  await expect(page.locator('.reading-source')).toContainText('escape.hpp');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'C GlobalEscape：别人拿到 Box#2 就能读到它', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
