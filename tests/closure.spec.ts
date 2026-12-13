import { expect, test } from '@playwright/test';

test('closures: resolve names, find free variables, box or copy, and compare four approaches', async ({ page }) => {
  await page.goto('/?lab=closure');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('函数返回以后，它里面创建的函数还要用它的变量');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('clo-counter');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步', exact: true });
  await expect(status).toHaveText('引用消解 · makeCounter');
  await expect(page.locator('.loopopt-status span')).toHaveText('2 个函数，1 个写在别的函数里 · 被捕获的变量 1 个：装箱 1，按值捕获 0');

  // next uses count, which belongs to makeCounter: a free variable.
  await next.click();
  await expect(status).toHaveText('引用消解 · next');
  await expect(here).toContainText('count 是外层函数 makeCounter 的，这样的名字叫自由变量。');
  const uses = page.getByLabel('next 里用到的名字，可横向滚动');
  await expect(uses.locator('tbody tr')).toHaveCount(1);
  await expect(uses.locator('tbody tr td')).toHaveText(['count', '第 5 行', '第 3 行', '外层函数 makeCounter 的']);
  await expect(page.getByRole('list', { name: '闭包程序' }).locator('[aria-current="true"]')).toContainText('func next()');

  await next.click();
  await expect(status).toHaveText('自由变量 · next');
  await expect(page.getByLabel('每个函数的自由变量，可横向滚动').locator('tr[aria-current="true"] td')).toHaveText([
    'next',
    'makeCounter',
    'count',
    '—',
    'count',
  ]);

  await next.click();
  await expect(status).toHaveText('按值捕获还是装箱');
  await expect(here).toContainText('声明以后还会被赋值的有 count（next 第 5 行），要装箱');
  const vars = page.getByLabel('每个变量放在哪里，可横向滚动');
  await expect(vars.locator('tbody tr', { hasText: /^count/ }).locator('td')).toHaveText([
    'count',
    'makeCounter',
    'next',
    'next 第 5 行',
    '装箱，放到堆上',
  ]);

  // Running: count goes into box #1, and the closure of next only holds a reference to it.
  await next.click();
  await expect(status).toHaveText('执行 · 第 1 / 21 个事件');
  await next.click();
  await expect(here).toContainText('声明 count：它被闭包捕获，以后还会被赋值，所以在堆上分配箱子 #1，放进 10；栈帧里只放指向箱子的引用。');
  const memory = page.getByRole('region', { name: '栈和堆' });
  await expect(memory.getByLabel('静态数据区和栈帧').locator('li.current')).toContainText('count→ 箱子 #1（10）');
  await expect(memory.getByLabel('堆上的闭包和箱子').locator('li')).toHaveText(['#1 箱子count = 10']);
  await next.click();
  await expect(here).toContainText('执行到 func next，在堆上创建它的闭包 #2。count → #1 只放箱子的引用，和外面共用同一个箱子。');
  await expect(memory.getByLabel('堆上的闭包和箱子').locator('li.current')).toContainText('#2 next 的闭包');
  await expect(memory).toContainText('到这一步：创建闭包 1 个，装箱 1 个，堆上 3 格，经过箱子读写 0 次。');

  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  for (let k = 0; k < 16; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('执行 · 第 19 / 21 个事件');
  await expect(here).toContainText('next 返回 13，它的栈帧拆掉。');
  await expect(memory).toContainText('输出：11, 12, 101');

  // The access-link approach reads makeCounter's popped frame and prints 102.
  await page.keyboard.press('End');
  await expect(status).toHaveText('四种做法对照');
  const compare = page.getByLabel('四种做法与参考解释器的对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: new RegExp(`^${label}`) }).locator('td');
  await expect(compare.locator('thead th')).toHaveText(['项目', '参考解释器', '只用访问链接', '全部按值捕获', '本页的闭包分析', '全部装箱']);
  await expect(cells('输出')).toHaveText(['输出', '11, 12, 101, 13', '11, 12, 101, 102', '11, 12, 101, 13', '11, 12, 101, 13', '11, 12, 101, 13']);
  await expect(cells('与参考解释器对照')).toHaveText(['与参考解释器对照', '—', '不一致', '一致', '一致', '一致']);
  await expect(cells('装箱')).toHaveText(['装箱', '—', '0', '0', '2', '6']);
  await expect(cells('堆上的格子')).toHaveText(['堆上的格子', '—', '4', '4', '6', '10']);
  await expect(cells('经过拆掉的栈帧')).toHaveText(['经过拆掉的栈帧', '—', '12', '0', '0', '0']);
  await expect(cells('函数调用')).toHaveText(['函数调用', '6', '6', '6', '6', '6']);
  const result = page.getByRole('region', { name: '四种做法的对照' });
  await expect(result.getByRole('heading', { level: 3 }).first()).toHaveText('本页的闭包分析和全部装箱都与参考解释器一致');
  await expect(here).toContainText('只用访问链接：结果不同。next 第 5 行要用 count，沿访问链接要经过 makeCounter 的栈帧，可它已经拆掉了，读到的是 10。');
  await expect(result).toContainText('参考解释器执行时核对');

  // Two closures sharing one variable: copying everything splits it.
  await picker.selectOption('clo-shared');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('输出')).toHaveText(['输出', '12, 12', '12, 12', '5, 5', '12, 12', '12, 12']);
  await expect(here).toContainText('全部按值捕获：结果不同。deposit 第 10 行改了自己那份 total，别处拷贝的那份不会跟着变。');

  // A new k in every iteration: access links reuse one cell and recurse past the call limit.
  await picker.selectOption('clo-loop');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('停止状态')).toHaveText(['停止状态', '正常结束', '调用超过 64 层，停止', '正常结束', '正常结束', '正常结束']);
  await expect(cells('装箱')).toHaveText(['装箱', '—', '0', '0', '0', '15']);
  await expect(here).toContainText('第 9 行再次声明 k，写进的还是栈帧里同一格');

  // The challenge: without the assignment, total is captured by value and nothing is boxed.
  const editor = page.getByLabel('闭包程序代码');
  await picker.selectOption('clo-shared');
  const shared = await editor.inputValue();
  await editor.fill(shared.replace('    total = total + k;\n    return total;', '    return total + k;'));
  await editor.press('Control+Enter');
  await expect(page.locator('.loopopt-status span')).toHaveText('4 个函数，2 个写在别的函数里 · 被捕获的变量 1 个：装箱 0，按值捕获 1');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(cells('输出')).toHaveText(['输出', '5, 5', '5, 5', '5, 5', '5, 5', '5, 5']);
  await expect(cells('装箱')).toHaveText(['装箱', '—', '0', '0', '0', '8']);

  // Dialect errors are explained before anything runs.
  await editor.fill('print(y);');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('y 还没有声明；名字要先声明再使用。');
  await editor.fill('func f() {\n  var x = 1;\n  func g() {\n    var x = 2;\n    return x;\n  }\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('x 已经在第 2 行声明过；本页不允许同名的名字遮住外面的名字。');

  await picker.selectOption('clo-nested');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('自由变量 · inner');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('自由变量 · middle');
  await expect(here).toContainText('它里面的 inner 要用 a、hits；创建 inner 的闭包时只能从 middle 这里拿，所以 middle 也要带上。');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('四种做法对照');
  await expect(cells('输出')).toHaveText(['输出', '111, 112, 2', '102, 104, 2', '111, 112, 0', '111, 112, 2', '111, 112, 2']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 41 follows lab 33 on the middle route, opens with the counter and cites lecture 04', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 41 闭包与自由变量' }).click();
  await expect(page).toHaveURL(/lab=closure/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('clo-counter');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 04 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-13');
  await expect(page.locator('.reading-source')).toContainText('Funarg problem');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'A 创建 add 的闭包时，把 n 的值拷贝进去', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
