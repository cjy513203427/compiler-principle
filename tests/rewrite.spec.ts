import { expect, test } from '@playwright/test';

test('rewrite: from a rule to Go code, to changes of the SSA form and to machine opcodes', async ({ page }) => {
  await page.goto('/?lab=rewrite');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('乘以 3 可以换成一条 LEA');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('rr-book');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.rw-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  /** Goes forward until the message of the step contains the text. */
  const walk = async (text: string) => { for (let guard = 0; guard < 40 && !(await here.textContent())!.includes(text); guard++) await next.click(); await expect(here).toContainText(text); };

  await expect(status).toHaveText('第一步：规则变成匹配的代码');
  await expect(here).toContainText('展开成 4 条规则');
  await expect(page.locator('.rw-code .own').first()).toHaveText('  // match: (Mul8 (Const8 [1]) x)');
  await expect(region('规则和函数').locator('ol mark')).toHaveText('(Mul(8|16|32|64) (Const(8|16|32|64) [1]) x) => x');

  await walk('函数变成 SSA');
  await expect(status).toHaveText('第二步：函数变成 SSA');
  const block = page.getByLabel('基本块 b1 的值，可横向滚动');
  await expect(block.locator('tbody tr')).toHaveCount(12);
  await expect(block.locator('tbody tr').nth(5)).toHaveText('v11Mul64 <int64> v7 v101');

  await walk('v11 和第 2 行的规则对上了');
  await expect(status).toHaveText('第三步：用通用规则改写第 1 轮');
  await expect(page.locator('.rw-change')).toHaveText('改之前v11 = Mul64 <int64> v7 v10改之后v11 = Copy <int64> v7');
  await expect(block.locator('tbody tr.now')).toHaveText('v11Copy <int64> v71');
  await walk('这就是不动点');
  await expect(here).toContainText('值从 12 个变成 7 个');

  await walk('v15 和第 10 行的规则对上了');
  await expect(status).toHaveText('第四步：换成机器的操作码第 3 轮');
  await expect(block.locator('tbody tr.now')).toContainText('LEAQ2 <int64> v7 v7');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('最后：规则对不对');
  await expect(here).toContainText('这是测试，不是证明');
  await expect(region('每条规则试下来怎样').locator('tbody tr')).toHaveCount(8);
  await expect(region('每条规则试下来怎样').locator('tbody tr.wrong')).toHaveCount(0);

  await preset.selectOption('rr-div');
  await walk('第 2 行的规则是错的');
  await expect(here).toContainText('x = -7，c = 2。改写之前的值是 -3，之后是 -4');
  await expect(status).toHaveClass(/failed/);
  await next.click();
  await expect(region('每条规则试下来怎样').locator('tbody tr.wrong')).toHaveCount(1);
  await expect(region('执行改写前后的函数').locator('tbody tr').first().locator('td')).toHaveText(['-7', '0', '-1']);

  await preset.selectOption('rr-cycle');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('改写没有停下来');
  await expect(region('执行改写前后的函数')).toHaveCount(0);
});

test('rewrite: an edited rule, a missing opcode and wrong input', async ({ page }) => {
  await page.goto('/?lab=rewrite');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const end = async () => slider.fill((await slider.getAttribute('max'))!);
  await page.getByLabel('选择一个观察角度').selectOption('rr-shift');
  await end();
  await expect(region('观察这一步')).toContainText('真编译器会在这里报错：v13 = Rsh64x64');

  const editor = page.getByRole('textbox', { name: '规则和函数' });
  const run = page.getByRole('button', { name: '用规则改写', exact: true });
  await editor.fill('(Mul64 x (Const64 [2])) => (Add64 x x)\n%%\nfunc Double(a int64) int64 {\n\treturn a * 2\n}');
  await run.click();
  await end();
  await expect(region('观察这一步')).toContainText('没有找到反例');
  await expect(region('执行改写前后的函数').locator('tbody tr').first().locator('td')).toHaveText(['7', '14', '14']);
  await editor.fill('(Mul64 x (Const64 [2])) => (Twice x)\n%%\nfunc Double(a int64) int64 {\n\treturn a * 2\n}');
  await run.click();
  await expect(page.getByText('这里没有操作码 Twice').first()).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('lab 81 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=rewrite');
  await expect(page.getByText('规则和函数怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['rr-book', 'rr-lower', 'rr-div']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 3) {
      await slider.fill(String(Math.min(step + 2, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 81 用规则改写 SSA';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 86 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=rewrite/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 24 讲');
  await expect(source.locator('a[href*="cmd/compile/internal/ssa"]')).toBeVisible();
});
