import { expect, test } from '@playwright/test';

test('syntax error recovery: stop, panic mode, single-token repair, the error token and the noisy version', async ({ page }) => {
  await page.goto('/?lab=recovery');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('解析器碰到第一个错误以后，怎样接着检查后面的输入？');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('rec-intro');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.rec-status strong');
  const counts = page.locator('.rec-status span');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('文法与输入', { exact: true });
  const strip = (name: string) => page.getByRole('list', { name: `“${name}”这一版看到的输入`, exact: true });
  const stack = page.getByRole('list', { name: '发现错误时的栈，栈底在左', exact: true });
  const episode = page.getByRole('region', { name: '这一处错误的恢复', exact: true });

  // The grammar, the input and the synchronizing sets.
  await expect(status).toHaveText('文法与输入');
  await expect(counts).toHaveText('15 个 Token · 第一处错误在第 5 个 Token');
  await expect(here).toContainText('输入一共 15 个 Token。文法里有 1 条带 error 的产生式（stmt -> error ;）');
  await expect(page.getByRole('region', { name: '恐慌模式用的同步集合' })).toContainText('FOLLOW(term)');
  await expect(page.getByRole('region', { name: '能移进 error 的状态' })).toContainText('stmt → · error ;');

  // Stop at the first error: ten Tokens are never checked.
  await next.click();
  await expect(status).toHaveText('首错即停');
  await expect(here).toContainText('首错即停：和实验 11 一样，在第 5 个 Token ; 发现错误：term 不能以 ; 开始');
  await expect(here).toContainText('后面 10 个 Token 都没有检查。');
  await expect(strip('首错即停').getByRole('listitem').nth(4)).toContainText('报出');
  await expect(strip('首错即停').getByRole('listitem').nth(5)).toContainText('没检查');

  // Panic mode pops term because ; is in FOLLOW(term), then pops the missing ).
  await next.click();
  await expect(status).toHaveText('恐慌模式 · 第 1 / 2 条报错');
  await expect(stack.getByRole('listitem')).toHaveText(['$', 'stmts', ';', "expr'", 'term']);
  await expect(episode).toContainText('弹出 term，当作它什么也没认出');
  await next.click();
  await expect(status).toHaveText('恐慌模式 · 第 2 / 2 条报错');
  await expect(here).toContainText('这里应该是 )，但读到的是 ;。恢复：弹出 )，当作补上了它。');
  await expect(strip('恐慌模式').getByRole('listitem').nth(10)).toContainText('+)');

  // The repairing version names the missing parenthesis.
  await next.click();
  await next.click();
  await expect(status).toHaveText('增删一个 Token · 第 2 / 2 条报错');
  await expect(here).toContainText('缺少 )：读到的 ; 可以接在它后面，当作补上了它。');

  // The error token: pop states back to 0, shift error, three Tokens before reports resume.
  await next.click();
  await expect(status).toHaveText('error 记号 · 第 1 / 2 条报错');
  await expect(here).toContainText('恢复：弹出状态 18（+）；弹出状态 9（term）；弹出状态 7（=）；弹出状态 3（Id）；移进 error，转到状态 5。');
  await expect(here).toContainText('移进第 7 个 Token ( 时，出错以后已经连着移进了 3 个 Token，之后的错误才会再报。');
  await next.click();
  await next.click();
  await expect(status).toHaveText('不压连锁报错');
  await expect(here).toContainText('这段输入恢复时没有再碰到错误，两版都报 2 条。');

  // The comparison, and each version picked with the keyboard.
  await next.click();
  await expect(status).toHaveText('五个版本的对照');
  const compare = page.getByLabel('五个版本的对照，可横向滚动');
  const row = (name: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${name}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '首错即停', '恐慌模式', '增删一个 Token', 'error 记号', '不压连锁报错']);
  await expect(row('报出的错误')).toHaveText(['报出的错误', '1', '2', '2', '2', '2']);
  await expect(row('移进 error')).toHaveText(['移进 error', '—', '—', '—', '2', '—']);
  await expect(page.getByRole('region', { name: '五个版本的对照', exact: true }).getByRole('heading', { level: 3 })).toHaveText('第一条报错的位置各版本相同');
  const shown = page.getByRole('combobox', { name: '查看哪一版', exact: true });
  await expect(shown).toHaveValue('panic');
  await shown.focus();
  await page.keyboard.press('ArrowDown');
  await expect(shown).toHaveValue('repair');
  await expect(strip('增删一个 Token').getByRole('listitem').nth(10)).toContainText('+)');

  // A global FOLLOW set: panic mode meets three more errors and keeps them quiet; the noisy version reports all four.
  await picker.selectOption('rec-follow');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('报出的错误')).toHaveText(['报出的错误', '1', '1', '1', '1', '4']);
  await expect(row('恢复中碰到、没有报出')).toHaveText(['恢复中碰到、没有报出', '0', '3', '1', '1', '0']);
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('不压连锁报错');
  await expect(here).toContainText('恐慌模式报 1 条，这一版报 4 条，多出来的 3 条都是恢复时自己弄出来的连锁错误。');
  await expect(strip('不压连锁报错').getByRole('listitem').nth(4)).toContainText('报出 ×3');

  // A missing semicolon: panic mode skips b = 2, the repair inserts the ;.
  await picker.selectOption('rec-semicolon');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('跳过、删掉或丢掉的 Token')).toHaveText([
    '跳过、删掉或丢掉的 Token', '0', '3 个：Id「b」 = Num「2」', '0', '3 个：Id「b」 = Num「2」', '3 个：Id「b」 = Num「2」',
  ]);
  await expect(row('当作补上的终结符')).toHaveText(['当作补上的终结符', '0', '0', '1 个：;', '0', '0']);

  // The challenge: b = = 2 hides a second error from panic mode.
  const semicolon = await editor.inputValue();
  await editor.fill(semicolon.replace('b = 2', 'b = = 2'));
  await editor.press('Control+Enter');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(row('报出的错误')).toHaveText(['报出的错误', '1', '1', '2', '1', '4']);

  // ( error ) keeps the parse inside the statement.
  await picker.selectOption('rec-paren');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('region', { name: '能移进 error 的状态' })).toContainText('factor → ( · error )');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toHaveText('error 记号 · 第 1 / 1 条报错');
  await expect(here).toContainText('恢复：弹出状态 13（Num）；移进 error，转到状态 22；丢掉 Num「2」');

  // Without error productions LR gives up.
  await picker.selectOption('rec-noerror');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(here).toContainText('文法里没有带 error 的产生式，error 记号那一版遇到错误只能放弃。');
  await page.keyboard.press('End');
  await expect(row('结束').nth(4)).toHaveText('弹到了栈底，也没有哪个状态能移进 error：放弃解析。');
  await expect(row('报出的错误')).toHaveText(['报出的错误', '1', '1', '2', '1', '1']);

  // error is reserved.
  await editor.fill('error -> Id\n%%\nx');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('error 留给错误恢复，只能当终结符写在产生式右边，不能当作非终结符。');

  // Narrow screen and keyboard only.
  await picker.selectOption('rec-intro');
  await page.setViewportSize({ width: 320, height: 740 });
  await slider.focus();
  await page.keyboard.press('Home');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(stack.getByRole('listitem')).toHaveText(['$', 'stmts', ';', "expr'", 'term']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(row('报出的错误')).toHaveText(['报出的错误', '1', '2', '2', '2', '2']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 54 follows lab 36 on the grammar route, opens with two errors and cites lecture 03, Bison and ANTLR', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 54 语法错误恢复' }).click();
  await expect(page).toHaveURL(/lab=recovery/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('rec-intro');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 03 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-12');
  await expect(page.locator('.reading-source')).toContainText('bison.texi');
  await expect(page.locator('.reading-source')).toContainText('DefaultErrorStrategy.java');
  await expect(page.getByLabel('阅读衔接')).toContainText('11 文法与预测分析');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A ; 在 FOLLOW(term) 里，弹掉 term 以后后面的规则还要用它', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
