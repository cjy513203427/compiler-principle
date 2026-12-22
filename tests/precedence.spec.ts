import { expect, test } from '@playwright/test';

test('operator-precedence parsing: readings, one function per level, binding power, two stacks and the table', async ({ page }) => {
  await page.goto('/?lab=precedence');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('C 的运算符有十几级，解析表达式真的要写十几个函数吗？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('prec-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.prec-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const tokens = page.getByRole('list', { name: '表达式的 Token', exact: true });

  // Five ways to add parentheses, one of which follows the table.
  await expect(status).toHaveText('有几种读法');
  await expect(page.locator('.prec-status span')).toHaveText('2 级运算符 · 7 个 Token · 读法：5 · 函数调用 8 → 4');
  const readings = page.getByRole('region', { name: '全部读法', exact: true }).getByRole('listitem');
  await expect(readings).toHaveCount(5);
  await expect(readings.filter({ hasText: '符合表' })).toHaveText(['(1 + (2 * 3)) - 4符合表']);

  // One function per level, with the calls each of them gets.
  await next.click();
  await expect(status).toHaveText('一级一个函数');
  const layers = page.getByRole('region', { name: '一级一个函数的文法', exact: true });
  await expect(layers.locator('tbody tr').nth(1).locator('td')).toHaveText(['e2', 'operand { ("*" | "/") operand }', '3']);
  await expect(page.getByRole('img', { name: '(1 + (2 * 3)) - 4 的语法树' })).toBeVisible();

  // Binding power, then the calls of parse at the point where - ends the right side of *.
  await next.click();
  const power = page.getByRole('region', { name: '每一级的绑定力', exact: true });
  await expect(power.locator('tbody tr').nth(0).locator('td')).toHaveText(['1', '+ -', '1', '2', '左结合']);
  await slider.fill('8');
  await expect(status).toHaveText('绑定力');
  await expect(here).toContainText('- 的左绑定力是 1，比 4 小，不归这一层：parse(4) 返回 3。');
  await expect(tokens.locator('[aria-current="step"]')).toHaveText('6-');
  await expect(page.locator('.prec-calls li')).toHaveText(['parse(0)左边：1等着：+', 'parse(2)左边：2等着：*', 'parse(4)左边：3']);
  await expect(power.locator('tr.current td').nth(1)).toHaveText('+ -');

  // The same decision with two stacks.
  await slider.fill('19');
  await expect(status).toHaveText('两个栈');
  await expect(here).toContainText('先算栈里的，弹出来合成 2 * 3，再合成 1 + (2 * 3)。- 放进运算符栈，等右边的运算数。');
  await expect(page.getByRole('list', { name: '运算数栈（栈底在左）' }).getByRole('listitem')).toHaveText(['1 + (2 * 3)']);
  await expect(page.getByRole('list', { name: '运算符栈（栈底在左）' }).getByRole('listitem')).toHaveText(['-']);

  // The ambiguous grammar and the declared choices.
  await slider.fill('22');
  await expect(page.getByRole('region', { name: '写给 Bison 的文法' })).toContainText("%left '*' '/'");
  const matrix = page.getByRole('region', { name: '冲突时的选择', exact: true });
  await expect(matrix.getByRole('heading')).toHaveText('14 个状态，16 处冲突：每一处选什么');
  await expect(matrix.locator('tbody tr').nth(0).locator('td')).toHaveText(['规约', '移进']);
  await expect(matrix.locator('tbody tr').nth(1).locator('td')).toHaveText(['规约', '规约']);

  // The careless version, and every version picked with the keyboard in the comparison.
  await next.click();
  await expect(here).toContainText('得到 1 + ((2 * 3) - 4)。这棵树不符合表。');
  await next.click();
  await expect(status).toHaveText('五种做法的对照');
  const compare = page.getByRole('region', { name: '五种做法的对照', exact: true });
  const row = (label: string) => compare.locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('函数调用次数')).toHaveText(['函数调用次数', '8', '4', '1', '1', '4']);
  await expect(row('按定义核对')).toHaveText(['按定义核对', '符合', '符合', '符合', '符合', '不符合']);
  const pick = page.getByLabel('查看哪一种做法的树');
  await pick.focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('region', { name: '“同级也往右收（故意写错）”得到的树' })).toContainText('不符合运算符表');
});

