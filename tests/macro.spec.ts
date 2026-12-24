import { expect, test } from '@playwright/test';

test('macros: one use expanded in five ways, the names and the five runs', async ({ page }) => {
  await page.goto('/?lab=macro');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('为什么偏偏换不了名叫 tmp 的变量');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('mc-swap');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ma-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const program = page.getByRole('list', { name: '程序，标出这一步说到的行' });

  await expect(status).toHaveText('找出宏和用到宏的地方');
  await expect(page.locator('.ma-status span')).toHaveText('宏 1 个 · 用到 2 处 · 一共展开 2 次');
  await expect(program.locator('.va-marked')).toHaveCount(3);

  // The second use hands in a variable that is spelled like the macro's own.
  await slider.fill('2');
  await expect(status).toHaveText('展开一处');
  await expect(here).toContainText('第 14 行用到 swap。实参 tmp 在宏里写了 2 处，就抄了 2 份。');
  const versions = region('每种做法把它换成什么').locator('tbody tr');
  await expect(versions).toHaveCount(5);
  await expect(versions.nth(0).locator('td')).toHaveText('{ int tmp = tmp; tmp = other; other = tmp; }');
  await expect(versions.nth(3).locator('td')).toContainText('int tmp$2 = tmp;');
  await expect(versions.nth(3).locator('mark').first()).toBeVisible();

  await next.click();
  await expect(status).toHaveText('分清名字是谁写的');
  await expect(region('只看拼写会认错的名字').locator('tbody tr').first()).toContainText('宏 swap 带来的变量 tmp');
  await expect(region('宏带来的变量').locator('tbody tr')).toHaveText(['1swaptmptmp$1', '2swaptmptmp$2']);
  await expect(program.locator('.va-bad')).toContainText('tmp 会认错');

  await slider.fill('6');
  await expect(status).toHaveText('替换语法树');
  await expect(region('“替换语法树”的结果')).toContainText('报错：tmp 还没有值就被读了。');
  await expect(region('“替换语法树”的结果')).toContainText('应该是 2 4 3');

  // The comparison, with a version picked from the keyboard.
  await slider.fill('8');
  await next.click();
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('输出')).toHaveText(['输出', '2', '2', '2', '2 4 3', '2']);
  await expect(row('运行时编译的次数')).toHaveText(['运行时编译的次数', '0', '0', '0', '0', '2']);
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('End');
  await expect(region('“运行时拼文字”的结果')).toContainText('输出：2');
  await page.getByLabel('查看哪一种做法').selectOption('hygienic');
  await expect(region('“替换语法树并分开名字”的结果')).toContainText('和直接照宏的意思执行一样');
});

test('order of operations, compile-time results, endless expansion and messages', async ({ page }) => {
  await page.goto('/?lab=macro');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('带宏的程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '用五种做法展开' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const compare = region('五种做法的对照').locator('tbody tr');
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  // The book's example: text is read again, a tree is not.
  await angle.selectOption('mc-mul');
  await slider.fill('2');
  const trees = region('文字读出来的树和换上去的树');
  await expect(trees.getByRole('img', { name: '换文字得到的树：(1 + (2 * 3))' })).toBeVisible();
  await expect(trees.getByRole('img', { name: '换语法树得到的树：((1 + 2) * 3)' })).toBeVisible();
  await expect(trees).toContainText('两棵树不一样：换文字以后，先算的变了');
  await toEnd();
  await expect(compare.nth(1).locator('td')).toHaveText(['输出', '6 7 12', '6 9 30', '6 9 30', '6 9 30', '6 9 30']);

  // The challenge: parentheses in the two definitions are enough.
  await editor.fill((await editor.inputValue()).replace('=> (a * b);', '=> ((a) * (b));').replace('=> a + b;', '=> (a + b);'));
  await expect(page.getByText('程序已修改。用五种做法展开后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(compare.nth(1).locator('td').nth(1)).toHaveText('6 9 30');
  await expect(page.getByRole('region', { name: '这一步', exact: true })).toContainText('五种做法的结果都一样');

  // Expansion that chooses ends with a number, expansion that cannot choose does not end.
  await angle.selectOption('mc-fact');
  await slider.fill('3');
  await expect(region('编译完只剩一个数的地方').locator('tbody tr')).toHaveText(['3fact(5)120', '5fact(3)6']);
  await toEnd();
  await expect(region('“替换文字”的结果')).toContainText('没有声明过叫 fact 的函数。');
  await angle.selectOption('mc-stop');
  await expect(page.locator('.ma-status span')).toHaveText('宏 1 个 · 用到 1 处 · 没有展开完');
  await toEnd();
  await page.getByLabel('查看哪一种做法').selectOption('hygienic');
  await expect(region('“替换语法树并分开名字”的结果')).toContainText('宏里套宏超过 40 层，展开停不下来。');

  // A choice without recursion: the trees differ because one half is gone, not because of the order.
  await editor.fill('macro small(n) => when (n < 10) 1 else 2;\nprint(small(3));');
  await apply.click();
  await slider.fill('1');
  await expect(trees).toContainText('换语法树时已经照 when 选好了一半');

  await editor.fill('macro bad(a) { return a; }\nprint(bad(1));');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的宏里不能写 return。');
});

test('lab 62 fits a phone, sits after lab 61 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=macro');
  await page.getByLabel('选择一个观察角度').selectOption('mc-twice');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (let step = 0; step <= last; step++) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(step)).toBe(true);
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 62 元编程与宏' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label')));
  expect(names.indexOf('打开实验 62 元编程与宏')).toBe(names.indexOf('打开实验 61 去除语法糖') + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=macro/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 36 讲');
  await expect(source.getByRole('link', { name: /hygiene\.rs/ })).toHaveAttribute('href', /rust-lang/);
  await expect(source.getByRole('link', { name: /macro\.cc/ })).toHaveAttribute('href', /gcc/);
});
