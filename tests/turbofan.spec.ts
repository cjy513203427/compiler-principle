import { expect, test, type Page } from '@playwright/test';

test('turbofan: feedback, the graph on every level, and a call that falls back', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一步步变成一条加法指令');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('tf-add');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  await expect(status).toContainText('解释执行，收集反馈');
  await expect(region('每个运算看到了什么').locator('tbody tr')).toHaveText([/a \+ b.*SignedSmall/]);
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('建图');
  await expect(boxes).toHaveText([/Parameter\[1\]/, /Parameter\[2\]/, /SpeculativeSafeIntegerAdd\[SignedSmall\]/, /Return/]);
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('插入转换和检查');
  await expect(boxes).toHaveText([/Parameter/, /Parameter/, /CheckedTaggedSignedToInt32/, /CheckedTaggedSignedToInt32/, /CheckedInt32Add/, /ChangeInt32ToTagged/, /Return/]);
  await page.keyboard.press('ArrowRight');
  await expect(region('编译出来的代码')).toContainText('Int32AddWithOverflow');
  await page.keyboard.press('ArrowRight');
  await expect(region('内置函数 Add')).toContainText('TaggedIsSmi(left) && TaggedIsSmi(right)');
  for (let step = 0; step < 2; step++) await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('Deoptimizer');
  await expect(region('add(2147483647, 1) 执行的代码').locator('.tf-stop')).toContainText('DeoptimizeIf[overflow]');
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/add\(5, 6\).*11.*一样/, /2147483648.*一样.*逆优化：overflow/, /add\(1, 2\).*3.*解释器/]);
  await expect(region('每个运算在各层变成什么').locator('.tf-levels > li')).toHaveCount(1);
});

test('turbofan: truncation in the exercise, and builtins of one’s own', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行', exact: true });
  const end = async () => { await slider.focus(); await page.keyboard.press('End'); };
  const calls = region('编译以后的每次调用').locator('tbody tr');

  await preset.selectOption('tf-zero');
  await end();
  await expect(calls.last()).toContainText('逆优化：minus zero');
  await editor.fill((await editor.inputValue()).replace('a * b', '(a * b) | 0'));
  await compile.click();
  await end();
  await expect(calls.last()).toHaveText(/multiply\(-1, 0\).*0.*一样/);
  await expect(calls.last()).toContainText('编译出来的代码');

  await preset.selectOption('tf-careless');
  await end();
  await expect(calls).toHaveText([/11.*一样/, /-2147483648.*应该是 2147483648/, /1\.5.*一样/, /读错了内存/]);
  await page.getByLabel('查看哪一次调用').selectOption('1');
  await expect(region('add(2147483647, 1) 花了多少').locator('tbody tr')).toHaveCount(2);

  await editor.fill((await editor.inputValue()).replace('Int32Add(SmiToInt32(left), SmiToInt32(right))', 'Int32Add(left, right)'));
  await compile.click();
  await expect(page.locator('.diagnostic, [role="alert"]').first()).toContainText('这里要 32 位整数');
});

test('turbofan: the graph scrolls inside its box on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  await page.getByLabel('选择一个观察角度').selectOption('tf-resume');
  await page.getByRole('slider', { name: '当前步骤' }).fill('5');
  const graph = page.locator('.tf-scroll');
  await graph.waitFor();
  const [inner, outer, wide] = await graph.evaluate((node) => [node.scrollWidth, node.clientWidth, document.documentElement.scrollWidth]);
  expect(inner).toBeGreaterThan(outer);
  expect(wide).toBeLessThanOrEqual(390);
});

