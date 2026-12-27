import { expect, test } from '@playwright/test';

test('actors and mailboxes: instructions, one slice after another, and the five ways compared', async ({ page }) => {
  await page.goto('/?lab=actors');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('不共用内存，也不用锁');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ac-tickets');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.ac-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('这一步');
  const actor = (name: string) => region('所有的 Actor').getByRole('listitem', { name, exact: true });

  await slider.fill('3');
  await expect(status).toHaveText('编译成字节码');
  await expect(here).toContainText('receive 一封一封地看信箱');
  const code = region('seller/1 的指令').locator('tbody tr');
  await expect(code.filter({ hasText: 'loop_rec →' })).toContainText('取信箱里的下一封，放进 x0');
  await expect(code.filter({ hasText: 'call_last seller/1' })).toHaveCount(2);

  await slider.fill('5');
  await expect(status).toHaveText('一段一段地执行');
  await expect(here).toContainText('main 执行了');
  await expect(region('这一段里发生的事').getByRole('listitem').first()).toHaveText('启动 seller1');
  await expect(actor('seller1')).toContainText('信箱：{buy,<main>,ann,3}');
  await next.click();
  await next.click();
  await expect(page.locator('.ac-status span')).toHaveText('第 3 段，seller2 · 第 406 到 575 步');
  await expect(here).toContainText('次数用完了，它回到队伍最后，下次从函数开头接着执行。');
  await expect(actor('seller2')).toContainText('在排队 · 刚执行过');

  await slider.fill((await slider.getAttribute('max')) ?? '');
  await expect(status).toHaveText('五种做法的对照');
  await expect(here).toContainText('再加一个线程，全部做完从 805 步变成 437 步。');
  const pick = page.getByLabel('查看哪一种做法');
  await pick.focus();
  await page.keyboard.press('ArrowDown');
  await expect(pick).toHaveValue('message');
  await expect(region('谁在什么时候执行').locator('.ac-prints li code')).toHaveText(['{ann,3,ok}', '{bob,12,ok}', '{cid,3,sold}', '{dan,18,ok}', '{eve,5,ok}', '{fay,12,sold}']);
});

