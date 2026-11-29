import type { Lesson } from './lessons';
import { T } from '../i18n';

export const CALL_STACK_REFERENCE = 'https://www.cs.cornell.edu/courses/cs3410/2026sp/notes/asm-call.html';
export const CALL_FRAMES_REFERENCE = 'https://github.com/munificent/craftinginterpreters/blob/master/book/calls-and-functions.md';
export const functionsLesson: Lesson = {
  id: 'functions', number: '16', title: T('函数与调用栈'), english: 'Functions & call stack',
  question: T('递归再进一次，旧的局部变量放在哪里？'),
  intro: T('前面的程序都只有一段代码，这里加入函数：给一段代码起名字，传入参数调用它，再用 return 交回结果。单步跟随每次调用和返回，看每次调用怎样各占一层栈帧、保存自己的局部变量，递归时旧的值又放在哪里。'),
  chapter: '06', minutes: 22, icon: '↳', color: 'green',
  walkthrough: [
    { title: T('函数：给一段代码起个名字，换着输入反复用'), body: T('前面实验里的程序从头到尾只有一段代码。函数（Function）给一段代码起个名字，需要时就“调用”它，每次还可以给不同的输入。定义函数时写在括号里的变量叫形参（Parameter）；调用时实际传进去的值叫实参（Argument）。函数用 return 把结果交回调用它的地方，这个结果叫返回值。下面的 square 被调用了两次：第一次 n 是 5，第二次 n 是 6。'), example: 'int square(int n) {\n  return n * n;\n}\nprint(square(5));   // 25\nprint(square(6));   // 36', exampleLanguage: 'c' },
    { title: T('先区分两个栈'), body: T('实验 06 的操作数栈暂存一次表达式的中间值。函数调用还需要记住：谁正在执行、它的局部变量是什么、结束后回到哪里。函数里还能再调用函数，所以这些信息要一层层叠起来：每次调用占一层，叫栈帧（Stack frame）；整摞叫调用栈（Call stack）。它和实验 06 的那摞盘子一样后进先出：最后开始的调用最先结束。本实验给每个栈帧再配一个独立的操作数栈。') },
    { title: T('先登记签名，再检查函数体'), body: T('函数的签名（Signature）就像它的名片：返回类型、函数名和每个形参的类型。编译器先收集全部签名，因此函数可以相互调用；随后检查参数数量、类型和返回值。函数体里的名字只在这个函数自己的作用域里查找，不能读取调用者或顶层的局部变量。'), example: 'int add(int a, int b) {\n  return a + b;\n}\nprint(add(3, 4));', exampleLanguage: 'c' },
    { title: T('实参求值属于调用者'), body: T('本实验明确规定从左到右、各求值一次，再把得到的 int / bool 值交给新帧里对应的形参。参数是值的副本：函数里修改形参，不会改变调用者的变量。这个求值顺序是教学语言的约定，不能据此推断 C 的实参求值顺序。') },
    { title: T('CALL 保存继续执行的位置'), body: T('每个函数编译成自己的一段字节码，指令大多和实验 06 一样；不同的是运算统一写成 BINARY 加运算符（比如 BINARY *），调用写成 CALL fact / 1（调用 fact，从栈顶取 1 个实参），DROP 丢掉用不上的返回值。调用者暂停在 CALL 后的下一条字节码。新帧保存返回位置，拥有独立局部变量表，从被调函数 PC 0 开始。页面中的 PC 是函数内部的字节码序号，与真实机器的内存地址不同。') },
    { title: T('递归共享代码，每次调用各有一帧'), body: T('fact(4) 和 fact(3) 使用相同的函数字节码，却有不同的帧编号、形参 n 和待完成乘法。观察调用者操作数栈里保留的 4、3，能够解释为什么递归返回时还要继续计算。'), example: 'int fact(int n) {\n  if (n <= 1) { return 1; }\n  return n * fact(n - 1);\n}\nprint(fact(4));', exampleLanguage: 'c' },
    { title: T('RETURN 恢复调用者，异常暂停整条调用链'), body: T('返回表达式先算出一个值，随后当前帧出栈，该值压入调用者操作数栈，接着原来的 PC 执行。除零或算术溢出会停止程序，已发生的输出保留，调用链留在错误现场供检查；本语言也不能像 try / catch 那样捕获错误后接着执行。本实验不分析函数调用会不会输出或报错，所以也不把实验 05 的优化器用到函数调用上。') },
  ],
  note: [
    { title: T('一段函数代码，多份活动状态'), body: T('栈帧（Stack frame / Activation record）对应一次尚未结束的调用，而非对应一个函数定义。递归时同一个形参槽位的名字会出现多次，实际值分别保存在不同帧中。') },
    { title: T('名字在编译时查好，值在运行时存放'), body: T('编译时就确定每个变量名对应本函数局部变量表里的哪一格（叫槽位）；运行时，这些格子放在当前帧里。花括号里的同名变量另占一格。函数名在单独的函数表里查，和局部变量重名也不受影响。界面保留已分配的槽位便于观察，但离开那对花括号后，源码不能再用那个变量。') },
    { title: T('调用约定是明确的协议'), body: T('这里约定左到右求值、传值的副本、每帧独立操作数栈和单值返回。Cornell 讲义介绍真实处理器 RISC-V 上的调用约定，原书作者的实现介绍栈式虚拟机的帧；本实验只借用这些概念，不生成真实机器上的调用代码或机器指令。') },
  ],
  misconception: T('“递归第二次调用会覆盖第一次的 n”把函数代码与活动状态混在了一起。代码可以共用；每次 CALL 都创建独立帧，旧 n 和待完成的运算仍在暂停的调用者里。操作数栈里压入一个值，也不等于创建一个调用帧。'),
  limit: T('专用函数方言，复用基础扫描器和安全整数运算；直接生成函数字节码，不接入现有 CFG、SSA、优化器或汇编模板。支持顶层 int / bool 函数、至多 8 个形参、单值 return、递归与相互递归、块作用域、if / while 和 print。顶层语句自动放入独立入口帧，顶层变量不是全局变量。函数须有静态可证明的完整返回路径：return、顺序后续 return 或 if / else 两边返回；while 一律不算保证返回。没有 void、原型、重载、闭包、引用参数、异常处理或尾调用优化。最多 2000 字符、24 个函数、32 个活动帧（含顶层）与 2000 条执行指令；上限只表示暂停。保留前 400 个状态与最终现场，省略时明确提示。'),
  challenge: T('选择递归阶乘，停在 fact(2) 入栈后。检查 fact(4)、fact(3) 与 fact(2) 的 n 及操作数栈，再回放到最终结果；把输入改成 fact(0)，解释调用次数和结果怎样变化。'),
  answer: T('fact(4)、fact(3)、fact(2) 的 n 分别为 4、3、2；暂停的前两帧还保留着等待乘法的左操作数。fact(4) 共调用 4 次 fact，最大深度含顶层为 5，结果 24；fact(0) 直接走基例，只调用一次，深度 2，结果 1。'),
  quiz: { question: T('执行 return 后，返回值放到哪里，调用者从哪里继续？'),
    options: [T('覆盖所有调用层同名变量，从函数入口继续'), T('压入调用者的操作数栈，从 CALL 后的下一条指令继续'), T('再创建一个新栈帧，从顶层重新开始')], correct: 1,
    explain: T('被调帧退出，调用者的局部变量和中间值仍然保留；返回值成为原表达式的一个操作数，继续之前暂停的计算。') },
};
export const functionPresets = [
  { id: 'call-add', label: T('调用 · 参数与返回位置'), code: 'int add(int a, int b) {\n  return a + b;\n}\nint x = 3;\nprint(add(x, 4));\nprint(x);', prediction: T('add 的形参保存什么？返回 7 之后，顶层 x 会改变吗？') },
  { id: 'call-fact', label: T('递归 · 同一代码，多份 n'), code: 'int fact(int n) {\n  if (n <= 1) { return 1; }\n  return n * fact(n - 1);\n}\nprint(fact(4));', prediction: T('最深处有几帧？递归返回之前，4 和 3 存在哪里？') },
  { id: 'call-value', label: T('传参 · 修改副本'), code: 'int bump(int x) {\n  x = x + 1;\n  return x;\n}\nint x = 4;\nprint(bump(x));\nprint(x);', prediction: T('两个 print 会得到 5、5，还是 5、4？请对照两帧的局部变量。') },
  { id: 'call-order', label: T('嵌套调用 · 从左到右求值'), code: 'int mark(int n) {\n  print(n);\n  return n;\n}\nint sub(int a, int b) {\n  return a - b;\n}\nprint(sub(mark(7), mark(2)));', prediction: T('sub 入栈之前，会先后出现哪些输出？') },
  { id: 'call-mutual', label: T('相互递归 · bool 返回值'), code: 'bool even(int n) {\n  if (n == 0) { return true; }\n  return odd(n - 1);\n}\nbool odd(int n) {\n  if (n == 0) { return false; }\n  return even(n - 1);\n}\nprint(even(6));', prediction: T('even 在 odd 定义之前调用它，为什么类型检查仍能完成？') },
  { id: 'call-loop', label: T('局部循环 · 最后返回'), code: 'int sum(int n) {\n  int total = 0;\n  while (n > 0) {\n    total = total + n;\n    n = n - 1;\n  }\n  return total;\n}\nprint(sum(4));', prediction: T('循环多跑几轮，会创建更多调用帧吗？') },
  { id: 'call-trap', label: T('异常 · 保留已发生的输出'), code: 'int fail(int n) {\n  print(n);\n  return 10 / (n - n);\n}\nprint(1);\nprint(fail(3));\nprint(9);', prediction: T('除零前已有的 1 和 3 会保留吗？9 会执行吗？') },
  { id: 'call-depth', label: T('上限 · 没有递归基例'), code: 'int down(int n) {\n  return down(n + 1);\n}\nprint(down(0));', prediction: T('达到 32 帧只说明本次暂停，是否能据此证明任意程序不终止？') },
  { id: 'call-missing', label: T('检查 · 缺少返回路径'), code: 'int choose(bool yes) {\n  if (yes) { return 7; }\n}\nprint(choose(true));', prediction: T('这次实参是 true，编译器为什么仍要求覆盖 false 路径？') },
  { id: 'call-scope', label: T('检查 · 不能读取调用者变量'), code: 'int read() {\n  return x;\n}\nint x = 9;\nprint(read());', prediction: T('调用链上有 x，是否意味着 read 的词法作用域中也有 x？') },
];