test('turbofan: a condition, a way that never ran, and compiling again', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const told = region('这一步');
  const boxes = region('节点图').locator('.tf-box');
  /** Goes forward with the keyboard until the text of the step says so. */
  const until = async (text: string) => {
    for (let step = 0; step < 40; step++) {
      if ((await told.textContent())!.includes(text)) return;
      await page.keyboard.press('ArrowRight');
    }
    throw new Error(`no step says ${text}`);
  };
  await preset.selectOption('tf-branch');
  await slider.focus();
  await until('条件把图分成 4 个基本块');
  await expect(boxes.filter({ hasText: 'Phi' })).toHaveCount(1);
  await expect(region('节点图')).toContainText('Branch');

  await preset.selectOption('tf-cold');
  await slider.fill('0');
  await slider.focus();
  await until('从来没有执行过，没有反馈可用');
  await expect(boxes.filter({ hasText: 'SpeculativeSafeIntegerSubtract' })).toHaveCount(0);
  await until('第 2 次编译：反馈比上一次多');
  await expect(boxes.filter({ hasText: 'SpeculativeSafeIntegerSubtract' })).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/price\(4, 0\).*40.*一样/, /price\(4, 1\).*36.*一样.*逆优化：Insufficient type feedback/, /price\(6, 1\).*54.*一样/, /price\(6, 0\).*60.*一样/]);
  await page.getByLabel('查看哪一次编译').selectOption('0');
  await expect(region('每个运算在各层变成什么')).toContainText('Deoptimize');
});

test('turbofan: hidden classes, and code that is thrown away', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const end = async () => { await slider.focus(); await page.keyboard.press('End'); };
  const calls = region('编译以后的每次调用').locator('tbody tr');

  await preset.selectOption('tf-widen');
  await slider.fill('0');
  await expect(region('隐藏类').locator('tbody tr')).toHaveText([/M1.*x.*Smi/]);
  await end();
  await expect(calls).toHaveText([/4.*一样.*第 1 次编译的代码/, /1\.5.*一样.*逆优化：wrong map/, /5.*一样.*第 2 次编译的代码/, /lab 1.*一样.*代码作废/, /6.*一样.*解释器/]);

  await preset.selectOption('tf-point');
  await end();
  await expect(calls.last()).toContainText('逆优化：wrong map');
  // The same order of the properties, and the check passes.
  await editor.fill((await editor.inputValue()).replace('{ y: 6, x: 5 }', '{ x: 5, y: 6 }'));
  await page.getByRole('button', { name: '编译并运行', exact: true }).click();
  await end();
  await expect(calls.last()).toHaveText(/83.*一样.*编译出来的代码/);
  // Properties can be added, but not taken away.
  await editor.fill((await editor.inputValue()).replace('return', 'delete p.x; return'));
  await page.getByRole('button', { name: '编译并运行', exact: true }).click();
  await expect(page.locator('.diagnostic, [role="alert"]').first()).toContainText('实际读到「delete」');
});

test('turbofan: basic blocks stay inside the figure on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  await page.getByLabel('选择一个观察角度').selectOption('tf-poly');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (const step of [3, 5, 7, last]) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `step ${step}`).toBeLessThanOrEqual(390);
  }
});

