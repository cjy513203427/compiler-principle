import { expect, test } from '@playwright/test';

test('hidden classes: objects, what a place remembers, its code and the five runs', async ({ page }) => {
  await page.goto('/?lab=shapes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('o.x 怎么能和 Java 差不多快');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('sh-points');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.sh-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const program = page.getByRole('list', { name: '程序，标出这一步说到的行' });

  await expect(status).toHaveText('找出读写属性的地方');
  await expect(page.locator('.sh-status span')).toHaveText('读写属性的地方 1 处 · 对象 4 个 · 隐藏类 9 个');
  await expect(program.locator('.va-marked')).toHaveText(/return o\.x;读 x/);

  // The third point has the same names in another order.
  await slider.fill('3');
  await expect(status).toHaveText('给对象配隐藏类');
  await expect(here).toContainText('第 7 行新建一个对象，属性依次是 y、x。没有现成的隐藏类，于是一步一步做出 S4。');
  const tree = region('隐藏类连成的转换树');
  await expect(tree.getByRole('img')).toHaveAttribute('aria-label', /S2：x y，2 个对象；S3：y，0 个对象；S4：y x，1 个对象/);
  await expect(tree.locator('.sh-current')).toContainText('S4');
  await expect(region('这个对象在内存里').locator('tbody tr')).toHaveText(['开头隐藏类：S41，是地址', '下一格放不下的属性在哪里1，是地址', '第 0 格y = 70，是整数', '第 1 格x = 60，是整数']);
  await expect(region('隐藏类 S4 里写着什么').locator('tbody tr')).toHaveText(['y第 0 格', 'x第 1 格']);

  await slider.fill('5');
  await expect(status).toHaveText('一处代码记住了什么');
  await expect(region('o.x 每一次碰到什么').locator('tbody tr')).toHaveText([
    '1S2要去查第 0 格空的 → 一种6 次', '2S2记得第 0 格一种4 次', '3S4要去查第 1 格一种 → 几种8 次', '4S8要去查第 0 格几种8 次',
  ]);
  await expect(region('最后记着什么').getByRole('listitem')).toHaveText(['S2 → 第 0 格', 'S4 → 第 1 格', 'S8 → 第 0 格']);

  await next.click();
  await expect(region('为每一处写出的代码').locator('pre')).toContainText('else if (o.shape == S4) r = o[1]');

  // The comparison, with a version picked from the keyboard.
  await slider.fill('11');
  await expect(region('“记住位置却不核对”的结果')).toContainText('正确的输出是 2 4 6 8');
  await next.click();
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('输出')).toHaveText(['输出', '2 4 6 8', '2 4 6 8', '2 4 6 8', '2 4 6 8', '2 4 7 8']);
  await expect(row('读内存：编译以后')).toHaveText(['读内存：编译以后', '16', '25', '21', '8', '4']);
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('Home');
  await expect(region('“每个对象一张表”的结果')).toContainText('和 JavaScript 的结果一样');
});

test('deleting, too many hidden classes, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=shapes');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('JavaScript 程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '用五种做法执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  // The challenge: write all points the same way, and even the version without a check is right.
  await editor.fill((await editor.inputValue()).replace('{y: 7, x: 6}', '{x: 6, y: 7}').replace('{x: 8, y: 9, z: 10}', '{x: 8, y: 9}'));
  await expect(page.getByText('程序已修改。用五种做法执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await expect(page.locator('.sh-status span')).toContainText('隐藏类 3 个');
  await toEnd();
  await expect(here).toContainText('这一次不核对也没有出错');

  await angle.selectOption('sh-many');
  await slider.fill('7');
  await expect(region('s.w 每一次碰到什么').locator('tbody tr').nth(4)).toContainText('几种 → 太多');
  await expect(region('最后记着什么')).toContainText('隐藏类超过了 4 种');
  await toEnd();
  await expect(here).toContainText('这一次反而比每个对象一张表读得多');

  await angle.selectOption('sh-delete');
  await slider.fill('4');
  await expect(here).toContainText('第 8 行删掉了 y');
  await expect(region('这个对象在内存里').locator('.sh-table')).toHaveText(['表里x = 10，是整数', '表里z = 30，是整数']);
  await expect(region('字典模式的隐藏类里写着什么')).toContainText('名字都在对象那边');

  // Without the check the program reads past the end of an object.
  await angle.selectOption('sh-literal');
  await toEnd();
  await expect(region('“记住位置却不核对”的结果')).toContainText('报错：读到对象外面去了：这里只有 1 格，却要读第 1 格。');

  await editor.fill('const p = {x: 1};\nprint(p.y + 1);');
  await apply.click();
  await toEnd();
  await page.getByLabel('查看哪一种做法').selectOption('v8');
  await expect(region('“最多记四种”的结果')).toContainText('报错：这里要一个数，得到的却是 undefined。');
  await editor.fill('const p = {x: 1};\nprint(p["x"]);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有 "，请换一种写法。');
  await editor.fill('const list = [{x: 1}];\nprint(list[0].x);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有下标');
});

test('lab 63 fits a phone, sits after labs 46 and 71 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=shapes');
  await page.getByLabel('选择一个观察角度').selectOption('sh-many');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (let step = 0; step <= last; step++) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(step)).toBe(true);
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 63 隐藏类与内联缓存' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 63 隐藏类与内联缓存')).toBe(names.findIndex((name) => name.startsWith('打开实验 46 ')) + 3);
  expect(names.findIndex((name) => name.startsWith('打开实验 71 '))).toBe(names.findIndex((name) => name.startsWith('打开实验 46 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=shapes/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 21 讲');
  await expect(source.getByRole('link', { name: /ic\.cc/ })).toHaveAttribute('href', /v8/);
  await expect(source.getByRole('link', { name: /PEP 659/ })).toHaveAttribute('href', /python/);
});
