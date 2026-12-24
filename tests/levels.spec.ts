import { expect, test } from '@playwright/test';

test('IR levels: four levels, one line, the opcodes, bytecode, structure and the two optimizations', async ({ page }) => {
  await page.goto('/?lab=levels');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('能不能只用一种 IR');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('lv-loop');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.lv-status strong');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const now = region('四个层次的大小').locator('tr.current td');

  await expect(status).toHaveText('第一层：高层');
  await expect(region('源代码').locator('li').nth(2)).toContainText('for (int i = 0; i < a.length; i++) {');
  await expect(region('Main.positive · 高层').locator('li').nth(1)).toContainText('doloop %i (constval i32 0');
  await expect(now).toHaveText(['高层', '5', '22', '6', '11', '48']);

  await next.click();
  await expect(status).toHaveText('第二层：去掉块');
  await expect(region('Main.positive · 去掉块').locator('li.label code')).toHaveText(['@L0', '@L2', '@L1']);
  await next.click();
  await expect(status).toHaveText('第三层：写明内存');
  await expect(here).toContainText('一共 5 条');
  await next.click();
  await expect(status).toHaveText('第四层：低层');
  await expect(now).toHaveText(['低层', '29', '79', '3', '15', '32']);

  await next.click();
  await expect(status).toHaveText('一行代码，四个层次');
  await expect(region('一行代码，四个层次').locator('h4 small')).toHaveText(['语句 2', '语句 3', '语句 7', '语句 18']);
  await page.getByLabel('源代码的行').selectOption('7');
  await expect(region('一行代码，四个层次').locator('h4 small')).toHaveText(['语句 1', '语句 1', '语句 1', '语句 1']);

  await next.click();
  await expect(status).toHaveText('每一层允许什么');
  const op = (name: string) => region('整个程序用到的操作码').locator('tbody tr').filter({ has: page.getByRole('cell', { name, exact: true }) }).locator('td');
  await expect(op('doloop')).toHaveText(['doloop', '1', '×不允许', '×不允许', '×不允许', '0']);
  await expect(op('assertbounds')).toHaveText(['assertbounds', '0', '0', '2', '2', '0']);

  await next.click();
  await expect(status).toHaveText('从字节码来');
  await expect(region('字节码和译出来的语句').locator('tbody tr').nth(5).locator('code')).toHaveText(['5: aload_0', '6: arraylength', 'dassign %Reg0_I 0 (length 1 i32 (dread ref %Reg3_R))']);
  await next.click();
  await expect(status).toHaveText('恢复结构');
  await expect(region('两条路得到的高层形式').locator('li.marked')).toHaveCount(0);
  await expect(region('两条路得到的高层形式')).toContainText('doloop %Reg5_I');
  await next.click();
  await expect(status).toHaveText('高层优化');
  await expect(region('高层优化改了什么').locator('.lv-notes li')).toHaveText(['第 4 行：i 一开始就不小于 0，每次加 1，又总是小于 a 的长度，所以 a[i] 不会越界。去掉的检查：2。']);
  await next.click();
  await expect(status).toHaveText('低层优化');
  await expect(here).toContainText('语句从 29 条减到 20 条');

  await next.click();
  await expect(status).toHaveText('三条路的对照');
  const rows = region('在低层执行了多少').locator('tbody').nth(1).locator('tr');
  await expect(rows.nth(0)).toHaveText('从字节码，逐条译');
  await expect(rows.nth(1).locator('td')).toHaveText(['语句', '167', '167', '125', '125']);
  await expect(region('每一次执行的输出')).toContainText('每一次都相同');
});

test('IR levels: methods and presets can be chosen, and the challenge works', async ({ page }) => {
  await page.goto('/?lab=levels');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const value = (row: string) => region('在低层执行了多少').locator('tbody').first().locator('tr').filter({ has: page.getByRole('cell', { name: row, exact: true }) }).locator('td');

  await preset.selectOption('lv-book');
  await slider.fill('6');
  await page.locator('.lv-view > .lcm-pick select').selectOption({ label: 'Foo.exp' });
  await expect(page.locator('.lv-status')).toContainText('Foo.exp');
  await expect(region('字节码和译出来的语句')).toContainText('&LFoo_3B_7Cexp_7C_28II_29I');
  await slider.fill('7');
  await expect(region('两条路得到的高层形式').locator('li')).toHaveCount(2);

  await preset.selectOption('lv-virtual');
  await slider.fill('8');
  await expect(region('高层优化改了什么').locator('.lv-notes li')).toContainText(['shapes[i] 不会越界', '只可能调用 Shape.twice', 'area 有 2 种实现']);

  await preset.selectOption('lv-calls');
  await slider.fill('7');
  await expect(region('两条路得到的高层形式').locator('li.marked').filter({ hasText: 'brtrue @label1' })).toHaveCount(1);

  await preset.selectOption('lv-trap');
  await slider.fill('10');
  await expect(region('每一次执行的输出')).toContainText('ArithmeticException: / by zero');

  await preset.selectOption('lv-loop');
  await slider.fill('10');
  await expect(value('其中的检查')).toHaveText(['其中的检查', '22', '6', '11', '6']);
  const editor = page.getByRole('textbox', { name: 'Java 程序' });
  const apply = page.getByRole('button', { name: '逐级降低', exact: true });
  await editor.fill((await editor.inputValue()).replace('int sum = 0;', 'int sum = 0;\n    int n = a.length;').replace('i < a.length', 'i < n'));
  await expect(page.getByText('程序已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await slider.fill('10');
  await expect(value('其中的检查').nth(2)).toHaveText('17');

  await editor.fill('class Main {\n  static void main() {\n    print(x);\n  }\n}');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('没有叫 x 的变量或字段。');
});

test('lab 74 fits a phone, ends the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=levels');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['lv-loop', 'lv-virtual', 'lv-short', 'lv-sort']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 74 一种 IR，从高到低' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 74 一种 IR，从高到低')).toBe(names.findIndex((name) => name.startsWith('打开实验 73 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=levels/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 40 讲');
  await expect(source.locator('a[href*="MapleIRDesign"]')).toBeVisible();
});
