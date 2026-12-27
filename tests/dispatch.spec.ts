import { expect, test } from '@playwright/test';

test('multiple dispatch: the tree of types, the methods, each call and the five rules', async ({ page }) => {
  await page.goto('/?lab=dispatch');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('同一个函数写了好几份');
  const angle = page.getByLabel('选择一个观察角度');
  await expect(angle).toHaveValue('jd-foo');
  await angle.selectOption('jd-meet');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.jd-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  await expect(status).toHaveText('类型排成一棵树');
  await expect(page.locator('.jd-status span')).toHaveText('函数 2 个 · 方法 4 个 · 调用 6 次');
  await expect(region('类型的树').locator('.jd-own')).toHaveText(['Shape', 'Circle', 'Square']);
  await expect(region('类型的树').locator('.jd-own.jd-abstract')).toHaveText('Shape');

  await next.click();
  await expect(status).toHaveText('每个函数有哪些方法');
  await expect(region('函数 meet 的方法').locator('tbody tr')).toHaveText(['(1)meet(x::Shape, y::Shape)——', '(2)meet(x::Circle, y::Shape)(1)—', '(3)meet(x::Circle, y::Circle)(1)、(2)—']);

  // Every method of the function is checked, argument by argument.
  await slider.fill('5');
  await expect(status).toHaveText('选一个方法');
  await expect(here).toContainText('调用 meet(Circle(1), Square(2))，实参的类型是 (Circle, Square)。合适的方法：(1)、(2)。其中 (2) 的每个参数都不比别的宽');
  const rows = region('逐个检查 meet 的方法').locator('tbody tr');
  await expect(rows.nth(1)).toHaveText('(2) meet(x::Circle, y::Shape)最具体，执行它✓ Circle <: Circle✓ Square <: Shape');
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(rows.nth(2)).toHaveText('(3) meet(x::Circle, y::Circle)不合适✓ Circle <: Circle✗ Square 不属于 Circle');
  await expect(region('源程序').locator('mark')).toHaveText('meet(x, y)');

  await slider.fill('8');
  await expect(status).toHaveText('五种规则的对照');
  const row = (label: string) => region('五种规则的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('结果')).toHaveText(['结果', '不同', '不同', '不同', '和 Julia 一样', '和 Julia 一样']);
  await expect(row('运行时逐个看过的方法')).toHaveText(['运行时逐个看过的方法', '0', '查类的表', '6', '12', '12']);
  const call = region('“重载：编译时按声明的类型选”在每个调用处选了什么').locator('tbody tr').first();
  await expect(call).toHaveText('16meet(x, y)(Shape, Shape)(1) meet(x::Shape, y::Shape)');
  await expect(region('“重载：编译时按声明的类型选”的结果')).toContainText('Julia 的输出是：two circles、a circle and a shape、any two shapes');
  await page.getByLabel('查看哪一种规则').focus();
  await page.keyboard.press('ArrowDown');
  await expect(region('“单一分派：运行时只看第一个实参”的结果')).toContainText('输出：a circle and a shape、a circle and a shape、any two shapes');
});

test('a tie between two methods, the challenge, remembered choices and messages', async ({ page }) => {
  await page.goto('/?lab=dispatch');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('Julia 程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '按五种规则执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('jd-tie');
  await slider.fill('1');
  await expect(region('函数 meet 的方法')).toContainText('再定义一个 meet(::Circle, ::Circle)，(1) 和 (2) 之间就分得清了。');
  await slider.fill('4');
  await expect(region('逐个检查 meet 的方法').locator('.jd-tie')).toHaveCount(2);
  await toEnd();
  await expect(region('这一步')).toContainText('Julia 的程序在这里停下：meet(::Circle, ::Circle) 有几个方法都合适，分不出哪个更具体。');

  // The challenge: a method that is narrow on both sides.
  await editor.fill((await editor.inputValue()).replace('\nprintln', '\nmeet(x::Circle, y::Circle) = "two circles"\n\nprintln'));
  await expect(page.getByText('程序已修改。按五种规则执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await page.getByLabel('查看哪一种规则').selectOption('multi');
  await expect(region('“多重分派：取最具体的”的结果')).toContainText('输出：circle first、circle second、two circles');
  await page.getByLabel('查看哪一种规则').selectOption('first');
  await expect(region('“多重分派：取第一个合适的”的结果')).toContainText('输出：circle first、circle second、circle first');

  await angle.selectOption('jd-loop');
  await toEnd();
  await expect(region('这一步')).toContainText('运行时看过的方法：每次都查是 61 个，记住结果是 5 个。');

  await editor.fill('+(a::Int64, b::Int64) = 1');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('要给 + 加方法，先写一行 import Base: +');
  await editor.fill('f(x::Shape) = 1');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('还没有定义类型 Shape；Julia 要求类型先定义、后使用。');
  await editor.fill('f(n) = f(n + 1)\nf(1)');
  await apply.click();
  await toEnd();
  await expect(region('这一步')).toContainText('函数调用超过 60 层，已停止。');
});

test('lab 66 fits a phone, sits after labs 65 and 94 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=dispatch');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['jd-foo', 'jd-tie', 'jd-twice']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 66 多重分派' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  const before = names.indexOf('打开实验 65 带累加器的字节码');
  expect(names.slice(before, before + 3)).toEqual(['打开实验 65 带累加器的字节码', '打开实验 94 逐级降低：a + b 怎样变成机器操作', '打开实验 66 多重分派']);
  await button.click();
  await expect(page).toHaveURL(/lab=dispatch/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 22 讲');
  await expect(source.getByRole('link', { name: /Methods/ })).toHaveAttribute('href', /docs\.julialang\.org/);
  await expect(source.getByRole('link', { name: /gf\.c/ })).toHaveAttribute('href', /JuliaLang/);
});
