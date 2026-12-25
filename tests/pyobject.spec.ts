import { expect, test } from '@playwright/test';

test('running Python: pointers on the stack, one addition for every type and a method of a class', async ({ page }) => {
  await page.goto('/?lab=pyobject');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('字节码里只有一条 BINARY_ADD');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('po-add');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const preset = page.getByLabel('选择一个观察角度');
  const status = page.locator('.po-view strong').first();
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const tries = region('找函数的过程').locator('tbody tr');
  const things = region('堆上的对象').locator('.po-things').first().locator('tbody tr');

  await slider.fill('4');
  await expect(here).toContainText('从常量表取出 2。放上栈的是指针，不是值。');
  await next.click();
  await expect(tries.locator('td')).toHaveText(['int', 'nb_add', 'long_add', '3']);
  await expect(region('<module> 的字节码').locator('li.now .op, tr.now .op, .now .op').first()).toHaveText('BINARY_ADD');
  await slider.fill('10');
  await expect(things.filter({ hasText: '1000' }).locator('td').nth(3)).toHaveText('3');

  await preset.selectOption('po-complex');
  await slider.fill('43');
  await expect(status).toHaveText('准备调用');
  await expect(tries.locator('td:nth-child(3)')).toHaveText(['slot_nb_add', 'SimpleComplex.__add__']);
  await next.click();
  await expect(status).toHaveText('新的栈帧');
  await expect(region('栈帧').locator('.po-frame').first()).toContainText('other → SimpleComplex #6');
  await expect(things.first().locator('td').nth(3)).toHaveText('2 → 3');
  await slider.fill((await slider.getAttribute('max'))!);
  await expect(status).toHaveText('执行完了');
  await expect(region('输出')).toContainText('x: 4, y: 6');
  await expect(region('槽里的函数').locator('tbody tr').first().locator('td').nth(1)).toHaveText('slot_nb_add');
  await page.getByLabel('看哪个对象').selectOption({ label: '#7 SimpleComplex x = 4, y = 6' });
  await expect(region('对象在内存里的样子')).toContainText('合计 48 字节');
});

test('running Python: the other operand, new objects, the order of bases, garbage, errors and the challenge', async ({ page }) => {
  await page.goto('/?lab=pyobject');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const status = page.locator('.po-view strong').first();
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const tries = region('找函数的过程').locator('tbody tr');
  const things = region('堆上的对象').locator('.po-things').first().locator('tbody tr');
  const end = async () => slider.fill((await slider.getAttribute('max'))!);

  await preset.selectOption('po-mixed');
  await slider.fill('38');
  await expect(tries.locator('td:nth-child(3)')).toHaveText(['long_add', 'slot_nb_add', 'Meters.__radd__']);
  await expect(tries.first().locator('td').last()).toHaveText('NotImplemented');
  await end();
  await expect(status).toHaveText('因为异常停下');
  await expect(region('报错信息')).toContainText("TypeError: unsupported operand type(s) for +: 'Meters' and 'int'");

  await preset.selectOption('po-create');
  await slider.fill('9');
  await expect(status).toHaveText('① 造对象');
  await slider.fill('10');
  await expect(status).toHaveText('② 初始化');
  await expect(tries.locator('td:nth-child(2)')).toHaveText(['tp_call', 'tp_new', 'tp_init']);

  await preset.selectOption('po-mro');
  await end();
  await expect(region('类型和基类').locator('tbody tr').filter({ hasText: 'Left, Right' })).toContainText('Both → Left → Right → Base → object');

  await preset.selectOption('po-cycle');
  await end();
  await expect(things.filter({ hasText: '没有名字能走到它' })).toHaveCount(2);

  // The challenge: two lines in __add__ and one that gives the same function a second name.
  await preset.selectOption('po-complex');
  const editor = page.getByRole('textbox', { name: 'Python 程序' });
  const apply = page.getByRole('button', { name: '执行', exact: true });
  const source = await editor.inputValue();
  await editor.fill(`${source.replace('    def __add__(self, other):\n', '    def __add__(self, other):\n        if isinstance(other, int):\n            other = SimpleComplex(other, 0)\n').replace('\na = ', '\n    __radd__ = __add__\na = ')}\nprint(a + 5)\nprint(5 + a)`);
  await expect(page.getByText('程序已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await end();
  await expect(region('输出').locator('pre')).toHaveText('x: 4, y: 6\nx: 6, y: 2\nx: 6, y: 2');

  await editor.fill('import os');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('这一页的 Python 没有 import');
});

test('lab 77 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=pyobject');
  await expect(page.getByText('Python 程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['po-complex', 'po-subclass', 'po-size', 'po-cycle', 'po-error']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 5) {
      await slider.fill(String(Math.min(step + 4, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 77 Python 的对象、类型和协议';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 71 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=pyobject/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 19 讲');
  await expect(source.locator('a[href*="datamodel"]')).toBeVisible();
});
