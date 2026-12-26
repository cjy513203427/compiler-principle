import { expect, test } from '@playwright/test';

test('gosched: threads that get stuck in system calls', async ({ page }) => {
  await page.goto('/?lab=gosched');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('一万个任务轮流用几个线程');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('gr-fetch');
  await preset.selectOption('gr-syscall');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.gr-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const p0 = page.locator('.gr-procs section').first();
  const shared = page.locator('.gr-shared');
  const lane = (task: string) => page.getByRole('img', { name: new RegExp(`^${task}: `) });

  await expect(here).toContainText('程序从 main 开始');
  await expect(page.locator('.gr-procs section')).toHaveCount(1);
  await expect(p0).toContainText('线程 M0');
  await slider.fill('4');
  await expect(p0.locator('dd')).toHaveText(['G1', 'G5', 'G2G3G4', '10']);
  await slider.fill('7');
  await expect(status).toContainText('系统调用');
  await expect(p0).toContainText('没有线程');
  await expect(shared).toContainText('G5 系统调用，占着线程 M0，到时刻 8');
  await next.click();
  await expect(here).toContainText('新建一个 M1 来带它');
  await expect(p0).toContainText('线程 M1');
  await slider.fill('18');
  await expect(status).toContainText('时刻 6');
  await expect(shared.locator('li')).toHaveText(['G3 系统调用，占着线程 M1，到时刻 14', 'G4 系统调用，占着线程 M2，到时刻 14', 'G5 系统调用，占着线程 M0，到时刻 8']);
  await expect(region('通道里有什么').locator('tbody tr')).toHaveText(['done没有缓冲–G1']);
  await expect(lane('G2')).toHaveAccessibleName('G2: 时刻 0 到 6 · 在计算 · P0');
  await expect(lane('G5')).toHaveAccessibleName('G5: 时刻 0 到 6 · 在系统调用里');
  await slider.fill('26');
  await expect(here).toContainText('没有空着的 P');
  await expect(shared).toContainText('全局队列G4');
  await expect(shared).toContainText('休息的线程M0 M2');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toContainText('整个程序结束');
  await expect(region('同一个程序，三种办法').locator('tbody tr')).toHaveText([/^Go 的调度器143\d+正常结束100 3 1 2$/, /^一个任务一个线程145\d+正常结束100 1 2 3$/, /^单线程的协程库301\d+正常结束100 1 2 3$/]);
  await expect(page.locator('.gr-output')).toHaveText('100\n3\n1\n2');
  // The time line of another way.
  await page.getByRole('radio', { name: 'Go 的调度器' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: '单线程的协程库' })).toBeChecked();
  await expect(lane('G5')).toHaveAccessibleName('G5: 时刻 0 到 22 · 能运行，在排队; 时刻 22 到 30 · 在系统调用里');
});

test('gosched: stealing, stopping and the ways a program ends', async ({ page }) => {
  await page.goto('/?lab=gosched');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  const status = page.locator('.gr-view [role="status"]');
  const table = page.getByRole('region', { name: '同一个程序，三种办法', exact: true }).locator('tbody tr');
  const procs = page.locator('.gr-procs section');
  const end = async (id: string) => { await preset.selectOption(id); await slider.focus(); await page.keyboard.press('End'); };

  await preset.selectOption('gr-steal');
  await slider.fill('10');
  await expect(procs.nth(0).locator('dd').nth(2)).toHaveText('G2G3G4G5G6G7');
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(status).toContainText('偷别人的活');
  await expect(here).toContainText('从 P0 的队列偷来一半：先运行 G4，G2 G3 留在自己的队列里');
  await expect(procs.nth(0).locator('dd').nth(2)).toHaveText('G5G6G7');
  await expect(procs.nth(1).locator('dd').nth(2)).toHaveText('G2G3');

  await end('gr-long');
  await expect(page.locator('.gr-facts')).toContainText('算得太久被叫停的次数1');
  await end('gr-tokens');
  await expect(page.getByText('这个程序没有要花时间的语句')).toBeVisible();
  await end('gr-asleep');
  await expect(status).toHaveClass(/failed/);
  await expect(here).toContainText('fatal error: all goroutines are asleep - deadlock!');
  await end('gr-closed');
  await expect(status).toContainText('程序崩溃');
  await expect(here).toContainText('panic: send on closed channel');
  await end('gr-cut');
  await expect(here).toContainText('不等还没有结束的 G2 G3 G4');
  await expect(table.first()).toContainText('正常结束0');
});

test('gosched: an edited program and wrong input', async ({ page }) => {
  await page.goto('/?lab=gosched');
  const editor = page.getByLabel('要运行的 Go 程序', { exact: true });
  const run = page.getByRole('button', { name: '运行程序' });
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await editor.fill((await editor.inputValue()).replace('fetch(8)', 'syscall(8)'));
  await run.click();
  await slider.focus();
  await page.keyboard.press('End');
  const cells = await page.getByRole('region', { name: '同一个程序，三种办法', exact: true }).locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].slice(0, 2).map((cell) => cell.textContent)));
  expect(cells).toEqual([['13', '5'], ['13', '6'], ['45', '1']]);
  await editor.fill('func main() {\n\tx := 1\n}\n');
  await run.click();
  await expect(page.getByText('变量 x 声明了却没有用到，Go 不接受这样的程序。').first()).toBeVisible();
  await editor.fill('func main() {\n\tfor {\n\t}\n}\n');
  await run.click();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('region', { name: '观察这一步', exact: true })).toContainText('可能有一个不花时间的死循环');
});

test('gosched: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=gosched');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: '系统调用占着线程，就把 P 收回来' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '一课一思：Java 怎么办' })).toBeVisible();
  await page.goto('/en/?lab=gosched');
  await expect(page.getByRole('region', { name: 'Who is running, who is waiting in line', exact: true })).toBeVisible();
  await page.goto('/de/?lab=gosched');
  await expect(page.getByRole('region', { name: 'Wer läuft, wer ansteht', exact: true })).toBeVisible();
});

test('lab 87 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=gosched');
  await expect(page.getByText('这里能写哪些 Go？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['gr-steal', 'gr-pool', 'gr-asleep']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += step < last && step + 3 > last ? last - step : 3) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 87 goroutine 怎样排队：通道、调度器和线程';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 70 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=gosched/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 从本地缓存重读原书第 34 讲');
  await expect(source.locator('a[href*="24543"]')).toBeVisible();
});