test('counting, collecting, an error, the challenge and messages', async ({ page }) => {
  await page.goto('/?lab=actors');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const editor = page.getByLabel('Erlang 代码', { exact: true });
  const apply = page.getByRole('button', { name: '编译并执行' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');

  // Counting lets the short answer out first.
  await angle.selectOption('ac-busy');
  await toEnd();
  await expect(row('最久一次排队几步')).toHaveText(['最久一次排队几步', '1030echo1', '1030echo1', '114echo1', '13echo1', '111echo1']);
  const prints = region('谁在什么时候执行').locator('.ac-prints li code');
  await expect(prints).toHaveText(['{sum,20100}', '{echo,hello}']);
  await page.getByLabel('查看哪一种做法').selectOption('count');
  await expect(prints).toHaveText(['{echo,hello}', '{sum,20100}']);

  // One shared heap stops everybody.
  await angle.selectOption('ac-heap');
  await toEnd();
  await expect(row('一次最多搬几个字')).toHaveText(['一次最多搬几个字', '40', '40', '40', '40', '123']);
  await expect(row('那一次停下几个 Actor')).toHaveText(['那一次停下几个 Actor', '1', '1', '1', '1', '4']);

  await angle.selectOption('ac-crash');
  await slider.fill('6');
  await expect(region('所有的 Actor').getByRole('listitem', { name: 'fun2', exact: true })).toContainText('原因：badarith。内存已经还掉。');

  // The challenge: one actor for all seats.
  await angle.selectOption('ac-tickets');
  await toEnd();
  await expect(row('全部做完要几步')).toHaveText(['全部做完要几步', '817', '811', '805', '437', '713']);
  await editor.fill((await editor.inputValue()).replace('false -> Back !', 'false -> Front !'));
  await expect(page.getByText('代码已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(row('全部做完要几步')).toHaveText(['全部做完要几步', '926', '921', '921', '613', '764']);

  await editor.fill('main() -> process_flag(priority, high).');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('这里 process_flag 的第一个参数只能写 trap_exit。');
});

test('actors on several machines: letters as bytes, the diagram, and a machine that fails', async ({ page }) => {
  await page.goto('/?lab=actors');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('ac-nodes');
  await slider.fill('9');
  await expect(page.locator('.ac-status span')).toHaveText('第 5 段，main · 第 281 到 501 步');
  await expect(region('这一段里发生的事').getByRole('listitem').first()).toHaveText('写信给 seller1：{buy,<main>,ann,3}，写成 35 个字节，走网络');
  const wires = region('写成字节').locator('details');
  await expect(wires).toHaveCount(6);
  await expect(wires.first().getByRole('listitem').nth(2)).toHaveText('119 3 98 117 121原子 buy');
  await expect(wires.nth(1).getByRole('listitem').first()).toBeHidden();
  await wires.nth(1).locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(wires.nth(1).getByRole('listitem').last()).toHaveText('97 12整数 12');
  await expect(region('机器 b@pc2').getByRole('listitem', { name: 'seller1', exact: true })).toContainText('正在执行');
  await expect(region('还在路上的').getByRole('listitem').first()).toContainText('main → seller1{buy,<main>,eve,5}还要 15 步');

  await toEnd();
  const row = (label: string) => region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) }).locator('td');
  await expect(row('写成几个字节')).toHaveText(['写成几个字节', '424', '424', '424', '424', '424']);
  await expect(page.getByRole('img', { name: /每个 Actor 一行/ })).toBeVisible();
  await expect(region('谁在什么时候执行').locator('.ac-mail tbody tr')).toHaveCount(16);

  await angle.selectOption('ac-down');
  await slider.fill('8');
  await expect(region('这一段里发生的事').getByRole('listitem')).toHaveText(['关掉了 b@pc2，上面的 1 个 Actor 全没了']);
  await expect(region('机器 b@pc2').getByRole('listitem', { name: 'work2', exact: true })).toContainText('跟着机器没了');
  await toEnd();
  await expect(region('谁在什么时候执行').locator('.ac-prints li code')).toHaveText(['{3,9,b@pc2}', '{4,b@pc2,noconnection}', '{4,16,c@pc3}', '{5,25,c@pc3}']);

  // The letter that takes the detour is first.
  await angle.selectOption('ac-order');
  await toEnd();
  await expect(region('谁在什么时候执行').locator('.ac-prints li code')).toHaveText(['third', 'first', 'second']);
});

test('time limits: an answer that comes too late, and asking twice', async ({ page }) => {
  await page.goto('/?lab=actors');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const angle = page.getByLabel('选择一个观察角度');
  const editor = page.getByLabel('Erlang 代码', { exact: true });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const actor = (name: string) => region('所有的 Actor').getByRole('listitem', { name, exact: true });
  const prints = region('谁在什么时候执行').locator('.ac-prints li code');
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('ac-late');
  await slider.fill('1');
  await expect(region('careless/2 的指令').locator('tbody tr').filter({ hasText: 'wait_timeout' })).toContainText('停下来等新的信，等到时间用完为止');
  await slider.fill('5');
  await expect(actor('main')).toContainText('最多再等');
  await slider.fill('7');
  await expect(region('这一段里发生的事').getByRole('listitem').first()).toHaveText('等了 201 步，没有等到，执行 after 后面的');
  await toEnd();
  await expect(prints).toHaveText(['{300,late}', '{5,90000}', '{260,late}', '{6,36}']);

  // Comparing the number is enough: with it, careless is careful too.
  await editor.fill((await editor.inputValue()).replace('receive {_, X} ->', 'receive {N, X} ->'));
  await page.getByRole('button', { name: '编译并执行' }).click();
  await toEnd();
  await expect(prints).toHaveText(['{300,late}', '{5,25}', '{260,late}', '{6,36}']);

  await angle.selectOption('ac-twice');
  await toEnd();
  await expect(prints).toHaveText(['{again,{add,5}}', '{done,{add,5}}', '{total,10}', '{again,{once,r1,5}}', '{done,{once,r1,5}}', '{total,15}']);
  const row = region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: '几次等到时间用完', exact: true }) }).locator('td');
  await expect(row).toHaveText(['几次等到时间用完', '2', '2', '2', '2', '2']);
});

