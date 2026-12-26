import { expect, test } from '@playwright/test';

test('borrowck: one borrow under three rules', async ({ page }) => {
  await page.goto('/?lab=borrowck');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('引用指着的值会不会已经没了，或者正被别人改着？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('bc-last');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.bk-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const verdicts = region('三种规则怎么说').locator('section');

  // Only the rule by scope refuses the first program.
  await expect(verdicts.locator('h4')).toHaveText(['按作用域：不接受', '按程序点：接受', '按路径：接受']);
  await expect(verdicts.first()).toContainText('第 5 行 n 可变地借出去了，这时不能读它。');
  await expect(verdicts.first().locator('code')).toHaveText(['E0503', 'E0502']);
  await expect(region('main 里的借用').locator('tbody tr')).toHaveText('L1&mut n3–63–43–4');
  await slider.fill('3');
  await expect(status).toContainText('第 5 行');
  await expect(status).toContainText('几种规则说法不一');
  await expect(status).not.toHaveClass(/failed/);
  await expect(here).toContainText('只有按作用域算 L1 还活着');
  const code = page.locator('.bk-source li');
  await expect(code.nth(4).locator('.bk-bar')).toHaveClass(/scope/);
  await expect(code.nth(3).locator('.bk-bar')).toHaveClass(/paths/);
  await expect(page.locator('.ow-mir .bk-now')).toHaveText('n = n + 10;');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('不接受它的规则：按作用域');
  await expect(page.locator('.ow-output')).toHaveText('12');
});

test('borrowck: the early return and the challenge', async ({ page }) => {
  await page.goto('/?lab=borrowck');
  await page.getByLabel('选择一个观察角度').selectOption('bc-early');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const verdicts = region('三种规则怎么说').locator('section');
  await expect(verdicts.locator('h4')).toHaveText(['按作用域：不接受', '按程序点：不接受', '按路径：接受']);
  await expect(region('放行以后，打印出来的')).toContainText('稳定版的 rustc 不接受这个程序');
  await slider.fill('5');
  await expect(page.locator('.bk-source li').nth(6).locator('.bk-bar').first()).toHaveClass(/points/);
  await expect(region('走到这里，谁拿着哪些借用').locator('tbody tr').first()).toHaveText("'s调用的人要用–L1, L2, L3");
  await slider.fill('4');
  await expect(region('走到这里，谁拿着哪些借用').locator('tbody tr').first()).toContainText('L1, L2');

  const editor = page.getByLabel('要检查借用的 Rust 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('    let a = &mut s.a;\n    if *a == 0 {\n        return a;', '    if s.a == 0 {\n        return &mut s.a;'));
  await page.getByRole('button', { name: '检查借用', exact: true }).click();
  await expect(verdicts.locator('h4')).toHaveText(['按作用域：接受', '按程序点：接受', '按路径：接受']);
  await expect(page.locator('.ow-output')).toHaveText('107 5');
});

test('borrowck: what all rules refuse, and wrong input', async ({ page }) => {
  await page.goto('/?lab=borrowck');
  const preset = page.getByLabel('选择一个观察角度');
  const verdicts = page.getByRole('region', { name: '三种规则怎么说', exact: true }).locator('section');
  for (const [id, code] of [['bc-dangle', 'E0597'], ['bc-fields', 'E0502'], ['bc-loop', 'E0499'], ['bc-alias', 'E0506'], ['bc-signature', 'E0515'], ['bc-call', 'E0503'], ['bc-guard', 'E0502']]) {
    await preset.selectOption(id!);
    await expect(verdicts.nth(2).locator('code')).toHaveText(code!);
    await expect(verdicts.nth(1).locator('code')).toHaveText(code!);
  }
  await expect(verdicts.nth(2)).toContainText('拿着它的 g 在第 14 行还要用。');
  await preset.selectOption('bc-loop');
  await page.getByRole('slider', { name: '当前步骤' }).fill('2');
  await expect(page.locator('.bk-view [role="status"]')).toHaveClass(/failed/);
  await expect(page.getByRole('region', { name: '观察这一步', exact: true })).toContainText('L2 是上一轮循环借出去的。');

  await page.getByLabel('要检查借用的 Rust 程序', { exact: true }).fill('fn first(x: &i32, y: &i32) -> &i32 {\n    x\n}\nfn main() {}\n');
  await page.getByRole('button', { name: '检查借用', exact: true }).click();
  await expect(page.getByText('first 返回的引用从哪里借来？参数里不是正好有一个生命周期，要写出来。').first()).toBeVisible();
});

test('borrowck: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=borrowck');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'NLL 也会冤枉好程序' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rattle 为什么更需要它' })).toBeVisible();
  await page.goto('/en/?lab=borrowck');
  await expect(page.getByRole('region', { name: 'What the three rules say', exact: true })).toBeVisible();
  await page.goto('/de/?lab=borrowck');
  await expect(page.getByRole('region', { name: 'Was die drei Regeln sagen', exact: true })).toBeVisible();
});

test('lab 89 fits a phone, stands on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=borrowck');
  await expect(page.getByText('这里能写哪些 Rust？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['bc-guard', 'bc-early', 'bc-loop']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += step < last && step + 3 > last ? last - step : 3) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 89 借出去多久：Rust 和 Rattle 的借用检查' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=borrowck/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('没有讲借用检查');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