test('moving a line in the table changes the tree and its value', async ({ page }) => {
  await page.goto('/?lab=precedence');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const compare = page.getByRole('region', { name: '五种做法的对照', exact: true });
  const value = compare.locator('tbody tr').nth(2).locator('td');
  const editor = page.getByLabel('运算符表与表达式', { exact: true });
  const last = async () => slider.fill((await slider.getAttribute('max'))!);

  await page.getByLabel('选择一个观察角度').selectOption('prec-unary');
  await last();
  await expect(value).toHaveText(['值', '-4', '-4', '-4', '-4', '-4']);
  await editor.fill('left + -\nleft * /\nright **\nprefix -\n%%\n-2 ** 2');
  await expect(page.getByText('运算符表或表达式已修改。解析表达式后更新右侧结果。')).toBeVisible();
  await page.getByRole('button', { name: '解析表达式' }).click();
  await last();
  await expect(here).toContainText('得到同一棵树：(-2) ** 2。');
  await expect(value.nth(1)).toHaveText('4');

  // A loose prefix in the place of an operand: only the layered grammar refuses it.
  await page.getByLabel('选择一个观察角度').selectOption('prec-operand');
  await slider.fill('1');
  await expect(here).toContainText('停在第 3 个 Token：前缀 - 比左边的运算符松，分层文法在这个位置上不认它，要加括号。');
  await last();
  await expect(here).toContainText('得到同一棵树：(x ** (-y)) * z。');
  await expect(value).toHaveText(['值', '—', '不算', '不算', '不算', '不算']);

  // nonassoc: an error in the matrix and at the same Token everywhere.
  await page.getByLabel('选择一个观察角度').selectOption('prec-nonassoc');
  await expect(here).toContainText('没有一种符合表');
  await last();
  await expect(here).toContainText('都停在第 6 个 Token。');
  await slider.fill('17');
  await expect(page.locator('.prec-matrix .prec-error')).toHaveText(['错误']);

  // Mistakes in the table are reported at their place.
  await editor.fill('left + -\nright +\n%%\n1 + 2');
  await page.getByRole('button', { name: '解析表达式' }).click();
  await expect(page.getByRole('alert')).toContainText('+ 写了两次：跟在运算数后面的运算符，只能有一种读法。');
});

test('lab 57 fits a phone, sits after lab 12 on the grammar route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=precedence');
  await page.getByLabel('选择一个观察角度').selectOption('prec-c');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const step of ['1', '7', '14', '17', '19']) {
    await slider.fill(step);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  // Both numbers of a level are on the screen without scrolling the table.
  await slider.fill('2');
  const right = page.getByRole('region', { name: '每一级的绑定力' }).locator('tbody tr').nth(5).locator('td').nth(3);
  await expect(right).toHaveText('12');
  const box = (await right.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  await expect(route.getByRole('button', { name: '打开实验 57 运算符优先级解析' })).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
  expect(names.indexOf('打开实验 57 运算符优先级解析')).toBe(names.findIndex((name) => name?.startsWith('打开实验 12 ')) + 1);
  await route.getByRole('button', { name: '打开实验 57 运算符优先级解析' }).click();
  await expect(page).toHaveURL(/lab=precedence/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('记录里没有提到运算符优先级解析');
  await expect(source.getByRole('link', { name: /parser\.go/ })).toHaveAttribute('href', /golang\/go/);
  await expect(source.getByRole('link', { name: /JavacParser\.java/ })).toBeVisible();
});
