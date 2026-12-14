import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JLS_REACH_REFERENCE = 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-14.html#jls-14.22';
export const JLS_DA_REFERENCE = 'https://docs.oracle.com/javase/specs/jls/se21/html/jls-16.html';
export const GO_TERMINATING_REFERENCE = 'https://go.dev/ref/spec#Terminating_statements';

export const flowCheckLesson: Lesson = {
  id: 'flowcheck',
  number: '43',
  title: T('控制流检查'),
  english: 'Control-flow checks',
  question: T('语法完全正确的函数，编译器为什么还说它缺少 return？'),
  intro: T(
    '原书第 04 讲讲语义分析里与上下文有关的工作，第一个场景就是控制流检查：return、break 和 continue 都与程序的控制流有关，必须符合控制流方面的规则；在 Java 里，如果返回值不是 void，退出函数体之前一定要执行一个 return 语句，所以要检查所有的控制流分支是否都以 return 结尾。这一页用一个带 break、continue 和不给值的 var 的小方言，按 Java 语言规范（JLS）的规则逐条检查：哪些语句执行不到，哪些函数会缺少 return，变量读之前是否每条路径都赋过值。最后把同一个程序交给四种做法检查，再真的执行一遍对照。',
  ),
  chapter: '04',
  minutes: 24,
  icon: '⊘',
  color: 'rose',
  walkthrough: [
    {
      title: T('语法对了，控制流不一定对'),
      body: T(
        '实验 02 的语法分析只管写法，return 1; 写在哪里都合乎语法。原书第 04 讲说，语法分析只能做与上下文无关的工作，与上下文有关的工作放到语义分析，第一个场景就是控制流检查（Control-flow check）：return、break 和 continue 都必须符合控制流方面的规则。Java 规定，返回值不是 void 的方法，在退出函数体之前一定要执行一个 return 语句，所以要检查所有的控制流分支，看是否都以 return 结尾。下面的 sign 在 n 等于 0 时什么也不返回：语法没有错，Java 编译器却会报缺少 return。本页的函数都要返回一个值，相当于 Java 里返回值不是 void 的方法。',
      ),
      example: T('func sign(n) {\n  if (n > 0) {\n    return 1;\n  } else if (n < 0) {\n    return -1;\n  }\n}                  // n 等于 0 时走到这里：缺少 return'),
    },
    {
      title: T('每条语句能不能正常完成'),
      body: T(
        'Java 语言规范（JLS）第 14.22 节不去模拟执行，而是按语句的结构逐条判断它能不能正常完成（Complete normally），也就是执行完以后接着往下走。return、break、continue 不能正常完成；声明、赋值、调用和 print 只要能走到，就能正常完成；一个语句块能不能正常完成，看它的最后一条语句；if 带 else 时，只要有一边能正常完成，整个 if 就能；没有 else 的 if，条件不成立时直接往下走，所以总能正常完成。第 8.4.7 节规定：有返回值的方法，函数体如果能正常完成，就是编译错误，也就是缺少 return。',
      ),
      example: T('return 1;                    // 不能正常完成\nif (c) { return 1; }         // 没有 else：总能正常完成\nif (c) { return 1; } else { return 2; }\n                             // 两边都不能：整个 if 不能正常完成'),
    },
    {
      title: T('执行不到的语句'),
      body: T(
        'JLS 还规定：语句块里的第一条语句，在块能走到时能走到；后面每一条，只有前一条能正常完成时才能走到。走不到的叫执行不到的语句（Unreachable statement），在 Java 里是编译错误。return n * 2; 后面紧跟的 print(n); 就是一条：前面已经离开了函数，这一行永远不会执行。这条规则不是为了防止运行时出错，执行不到的代码本来就不会执行；它帮程序员发现写错的地方，比如 return 后面多写的语句。',
      ),
      example: T('func twice(n) {\n  return n * 2;\n  print(n);          // 执行不到：前面的 return 已经离开\n}'),
    },
    {
      title: T('while (true) 只能从 break 出来'),
      body: T(
        '循环要看条件。JLS 规定：while 的条件是值为 true 的常量表达式时，只有能走到的 break 能让循环正常完成；条件是值为 false 的常量表达式时，循环体执行不到。常量表达式只由字面量和运算符组成，比如 true、1 < 2，编译时就能算出值；本页不把变量当常量。firstSquareAbove 里的 while (true) 没有 break，只能从 return 离开，所以函数末尾走不到，不缺 return。Go 的规范把能结束一个函数的语句叫终止语句：没写条件、也没有 break 跳出的 for 算一个，可规范看的是有没有写条件，写成 for true 就不算。',
      ),
      example: T('func firstSquareAbove(limit) {\n  var i = 0;\n  while (true) {     // 只能从 break 或 return 离开\n    if (i * i > limit) {\n      return i;\n    }\n    i = i + 1;\n  }\n}                    // 末尾走不到：不缺 return'),
    },
    {
      title: T('if 不看常量条件：为了条件编译'),
      body: T(
        '奇怪的是，JLS 判断能不能走到时，if 的条件即使是常量也不看：if (false) { x = 3; } 不算执行不到，if (true) { return 1; } 也算能正常完成。规范给的理由是条件编译（Conditional compilation）：程序里定义一个常量 DEBUG，值为 false，用 if (DEBUG) { … } 包住调试代码，改成 true 重新编译就打开，不用动别的代码；如果 if 也看常量，DEBUG 为 false 时这些代码就成了执行不到的语句，编译不过。代价是下面的 one 明明一定返回 1，本页仍报缺少 return。“if 也看常量条件”这种做法正好相反：它接受 one，却把 if (false) 里的语句报成执行不到。',
      ),
      example: T('func one() {\n  if (true) {        // 判断能不能走到时不看这个 true\n    return 1;\n  }\n}                    // 本页：缺少 return\nif (false) {         // 本页：不算执行不到\n  print(0);\n}'),
    },
    {
      title: T('确定赋值：读之前每条路径都赋过值'),
      body: T(
        '本页的 var 可以不给值，比如 var bonus;。Java 的局部变量没有默认值，JLS 第 16 章规定，读一个局部变量之前，它必须确定赋值（Definite assignment）：从开头走到这里的每一条路径上都给它赋过值。这和实验 08 的数据流分析是一个思路：沿着程序往下传“一定有值的变量”这个集合，赋值把变量加进去，两条路汇合时取交集，两边都赋过值才算。走不到的路不参加汇合：return、break、continue 之后，规范说所有变量都算赋过值，因为那里根本不会执行。这一步看常量条件，if (true) { x = 2; } 后面 x 就算赋过值，和上一步的可达规则不一样。',
      ),
      example: T('var bonus;\nif (n > 5) {\n  bonus = 10;        // 只有这条路赋值\n}\nprint(bonus);        // 条件不成立的那条路没赋值：报错'),
    },
    {
      title: T('循环可能一轮也不走'),
      body: T(
        '进入循环体时，一定有值的变量和进循环之前一样：第一次判断条件时，循环体还一次都没执行。离开循环有两种出口：条件为假，或者一个 break。出了循环，一定有值的变量是各个出口的交集；条件为假的出口带的就是进循环之前的集合，所以循环体里的赋值出了循环都不算，哪怕循环实际一定会走好几轮。while (true) 没有“条件为假”这个出口，只剩各个 break，break 之前赋过的值出了循环就算数。continue 回到循环开头，不是出口。',
      ),
      example: T('var found;\nwhile (true) {\n  if (i * i > 50) {\n    found = i;       // break 之前赋了值\n    break;\n  }\n  i = i + 1;\n}\nprint(found);        // 唯一的出口是这个 break：found 有值'),
    },
    {
      title: T('和运行对照'),
      body: T(
        'break 和 continue 只能写在循环里，而且只看写在哪里：写在函数里的 break，即使函数是在循环里调用的，也跳不出那个循环。return 只能写在函数里。本页把同一个程序交给四种做法检查，再真的执行一遍：读到没赋值的变量、函数走到末尾、break 不在循环里，都算控制流错误。检查拒绝、运行也出了这种错，是提前发现；检查通过、运行却出了错，是漏掉。“有一条路就算”只要求有一条路 return 或赋过值，会漏掉；本页的检查和另外两种做法都不会漏掉，区别只在于哪些运行没出错的程序也被拒绝。',
      ),
      example: T('有一条路就算     → 汇合时取并集：可能漏掉\n本页的检查       → Java 的规则\n不看常量条件     → while (true) 也当作可能离开\nif 也看常量条件  → if (false) 里的语句执行不到'),
    },
  ],
  note: [
    {
      title: T('本页的规则从哪来'),
      body: T(
        '本页按 JLS 第 14.22 节（执行不到的语句）、第 8.4.7 节（有返回值的方法，函数体能正常完成就报错）和第 16 章（确定赋值）改写到这个方言上。方言里没有 do、for、switch、try、标签和 && / ||，所以只用到这几条规则里管语句块、声明、if、while、break、continue 和 return 的部分；也没有“确定未赋值”那一半规则，它管 final 变量只能赋值一次。常量表达式只由字面量和运算符组成，算的时候出错（比如除以 0）就不算常量。',
      ),
    },
    {
      title: T('为什么不计算条件的值'),
      body: T(
        'sign 里 n > 0 和 n < 0 都不成立时，n 一定等于 0；可要让编译器知道几个条件合起来覆盖了所有情况，就得推理变量可能的值，一般情况下做不到。所以规则只看语句的结构和常量表达式：简单、确定，每个编译器对同一个程序的结论都一样，可以写进语言规范。代价是有的程序运行起来不会出错，也要多写一个 return，或者先给变量一个值。',
      ),
    },
    {
      title: T('真实的语言怎么做'),
      body: T(
        'Java 和 Go 都把缺少 return 当成编译错误，都按语句的结构判断，不计算条件的值。两者对循环的要求不同：Java 认常量表达式，while (1 < 2) 也算出不来；Go 的规范只认没写条件的 for，for true 不算终止语句。Java 把执行不到的语句也当成编译错误。',
      ),
    },
  ],
  misconception: T(
    '“函数里写了 return 就会返回值”：只要还有一条路径不经过 return 就走到末尾，就缺少 return。另一个误解是“编译器会算出条件的值”：两个 if 一个管 n >= 0、一个管 n < 0，合起来覆盖了所有情况，Java 仍报缺少 return；循环明明一定会走三轮，循环体里赋的值出了循环也不算。除了常量表达式，检查不计算条件的值。',
  ),
  limit: T(
    '输入是本页的小方言：最外层写函数和语句，函数不能写在函数里，只能按名字调用，看不到顶层的变量，而且都要返回一个值。语句有 var（可以不给值）、赋值、调用、print、return、break、continue、if / else、while 和语句块；值只有整数和 true / false，运算有 + - * / 和比较，没有 && 和 ||。名字要先声明后使用，不能和外面看得到的名字同名，也不能和函数同名。常量表达式只由字面量和运算符组成。每种做法最多记 20 个错误，回放只记录前 300 个事件；执行最多 20000 条语句、调用 64 层、输出 60 行，运行时的类型错误、除零和算术溢出不算控制流错误。最多 12 个函数，每个函数最多 6 个形参，形参和变量合起来最多 24 个。',
  ),
  challenge: T('用“每条路径都要 return”预设：只加一行，让本页的检查通过。如果改成把 else if (n < 0) 换成 else，结果又怎样？'),
  answer: T(
    '在函数最后的 } 之前加一行 return 0;：n 等于 0 时返回 0，函数末尾走不到了，检查通过，运行输出 1、-1、0。把 else if (n < 0) 换成 else 也能通过：if 两边都以 return 结束；可 sign(0) 会返回 -1。检查只保证每条路径都有返回值，不保证返回的值对。',
  ),
  quiz: {
    question: T('“循环可能一轮也不走”预设里，i 从 0 开始，循环一定会走三轮，last 一定会被赋值。本页为什么还说第 11 行读 last 时可能没赋值？'),
    options: [
      T('检查不计算 i < 3 的值，只知道条件为假时也能离开循环，而那个出口上 last 还没赋过值'),
      T('last 在循环里被赋值了不止一次'),
      T('continue 会把 last 变回没有值'),
    ],
    correct: 0,
    explain: T(
      '出了循环，一定有值的变量是各个出口的交集。条件为假的出口带的是进循环之前的集合，那时 last 还没赋值。检查不会推出“循环至少走一轮”，所以拒绝；运行时 last 是 3，对照显示“拒绝，运行没出错”。',
    ),
  },
};