test('turbofan: a loop, its first round in front of it, and a wrong guess half way', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const told = region('这一步');
  const boxes = region('节点图').locator('.tf-box');
  const until = async (text: string) => {
    for (let step = 0; step < 40; step++) {
      if ((await told.textContent())!.includes(text)) return;
      await page.keyboard.press('ArrowRight');
    }
    throw new Error(`no step says ${text}`);
  };
  await preset.selectOption('tf-loop-range');
  await slider.focus();
  await until('1 个循环。循环头有两条路通进来');
  await expect(region('节点图').locator('.tf-back')).toHaveCount(1);
  await expect(boxes.filter({ hasText: 'JSStackCheck' })).toHaveCount(1);
  await until('起点、步长和循环条件合起来就定出它的范围');
  await expect(region('循环变量的范围').locator('tbody tr')).toHaveText([/0.*1.*0 到 8 的整数/]);
  await until('把 B1 那个循环的第一轮搬到循环前面');
  // Its first round is a copy, so the loop has two of each operation now.
  await expect(boxes.filter({ hasText: 'JSStackCheck' })).toHaveCount(2);
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/power\(5\).*390625.*一样.*编译出来的代码/, /power\(20\).*25600000000.*一样.*逆优化：overflow/]);
  await slider.fill(String(Number(await slider.getAttribute('max')) - 1));
  await expect(told).toContainText('前面转完的 7 轮不用重做');

  await preset.selectOption('tf-loop-peel');
  await slider.fill('0');
  await slider.focus();
  await until('以后每一轮都一样的 2 个节点，循环里不再做');
  const rounds = region('B1 的循环：第一轮和以后每一轮').locator('tbody tr');
  await expect(rounds.filter({ hasText: 'CheckMaps' })).toContainText('省掉了');
  await expect(rounds.filter({ hasText: 'LoadField' })).toContainText('省掉了');

  // A program of one's own: the counter may start anywhere, and a loop that never ends is refused.
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行', exact: true });
  const alert = page.locator('.diagnostic, [role="alert"]').first();
  await preset.selectOption('tf-loop');
  await editor.fill((await editor.inputValue()).replace('i++', 'i += 0'));
  await compile.click();
  await expect(alert).toContainText('转得太多，或者停不下来');
  await editor.fill((await editor.inputValue()).replace('i += 0', 'i += 2'));
  await compile.click();
  await expect(alert).toHaveCount(0);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr').first()).toHaveText(/20.*一样/);
});

test('turbofan: loops stay inside the figure on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  await page.getByLabel('选择一个观察角度').selectOption('tf-loop-nested');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const last = Number(await slider.getAttribute('max'));
  for (let step = 0; step <= last; step++) {
    await slider.fill(String(step));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `step ${step}`).toBeLessThanOrEqual(390);
  }
  // The picture opens at its first block, which may lie far from the left edge.
  await slider.fill('3');
  const [left, right, from, to] = await page.locator('.tf-scroll').evaluate((frame) => {
    const [box, first] = [frame.getBoundingClientRect(), frame.querySelector('.tf-box')!.getBoundingClientRect()];
    return [first.left, first.right, box.left, box.right];
  });
  expect(left).toBeGreaterThanOrEqual(from);
  expect(right).toBeLessThanOrEqual(to);
});

/** Goes through the steps of a preset by keyboard and finds the tables of a step. */
function walk(page: Page) {
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const rows = (name: string) => region(name).locator('tbody tr');
  const told = region('这一步');
  const until = async (text: string) => {
    for (let step = 0; step < 40; step++) {
      if ((await told.textContent())!.includes(text)) return;
      await page.keyboard.press('ArrowRight');
    }
    throw new Error(`no step says ${text}`);
  };
  const start = async (id: string) => {
    await preset.selectOption(id);
    await slider.fill('0');
    await slider.focus();
  };
  const run = async (change: (code: string) => string) => {
    const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
    await editor.fill(change(await editor.inputValue()));
    await page.getByRole('button', { name: '编译并运行', exact: true }).click();
  };
  return { slider, region, rows, told, until, start, run };
}
test('turbofan: writing a property, what the objects hold, and the write barrier', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const { slider, region, rows, until, start, run } = walk(page);

  await start('tf-store');
  await until('再往固定的位置写');
  await expect(rows('每次写属性怎样写')).toHaveText([/p\.count = ….*M1.*是不是 Smi.*写进第 1 个属性/]);
  await until('刚刚写进去，值就在手边');
  // One read for p.count += n; the one behind it takes the sum.
  await expect(region('节点图').locator('.tf-box').filter({ hasText: 'LoadField' })).toHaveCount(1);
  await until('发现“not a Smi”，逆优化');
  await expect(rows('对象里放着什么')).toHaveText([/tally.*M1 → M2.*count: 6.*count: 6\.5.*一样/]);
  await until('第 2 次编译');
  await until('再往固定的位置写');
  await expect(rows('每次写属性怎样写')).toHaveText([/M2.*是不是数字.*HeapNumber/]);
  await page.keyboard.press('End');
  await expect(rows('编译以后的每次调用')).toHaveText([/6.*一样.*第 1 次编译的代码/, /6\.5.*一样.*逆优化：not a Smi/, /7\.5.*一样.*第 2 次编译的代码/]);

  await start('tf-barrier');
  await until('写屏障（write barrier）');
  await expect(rows('写屏障')).toHaveText([/label.*PointerWriteBarrier.*一定是指针/, /size.*NoWriteBarrier.*一定是 Smi/, /last.*FullWriteBarrier.*先看是哪一种/]);

  await start('tf-lazy');
  await until('内置函数一返回，代码就作废');
  await expect(region('put(main, main, "lab ") 执行的代码').locator('.tf-stop')).toContainText('StoreIC_Megamorphic');
  await expect(rows('对象里放着什么')).toHaveText([/main.*v: 3.*v: "lab ".*一样/, /main.*v: 3.*v: "lab ".*一样/]);

  // Two parameters that are one object: the second read must see what q.x = 1 has written.
  await start('tf-alias');
  await page.keyboard.press('End');
  await expect(rows('编译以后的每次调用')).toHaveText([/55.*一样/, /51.*一样/]);
  await run((code) => code.replace('  q.x = 1;', '  q.x = 7;'));
  await slider.focus();
  await page.keyboard.press('End');
  await expect(rows('编译以后的每次调用')).toHaveText([/55.*一样/, /57.*一样/]);
});

