import { expect, test } from '@playwright/test';

test('matching: a missing case, step by step', async ({ page }) => {
  await page.goto('/?lab=matching');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('编译器怎样知道漏了哪种值、哪个分支永远轮不到');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('mt-light');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.mt-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const code = page.locator('.mt-code li');
  const table = region('剩下的行和列');

  await expect(region('每个 match 的结论').locator('.mt-missing code')).toHaveText(['(Light::Green, false)']);
  await expect(region('每个 match 的结论')).toContainText('E0004');
  await slider.fill('4');
  await expect(status).toContainText('分开看');
  await expect(table.locator('.mt-known code')).toHaveText('(Yellow, _)');
  await expect(table.locator('tbody tr')).toHaveText(['2_', '3true']);
  await expect(table.locator('.mt-cases li')).toHaveText(['true剩下分支 2, 3先跳过', 'false剩下分支 2']);
  await expect(code.nth(5)).toHaveClass('out');
  await expect(code.nth(6)).toHaveClass('now');
  await slider.fill('8');
  await expect(status).toHaveClass(/failed/);
  await expect(table.locator('.mt-known code')).toHaveText('(Green, false)');
  await expect(region('观察这一步')).toContainText('没有一个分支能接，漏了。');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(region('观察这一步')).toContainText('rustc 报 E0004');
  await expect(region('wait 里的 match 编译成决策树').locator('.mt-end.gap')).toHaveCount(1);
  await expect(region('wait：代码里判断几次，运行时判断几次')).toContainText('程序没有通过编译，所以没有运行。');

  // Adding an arm for the missing value is enough to run.
  const editor = page.getByLabel('要检查模式的 Rust 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('(_, true) => 0,', '(_, true) => 0,\n        (Light::Green, false) => 20,'));
  await page.getByRole('button', { name: '检查模式', exact: true }).click();
  await expect(region('每个 match 的结论')).toContainText('每种值都有分支接，每个分支都用得上。');
  await expect(page.locator('.mt-view .ow-output')).toHaveText('30');
});

test('matching: two trees for one match, and the exercise', async ({ page }) => {
  await page.goto('/?lab=matching');
  await page.getByLabel('选择一个观察角度').selectOption('mt-columns');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const trees = region('go 里的 match 编译成决策树');
  await expect(trees.locator('h4')).toHaveText(['决策树，先看第一行最左边', '决策树，先看最多行都要问的']);
  const costs = region('go：代码里判断几次，运行时判断几次').locator('tbody tr');
  await expect(costs.nth(1).locator('td')).toHaveText(['3', '3', '2', '6']);
  await expect(costs.nth(2).locator('td')).toHaveText(['2', '2', '2', '4']);
  await expect(trees.locator('.mt-end.on')).toHaveText(['分支 2', '分支 2']);
  await trees.getByLabel('看哪一个值走的路').selectOption('2');
  await expect(trees.locator('.mt-end.on')).toHaveText(['分支 4', '分支 4']);
  await expect(trees.locator('.mt-tree').nth(1).locator('.mt-look.on')).toHaveText(['看 light', '看 hurry']);

  const editor = page.getByLabel('要检查模式的 Rust 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('        (true, Yellow) => 2,\n        (_, Red) => 0,\n', '        (_, Red) => 0,\n        (true, Yellow) => 2,\n'));
  await page.getByRole('button', { name: '检查模式', exact: true }).click();
  await expect(trees.locator('h4')).toHaveText(['两种次序得到同一棵树']);
  await expect(costs.nth(1).locator('td')).toHaveText(['2', '2', '2', '4']);
});

test('matching: idle arms, guards, empty types and wrong input', async ({ page }) => {
  await page.goto('/?lab=matching');
  const preset = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const verdicts = region('每个 match 的结论');
  await preset.selectOption('mt-order');
  await expect(verdicts.locator('.mt-missing.idle li')).toHaveText(['26', '465..=255']);
  await expect(page.locator('.mt-code em')).toHaveText(['一部分轮不到', '永远轮不到']);
  for (const [id, gaps] of [['mt-edge', ['60_u8', '101_u8..=u8::MAX']], ['mt-guard', ['i32::MIN..=-1_i32', '1_i32..=i32::MAX']], ['mt-never', ['&Answer::Lost(_)']], ['mt-puzzle', ['(true, false, true, true)']]] as const) {
    await preset.selectOption(id);
    await expect(verdicts.locator('.mt-missing code')).toHaveText([...gaps]);
  }
  await preset.selectOption('mt-never');
  await expect(verdicts.locator('h4')).toHaveText(['value，第 8 行：没有漏', 'behind，第 14 行：漏了']);
  await preset.selectOption('mt-simplify');
  await expect(page.locator('.mt-view .ow-output')).toHaveText('5\n6\n0');

  await page.getByLabel('要检查模式的 Rust 程序', { exact: true }).fill('#[derive(Clone, Copy)]\nenum Light { Red, Green }\nfn f(l: Light) -> i32 { match l { Red => 1, Light::Green => 2 } }\nfn main() {}\n');
  await page.getByRole('button', { name: '检查模式', exact: true }).click();
  await expect(page.locator('.mt-view')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('这里的 Red 是一个新变量，什么都能匹配。');
});

test('lab 90 fits a phone, stands on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=matching');
  await expect(page.getByText('这里能写哪些 Rust？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['mt-simplify', 'mt-puzzle', 'mt-never']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += step < last && step + 4 > last ? last - step : 4) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 90 一种情况也不漏：模式匹配的检查与编译' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=matching/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('TRANSPATTERNS');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
