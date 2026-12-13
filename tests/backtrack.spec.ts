import { expect, test } from '@playwright/test';

test('backtracking and left factoring: replay, factoring steps and three approaches compared', async ({ page }) => {
  await page.goto('/?lab=backtrack');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('挨个试写法的解析器');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('bt-init');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  await expect(status).toHaveText('文法');
  await expect(page.locator('.loopopt-status span')).toHaveText('输入：8 个 Token');
  await expect(here).toContainText('这个文法本来就是 LL(1)');
  await expect(page.getByLabel('原来的产生式').locator('li')).toHaveCount(8);

  // The replay starts with the first alternative of the start symbol.
  await next.click();
  await expect(status).toHaveText('完整回溯 · 第 1 / 31 步');
  await expect(here).toContainText('试 decls 的第 1 种写法 decls -> varDecl decls，下一个 Token 是 Int。');
  await expect(page.getByLabel('正在试的写法，外层在上').locator('li')).toHaveText(['decls -> varDecl decls 从第 1 个 Token 起']);

  // Int b ; : init tries = exp first, reads ; and backs up.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  for (let k = 0; k < 17; k++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('18');
  await expect(here).toContainText('这里要 =，读到的是 ;：走不通，退回最近的岔路。');
  const trace = page.getByRole('region', { name: '回溯的这一步' });
  await expect(trace.getByLabel('输入 Token，已读入 7 个').locator('li[aria-current="step"]')).toContainText(';');
  await expect(page.getByLabel('正在试的写法，外层在上').locator('li').last()).toHaveText('init -> = exp 从第 8 个 Token 起');
  await expect(trace).toContainText('到这一步：试了 7 种写法，比较了 8 次 Token，对上 7 次，失败 1 次。');
  await expect(page.getByLabel('原来的产生式').locator('li.current')).toContainText('init -> = exp');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('三种做法的对照');
  const compare = page.getByLabel('三种做法的次数，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${label}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '完整回溯', '选中就不回头', '提取后 LL(1)']);
  await expect(cells('结果')).toHaveText(['结果', '解析成功', '解析成功', '解析成功']);
  await expect(cells('尝试写法或展开')).toHaveText(['尝试写法或展开', '11', '11', '8']);
  await expect(cells('失败后退回')).toHaveText(['失败后退回', '2', '2', '0']);

  // Ordered choice settles on type -> Int and misses the array type; factoring fixes it.
  await picker.selectOption('bt-commit');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('结果')).toHaveText(['结果', '解析成功', '在第 5 个 Token [ 处报错', '解析成功']);
  const result = page.getByRole('region', { name: '三种做法的对照' });
  await expect(result).toContainText(
    '选中就不回头：在第 4 个 Token 处，type 的 type -> Int 认到第 4 个 Token 就定了下来；能读完输入的是 type -> Int [ ]，认到第 6 个 Token。',
  );
  await expect(result).toContainText('把新名字的孩子接回原处以后，和完整回溯的解析树完全一样。');
  await expect(result.getByLabel('提取后 LL(1) 的解析树')).toContainText("type'");
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('提取以后');
  const factored = page.getByRole('region', { name: '提取以后的文法' });
  await expect(factored.getByLabel('提取以后的产生式').locator('li').last()).toContainText("type' -> [ ]");
  await expect(factored).toContainText('分析表每个格子最多一条产生式：这是 LL(1) 文法。');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('提取左公因子 · 第 1 / 1 次');
  const step = page.getByRole('region', { name: '这一次提取' });
  await expect(step.locator('mark')).toHaveText(['Int', 'Int']);
  await expect(step.getByLabel("type 和 type' 的写法").locator('li')).toHaveText(["type -> Int type'", "type' -> ε", "type' -> [ ]"]);

  // The dangling else keeps a conflict, so LL(1) does not run.
  await picker.selectOption('bt-else');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('结果')).toHaveText(['结果', '解析成功', '在第 9 个 Token Else 处报错', '有冲突，不解析']);
  await expect(cells('尝试写法或展开').last()).toHaveText('—');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('region', { name: '提取以后的文法' })).toContainText("FIRST/FOLLOW stmt' 行、Else 列：stmt' -> ε；stmt' -> Else stmt");

  // One more pair of parentheses: about four times the attempts, five more expansions.
  const editor = page.getByLabel('文法与输入');
  await editor.fill('add -> mul + add | mul\nmul -> pri * mul | pri\npri -> Num | ( add )\n%%\n( ( ( ( 1 ) ) ) ) + 2');
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('尝试写法或展开')).toHaveText(['尝试写法或展开', '2399', '1885', '30']);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('完整回溯 · 第 241 / 241 步');
  await expect(page.getByRole('region', { name: '回溯的这一步' })).toContainText('回放只记录前 240 步');

  // Left recursion stops right away.
  await picker.selectOption('bt-left');
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('完整回溯 · 第 2 / 2 步');
  await expect(here).toContainText('这是左递归');

  // Grammar errors are explained before anything runs.
  await editor.fill('S -> a\n');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('缺少单独一行的 %%');

  await picker.selectOption('bt-right');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('完整回溯 · 第 1 / 241 步');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('三种做法的对照');
  await expect(cells('尝试写法或展开')).toHaveText(['尝试写法或展开', '607', '477', '25']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 40 follows lab 11 on the front-end route, opens with the book declaration and cites lecture 03', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 40 回溯与左公因子' }).click();
  await expect(page).toHaveURL(/lab=backtrack/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('bt-init');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 03 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('Recursive descent parser');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A 先认出 Int 就定下来，接着要 Id 却读到 [，声明解析失败', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
