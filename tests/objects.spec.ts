import { expect, test } from '@playwright/test';

test('object layout: classes and their tables, pointers that move, and the three ways compared', async ({ page }) => {
  await page.goto('/?lab=objects');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一个类有两个父类');
  const angle = page.getByLabel('选择一个观察角度');
  await expect(angle).toHaveValue('ob-derived');
  await angle.selectOption('ob-tables');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ob-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  await slider.fill('2');
  await expect(status).toHaveText('类的布局');
  await expect(here).toContainText('一个 Tile 占 32 个字节。');
  await expect(here).toContainText('先把 this − 16，再去 Tile::cost。');
  const map = page.getByRole('list', { name: '一个 Tile 的 32 个字节', exact: true }).getByRole('listitem');
  await expect(map).toHaveText(['0vptr', '8side', '12空字节', '16vptr', '24price', '28count']);
  // Cells are as wide as the bytes they take.
  const width = async (index: number) => (await map.nth(index).boundingBox())!.width;
  expect(Math.abs((await width(0)) - 2 * (await width(1)))).toBeLessThan(12);
  const second = region('Tile 的方法表').locator('.ob-table').nth(1);
  await expect(second.getByRole('heading')).toContainText('Tile 里 Priced 的表');
  await expect(second.locator('tbody tr').first()).toHaveText('1cost()this − 16，再去 Tile::cost');

  await next.click();
  await expect(status).toHaveText('执行 main');
  await expect(page.locator('.ob-status span')).toHaveText('第 1 件事，一共 10 件');
  await next.click();
  await expect(region('执行到的代码').getByRole('listitem')).toHaveText(['Tile* → tile', 'Priced* → tile + 16']);
  await next.click();
  await expect(here).toContainText('表里这一项先把 this 从 tile + 16 变成 tile');
  await expect(region('执行到的代码')).toContainText('动态绑定');

  await slider.fill((await slider.getAttribute('max')) ?? '');
  await expect(status).toHaveText('三种做法的对照');
  const row = (label: string) => region('三种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('一个 Tile 占几个字节')).toHaveText(['一个 Tile 占几个字节', '32', '24', '12']);
  await expect(row('一共执行几条指令')).toHaveText(['一共执行几条指令', '67', '100', '59']);
  const call = region('同一次调用');
  await expect(call.locator('.ob-code').nth(1).locator('li')).toHaveCount(11);
  const pick = page.getByLabel('查看哪一次调用');
  await pick.focus();
  for (const letter of 'main') await page.keyboard.press(letter);
  await expect(pick.locator('option:checked')).toHaveText('main · tile.cost()');
  await expect(call.locator('.ob-code').first().locator('li')).toHaveCount(1);
  await expect(region('打印出来的').getByRole('listitem')).toHaveText(['30', '29', '3']);
});

test('null pointers, a way that is not possible, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=objects');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('C++ 代码', { exact: true });
  const apply = page.getByRole('button', { name: '排布局并执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const row = (label: string) => region('三种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');

  await angle.selectOption('ob-cast');
  await slider.fill('7');
  await expect(region('这一步')).toContainText('指针是 nullptr，转换以后还是 nullptr，不能去加减。');

  // Two copies of one base class: a single header cannot tell them apart.
  await angle.selectOption('ob-twice');
  await toEnd();
  await expect(row('一共执行几条指令')).toHaveText(['一共执行几条指令', '51', '做不到', '47']);
  await expect(region('同一个对象')).toContainText('做不到：File 里有两份 Counter，只有一个对象头就分不清是哪一份。');

  // The challenge: the other base class first.
  await angle.selectOption('ob-tables');
  await editor.fill((await editor.inputValue()).replace('public Shape, public Priced', 'public Priced, public Shape'));
  await expect(page.getByText('代码已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(row('一共执行几条指令').nth(1)).toHaveText('66');
  await expect(row('进方法前先改 this 几次').nth(1)).toHaveText('0');

  await editor.fill('class A { public: int x = 1; private: int s = 2; };\nint main() { A a; print(a.s); return 0; }');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('A::s 是 private，只有 A 自己的方法能用。');
});

test('lab 71 fits a phone, sits after devirtualization on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=objects');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ob-tables', 'ob-padding', 'ob-compose']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 71 对象的布局与多重继承' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 71 对象的布局与多重继承')).toBe(names.findIndex((name) => name.startsWith('打开实验 46 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=objects/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 38 讲');
  await expect(source.getByRole('link', { name: /Itanium C\+\+ ABI/ })).toHaveAttribute('href', 'https://itanium-cxx-abi.github.io/cxx-abi/abi.html');
});
