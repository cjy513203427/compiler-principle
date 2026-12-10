import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JVM_FRAMES_REFERENCE = 'https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6';
export const LUA_VM_REFERENCE = 'https://www.lua.org/doc/jucs05.pdf';

export const machinesLesson: Lesson = {
  id: 'machines', number: '32', title: T('栈机与寄存器机'), english: 'Stack vs register machines',
  question: T('同一段程序，交给两种虚拟机，谁要执行的指令更少？'),
  intro: T('原书第 05 讲说，程序有两种运行方式：编译成机器码在物理机上跑，或者编译成中间代码交给虚拟机解释执行；虚拟机又分栈机和寄存器机，区别在于从哪里拿操作数。这里把同一棵语法树编译成两种代码：栈机代码按原书的办法后序遍历生成，寄存器机代码仿照 Lua 5.0。两台机器各自真正执行一遍，数一数代码多长、执行了几条、在栈帧里读写了几次，再和实验 06 的 VM 核对输出与报错。'),
  chapter: '05', minutes: 25, icon: '⊞', color: 'orange',
  walkthrough: [
    { title: T('程序怎么跑起来：物理机和虚拟机'),
      body: T('原书第 05 讲先讲物理机：CPU 用一个指令指针记住下一条指令在内存里的位置，取出来执行，指针加一，遇到跳转就换一个地址。C、Go 这样的语言把程序直接编译成这种机器码。Java、Python、Lua 则编译成中间代码，交给虚拟机执行。虚拟机本身是一个程序，用一个循环模仿 CPU：取一条指令，看它的操作码，跳到处理这种指令的代码去执行，再取下一条。“看操作码、跳到对应的处理代码”这一步叫分派（Dispatch），每执行一条指令都要分派一次。所以同样的计算，虚拟机要执行的指令越少，花在分派上的时间就越少。'),
      example: T('while (true) {\n  instruction = code[pc];        // 取指令\n  switch (instruction.op) {      // 分派：按操作码跳到处理代码\n    case ADD: ...; break;\n    case JMP: pc = ...; continue;\n  }\n  pc = pc + 1;\n}'), exampleLanguage: 'c' },
    { title: T('栈机：操作数在栈顶'),
      body: T('栈机（Stack machine）的运算指令不写操作数：ADD 从操作数栈顶弹出两个值，相加，再把结果压回去。原书的例子是 2 + 3 * 5。生成这种代码只要对语法树做后序遍历：遇到数或变量就生成一条压栈指令，遇到运算符就生成一条运算指令。实验 06 的栈式 VM 也是一台栈机，不过它的字节码是从三地址代码逐条翻译来的，每个临时值都要先存进局部变量表再读出来；这里按原书的办法直接从语法树生成，中间值一直留在操作数栈上。'),
      example: T('PUSH 2     // 栈：2\nPUSH 3     // 栈：2 3\nPUSH 5     // 栈：2 3 5\nMUL        // 弹出 5 和 3，压入 15，栈：2 15\nADD        // 弹出 15 和 2，压入 17，栈：17\nPRINT      // 弹出 17 打印，栈空'), exampleLanguage: 'text' },
    { title: T('栈帧里的两样东西：局部变量和操作数栈'),
      body: T('JVM 每调用一次方法就建一个栈帧，里面有一个局部变量数组、一个操作数栈，还有一个指向常量池的引用。注意这里有两个栈：一层层叠起来的栈帧（实验 16 的调用栈），和每个栈帧里的操作数栈；栈机说的“栈”是后者。局部变量数组有几格、操作数栈最深几格，编译时就算好了。本页也这样做：从第一条指令出发，沿每条可能的路径记下执行到每条指令时栈里有几个值；两条路走到同一条指令时栈深必须相同，弹出时栈里也必须有足够的值。程序里的数不直接写在指令里，统一放在常量表（Constant table）里，PUSH 只写编号；下面的写法为了好读，直接写出了数值。'),
      example: T('int a = 1;\nint b = a + 2;\n// 栈机：\n//   PUSH 1    栈深 0 → 1\n//   STORE 0   1 → 0   局部变量 0 是 a\n//   LOAD 0    0 → 1\n//   PUSH 2    1 → 2   最深 2 格\n//   ADD       2 → 1\n//   STORE 1   1 → 0   局部变量 1 是 b'), exampleLanguage: 'c' },
    { title: T('寄存器机：操作数写在指令里'),
      body: T('寄存器机的指令自己写出操作数在哪里，就像实验 22 的汇编。原书举的例子有早期安卓的 Dalvik、Erlang、Lua，以及 V8 的 Ignition 解释器。本页仿照 Lua 5.0：每个变量固定占一个寄存器，指令的操作数可以是寄存器，也可以是常量表里的数。于是 b = a + 2 只要一条 ADD r1, r0, 2，栈机却要 LOAD、PUSH、ADD、STORE 四条：栈机多出来的，都是在局部变量和操作数栈之间搬运值的指令。赋值语句的结果直接写进变量的寄存器，也不用再存一次。'),
      example: T('int a = 1;      // LOADK r0, 1       a 在 r0\nint b = a + 2;  // ADD r1, r0, 2     b 在 r1\nprint(2 + 3 * 5);\n                // MUL r2, 3, 5      r2 是临时寄存器\n                // ADD r2, 2, r2\n                // PRINT r2'), exampleLanguage: 'c' },
    { title: T('寄存器就是栈帧里的格子'),
      body: T('原书提醒，寄存器机说的寄存器不一定是 CPU 的寄存器，可能只是栈帧中的一个位置。Lua 5.0 的论文说得更具体：进入函数时，在栈上为这次调用留出一块足够放下所有寄存器的地方，所有局部变量都放在寄存器里。变量之外的寄存器用来放中间结果：算一个运算时取最上面一个空寄存器，用完马上还回去，就像一个栈；运算结果可以写回刚还回去的那个寄存器。所以临时寄存器最多用到几个，不会超过栈机的操作数栈最深几格：栈机要放进操作数栈的数和变量，寄存器机直接写在指令里，不占临时寄存器。'),
      example: T('print((a + b) * (c + d) - (a - b) * (c - d));\n// a、b、c、d 在 r0–r3，临时寄存器从 r4 开始\nADD r4, r0, r1    // a + b\nADD r5, r2, r3    // c + d\nMUL r4, r4, r5    // 用完 r5 还回去，结果写回 r4\nSUB r5, r0, r1    // 又用 r5\nSUB r6, r2, r3\nMUL r5, r5, r6\nSUB r4, r4, r5\nPRINT r4'), exampleLanguage: 'asm' },
    { title: T('数一数：条数少了，每条变长了'),
      body: T('两台机器执行同一个循环，寄存器机执行的指令不到栈机的一半：每轮栈机要 13 条，寄存器机 5 条，少掉的全是搬运值的指令，运算和跳转一条不少。代价在另一边：栈机的指令只有 1 到 3 个字节，寄存器机每条都要写出三个操作数，Lua 5.0 每条 4 个字节。Lua 的作者说，寄存器机常被诟病的两个问题是代码变长和解码操作数的开销，但它的指令条数少，总的代码不会长多少。这个程序的两种代码，栈机 37 字节，寄存器机 36 字节。'),
      example: T('// while (i < 10) { sum = sum + i; i = i + 1; } 的一轮\n// 栈机 13 条：            寄存器机 5 条：\n// LOAD 1  PUSH 10  LT     LT r2, r1, 10\n// JF 17                   JF r2, 7\n// LOAD 0  LOAD 1  ADD     ADD r0, r0, r1\n// STORE 0\n// LOAD 1  PUSH 1  ADD     ADD r1, r1, 1\n// STORE 1\n// JMP 4                   JMP 2'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('次数都是这一次真实执行的结果'), body: T('两台机器各执行一遍，逐条统计：执行了几条、其中几条是搬运值的指令、局部变量和操作数栈的格子（或者寄存器）被读写了几次、从常量表读了几次。实验 06 的 VM 执行同一个程序一般还要多：它的字节码从三地址代码翻译而来，每个临时值都要存一次、取一次，标签也算一条。') },
    { title: T('真实的虚拟机各选一边'), body: T('JVM 和 CPython 的字节码是栈机，指令短，编译器好写；Lua 从 5.0 起换成了寄存器机，它的作者说，据他们所知，这是第一个被广泛使用的寄存器式虚拟机。也有人支持寄存器机，是因为它的代码更方便在运行时即时编译成机器码。') },
    { title: T('两边都还能更省'), body: T('真实的指令集会把常见的组合合成一条：JVM 有比较两个整数后直接跳转的 if_icmplt、给局部变量加一个常数的 iinc；Lua 的比较指令后面总跟着一条跳转，解释器执行比较时直接把跳转也做了，省掉一次分派。本页两台机器都不做这样的合并，也不在编译时算出 -1 这样的常量，所以两边的数字都比真实的虚拟机多一些，但它们的差别来自同一个原因：栈机要把值搬进搬出操作数栈。') },
  ],
  misconception: T('“寄存器机的寄存器就是 CPU 的寄存器”：解释器里的寄存器只是栈帧里的格子，读写它们照样是读写内存；省下的是搬运值的指令和随之而来的分派。另一个误解是“寄存器机的代码一定更短”：指令条数少了，可每条指令都要写出操作数，变长了；表达式很深、临时值很多时，寄存器机的字节数反而更多。'),
  limit: T('输入是 Mini C，只有一个顶层程序，没有函数调用，所以不涉及参数怎么传、返回值放在哪里。两种代码都直接从语法树生成，不做常量折叠，不合并比较和跳转；每个变量占一格（离开花括号以后也不复用）。编码是本页约定的：栈机的 PUSH、LOAD、STORE 带一个字节的编号，跳转带两个字节的地址，其余一个字节；寄存器机每条固定 4 字节；常量表两边相同，不计入字节数。局部变量和常量最多 256 个，寄存器最多 250 个，超出时照常执行，只是不计字节数。每台机器最多执行 2000 条指令；回放前 30 条语句的编译和前 60 段执行。'),
  challenge: T('选“循环 · 累加 0 到 9”，说出两台机器各执行了几条指令，每一轮各执行几条，少掉的是哪几种指令；再选“表达式 · 很深的算式”，说出栈机的操作数栈最深几格、寄存器机用了几个临时寄存器，两种代码各占多少字节。'),
  answer: T('栈机执行 141 条：开头两句赋值 4 条，每轮 13 条（判断 4 条、两句赋值各 4 条、跳回 1 条）共 130 条，最后一次判断 4 条，打印 2 条，HALT 1 条。寄存器机执行 56 条：开头 2 条，每轮 5 条共 50 条，最后一次判断 2 条，打印和 HALT 各 1 条。两边的运算都是 31 次、跳转都是 21 次，少掉的 85 条全是搬运值的指令（87 → 2）。很深的算式里，栈机的操作数栈最深 4 格，寄存器机用了 r4–r6 三个临时寄存器；代码 41 字节对 52 字节，寄存器机反而更长。'),
  quiz: { question: T('x、y 都是变量，x = y * 2 + 1; 在本页的寄存器机上编译成几条指令？'),
    options: [T('1 条'), T('2 条'), T('6 条')], correct: 1,
    explain: T('MUL 先把 y * 2 放进一个临时寄存器，ADD 再把结果直接写进 x 的寄存器，一共 2 条。栈机要 LOAD y、PUSH 2、MUL、PUSH 1、ADD、STORE x 六条。') },
};

export const machinePresets = [
  { id: 'machines-book', label: T('原书的两个例子'),
    code: 'int a = 1;\nint b = a + 2;\nprint(2 + 3 * 5);\nprint(b);',
    prediction: T('原书用 2 + 3 * 5 讲栈机，用 b = a + 2 讲汇编。两台机器各要几条指令？') },
  { id: 'machines-loop', label: T('循环 · 累加 0 到 9'),
    code: 'int sum = 0;\nint i = 0;\nwhile (i < 10) {\n  sum = sum + i;\n  i = i + 1;\n}\nprint(sum);',
    prediction: T('循环转 10 轮。每一轮，两台机器各执行几条指令？') },
  { id: 'machines-deep', label: T('表达式 · 很深的算式'),
    code: 'int a = 1;\nint b = 2;\nint c = 3;\nint d = 4;\nprint((a + b) * (c + d) - (a - b) * (c - d));',
    prediction: T('栈机的操作数栈最深要几格？寄存器机要几个临时寄存器？哪种代码的字节数更多？') },
  { id: 'machines-copy', label: T('赋值 · 只搬运不计算'),
    code: 'int a = 5;\nint b = a;\nint c = b;\na = c + 0;\nprint(a);',
    prediction: T('b = a 没有运算。栈机要几条指令？寄存器机呢？') },
  { id: 'machines-flag', label: T('条件 · 比较的结果存进变量'),
    code: 'bool done = false;\nint n = 0;\nwhile (done == false) {\n  n = n + 3;\n  done = n > 10;\n}\nprint(n);',
    prediction: T('done = n > 10 的比较结果是 bool。寄存器机能把它直接写进 done 的寄存器吗？') },
  { id: 'machines-collatz', label: T('分支 · 3n + 1 数列'),
    code: 'int n = 6;\nint steps = 0;\nwhile (n != 1) {\n  if (n - n / 2 * 2 == 0) {\n    n = n / 2;\n  } else {\n    n = 3 * n + 1;\n  }\n  steps = steps + 1;\n}\nprint(steps);',
    prediction: T('从 6 开始，几步变成 1？两台机器的跳转次数一样吗？') },
  { id: 'machines-trap', label: T('报错 · 循环里除以零'),
    code: 'int i = 3;\nwhile (i > -1) {\n  print(12 / i);\n  i = i - 1;\n}',
    prediction: T('i 减到 0 时会除以零。两台机器会在同一个地方停下、打印同样的数吗？') },
];