test('turbofan: adding properties, the next hidden class, and the property array', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/?lab=turbofan');
  const { slider, region, rows, told, until, start, run } = walk(page);
  const calls = rows('编译以后的每次调用');

  await start('tf-grow');
  await expect(told).toContainText('p 添加了属性 x、y，隐藏类跟着换：M1 → M2 → M3');
  await expect(rows('对象里放着什么')).toHaveText([/M1 → M3.*还没有属性.*x: 5.*y: 3.*一样/]);
  await expect(rows('隐藏类')).toHaveText([/M1.*空着 4 个位置/, /M2.*x.*空着 3 个位置.*M1 添加 x/, /M3.*空着 2 个位置.*M2 添加 y/]);
  await until('只见过还没有这个属性的对象');
  await expect(rows('每次写属性怎样写')).toHaveText([/p\.x = x.*M1.*是不是 Smi.*添加第 1 个属性，换成 M2/, /p\.y = y.*M2.*是不是 Smi.*添加第 2 个属性，换成 M3/]);
  // The compiler gives the object its new class, so it asks for the class only once.
  await until('后面又查的 3 次去掉了');
  await expect(region('节点图').locator('.tf-box').filter({ hasText: 'CheckMaps' })).toHaveCount(1);
  await until('写屏障');
  await expect(rows('写屏障').filter({ hasText: 'MapWriteBarrier' })).toHaveCount(2);
  await page.keyboard.press('End');
  await expect(calls).toHaveText([/5.*一样.*编译出来的代码/, /0.*一样.*逆优化：wrong map/]);
  // {} leaves four places, { x: 1 } only one: the same names, another hidden class. Made alike, the check passes.
  await run((code) => code.replace('{ x: 1, y: 1 }, 6, 6', '{}, 6, 6'));
  await slider.focus();
  await page.keyboard.press('End');
  await expect(calls.last()).toHaveText(/0.*一样.*编译出来的代码/);

  await start('tf-room');
  await until('对象里的位置已经用完');
  await expect(rows('每次写属性怎样写')).toHaveText([/添加第 3 个属性，换成 M2.*先新建属性数组/, /添加第 4 个属性，换成 M3.*放在属性数组里/]);
  await expect(rows('隐藏类').last()).toHaveText(/M3.*area.*在属性数组里.*edge.*在属性数组里/);

  // A property that is missing has the value undefined, and the picture says so.
  await start('tf-memo');
  await until('从输入往结果推出每个值');
  await expect(region('节点图').locator('.tf-box').filter({ hasText: 'Return' }).filter({ hasText: 'undefined' })).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(calls).toHaveText([/24.*一样.*编译出来的代码/, /21.*一样.*编译出来的代码/]);

  await start('tf-box');
  await until('发现“not a Smi”，逆优化');
  await expect(rows('对象里放着什么')).toHaveText([/M1 → M3.*还没有属性.*kg: 2\.5.*HeapNumber.*一样/]);
  await until('第 2 次编译');
  await until('只见过还没有这个属性的对象');
  await expect(rows('每次写属性怎样写')).toHaveText([/是不是数字.*添加第 1 个属性，换成 M3.*新的 HeapNumber/]);
  // At most eight properties can fit in one object here.
  await run((code) => code.replace('  p.kg = kg;', `${'abcdefghi'.replace(/./g, 'p.$& = kg; ')}p.kg = kg;`));
  await expect(page.locator('.diagnostic, [role="alert"]').first()).toContainText('可能超过 8 个属性');
  expect(errors).toEqual([]);
});

