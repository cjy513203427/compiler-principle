import { expect, test } from '@playwright/test';

test('threads and the memory model: single steps, every order, a replay and the five cases compared', async ({ page }) => {
  await page.goto('/?lab=memmodel');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('两个线程各把 value 加 1');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('mm-count');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.mm-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');

  await slider.fill('0');
  await expect(status).toHaveText('编译成一次次读写');
  await expect(here).toContainText('“value += 1;”看上去是一步，其实是先读、再算、再写。');
  await expect(region('线程 A 的每一行').locator('tbody td')).toHaveText(['1', 't1 = value', '读', '2', 'value = t1 + 1', '写']);

  await slider.fill('2');
  await expect(status).toHaveText('轮流执行的所有结果');
  await expect(here).toContainText('一共 6 种先后顺序，结果有 2 种。');
  await expect(region('轮流执行的所有结果').getByRole('listitem')).toHaveText(['value = 1要中途插队才会出现', 'value = 2一个接一个跑完也能得到']);
  await expect(region('数据竞争')).toContainText('A 读：');

  await slider.fill('5');
  await expect(status).toHaveText('重放一种走法');
  await expect(here).toContainText('B 读 value，读到 0。');
  await expect(region('线程 A')).toContainText('局部变量：t1 = 0');
  await next.click();
  await next.click();
  await expect(here).toContainText('所有线程都结束了：value = 1。');
  await expect(page.locator('.mm-memory .changed')).toHaveText('value1');
  await next.click();
  await expect(status).toHaveText('五种情况的对照');
  await expect(here).toContainText('不加屏障，x86 和 ARM 上也没有多出别的结果。');
  await page.getByLabel('查看哪一种结果').selectOption({ label: 'value = 2' });
  await expect(region('最短的一种走法').getByRole('listitem').last()).toContainText('把 2 写进 value');
});

test('store buffers, barriers, a lock, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=memmodel');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('线程代码', { exact: true });
  const apply = page.getByRole('button', { name: '走遍所有先后' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const row = (label: string) => region('五种情况的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');

  // Both threads get in at once when a write waits in the store buffer.
  await angle.selectOption('mm-raise');
  await slider.fill('4');
  await expect(page.locator('.mm-status span')).toHaveText('情况：x86，不加屏障 · 结果：value = 2');
  await expect(region('线程 A')).toContainText('写缓冲：wantA = 1');
  await toEnd();
  await expect(row('value = 2')).toHaveText(['value = 2', '—', '多出来的', '—', '多出来的', '—']);
  await expect(row('屏障指令')).toHaveText(['屏障指令', '0', '0', '2', '0', '6']);
  await page.getByLabel('查看哪一种情况').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('查看哪一种情况')).toHaveValue('x86-barriers');
  await expect(region('最短的一种走法')).toContainText('结果：value = 0');

  // Releasing a lock without a barrier lets the protected write come too late.
  await angle.selectOption('mm-sync');
  await toEnd();
  await expect(row('value = 1')).toHaveText(['value = 1', '—', '—', '—', '多出来的', '—']);
  await expect(region('最短的一种走法')).toContainText('放开锁 this。排在前面的 value = t1 + 1 还没有做。');

  // The challenge: without volatile there are no barriers to add.
  await angle.selectOption('mm-foo');
  await toEnd();
  await expect(row('i = 1, j = 0')).toHaveText(['i = 1, j = 0', '—', '—', '—', '多出来的', '—']);
  await editor.fill((await editor.inputValue()).replace('volatile int a', 'int a'));
  await expect(page.getByText('代码已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(row('i = 1, j = 0')).toHaveText(['i = 1, j = 0', '—', '—', '—', '多出来的', '多出来的']);

  await angle.selectOption('mm-hoist');
  await toEnd();
  await expect(row('有线程永远停不下来').nth(1)).toHaveText('会出现');

  await editor.fill('int x;\nthread A { x.compareAndSet(0, 1); }\nprint(x);');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('compareAndSet 只能用在 volatile 字段上。');
});

test('lab 69 fits a phone, sits after lab 50 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=memmodel');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['mm-sync', 'mm-watch', 'mm-raise']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 69 线程与内存模型' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 69 线程与内存模型')).toBe(names.findIndex((name) => name.startsWith('打开实验 50 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=memmodel/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 33 讲');
  await expect(source).toContainText('这次没有读到这两页');
  await expect(source.getByRole('link', { name: /Graal 23\.1\.2/ })).toHaveAttribute('href', /repo1\.maven\.org/);
  await expect(source.getByRole('link', { name: /JSR-133/ })).toHaveAttribute('href', /gee\.cs\.oswego\.edu/);
});
