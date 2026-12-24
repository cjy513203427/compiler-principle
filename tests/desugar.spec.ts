import { expect, test } from '@playwright/test';

test('desugaring: one place rewritten in five ways, the bytecode and the five runs', async ({ page }) => {
  await page.goto('/?lab=desugar');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('for (int x : a) 在字节码里并不存在');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('de-target');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.su-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const marked = page.getByRole('list', { name: '程序，标出这一步说到的行' }).locator('.va-marked');

  await expect(status).toHaveText('找出语法糖');
  await expect(page.locator('.su-status span')).toHaveText('语法糖 3 处 · 编译器加了 0 个变量 · 字节码 74 字节');
  await expect(marked).toHaveText(['2  count[0] += 1;复合赋值', '8cells[next(count)] += 5;复合赋值', '11int old = cells[0]++;加一减一']);

  // The place with a call inside: javac keeps it, the plain version makes variables, the careless one copies the call.
  await slider.fill('2');
  await expect(status).toHaveText('改写一处');
  await expect(here).toContainText('第 8 行写的是 cells[next(count)] += 5。');
  const versions = region('每种做法把它改成什么').locator('tbody tr');
  await expect(versions).toHaveCount(3);
  await expect(versions.nth(1).locator('td')).toHaveText('(let int[] arr$ = cells; int idx$ = next(count) in arr$[idx$] = arr$[idx$] + 5)');
  await expect(versions.nth(2)).toContainText('照抄两遍（故意写错）');
  await expect(versions.nth(2).locator('td')).toHaveText('cells[next(count)] = cells[next(count)] + 5');

  // The bytecode copies array and index with one instruction.
  await slider.fill('5');
  await expect(status).toHaveText('生成字节码');
  const code = region('字节码 · javac 的做法');
  await expect(code.locator('tbody tr').filter({ hasText: 'dup2' }).first().locator('td')).toHaveText(['32', 'dup2', '8', '数组和下标各留一份：一份用来读，一份用来写']);
  await code.getByLabel('查看哪一个函数').selectOption('next');
  await expect(code).toContainText('11 条指令，11 个字节，用到 1 个变量的位置。');

  await slider.fill('8');
  await expect(status).toHaveText('照抄两遍（故意写错）');
  await expect(region('“照抄两遍（故意写错）”的结果')).toContainText('输出：35 30 10');
  await expect(region('“照抄两遍（故意写错）”的结果')).toContainText('应该是 25 30 10');

  // The comparison, with a version picked from the keyboard.
  await slider.fill('10');
  await next.click();
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('结果')).toHaveText(['结果', '和源程序一样', '和源程序一样', '结果错了', '和源程序一样', '和源程序一样']);
  await expect(row('执行的指令')).toHaveText(['执行的指令', '61', '78', '79', '61', '61']);
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('Home');
  await expect(region('“javac 的做法”的结果')).toContainText('和直接解释源程序一样');
});

test('names that clash, objects that differ and conditions that are known', async ({ page }) => {
  await page.goto('/?lab=desugar');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('带语法糖的程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '改写并生成字节码' });
  const angle = page.getByLabel('选择一个观察角度');
  const version = page.getByLabel('查看哪一种做法');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('de-loop');
  await slider.fill('1');
  await expect(region('编译器加的变量').locator('tbody tr')).toHaveText(['arr$int[]new int[]{4, 5, 6}', 'len$intarr$.length', 'i$int0']);
  await toEnd();
  await version.selectOption('clash');
  await expect(region('“临时变量用普通名字（故意写错）”的结果')).toContainText('输出：100');
  await expect(page.getByRole('list', { name: '程序，标出这一步说到的行' }).locator('.va-bad')).toContainText('i 指错了');

  await angle.selectOption('de-list');
  await toEnd();
  await version.selectOption('clash');
  await expect(region('“临时变量用普通名字（故意写错）”的结果')).toContainText('第 5 行的 i 本来是 int，改写以后指到了编译器的 Iterator 上');

  await angle.selectOption('de-assert');
  await toEnd();
  await expect(region('五种做法的对照').locator('tbody tr').nth(2)).toContainText('AssertionError');
  await slider.fill('4');
  await expect(region('编译时就有结果的地方').locator('tbody tr').first()).toContainText('4 * 8');

  // The challenge: with Integer cells the place has to go into variables.
  await angle.selectOption('de-target');
  await editor.fill((await editor.inputValue()).replace('int[] cells', 'Integer[] cells'));
  await expect(page.getByText('程序已修改。改写并生成字节码后更新右侧结果。')).toBeVisible();
  await apply.click();
  await expect(page.locator('.su-status span')).toContainText('编译器加了 4 个变量');

  // Java's own rules are reported at their place.
  await editor.fill('while (true) { print(1); }\nprint(2);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('这一句永远执行不到，Java 不让它通过编译。');
});

test('lab 61 fits a phone, sits after lab 60 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=desugar');
  await page.getByLabel('选择一个观察角度').selectOption('de-box');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (let step = 0; step <= last; step++) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(step)).toBe(true);
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 61 去除语法糖' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label')));
  expect(names.indexOf('打开实验 61 去除语法糖')).toBe(names.indexOf('打开实验 60 子类型与型变') + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=desugar/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 12 讲');
  await expect(source.getByRole('link', { name: /Lower\.java/ })).toHaveAttribute('href', /openjdk/);
  await expect(source.getByRole('link', { name: /JDK-8204322/ })).toHaveAttribute('href', /bugs\.openjdk\.org/);
});
