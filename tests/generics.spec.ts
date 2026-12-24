import { expect, test } from '@playwright/test';

test('generics: a copy per type, a copy per layout, dictionaries, erasure and the run', async ({ page }) => {
  await page.goto('/?lab=generics');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('同一个函数要处理大小不同的类型，编译器该生成几份代码？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('gen-larger');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.gen-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const rows = (name: string) => page.getByRole('region', { name, exact: true }).locator('tbody tr');

  // The body alone does not say how big a T is.
  await expect(status).toHaveText('检查函数体');
  await expect(page.locator('.gen-status span')).toHaveText('泛型函数 1 个 · 副本：单态化 2，按布局 2，传字典 1，类型擦除 1');
  await expect(rows('larger 的变量有多大').first().locator('td')).toHaveText(['a', 'T', 'size(T)']);

  // Type arguments are read off the arguments.
  await slider.fill('2');
  await expect(status).toHaveText('推出类型实参');
  await expect(rows('这次调用的类型实参').first().locator('td')).toHaveText(['a', 'T', 'Point(3, 4)', 'Point']);
  await expect(page.locator('.gen-found li')).toHaveText('T = Point约束 Order 由 impl Order for Point 保证');

  // The list of copies.
  await next.click();
  await next.click();
  await expect(status).toHaveText('单态化 · 列出要做的副本');
  await expect(rows('要做的副本').nth(0).locator('td')).toHaveText(['larger<int>', '正在编译', 'main']);
  await expect(rows('要做的副本').nth(1).locator('td')).toHaveText(['larger<Point>', '在清单上', 'main']);
  await next.click();
  await expect(page.getByRole('list', { name: 'larger<Point>(a:2, b:2) 的代码：4 条' }).getByRole('listitem')).toHaveText([
    '1t1 = Point.before(a, b)', '2if not t1 goto L1', '3return b:2', 'L1:', '4return a:2',
  ]);

  // One copy with a dictionary, then references with bridge methods.
  await slider.fill('8');
  await expect(status).toHaveText('传字典');
  await expect(rows('编译时排好的字典').nth(1).locator('td')).toHaveText(['&Point', '2', 'Point.before']);
  await expect(page.getByRole('list', { name: 'larger(D#T; a:#T, b:#T) 的代码：5 条' }).getByRole('listitem').first()).toHaveText('1#T = D#T.size');
  await next.click();
  await expect(status).toHaveText('类型擦除');
  await page.getByText('Point.before(a, b) 的桥接方法：3 条').click();
  await expect(page.getByRole('list', { name: 'Point.before(a, b) 的桥接方法：3 条' }).getByRole('listitem').first()).toHaveText('1t1 = (Point) b');

  // The same call as every version passes it.
  await slider.fill('11');
  await expect(here).toContainText('传字典时，函数从字典里读到 size(T) = 2，才知道要搬几格。');
  const call = rows('第 2 次调用泛型函数：larger');
  await expect(call.nth(0).locator('.gen-cell')).toHaveText(['3', '4', '5', '1', '5', '1']);
  await expect(call.nth(2).locator('.gen-cell')).toHaveText(['&Point', '3', '4', '5', '1', '5', '1']);
  await expect(call.nth(3).locator('.gen-cell')).toHaveText(['→Point(3, 4)', '→Point(5, 1)', '→Point(5, 1)']);
  await expect(call.nth(4).locator('.gen-cell')).toHaveText(['&Point', '3', '5', '5']);

  // The careless version, and every version picked with the keyboard in the comparison.
  await next.click();
  await expect(page.getByRole('region', { name: '“当成都是一格（故意写错）”的运行结果' })).toContainText('应该是 5 5 1');
  await next.click();
  await expect(status).toHaveText('五种做法的对照');
  const compare = page.getByRole('region', { name: '五种做法的对照', exact: true });
  const row = (label: string) => compare.locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('输出')).toHaveText(['输出', '5 5 1', '5 5 1', '5 5 1', '5 5 1', '5 5 0']);
  await expect(row('核对类型')).toHaveText(['核对类型', '0', '0', '0', '4', '0']);
  const pick = page.getByLabel('查看哪一种做法');
  await pick.focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('region', { name: '“单态化”的运行结果' })).toContainText('和直接走语法树的解释器一样');
});

test('types with the same layout share a copy, and copies without end are reported', async ({ page }) => {
  await page.goto('/?lab=generics');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('泛型程序代码', { exact: true });
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const groups = page.getByRole('region', { name: '哪些类型合用一份' }).locator('tbody tr');
  await page.getByLabel('选择一个观察角度').selectOption('gen-shape');
  await slider.fill('9');
  await expect(groups).toHaveCount(2);
  await expect(groups.first().locator('td')).toHaveText(['larger[int int]', 'larger<Version>larger<Box>']);

  // The challenge: with a second field Price has the same layout as the others.
  const code = await editor.inputValue();
  await editor.fill(code.replace('int cents;', 'int cents; int tax;').replace('Price(250)', 'Price(250, 0)').replace('Price(199)', 'Price(199, 0)'));
  await expect(page.getByText('程序已修改。用五种做法编译后更新右侧结果。')).toBeVisible();
  await page.getByRole('button', { name: '用五种做法编译' }).click();
  await slider.fill('9');
  await expect(groups).toHaveCount(1);
  await expect(groups.first().locator('td')).toHaveText(['larger[int int]', 'larger<Version>larger<Box>larger<Price>']);

  // Every copy needs a bigger one: two versions cannot compile, two still run.
  await page.getByLabel('选择一个观察角度').selectOption('gen-nest');
  await slider.fill('7');
  await expect(here).toContainText('每一份 nest 都要一份类型更大的 nest，副本永远做不完。编译停在这里。');
  await expect(page.getByRole('region', { name: '要做的副本' }).locator('tbody tr').last().locator('td').nth(1)).toHaveText('不再做了');
  await slider.fill('17');
  const output = page.getByRole('region', { name: '五种做法的对照', exact: true }).locator('tbody tr').first().locator('td');
  await expect(output).toHaveText(['输出', '编译不出来', '编译不出来', '3', '3', '3']);

  // Mistakes are reported at their place.
  await editor.fill('T sum<T>(T a, T b) { return a + b; }\nprint(sum(1, 2));');
  await page.getByRole('button', { name: '用五种做法编译' }).click();
  await expect(page.getByRole('alert')).toContainText('只知道它的类型是 T，不知道能不能做 +。');
});

test('lab 59 fits a phone, sits after lab 42 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=generics');
  await page.getByLabel('选择一个观察角度').selectOption('gen-chain');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const step of ['0', '6', '12', '17', '18', '19', '20', '23', '26', '27']) {
    await slider.fill(step);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 59 泛型的实现' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label')));
  expect(names.indexOf('打开实验 59 泛型的实现')).toBe(names.findIndex((name) => name?.endsWith(' 类型推断')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=generics/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 37 讲');
  await expect(source.getByRole('link', { name: /collector\.rs/ })).toHaveAttribute('href', /rust-lang/);
  await expect(source.getByRole('link', { name: /TransTypes\.java/ })).toBeVisible();
});
