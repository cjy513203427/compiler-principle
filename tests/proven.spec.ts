import { expect, test } from '@playwright/test';

test('proven: rules that look alike, one of them wrong, and the way to put it right', async ({ page }) => {
  await page.goto('/?lab=proven');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('怎样保证两边是同一个意思？');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('pv-start');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.pv-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const promises = region('对照承诺');
  await expect(status).toHaveText('n证明了');
  await expect(region('真的编译，真的运行').locator('.pv-result')).toContainText('机器算出 -21。');
  await expect(region('试出来的，和证明出来的').locator('tbody tr').last()).toContainText('9 条规则里证明了 9 条');

  await preset.selectOption('pv-order');
  await expect(slider).toHaveValue('0');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('a - b错了，有例子');
  await expect(status).toHaveClass(/failed/);
  await expect(promises.locator('.ct-goal')).toHaveText(['b - a', 'a - b']);
  await expect(promises).toContainText('真的编译，真的错了');
  await expect(promises.locator('.ct-model').last()).toContainText('1 - 0');
  await expect(promises.locator('.ct-model').last()).toContainText('应该是 1。');
  const run = region('真的编译，真的运行');
  await run.getByRole('button', { name: '出错的例子', exact: true }).click();
  await expect(run.locator('.pv-result')).toContainText('机器算出 -1。按意思是 1。');
  await expect(run.locator('tbody tr').last()).toContainText('sub rax, rcx');

  const editor = page.getByLabel('要证明的编译规则', { exact: true });
  await editor.fill((await editor.inputValue()).replace('a; push rax; b; pop rcx; sub rax, rcx', 'b; push rax; a; pop rcx; sub rax, rcx'));
  await page.getByRole('button', { name: '逐条证明', exact: true }).click();
  await expect(region('试出来的，和证明出来的').locator('tbody tr').last()).toContainText('只要编译得出来，不论表达式多大、数是多少，结果都对。');
});

test('proven: tests that pass, proofs that do not, and the exercise', async ({ page }) => {
  await page.goto('/?lab=proven');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.pv-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const compare = region('试出来的，和证明出来的').locator('tbody tr');
  const editor = page.getByLabel('要证明的编译规则', { exact: true });
  const prove = page.getByRole('button', { name: '逐条证明', exact: true });

  await preset.selectOption('pv-small');
  await expect(compare.first()).toContainText('1000 个里通过 1000 个');
  await expect(compare.nth(1)).toContainText('例如这个就错了');
  await expect(compare.last()).toContainText('还不能说这个编译器是对的。');

  // Nothing is wrong here, but one promise is missing.
  await preset.selectOption('pv-weak');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('a - b证不出来，也没找到例子');
  await expect(region('对照承诺').locator('.pv-open')).toContainText('试了 400 个表达式，没有一个出错。');
  await editor.fill(`keep stack\n${await editor.inputValue()}`);
  await prove.click();
  await expect(compare.last()).toContainText('3 条规则里证明了 3 条');

  await preset.selectOption('pv-register');
  await editor.fill((await editor.inputValue()).replace('keep stack', 'keep stack, rbx'));
  await prove.click();
  await expect(compare.last()).toContainText('3 条规则里证明了 2 条');
  await editor.fill((await editor.inputValue()).replace('a; mov rbx, rax; b; add rax, rbx', 'push rbx; a; mov rbx, rax; b; add rax, rbx; pop rbx'));
  await prove.click();
  await expect(compare.last()).toContainText('3 条规则里证明了 3 条');

  await editor.fill('n => mov rax, n\na + b => a; push rax; b; pop rcx; mul rcx\nrun 1');
  await prove.click();
  await expect(page.locator('.pv-view')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('mul');
});

test('lab 92 fits a phone, stands on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=proven');
  await expect(page.getByText('这里能写哪些规则？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['pv-start', 'pv-branch', 'pv-divided', 'pv-peephole']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 92 编译器自己对不对：逐条证明编译规则' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=proven/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('没有讲怎样证明编译器');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
