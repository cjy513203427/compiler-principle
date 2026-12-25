import { expect, test } from '@playwright/test';

test('compiling Python: two passes over the symbol table, basic blocks, bytes and the code object', async ({ page }) => {
  await page.goto('/?lab=pycompile');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Python 不用声明变量');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('py-class');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.py-view strong').first();
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');

  await expect(status).toHaveText('① 符号表第一遍');
  await expect(region('块的树').locator('li')).toHaveText(['模块', '类 myclass', '函数 __init__', '函数 foo']);
  await slider.fill('3');
  await expect(here).toContainText('函数 foo 是一个块');
  const symbols = region('foo 的符号').locator('tbody tr');
  await expect(symbols.locator('td:last-child')).toHaveText(['20', '20', '18', '16']);
  await expect(region('一个一个记下的标记').locator('li').last()).toContainText('2 → 18');

  await slider.fill('7');
  await expect(status).toHaveText('② 符号表第二遍');
  await expect(symbols.last().locator('td').nth(2)).toHaveText('3 GLOBAL_IMPLICIT');
  await expect(symbols.last().locator('td').nth(3)).toHaveText('6160');

  await slider.fill((await slider.getAttribute('max'))!);
  await expect(status).toHaveText('结果');
  await page.locator('.py-view select').selectOption({ label: 'myclass.foo' });
  await expect(region('myclass.foo 的字节码').locator('.op')).toHaveText(['LOAD_GLOBAL', 'LOAD_FAST', 'LOAD_ATTR', 'BINARY_ADD', 'LOAD_FAST', 'BINARY_ADD', 'STORE_FAST', 'LOAD_FAST', 'RETURN_VALUE']);
  await expect(region('myclass.foo 的各个字段')).toContainText('74 00 7c 00 6a 01 17 00 7c 01 17 00 7d 02 7c 02 53 00');

  // The example of the book with an if: three blocks, then the numbers of the jumps.
  await page.getByLabel('选择一个观察角度').selectOption('py-if');
  await slider.fill('4');
  await expect(status).toHaveText('③ 基本块和指令');
  await expect(here).toContainText('基本块：3，指令：11');
  const jump = (name: string) => region(name).locator('li').filter({ hasText: 'JUMP_FORWARD' });
  await expect(jump('foo 的基本块')).toContainText('→ 基本块 3');
  await next.click();
  await expect(status).toHaveText('④ 汇编');
  await expect(jump('foo 的字节码').locator('.arg')).toHaveText('4');
  await expect(jump('foo 的字节码').locator('.meaning')).toHaveText('→ 18');
});

test('compiling Python: cells, classes in between, peephole changes, errors and the challenge', async ({ page }) => {
  await page.goto('/?lab=pycompile');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const status = page.locator('.py-view strong').first();
  const row = (name: string, symbol: string) => region(`${name} 的符号`).locator('tbody tr').filter({ has: page.locator('td:first-child code', { hasText: new RegExp(`^${symbol}$`) }) });

  await preset.selectOption('py-through');
  await slider.fill('8');
  await expect(here).toContainText('类 Box 里也有 x');
  await expect(row('Box', 'x').locator('td')).toHaveText(['x', '2', '64', '1 LOCAL', '2114']);
  await slider.fill('9');
  await expect(row('outer', 'x').locator('td').nth(2)).toHaveText('5 CELL');

  await preset.selectOption('py-logic');
  await slider.fill('6');
  await expect(status).toHaveText('⑤ 窥孔优化');
  await expect(here).toContainText('那里的条件正好相反');
  await expect(region('pick：第 1 / 2 处').locator('tr.changed td')).toHaveText(['2', 'JUMP_IF_FALSE_OR_POP 6', 'POP_JUMP_IF_FALSE 8']);

  await preset.selectOption('py-error');
  await slider.fill('3');
  await expect(status).toHaveText('编译报错');
  await expect(here).toContainText("第 3 行报错：no binding for nonlocal 'count' found。第一遍只记标记，看不出来");

  // The challenge: one line turns a from a global name into a local one, wherever it stands.
  await preset.selectOption('py-class');
  const editor = page.getByRole('textbox', { name: 'Python 程序' });
  const apply = page.getByRole('button', { name: '编译', exact: true });
  await editor.fill(`${await editor.inputValue()}\n        a = 0`);
  await expect(page.getByText('程序已修改。重新编译后更新右侧结果。')).toBeVisible();
  await apply.click();
  await slider.fill('7');
  await expect(row('foo', 'a').locator('td').nth(3)).toHaveText('2066');

  await editor.fill('import os');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('这一页的 Python 没有 import');
});

test('lab 76 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=pycompile');
  await expect(page.getByText('Python 程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['py-class', 'py-through', 'py-jumps', 'py-constant', 'py-error']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 1) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 76 Python 的符号表和字节码';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 41 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=pycompile/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 18 讲');
  await expect(source.locator('a[href*="pep-0227"]')).toBeVisible();
});