test('turbofan: the tables about writes stay inside the page on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/?lab=turbofan');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['tf-barrier', 'tf-lazy', 'tf-room', 'tf-optional', 'tf-memo']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${id} ${step}`).toBeLessThanOrEqual(390);
    }
  }
});

test('turbofan: a call replaced by what the function does, and the stack frames behind it', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  const to = async (text: string) => { await slider.focus(); await page.keyboard.press('Home'); for (let step = 0; step < 40 && !(await status.innerText()).includes(text); step++) await page.keyboard.press('ArrowRight'); await expect(status).toContainText(text); };

  await preset.selectOption('tf-call');
  await to('建图');
  await expect(boxes.filter({ hasText: 'JSCall[square]' })).toHaveCount(2);
  await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('JSInliningHeuristic');
  await expect(boxes.filter({ hasText: 'JSCall' })).toHaveCount(0);
  await expect(boxes.filter({ hasText: 'SpeculativeNumberMultiply' })).toHaveCount(2);
  await expect(region('每处调用怎么办').locator('tbody tr')).toHaveText([/square\(a\).*6 字节.*1.*内联，见到就换.*#7/, /square\(b\).*6 字节.*1.*内联，见到就换.*#8/]);
  await slider.focus();
  await page.keyboard.press('End');
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/norm\(5, 6\).*61.*一样.*20.*42.*40/, /norm\(5, 1\.5\).*27\.25.*一样.*逆优化：not a Smi/]);
  await expect(region('每个运算在各层变成什么').locator('.tf-levels > li').filter({ hasText: 'square(a)' }).first()).toContainText('换成了函数本身');

  await preset.selectOption('tf-call-deep');
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(region('逆优化补出来的栈帧').locator('tbody tr')).toHaveText([/double.*x \+ x/, /quad.*double\(double\(x\)\).*拿到返回值以后/, /next.*quad\(a\).*拿到返回值以后/]);
});

test('turbofan: calls that stay, and what may be called', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行', exact: true });
  const decisions = async () => { await slider.focus(); await page.keyboard.press('Home'); for (let step = 0; step < 40 && !(await status.innerText()).includes('把调用换成函数本身'); step++) await page.keyboard.press('ArrowRight'); return region('每处调用怎么办').locator('tbody tr'); };

  await preset.selectOption('tf-call-rare');
  await expect(await decisions()).toHaveText([/fine\(days - 30\).*0\.125.*保留调用：次数太少/]);
  // Without the one long loan nobody has called fine at all.
  await editor.fill((await editor.inputValue()).replace('lend(33);\n', ''));
  await compile.click();
  await expect(await decisions()).toHaveText([/fine\(days - 30\).*逆优化：从来没有执行过/]);

  await preset.selectOption('tf-call');
  await editor.fill(`// inlining off\n${await editor.inputValue()}`);
  await compile.click();
  await expect(await decisions()).toHaveText([/保留调用：内联关掉了/, /保留调用：内联关掉了/]);
  await editor.fill((await editor.inputValue()).replace('return x * x;', 'return square(x);'));
  await compile.click();
  await expect(page.getByText('square 不能调用自己：这里没有递归。').first()).toBeVisible();
});

