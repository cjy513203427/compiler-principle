import { expect, test } from '@playwright/test';

test('nullsafe: types, what is known, the places and a run of the examples of the book', async ({ page }) => {
  await page.goto('/?lab=nullsafe');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('同一个变量，第 2 行不能用');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('ns-book');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ns-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const known = region('走到这里，知道了什么').locator('tbody tr');
  /** Goes forward until the message of the step contains the text. */
  const walk = async (text: string) => { for (let guard = 0; guard < 40 && !(await here.textContent())!.includes(text); guard++) await next.click(); await expect(here).toContainText(text); };

  await expect(status).toHaveText('第一步：读出类型');
  await expect(region('声明里的类型').locator('tbody tr')).toHaveText(['show(b)参数String?能']);
  await next.click();
  await expect(status).toHaveText('第二步：顺着程序走，记下知道了什么');
  await expect(known).toHaveText(['bString?还不知道–']);
  await walk('编译器报错');
  await expect(region('程序').locator('ol mark')).toHaveText('b.length');
  await expect(region('编译器到这一步说过的话').locator('li')).toHaveText(/^第 2 行 错误 UNSAFE_CALL这里的值是 String\? 类型/);
  await walk('第 4 行已经排除了 null');
  await expect(known.filter({ hasText: 'b' }).first()).toHaveText('bString?一定不是 null第 4 行 b != null');
  await expect(region('程序').locator('ol mark.found')).toHaveText('b != null');
  await walk('写了 ?. 的地方');
  await expect(status).toHaveText('第三步：看每一处要不要检查');
  await expect(region('每一处变成什么').locator('tbody tr')).toHaveCount(3);
  await expect(region('每一处变成什么').locator('tbody tr.now')).toContainText('查一次，是 null 就跳过');
  await walk('在函数 main 里执行');
  await expect(status).toHaveText('第四步：执行');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('第五步：数一数');
  await expect(status).toHaveClass(/failed/);
  await expect(here).toContainText('真的 Kotlin 在编译时就拒绝了这个程序');
  await expect(region('哪些地方还会抛出空指针异常')).toContainText('这里是 3 处');
  await expect(region('执行的情况').locator('pre')).toHaveText('5\n5\n5');

  await preset.selectOption('ns-assign');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('main 走完了');
  await expect(region('执行的情况').locator('pre')).toHaveText('asked\nGong\nnobody\nnobody');

  await preset.selectOption('ns-mutable');
  await walk('是可以改的属性');
  await expect(region('编译器到这一步说过的话').locator('li')).toContainText('SMARTCAST_IMPOSSIBLE');
});

test('nullsafe: an edited program, wrong input and a program without main', async ({ page }) => {
  await page.goto('/?lab=nullsafe');
  const editor = page.getByLabel('要检查 null 的程序', { exact: true });
  const run = page.getByRole('button', { name: '检查并执行' });
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  await editor.fill('fun main() {\n  val a: String? = null\n  println(a?.length ?: 7)\n}');
  await run.click();
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('region', { name: '执行的情况', exact: true }).locator('pre')).toHaveText('7');
  await editor.fill('fun main() {\n  println(x)\n}');
  await run.click();
  await expect(page.getByText('没有叫 x 的变量。').first()).toBeVisible();
  await editor.fill('fun f(a: String?): Int = a?.length ?: 0');
  await run.click();
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('没有不带参数的 main()');
  await expect(page.getByRole('region', { name: '执行的情况', exact: true })).toHaveCount(0);
});

test('nullsafe: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=nullsafe');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: '查过以后，类型变了' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '和原书不同的一处' })).toBeVisible();
  await page.goto('/en/?lab=nullsafe');
  await expect(page.getByRole('region', { name: 'Types in the declarations', exact: true })).toBeVisible();
  await page.goto('/de/?lab=nullsafe');
  await expect(page.getByRole('region', { name: 'Typen in den Deklarationen', exact: true })).toBeVisible();
});

test('lab 82 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=nullsafe');
  await expect(page.getByText('这里的程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ns-book', 'ns-mutable', 'ns-nested']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 3) {
      await slider.fill(String(Math.min(step + 2, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 82 Null 安全：检查过的值换一个类型';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 80 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=nullsafe/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 单页读取原书第 28 讲');
  await expect(source.locator('a[href*="kotlinlang.org/docs/null-safety"]')).toBeVisible();
});
