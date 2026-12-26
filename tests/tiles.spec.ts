import { expect, test } from '@playwright/test';

test('tiles: the three ways to cover a[i] = b', async ({ page }) => {
  await page.goto('/?lab=tiles');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('手里有一张指令表');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('tl-book');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.tl-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const tree = page.getByRole('img', { name: /^「\*\(a \+ 4 \* i\) = b」的树，7 个节点/ });
  const numbers = tree.locator('.badge');
  const code = page.locator('.tl-code li code');

  await expect(status).toContainText('一条语句，一张指令表');
  await expect(tree.locator('rect')).toHaveCount(7);
  await expect(numbers).toHaveCount(0);
  await expect(region('指令表').locator('tbody tr')).toHaveCount(8);

  // One instruction per node.
  await next.click();
  await expect(status).toContainText('办法一');
  await expect(numbers).toHaveCount(7);
  await expect(here).toContainText('指令 7 条，代价 19。');
  await expect(code).toHaveCount(7);

  // Maximal munch, one tile per step.
  await next.click();
  await expect(status).toContainText('最大吞进：轮到 =');
  await expect(numbers).toHaveCount(1);
  await expect(region('从这里能盖的指令').locator('tbody tr.chosen')).toHaveText('Store_Offset*(reg + reg) = reg25');
  await next.click();
  await next.click();
  await expect(region('从这里能盖的指令').locator('tbody tr')).toHaveText(['Mul_Memreg <- reg * mem26', 'Mul_Regreg <- reg * reg14']);
  await next.click();
  await next.click();
  await expect(here).toContainText('整棵树铺满了。');
  await expect(code).toHaveText(['R1 <- Load_Mem a', 'R2 <- Load_Const 4', 'R2 <- Mul_Mem R2, i', 'R3 <- Load_Mem b', 'Store_Offset R1, R2, R3']);

  // Dynamic programming in three passes.
  await next.click();
  await expect(status).toContainText('办法三');
  await expect(tree.locator('.cost')).toHaveText(['3', '1', '3', '3']);
  await next.click();
  await next.click();
  await next.click();
  await expect(tree.locator('.cost')).toHaveText(['3', '1', '3', '7', '10', '3', '17']);
  await expect(region('每种盖法要花多少').locator('tbody tr')).toHaveText(['=Store4 + f(+) 10 + f(b) 317', 'Store_Offset5 + f(a) 3 + f(*) 7 + f(b) 318']);
  await next.click();
  await expect(numbers).toHaveCount(5);
  await next.click();
  await expect(code).toHaveText(['R1 <- Load_Mem a', 'R2 <- Load_Mem i', 'R1 <- Lea R1, R2', 'R2 <- Load_Mem b', 'Store R1, R2']);

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toContainText('三种办法对照');
  await expect(region('三种办法并排看').locator('tbody tr')).toHaveText(['最小的一块7193内存 1008 ← 7', '最大吞进5183内存 1008 ← 7', '动态规划5172内存 1008 ← 7']);
  await expect(region('三种办法并排看').locator('dl')).toContainText('铺法一共有5');
});

test('tiles: the results of the other examples', async ({ page }) => {
  await page.goto('/?lab=tiles');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const table = page.getByRole('region', { name: '三种办法并排看', exact: true }).locator('tbody tr');
  const totals = async (id: string) => {
    await preset.selectOption(id);
    await slider.focus();
    await page.keyboard.press('End');
    return table.evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].slice(0, 2).map((cell) => cell.textContent).join(' ')));
  };
  expect(await totals('tl-coins')).toEqual(['17 15', '7 5', '5 3']);
  expect(await totals('tl-yuan')).toEqual(['17 15', '4 2', '4 2']);
  expect(await totals('tl-x86')).toEqual(['7 18', '4 13', '4 13']);
  expect(await totals('tl-stuck')).toEqual(['铺不满', '铺不满', '6 15']);
  await expect(page.locator('.tl-code')).toHaveCount(1);
  expect(await totals('tl-missing')).toEqual(['铺不满', '铺不满', '铺不满']);
  await expect(page.locator('.tl-view [role="status"]')).toHaveClass(/failed/);
  await expect(page.getByRole('region', { name: '观察这一步', exact: true })).toContainText('要补一条能盖住 i * 3 的指令');
  expect(await totals('tl-many')).toEqual(['28 80', '15 73', '21 73']);
  await expect(page.locator('.tl-facts')).toContainText('1458');
});

test('tiles: an edited table, wrong input and the exercise', async ({ page }) => {
  await page.goto('/?lab=tiles');
  const editor = page.getByLabel('指令表和要翻译的语句', { exact: true });
  const run = page.getByRole('button', { name: '选指令' });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const table = (await editor.inputValue()).split('%%')[0]!;
  const munch = page.getByRole('region', { name: '三种办法并排看', exact: true }).locator('tbody tr');
  await editor.fill(`${table}Add_Mem 2: reg <- mem + reg\n%%\na[i] = b`);
  await run.click();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(munch.nth(1)).toContainText('最大吞进518');
  await expect(munch.nth(2)).toContainText('动态规划516');
  await expect(page.locator('.tl-code').last()).toContainText('Add_Mem');
  await editor.fill(`${table}%%\ns = x * y + 1`);
  await run.click();
  await expect(page.getByRole('img', { name: '「s = x * y + 1」的树，6 个节点' })).toBeVisible();
  await editor.fill(`${table}Neg 1: reg <- - reg\n%%\na = b`);
  await run.click();
  await expect(page.getByText('这里要写一个数、一个名字或左括号，现在是 -。').first()).toBeVisible();
});

test('tiles: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=tiles');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: '换成凑钱的问题' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '一课一思：动态规划还能用在哪里' })).toBeVisible();
  await page.goto('/en/?lab=tiles');
  await expect(page.getByRole('region', { name: 'Instruction table', exact: true })).toBeVisible();
  await page.goto('/de/?lab=tiles');
  await expect(page.getByRole('region', { name: 'Befehlstabelle', exact: true })).toBeVisible();
});

test('lab 86 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=tiles');
  await expect(page.getByText('指令表怎样写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['tl-book', 'tl-coins', 'tl-missing']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 86 自己写一张指令表：贪婪地选，还是算清楚再选';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 48 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=tiles/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 单页读取原书第 30 讲');
  await expect(source.locator('a[href*="2008-CGO-DagISel"]')).toBeVisible();
});
