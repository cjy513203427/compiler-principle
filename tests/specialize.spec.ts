import { expect, test } from '@playwright/test';

test('method specialization: jumps, types block by block, compiled versions and the five ways compared', async ({ page }) => {
  await page.goto('/?lab=specialize');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('函数里一个类型也没写');
  const angle = page.getByLabel('选择一个观察角度');
  await expect(angle).toHaveValue('sp-foo');
  await angle.selectOption('sp-total');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.sp-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  await expect(status).toHaveText('降低成跳转');
  await expect(page.locator('.sp-status span')).toHaveText('函数 1 个 · 编译了 2 份 · 看类型 3 次');
  await expect(region('total(x, n) 降低以后').getByRole('listitem')).toHaveText(['#1%1s = 0%2i = 1goto #2', '#2%3i <= n%3 ? goto #3 : goto #4', '#3%4s = s + x%5i = i + 1goto #2', '#4return s']);

  await next.click();
  await expect(status).toHaveText('推断类型');
  await expect(here).toContainText('推断 total(::Int64, ::Int64)：看块 1。接下来要看：块 2。');

  // The second look at the top of the loop: s may now be a floating-point number.
  await slider.fill('11');
  await expect(here).toContainText('推断 total(::Float64, ::Int64)：第 2 次看块 2。进入时和上次不同的是：s::Union{Float64, Int64}。');
  await expect(region('变量在块 2 里的类型').locator('.sp-changed')).toHaveText('sUnion{Float64, Int64}和上次不同Union{Float64, Int64}');
  await expect(region('源程序').locator('mark')).toHaveText('i <= n');

  await slider.fill('14');
  await expect(status).toHaveText('一份编译好的代码');
  await expect(here).toContainText('返回值可能是 Union{Float64, Int64}，它不是类型稳定的。要看一眼类型再选代码的操作：1 个。');
  await expect(region('total(::Float64, ::Int64) 编译成的代码').locator('.sp-split')).toHaveText('#3%4 s = s + xFloat64看一眼类型，2 种情况各有一段代码');

  await slider.fill('15');
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('结果')).toHaveText(['结果', '正确', '正确', '算错了', '正确', '正确']);
  await expect(row('运行时看了几次类型')).toHaveText(['运行时看了几次类型', '48', '10', '0', '3', '3']);
  await expect(region('“每组类型一份：循环只看一遍”的结果')).toContainText('输出：6、4886673877607907328');
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('ArrowDown');
  await expect(region('“每组类型一份：推断到不再变化”的结果')).toContainText('和逐句解释的结果一样');
});

test('fields without types, inlining, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=specialize');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('Julia 程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '按五种做法执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('sp-field');
  await slider.fill('2');
  await expect(region('twice(::Loose) 编译成的代码').locator('.sp-dynamic')).toHaveText('%3 %1 + %2Any运行时按类型查方法');

  // The challenge: an abstract type does not help, a concrete one does.
  await editor.fill((await editor.inputValue()).replace('  value\n', '  value::Real\n'));
  await expect(page.getByText('程序已修改。按五种做法执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await slider.fill('2');
  await expect(region('twice(::Loose) 编译成的代码').locator('.sp-dynamic')).toHaveCount(1);
  await editor.fill((await editor.inputValue()).replace('value::Real', 'value::Float64'));
  await apply.click();
  await slider.fill('2');
  await expect(region('twice(::Loose) 编译成的代码').locator('tbody tr').nth(2)).toHaveText('%3 %1 + %2Float64add_float');

  await angle.selectOption('sp-inline');
  await toEnd();
  await expect(region('这一步')).toContainText('内联以后，真正执行的调用从 16 次减到 1 次。');
  await page.getByLabel('查看哪一种做法').selectOption('inline');
  await expect(region('sum_norms(::Int64) 编译成的代码')).toContainText('内联进来的函数：norm2、square。');

  await angle.selectOption('sp-countdown');
  await slider.fill('4');
  await expect(region('这一步')).toContainText('它调用了自己，上一遍得到的结果变了，所以从头再来，这是第 2 遍。');

  await editor.fill('println(1)');
  await apply.click();
  await expect(region('这一步')).toContainText('程序没有调用自己定义的函数，也就没有编译什么。');
  await editor.fill('f(x) = div(x, 0)\nf(1)');
  await apply.click();
  await toEnd();
  await expect(region('这一步')).toContainText('程序在这里停下：');
  await editor.fill('for i in 1');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有 for');
});

test('lab 67 fits a phone, sits after lab 66 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=specialize');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['sp-foo', 'sp-isa', 'sp-root']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 67 方法特化' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 67 方法特化')).toBe(names.indexOf('打开实验 66 多重分派') + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=specialize/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 22、23 讲');
  await expect(source.getByRole('link', { name: /Inference/ })).toHaveAttribute('href', /docs\.julialang\.org/);
  await expect(source.getByRole('link', { name: /inlining\.jl/ })).toHaveAttribute('href', /JuliaLang/);
});
