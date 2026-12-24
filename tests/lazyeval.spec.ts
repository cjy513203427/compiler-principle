import { expect, test } from '@playwright/test';

test('lazy evaluation: instructions, suspended expressions, strictness and the four ways compared', async ({ page }) => {
  await page.goto('/?lab=lazyeval');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('函数不改动外面的东西');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('hs-g');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.hs-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  await slider.fill('2');
  await expect(status).toHaveText('翻译成指令');
  await expect(here).toContainText('只有 print 真的要一个值，别的都可以往后放。');
  await expect(region('main 的指令').locator('.hs-code').first()).toContainText('= suspend main·');

  await next.click();
  await expect(status).toHaveText('按需执行');
  const board = region('挂起过的表达式').locator('.hs-board > li');
  await expect(board).toHaveText(['#1f 4还没算']);
  await expect(page.locator('.hs-source mark')).toHaveText('f 4');
  await next.click();
  await expect(here).toContainText('打印出 0。');
  await next.click();
  await next.click();
  await expect(here).toContainText('现在真的要用 #2 的值了，于是去算 f 4。');
  await expect(page.locator('.hs-source mark')).toHaveText('x');
  await expect(board).toHaveText(['#1f 4还没算', '#2f 4正在算']);

  const last = Number(await slider.getAttribute('max'));
  await slider.fill(String(last - 1));
  await expect(status).toHaveText('严格性分析');
  await expect(page.locator('.hs-status span')).toHaveText('第 2 轮，一共 2 轮');
  await expect(region('每个参数的结论').locator('tbody tr').nth(1)).toHaveText('gcondition一定会用到x不一定会用到');
  await expect(region('为什么').locator('li').filter({ hasText: 'x + x' }).last()).toHaveText('x + x要用：x');

  await slider.fill(String(last));
  await expect(status).toHaveText('四种做法的对照');
  const row = (label: string) => region('四种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('打印的结果')).toHaveText(['打印的结果', '相同', '相同', '以它为准', '相同']);
  await expect(row('一共执行几步')).toHaveText(['一共执行几步', '58', '134', '58', '39']);
  await expect(row('去算了几次')).toHaveText(['去算了几次', '0', '22', '5', '1']);
  const same = region('同一个函数');
  const pick = page.getByLabel('查看哪个函数');
  await pick.focus();
  await page.keyboard.press('g');
  await expect(pick).toHaveValue('g');
  await expect(same.locator('.hs-ways > div').first().locator('.hs-code li')).toHaveCount(5);
  await expect(same.locator('.hs-ways > div').first()).not.toContainText('force');
  await expect(same.locator('.hs-ways > div').nth(1)).toContainText('force x');
  await expect(region('打印出来的').getByRole('listitem')).toHaveText(['0', '32', '0', '32', '0', '32', '0', '32']);
});

test('parts not computed, call by value that fails, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=lazyeval');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('Haskell 代码', { exact: true });
  const apply = page.getByRole('button', { name: '翻译并执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const row = (label: string) => region('四种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');

  await angle.selectOption('hs-tree');
  await slider.fill('13');
  await expect(region('这一步')).toContainText('老的对象指向了新的对象。');
  await expect(region('名字现在的值').locator('dd')).toHaveText(['Node _ 5 _', '_']);

  await angle.selectOption('hs-unless');
  await toEnd();
  await expect(row('打印的结果')).toHaveText(['打印的结果', '不一样', '相同', '以它为准', '相同']);
  await expect(region('打印出来的').locator('.hs-ways > div').first()).toContainText('除数是 0。');

  // A name defined by itself: computing it first is not possible.
  await angle.selectOption('hs-loop');
  await toEnd();
  await expect(row('打印的结果').nth(1)).toHaveText('做不到');
  await expect(row('数据有没有连成环')).toHaveText(['数据有没有连成环', '—', '—', '有环', '有环']);
  await expect(region('打印出来的').locator('.hs-ways > div').nth(2)).toContainText('<<loop>>');

  // The challenge: nobody asks for acc any more.
  await angle.selectOption('hs-sum');
  await toEnd();
  await expect(row('挂起几个表达式')).toHaveText(['挂起几个表达式', '0', '10', '10', '0']);
  await editor.fill((await editor.inputValue()).replace('then acc', 'then 0'));
  await expect(page.getByText('代码已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(row('挂起几个表达式')).toHaveText(['挂起几个表达式', '0', '10', '10', '5']);
  await expect(row('其中从来没有算的').nth(4)).toHaveText('5');

  await editor.fill('main = print (1 + True)');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('这里需要 Int，给的是 Bool。');
});

test('lab 72 fits a phone, sits after coroutines on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=lazyeval');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['hs-fibs', 'hs-tree', 'hs-loop']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 72 延迟求值' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 72 延迟求值')).toBe(names.findIndex((name) => name.startsWith('打开实验 58 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=lazyeval/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 39 讲');
  await expect(source.locator('a[href*="theory-practice-demand-analysis-haskell"]')).toBeVisible();
});
