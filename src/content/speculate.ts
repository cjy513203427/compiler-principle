import type { Lesson } from './lessons';
import { T } from '../i18n';

export const V8_SPECULATION_REFERENCE =
  'https://benediktmeurer.de/2017/12/13/an-introduction-to-speculative-optimization-in-v8/';
export const GRAAL_FRAME_STATE_REFERENCE =
  'https://github.com/oracle/graal/blob/master/compiler/src/jdk.graal.compiler/src/jdk/graal/compiler/nodes/FrameState.java';

export const speculateLesson: Lesson = {
  id: 'speculate',
  number: '37',
  title: T('推测优化与逆优化'),
  english: 'Speculative optimization and deoptimization',
  question: T('只编译常走的那一边，遇到没见过的情况怎么办？'),
  intro: T(
    '实验 16 的函数一直由解释器执行。原书第 15 讲说，Java 的 JIT 编译器会根据运行时收集的统计信息做优化：一个分支从来没走过，就只编译另一边；真遇到了，再退回解释器。这一页让同一个函数程序先由解释器执行并记下次数，函数热了就编译，把冷的一边换成守卫，去掉冷的一边以后再做常量传播和无用代码删除；守卫失败时，按帧状态把局部变量交还解释器。同一个程序还交给“只解释”“编译但不推测”和一个故意漏掉常量的做法，对照输出、执行的条数和逆优化次数。',
  ),
  chapter: '15',
  minutes: 24,
  icon: '↩',
  color: 'rose',
  walkthrough: [
    {
      title: T('先解释，再编译：AOT 与 JIT'),
      body: T(
        '实验 16 的函数先编译成字节码，再由解释器一条一条执行：每执行一条，都要先看操作码、再跳到处理它的代码，比直接执行机器码慢。一种办法是在运行之前把整个程序编译成机器码，叫提前编译（Ahead-of-time，AOT）。另一种办法是先解释执行，同时看哪些函数被调用得多，只把这些函数在运行时编译成机器码，叫即时编译（Just-in-time，JIT），Java 虚拟机就是这样。原书第 15 讲说，JIT 还有一个 AOT 没有的优势：它能根据运行时收集的统计信息来做优化。',
      ),
    },
    {
      title: T('边执行边记账：剖析'),
      body: T(
        '要知道哪些函数值得编译、编译时可以怎样优化，解释器在执行时顺便记账：每个函数被调用了几次，每个 if / while 的条件这次是真还是假。这叫剖析（Profiling），记下的数据叫剖析信息。一个函数被解释执行了足够多次，就成了“热”的函数，下一次调用之前把它编译掉。本页用第一行的 // jit hot=100 设定次数：被解释执行满 100 次，第 101 次调用改用编译代码。默认预设里，原书的 atLeastTen 在前 100 次调用时参数都在 0 到 9 之间。',
      ),
      example: T('atLeastTen 被解释执行 100 次\nif (a < 10)   为真 100 次   为假 0 次'),
      exampleLanguage: 'text',
    },
    {
      title: T('推测：只编译走过的一边'),
      body: T(
        'atLeastTen 在 a < 10 时返回 10，否则返回 a。剖析信息说 a 总是小于 10，编译器就推测以后也是这样，只编译 return 10 这一边。这叫推测优化（Speculative optimization），原书叫“基于推理的优化”。推测可能落空，所以条件判断并没有消失，而是换成一个守卫（Guard）：守卫照样算出 a < 10，和推测一样就往下执行；不一样就不再执行这段编译代码。编译结果是实验 23 那样的三地址代码，另一边没有生成任何指令，从 4 条变成 3 条。原书说，对只用来输出调试信息的分支，这样做就根本不用生成代码。',
      ),
      example: T(
        '不推测                  推测 a < 10 总是真\nt0 = a < 10              t0 = a < 10\nifFalse t0 goto L7       guard t0 == true else deopt #0\nreturn 10                return 10\nL7:\nreturn a',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('推测落空：逆优化'),
      body: T(
        '默认预设最后调用 atLeastTen(25)。守卫算出 a < 10 是 false，和推测不符：这次调用从编译代码退回解释器，从字节码里 else 那一边的开头接着执行，返回 25。这叫逆优化（Deoptimization）。原书说，遇到推测以外的情况就会导致逆优化；V8 的文章也说，检查一旦失败，就回去解释执行字节码。这一版编译代码随即作废，函数要重新被解释执行、重新剖析，热了再编译。本页还规定，推测失败过的地方以后不再推测：V8 的文章提到，剖析信息只能往前变、不能退回去，否则会反复优化、逆优化。',
      ),
      example: T('atLeastTen(25)：guard t0 == true，这次 t0 是 false\n→ 逆优化到字节码 7（else 那一边的开头），a = 25\n→ 解释器执行 return a，返回 25'),
      exampleLanguage: 'text',
    },
    {
      title: T('帧状态：回到解释器要带上什么'),
      body: T(
        '退回解释器时，解释器要知道从哪条字节码接着执行，以及这时每个局部变量的值、操作数栈里有什么。编译器在每个守卫上把这些记下来，叫帧状态（Frame state）。原书展示的 Graal 中间表示里就有 FrameState 节点；Graal 源码的注释说，它记录某一点的局部变量、操作数栈和锁住的对象，可以用于逆优化。本页的守卫都在 if / while 的条件处，这时操作数栈正好是空的，也没有锁，所以帧状态只记两样：回到哪条字节码，以及每个局部变量是取编译代码里某个变量的值，还是直接取一个常量。',
      ),
      example: T('#0 → pc 7: a = a\n回到字节码 7；解释器的 a 取编译代码里变量 a 的值'),
      exampleLanguage: 'text',
    },
    {
      title: T('去掉一边以后，常量变多了'),
      body: T(
        '推测还会带来新的优化机会。原书举的是逃逸分析：去掉让对象逃逸的那一边，剩下的路上对象就不逃逸了。本页用实验 08 的条件常量传播演示同样的道理。“推测带来新的常量”预设里，rate 先是 10，vip 为真时再减 2。不推测时，两条路在 return 前汇合，rate 可能是 10 也可能是 8，只能照常读取；推测 vip 总是假以后，只剩一条路，rate 一定是 10，qty * rate 直接写成 qty * 10。给 rate 赋值的指令没人读了，按无用代码删除可以去掉。可守卫一旦失败，解释器要接着执行 rate = rate - 2，需要 rate 的值，所以帧状态直接记下常量 rate = 10。',
      ),
      example: T(
        '不推测                  推测 vip 总是假\nrate = 10                guard vip == false else deopt #0\nifFalse vip goto L8      t1 = qty * 10\nrate = 8                 return t1\nL8:\nt1 = qty * rate          帧状态 #0 → pc 4: qty = qty, vip = vip, rate = 10\nreturn t1',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('剖析信息只是过去'),
      body: T(
        '推测靠的是过去的记录，记录可能骗人。原书的另一个实验里，i 从 1 开始递增，上万次调用里只有 9 次小于 10，编译器还是只编译了 a 不小于 10 的一边。本页用第一行的 rare 模拟这种做法：某一边走过的次数不超过 rare%，也当作冷的一边。“1000 次里只有 9 次小于 10”预设用 rare=1，9 / 1000 = 0.9%，于是只编译 return a。比例放得太宽也有风险：“循环出口也成了冷的一边”预设里，每次调用循环 30 轮、只在最后一次条件为假，rare=5 时 20 / 620 约 3.2%，循环出口也被当成冷的一边，第一次进入编译代码就在循环出口逆优化。',
      ),
      example: T('rare=1：a < 10 为真 9 次、为假 991 次，9 / 1000 ≤ 1%，只编译“假”的一边\nrare=5：k < n 为真 600 次、为假 20 次，20 / 620 ≤ 5%，循环出口也成了冷的一边'),
      exampleLanguage: 'text',
    },
    {
      title: T('什么时候推测划算'),
      body: T(
        '推测让编译代码更小，还能多做优化；代价是每次都要执行守卫，推测落空时还要逆优化、重新剖析、再编译一次。本页没有真实的机器码，只数条数：解释器执行的字节码、编译代码执行的指令、守卫和逆优化的次数。同一个程序还交给“只解释”和“编译但不推测”各跑一遍，三种做法的输出和报错必须完全一致。原书总结说，基于运行时统计信息的推测，有时能比只靠静态分析的 AOT 生成性能更高的代码，所以现代编译技术强调“全生命周期”的优化，AOT 生成的代码也可以在运行时再由 JIT 优化。',
      ),
    },
  ],
  note: [
    {
      title: T('守卫失败后接着执行哪条字节码'),
      body: T(
        '推测“总是真”的守卫失败时，接着执行假的那一边，也就是 BR_FALSE 跳转的目标；推测“总是假”的守卫失败时，接着执行真的那一边，也就是 BR_FALSE 的下一条。if 和 while 的条件都在语句开头算，算完操作数栈正好是空的，所以帧状态只要局部变量。临时变量 t0、t1 只活在一条语句里，不用交还。',
      ),
    },
    {
      title: T('帧状态让值活得更久'),
      body: T(
        '无用代码删除原来只看后面有没有指令读这个值；有了守卫，帧状态也算一个读者。帧状态里写成变量的局部变量，赋值指令不能删；写成常量的才可以删。“逆优化时漏掉常量”那一遍故意只交还变量、不交还常量：在“推测带来新的常量”预设里，它逆优化以后读不到 rate，报错退出。',
      ),
    },
    {
      title: T('真实的 JIT 推测得更多'),
      body: T(
        'V8 在解释执行时记下每个运算见过什么样的值，比如 x + y 只见过数字，优化代码就只处理数字，并先检查 x 和 y 确实是数字；检查失败同样逆优化。原书讲内联时还提到多态内联：统计虚方法调用实际用到了哪几个实现，分别内联，开头按对象类型选一个，都不匹配时退回普通的虚方法调用；实验 46 专门做这一种。本页只推测条件的真假。',
      ),
    },
  ],
  misconception: T(
    '“逆优化说明编译器出错了”不对：推测本来就可能落空，守卫和帧状态就是为这种情况准备的，逆优化以后程序的结果和只解释完全一样，只是这次调用慢一些。另一个误解是“冷的一边被删掉了，程序再也走不到那里”：编译代码里没有它，字节码里一直都有，解释器照样能执行。',
  ),
  limit: T(
    '输入是实验 16 的函数方言，第一行可写 // jit hot=100 rare=0（hot 是编译之前要解释执行的次数，1–5000；rare 是冷的一边最多占的百分比，0–20）。只编译函数，顶层代码一直由解释器执行；不做栈上替换（OSR），一次调用开始以后不会中途换成编译代码。只推测条件的真假，不推测类型、数值或调用目标，也不做推测内联和分层编译。栈上替换和分层编译见实验 78。编译代码是三地址代码，由本页的执行器执行，只数条数，不估算真实时间。剖析只在解释执行时进行；推测失败过的地方之后不再推测。每种做法最多执行 200000 条，调用最多 32 层，回放最多列出 40 次编译和逆优化。',
  ),
  challenge: T(
    '用默认预设看第 1 版编译代码：为什么只有 3 条指令？最后传入 25 时，帧状态 #0 让解释器从哪条字节码接着执行，a 是多少？再选“推测带来新的常量”，说说推测编译为什么能写成 qty * 10，以及“逆优化时漏掉常量”那一遍为什么报错。',
  ),
  answer: T(
    '前 100 次调用 a 都小于 10，a < 10 为真 100 次、为假 0 次，编译器推测它总是真：条件跳转换成守卫，else 那一边的 return a 不生成代码，剩下 t0 = a < 10、guard 和 return 10 三条。传入 25 时守卫失败，帧状态 #0 让解释器从字节码 7，也就是 else 那一边的开头接着执行，a 取编译代码里变量 a 的值 25，返回 25。“推测带来新的常量”里，去掉 vip 为真的一边以后，return 之前只剩 rate = 10 这一条路，条件常量传播把 qty * rate 折叠成 qty * 10，rate = 10 这条赋值没人读了，被删掉；帧状态 #0 直接记下 rate = 10。最后一次 vip 为真，守卫失败，解释器接着执行 rate = rate - 2，需要 rate。漏掉常量的那一遍只交还了 qty 和 vip，读 rate 时报“读取未初始化局部变量”。',
  ),
  quiz: {
    question: T('推测编译以后，第一次遇到剖析时从没出现过的情况，会怎样？'),
    options: [T('编译代码照常往下执行，结果可能出错'), T('守卫发现推测不成立，逆优化回解释器接着执行'), T('程序报错退出，需要重新运行')],
    correct: 1,
    explain: T(
      '守卫照样算出条件，和推测不符时，就按帧状态把局部变量交还解释器，从对应的字节码接着执行，结果和只解释一样。这一版编译代码随后作废，函数再热起来时重新编译，这一处不再推测。',
    ),
  },
};

const AT_LEAST_TEN = 'int atLeastTen(int a) {\n  if (a < 10) {\n    return 10;\n  } else {\n    return a;\n  }\n}\n';

export const speculatePresets = [
  {
    id: 'spec-book',
    label: T('原书的 atLeastTen · 参数总小于 10'),
    code: `// jit hot=100 rare=0\n${AT_LEAST_TEN}int i = 0;\nint sum = 0;\nwhile (i < 300) {\n  i = i + 1;\n  sum = sum + atLeastTen(i - i / 10 * 10);\n}\nprint(sum);\nprint(atLeastTen(25));`,
    prediction: T('前 100 次调用的参数都在 0 到 9 之间。编译时哪一边不生成代码？最后传入 25 时会怎样？'),
  },
  {
    id: 'spec-rare',
    label: T('原书的 atLeastTen · 1000 次里只有 9 次小于 10'),
    code: `// jit hot=1000 rare=1\n${AT_LEAST_TEN}int i = 0;\nint sum = 0;\nwhile (i < 2000) {\n  i = i + 1;\n  sum = sum + atLeastTen(i);\n}\nprint(sum);`,
    prediction: T('a < 10 在前 1000 次调用里只成立 9 次。比例不超过 1% 就当作冷的一边，编译出来的代码只剩哪一句？'),
  },
  {
    id: 'spec-debug',
    label: T('只用来调试的分支 · 不生成代码'),
    code: '// jit hot=50 rare=0\nint step(int x, bool debug) {\n  int y = x * 3 + 1;\n  if (debug) {\n    print(x);\n    print(y);\n  }\n  return y;\n}\nint i = 0;\nint total = 0;\nwhile (i < 200) {\n  total = total + step(i, false);\n  i = i + 1;\n}\nprint(total);',
    prediction: T('debug 从来都是 false。推测编译比不推测的编译少几条指令？'),
  },
  {
    id: 'spec-constant',
    label: T('推测带来新的常量 · 帧状态要记下它'),
    code: '// jit hot=50 rare=0\nint price(int qty, bool vip) {\n  int rate = 10;\n  if (vip) {\n    rate = rate - 2;\n  }\n  return qty * rate;\n}\nint i = 1;\nint sum = 0;\nwhile (i <= 100) {\n  sum = sum + price(i, false);\n  i = i + 1;\n}\nprint(sum);\nprint(price(5, true));',
    prediction: T('去掉 vip 那一边以后，rate 在 return 处是常量吗？最后一次 vip 为 true 时，解释器从哪里拿到 rate 的值？'),
  },
  {
    id: 'spec-recompile',
    label: T('推测失败以后 · 重新剖析再编译'),
    code: '// jit hot=50 rare=0\nint magnitude(int x) {\n  if (x < 0) {\n    return 0 - x;\n  }\n  return x;\n}\nint i = 0;\nint sum = 0;\nwhile (i < 200) {\n  int x = i;\n  if (i >= 100) {\n    x = 0 - i;\n  }\n  sum = sum + magnitude(x);\n  i = i + 1;\n}\nprint(sum);',
    prediction: T('前 100 次参数都不是负数，后 100 次都是负数。会逆优化几次？第 2 版还推测吗？'),
  },
  {
    id: 'spec-loop',
    label: T('比例阈值的风险 · 循环出口也成了冷的一边'),
    code: '// jit hot=20 rare=5\nint sumTo(int n) {\n  int s = 0;\n  int k = 0;\n  while (k < n) {\n    k = k + 1;\n    s = s + k;\n  }\n  return s;\n}\nint i = 0;\nint total = 0;\nwhile (i < 60) {\n  total = total + sumTo(30);\n  i = i + 1;\n}\nprint(total);',
    prediction: T('每次调用循环 30 轮，只在最后一次条件为假。rare=5 时，编译出来的循环还能正常结束吗？'),
  },
  {
    id: 'spec-both',
    label: T('两边都常走 · 没有可推测的'),
    code: '// jit hot=30 rare=0\nint collatz(int n) {\n  if (n / 2 * 2 == n) {\n    return n / 2;\n  }\n  return 3 * n + 1;\n}\nint n = 27;\nint steps = 0;\nwhile (n != 1) {\n  n = collatz(n);\n  steps = steps + 1;\n}\nprint(steps);',
    prediction: T('奇数、偶数都常出现。推测编译和不推测的编译有区别吗？'),
  },
];
