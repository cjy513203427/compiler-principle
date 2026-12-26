import { expect, test } from '@playwright/test';

test('ownership: a drop that asks its flag', async ({ page }) => {
  await page.goto('/?lab=ownership');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('编译器怎样知道该在哪里释放，而且正好一次？');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('ow-flag');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.ow-view [role="status"]');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');
  const code = page.locator('.ow-code li');
  const rows = region('哪些变量里有值').locator('tbody tr');

  // What the compiler adds is there from the start.
  await expect(code).toHaveCount(16);
  await expect(code.nth(7)).toHaveText('8}drop(f)');
  await expect(code.nth(15).locator('ins')).toHaveText(['if tmp_live { drop(tmp) }', 'drop(log)']);
  await expect(region('每一处丢弃怎样决定').locator('tbody tr')).toHaveText(['8f一定有值：直接丢弃drop(f)', '16tmp说不准：运行时看标志if tmp_live { drop(tmp) }', '16log一定有值：直接丢弃drop(log)']);
  await slider.fill('11');
  await expect(status).toContainText('第 16 行');
  await expect(status).toContainText('看标志，跳过');
  await expect(here).toContainText('tmp 的标志是 false');
  await expect(rows).toHaveText(['logFile有值有值–', 'tmpFile说不准移走了false']);
  await expect(page.locator('.ow-code li.now')).toHaveText(/^16/);
  await expect(page.locator('.ow-mir section.now')).toContainText('if tmp_live { drop(tmp) }');

  await slider.focus();
  await page.keyboard.press('End');
  await expect(page.locator('.ow-output')).toHaveText('send tmp\nclose tmp\ndone\nclose log');
  await expect(page.locator('.ow-verdicts section')).toHaveText(['Rust 接受每个值都有交代。', 'Rattle 接受每个值都有交代。']);

  // The challenge: dropping it on the other way makes the flag needless.
  const editor = page.getByLabel('要检查的 Rust 程序', { exact: true });
  await editor.fill((await editor.inputValue()).replace('send(tmp);\n    }', 'send(tmp);\n    } else {\n        drop(tmp);\n    }'));
  await page.getByRole('button', { name: '检查并运行' }).click();
  await expect(code.nth(17).locator('s')).toHaveText('drop(tmp)');
  await expect(code.nth(17).locator('ins')).toHaveText('drop(log)');
  await expect(region('每一处丢弃怎样决定').locator('dl')).toContainText('用到的标志0');
});

test('ownership: what each language refuses', async ({ page }) => {
  await page.goto('/?lab=ownership');
  const preset = page.getByLabel('选择一个观察角度');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const status = page.locator('.ow-view [role="status"]');
  const verdicts = page.locator('.ow-verdicts section');
  const end = async (id: string) => { await preset.selectOption(id); await slider.focus(); await page.keyboard.press('End'); };

  await end('ow-moved');
  await expect(status).toHaveClass(/failed/);
  await expect(status).toContainText('编译出错');
  await expect(verdicts.first()).toContainText('第 14 行 tmp 可能已经移走了，这里不能再用。在第 12 行移走。');
  await expect(verdicts.first().locator('code')).toHaveText('E0382');
  await expect(page.locator('.ow-code ins')).toHaveCount(0);
  await end('ow-ticket');
  await expect(verdicts.nth(0)).toContainText('Rust 接受');
  await expect(verdicts.nth(1)).toContainText('Rattle 不接受');
  await expect(verdicts.nth(1)).toContainText('第 10 行 true');
  await expect(page.getByLabel('每个 struct 离开作用域时').locator('tbody tr')).toHaveText('Booking没有事要做不允许，必须用掉');
  await end('ow-settled');
  await expect(page.locator('.ow-verdicts .bad')).toHaveCount(0);
  await end('ow-guard');
  await expect(verdicts.first().locator('code')).toHaveText(['E0509', 'E0507']);
  await end('ow-exit');
  await expect(page.locator('.ow-output')).toHaveText('close a\nclose b\nback');
});

test('ownership: wrong input and endless programs', async ({ page }) => {
  await page.goto('/?lab=ownership');
  const editor = page.getByLabel('要检查的 Rust 程序', { exact: true });
  const run = page.getByRole('button', { name: '检查并运行' });
  await editor.fill('fn main() {\n    let x = y;\n}\n');
  await run.click();
  await expect(page.getByText('没有叫 y 的变量').first()).toBeVisible();
  await editor.fill('fn main() {\n    loop {}\n}\n');
  await run.click();
  await page.getByRole('slider', { name: '当前步骤' }).focus();
  await page.keyboard.press('End');
  await expect(page.locator('.ow-view [role="status"]')).toContainText('停在这里');
});

test('ownership: the notes and other languages', async ({ page }) => {
  await page.goto('/?lab=ownership');
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rattle：没有 Drop，就得用掉' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '怎样知道算得对' })).toBeVisible();
  await page.goto('/en/?lab=ownership');
  await expect(page.getByRole('region', { name: 'How each drop is decided', exact: true })).toBeVisible();
  await page.goto('/de/?lab=ownership');
  await expect(page.getByRole('region', { name: 'Wie über jeden Drop entschieden wird', exact: true })).toBeVisible();
});

test('lab 88 fits a phone, starts a route of its own and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=ownership');
  await expect(page.getByText('这里能写哪些 Rust？')).toBeVisible();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['ow-order', 'ow-exit', 'ow-guard']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step += step < last && step + 3 > last ? last - step : 3) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.locator('.study-route').filter({ hasText: 'Rust 与 Rattle：编译时作保证' });
  const button = route.getByRole('button', { name: '打开实验 88 谁来丢弃：Rust 和 Rattle 的所有权' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page).toHaveURL(/lab=ownership/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('没有讲所有权');
  await expect(source.locator('a[href*="anthropics/rattle"]')).toBeVisible();
});
