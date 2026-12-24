import { expect, test } from '@playwright/test';

test('variance: subtypes, one place under three sets of rules, and the five runs', async ({ page }) => {
  await page.goto('/?lab=variance');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('猫是动物，装着猫的列表能不能当成装着动物的列表用？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('va-adopt');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.va-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const rows = (name: string) => page.getByRole('region', { name, exact: true }).locator('tbody tr');
  const marked = page.getByRole('list', { name: '程序，标出这一步说到的行' }).locator('.va-marked');

  // The parent's fields come first, so a cat can be read as an animal.
  await expect(status).toHaveText('类和子类型');
  await expect(page.locator('.va-status span')).toHaveText('类 3 个 · 类型参数 0 个 · 五种规则里有 3 种放它通过编译');
  await expect(rows('每个类的对象里有什么').nth(1).locator('td')).toHaveText(['Cat', 'Animal', '0 weight: int1 lives: int']);

  // One place, asked layer by layer and under the three sets of rules.
  await next.click();
  await expect(status).toHaveText('检查一处');
  await expect(here).toContainText('第 10 行把 cats 传给 adopt 的形参 all：List<Cat> 要当成 List<Animal> 用。');
  await expect(marked).toHaveText('10adopt(cats);传给 adopt 的形参 all');
  const tree = page.getByRole('region', { name: '能不能顶替，一层一层问下去' });
  await expect(tree.locator('li').last()).toHaveText('列表的元素（不变的）Cat = Animal不成立这个位置要求两边完全相同，它们不同。');
  const verdicts = rows('三套规则怎样看这一处').locator('td:last-child');
  await expect(verdicts).toHaveText(['不让过', '不让过', '放过']);

  // The runs: stopped on writing, stopped on reading, and a wrong number without a word.
  await slider.fill('4');
  await expect(status).toHaveText('都当协变，写入时核对');
  await expect(rows('真正的类型和写着的类型不同时').locator('td')).toHaveText(['6', '往列表末尾添', 'List<Animal>', 'List<Cat>', 'Dog(20, 3)', '核对不过，停下']);
  await next.click();
  await expect(page.getByRole('region', { name: '“都当协变，读出时核对”的结果' })).toContainText('这里要的是 Cat，取出来的却是 Dog(20, 3)');
  await expect(marked).toContainText('print(cats[1].lives);');
  await next.click();
  const careless = page.getByRole('region', { name: '“都当协变，不核对（故意写错）”的结果' });
  await expect(careless).toContainText('输出：3');
  await expect(careless).toContainText('不看类型的解释器在这里会报错：Dog 没有字段 lives。');

  // The comparison, with a version picked from the keyboard.
  await next.click();
  await expect(status).toHaveText('五种规则的对照');
  const compare = page.getByRole('region', { name: '五种规则的对照', exact: true });
  const row = (label: string) => compare.locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('结果')).toHaveText(['结果', '编译不过', '编译不过', '写入时停下', '读出时停下', '结果错了']);
  await expect(row('放错地方的值')).toHaveText(['放错地方的值', '—', '—', '0', '1', '1']);
  const pick = page.getByLabel('查看哪一种规则');
  await pick.focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('region', { name: '“只认相同”的结果' })).toContainText('没有编译出来，第 10 行');
});

test('the variance of a class follows from its fields, and out and in are respected', async ({ page }) => {
  await page.goto('/?lab=variance');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('子类型程序代码', { exact: true });
  const check = page.getByRole('button', { name: '用五种规则检查' });
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  await page.getByLabel('选择一个观察角度').selectOption('va-twice');
  await slider.fill('1');
  await expect(region('Panel 的 T 出现在哪里').locator('.va-turns li')).toHaveText(['只读的字段：协变的', 'Judge 的类型参数 T：逆变的', 'Judge 的类型参数 T：逆变的']);
  await expect(here).toContainText('到第 2 轮才定下来');
  await expect(region('反复算到不再变化').locator('tbody tr').first().locator('td')).toHaveText(['Panel<T>', '没有用到', '没有用到', '协变的', '协变的']);

  // One field that can be changed is enough to make the class invariant.
  await editor.fill((await editor.inputValue()).replace('{ T first;', '{ var T first;'));
  await expect(page.getByText('程序已修改。用五种规则检查后更新右侧结果。')).toBeVisible();
  await check.click();
  await slider.fill('3');
  await expect(here).toContainText('写了 var 的字段能读也能改，一处就够定成不变。');

  // The challenge: nothing may be put into a list that is only read.
  await page.getByLabel('选择一个观察角度').selectOption('va-total');
  await editor.fill((await editor.inputValue()).replace('  return sum;', '  push(all, Dog(20, 3));\n  return sum;'));
  await check.click();
  await slider.fill(await slider.getAttribute('max') ?? '');
  await page.getByLabel('查看哪一种规则').selectOption('variance');
  await expect(region('“按型变检查”的结果')).toContainText('没有编译出来，第 12 行：all 的类型是 List<out Animal>，只能读，不能往里放');
  await page.getByLabel('查看哪一种规则').selectOption('store');
  await expect(region('“都当协变，写入时核对”的结果')).toContainText('输出：—');

  // Mistakes that have nothing to do with subtypes are reported at their place.
  await editor.fill('class Box<T> { int size; }\nprint(1);');
  await check.click();
  await expect(page.getByRole('alert')).toContainText('Box 的类型参数 T 没有真正用到');
});

test('lab 60 fits a phone, sits after lab 59 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=variance');
  await page.getByLabel('选择一个观察角度').selectOption('va-twice');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (let step = 0; step <= last; step++) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(step)).toBe(true);
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 60 子类型与型变' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label')));
  expect(names.indexOf('打开实验 60 子类型与型变')).toBe(names.indexOf('打开实验 59 泛型的实现') + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=variance/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 37 讲');
  await expect(source.getByRole('link', { name: /rustc-dev-guide/ })).toHaveAttribute('href', /rust-lang/);
  await expect(source.getByRole('link', { name: /Types\.java/ })).toHaveAttribute('href', /openjdk/);
});
