import { expect, test } from '@playwright/test';

test('traits: goals, candidates, the proof tree and the code that runs', async ({ page }) => {
  await page.goto('/?lab=traits');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('编译器怎样找到该运行哪一份实现？');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('tr-start');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tr-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  await expect(region('每条 impl 都是一条规则').locator('tbody tr')).toHaveCount(3);
  await slider.focus();
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('(bool, ?2): Show选定了一条');
  await expect(region('谁能满足它').locator('tbody tr')).toHaveText([/3.*\(bool, _\) 不是 i32/, /6.*\(bool, _\) 不是 bool/, /9.*对得上/]);
  await expect(region('证明树').locator('code').first()).toHaveText('(i32, (bool, ?2)): Show');
  await expect(region('还放着的目标和还不知道的类型').locator('tbody tr').last()).toContainText('是整数，还不知道哪一种');
  await page.keyboard.press('End');
  await expect(status).toHaveText('main检查通过');
  await expect(region('运行时每次用的是哪一份').locator('tbody tr')).toHaveCount(5);
  await expect(region('运行时每次用的是哪一份')).toContainText('<7 <true! 8>>');

  await preset.selectOption('tr-missing');
  await expect(slider).toHaveValue('0');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveClass(/failed/);
  await expect(region('报出的错误')).toContainText('E0277');
  await expect(region('报出的错误')).toContainText('Point 没有实现 Show。');

  // The one impl that was missing.
  const editor = page.getByLabel('要求解的 Rust 程序', { exact: true });
  await editor.fill(`${await editor.inputValue()}\nimpl Show for Point {\n    fn show(self) -> String { format!("({}, {})", self.x, self.y) }\n}\n`);
  await page.getByRole('button', { name: '检查并运行', exact: true }).click();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('main检查通过');
  await expect(region('运行时每次用的是哪一份')).toContainText('<3 <(4, 5) 6>>');
});

test('traits: overlapping impls, circles, and the exercise', async ({ page }) => {
  await page.goto('/?lab=traits');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tr-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要求解的 Rust 程序', { exact: true });
  const check = page.getByRole('button', { name: '检查并运行', exact: true });
  const end = async () => { await slider.focus(); await page.keyboard.press('End'); };

  await preset.selectOption('tr-overlap');
  await end();
  await expect(region('任意两条 impl 都不能同时对得上').locator('tbody tr')).toHaveText([/第 6 行和第 9 行.*不会撞上/, /第 6 行和第 12 行.*重叠/, /第 9 行和第 12 行.*不会撞上/]);
  await expect(region('报出的错误')).toContainText('E0119');

  await preset.selectOption('tr-circle');
  await slider.fill('4');
  await expect(status).toHaveText('Tree: Send绕回来了');
  await expect(status).not.toHaveClass(/failed/);
  await slider.fill('14');
  await expect(status).toHaveText('Tree: Show绕回来了');
  await expect(status).toHaveClass(/failed/);

  await preset.selectOption('tr-decide');
  await editor.fill((await editor.inputValue()).replace('impl To<String> for bool', 'impl To<u8> for i32 {\n    fn to(self) -> u8 { 7 }\n}\nimpl To<String> for bool'));
  await check.click();
  await end();
  await expect(region('报出的错误')).toContainText('E0282');
  await editor.fill((await editor.inputValue()).replace('let x = 5.to()', 'let x: bool = 5.to()'));
  await check.click();
  await end();
  await expect(region('运行时每次用的是哪一份')).toContainText('yes');

  await editor.fill('fn main() { let mut x = 1; }');
  await check.click();
  await expect(page.locator('.tr-view')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('mut');
});

test('lab 93 fits a phone, stands on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=traits');
  await expect(page.getByText('这里能写哪些 Rust？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['tr-start', 'tr-sum', 'tr-overlap', 'tr-endless']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 93 trait 求解：编译器怎样找到该用的 impl' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=traits/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('没有讲编译器怎样找 impl');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