test('turbofan: the tables about calls stay inside the page on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/en/', '/de/']) {
    await page.goto(`${path}?lab=turbofan`);
    await page.locator('select').filter({ has: page.locator('option[value="tf-call-deep"]') }).first().selectOption('tf-call-deep');
    const slider = page.getByRole('slider').first();
    for (const step of [3, 11, 12]) {
      await slider.fill(String(step));
      await expect(page.locator('.tf-view table').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  }
});

test('turbofan: division, remainder, and what === has to compare', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行' });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const calls = region('编译以后的每次调用').locator('tbody tr');
  const last = async () => { await slider.focus(); await page.keyboard.press('End'); };

  await preset.selectOption('tf-div');
  await last();
  await expect(calls).toHaveText([/share\(30, 5\).*6.*一样/, /share\(7, 2\).*3\.5.*一样.*逆优化：lost precision/, /share\(30, 5\).*6.*一样/, /share\(1, 0\).*Infinity.*一样/]);
  await preset.selectOption('tf-page');
  await last();
  await expect(calls).toHaveCount(3);
  await expect(calls.filter({ hasText: '逆优化' })).toHaveCount(0);

  // A comparison with null records nothing, and an object may be compared with it.
  await preset.selectOption('tf-null');
  await expect(region('每个运算看到了什么').locator('tbody tr').first()).toHaveText(/box === null.*M1.*null.*false.*不记反馈/);
  await last();
  await expect(calls).toHaveText([/10.*一样/, /widthOf\(null\).*0.*一样/]);
  await editor.fill((await editor.inputValue()).replace('box === null', 'box == null'));
  await compile.click();
  await expect(page.getByText('== 会先转换类型再比较，这里不支持，请写 ===。').first()).toBeVisible();

  await preset.selectOption('tf-intern');
  await last();
  await expect(calls).toHaveText([/true.*一样/, /true.*一样.*逆优化：wrong instance type/, /true.*一样/]);
});

test('turbofan: an object in an object, and a method that is replaced', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const editor = page.getByLabel('要编译的 JavaScript 程序', { exact: true });
  const compile = page.getByRole('button', { name: '编译并运行' });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  const calls = region('编译以后的每次调用').locator('tbody tr');
  const last = async () => { await slider.focus(); await page.keyboard.press('End'); };
  const go = async (name: string) => { await slider.fill('0'); for (let step = 0; step < 30 && !(await status.textContent())!.includes(name); step++) await slider.press('ArrowRight'); await expect(status).toContainText(name); };

  await preset.selectOption('tf-nested');
  await go('按隐藏类读属性');
  await expect(region('隐藏类').locator('tbody tr').filter({ hasText: 'item' })).toHaveText(/只放过 M1/);
  await expect(boxes.filter({ hasText: 'CheckMaps[M1]' })).toHaveCount(1);
  // The record about item makes the check of the inner object unnecessary.
  await go('推类型，换成更具体的节点');
  await expect(boxes.filter({ hasText: 'CheckMaps' })).toHaveText([/CheckMaps\[M2\]/]);
  await expect(region('这一步')).toContainText('有 1 处不用查隐藏类：那个属性只放过一种对象');
  await last();
  await expect(calls).toHaveText([/14.*一样/, /14.*一样/, /21.*一样/]);

  // The method is a constant: nothing of the call is left but one check of the hidden class.
  await preset.selectOption('tf-method');
  await expect(region('原型和方法').locator('tbody tr')).toHaveText([/Circle\.prototype.*area.*Circle\.area.*能：从来没有换过/]);
  await go('按隐藏类读属性');
  await expect(region('每次读属性怎样读').locator('tbody tr').first()).toHaveText(/shape\.area.*M1.*不用读：就是函数 Circle\.area/);
  await go('插入转换和检查');
  await expect(boxes.filter({ hasText: /CheckMaps/ })).toHaveCount(1);
  await expect(boxes.filter({ hasText: /JSCall|JSLoadNamed/ })).toHaveCount(0);

  await preset.selectOption('tf-patch');
  await last();
  await expect(calls).toHaveText([/8.*一样/, /6.*一样/, /10.*一样/, /6.*一样/, /4.*一样/]);
  await expect(page.locator('.tf-view')).toContainText('作废');

  await preset.selectOption('tf-target');
  await expect(region('原型和方法').locator('tbody tr').filter({ hasText: 'total' })).toHaveText(/不能：换过，要从原型里读/);
  await go('把调用换成函数本身');
  await expect(region('每处调用怎么办').locator('tbody tr')).toHaveText([/先比较是不是这个函数/]);
  await last();
  await expect(calls).toHaveText([/6.*一样/, /4.*一样.*逆优化：wrong call target/, /4.*一样/]);

  await editor.fill((await editor.inputValue()).replace(/class (\w+) \{/, 'class $1 extends Object {'));
  await compile.click();
  await expect(page.getByText('这里不支持 extends：每个类的原型只有一层。').first()).toBeVisible();
});

