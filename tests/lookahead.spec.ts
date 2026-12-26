import { expect, test } from '@playwright/test';

test('lookahead: four meanings of a parenthesis, the Token that settles each, the tree and the sum', async ({ page }) => {
  await page.goto('/?lab=lookahead');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('javac 不回溯，它怎样一次就选对？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('la-parens');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.la-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const source = region('程序').locator('.la-source');
  const looks = region('一个一个看，哪种读法还走得通').locator('tbody tr');

  await expect(status).toContainText('词法分析');
  await expect(here).toContainText('切成 32 个 Token，其中 0 个是关键字');
  await expect(region('四类 Token').locator('dt')).toHaveText(['名字', '常量', '符号']);

  // The statement starts with a name: read on, nothing is looked at in advance.
  await next.click();
  await expect(status).toContainText('a：表达式语句');
  await expect(source.locator('mark.now')).toHaveText('a');
  await expect(looks).toHaveCount(2);
  await expect(looks.last().locator('td.gone')).toHaveText([/冒号/, /一个名字/]);

  // (x) + 1
  await next.click();
  await expect(status).toContainText('( ：加括号的表达式');
  await expect(source.locator('mark.now')).toHaveText('(');
  await expect(source.locator('mark.looked')).toHaveText(['x', ')']);
  await expect(source.locator('mark.last')).toHaveText('+');
  await expect(looks).toHaveCount(3);
  await expect(looks.nth(1).locator('td.gone')).toHaveCount(1);
  await expect(looks.nth(2).locator('td.gone')).toHaveCount(2);
  await expect(region('选好以后造出来的结点').locator('.la-node.now')).toHaveText('Parenthesized( )');

  await next.click();
  await expect(status).toContainText('第 1 条语句读完了');
  await expect(region('这条语句的语法树').locator('.la-node')).toHaveText(['ExpressionStatement;', 'Assignment=', 'Identifiera', 'Binary+', 'Parenthesized( )', 'Identifierx', 'Literal1']);
  await expect(region('这条语句的语法树').locator('.la-node.now')).toHaveText(['ExpressionStatement;', 'Parenthesized( )']);
  await expect(source.locator('mark.whole')).toHaveText('a = (x) + 1;');
  await expect(region('这条语句里的决定').locator('tbody tr')).toHaveText(['a以名字开头的是什么语句0表达式语句', '(左括号是什么意思3加括号的表达式']);

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toContainText('一共往后看了多少');
  await expect(here).toContainText('看得最远的一次看了 3 个');
  await expect(region('每种问题要看多远').locator('tbody tr')).toHaveText(['以名字开头的是什么语句4016', '左括号是什么意思4315']);
  await expect(region('往后看几个，各有多少次').locator('tbody tr')).toHaveText(['04', '21', '33']);
});

test('lookahead: casts and arithmetic, type arguments, split signs, yield, loops and a wrong guess', async ({ page }) => {
  await page.goto('/?lab=lookahead');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.la-view [role="status"]');
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  /** The titles of all steps of an example that contain the text. */
  const titles = async (id: string, text: string) => {
    await preset.selectOption(id);
    const found: string[] = [];
    for (let step = 0; step <= Number(await slider.getAttribute('max')); step++) { await slider.fill(String(step)); const title = (await status.locator('span').textContent())!; if (title.includes(text)) found.push(title); }
    return found;
  };
  expect(await titles('la-casts', '( ')).toEqual(['( ：强制转换', '( ：加括号的表达式', '( ：强制转换', '( ：加括号的表达式', '( ：强制转换', '( ：加括号的表达式']);
  expect(await titles('la-angle', '< ')).toEqual(['< ：小于号', '< ：小于号', '< ：类型参数的开头', '< ：类型参数的开头']);
  expect(await titles('la-split', '拆开')).toEqual(['>>>：拆开', '>>：拆开']);
  expect(await titles('la-yield', 'yield：')).toEqual(['yield：名叫 yield 的变量', 'yield：表达式语句', 'yield：yield 语句', 'yield：yield 语句', 'yield：yield 语句', 'yield：名叫 yield 的变量', 'yield：表达式语句', 'yield：yield 语句']);
  expect(await titles('la-loops', 'for：')).toEqual(['for：看一个 Token 就够', 'for：三段式的 for 循环', 'for：看一个 Token 就够', 'for：for-each 循环', 'for：看一个 Token 就够', 'for：三段式的 for 循环']);

  await preset.selectOption('la-wrong');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveClass(/failed/);
  await expect(here).toContainText('这里要写 ->，现在是 +。这是因为分析器在左括号那里已经断定它是 lambda 的参数。');
  await expect(page.locator('.la-source mark.stop')).toHaveText('+');
});

test('lookahead: edited statements, wrong input and the exercise', async ({ page }) => {
  await page.goto('/?lab=lookahead');
  const editor = page.getByLabel('要分析的 Java 语句', { exact: true });
  const run = page.getByRole('button', { name: '分析语句' });
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  const end = async () => { await run.click(); await page.getByRole('slider', { name: '当前步骤' }).focus(); await page.keyboard.press('End'); };
  await editor.fill('x = (A & B & C & D) y;');
  await end();
  await expect(here).toContainText('看得最远的一次看了 9 个');
  await editor.fill('a = 07;');
  await run.click();
  await expect(page.getByText('这里的数只能写成十进制').first()).toBeVisible();
  await editor.fill('x = (y) (z');
  await end();
  await expect(here).toContainText('这里要写 )，现在是 程序的结尾。');
});

test('lookahead: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=lookahead');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: '停在原地，往后看' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '在 C 语言里，光往后看不够' })).toBeVisible();
  await page.goto('/en/?lab=lookahead');
  await expect(page.getByRole('region', { name: 'Four kinds of Tokens', exact: true })).toBeVisible();
  await page.goto('/de/?lab=lookahead');
  await expect(page.getByRole('region', { name: 'Vier Arten von Token', exact: true })).toBeVisible();
});

test('lab 84 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=lookahead');
  await expect(page.getByText('这里能写哪些语句？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['la-parens', 'la-long', 'la-wrong']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 84 往后看几个 Token：手写的语法分析器怎样选路';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 57 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=lookahead/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 单页读取原书第 9 讲');
  await expect(source.locator('a[href*="jls-3.html"]')).toBeVisible();
});
