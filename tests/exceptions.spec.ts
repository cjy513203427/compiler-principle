import { expect, test } from '@playwright/test';

test('exceptions: sets of the check, copies of finally, the search through the tables and three costs', async ({ page }) => {
  await page.goto('/?lab=exceptions');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('要穿过好几层调用才有人接');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('xt-finally');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ex-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  /** Goes forward until the message of the step contains the text. */
  const walk = async (text: string) => { for (let guard = 0; guard < 40 && !(await here.textContent())!.includes(text); guard++) await next.click(); await expect(here).toContainText(text); };

  await expect(status).toHaveText('第一步：检查每个异常有没有人管');
  await walk('进入 try。后面的 catch 会接 NotFound');
  const sets = region('方法 safe 里的受检异常');
  await expect(sets.locator('.ex-sets > div').first()).toHaveText('外面有人接NotFound');
  await walk('调用 read');
  await expect(sets.locator('.ex-sets > div').nth(1)).toHaveText('到这里为止可能抛出NotFound');
  await expect(region('程序').locator('ol mark')).toHaveText('read(n)');

  await walk('第 3 份');
  await expect(status).toHaveText('第二步：生成字节码和异常表');
  const code = region('方法 safe 的字节码和异常表');
  await expect(code.locator('.ex-code tr.copy')).toHaveCount(3);
  await expect(code.locator('.ex-code tr.copy').first()).toContainText('第 13 行，第 3 份');
  await expect(code.locator('.ex-table tbody tr')).toHaveText(['10515NotFound第 9 行', '20528任何第 9 行', '3151828任何第 9 行']);

  await walk('表是空的');
  await expect(status).toHaveText('第三步：执行这一层没有人接');
  const machine = region('虚拟机');
  await expect(machine.locator('.ex-calls li')).toHaveText([/main/, /safe/, /read/]);
  await expect(machine).toContainText('异常 NotFound #1 的栈轨迹');
  await next.click();
  await expect(status).toHaveText('第三步：执行找到了');
  await expect(region('方法 safe 的字节码和异常表').locator('.ex-table tbody tr').first()).toHaveClass('landing');
  await expect(region('方法 safe 的字节码和异常表').locator('.ex-table tbody tr').first()).toContainText('合适');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('第四步：比较三种做法');
  await expect(region('为了异常多做的事').locator('tbody tr').first().locator('td')).toHaveText(['0', '10', '10']);
  await expect(region('每个 finally 写了几份').locator('tbody tr')).toHaveText(['safe133824']);
  await expect(region('输出')).toContainText('没有人接住的异常：ArithmeticException');

  await preset.selectOption('xt-nested');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(region('每个 finally 写了几份').locator('tbody tr td:nth-child(3)')).toHaveText(['2', '4', '8']);
});

test('exceptions: errors, an edited program and wrong input', async ({ page }) => {
  await page.goto('/?lab=exceptions');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const end = async () => slider.fill((await slider.getAttribute('max'))!);
  await page.getByLabel('选择一个观察角度').selectOption('xt-check');
  await end();
  await expect(region('观察这一步')).toContainText('报错的地方一共 3 处');
  await expect(region('编译器到这一步说过的话').getByRole('listitem')).toHaveText([/第 16 行 Locked 已经被前面的 catch 接走了/, /第 13 行 会抛出受检异常 Broken/, /第 23 行 try 里面不可能抛出 Broken/]);

  const editor = page.getByRole('textbox', { name: '会抛出异常的程序' });
  const run = page.getByRole('button', { name: '编译并执行', exact: true });
  await editor.fill('class Bad extends Exception { }\nclass Main {\n  public static void main(String[] args) throws Bad {\n    try {\n      throw new Bad();\n    } finally {\n      System.out.println(7);\n    }\n  }\n}');
  await run.click();
  await end();
  await expect(region('输出')).toContainText('7');
  await expect(region('输出')).toContainText('没有人接住的异常：Bad');
  await editor.fill('class Bad { }\nclass Main { }');
  await run.click();
  await expect(page.getByText('本页除了 Main 都是异常类').first()).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('lab 80 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=exceptions');
  await expect(page.getByText('这里的程序怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['xt-finally', 'xt-check', 'xt-nested']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 4) {
      await slider.fill(String(Math.min(step + 3, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 80 异常：从检查到执行';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 62 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=exceptions/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 11 讲');
  await expect(source.locator('a[href*="itanium-cxx-abi"]')).toBeVisible();
});
