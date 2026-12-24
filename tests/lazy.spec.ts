import { expect, test } from '@playwright/test';

test('lazy parsing: the table, the keywords, every look and parse, and the five runs', async ({ page }) => {
  await page.goto('/?lab=lazy');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('几兆字节的 JavaScript 怎么来得及解析');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('lz-add');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.lz-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const code = region('读到这一步，每一段怎么样了');

  await expect(status).toHaveText('扫描：查表认字符');
  await expect(page.locator('.lz-status span')).toHaveText('Token 50 个 · 函数 3 个');
  await expect(region('128 格的表').locator('td')).toHaveCount(128);

  await next.click();
  await expect(status).toHaveText('扫描：找出关键字');
  await expect(region('每个名字算到哪一格').locator('tbody tr').first()).toContainText('相同，是关键字');

  // add is looked over first, and its tree is built at the call.
  await next.click();
  await expect(status).toHaveText('先看一遍');
  await expect(here).toContainText('碰到函数 add，还不知道会不会用到，先只看一遍');
  await expect(code.locator('.lz-now').first()).toHaveClass(/lz-look/);
  await slider.fill('6');
  await expect(status).toHaveText('完整地解析');
  await expect(here).toContainText('程序第一次调用函数 add');
  await expect(code.locator('.lz-now').first()).toHaveClass(/lz-tree/);
  await expect(code.getByRole('listitem').nth(4).locator('.lz-look')).not.toHaveCount(0);

  // Nested functions: notes save the second look.
  await page.getByLabel('选择一个观察角度').selectOption('lz-nest');
  await slider.fill('4');
  await expect(status).toHaveText('照记录跳过');
  await expect(here).toContainText('它到第 10 行结束，解析器直接跳过去，省下 44 个 Token。它用到外面的 a。');
  await expect(region('看过一遍以后留下的记录').locator('tbody tr').first()).toHaveText('函数 level46a b c');

  await slider.fill('16');
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('输出')).toHaveText(['输出', '10', '10', '10', '10', '10']);
  await expect(row('同一个 Token 最多读几遍')).toHaveText(['同一个 Token 最多读几遍', '1', '5', '5', '2', '2']);
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('Home');
  await expect(region('“一次全部解析”的结果')).toContainText('和 JavaScript 的结果一样');
  await expect(region('每一行读了几遍').getByRole('listitem').nth(4)).toContainText('1 遍');
});

test('early errors, guesses, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=lazy');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('JavaScript 程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '用五种做法加载' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const look = (id: string) => page.getByLabel('查看哪一种做法').selectOption(id);
  const line = (at: number) => region('每一行读了几遍').getByRole('listitem').nth(at - 1);

  // An error in a function that is never called stops the program, unless only braces are counted.
  await angle.selectOption('lz-early');
  await slider.fill('2');
  await expect(page.locator('.lz-status strong')).toHaveText('发现先期错误');
  await expect(here).toContainText('读到第 5 行，发现语法错误：total 已经声明过了。');
  await toEnd();
  await look('braces');
  await expect(region('“数花括号跳过”的结果')).toContainText('输出：1 2');
  await expect(region('“数花括号跳过”的结果')).toContainText('JavaScript 一行也不执行，直接报错：total 已经声明过了。');

  // The challenge: without the bracket in front V8 cannot tell.
  await angle.selectOption('lz-module');
  await toEnd();
  await look('v8');
  await expect(line(2)).toContainText('1 遍');
  await editor.fill((await editor.inputValue()).replace('(function', 'function').replace('})();', '}();'));
  await expect(page.getByText('程序已修改。用五种做法加载后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await look('v8');
  await expect(line(2)).toContainText('2 遍');
  await expect(region('“V8：再加上猜”的结果')).toContainText('输出：5 7');

  await editor.fill('print(1);\nprint(rate);');
  await apply.click();
  await toEnd();
  await expect(here).toContainText('输出都是 1，然后报错：rate 没有声明过。');
  await expect(here).toContainText('程序里没有函数');
  await editor.fill('const f = (a) => a;\nprint(f(1));');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有 =>，请换一种写法。');
  await editor.fill('var a = 1;');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有 var，请换一种写法。');
});

test('lab 64 fits a phone, sits after lab 24 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=lazy');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['lz-words', 'lz-early', 'lz-module']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 64 懒解析与快速扫描' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 64 懒解析与快速扫描')).toBe(names.findIndex((name) => name.startsWith('打开实验 24 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=lazy/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 20 讲');
  await expect(source.getByRole('link', { name: /preparser\.cc/ })).toHaveAttribute('href', /v8/);
  await expect(source.getByRole('link', { name: /Optimizing the scanner/ })).toHaveAttribute('href', /v8\.dev/);
});