test('turbofan: a list and a method in a loop, and one method name in two classes', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  const calls = region('编译以后的每次调用').locator('tbody tr');
  const go = async (name: string) => { await slider.fill('0'); for (let step = 0; step < 30 && !(await status.textContent())!.includes(name); step++) await slider.press('ArrowRight'); await expect(status).toContainText(name); };
  for (const [id, checks, value] of [['tf-list', 2, /6.*一样/], ['tf-method-loop', 2, /220.*一样/]] as const) {
    await preset.selectOption(id);
    await go('插入转换和检查');
    await expect(boxes.filter({ hasText: /CheckMaps\[M1\]/ })).toHaveCount(checks);
    await expect(boxes.filter({ hasText: /JSCall/ })).toHaveCount(0);
    await slider.focus();
    await page.keyboard.press('End');
    await expect(calls.first()).toHaveText(value);
  }
  await preset.selectOption('tf-push');
  await go('插入转换和检查');
  await expect(boxes.filter({ hasText: 'StoreField' })).toHaveCount(3);
  await preset.selectOption('tf-classes');
  await go('把调用换成函数本身');
  await expect(region('每处调用怎么办').locator('tbody tr')).toHaveText([/shape\.area\(\).*Circle\.area.*内联/, /shape\.area\(\).*Square\.area.*内联/]);
  await go('插入转换和检查');
  await expect(boxes.filter({ hasText: 'CompareMaps[M1]' })).toHaveCount(1);
  await expect(boxes.filter({ hasText: 'CheckMaps[M2]' })).toHaveCount(1);
});

test('turbofan: the tables about methods and nested objects stay inside the page on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/en/', '/de/']) {
    await page.goto(`${path}?lab=turbofan`);
    const preset = page.locator('select').filter({ has: page.locator('option[value="tf-nested"]') }).first();
    const slider = page.getByRole('slider').first();
    for (const [id, steps] of [['tf-nested', [4, 18]], ['tf-target', [3, 21]]] as const) {
      await preset.selectOption(id);
      for (const step of steps) {
        await slider.fill(String(step));
        await expect(page.locator('.tf-view table').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        const pick = page.locator('.tf-pick select');
        for (const one of await pick.all()) expect(await one.evaluate((element) => element.getBoundingClientRect().right - innerWidth)).toBeLessThanOrEqual(0);
      }
    }
  }
});

