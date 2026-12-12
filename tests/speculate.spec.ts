import { expect, test } from '@playwright/test';

test('speculative optimization: profile, compile the hot side, deoptimize through the frame state and compare four runs', async ({ page }) => {
  await page.goto('/?lab=speculate');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('只编译常走的那一边');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('spec-book');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  await expect(status).toHaveText('解释与剖析');
  await expect(page.locator('.loopopt-status span')).toHaveText('解释满 100 次就编译 · 冷的一边最多占 0%');
  const setup = page.getByRole('region', { name: '函数与字节码' });
  await expect(setup).toContainText('BR_FALSE 7');
  await expect(setup).toContainText('第 3 行 if 的条件 a < 10（BR_FALSE 3）');

  // The else side was never taken: it gets no code, and the branch becomes a guard.
  await next.click();
  await expect(status).toHaveText('编译 atLeastTen 第 1 版');
  const compile = page.getByRole('region', { name: '推测编译', exact: true });
  const profile = compile.getByLabel('编译时的剖析信息，可横向滚动');
  await expect(profile.locator('tbody tr').first().locator('td')).toHaveText(['第 3 行 if 的条件 a < 10', '100', '0', '只编译“真”的一边']);
  const spec = compile.getByLabel('atLeastTen 第 1 版的编译代码');
  await expect(spec.locator('.code-row code')).toHaveText(['t0 = a < 10', 'guard t0 == true else deopt #0', 'return 10']);
  await expect(compile.getByLabel('atLeastTen 不推测时的编译代码').locator('.code-row')).toHaveCount(5);
  await expect(compile).toContainText('#0 → pc 7: a = a');

  // atLeastTen(25) fails the guard and resumes at the else side's bytecode.
  await next.click();
  await expect(status).toHaveText('逆优化');
  const deopt = page.getByRole('region', { name: '逆优化', exact: true });
  await expect(deopt).toContainText('第 301 次调用 atLeastTen：第 1 版的守卫失败');
  await expect(deopt.getByLabel('交还解释器的局部变量，可横向滚动').locator('tbody td')).toHaveText(['a', '编译代码里的变量 a', '25', '照样交还']);
  await expect(deopt.locator('.code-row.current code')).toHaveText('LOAD a');

  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  const compare = page.getByLabel('四种做法的执行对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: label }).locator('td');
  await expect(cells('输出')).toHaveText(['输出', '3000, 25', '3000, 25', '3000, 25', '3000, 25']);
  await expect(cells('逆优化次数')).toHaveText(['逆优化次数', '0', '0', '1', '1']);
  await expect(cells('生成的指令合计')).toHaveText(['生成的指令合计', '0', '4', '3', '3']);
  await expect(cells('与只解释对照')).toHaveText(['与只解释对照', '—', '一致', '一致', '一致']);
  await expect(page.getByRole('region', { name: '四种做法的对照' })).toContainText('三种正确的做法，输出和报错都与只解释的执行一致');

  // A constant that only exists because of the speculation must be written into the frame state.
  await picker.selectOption('spec-constant');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(compile.getByLabel('price 第 1 版的编译代码').locator('.code-row code')).toHaveText([
    'guard vip == false else deopt #0',
    't1 = qty * 10',
    'return t1',
  ]);
  await expect(compile).toContainText('#0 → pc 4: qty = qty, vip = vip, rate = 10');
  await expect(compile).toContainText('没人读、删掉的指令：rate = 10');
  await expect(here).toContainText('去掉冷的一边以后，rate 在后面只剩一个可能的值');
  await page.keyboard.press('ArrowRight');
  const rate = deopt.getByLabel('交还解释器的局部变量，可横向滚动').locator('tbody tr', { hasText: 'rate' }).locator('td');
  await expect(rate).toHaveText(['rate', '帧状态记下的常量 10', '10', '交不回去']);
  await page.keyboard.press('End');
  await expect(cells('与只解释对照')).toHaveText(['与只解释对照', '—', '一致', '一致', '不一致']);
  await expect(cells('停止状态')).toContainText(['停止状态', '正常结束', '正常结束', '正常结束', '读取未初始化局部变量 rate#3。']);

  // An edited program and setting go through the same four runs.
  const editor = page.getByLabel('函数程序与编译的设置');
  await editor.fill('// jit hot=2\nint f(int x) {\n  if (x > 0) {\n    return x;\n  }\n  return 0 - x;\n}\nprint(f(1));\nprint(f(2));\nprint(f(3));\nprint(f(0 - 4));');
  await editor.press('Control+Enter');
  await expect(page.locator('.loopopt-status span')).toHaveText('解释满 2 次就编译 · 冷的一边最多占 0%');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('输出')).toHaveText(['输出', '1, 2, 3, 4', '1, 2, 3, 4', '1, 2, 3, 4', '1, 2, 3, 4']);
  await expect(cells('逆优化次数')).toHaveText(['逆优化次数', '0', '0', '1', '1']);

  // A setting out of range is explained.
  await editor.fill('// jit hot=0\nprint(1);');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('hot 需要在 1–5000 之间。');

  await picker.selectOption('spec-loop');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  await expect(status).toHaveText('编译 sumTo 第 1 版');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('逆优化');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 37 ends the last route after generational collection, opens with the book example and cites lecture 15', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 37 推测优化与逆优化' }).click();
  await expect(page).toHaveURL(/lab=speculate/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('spec-book');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 15 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-12');
  await expect(page.locator('.reading-source')).toContainText('FrameState.java');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B 守卫发现推测不成立，逆优化回解释器接着执行', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
