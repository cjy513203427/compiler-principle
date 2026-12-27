import { expect, test } from '@playwright/test';

test('turbofan: feedback, the graph on every level, and a call that falls back', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一步步变成一条加法指令');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('tf-add');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  await expect(status).toContainText('解释执行，收集反馈');
  await expect(region('每个运算看到了什么').locator('tbody tr')).toHaveText([/a \+ b.*SignedSmall/]);
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('建图');
  await expect(boxes).toHaveText([/Parameter\[1\]/, /Parameter\[2\]/, /SpeculativeSafeIntegerAdd\[SignedSmall\]/, /Return/]);
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('插入转换和检查');
  await expect(boxes).toHaveText([/Parameter/, /Parameter/, /CheckedTaggedSignedToInt32/, /CheckedTaggedSignedToInt32/, /CheckedInt32Add/, /ChangeInt32ToTagged/, /Return/]);
  await page.keyboard.press('ArrowRight');
  await expect(region('编译出来的代码')).toContainText('Int32AddWithOverflow');
  await page.keyboard.press('ArrowRight');
  await expect(region('内置函数 Add')).toContainText('TaggedIsSmi(left) && TaggedIsSmi(right)');
  for (let step = 0; step < 2; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('Deoptimizer');
  await expect(region('add(2147483647, 1) 执行的代码').locator('.tf-stop')).toContainText('DeoptimizeIf[overflow]');
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/add\(5, 6\).*11.*一样/, /2147483648.*一样.*逆优化：overflow/, /add\(1, 2\).*3.*解释器/]);
  await expect(region('每个运算在各层变成什么').locator('.tf-levels > li')).toHaveCount(1);
});

test('turbofan: truncation in the exercise, and builtins of one’s own', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行', exact: true });
  const end = async () => { await slider.focus(); await page.keyboard.press('End'); };
  const calls = region('编译以后的每次调用').locator('tbody tr');

  await preset.selectOption('tf-zero');
  await end();
  await expect(calls.last()).toContainText('逆优化：minus zero');
  await editor.fill((await editor.inputValue()).replace('a * b', '(a * b) | 0'));
  await compile.click();
  await end();
  await expect(calls.last()).toHaveText(/multiply\(-1, 0\).*0.*一样/);
  await expect(calls.last()).toContainText('编译出来的代码');

  await preset.selectOption('tf-careless');
  await end();
  await expect(calls).toHaveText([/11.*一样/, /-2147483648.*应该是 2147483648/, /1\.5.*一样/, /读错了内存/]);
  await page.getByLabel('查看哪一次调用').selectOption('1');
  await expect(region('add(2147483647, 1) 花了多少').locator('tbody tr')).toHaveCount(2);

  await editor.fill((await editor.inputValue()).replace('Int32Add(SmiToInt32(left), SmiToInt32(right))', 'Int32Add(left, right)'));
  await compile.click();
  await expect(page.locator('.diagnostic, [role="alert"]').first()).toContainText('这里要 32 位整数');
});

test('turbofan: the graph scrolls inside its box on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  await page.getByLabel('选择一个观察角度').selectOption('tf-resume');
  await page.getByRole('slider', { name: '当前步骤' }).fill('5');
  const graph = page.locator('.tf-scroll');
  await graph.waitFor();
  const [inner, outer, wide] = await graph.evaluate((node) => [node.scrollWidth, node.clientWidth, document.documentElement.scrollWidth]);
  expect(inner).toBeGreaterThan(outer);
  expect(wide).toBeLessThanOrEqual(390);
});

test('turbofan: a condition, a way that never ran, and compiling again', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const told = region('这一步');
  const boxes = region('节点图').locator('.tf-box');
  /** Goes forward with the keyboard until the text of the step says so. */
  const until = async (text: string) => {
    for (let step = 0; step < 40; step++) {
      if ((await told.textContent())!.includes(text)) return;
      await page.keyboard.press('ArrowRight');
    }
    throw new Error(`no step says ${text}`);
  };
  await preset.selectOption('tf-branch');
  await slider.focus();
  await until('条件把图分成 4 个基本块');
  await expect(boxes.filter({ hasText: 'Phi' })).toHaveCount(1);
  await expect(region('节点图')).toContainText('Branch');

  await preset.selectOption('tf-cold');
  await slider.fill('0');
  await slider.focus();
  await until('从来没有执行过，没有反馈可用');
  await expect(boxes.filter({ hasText: 'SpeculativeSafeIntegerSubtract' })).toHaveCount(0);
  await until('第 2 次编译：反馈比上一次多');
  await expect(boxes.filter({ hasText: 'SpeculativeSafeIntegerSubtract' })).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/price\(4, 0\).*40.*一样/, /price\(4, 1\).*36.*一样.*逆优化：Insufficient type feedback/, /price\(6, 1\).*54.*一样/, /price\(6, 0\).*60.*一样/]);
  await page.getByLabel('查看哪一次编译').selectOption('0');
  await expect(region('每个运算在各层变成什么')).toContainText('Deoptimize');
});

test('turbofan: hidden classes, and code that is thrown away', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const end = async () => { await slider.focus(); await page.keyboard.press('End'); };
  const calls = region('编译以后的每次调用').locator('tbody tr');

  await preset.selectOption('tf-widen');
  await slider.fill('0');
  await expect(region('隐藏类').locator('tbody tr')).toHaveText([/M1.*x.*Smi/]);
  await end();
  await expect(calls).toHaveText([/4.*一样.*第 1 次编译的代码/, /1\.5.*一样.*逆优化：wrong map/, /5.*一样.*第 2 次编译的代码/, /lab 1.*一样.*代码作废/, /6.*一样.*解释器/]);

  await preset.selectOption('tf-point');
  await end();
  await expect(calls.last()).toContainText('逆优化：wrong map');
  // The same order of the properties, and the check passes.
  await editor.fill((await editor.inputValue()).replace('{ y: 6, x: 5 }', '{ x: 5, y: 6 }'));
  await page.getByRole('button', { name: '编译并运行', exact: true }).click();
  await end();
  await expect(calls.last()).toHaveText(/83.*一样.*编译出来的代码/);
  await editor.fill((await editor.inputValue()).replace('return', 'p.x = 1; return'));
  await page.getByRole('button', { name: '编译并运行', exact: true }).click();
  await expect(page.locator('.diagnostic, [role="alert"]').first()).toBeVisible();
});

test('turbofan: basic blocks stay inside the figure on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  await page.getByLabel('选择一个观察角度').selectOption('tf-poly');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (const step of [3, 5, 7, last]) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `step ${step}`).toBeLessThanOrEqual(390);
  }
});
