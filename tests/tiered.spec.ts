import { expect, test } from '@playwright/test';

test('tiered compilation: a call in a loop, the switch in the middle of the loop and five ways compared', async ({ page }) => {
  await page.goto('/?lab=tiered');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Java 虚拟机怎样两样都要');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('ti-add');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ti-view strong').first();
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const code = region('这个函数的代码');
  const log = region('编译记录').locator('tbody tr');

  await expect(status).toHaveText('从解释器开始');
  await expect(region('门槛').locator('tbody tr').first().locator('td')).toHaveText(['0 → 3', '调用次数', '4', '200']);
  await next.click();
  await expect(status).toHaveText('请求编译');
  await expect(here).toContainText('到现在调用了 4 次，达到门槛 4。于是请求 C1 按 3 级编译它。');
  await expect(log).toHaveCount(1);
  await expect(log.first().locator('td')).toHaveText(['1', 'add', '3', '370', '370', '—', '—']);
  await next.click();
  await expect(status).toHaveText('编译完成');
  await expect(code.locator('li.ti-count')).toHaveText(/count call/);

  await slider.fill('8');
  await expect(status).toHaveText('栈上替换');
  await expect(region('搬过去的局部变量').locator('tbody tr').first().locator('td')).toHaveText(['i', '1408', '取，后面还要用']);
  await expect(code.locator('li.ti-load')).toHaveCount(2);
  await expect(code.getByLabel('哪个版本')).toHaveValue('3@4');
  await slider.fill('12');
  await expect(status).toHaveText('先回到解释器');
  await expect(region('交还解释器的局部变量')).toContainText('解释器栈帧的同一个位置');

  await slider.fill((await slider.getAttribute('max'))!);
  await expect(status).toHaveText('五种做法的对照');
  const ways = region('五种做法的总时间').locator('tbody tr');
  await expect(ways).toHaveCount(5);
  await expect(ways.first().locator('td').nth(2)).toHaveText('7.4');
  await expect(region('每一级的代码有多快').locator('tbody tr').last().locator('td').nth(2)).toHaveText('1.0');
  await expect(region('程序的输出')).toContainText('60001');

  // The time line answers to the keyboard as well as to the pointer.
  const line = region('时间花在哪一级代码上');
  const slice = line.getByRole('slider', { name: '看哪一段时间' });
  await slice.focus();
  await page.keyboard.press('Home');
  await expect(line.locator('.ti-read')).toContainText('0 级：解释器');
  await line.locator('.ti-plot').hover({ position: { x: 2, y: 40 } });
  await expect(line.locator('.ti-slice.on')).toHaveCount(1);
  await expect(slice).toHaveValue('0');
  // Two level 4 versions: only the one entered at the start knows the constants.
  await preset.selectOption('ti-loop');
  await code.getByLabel('函数').selectOption('sum');
  await code.getByLabel('哪个版本').selectOption('4');
  await expect(code.locator('.ti-code')).toContainText('s = s + 3');
  await code.getByLabel('哪个版本').selectOption('4@10');
  await expect(code.locator('.ti-code')).toContainText('s = s + step');
});

test('tiered compilation: exceptions, the challenge, errors in compiled code and wrong settings', async ({ page }) => {
  await page.goto('/?lab=tiered');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const end = async () => slider.fill((await slider.getAttribute('max'))!);

  await preset.selectOption('ti-queue');
  await slider.fill('27');
  await expect(here).toContainText('于是请求 C1 按 2 级编译它。C2 的队列里有 7 个在等。');
  await expect(region('计数器和代码').locator('.ti-queues dd').last().locator('code')).toHaveCount(7);
  await preset.selectOption('ti-trivial');
  await slider.fill('1');
  await expect(here).toContainText('size 只返回一个常量');

  // The challenge.
  await preset.selectOption('ti-work');
  await end();
  await expect(here).toContainText('五种做法里它最快。');
  const editor = page.getByRole('textbox', { name: '要执行的程序' });
  const apply = page.getByRole('button', { name: '执行', exact: true });
  const source = await editor.inputValue();
  await editor.fill(source.replace('c2=6500', 'c2=40000'));
  await expect(page.getByText('程序已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await end();
  await expect(here).toContainText('五种做法里最快的是“解释器加 C1”');
  await editor.fill(source.replace('i < 4000', 'i < 12'));
  await apply.click();
  await end();
  await expect(region('五种做法的总时间').locator('tbody td:nth-child(3)')).toHaveText(['1.0', '1.0', '1.0', '1.0', '1.0']);

  await editor.fill('int f(int x) {\n  return 10 / x;\n}\nint i = 3000;\nwhile (i >= 0) {\n  i = i - 1;\n  int y = f(i);\n}');
  await apply.click();
  await end();
  await expect(here).toContainText('整数除法的除数不能为 0');
  await expect(region('程序的输出')).toContainText('整数除法的除数不能为 0');
  await editor.fill('// jvm scale=5\nprint(1);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('scale 需要在 0.001–1 之间。');
});

test('lab 78 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=tiered');
  await expect(page.getByText('这里的程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ti-add', 'ti-queue', 'ti-trivial']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 5) {
      await slider.fill(String(Math.min(step + 4, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 78 分层编译和栈上替换';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 37 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=tiered/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 13 讲');
  await expect(source.locator('a[href*="devblogs.microsoft.com"]')).toBeVisible();
});