test('links, exit signals and supervisors: the tree, a restart, and giving up', async ({ page }) => {
  await page.goto('/?lab=actors');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const angle = page.getByLabel('选择一个观察角度');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const actor = (name: string) => region('所有的 Actor').getByRole('listitem', { name, exact: true });
  const events = region('这一段里发生的事').getByRole('listitem');
  const prints = region('谁在什么时候执行').locator('.ac-prints li code');
  const tree = region('谁启动了谁，谁和谁连着');
  const toEnd = async () => slider.fill((await slider.getAttribute('max')) ?? '');

  await angle.selectOption('ac-link');
  await slider.fill('10');
  await expect(events.filter({ hasText: '退出信号给 reader1' })).toContainText('轮到它的时候，它就跟着停下');
  await expect(actor('divider1')).toContainText('badarith');
  await slider.fill('12');
  await expect(events.first()).toContainText('收到 divider1 的退出信号');
  await expect(events.filter({ hasText: '退出信号给 main' })).toContainText('在它那里变成一封信');
  await expect(tree).toContainText('reader1停下了：badarith');
  await toEnd();
  await expect(prints).toHaveText(['{3,20}', '{line,badarith}', 'still_here']);

  await angle.selectOption('ac-super');
  await slider.fill('17');
  await expect(events.filter({ hasText: '启动 seller3' })).toContainText('和它连在一起');
  await expect(events.filter({ hasText: '起名叫' })).toHaveText('给 seller3 起名叫 front');
  await expect(actor('seller3')).toContainText('名字：front');
  await expect(actor('seller1')).toContainText('以前的名字：front');
  await expect(tree).toContainText('seller3 · front在排队');
  await toEnd();
  await expect(prints).toHaveText(['{ann,3,16}', '{again,front}', '{bob,gold,no_answer}', '{cid,3,16}', '{dan,3,sold}']);

  // Two levels that restart once each; without any restart the first error goes straight up.
  await angle.selectOption('ac-tree');
  await toEnd();
  await expect(prints).toHaveCount(11);
  await expect(prints.last()).toHaveText('undefined');
  const total = region('五种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name: '一共启动过几个 Actor', exact: true }) }).locator('td');
  await expect(total).toHaveText(['一共启动过几个 Actor', '11', '11', '11', '11', '11']);
  const editor = page.getByLabel('Erlang 代码', { exact: true });
  await editor.fill((await editor.inputValue()).replace('watch(Name, start(Specs), Up, 1)', 'watch(Name, start(Specs), Up, 0)'));
  await page.getByRole('button', { name: '编译并执行' }).click();
  await toEnd();
  await expect(prints).toHaveText(['{start,top}', '{start,shop}', '{gives_up,shop}', '{gives_up,top}', '{top,shutdown}', 'undefined']);
});

test('lab 70 fits a phone, sits after lab 69 on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=actors');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ac-tickets', 'ac-seats', 'ac-crash', 'ac-nodes', 'ac-down', 'ac-super', 'ac-tree']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 70 Actor 与信箱' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 70 Actor 与信箱')).toBe(names.findIndex((name) => name.startsWith('打开实验 69 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=actors/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 35 讲');
  await expect(source).toContainText('下面几页文档都没有打开');
  await expect(source.getByRole('link', { name: /Supervisor Behaviour/ })).toHaveAttribute('href', 'https://www.erlang.org/doc/system/sup_princ.html');
  await expect(source.getByRole('link', { name: /links, monitors and signals/ })).toHaveAttribute('href', 'https://www.erlang.org/doc/system/ref_man_processes.html');
  await expect(source.getByRole('link', { name: /Efficiency Guide/ })).toHaveAttribute('href', 'https://www.erlang.org/doc/system/eff_guide_processes.html');
});
