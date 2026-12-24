import { expect, test } from '@playwright/test';

test('Sea of Nodes: building the graph, simplifying it, placing the nodes and the five ways compared', async ({ page }) => {
  await page.goto('/?lab=seanodes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('int b = a * 2; 写在循环里');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('sn-foo');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.sn-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');
  const nodes = page.locator('.sn-graph title');

  await slider.fill('1');
  await expect(status).toHaveText('建图');
  await expect(page.locator('.sn-status span')).toHaveText('基本块 4 个 · 固定节点 2 个 · 浮动节点 4 个');
  await next.click();
  await expect(here).toContainText('φ：v3、v4。新的浮动节点：v6。浮动节点只记住自己的输入，不属于哪个块。');
  await expect(nodes).toHaveText(['开始', '块 2：循环开头', 'v3 = φ(0, v9)', 'v4 = φ(0, v11)', 'If v6', 'v6 = v4 < 10', 'v1 = 参数 a']);
  await expect(region('源程序').locator('mark')).toHaveText('for (int i = 0; i < 10;');

  await slider.fill('7');
  await expect(status).toHaveText('规范化');
  await expect(here).toContainText('强度削减：乘以 2 的幂改成左移。v8：v1 × 2 改成 v1 << 1。');

  await slider.fill('10');
  await expect(status).toHaveText('放回基本块');
  await expect(here).toContainText('那里在循环里，往上退到循环外面的块 1，只算一次。');
  await expect(region('v8 可以放的块').getByRole('listitem')).toHaveText(['块 1外面有 0 层循环最早 · 放在这里', '块 2外面有 1 层循环', '块 3外面有 1 层循环最晚']);
  await expect(region('每个浮动节点放在哪里').locator('tr.current td')).toHaveText(['v8', 'v1 << 1', '块 1', '块 3', '块 1']);

  await slider.fill('12');
  await expect(status).toHaveText('排好的代码');
  await expect(region('排好的代码')).toContainText('v9 = v3 + v8');

  await slider.fill('13');
  await expect(status).toHaveText('五种做法的对照');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('结果')).toHaveText(['结果', '正确', '正确', '正确', '正确', '正确']);
  await expect(row('算了几次')).toHaveText(['算了几次', '82', '68', '82', '64', '64']);
  await expect(region('“尽晚，但不进循环”的结果')).toContainText('foo(3)：60foo(-1)：-20');
  await page.getByLabel('查看哪一种做法').focus();
  await page.keyboard.press('ArrowUp');
  await expect(region('“尽晚计算”的结果')).toContainText('和照源程序的位置执行一样');
});

test('reads of memory, a guarded division, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=seanodes');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('函数代码', { exact: true });
  const apply = page.getByRole('button', { name: '建图并放回基本块' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');

  await angle.selectOption('sn-order');
  await slider.fill('3');
  await expect(region('这一步')).toContainText('让读内存也浮动起来：v2、v7。');
  await expect(page.locator('.sn-memory')).toHaveCount(2);
  await toEnd();
  await expect(row('读了几次内存')).toHaveText(['读了几次内存', '4', '2', '2', '2', '2']);
  await expect(region('“不看内存边和控制边”的结果')).toContainText('正确的结果是：take(3)：3 · take(4)：307 · 字段 count = 7');

  await angle.selectOption('sn-guard');
  await toEnd();
  await expect(region('“不看内存边和控制边”的结果')).toContainText('除数是 0，程序停止。');

  // The challenge: once the loop writes scale, reading it cannot leave the loop.
  await angle.selectOption('sn-fields');
  await toEnd();
  await expect(row('读了几次内存')).toHaveText(['读了几次内存', '14', '10', '14', '10', '4']);
  await editor.fill((await editor.inputValue()).replace('    i++;', '    i++;\n    scale = scale + 1;'));
  await expect(page.getByText('函数已修改。重新建图后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await page.getByLabel('查看哪一种做法').selectOption('middle');
  await expect(region('“尽晚，但不进循环”的代码').locator('.sn-blocks > *').first()).not.toContainText('读取 scale');

  await editor.fill('int f(int a) { return 8 / a; }\nf(0);');
  await apply.click();
  await toEnd();
  await expect(region('这一步')).toContainText('正确的执行会在这里停下：除数是 0，程序停止。');
  await editor.fill('int f(int a) { return f(a); }\nf(0);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('函数里不能再调用函数。');
});

test('lab 68 fits a phone, sits after lab 55 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=seanodes');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['sn-foo', 'sn-fields', 'sn-nested']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 68 节点之海' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 68 节点之海')).toBe(names.indexOf('打开实验 55 内存 SSA') + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=seanodes/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 14 讲');
  await expect(source.getByRole('link', { name: /Graal 23\.1\.2/ })).toHaveAttribute('href', /repo1\.maven\.org/);
  await expect(source.getByRole('link', { name: /Land ahoy/ })).toHaveAttribute('href', /v8\.dev/);
});
