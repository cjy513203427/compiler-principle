import { expect, test } from '@playwright/test';

test('virtual methods and polymorphic inlining: method tables, class hierarchy, type profile, guards and a version without a fallback', async ({ page }) => {
  await page.goto('/?lab=devirt');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('子类可以换掉父类的方法，编译时不知道会调用哪一个。这样的方法还能内联吗？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('dv-shapes');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const card = page.getByRole('region', { name: '这一版的运行结果', exact: true });
  const tables = page.getByLabel('每个类的方法表，可横向滚动');
  const main = page.getByLabel('main 的指令，可横向滚动');
  const chips = (n: number) => page.getByRole('list', { name: `第 ${n} 行的方法调用`, exact: true }).getByRole('listitem');
  const same = '和参考执行一致';

  // One method table per class: overriding keeps the index and replaces the entry.
  await expect(status).toHaveText('类层次与方法表');
  await expect(counts).toHaveText('3 个类 · 1 处方法调用 · 间接调用 60 → 0 次');
  await expect(tables.locator('tbody tr').nth(2).locator('td')).toHaveText(['Rect', 'Shape', 'w, h', '0 Rect.area']);

  // Virtual dispatch takes three instructions; the class hierarchy does not help with three implementations.
  await next.click();
  await expect(status).toHaveText('版本 · 全部虚分派');
  await expect(card.locator('dd')).toHaveText([
    '间接调用 60 次，直接调用 0 次，执行内联的方法体 0 次', '这一版不测试类型', '读了 120 次', '代码一共 29 条，执行了 1048 条', '输出 560 · 正常结束，返回 0', same,
  ]);
  await expect(main.locator('tbody tr', { hasText: 'call *t6(s)' }).locator('td')).toHaveText(['15', '25', 't7 = call *t6(s)', '虚分派 area']);
  await expect(chips(25)).toHaveText(['s.area() 虚分派：不做分析']);
  await next.click();
  await expect(here).toContainText('这段程序里一处也没有减掉：1 处虚调用，每处都不止一种实现。');
  await expect(chips(25)).toHaveText(['s.area() 虚分派：不止一种实现']);

  // The profile of the first 20 calls, then what each version makes of it.
  await next.click();
  await expect(status).toHaveText('类型统计');
  await expect(page.getByLabel('每个调用点的类型统计，可横向滚动').locator('tbody td')).toHaveText(['25', 's.area()', '3', 'Square 13 次、Rect 7 次', '60']);
  await next.click();
  await expect(status).toHaveText('调用点 · 第 25 行');
  const classes = page.getByLabel('这个调用点来过的类，可横向滚动');
  await expect(classes.locator('tbody tr').first().locator('td')).toHaveText(['Square', 'Square.area', '13', '40', '67%']);
  await expect(classes.locator('tbody tr').nth(1).locator('td')).toHaveText(['Rect', 'Rect.area', '7', '20', '33%']);
  await next.click();
  await expect(status).toHaveText('版本 · 只猜一个类');
  await expect(here).toContainText('运行时做了 60 次测试，间接调用剩 20 次，其中 20 次是没猜中、退回来的。');
  await next.click();
  await expect(status).toHaveText('版本 · 多态内联');
  await expect(here).toContainText('运行时做了 80 次测试，每次调用都猜中了，一次间接调用也不剩。代码从 34 条指令变成 39 条。');
  await expect(main.locator('tbody tr').nth(15).locator('td')).toHaveText(['14', '25', 'if t5 != Square goto L3', '测试类型：Square']);
  await expect(main.locator('tbody tr').nth(16).locator('td')).toHaveText(['', '25', '内联 Square.area', '']);
  await expect(main.locator('tbody tr').nth(17).locator('td')).toHaveText(['15', '8', 't7 = s.w', '']);
  await expect(main.locator('tbody tr', { hasText: 'call *t11(s)' }).locator('td')).toHaveText(['25', '25', 't6 = call *t11(s)', '退路：虚分派 area']);
  await expect(chips(25)).toHaveText(['s.area() 是 Square 就内联 Square.area；是 Rect 就内联 Rect.area；否则虚分派']);

  // Books and pens inherit one implementation: a method test recognizes both, a class test does not reach Food.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await picker.selectOption('dv-inherit');
  await expect(tables.locator('tbody tr').nth(1).locator('td')).toHaveText(['Book', 'Item', 'price', '0 Item.total继承']);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('六个版本对照');
  const compare = page.getByLabel('六个版本的调用与代码，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['版本', '判定', '间接调用', '直接调用', '内联执行', '测试', '退回虚分派', '读方法表', '执行的指令', '代码指令']);
  await expect(row('全部虚分派')).toHaveText(['全部虚分派', same, '60', '0', '0', '0', '0', '120', '1166', '28']);
  await expect(row('只猜一个类')).toHaveText(['只猜一个类', same, '40', '0', '20', '60', '40', '100', '1186', '31']);
  await expect(row('多态内联')).toHaveText(['多态内联', same, '20', '0', '40', '100', '20', '80', '1186', '34']);
  await expect(row('测试方法而不是类')).toHaveText(['测试方法而不是类', same, '0', '0', '60', '80', '0', '120', '1186', '36']);
  await expect(row('去掉退路')).toHaveText(['去掉退路（故意写错）', '和参考执行不同', '0', '0', '60', '60', '0', '60', '1026', '30']);
  await expect(compare.locator('tr.dv-bad td:first-child')).toHaveText(['去掉退路（故意写错）']);
  await expect(page.getByRole('region', { name: '六个版本对照', exact: true })).toContainText('参考执行（顺着父类找方法，不用方法表）：输出 880 · 正常结束，返回 0');

  // Types change after the profile: the fallback saves the result, dropping it prints 120.
  await picker.selectOption('dv-drift');
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('版本 · 去掉退路（故意写错）');
  await expect(here).toContainText('第 22 行来了一个 Disc 对象，却执行了 Square.area；这样错了 10 次。结果：和参考执行不同。');
  await expect(card.locator('dd').nth(1)).toHaveText('测试 0 次；没有退路，执行了错的方法 10 次');
  await expect(card.locator('dd').nth(4)).toHaveText('输出 120 · 正常结束，返回 0');
  await expect(chips(22)).toHaveText(['s.area() 不测试就内联 Square.area']);
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowLeft');
  await expect(classes.locator('tr.dv-late td')).toHaveText(['Disc', 'Disc.area', '没见过', '10', '33%']);

  // Counting 25 calls instead of 20 lets the profile see Disc too.
  const editor = page.getByLabel('带继承的程序代码', { exact: true });
  const drift = await editor.inputValue();
  await editor.fill(drift.replace('hot=20', 'hot=25'));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('3 个类 · 1 处方法调用 · 间接调用 30 → 0 次');

  // Errors: an unreadable setting, and overriding a final method.
  await editor.fill(drift.replace('hot=20', 'hto=20'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('内联的设置写成 // inline hot=20 kinds=2 size=12，看不懂「hto=20」。');
  await picker.selectOption('dv-template');
  const template = await editor.inputValue();
  await editor.fill(template.replace('class Add extends Task {', 'class Add extends Task {\n  int run() { return 1; }'));
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('run 是 final 方法，子类不能覆盖。');

  // Narrow screen and keyboard only: inlining run twice tells the two copies of step() apart.
  await editor.fill(template);
  await editor.press('Control+Enter');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('版本 · 类层次分析');
  await expect(here).toContainText('间接调用从 100 次变成 0 次，执行的指令从 933 条变成 483 条。');
  await expect(main.locator('tr.dv-inline td:nth-child(3)')).toHaveText(['内联 Task.run', '内联 Task.before', '内联 Add.step', '内联 Task.run', '内联 Task.before', '内联 Twice.step']);
  await expect(chips(21)).toHaveText(['a.run() 内联 Task.run', 'b.run() 内联 Task.run']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('六个版本对照');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // A null object stops every version on the same line, even where the inlined body reads no field.
  await picker.selectOption('dv-null');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('region', { name: '六个版本对照', exact: true })).toContainText('输出 240 · 第 23 行报错：空引用：调用方法 code 时对象是 null。');
  await expect(compare.locator('tbody td:nth-child(2)')).toHaveText([same, same, same, same, same, same]);
});

test('lab 46 ends the backend route after lab 37, opens with two shapes and cites lecture 15', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 46 虚方法与多态内联' }).click();
  await expect(page).toHaveURL(/lab=devirt/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('dv-shapes');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 15 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-15');
  await expect(page.locator('.reading-source')).toContainText('Guarded Devirtualization');
  await expect(page.locator('.reading-source')).toContainText('没有读到原文');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 先测试对象是不是 Square，是就执行内联的方法体，不是就照旧虚分派', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