test('turbofan: a new object that nobody sees is not made, and is made up for when the code is left', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const boxes = region('节点图').locator('.tf-box');
  const fates = region('新建的对象怎么办').locator('tbody tr');
  const go = async (name: string) => { await slider.fill('0'); for (let step = 0; step < 30 && !(await status.textContent())!.includes(name); step++) await slider.press('ArrowRight'); await expect(status).toContainText(name); };
  const last = async () => { await slider.focus(); await page.keyboard.press('End'); };
  await preset.selectOption('tf-temp');
  await go('把调用换成函数本身');
  await expect(region('每处调用怎么办').locator('tbody tr')).toHaveText([/new Vec\(.*内联/]);
  await expect(boxes.filter({ hasText: 'JSCreate' })).toHaveCount(1);
  await go('省掉没有逃逸的对象');
  await expect(fates).toHaveText([/不建.*代码以外没有人看得到它/]);
  await expect(boxes.filter({ hasText: /Allocate|StoreField|LoadField/ })).toHaveCount(0);
  await expect(region('万一逆优化，要补出哪些对象').locator('tbody tr')).toHaveText([/M1.*还没有属性/, /M2.*x:/, /M3.*x:.*y:/]);
  await expect(region('省掉的节点').locator('li').filter({ hasText: 'Allocate' })).toHaveCount(1);
  await last();
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/61.*一样/, /10000000001.*一样.*逆优化/]);
  // The call that leaves the compiled code has to make the object after all.
  await slider.press('ArrowLeft');
  await expect(region('这一步')).toContainText('没有真的建过的对象，这时照记录物化：new Vec(a, b) 成了 Vec { x: 100000, y: 1 }。');

  await preset.selectOption('tf-either');
  await go('省掉没有逃逸的对象');
  await expect(fates).toHaveText([/照样建.*会合/, /照样建.*会合/]);
  await preset.selectOption('tf-chain');
  await go('省掉没有逃逸的对象');
  await expect(fates).toHaveText([/照样建.*this/, /不建/, /不建/]);

  const editor = page.locator('textarea').first();
  await preset.selectOption('tf-temp');
  await editor.fill((await editor.inputValue()).replace(/new Vec\(/, 'new Point('));
  await page.getByRole('button', { name: /编译/ }).first().click();
  await expect(page.getByText('没有叫 Point 的类').first()).toBeVisible();
});

test('turbofan: an object that only the rare path gives away', async ({ page }) => {
  await page.goto('/?lab=turbofan');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.tf-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const fates = region('新建的对象怎么办').locator('tbody tr');
  await page.getByLabel('选择一个观察角度').selectOption('tf-keep');
  await slider.fill('0');
  const seen: string[] = [];
  for (let step = 0; step < 40; step++) {
    if ((await status.textContent())!.includes('省掉没有逃逸的对象')) seen.push((await fates.allTextContents()).join(' / '));
    const before = await slider.inputValue();
    await slider.press('ArrowRight');
    if (await slider.inputValue() === before) break;
  }
  expect(seen).toHaveLength(2);
  expect(seen[0]).toContain('不建');
  expect(seen[1]).toMatch(/照样建.*写进了别的对象/);
  await expect(region('编译以后的每次调用').locator('tbody tr')).toHaveText([/12.*一样/, /800.*一样.*逆优化/, /12.*一样/]);
});

test('turbofan: the tables about new objects stay inside the page on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/en/', '/de/']) {
    await page.goto(`${path}?lab=turbofan`);
    const preset = page.locator('select').filter({ has: page.locator('option[value="tf-temp"]') }).first();
    const slider = page.getByRole('slider').first();
    for (const [id, steps] of [['tf-temp', [3, 6]], ['tf-chain', [3, 6]], ['tf-either', [6]]] as const) {
      await preset.selectOption(id);
      for (const step of steps) {
        await slider.fill(String(step));
        await expect(page.locator('.tf-view table').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        const pick = page.locator('.tf-pick select');
        for (const one of await pick.all()) expect(await one.evaluate((element) => element.getBoundingClientRect().right - innerWidth)).toBeLessThanOrEqual(0);
      }
    }
  }
});
