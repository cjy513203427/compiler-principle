import { expect, test } from '@playwright/test';

test('symbol tables: the two names a of the book, step by step, and three approaches compared', async ({ page }) => {
  await page.goto('/?lab=symtab');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('编译器怎样认出它');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('sy-forward');
  await preset.selectOption('sy-resolve');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.sy-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const tables = region('符号表');

  await expect(status).toHaveText('语法分析之后');
  await expect(tables).toContainText('还是空的。');
  await next.click();
  await next.click();
  await expect(status).toHaveText('Enter 第一阶段：类的名字');
  await expect(region('类 RefResolveParent')).toContainText('还没有名字');
  await slider.fill('5');
  await expect(status).toHaveText('Enter 第二阶段：继承和成员');
  await expect(region('类 RefResolve')).toContainText('字段 a: int');
  await expect(region('类 RefResolve')).toContainText('构造函数 RefResolve() · 编译器补上');

  // Walk to the lookup of f: the path ends in the superclass, and the local a is not in the table yet.
  for (let guard = 0; guard < 12 && !(await here.textContent())!.includes('查名字 f'); guard++) await next.click();
  await expect(here.getByRole('list', { name: '查找 f 的路线' }).getByRole('listitem')).toHaveText(['第 3 行的块 这里没有', '方法 foo 的形参 这里没有', '类 RefResolve 这里没有', '父类 RefResolveParent 就在这里']);
  await expect(region('程序').locator('ol mark.found')).toHaveText('f');
  await expect(region('第 3 行的块')).not.toContainText('局部变量 a: int');
  await next.click();
  await expect(here).toContainText('局部变量 a: int 现在才记进当前块的符号表');
  await expect(region('第 3 行的块').locator('li.new')).toHaveText('局部变量 a: int');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('检查完成');
  const compare = region('三种做法的对照');
  await expect(compare.locator('tbody tr')).toHaveCount(3 + 4);
  await expect(compare.locator('.sy-summary tbody tr').nth(2).locator('td')).toHaveText(['0', '0', '1']);
  const a = compare.locator('.sy-different li').filter({ hasText: '第 4 行' }).first();
  await expect(a.locator('.other')).toHaveText('局部变量也提前进表局部变量 a');
  await compare.getByText('javac 的做法查到的全部名字').click();
  await expect(compare.locator('.sy-names tbody tr').last()).toContainText('局部变量 a');
});

test('symbol tables: annotation rounds, errors, an edited program and wrong input', async ({ page }) => {
  await page.goto('/?lab=symtab');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const status = page.locator('.sy-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const end = async () => slider.fill((await slider.getAttribute('max'))!);

  await preset.selectOption('sy-annotation');
  await slider.fill('3');
  await expect(status).toContainText('第 1 轮');
  await expect(region('到这一步为止的错误')).toContainText('找不到类 HelloFoo');
  await expect(region('程序')).not.toContainText('HelloFoo.java');
  await slider.fill('7');
  await expect(status).toContainText('第 2 轮');
  await expect(region('程序')).toContainText('生成的文件 HelloFoo.java');
  // The new round has forgotten the error of the first one.
  await expect(region('到这一步为止的错误')).toHaveCount(0);
  await end();
  await expect(region('观察这一步')).toContainText('没有错误');

  await preset.selectOption('sy-types');
  await end();
  await expect(region('到这一步为止的错误').getByRole('listitem')).toHaveCount(4);
  await expect(region('到这一步为止的错误')).toContainText('operator.cant.be.applied.1');

  const editor = page.getByRole('textbox', { name: '要检查的程序' });
  await editor.fill('class A { int x = y; }\nclass B extends A { int z = x; }');
  await page.getByRole('button', { name: '检查', exact: true }).click();
  await end();
  await expect(region('到这一步为止的错误').getByRole('listitem')).toHaveText([/第 1 行 找不到变量 y。/]);
  await editor.fill('class A { double x; }');
  await page.getByRole('button', { name: '检查', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await editor.fill('import java.util.List;');
  await page.getByRole('button', { name: '检查', exact: true }).click();
  await expect(page.getByText('本页只有一个文件，不写 package 和 import。').first()).toBeVisible();
});

test('lab 79 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=symtab');
  await expect(page.getByText('这里的程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['sy-nofield', 'sy-annotation', 'sy-nested']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 4) {
      await slider.fill(String(Math.min(step + 3, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 79 符号表分几遍建立';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 72 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=symtab/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 10、11 讲');
  await expect(source.locator('a[href*="openjdk.org"]')).toBeVisible();
});
