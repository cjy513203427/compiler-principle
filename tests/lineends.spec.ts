import { expect, test } from '@playwright/test';

test('line ends: three decisions at each line end, the statements read and the rules side by side', async ({ page }) => {
  await page.goto('/?lab=lineends');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('语句写到哪里为止');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('le-minus');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.le-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const rows = region('程序和换行的地方').locator('.le-source tbody tr');
  const choices = region('三种语言各怎么决定').locator('li');

  await expect(status).toContainText('同一段文字，三种语言来读');
  await expect(here).toContainText('换行的地方有 3 处');
  await expect(rows.locator('i')).toHaveCount(3);
  await expect(choices).toHaveCount(0);

  // total = price ⏎ - discount
  await next.click();
  await expect(status).toContainText('第 1 行的行尾');
  await expect(here).toContainText('只有 JavaScript 接着往下读');
  await expect(rows.first()).toHaveClass('now');
  await expect(rows.first().locator('.mark')).toHaveText([';', ';', '↩']);
  await expect(rows.locator('mark.before')).toHaveText('price');
  await expect(rows.locator('mark.after')).toHaveText('-');
  await expect(choices).toHaveText([/^Go;语句结束price 可以做语句的最后一个 Token/, /^Kotlin;语句结束语句读到 price 已经完整，- 在新的一行/, /^JavaScript↩接着往下读- 能接在 price 后面/]);

  // ok = total >= 0 ⏎ && ready
  await next.click();
  await next.click();
  await expect(status).toHaveClass(/failed/);
  await expect(rows.nth(2).locator('.mark')).toHaveText([';', '↩', '↩']);
  await expect(rows.first().locator('.mark')).toHaveText([';', ';', '↩']);
  await expect(choices.first()).toHaveClass('failed');
  await expect(choices.first()).toContainText('没有哪条语句能以 && 开头');

  await next.click();
  await expect(page.getByRole('region', { name: 'Go', exact: true }).locator('li')).toHaveText(['total = price;', '-discount;', 'ok = total >= 0;', '这里不能出现 &&。']);
  await expect(page.getByRole('region', { name: 'Kotlin', exact: true }).locator('li')).toHaveText(['total = price;', '-discount;', 'ok = (total >= 0) && ready;']);
  await expect(page.getByRole('region', { name: 'JavaScript', exact: true }).locator('li')).toHaveText(['total = price - discount;', 'ok = (total >= 0) && ready;']);
  await expect(page.locator('.le-lines code.unused')).toHaveText(['-discount;', '-discount;']);
  await expect(page.locator('.le-advice')).toHaveText('total = price -\n  discount\nok = total >= 0 &&\n  ready');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toContainText('三种规则对照');
  await expect(region('三种规则并排看').locator('tbody tr').filter({ hasText: /结束语句|接着读|读出的|没有用到|结果/ })).toHaveText(['在换行处结束语句321', '越过换行接着读012', '读出的语句332', '没有用到的值110', '语法分析的结果语法错误没有语法错误没有语法错误']);
});

test('line ends: the decisions in every example', async ({ page }) => {
  await page.goto('/?lab=lineends');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const rows = page.locator('.le-source tbody tr');
  /** The signs of the three languages behind each line, once all line ends are decided. */
  const signs = async (id: string) => {
    await preset.selectOption(id);
    await slider.fill(String(Number(await slider.getAttribute('max')) - 2));
    return (await rows.evaluateAll((items) => items.map((item) => [...item.querySelectorAll('.mark')].map((cell) => cell.textContent).join('')))).filter(Boolean);
  };
  expect(await signs('le-chain')).toEqual([';↩↩', ';↩↩']);
  expect(await signs('le-paren')).toEqual([';;↩']);
  expect(await signs('le-return')).toEqual(['···', ';;;', ';;;', ';;·']);
  expect(await signs('le-plus')).toEqual([';;;', ';↩↩']);
  expect(await signs('le-inside')).toEqual([';↩↩', ';;;', ';↩↩']);
  expect(await signs('le-comment')).toEqual([';↩↩', ';;;', '↩··']);

  // Every example can be read by at least one language, except the one that lacks a semicolon.
  const failures = async (id: string) => {
    await preset.selectOption(id);
    await slider.fill(String(Number(await slider.getAttribute('max')) - 1));
    return page.locator('.le-results section').evaluateAll((items) => items.filter((item) => item.querySelector('.error')).map((item) => item.getAttribute('aria-label')));
  };
  expect(await failures('le-oneline')).toEqual(['Go', 'Kotlin', 'JavaScript']);
  expect(await failures('le-call')).toEqual(['Go']);
  expect(await failures('le-brace')).toEqual(['Go']);
  expect(await failures('le-comment')).toEqual(['Go', 'JavaScript']);
});

test('line ends: edited statements, wrong input and the exercise', async ({ page }) => {
  await page.goto('/?lab=lineends');
  const editor = page.getByLabel('要读的语句', { exact: true });
  const run = page.getByRole('button', { name: '读语句' });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const lines = page.locator('.le-results .le-lines');
  await editor.fill('a = b\n(c).run()');
  await run.click();
  await slider.fill('2');
  await expect(page.locator('.le-results section li')).toHaveText(['a = b;', 'c.run();', 'a = b;', 'c.run();', 'a = b(c).run();']);
  await expect(page.locator('.le-lines .error, .le-lines .unused')).toHaveCount(0);
  await editor.fill('a = b;\n[c, d] = [d, c]');
  await run.click();
  await slider.fill('2');
  await expect(lines.last()).toHaveText('a = b;[c, d] = [d, c];');
  await editor.fill('while (a) b()');
  await run.click();
  await expect(page.getByText('while 至少在其中一种语言里是关键字').first()).toBeVisible();
});

test('line ends: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=lineends');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kotlin：语法分析器看语句完整了没有' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '嵌套的多行注释' })).toBeVisible();
  await page.goto('/en/?lab=lineends');
  await expect(page.getByRole('region', { name: 'The program and its line ends', exact: true })).toBeVisible();
  await page.goto('/de/?lab=lineends');
  await expect(page.getByRole('region', { name: 'Das Programm und seine Zeilenenden', exact: true })).toBeVisible();
});

test('lab 85 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=lineends');
  await expect(page.getByText('这里能写哪些语句？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['le-minus', 'le-return', 'le-comment']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 85 行尾要不要分号：Go、Kotlin 和 JavaScript 的三种规则';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 84 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=lineends/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 单页读取原书第 28 讲');
  await expect(source.locator('a[href*="ref/spec#Semicolons"]')).toBeVisible();
});
