import { expect, test } from '@playwright/test';

test('SQL query: names, conditions, the plan, running row by row and the four ways compared', async ({ page }) => {
  await page.goto('/?lab=sqlquery');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('SQL 只说要什么数据，不说怎样去找');
  await expect(page.getByLabel('选择一个观察角度')).toHaveValue('sq-join');
  const next = page.getByRole('button', { name: '下一步', exact: true });
  const status = page.locator('.sq-status strong');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const here = region('观察这一步');

  await expect(status).toHaveText('语法分析');
  await expect(region('语法树').locator('li').first()).toBeVisible();
  await next.click();
  await expect(status).toHaveText('查名字');
  await expect(region('名字指的是什么').locator('tbody tr').filter({ hasText: 'first_name' })).toContainText('employees.first_name');

  await next.click();
  await expect(status).toHaveText('化简条件');
  await expect(region('这一步改了哪些条件').locator('.fresh')).toHaveText(['+employees.emp_no = dept_emp.emp_no', '+dept_emp.dept_no = departments.dept_no', "+departments.dept_name = 'Sales'"]);

  await next.click();
  await expect(status).toHaveText('选次序');
  await expect(region('统计信息').locator('tbody tr').nth(1).locator('.indexed')).toHaveText(['emp_no 14', 'dept_no 5']);
  await expect(region('每种组合的最好办法').locator('.chosen code').first()).toHaveText('departments');

  await slider.fill('6');
  await expect(status).toHaveText('执行计划');
  await expect(here).toContainText('departments → dept_emp → employees，估计的代价是 28.4。');
  await expect(region('执行计划').locator('tbody tr').nth(1)).toHaveText('dept_emp用索引查 dept_emp.dept_no = departments.dept_no—3.2415.6');

  await slider.fill('14');
  await expect(status).toHaveText('一行一行地执行');
  await expect(here).toContainText("employees 给出第 10 行：10, 'Jan'。");
  await expect(region('每张表现在给出的行').locator('[aria-current=step]')).toContainText('employees');

  const last = Number(await slider.getAttribute('max'));
  await slider.fill(String(last - 1));
  await expect(status).toHaveText('编译成循环');
  await expect(region('编译出来的程序').locator('li').filter({ hasText: "if t1 <> 'Sales'" })).toHaveText("if t1 <> 'Sales' goto L1× 5");

  await slider.fill(String(last));
  await expect(status).toHaveText('四种做法的对照');
  const row = (name: string) => region('四种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name, exact: true }) }).locator('td, th');
  await expect(row('代价')).toHaveText(['代价', '1358', '318', '34', '34']);
  await expect(row('执行几条指令')).toHaveText(['执行几条指令', '—', '—', '—', '60']);
  await expect(region('查询的结果').locator('tbody tr')).toHaveCount(4);
});

test('SQL query: the presets answer their questions, and the challenge works', async ({ page }) => {
  await page.goto('/?lab=sqlquery');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  const preset = page.getByLabel('选择一个观察角度');
  const status = page.locator('.sq-status strong');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const toEnd = async () => { await slider.fill(String(await slider.getAttribute('max'))); await expect(status).toHaveText('四种做法的对照'); };
  const row = (name: string) => region('四种做法的对照').locator('tbody tr').filter({ has: page.getByRole('cell', { name, exact: true }) }).locator('td, th');

  await preset.selectOption('sq-scope');
  await slider.fill('2');
  await expect(status).toHaveText('查名字');
  await expect(region('名字指的是什么').locator('mark.outer')).toHaveText('dept_name');
  await expect(region('名字指的是什么').locator('tbody tr').nth(1)).toContainText('select #2 → select #1');
  await toEnd();
  await expect(row('子查询执行几次')).toHaveText(['子查询执行几次', '5', '5', '5', '5']);

  await preset.selectOption('sq-never');
  await toEnd();
  await expect(row('代价')).toHaveText(['代价', '7', '0', '0', '0']);
  await preset.selectOption('sq-notin');
  await toEnd();
  await expect(region('查询的结果')).toContainText('一行也没有。');

  await preset.selectOption('sq-implied');
  await toEnd();
  await expect(row('查索引和哈希表').nth(3)).toHaveText('6');

  await preset.selectOption('sq-skew');
  await toEnd();
  await expect(row('代价').nth(3)).toHaveText('69');
  const editor = page.getByRole('textbox', { name: 'SQL 语句' });
  const apply = page.getByRole('button', { name: '编译并执行', exact: true });
  await editor.fill((await editor.inputValue()).replace("city = 'Bonn'", "city = 'Kiel'"));
  await expect(page.getByText('语句已修改。重新执行后更新右侧结果。')).toBeVisible();
  await apply.click();
  await toEnd();
  await expect(row('代价').nth(3)).toHaveText('5');

  await editor.fill('create table t (a int);\nselect b from t;');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('没有叫 b 的列。');
});

test('lab 73 fits a phone, sits after specialization on the route and says where its material comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lab=sqlquery');
  const slider = page.getByRole('slider', { name: '当前步骤' });
  for (const id of ['sq-join', 'sq-scope', 'sq-group']) {
    await page.getByLabel('选择一个观察角度').selectOption(id);
    const last = Number(await slider.getAttribute('max'));
    for (let step = 0; step <= last; step++) {
      await slider.fill(String(step));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} ${step}`).toBe(true);
    }
  }

  await page.goto('/');
  const route = page.getByLabel('建议学习路线');
  const button = route.getByRole('button', { name: '打开实验 73 编译一条 SQL 查询' });
  await expect(button).toBeVisible();
  const names = await route.getByRole('button', { name: /^打开实验/ }).evaluateAll((buttons) => buttons.map((item) => item.getAttribute('aria-label') ?? ''));
  expect(names.indexOf('打开实验 73 编译一条 SQL 查询')).toBe(names.findIndex((name) => name.startsWith('打开实验 67 ')) + 1);
  await button.click();
  await expect(page).toHaveURL(/lab=sqlquery/);
  await page.getByRole('button', { name: '原理笔记', exact: true }).click();
  const source = page.locator('.reading-source');
  await expect(source).toContainText('2026-12-24 单页读取原书第 25 讲和第 26 讲');
  await expect(source.locator('a[href*="where-optimization"]')).toBeVisible();
});
