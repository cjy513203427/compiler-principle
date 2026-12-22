import { expect, test } from '@playwright/test';

test('reassociation: ranks, intervals, the proof, frequent pairs and factoring, compared in six versions', async ({ page }) => {
  await page.goto('/?lab=reassoc');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一长串加法，先加哪两个有区别吗？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('reassoc-loop');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.reassoc-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const chain = page.getByRole('region', { name: '一条链', exact: true });
  const terms = chain.getByLabel('这条链的各项，可横向滚动').locator('tbody tr');
  const code = (name: string) => page.getByRole('list', { name: `“${name}”这一版的代码`, exact: true });

  // As written every step uses i, so cleaning up saves nothing.
  await expect(status).toHaveText('照写的顺序');
  await expect(page.locator('.reassoc-status span')).toHaveText('3 条链 · 改写了 1 条 · 运算次数 37 → 27');
  await expect(here).toContainText('一共做 37 次运算');
  await next.click();
  await expect(status).toHaveText('不改顺序，只清理');
  await expect(here).toContainText('运算次数从 37 到 37。照写的顺序下，清理什么也没省下。');

  // The chain taken apart, and the rank of each term.
  await next.click();
  await expect(status).toHaveText('拆成一串项');
  await expect(terms).toHaveText(['+ base1没有循环会改变它', '+ (i * 4)2循环 L0 会改变它', '+ gap1没有循环会改变它', '+ 30常数']);
  await next.click();
  await expect(status).toHaveText('按等级排');
  await expect(here).toContainText('得到 ((base + gap) + 3) + (i * 4)。');

  // Ranges first, then the proof with both orders side by side.
  await next.click();
  await expect(status).toHaveText('区间分析');
  await expect(chain.getByLabel('各变量的区间')).toHaveText('base100i0 到 5gap7');
  await expect(chain.getByRole('heading', { name: '新的顺序' })).toHaveCount(0);
  await next.click();
  await expect(status).toHaveText('能不能改');
  await expect(here).toContainText('新旧两种顺序的每一步都在安全整数范围内');
  await expect(chain.locator('.reassoc-steps').nth(1).getByRole('listitem')).toHaveText(['base + gap107放得下', '(base + gap) + 3110放得下', '((base + gap) + 3) + (i * 4)110 到 130放得下']);

  // The rewritten code: two additions run once, before the loop.
  await next.click();
  await expect(status).toHaveText('改写以后再清理');
  await expect(here).toContainText('一共 27 次运算；只清理、不改顺序是 37 次。');
  const rows = code('不变的先算').getByRole('listitem');
  await expect(rows.nth(3)).toContainText('r0 = v0_base + v1_gap');
  await expect(rows.nth(3)).toContainText('提到循环外');
  await expect(rows.nth(5)).toContainText('L0:');
  await expect(rows.nth(9)).toContainText('新顺序');

  // Another chain can be looked at with the keyboard.
  const chains = chain.getByRole('combobox', { name: '查看哪条链', exact: true });
  await chains.focus();
  await page.keyboard.press('ArrowDown');
  await expect(chains).toHaveValue('2');
  await expect(chain).toContainText('“不变的先算”：已经是想要的顺序，不用改。');

  // An order that would overflow is refused; the version without the proof stops before printing.
  await picker.selectOption('reassoc-overflow');
  await slider.fill('5');
  await expect(here).toContainText('想要的 ((extra + limit) - used) + i 却要先算 extra + limit');
  const over = chain.locator('.reassoc-over');
  await expect(over).toHaveCount(1);
  await expect(over).toHaveText('extra + limit超出上限可能越界');
  await slider.fill('9');
  await expect(status).toHaveText('不证明就改');
  await expect(here).toContainText('原来的程序输出 3 项后正常结束，这一版输出 0 项后报错停下。');
  await expect(here).toContainText('只留低 32 位，同样的改写就没有错。');
  await slider.fill('10');
  await expect(status).toHaveText('执行与核对');
  await expect(page.getByRole('region', { name: '六个版本的对照', exact: true }).getByRole('heading', { level: 3 })).toHaveText('有版本与照写执行不一致');
  const compare = page.getByLabel('六个版本的执行对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '照写执行', '只清理', '不变的先算', '常见的一对放一起', '再提公因数', '不管越界（故意写错）']);
  await expect(row('运算次数')).toHaveText(['运算次数', '16', '14', '14', '14', '14', '1']);
  await expect(row('与照写执行对照')).toHaveText(['与照写执行对照', '—', '一致', '一致', '一致', '一致', '不一致']);
  await expect(row('只留低 32 位的机器上')).toHaveText(['只留低 32 位的机器上', '—', '一致', '一致', '一致', '一致', '一致']);
  const shown = page.getByRole('combobox', { name: '查看哪一版的代码', exact: true });
  await expect(shown).toHaveValue('factor');
  await shown.focus();
  await page.keyboard.press('ArrowDown');
  await expect(shown).toHaveValue('careless');
  await expect(code('不管越界（故意写错）').getByRole('listitem').nth(4)).toContainText('r0 = v2_extra + v0_limit');

  // A running total without an upper bound: allowed while all terms have the same sign.
  await picker.selectOption('reassoc-sum');
  await slider.fill('5');
  await expect(here).toContainText('只有最后的和可能越界，而各项的正负一致');

  // Sorting alone tears m + n apart; counting pairs keeps it.
  await picker.selectOption('reassoc-pairs');
  await slider.fill('7');
  await expect(status).toHaveText('常见的一对先算');
  await expect(page.getByRole('region', { name: '一起出现的两项', exact: true }).getByRole('listitem')).toHaveText(['m + n4 条链']);
  await expect(here).toContainText('运算次数是 4，只按等级排是 6。');

  await picker.selectOption('reassoc-factor');
  await slider.fill('8');
  await expect(status).toHaveText('提公因数');
  await expect(here).toContainText('((fee - off) + price) * n。运算次数是 18，不提公因数是 36。');

  // Narrow screen.
  await page.setViewportSize({ width: 320, height: 740 });
  for (const step of ['5', '8', '10']) {
    await slider.fill(step);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('lab 56 follows lab 53 on the backend route, takes an edited program and says where its material comes from', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 56 重新结合' }).click();
  await expect(page).toHaveURL(/lab=reassoc/);
  const editor = page.getByLabel('源程序代码');
  await editor.fill('int x = 5;\nint y = 8;\nprint(4 + (x + 5));\nprint(x + y - x);');
  await page.getByRole('button', { name: /运行/ }).first().click();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.fill('6');
  await expect(page.getByRole('region', { name: '一条链', exact: true })).toContainText('可以改成 x + 9。');
  // No arithmetic at all: nothing to reorder, and the page still works.
  await editor.fill('int x = 5;\nprint(x);');
  await page.getByRole('button', { name: /运行/ }).first().click();
  await expect(page.getByRole('region', { name: '这一步', exact: true })).toContainText('没有可以重新排的链');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('以前的记录里没有提到重新结合');
  await expect(page.locator('.reading-source').getByRole('link', { name: /Reassociate\.cpp/ })).toHaveAttribute('href', /llvm-project/);
  await expect(page.locator('.reading-source').getByRole('link', { name: /tree-ssa-reassoc\.cc/ })).toBeVisible();
});
