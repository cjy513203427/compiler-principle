import { expect, test } from '@playwright/test';

test('generating a parser: rule, NFA, DFA, FIRST sets, the stack and both trees', async ({ page }) => {
  await page.goto('/?lab=pgen');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('改一行文法，语言就变了');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('pg-sum');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.pg-status strong');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');

  await expect(status).toHaveText('① 读文法');
  await expect(region('文法的规则').locator('tbody tr').first().locator('td')).toHaveText(['add', "mul ('+' mul)*"]);
  await expect(region('树怎么变').locator('tbody tr').first().locator('td')).toHaveText(['add', 'fold', '运算符当节点，从左边起两个两个合并']);

  await next.click();
  await expect(status).toHaveText('② 规则 → NFA');
  await expect(here).toContainText('NFA 的状态：6，ε 边：');
  await expect(region('add 的 NFA').getByRole('img', { name: 'add 的 NFA' }).locator('g.state')).toHaveCount(6);
  await next.click();
  await expect(status).toHaveText('③ NFA → DFA');
  await expect(region('add 的 DFA').locator('g.state')).toHaveCount(4);
  await next.click();
  await expect(status).toHaveText('④ 合并状态');
  await expect(here).toContainText('从 4 个变成 2 个');
  await expect(region('add 合并后的 DFA').locator('g.state')).toHaveCount(2);
  await expect(region('add 合并后的 DFA').locator('tr.gone')).toHaveCount(2);
  // Another rule can be looked at without leaving the step.
  await page.locator('.pg-view .lcm-pick select').selectOption({ label: 'pri' });
  await expect(region('pri 合并后的 DFA')).toBeVisible();
  await expect(region('每条规则一个自动机').locator('tr.current td').first()).toHaveText('pri');

  await next.click();
  await expect(status).toHaveText('⑤ FIRST 集合');
  await expect(region('每条规则可以怎样开头').locator('tbody tr').first().locator('td')).toHaveText(['add', 'mul', '(NUMBER']);
  await next.click();
  await expect(status).toHaveText('⑥ 切 Token');
  await expect(region('词法分析器给的，和分析程序查到的').locator('tbody tr').nth(1).locator('td')).toHaveText(['+', 'OP', '+']);

  await next.click();
  await expect(status).toHaveText('⑦ 分析');
  await expect(here).toContainText('在 mul 的 FIRST 集合里');
  await expect(region('DFA 的栈').locator('tbody tr')).toHaveCount(2);
  await expect(region('Token').locator('.pg-log code')).toHaveText("DFA 'add', state 0: Push 'mul'");
  await next.click();
  await next.click();
  await expect(here).toContainText('移进 2：pri 从状态 0 走到');
  await expect(region('到这一步为止的具体语法树').locator('g.token')).toHaveCount(1);
  await expect(region('到这一步为止的具体语法树').locator('g.now')).toHaveCount(3);

  const last = Number(await slider.getAttribute('max'));
  await slider.fill(String(last - 1));
  await expect(status).toHaveText('⑨ 抽象语法树');
  await expect(region('抽象语法树').locator('g.operator text')).toHaveText(['+', '+', '*']);
  await slider.fill(String(last));
  await expect(status).toHaveText('结果');
  await expect(region('两种树的大小').locator('tbody tr').nth(0).locator('td')).toHaveText(['具体语法树', '15', '4', '6']);
  await expect(region('两种树的大小').locator('tbody tr').nth(1).locator('td').nth(1)).toHaveText('7');
  await expect(region('分析的全过程').locator('li').last()).toHaveText('ACCEPT.');
});

test('generating a parser: keywords, refused grammars, errors and the challenge', async ({ page }) => {
  await page.goto('/?lab=pgen');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const status = page.locator('.pg-status');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const end = async () => slider.fill((await slider.getAttribute('max'))!);

  await preset.selectOption('pg-keyword');
  await slider.fill('5');
  await expect(region('词法分析器给的，和分析程序查到的').locator('tr.keyword td:first-child')).toHaveText(['function', 'return']);
  await expect(region('词法分析器给的，和分析程序查到的').locator('tbody tr').filter({ hasText: 'def' }).first().locator('td')).toHaveText(['def', 'NAME', 'NAME']);

  await preset.selectOption('pg-first');
  await slider.fill('4');
  await expect(status).toHaveClass(/failed/);
  await expect(here).toContainText('stmt 的开头有两条边都能接受 NAME：assign 和 call');
  await preset.selectOption('pg-left');
  await slider.fill('4');
  await expect(here).toContainText('add → add');
  await end();
  await expect(here).toContainText('没有生成分析器');

  await preset.selectOption('pg-later');
  await slider.fill('4');
  await expect(status).not.toHaveClass(/failed/);
  await expect(here).toContainText('args 的状态 1 有两条边都能接受 ,');
  await end();
  await expect(here).toContainText('分析失败');
  await preset.selectOption('pg-error');
  await end();
  await expect(region('停在哪里').locator('li.bad')).toHaveText('↵');

  await preset.selectOption('pg-sum');
  const editor = page.getByRole('textbox', { name: '文法和程序' });
  const apply = page.getByRole('button', { name: '生成并分析', exact: true });
  await editor.fill((await editor.inputValue()).replace("pri ('*' pri)*", "power ('*' power)*\npower: pri ['**' power]").replace('add mul: fold', 'add mul power: fold').replace('2 + 3 * 4 + 5', '2 ** 3 ** 2 * 4'));
  await expect(page.getByText('文法或程序已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await slider.fill(String(Number(await slider.getAttribute('max')) - 1));
  await expect(region('抽象语法树').locator('g.operator text')).toHaveText(['*', '**', '**']);

  await editor.fill('a: b\n%%\nx');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('没有叫 b 的规则');
});

test('lab 75 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=pgen');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['pg-sum', 'pg-if', 'pg-first', 'pg-merge']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += step < 8 || step > last - 4 ? 1 : 9) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 75 用工具生成语法分析器';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 40 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=pgen/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-25 单页读取原书第 17 讲');
  await expect(source.locator('a[href*="pep-0617"]')).toBeVisible();
});

test('the input help of the newer labs is their own', async ({ page }) => {
  for (const [lab, title] of [['seanodes', '函数和调用怎么写？'], ['memmodel', '线程怎么写？'], ['actors', 'Actor 怎么写？'], ['objects', '类和对象怎么写？'], ['lazyeval', '函数式程序怎么写？'], ['sqlquery', '表和查询怎么写？'], ['levels', 'Java 程序怎么写？'], ['pgen', '文法和程序怎么写？']]) {
    await page.goto(`/?lab=${lab}`);
    await expect(page.getByText(title), lab).toBeVisible();
    await expect(page.getByText('这门小语言支持什么？'), lab).toHaveCount(0);
  }
});
