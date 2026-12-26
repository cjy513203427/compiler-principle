import { expect, test } from '@playwright/test';

test('contracts: a sum that overflows, walked back and run', async ({ page }) => {
  await page.goto('/?lab=contracts');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('要保证不溢出、不越界、算得对，编译器还要证明什么？');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('ct-max');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.ct-view [role="status"]');
  const region = (name: string | RegExp) => page.getByRole('region', { name, exact: true });
  const walk = region('从目标往回走').locator('tbody tr');
  const question = region('交给证明器的问题');
  await expect(status).toHaveText('max · returns-1证明了');
  await expect(question.locator('.ct-question li')).toHaveText(['x < y走这条路的条件']);
  await expect(region('去掉契约，真的运行').locator('tbody tr')).toHaveCount(3);

  await preset.selectOption('ct-middle');
  await expect(status).toHaveText('middle · overflow_add-result有反例');
  await expect(status).toHaveClass(/failed/);
  await expect(question.locator('.ct-model dd')).toHaveText(['1', '4294967295']);
  await expect(question.locator('.ct-model')).toContainText('用 low = 1, high = 4294967295 真的运行一次，就在这里出错。');
  await expect(page.locator('.ct-code li').nth(4)).toHaveClass('now');
  await expect(page.locator('.ct-code li').nth(4).locator('em')).toHaveClass('refuted');
  await expect(region('去掉契约，真的运行').locator('tbody tr')).toHaveText(['Rust，调试版20015第 5 行：attempt to add with overflow', 'Rust，发布版000151852516353']);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('main · middle(…)₂-requires证明了');
  await slider.fill('4');
  await expect(walk).toHaveText(['10目标low ≤ result × result ≤ high', /^12赋值：换掉名字result = low \+ \(high - low\) \/ 2low ≤ low \+ \(high - low\) \/ 2 × /, '9requires 说的low ≤ high不变，多知道一条']);

  // The better formula in both places leaves nothing to complain about.
  const editor = page.getByLabel('要证明的 Rattle 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('(low + high) / 2', 'low + (high - low) / 2'));
  await page.getByRole('button', { name: '列出目标并证明', exact: true }).click();
  await expect(region('所有目标：8 个里证明了 8 个')).toContainText('Rattle 这时才肯构建');
  await expect(region('去掉契约，真的运行').locator('tbody tr').last()).toHaveText('全部证明以后，像 Rattle000154000000001');
});

test('contracts: the exercise about a weak invariant, and what a proof does not say', async ({ page }) => {
  await page.goto('/?lab=contracts');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const status = page.locator('.ct-view [role="status"]');
  await preset.selectOption('ct-weak');
  await slider.fill('2');
  await expect(status).toHaveText('count_above · overflow_add-count有反例');
  await expect(region('交给证明器的问题').locator('.ct-model')).toContainText('没有一次在这里出错。');
  const editor = page.getByLabel('要证明的 Rattle 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('invariant { i ≤ length readings.now }', 'invariant { i <= length readings.now && count <= i }').replace('-> usize\n', '-> usize\n    ensures { result ≤ length readings.now }\n'));
  await page.getByRole('button', { name: '列出目标并证明', exact: true }).click();
  await expect(region('所有目标：7 个里证明了 7 个')).toBeVisible();

  await preset.selectOption('ct-misleading');
  await expect(page.locator('.ct-warn')).toContainText('never 的 requires（第 8 行）没有任何输入能满足');
  await expect(region('所有目标：3 个里证明了 3 个')).toBeVisible();
  await expect(region('去掉契约，真的运行').locator('.ct-end').first()).toContainText('走了太多步还没有结束');
  await preset.selectOption('ct-squares');
  await expect(page.locator('.ct-code em.unknown')).toContainText('returns');
  await expect(region('所有目标：9 个里证明了 8 个').locator('li.unknown')).toHaveCount(1);

  await editor.fill('fn f(n: i32) -> u8 { 0 }\nfn main() {}\n');
  await page.getByRole('button', { name: '列出目标并证明', exact: true }).click();
  await expect(page.locator('.ct-view')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('这里的类型只能是');
});

test('lab 91 fits a phone, stands on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=contracts');
  await expect(page.getByText('这里能写哪些 Rattle？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ct-search', 'ct-root', 'ct-squares']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
    // The names of the goals wrap below their line instead of leaving the screen.
    expect(await page.evaluate(() => { const box = document.querySelector('.ct-code')!.getBoundingClientRect(); return [...document.querySelectorAll('.ct-code em')].every((one) => one.getBoundingClientRect().right <= box.right + 1); }), id).toBe(true);
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 91 先证明，再编译：契约与证明义务' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=contracts/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('没有讲契约和证明');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
