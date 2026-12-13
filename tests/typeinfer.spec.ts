import { expect, test } from '@playwright/test';

test('type inference: placeholders, unification, generalization and instantiation, then four approaches against the run', async ({ page }) => {
  await page.goto('/?lab=typeinfer');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一个类型都不写，编译器怎样知道每个名字是什么类型？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('ti-basic');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const counts = page.locator('.loopopt-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const snapshot = page.getByLabel('到这一步的类型，可横向滚动');
  await expect(status).toHaveText('声明 · a');
  await expect(counts).toHaveText('2 个函数，0 个泛化成带 ∀ 的类型 · 合一 12 次 · 没有类型错误');
  await expect(here).toContainText('第 2 行声明 a，它的类型就是右边的值的类型：int。');
  await expect(snapshot.locator('tbody tr td')).toHaveText(['a', '顶层', 'int有变化']);

  // Parameters have no right side: each gets a type variable first.
  await next.click();
  await next.click();
  await expect(status).toHaveText('开始推断 · add');
  await expect(here).toContainText("还不知道形参是什么类型，各给一个新的类型变量：x : 'a、y : 'b。");
  await expect(snapshot.locator('tbody tr', { hasText: /^add/ }).locator('td')).toHaveText(['add', '顶层', "('a, 'b) → 'c有变化"]);
  await expect(page.getByRole('list', { name: '程序', exact: true }).locator('[aria-current="true"]')).toContainText('func add(x, y) {');

  // x + y settles 'a = int; the changed rows are marked.
  await next.click();
  await expect(status).toHaveText('合一 · 第 5 行');
  const unify = page.getByRole('region', { name: '合一', exact: true });
  await expect(unify.getByRole('heading', { level: 3 })).toHaveText('合一：+ 的左操作数');
  await expect(unify.locator('dd')).toHaveText(['int', "'a", "'a = int"]);
  await expect(snapshot.locator('tr.ti-changed td:first-child')).toHaveText(['add', 'x']);
  await expect(snapshot.locator('tbody tr', { hasText: /^add/ }).locator('td').last()).toHaveText("(int, 'b) → 'c有变化");

  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('推断出的类型');
  const types = page.getByLabel('每个名字推断出的类型，可横向滚动');
  await expect(types.locator('tbody tr')).toHaveCount(8);
  await expect(types.locator('tbody tr', { hasText: /^less/ }).locator('td')).toHaveText(['less', '顶层', '函数', '(int, int) → bool']);
  await expect(here).toContainText('整个过程合一 12 次，实例化 0 次，泛化 0 次。');

  // One function at two types: generalize id, instantiate it afresh at every use.
  await picker.selectOption('ti-id');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('泛化 · id');
  const generalize = page.getByRole('region', { name: '泛化', exact: true });
  await expect(generalize.locator('dd')).toHaveText(["('a) → 'a", "'a", '—', "∀'a. ('a) → 'a"]);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('实例化 · id');
  const instantiate = page.getByRole('region', { name: '实例化', exact: true });
  await expect(instantiate.locator('dd')).toHaveText(["∀'a. ('a) → 'a", "'a → 'c", "('c) → 'c"]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('实例化 · id');
  await expect(instantiate.locator('dd')).toHaveText(["∀'a. ('a) → 'a", "'a → 'd", "('d) → 'd"]);

  await page.keyboard.press('End');
  await expect(status).toHaveText('四种做法与运行结果对照');
  const compare = page.getByLabel('四种做法的推断结果，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['做法', '推断结果', '和运行对照', '合一', '实例化', '泛化']);
  await expect(row('不泛化')).toHaveText(['不泛化', '第 6 行，调用 id 的第 1 个实参：要求 int，这里是 bool。', '拒绝，运行没出错', '3', '0', '0']);
  await expect(row('本页的推断')).toHaveText(['本页的推断', '通过', '通过', '13', '5', '2']);
  const result = page.getByRole('region', { name: '四种做法与运行结果对照' });
  await expect(result).toContainText('参考解释器：输出 7, true, 2, false · 正常结束');
  await expect(result).toContainText('变量的值、读到的值和函数的返回值共核对 28 次，都符合推断的类型；运行时检查值的种类 11 次，一次也没有失败。');
  await expect(here).toContainText('不泛化的做法拒绝了这个程序：同一个函数只能有一个类型，用在两种类型上就冲突。');
  await page.keyboard.press('ArrowLeft');
  await expect(types.locator('tr.ti-poly td:first-child')).toHaveText(['id', 'pick']);

  // get keeps 'a because x still has it; generalizing anyway misses the runtime error.
  await picker.selectOption('ti-env');
  await expect(counts).toHaveText('2 个函数，0 个泛化成带 ∀ 的类型 · 合一 3 次 · 第 7 行有类型错误');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('泛化 · get');
  await expect(generalize.locator('dd')).toHaveText(["() → 'a", '—', "'a（在 make、x 的类型里）", "() → 'a"]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('类型错误 · 第 7 行');
  await expect(page.getByRole('region', { name: '类型错误', exact: true })).toContainText('第 7 行，+ 的左操作数：要求 int，这里是 bool。');
  await page.keyboard.press('End');
  await expect(row('泛化时不看环境')).toHaveText(['泛化时不看环境', '通过', '漏掉', '7', '3', '2']);
  await expect(compare.locator('tr.ti-missed td:first-child')).toHaveText(['泛化时不看环境']);
  await expect(row('本页的推断')).toHaveText(['本页的推断', '第 7 行，+ 的左操作数：要求 int，这里是 bool。', '提前发现', '3', '0', '0']);
  await expect(here).toContainText('运行时第 6 行出了类型错误：条件必须是真假值（true 或 false）。');
  await expect(here).toContainText('泛化时不看环境：推断通过了，运行时却出了类型错误，这种做法不可靠。');
  await expect(result).toContainText('本页的推断拒绝了这个程序，不核对。运行时检查值的种类 3 次。');

  // The challenge: without g = inc; the run is fine, yet var g keeps one type.
  const editor = page.getByLabel('程序代码', { exact: true });
  await picker.selectOption('ti-var');
  const code = await editor.inputValue();
  await editor.fill(code.replace('g = inc;\n', ''));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText('2 个函数，1 个泛化成带 ∀ 的类型 · 合一 6 次 · 第 10 行有类型错误');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('本页的推断')).toHaveText(['本页的推断', '第 10 行，调用 g 的第 1 个实参：要求 int，这里是 bool。', '拒绝，运行没出错', '6', '1', '1']);
  await expect(row('var 也泛化')).toHaveText(['var 也泛化', '通过', '通过', '6', '3', '2']);
  await expect(result).toContainText('参考解释器：输出 1, true · 正常结束');
  await expect(here).toContainText('本页的推断拒绝了这个程序，这次运行却没出错');
  const edited = await editor.inputValue();
  await editor.fill(edited.replace('var g = id;', 'func g(x) {\n  return id(x);\n}'));
  await editor.press('Control+Enter');
  await expect(counts).toHaveText(/^3 个函数，2 个泛化成带 ∀ 的类型 · 合一 \d+ 次 · 没有类型错误$/);

  // A value that is not a function cannot be called; dialect errors come first.
  await editor.fill('var f = 1;\nprint(f(2));');
  await editor.press('Control+Enter');
  await expect(counts).toContainText('第 2 行有类型错误');
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.ti-error-text')).toHaveText('第 2 行，f 的类型是 int，不能当函数调用。');
  await editor.fill('print(y);');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('y 还没有声明；名字要先声明再使用。');

  // Narrow screen and keyboard only: the occurs check rejects a program that runs fine.
  await picker.selectOption('ti-occurs');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('类型错误 · 第 3 行');
  await expect(here).toContainText("要让 'a 等于 ('a) → 'c，可 ('a) → 'c 里面又有 'a");
  await expect(here).toContainText('出现检查失败');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('四种做法与运行结果对照');
  await expect(row('本页的推断').nth(2)).toHaveText('拒绝，运行没出错');
  await expect(result).toContainText('参考解释器：输出 1 · 正常结束');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 42 follows lab 41 on the middle route, opens with declarations and cites lecture 04', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 42 类型推断' }).click();
  await expect(page).toHaveURL(/lab=typeinfer/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ti-basic');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 04 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('Hindley–Milner');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page
    .getByRole('button', { name: "A 'a 还在外面的 x 的类型里；x 的类型定下来时，get 的返回值也跟着定下来", exact: true })
    .click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
