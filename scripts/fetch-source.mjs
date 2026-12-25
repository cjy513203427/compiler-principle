import { mkdir, readFile, writeFile, open, unlink } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// This helper is deliberately single-page and opt-in. The app never imports it.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cache = resolve(root, '.cache', 'sources');
const files = {
  '01': '01 编译的全过程都悄悄做了哪些事情？.md',
  '02': '02 词法分析：用两种方式构造有限自动机.md',
  '03': '03 语法分析：两个基本功和两种算法思路.md',
  '04': '04 语义分析：让程序符合语义规则.md',
  '05': '05 运行时机制：程序如何运行，你有发言权.md',
  '06': '06 中间代码：不是只有一副面孔.md',
  '07': '07 代码优化：跟编译器做朋友，让你的代码飞起来.md',
  '08': '08 代码生成：如何实现机器相关的优化？.md',
  '09': '09 Java编译器（一）：手写的编译器有什么优势？.md',
  10: '10 Java编译器（二）：语法分析之后，还要做些什么？.md',
  11: '11 Java编译器（三）：属性分析和数据流分析.md',
  12: '12 Java编译器（四）：去除语法糖和生成字节码.md',
  13: '13 Java JIT编译器（一）：动手修改Graal编译器.md',
  14: '14 Java JIT编译器（二）：Sea of Nodes为何如此强大？.md',
  15: '15 Java JIT编译器（三）：探究内联和逃逸分析的算法原理.md',
  16: '16 Java JIT编译器（四）：Graal的后端是如何工作的？.md',
  17: '17 Python编译器（一）：如何用工具生成编译器？.md',
  18: '18 Python编译器（二）：从AST到字节码.md',
  19: '19 Python编译器（三）：运行时机制.md',
  20: '20 JavaScript编译器（一）：V8的解析和编译过程.md',
  21: '21 JavaScript编译器（二）：V8的解释器和优化编译器.md',
  22: '22 Julia编译器（一）：如何让动态语言性能很高？.md',
  23: '23 Julia编译器（二）：如何利用LLVM的优化和后端功能？.md',
  24: '24 Go语言编译器：把它当作教科书吧.md',
  25: '25 MySQL编译器（一）：解析一条SQL语句的执行过程.md',
  26: '26 MySQL编译器（二）：编译技术如何帮你提升数据库性能？.md',
  27: '27 课前导读：学习现代语言设计的正确姿势.md',
  28: '28 前端总结：语言设计也有人机工程学.md',
  29: '29 中端总结：不遗余力地进行代码优化.md',
  30: '30 后端总结：充分发挥硬件的能力.md',
  31: '31 运行时（一）：从0到语言级的虚拟化.md',
  32: '32 运行时（二）：垃圾收集与语言的特性有关吗？.md',
  33: '33 并发中的编译技术（一）：如何从语言层面支持线程？.md',
  34: '34 并发中的编译技术（二）：如何从语言层面支持协程？.md',
  35: '35 并发中的编译技术（三）：Erlang语言厉害在哪里？.md',
  36: '36 高级特性（一）：揭秘元编程的实现机制.md',
  37: '37 高级特性（二）：揭秘泛型编程的实现机制.md',
  38: '38 综合实现（一）：如何实现面向对象编程？.md',
  39: '39 综合实现（二）：如何实现函数式编程？.md',
  40: '40 成果检验：方舟编译器的优势在哪里？.md',
};
const args = process.argv.slice(2);
const index = args.indexOf('--chapter');
const chapter = index >= 0 ? args[index + 1] : undefined;
if (!chapter || !files[chapter]) {
  console.log(
    '用法：npm run sources:fetch -- --chapter 02 [--refresh]\n一次只读取一个已选章节：01、02、03、04、05、06、07、08、09、10、11、12、13、14、15、16、17、18、19、20、21、22、23、24、25、26、27、28、29、30、31、32、33、34、35、36、37、38、39、40。默认优先使用缓存。',
  );
  process.exit(chapter ? 1 : 0);
}
await mkdir(cache, { recursive: true });
const output = resolve(cache, `${chapter}.html`);
if (!args.includes('--refresh')) {
  try {
    await readFile(output);
    console.log(`使用本地缓存：${output}`);
    process.exit(0);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const lockPath = resolve(cache, 'request.lock');
let lock;
try {
  lock = await open(lockPath, 'wx');
} catch (error) {
  if (error.code === 'EEXIST') {
    console.error(
      '已有资料请求正在进行。请等待；若进程意外退出，请确认后删除 .cache/sources/request.lock。',
    );
    process.exit(1);
  }
  throw error;
}
const statePath = resolve(cache, 'request-state.json');
let state = { nextAllowedAt: 0, failures: 0 };
try {
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
    if (
      !Number.isFinite(state.nextAllowedAt) ||
      state.nextAllowedAt < 0 ||
      !Number.isInteger(state.failures) ||
      state.failures < 0
    ) {
      throw new Error('Invalid rate-limit state');
    }
  } catch (error) {
    if (error.code !== 'ENOENT')
      throw new Error('限流状态文件损坏；为避免重复请求，已停止。请手动检查缓存。');
  }
  const wait = Math.max(0, state.nextAllowedAt - Date.now());
  if (wait > 15000)
    throw new Error(
      `来源站点仍在冷却中，请在 ${new Date(state.nextAllowedAt).toISOString()} 之后手动重试。`,
    );
  if (wait) {
    console.log(`遵守请求间隔，等待 ${Math.ceil(wait / 1000)} 秒。`);
    await new Promise((resolveWait) => setTimeout(resolveWait, wait));
  }
  // Persist before sending. A killed process must not cause an immediate re-request.
  state.nextAllowedAt = Date.now() + 15000;
  await writeFile(statePath, JSON.stringify(state, null, 2));
  const url = `https://learn.lianglianglee.com/专栏/编译原理实战课/${encodeURIComponent(files[chapter])}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'CompilerNotebook/0.1 (manual single-page reference; local cache)',
      Accept: 'text/html',
    },
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
  if (!response.ok) {
    state.failures++;
    const retry = response.headers.get('retry-after');
    const retryMs = retry
      ? /^\d+$/.test(retry)
        ? Number(retry) * 1000
        : Math.max(0, Date.parse(retry) - Date.now())
      : 0;
    const delay =
      response.status === 403
        ? 3600000
        : response.status === 429
          ? 900000
          : Math.min(3600000, 30000 * 2 ** Math.min(state.failures, 6));
    state.nextAllowedAt = Date.now() + Math.max(delay, Number.isFinite(retryMs) ? retryMs : 0);
    await writeFile(statePath, JSON.stringify(state, null, 2));
    throw new Error(
      `HTTP ${response.status}，已停止，不自动重试。冷却至 ${new Date(state.nextAllowedAt).toISOString()}。`,
    );
  }
  const body = await response.text();
  if (!response.headers.get('content-type')?.includes('text/html') || body.length < 500)
    throw new Error('响应不是预期的文章 HTML，未保存。请手动检查来源。');
  await writeFile(output, body, 'utf8');
  await writeFile(
    resolve(cache, `${chapter}.json`),
    JSON.stringify({ url, cachedAt: new Date().toISOString(), status: response.status }, null, 2),
  );
  state.failures = 0;
  state.nextAllowedAt = Date.now() + 15000;
  await writeFile(statePath, JSON.stringify(state, null, 2));
  console.log(`已缓存单个章节：${output}。缓存仅供本地参考，不参与构建。`);
} catch (error) {
  // Also back off for timeouts, redirects, malformed responses and network errors.
  if (state.nextAllowedAt <= Date.now() + 15000) {
    state.failures++;
    state.nextAllowedAt = Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(state.failures, 6));
    await writeFile(statePath, JSON.stringify(state, null, 2));
  }
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await lock.close();
  await unlink(lockPath);
}
