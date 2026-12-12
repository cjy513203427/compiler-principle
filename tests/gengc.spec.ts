import { expect, test } from '@playwright/test';

test('generational and incremental collection: replay the pauses, the barriers and the lost objects of five real runs', async ({ page }) => {
  await page.goto('/?lab=gengc');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('垃圾收集一来，程序就得停下');
  const picker = page.getByLabel('选择一个观察角度');
  await expect(picker).toHaveValue('gengc-temps');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.loopopt-status strong');
  const here = page.getByRole('region', { name: '这一步' });
  const heap = page.getByRole('region', { name: '这一刻的堆' });
  await expect(status).toHaveText('内存布局');
  await expect(page.locator('.loopopt-status span')).toHaveText('新生代每半 192 字节 · 老年代 384 字节 · 熬过 2 次晋升 · 每段标记 2 个');
  const space = page.getByLabel('三种做法怎样用这块内存，可横向滚动');
  await expect(space).toContainText('整个堆 768 字节');
  await expect(space).toContainText('新生代 2 × 192 字节，老年代 384 字节');
  await expect(page.getByLabel('每个类的对象大小，可横向滚动')).toContainText('Node');

  // Most objects die young: ten short young collections instead of two long full ones.
  await next.click();
  await expect(status).toHaveText('分代收集');
  await expect(page.getByRole('region', { name: '每次停顿' }).locator('.gengc-pauses li')).toHaveCount(10);
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(status).toHaveText('对照');
  const compare = page.getByLabel('五种做法的执行对照，可横向滚动');
  const cells = (label: string) => compare.locator('tbody tr', { hasText: label }).locator('td');
  await expect(cells('最长一次停顿')).toHaveText(['最长一次停顿', '37', '5', '5', '2', '2']);
  await expect(cells('停顿合计')).toHaveText(['停顿合计', '72', '25', '25', '30', '30']);
  await expect(cells('输出')).toHaveText(['输出', '5310, 90', '5310, 90', '5310, 90', '5310, 90', '5310, 90']);
  await expect(cells('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '一致', '一致', '一致']);
  const summary = page.getByRole('region', { name: '五种做法的对照' });
  await expect(summary).toContainText('各种做法的输出、报错和返回值都与不收集的执行一致');
  await expect(summary).toContainText('从没回收过程序还拿得到的对象');

  // An old object points to a young one: the remembered set saves it, its absence loses it.
  await picker.selectOption('gengc-remember');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '收错了对象', '一致', '一致']);
  await expect(summary).toContainText('正确的做法与不收集的执行一致；去掉屏障的做法收错了对象');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('分代收集');
  await expect(here).toContainText('写屏障：第 19 行把新生代的 Point#6 存进老年代 Box#1 的字段 p，把 Box#1 记进记忆集。');
  await expect(heap).toContainText('记忆集：Box#1');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('分代，没有记忆集');
  await expect(here).toContainText('回收了仍可达的 Point#6（老年代 Box#1 的字段 p 指向它）');

  // The book's eight objects: the roots gray A and F, and E, G, H stay white.
  await picker.selectOption('gengc-tricolor');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText('增量收集');
  await expect(heap).toContainText('灰色对象（待处理，先进先出）：Obj#1、Obj#6');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect(heap).toContainText('这一步回收：Obj#5、Obj#7、Obj#8');

  // A white object stored into a black one: the barrier shades it, without it the object is lost.
  await picker.selectOption('gengc-lost');
  await slider.focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight');
  await expect(here).toContainText('写屏障：第 10 行把白色的 Obj#2 存进黑色 Obj#1 的字段 next，把 Obj#2 涂灰。');
  await expect(page.locator('.gengc-code .code-row.current')).toContainText('a.next = b;');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('与不收集的执行对照')).toHaveText(['与不收集的执行对照', '一致', '一致', '一致', '一致', '收错了对象']);

  // An edited program and heap settings go through the same five runs.
  const editor = page.getByLabel('对象程序与堆的设置');
  await editor.fill('// heap young=96 old=96\nclass Pair {\n  int a;\n  int b;\n}\nint main() {\n  int i = 0;\n  int s = 0;\n  while (i < 10) {\n    Pair p = new Pair(i, 2);\n    s = s + p.a * p.b;\n    i = i + 1;\n  }\n  print(s);\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.locator('.loopopt-status span')).toHaveText('新生代每半 96 字节 · 老年代 96 字节 · 熬过 2 次晋升 · 每段标记 2 个');
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(cells('输出')).toHaveText(['输出', '90', '90', '90', '90', '90']);

  // Heap settings out of range are explained.
  await editor.fill('// heap young=8\nint main() {\n  return 0;\n}');
  await editor.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('young 需要在 32–2048 之间。');

  await picker.selectOption('gengc-pause');
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('End');
  await expect(status).toHaveText('对照');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('lab 35 follows escape analysis in the last route, opens with short-lived objects and cites lecture 32', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('建议学习路线').getByRole('button', { name: '打开实验 35 分代收集与增量收集' }).click();
  await expect(page).toHaveURL(/lab=gengc/);
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('gengc-temps');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.locator('.reading-source')).toContainText('第 32 讲');
  await expect(page.locator('.reading-source')).toContainText('2026-12-12');
  await expect(page.locator('.reading-source')).toContainText('mbarrier.go');
  await page.getByRole('button', { name: '复述自测', exact: true }).click();
  await page.getByRole('button', { name: 'B Point#6 会被当成垃圾回收，所以要用写屏障把 Box#1 记进记忆集', exact: true }).click();
  await expect(page.locator('.quiz-feedback')).toContainText('判断正确');
});
