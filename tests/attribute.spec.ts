import { expect, test } from '@playwright/test';

test('attribute lab annotates the book example and compares three evaluation orders', async ({ page }) => {
  await page.goto('/?lab=attribute');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('照着文法');
  await expect(page.getByLabel('属性文法与输入')).toHaveValue(/add1\.value = add2\.value \+ mul\.value/);
  await expect(page.locator('.attr-class')).toContainText('S 属性文法');
  await expect(page.getByRole('radio', { name: '按依赖图（拓扑排序）' })).toBeChecked();
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.locator('.step-explanation')).toContainText('带标注的语法树');
  await expect(page.locator('.attr-tree .attr-chip.value')).toHaveCount(8);
  await expect(page.locator('.attr-tree > li > .attr-row .attr-chip')).toContainText('= 17');
  const compare = page.getByLabel('三种顺序的对照');
  await expect(compare.locator('tbody tr')).toHaveCount(3);
  await expect(compare.locator('tbody tr').nth(2)).toContainText('完全一致');
  // Arrow keys move between the evaluation orders, and the replay starts again.
  await page.getByRole('radio', { name: '按依赖图（拓扑排序）' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: '一遍深度优先（递归下降的顺序）' })).toBeChecked();
  await expect(page.getByLabel('这一步', { exact: true }).locator('.g-card-head strong')).toHaveText('准备');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('an L-attributed grammar loses inherited values on reduce, and the order is shared', async ({ page }) => {
  await page.goto('/?lab=attribute');
  await page.getByLabel('选择一个观察角度').selectOption('attr-decl');
  await expect(page.locator('.attr-class')).toContainText('L 属性文法');
  await page.getByRole('radio', { name: '规约时（LR 解析的同时）' }).check();
  await page.getByRole('button', { name: '看最终结果' }).click();
  await expect(page.locator('.attr-tree .attr-chip.waiting')).toHaveCount(5);
  // After the parse, every node is built, so none is drawn faded.
  await expect(page.locator('.attr-tree .attr-row.unbuilt')).toHaveCount(0);
  await expect(page.getByLabel('三种顺序的对照').locator('tr.current')).toContainText('5 个不同');
  // Walk back to the reduction that computes list.type too late.
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const message = page.locator('.step-explanation p');
  for (let step = Number(await slider.getAttribute('max')); step > 0; step--) {
    await slider.fill(String(step));
    if ((await message.textContent())?.includes('来晚了')) break;
  }
  await expect(message).toContainText('规约 decl → type list ;');
  await expect(page.locator('.attr-records li.value').filter({ hasText: '来晚了' })).toContainText('list「a , b , c」.type');
  await expect(page.getByLabel('值栈')).toBeVisible();
  await page.getByRole('button', { name: '分享实验', exact: false }).click();
  expect(new URL(page.url()).searchParams.get('order')).toBe('reduce');
  await page.reload();
  await expect(page.getByRole('radio', { name: '规约时（LR 解析的同时）' })).toBeChecked();
  await expect(page.getByLabel('属性文法与输入')).toHaveValue(/list2\.type = list1\.type/);
});

test('cycles, missing rules and bad rules are reported', async ({ page }) => {
  await page.goto('/?lab=attribute');
  await page.getByLabel('选择一个观察角度').selectOption('attr-cycle');
  await page.getByRole('button', { name: '看最终结果' }).click();
  const slider = page.getByRole('slider', { name: '当前步骤' });
  await slider.fill('1');
  await expect(page.locator('.step-explanation p')).toContainText('依赖图里有环');
  await expect(page.locator('.g-card .g-error')).toContainText('a「7」.i → a「7」.s → a「7」.i');
  await page.getByLabel('选择一个观察角度').selectOption('attr-missing');
  await expect(page.locator('.g-warning')).toContainText('mul → primary 没有给 mul.value 赋值');
  await page.getByLabel('属性文法与输入').fill('s -> Num [ s.v = Num.str + ]\n%%\n1');
  await page.getByRole('button', { name: '计算属性' }).click();
  await expect(page.locator('.diagnostic')).toContainText('这里应该是一个值');
});
