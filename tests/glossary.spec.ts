import { expect, test } from '@playwright/test';

test('the glossary filters terms and opens the lab reading that explains them', async ({ page }) => {
  await page.goto('/?lab=glossary');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('遇到生词');
  await expect(page).toHaveTitle(/术语表/);
  // The site toast is also a status region; the count lives next to the search box.
  const status = page.locator('.glossary-search').getByRole('status');
  await expect(status).toContainText('按实验顺序排列');
  const search = page.getByLabel('搜索术语');
  await search.focus();
  await page.keyboard.type('栈帧');
  await expect(status).toContainText('找到');
  const group = page.getByRole('region', { name: /实验 16/ });
  await expect(group.locator('dt', { hasText: '栈帧' })).toContainText('Stack frame');
  await expect(page.getByRole('region', { name: /实验 01/ })).toHaveCount(0);
  await group.getByRole('button', { name: '打开实验 16「函数与调用栈」的原理笔记' }).click();
  await expect(page).toHaveURL(/lab=functions/);
  await expect(page.locator('.lesson-tabs').getByRole('button', { name: '原理笔记', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('一步一步读懂')).toContainText('栈帧');
});

test('an unmatched search says so, and the lab hint leads to the glossary', async ({ page }) => {
  await page.goto('/?lab=glossary');
  await page.getByLabel('搜索术语').fill('不存在的词语');
  await expect(page.getByText('没有找到匹配的术语')).toBeVisible();
  await page.getByLabel('搜索术语').fill('');
  await expect(page.locator('.glossary-search').getByRole('status')).toContainText('按实验顺序排列');
  await page.goto('/?lab=cfg');
  await page.locator('.lesson-start').getByRole('button', { name: '术语表', exact: true }).click();
  await expect(page).toHaveURL(/\?lab=glossary$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('遇到生词');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
