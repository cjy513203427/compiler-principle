import { expect, test, type Page } from '@playwright/test';

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('LR(1) and LALR(1): lookaheads remove the SLR conflict, merging adds one, and errors come after extra reductions', async ({ page }) => {
  await page.goto('/?lab=lalr');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('这里后面能跟什么');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('lalr-assign');
  await expect(page.getByLabel('文法与输入')).toHaveValue(/S -> L = R \| R/);
  const phase = page.locator('.g-phases li.current');
  await expect(phase).toHaveText('① LR(1) 项目集');
  const items = page.getByLabel('LR(1) 状态 0 的项目');
  await expect(items).toContainText('[L → · * R, = / $]');
  await expect(items).toContainText('带来 FIRST(= R) = { = }');

  // The assignment grammar: SLR(1) conflicts on =, LALR(1) and LR(1) both accept.
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(phase).toHaveText('⑤ 对照');
  const summary = page.getByRole('region', { name: '三张表的对照' });
  const row = (name: string) => summary.locator('tbody tr', { has: page.locator('th', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
  await expect(row('SLR(1)')).toContainText('移进/规约冲突 1 处、规约/规约冲突 0 处');
  await expect(row('SLR(1)')).toContainText('有冲突，不解析');
  await expect(row('LALR(1)').locator('td').first()).toHaveText('10');
  await expect(row('LALR(1)')).toContainText('接受（11 步）');
  await expect(row('LR(1)').locator('td').first()).toHaveText('14');
  await expect(row('LR(1)')).toContainText('接受（11 步）');
  const message = page.locator('.step-explanation p');
  await expect(message).toContainText('能解析的表都接受了输入');

  // Walk back to the SLR table: the dashed cell is the reduction LALR(1) does not make.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const findStep = async (done: () => Promise<boolean>) => {
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      if (await done()) return;
    }
    throw new Error('step not found');
  };
  const slrTable = page.getByRole('region', { name: 'SLR(1) 表' });
  await findStep(() => slrTable.isVisible());
  await expect(phase).toHaveText('③ 三张表');
  await expect(slrTable.locator('.g-conflicts')).toContainText('状态 2 遇到 = 时');
  await expect(slrTable.locator('td.lalr-extra')).not.toHaveCount(0);
  await expect(message).toContainText('FOLLOW(R)');

  // Errors: all three stop at ), but only LR(1) stops right after shifting 3.
  await picker.selectOption('lalr-error');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(row('SLR(1)')).toContainText('第 4 个 Token 处报错，之前多做 3 次规约');
  await expect(row('LALR(1)')).toContainText('第 4 个 Token 处报错，之前多做 3 次规约');
  await expect(row('LR(1)')).toContainText('第 4 个 Token 处报错，之前多做 0 次规约');
  await expect(message).toContainText('报错位置：第 4 个 Token');
  const lr1Run = page.getByRole('region', { name: 'LR(1)', exact: true });
  await findStep(async () => (await lr1Run.isVisible()) && (await lr1Run.locator('h3').textContent())!.includes('语法错误'));
  await expect(phase).toHaveText('④ 同步解析');
  await expect(page.getByRole('region', { name: 'LALR(1)', exact: true }).locator('h3')).toContainText('按 r');
  await expect(lr1Run.getByLabel('LR(1) 的栈（右端是栈顶）')).toContainText('Num');

  // Merging: a e and b e lead to states that differ only in lookaheads; merged, they clash on c and d.
  await picker.selectOption('lalr-merge');
  const lalrTable = page.getByRole('region', { name: 'LALR(1) 表' });
  await findStep(() => lalrTable.isVisible());
  await expect(lalrTable.locator('.g-conflicts')).toContainText('规约/规约冲突');
  await expect(lalrTable.locator('.lalr-tag')).toHaveCount(2);
  await expect(lalrTable.locator('.lalr-tag').first()).toHaveText('合并带来的');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(row('LALR(1)')).toContainText('有冲突，不解析');
  await expect(row('LR(1)')).toContainText('接受');
  await expect(message).toContainText('LR(1) 接受了输入');

  // An edited grammar goes through the same three tables.
  const editor = page.getByLabel('文法与输入');
  await editor.fill('S -> A a | b A c | d c | b d a\nA -> d\n%%\nd a');
  await page.getByRole('button', { name: '构造三张表' }).click();
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(row('SLR(1)')).toContainText('有冲突，不解析');
  await expect(row('LALR(1)')).toContainText('接受（5 步）');
  await expect(row('LR(1)').locator('td').first()).toHaveText('11');

  await picker.selectOption('lalr-book');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await fits(page)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  expect(await fits(page)).toBe(true);
  await findStep(() => page.getByRole('region', { name: '同步解析' }).isVisible());
  expect(await fits(page)).toBe(true);
  await page.keyboard.press('End');
  await expect(phase).toHaveText('⑤ 对照');
  expect(await fits(page)).toBe(true);
});

test('lab 36 follows lab 12 in the front-end route, cites lecture 03 and checks the merge quiz', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 36 LR(1) 与 LALR(1)' }).click();
  await expect(page).toHaveURL(/lab=lalr/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('lalr-assign');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 03 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-12');
  await expect(page.locator('.reading-source')).toContainText('Default Reductions');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 规约/规约冲突', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
