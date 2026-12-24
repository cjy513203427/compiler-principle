import type { Lesson } from './lessons';
import { T } from '../i18n';

export const V8_IGNITION_REFERENCE = 'https://v8.dev/blog/ignition-interpreter';
export const V8_SPARKPLUG_REFERENCE = 'https://v8.dev/blog/sparkplug';
export const V8_MAGLEV_REFERENCE = 'https://v8.dev/blog/maglev';
export const V8_BYTECODES_SOURCE = 'https://github.com/v8/v8/blob/main/src/interpreter/bytecodes.h';
export const V8_OPTIMIZER_SOURCE = 'https://github.com/v8/v8/blob/main/src/interpreter/bytecode-register-optimizer.cc';

export const ignitionLesson: Lesson = {
  id: 'ignition', number: '65', title: T('带累加器的字节码'), english: 'Bytecode with an accumulator (Ignition)',
  question: T('V8 把 a + b 编译成三条字节码，加法那一条却只写了一个操作数。另一个在哪里？'),
  intro: T('第 32 个实验比较了栈机和寄存器机：一种指令短、条数多，一种条数少、指令长。V8 的解释器 Ignition 取了中间的办法。这一页把同一段程序编译成三种机器的代码，真实执行，数一数各执行几条、读写内存几次；其中照 V8 的一种，字节码和 Node 22 打印出来的逐字节相同。'),
  chapter: '20', minutes: 35, icon: '⊕', color: 'orange',
  walkthrough: [
    { title: T('操作数写不写在指令里'),
      body: T('一条加法要用到三个位置：两个数在哪里，结果放哪里。寄存器机的指令把三个都写出来，每个位置占一个字节，加上操作码就是四个字节。栈机一个也不写：数总在栈顶，结果也总放回栈顶。这样约定好、不写在指令里的操作数叫隐含操作数（Implicit operand）。它省下了代码，可是每个数都要先搬到栈上，栈又在内存里，搬来搬去也要时间。'),
      example: T('计算 a + b\n\n栈机        load a    load b    add      三条，5 个字节\n寄存器机    add t, a, b                  一条，4 个字节'), exampleLanguage: 'text' },
    { title: T('只约定一个位置：累加器'),
      body: T('Ignition 只把一个操作数和结果的位置约定下来，这个位置叫累加器（Accumulator）。加法指令里只写另一个操作数的寄存器，两个字节就够；方括号里的那个字节另有用处，后面再讲。累加器是处理器里真正的寄存器，在 x86-64 上是 rax，读写它不用碰内存。一长串运算从左算到右，前一步的结果留在累加器里，后一步常常可以直接接着用。'),
      example: T('function add(a, b) { return a + b; }\n\nLdar a1         // 把 b 读进累加器\nAdd a0, [0]     // 累加器 = a + 累加器\nReturn          // 返回累加器里的值'), exampleLanguage: 'text' },
    { title: T('a0 和 r0 在哪里'),
      body: T('除了累加器，其余的寄存器都不在处理器里。它们是栈帧里的格子：a0、a1 是调用者放进来的参数，r0、r1 是变量和临时的中间结果。解释器执行时有一个帧指针，指着栈帧里固定的一格。字节码里表示寄存器的那个字节，就是离帧指针几格：a0 在上面第 3 格，写成 03；r0 在下面第 7 格，写成 f9，也就是 −7。中间几格放返回地址、正在执行的字节码在哪里、执行到第几个字节。'),
      example: T('Ldar a1        0b 04          a1 在帧指针 +4 格\nAdd a0, [0]    3b 03 00       a0 在帧指针 +3 格\nStar r20       18 e5          r20 在帧指针 −27 格'), exampleLanguage: 'text' },
    { title: T('常用的写短，少见的写长'),
      body: T('代码越短，占的内存越少，处理器的缓存里也放得越多。同样的程序占几个字节，叫代码密度（Code density）。V8 给最常见的情况单独安排操作码：把 0 放进累加器是 LdaZero，一个字节；存进 r0 到 r15 是 Star0 到 Star15，也是一个字节，寄存器的编号就在操作码里。操作数平常各占一个字节，装不下时，在前面加一个字节的前缀，后面的每个操作数就都变成两个或四个字节。'),
      example: T('LdaZero                 0c\nLdaSmi [100]            0d 64\nLdaSmi.Wide [1000]      00 0d e8 03\nLdaSmi.ExtraWide [40000]   01 0d 40 9c 00 00'), exampleLanguage: 'text' },
    { title: T('左边先算好，要存起来'),
      body: T('怎样从语法树生成这种代码？算 x − y：先算 x，结果在累加器里；再算 y，累加器就被占用了，所以中间要把 x 存进一个临时寄存器。x 只是一个变量时，好像不用存，它本来就在自己的寄存器里。可是 JavaScript 规定左边先算：a - (a = b) 里，左边要用的是改变以前的 a。直接去读 a 的寄存器，读到的已经是新的值，结果就错了。'),
      example: T('function change(a, b) { return a - (a = b); }\n\nMov a0, r0      // 先把旧的 a 存好\nMov a1, a0      // a = b\nLdar a0         // 右边：新的 a\nSub r0, [0]     // 旧的 a 减去新的 a'), exampleLanguage: 'text' },
    { title: T('记住哪些寄存器里是同一个值'),
      body: T('那么每次都存一遍？太浪费了，多数时候变量并没有改变。V8 的办法是边生成边记账：读一个寄存器、存一个寄存器，先不写出指令，只记下这几个寄存器和累加器里现在是同一个值，它们组成一个等价集（Equivalence set）。以后要用其中一个，就挑一个真正写过这个值的来用。只有一个值快要被盖掉、而别处还要用它时，才补一条搬运的指令。碰到跳转就结清账目，因为别的路径走过来，寄存器里可能是别的值。'),
      example: T('计算 a + b            照直生成              V8 的做法\n读 a                  Ldar a0               记下：累加器 = a0\n存进 r0               Star0                 记下：r0 = 累加器 = a0\n读 b                  Ldar a1               Ldar a1\n加                    Add r0, [0]           Add a0, [0]'), exampleLanguage: 'text' },
    { title: T('方括号里的数'),
      body: T('Add a0, [0] 里的 [0] 不参加计算。JavaScript 的变量没有类型，a + b 可能是整数相加，也可能是字符串相接。解释器每执行一次，就在一张表的第 0 格里记下这一次碰到了什么。这张表跟着函数走，叫反馈向量（Feedback vector）。函数执行得多了，优化编译器来编译它，先看这张表：一直是整数，就只生成整数加法。第 63 个实验里的内联缓存，也记在这张表的格子里。'),
      example: T('Add a0, [0]                 3b 03 00\n                                  └─ 反馈向量的第 0 格\nCallUndefinedReceiver1 r0, r1, [2]\n                                  └─ 第 2 格：记下调用的是哪个函数'), exampleLanguage: 'text' },
    { title: T('直接翻译成机器码'),
      body: T('解释器每执行一条字节码，都要取出它、看操作码、跳到处理它的代码、再取出操作数，这些和计算无关。原书写作时，V8 里只有解释器和优化编译器 TurboFan；2021 年起中间多了一个 Sparkplug，它是基线编译器（Baseline compiler）：不做优化，把字节码从头到尾走一遍，每条换成一小段固定的机器码。它的栈帧和解释器的一样，变量仍在原来的格子里，所以循环执行到一半也能换过去。'),
      example: T('字节码 ──→ Ignition     马上就能执行，每条都要分派\n   │\n   ├────→ Sparkplug    编译极快，省去分派，不优化\n   └────→ TurboFan     编译慢，照反馈向量优化'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('原书的问题：和 Java、Python 比一比'), body: T('同样的 add，Java 21 的 javac 生成 4 条、4 个字节：两次读变量、相加、返回，常用的头几个变量也有自己的操作码。Python 3.13 也是栈机，它把连着读两个变量合成了一条，另外在加法后面留出两个字节当计数器，执行多了，就把这条加法换成专做整数加法的一条：用处和反馈向量相近，只是记在代码里面。V8 是 3 条、6 个字节。') },
    { title: T('累加器省下的是什么'), body: T('不是条数。这一页的例子里，V8 执行的条数常常和栈机差不多，都比三个操作数的机器多；省下的是读写内存的次数，循环和递归的两个例子里不到栈机的一半。解释器每分派一次也要花时间，V8 对此另有办法：加法、读常数等指令执行完，看见后面是 Star0 这样的短指令，就顺手把它也做了，不再分派。这里仍然各算一条。') },
    { title: T('去掉搬运，省多少时间'), body: T('用 --no-ignition-reo 可以关掉这一步。在这里用 Node 22 只解释执行：fib(27) 从约 13 毫秒变成 14 毫秒，转 300 万圈的循环从约 41 毫秒变成 51 毫秒。换成 Sparkplug，两个程序是约 5 毫秒和 26 毫秒；什么也不关，让 TurboFan 也来编译，是约 1.5 毫秒和 2.3 毫秒。') },
    { title: T('为什么不把变量放进处理器的寄存器'), body: T('原书给了两个理由。第一，分配寄存器要花时间，而用户在等。第二，在解释器和编译好的代码之间切换时，双方要知道每个变量在哪里；都放在栈帧里固定的格子，切换就简单。Sparkplug 沿用同样的栈帧，也是为了这一点。') },
    { title: T('现在有四级'), body: T('2023 年 Chrome 117 起，Sparkplug 和 TurboFan 之间又加了 Maglev：它也看反馈向量，做一部分优化，编译比 TurboFan 快得多。Node 22 带有 Maglev，但是默认没有打开。四级用的都是同一份字节码。') },
    { title: T('怎样知道结果是对的'), body: T('写这一页时随机生成了 4966 段程序，交给 Node 22，用 --print-bytecode 打印字节码：14943 个函数、46 万多条指令，操作码、操作数、跳转的距离和寄存器的个数都和本页相同；其中 4432 段能从头执行到尾，输出也相同。关掉去掉搬运那一步，又比了 5057 个函数，也相同。栈机和三个操作数的机器是本页自己设计的，它们的输出和直接执行语法树的结果一致。') },
  ],
  misconception: T('“寄存器机的寄存器就是处理器的寄存器”不对。Ignition 里只有累加器和少数几个指针在处理器里，a0、r0 都是内存里栈帧的格子。另一个误解是“指令越少就越快”：三个操作数的机器执行的指令最少，可是每条更长，读写内存也比 V8 的多。'),
  limit: T('方言是 JavaScript 的一小部分：只有 32 位以内的整数、真假、undefined 和写在最外层的函数，函数里不能用外面的变量，没有对象和字符串。V8 有约两百种字节码，这里用到其中三十多种。最外层的代码按普通函数编译；真正的脚本里，那里的变量别的脚本也看得到，字节码不同。数的是条数、字节数和读写栈帧的次数，不是时间。每个函数的字节码最多 {#0} 个字节，一共最多执行 {#1} 条。', 255, 20000),
  challenge: T('选“算到一半改了变量”。把 a - (a = b) 改成 a - (b = a)，V8 还要先把 a 抄到临时寄存器吗？直接用变量的一种还会算错吗？'),
  answer: T('不用抄了，两种都算对。b = a 不改变 a，左边的值一直在 a0 里；V8 记着 r0 和 a0 是同一个值，到减法时直接用 a0。剩下的一条 Mov a0, a1 是 b = a 本身。原来的 a = b 会盖掉 a0 里的旧值，V8 才先把它抄到 r0。'),
  quiz: { question: T('字节码 Sub r0, [3] 做什么？'),
    options: [T('累加器 = r0 − 累加器，并在反馈向量的第 3 格记下类型'), T('累加器 = r0 − 3'), T('r0 = r0 − 累加器，结果存到第 3 格')], correct: 0,
    explain: T('左边的操作数写在指令里，右边的在累加器里，结果又放回累加器。方括号里的数是反馈向量的格号，不参加计算；减去常数 3 是另一条指令，写成 SubSmi [3], [0]。') },
};

export const ignitionPresets = [
  { id: 'ig-add', label: T('原书的 add'),
    code: 'function add(a, b) {\n  return a + b;\n}\n\nprint(add(2, 3));',
    prediction: T('V8 只用 3 条字节码。栈机要几条？哪一种读写内存最少？') },
  { id: 'ig-chain', label: T('一长串运算'),
    code: 'function mix(a, b, c, d) {\n  return a + b + c - d;\n}\n\nfunction poly(x, y) {\n  return (x + 1) * 2 - (y - 1) * 3;\n}\n\nprint(mix(1, 2, 3, 4));\nprint(poly(5, 6));',
    prediction: T('mix 里要不要把中间结果存进寄存器？poly 里有常数，指令有什么不同？') },
  { id: 'ig-change', label: T('算到一半改了变量'),
    code: 'function change(a, b) {\n  return a - (a = b);\n}\n\nfunction keep(a, b) {\n  return a - b;\n}\n\nprint(change(7, 3));\nprint(keep(7, 3));',
    prediction: T('change 应当返回几？直接用变量的一种会返回几？') },
  { id: 'ig-loop', label: T('循环里的累加'),
    code: 'function sum(n) {\n  let total = 0;\n  let i = 1;\n  while (i <= n) {\n    total = total + i;\n    i = i + 1;\n  }\n  return total;\n}\n\nprint(sum(10));',
    prediction: T('循环转 10 圈，V8 和栈机谁执行的条数多？谁读写内存多？') },
  { id: 'ig-swap', label: T('交换两个变量'),
    code: 'function swap(a, b) {\n  const old = a;\n  a = b;\n  b = old;\n  return a * 10 + b;\n}\n\nprint(swap(1, 2));',
    prediction: T('交换要三次赋值。V8 会写出几条搬运的指令？') },
  { id: 'ig-logic', label: T('条件不用算出真假'),
    code: 'function inside(x, low, high) {\n  if (x >= low && !(x > high)) {\n    return 1;\n  }\n  return 0;\n}\n\nprint(inside(5, 1, 9));\nprint(inside(12, 1, 9));',
    prediction: T('&& 和 ! 各自会变成哪条字节码？') },
  { id: 'ig-fib', label: T('递归：斐波那契数'),
    code: 'function fib(n) {\n  if (n < 2) {\n    return n;\n  }\n  return fib(n - 1) + fib(n - 2);\n}\n\nprint(fib(7));',
    prediction: T('第一次调用 fib 的结果存在哪里，才不会被第二次调用盖掉？') },
  { id: 'ig-wide', label: T('大一点的数'),
    code: 'function bytes(x) {\n  const zero = 0;\n  const small = 100;\n  const wide = 1000;\n  const extra = 40000;\n  return x + zero + small + wide + extra;\n}\n\nfunction four(a, b, c, d) {\n  return bytes(a) + b + c + d;\n}\n\nprint(four(1, 2, 3, 4));',
    prediction: T('把 0、100、1000、40000 放进累加器，各要几个字节？') },
];
