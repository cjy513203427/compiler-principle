import { expect, test } from '@playwright/test';

test('linking: bytes, relocations, names, addresses and a run of the first example', async ({ page }) => {
  await page.goto('/?lab=linking');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('写 call print 的时候并不知道 print 在哪里');
  const preset = page.getByLabel('选择一个观察角度');
  await expect(preset).toHaveValue('lk-hello');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.lk-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  /** Goes forward until the message of the step contains the text. */
  const walk = async (text: string) => { for (let guard = 0; guard < 80 && !(await here.textContent())!.includes(text); guard++) await next.click(); await expect(here).toContainText(text); };

  await expect(status).toHaveText('第一步：汇编，每个文件变成机器码');
  await walk('“call print”用到 print');
  const call = region('main.o 的内容').locator('tr', { hasText: 'call print' });
  await expect(call).toHaveText('16e8 00 00 00 00 call print');
  await expect(call.locator('mark.open')).toHaveText('00 00 00 00');
  await expect(region('main.o 的重定位表').locator('tr.now')).toHaveText('.text + 17R_X86_64_PLT32print - 4');
  await walk('main.o 完成了');
  await expect(region('main.o 的符号表').locator('tbody tr')).toHaveText(['main.text + 0所有文件', 'hello.rodata + 0只有这个文件', 'count.bss + 0只有这个文件', 'print没有定义要别的文件给出']);
  await walk('把它取出来');
  await expect(status).toHaveText('第二步：链接，找齐所有名字');
  await expect(region('命令行上的文件').locator('.lk-missing')).toHaveText('还缺的名字 _exitstrlenwrite');
  await walk('没有人要');
  await expect(region('命令行上的文件').locator('tr', { hasText: 'abs.o' })).toContainText('不放');
  await walk('把每个文件的 .bss 段接在一起');
  await expect(status).toHaveText('第三步：链接，给每一段定地址');
  await walk('等着填 print - 4');
  await expect(status).toHaveText('第四步：链接，把空着的地方填上');
  await expect(call.locator('mark.filled')).toHaveText('14 00 00 00');
  await walk('main 还没有出现');
  await expect(status).toHaveText('第五步：系统建立进程');
  await expect(region('进程的内存').locator('tbody tr')).toHaveCount(4);
  await expect(region('栈上的内容').locator('tr.now')).toHaveText(/%rsp\s*0x2参数个数 argc$/);
  await walk('执行 print');
  await expect(status).toHaveText('第六步：执行');
  await expect(region('栈上的内容').locator('tr.now')).toContainText('返回到 print');
  await expect(region('寄存器里的值').locator('.now').first()).toHaveText('%rip0x40106b');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(status).toHaveText('第七步：回头看');
  await expect(here).toContainText('退出码是 2');
  await expect(region('输出').locator('pre')).toHaveText('hello world');
  await expect(region('每个文件占了多少').locator('tbody tr').last()).toHaveText('合计13297');
});

test('linking: names that are missing or given twice, and programs that are killed', async ({ page }) => {
  await page.goto('/?lab=linking');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.lk-view [role="status"]');
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  const last = async (id: string, back = 0) => { await preset.selectOption(id); await slider.focus(); await page.keyboard.press('End'); for (let step = 0; step < back; step++) await page.keyboard.press('ArrowLeft'); };
  await last('lk-order', 1);
  await expect(status).toHaveClass(/failed/);
  await expect(here).toContainText('undefined reference。其实 libm.a(square.o) 里有 square');
  await last('lk-twice', 1);
  await expect(here).toContainText('multiple definition');
  await expect(page.locator('.lk-code tr.now')).toHaveCount(2);
  await last('lk-twice');
  await expect(here).toContainText('链接没有成功');
  await expect(page.getByRole('region', { name: '输出', exact: true })).toHaveCount(0);
  await last('lk-bare');
  await expect(here).toContainText('要执行的地址 0x1 没有分给这个程序');
  await last('lk-readonly');
  await expect(here).toContainText('要写的地址 0x402000 在只读的页里');
});

test('linking: an edited file, wrong input and the exercise', async ({ page }) => {
  await page.goto('/?lab=linking');
  const editor = page.getByLabel('要链接的汇编文件', { exact: true });
  const run = page.getByRole('button', { name: '汇编、链接并执行' });
  const here = page.getByRole('region', { name: '观察这一步', exact: true });
  await editor.fill('.globl _start\n_start:\n  mov (%rsp), %edi\n  mov $60, %eax\n  syscall\n%% run a b c');
  await run.click();
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('退出码是 4');
  await editor.fill('mov %eax, %rbx');
  await run.click();
  await expect(page.getByText('mov 的两个操作数大小不一样。').first()).toBeVisible();
  await page.getByLabel('选择一个观察角度').selectOption('lk-twice');
  await editor.fill((await editor.inputValue()).replace('.globl area, half', '.globl area'));
  await run.click();
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('End');
  await expect(here).toContainText('退出码是 200');
});

test('linking: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=linking');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'main 之前的几行：crt0' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '和原书不同的两处' })).toBeVisible();
  await page.goto('/en/?lab=linking');
  await expect(page.getByRole('region', { name: 'What is in crt0.o', exact: true })).toBeVisible();
  await page.goto('/de/?lab=linking');
  await expect(page.getByRole('region', { name: 'Inhalt von crt0.o', exact: true })).toBeVisible();
});

test('lab 83 fits a phone, has its place on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=linking');
  await expect(page.getByText('这里的文件怎么写？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['lk-hello', 'lk-foo', 'lk-twice']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += 4) {
      await slider.fill(String(Math.min(step + 3, last)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const name = '打开实验 83 从汇编到进程：汇编、链接和启动';
  const button = route.getByRole('button', { name });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf(name)).toBe(names.findIndex((item) => item.startsWith('打开实验 31 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=linking/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-26 单页读取原书第 1 讲和第 31 讲');
  await expect(source.locator('a[href*="lld.llvm.org"]')).toBeVisible();
});
