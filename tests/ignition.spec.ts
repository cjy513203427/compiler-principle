import { expect, test } from '@playwright/test';

test('accumulator bytecode: the frame, the code of V8, single steps and the five runs', async ({ page }) => {
  await page.goto('/?lab=ignition');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('加法那一条却只写了一个操作数');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ig-add');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ig-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  // Where the registers are: the byte in the instruction is the distance from the frame pointer.
  await expect(status).toHaveText('栈帧里的寄存器');
  await expect(page.locator('.ig-status span')).toHaveText('函数 1 个 · V8 的字节码 32 个字节');
  await expect(region('栈帧的每一格').locator('tbody tr').first()).toHaveText('+4参数 ba104');
  await expect(region('栈帧的每一格').locator('tbody tr')).toHaveCount(11);

  await next.click();
  await expect(status).toHaveText('生成的字节码');
  const code = region('字节码：函数 add').locator('tbody tr');
  await expect(code).toHaveText(['00b 04Ldar a1把 a1 读进累加器', '23b 03 00Add a0, [0]累加器 = a0 + 累加器', '5aeReturn返回，结果在累加器里']);
  await expect(region('少写了哪些搬运')).toContainText('每一步都搬：5 条');
  await expect(region('少写了哪些搬运').locator('.ig-gone')).toHaveText(['Ldar a0', 'Star0']);

  await slider.fill('4');
  await expect(status).toHaveText('一条一条地执行');
  await expect(here).toContainText('Add a0, [0]：累加器 = a0 + 累加器。a0 放的是 a。累加器现在是 5。');
  await expect(page.locator('.ig-cells .ig-changed')).toHaveText('累加器5');
  await expect(region('源程序').locator('mark')).toHaveText('a + b');
  await expect(code.nth(1)).toHaveAttribute('aria-current', 'step');

  await slider.fill('11');
  await expect(status).toHaveText('五种代码的对照');
  const row = (label: string) => region('五种代码的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('执行的指令')).toHaveText(['执行的指令', '13', '10', '18', '16', '16']);
  await expect(row('读写栈帧')).toHaveText(['读写栈帧', '24', '20', '17', '15', '15']);
  await page.getByLabel('查看哪一种代码').focus();
  await page.keyboard.press('ArrowDown');
  await expect(region('“寄存器机：三个操作数”的结果')).toContainText('和 JavaScript 的结果一样');
  await expect(region('“寄存器机：三个操作数”的代码').getByRole('list', { name: '函数 add' }).getByRole('listitem').first()).toHaveText('0add t0, a, b4');
});

test('a variable that changes halfway, the challenge, loops and messages', async ({ page }) => {
  await page.goto('/?lab=ignition');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('JavaScript 程序代码', { exact: true });
  const apply = page.getByRole('button', { name: '编译成五种代码并执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('ig-change');
  await slider.fill('1');
  await expect(region('字节码：函数 change').locator('tbody tr').first()).toContainText('Mov a0, r0');
  await toEnd();
  await expect(region('这一步')).toContainText('直接用变量的一种算错了。');
  await page.getByLabel('查看哪一种代码').selectOption('careless');
  await expect(region('“累加器：直接用变量”的结果')).toContainText('输出：0 4');
  await expect(region('“累加器：直接用变量”的结果')).toContainText('JavaScript 的输出是：4 4');

  // The challenge: b = a leaves a alone, so nothing has to be kept.
  await editor.fill((await editor.inputValue()).replace('a - (a = b)', 'a - (b = a)'));
  await expect(page.getByText('程序已修改。编译并执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await slider.fill('1');
  await expect(region('字节码：函数 change').locator('tbody tr')).toContainText(['Mov a0, a1', 'Ldar a1', 'Sub a0, [0]', 'Return']);
  await toEnd();
  await expect(region('这一步')).toContainText('直接用变量也没有出错。');

  await editor.fill('let x = 1;\nwhile (true) {\n  x = 1 - x;\n}');
  await apply.click();
  await toEnd();
  await expect(region('这一步')).toContainText('程序碰到了本页的上限');
  await editor.fill('let x = 1;\nfunction f() {\n  return x;\n}\nprint(f());');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('函数里不能用最外层的变量 x，请当作参数传进来。');
  await editor.fill('print(7 / 2);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('本页的方言没有 /，请换一种写法。');
});

test('lab 65 fits a phone, sits after lab 63 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=ignition');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ig-chain', 'ig-swap', 'ig-wide']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 65 带累加器的字节码' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 65 带累加器的字节码')).toBe(names.findIndex((name) => name.startsWith('打开实验 63 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=ignition/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 20 讲');
  await expect(source.getByRole('link', { name: /bytecode-register-optimizer\.cc/ })).toHaveAttribute('href', /v8/);
  await expect(source.getByRole('link', { name: /V8 · Sparkplug/ })).toHaveAttribute('href', /v8\.dev/);
});