export const flowCheckPresets = [
  {
    id: 'fc-sign',
    label: T('控制流检查 · 每条路径都要 return'),
    code: `${T('// 原书第 04 讲：返回值不是 void，所有分支都要以 return 结尾')}\nfunc sign(n) {\n  if (n > 0) {\n    return 1;\n  } else if (n < 0) {\n    return -1;\n  }\n}\nprint(sign(5));\nprint(sign(-2));\nprint(sign(0));`,
    prediction: T('sign(0) 走哪条路？“有一条路就算”的做法会通过吗？'),
  },
  {
    id: 'fc-loop',
    label: T('控制流检查 · while (true) 里返回'),
    code: `${T('// 条件是常量 true 的循环只能从 break 或 return 离开')}\nfunc firstSquareAbove(limit) {\n  var i = 0;\n  while (true) {\n    if (i * i > limit) {\n      return i;\n    }\n    i = i + 1;\n  }\n}\nprint(firstSquareAbove(20));\nprint(firstSquareAbove(50));`,
    prediction: T('函数末尾能走到吗？不看常量条件的做法会怎么判断？'),
  },
  {
    id: 'fc-unreach',
    label: T('控制流检查 · 执行不到的语句'),
    code: `${T('// return 之后、出不来的循环之后，语句都执行不到')}\nfunc twice(n) {\n  return n * 2;\n  print(n);\n}\nfunc countdown(n) {\n  while (true) {\n    if (n == 0) {\n      return 0;\n    }\n    print(n);\n    n = n - 1;\n  }\n  print(99);\n}\nprint(twice(4));\nprint(countdown(2));`,
    prediction: T('哪两行执行不到？运行时会出错吗？'),
  },
  {
    id: 'fc-ifconst',
    label: T('控制流检查 · if 不看常量条件'),
    code: `${T('// 同样是常量条件，可达规则和确定赋值的看法不同')}\nfunc one() {\n  if (true) {\n    return 1;\n  }\n}\nvar x;\nif (true) {\n  x = 2;\n}\nif (false) {\n  print(0);\n}\nprint(one() + x);`,
    prediction: T('one 一定返回 1，本页为什么还报错？x 算不算一定有值？'),
  },
  {
    id: 'fc-assign',
    label: T('控制流检查 · 读之前要赋值'),
    code: `${T('// 读变量之前，每条路径都要给它赋过值')}\nvar n = 3;\nvar parity;\nif (n / 2 * 2 == n) {\n  parity = 0;\n} else {\n  parity = 1;\n}\nprint(parity);\nvar bonus;\nif (n > 5) {\n  bonus = 10;\n}\nprint(bonus);`,
    prediction: T('parity 和 bonus 哪个一定有值？n 是 3 时运行会怎样？'),
  },
  {
    id: 'fc-break',
    label: T('控制流检查 · break 带出来的值'),
    code: `${T('// while (true) 只能从 break 出来')}\nvar i = 1;\nvar found;\nwhile (true) {\n  if (i * i > 50) {\n    found = i;\n    break;\n  }\n  i = i + 1;\n}\nprint(found);`,
    prediction: T('循环后面读 found，它一定有值吗？不看常量条件的做法呢？'),
  },
  {
    id: 'fc-loopvar',
    label: T('控制流检查 · 循环可能一轮也不走'),
    code: `${T('// 循环体里的赋值，出了循环算不算？')}\nvar i = 0;\nvar last;\nwhile (i < 3) {\n  i = i + 1;\n  if (i == 2) {\n    continue;\n  }\n  last = i;\n}\nprint(last);`,
    prediction: T('循环一定会走三轮，last 出了循环算一定有值吗？'),
  },
  {
    id: 'fc-place',
    label: T('控制流检查 · break 只能写在循环里'),
    code: `${T('// break 只看写在哪里，不看从哪里调用')}\nfunc clamp(n) {\n  if (n > 3) {\n    break;\n  }\n  return n;\n}\nvar i = 0;\nwhile (i < 5) {\n  i = i + 1;\n  print(clamp(i));\n}`,
    prediction: T('clamp 是在循环里调用的，里面的 break 能跳出那个循环吗？运行到 clamp(4) 会怎样？'),
  },
];
