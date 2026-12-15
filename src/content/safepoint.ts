import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LLVM_STATEPOINTS_REFERENCE = 'https://llvm.org/docs/Statepoints.html';
export const GO_PREEMPT_REFERENCE = 'https://go.dev/doc/go1.14#runtime';

export const safepointLesson: Lesson = {
  id: 'safepoint',
  number: '45',
  title: T('安全点与栈图'),
  english: 'Safepoints and stack maps',
  question: T('搬动对象的收集器要把程序里的旧地址全部改掉。它怎么知道哪些位置放着地址？又该在哪里停下？'),
  intro: T(
    '原书第 32 讲说，收集器如果要整理或拷贝内存，程序必须停在叫做安全点的地方，而安全点是编译器插入到代码里的。这里用实验 34 的对象程序和会搬动对象的停止-拷贝收集器，看编译器要做三件事：决定在哪里停，在每个停的地方记下哪些位置放着地址（栈图），以及对象地址加偏移量算出来的字段地址怎样跟着对象一起搬。五个版本都真的跑一遍，看别的线程要等多久，以及有没有用到没改过的旧地址。',
  ),
  chapter: '32',
  minutes: 28,
  icon: '‖',
  color: 'blue',
  walkthrough: [
    {
      title: T('对象搬走，地址就变了'),
      body: T(
        '实验 20 的停止-拷贝和标记-整理会把活着的对象挪到别处。原书第 32 讲说，如果收集算法需要整理或拷贝内存，就得停下程序。对象换了地址，程序里所有放着旧地址的地方都要改成新地址：变量、表达式算到一半的临时值、别的对象的字段。字段里的地址收集器自己找得到，它知道每个类有哪些字段是对象；栈帧里哪个位置放着地址，只有编译器知道。本页用停止-拷贝：堆分成两半，收集时把活着的对象复制到另一半，所以每次收集，活着的对象全都换地址。',
      ),
      example: T('“原书的例子”，第 2 次收集：\n  Node#1  @2000 → @1000   head 跟着改\n  Node#5  @2096 → @1032   p 跟着改\n  Node#3  @2032 → @1064   Node#1.next 由收集器改'),
      exampleLanguage: 'text',
    },
    {
      title: T('字段地址：对象地址加偏移量'),
      body: T(
        '原书举的例子是：访问对象的某个成员变量时，它的地址是对象地址加上一个偏移量算出来的；如果收集器改了对象的地址，这段代码还去访问原来的地址，就出错了。本页先把程序降低成像实验 06 那样的指令：对象头 16 字节，之后每个字段 8 字节；读 p.next 先算 t = p + 24，再从 t 读；写 p.next = … 先算出地址，再算右边的值，最后写进去。这样由对象地址算出来的地址叫派生指针（Derived pointer），算它用的对象地址叫基址（Base）。LLVM 的文档说，搬动对象时，收集器要把与它相关的每个派生指针搬到新地址的同样偏移处。',
      ),
      example: T('p.next = new Node(i + junk.v, null);\n  t11 = p + 24               // 先算出字段地址\n  t12 = junk + 16\n  t13 = [t12]                // 读 junk.v\n  t14 = i + t13\n  t15 = null\n  t16 = new Node(t14, t15)   // 可能在这里收集\n  [t11] = t16                // t11 还对吗？'),
      exampleLanguage: 'text',
    },
    {
      title: T('安全点：只在约好的地方停'),
      body: T(
        '原书说，程序必须停在叫做安全点（Safepoint）的地方，在这些地方修改对象的地址，不会破坏程序数据的一致性；安全点是编译器插入到代码中的一个片段。LLVM 文档的说法是：在安全点上，编译后的代码能看到的指针（在寄存器里或栈上）允许被改掉。最自然的安全点是申请对象：堆满了，就在这里收集。调用也要算：收集发生在被调函数里时，调用者这一帧正停在调用上，同样要让收集器改它的地址。',
      ),
      example: T('安全点                 这一帧停在这里时\n  new Node(…)          申请对象，堆满了就当场收集\n  walk(mine, n - 1)    被调函数里收集，外面这一帧停在调用上'),
      exampleLanguage: 'text',
    },
    {
      title: T('栈图：这一刻哪些位置放着地址'),
      body: T(
        '编译器在每个安全点记一张表，叫栈图（Stack map）：这一帧哪些位置放着对象地址，哪些是派生指针、它的基址在哪里。收集器停在安全点上，按栈图找到这些位置，搬完对象再逐个改成新地址；派生指针按基址的新地址加上原来的偏移量重新算出。整数和布尔值不记，收集器也就不会把一个碰巧像地址的整数当成指针。这样确切知道每个地址放在哪里的收集器，叫精确式收集（Precise GC），搬动对象的收集器只能这样做。第一版的栈图按作用域记：作用域里的对象变量全记上，再加上正在用的临时值和字段地址。',
      ),
      example: T('第 13 行 new 处的栈图：\n  按作用域记   head、p、junk、t11（&p.next，基址 p）\n  只记活着的   head、p、t11（&p.next，基址 p）\n第 2 次收集：p    @2096 → @1032\n            t11  @2120 → @1056 = 1032 + 24'),
      exampleLanguage: 'text',
    },
    {
      title: T('别的线程在等：轮询'),
      body: T(
        '原书还说，收集时不仅要停下当前线程，还要停下其他线程，因为其他线程栈里的对象也可能引用了同样的对象，最后就是停下整个世界。别的线程请求收集以后，这个线程要走到下一个安全点才能停；如果它正在一个不申请对象的循环里，大家就得一直等着。本页用“每执行若干条指令，别的线程请求一次收集”来模拟。编译器的办法是在循环跳回开头的回边上、在函数入口插入轮询（Safepoint poll）：检查一下有没有人请求收集，有就停下，每个轮询点也记一张栈图。Go 1.14 的发布说明写道，goroutine 现在可以被异步抢占，因此不含函数调用的循环不再可能让调度器死锁，或者明显拖慢垃圾收集。',
      ),
      example: T('“不申请对象的循环”，每 100 条指令请求一次：\n  只在申请对象处停   最长等 2310 条指令\n  回边和入口轮询     最长等 10 条，检查 201 次'),
      exampleLanguage: 'text',
    },
    {
      title: T('栈图只记活着的引用'),
      body: T(
        '按作用域记的栈图，会把之后不再读的变量也当成根：它指着的对象明明没用了，也要被搬走、留下来。用实验 08 的活跃变量分析，只记之后还会读到的引用，死变量指着的对象就能回收。要注意一点：字段地址还活着时，它的基址也必须算活着，否则收集器没法按基址重算它。LLVM 的文档也说，每个安全点要记下活着的指针，以及它们各自属于哪个对象。',
      ),
      example: T('“死变量撑大了堆”，堆的一半 256 字节：\n  big 指着 6 个节点（192 字节），读完 big.v 就不再用\n  按作用域记   第 11 行内存不够\n  只记活着的   收集 3 次，回收 18 个对象，正常结束'),
      exampleLanguage: 'text',
    },
    {
      title: T('轮询也有代价'),
      body: T(
        '轮询是插进热循环里的额外检查，每转一轮都要做一次。第四版在回边上记一个计数，隔 N 轮才真正检查一次（N 用 poll= 设置），函数入口照旧每次检查。检查少了，等得就久一些；不过每 N 轮总会检查一次，等待仍有上限。本页的轮询不算进指令条数，单独数检查了几次。',
      ),
      example: T('“热循环”，隔 16 轮检查一次：\n  每轮都检查     检查 401 次，最长等 8 条指令\n  隔 16 轮检查   检查 26 次，最长等 188 条指令'),
      exampleLanguage: 'text',
    },
    {
      title: T('为什么不能随时停下'),
      body: T(
        '既然要等，为什么不收到请求就立刻停？因为只有安全点上才有栈图。两个安全点之间，编译器可以把地址放在临时值里，算出字段地址马上就用，不必告诉收集器。第五版故意随时停下：停在别处时，收集器只认得作用域里的变量，不知道临时值和字段地址里也放着地址。LLVM 的文档要求，安全点之后，任何地方都不能再用到没有重新定位的旧指针值。“原书的例子”里，它正好停在 t11 = p + 24 和 [t11] = t16 之间：p 改了，t11 没改，写字段时用到了旧地址。',
      ),
      example: T('第 2 次收集，停在第 13 行的指令中间：\n  p    @2096 → @1032\n  t11  @2120   没改：收集器不知道\n[t11] = t16  → 用到了旧地址 @2120'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('怎样知道做得对'),
      body: T(
        '每个地址都记着它是在第几次收集之后得到的。收集以后再用到没改过的旧地址，立即报错；收集器按栈图读到旧地址，也立即报错。输出、报错和返回值都要和一次从不收集、堆不限大小的执行一致；单元测试还用实验 34 的解释器核对这次参考执行。只在申请对象处停的版本和加了轮询的版本执行的是同一串指令，所以每个请求在后者里都不会比在前者里等得更久，测试也核对了这一点。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        'LLVM 用 statepoint 表示安全点上的调用，把这一刻活着的指针放进 gc-live 操作数里，再用 gc.relocate 给出重新定位以后的指针；gc.relocate 有一个基址操作数，说明派生指针属于哪个对象。它还要求在安全点之后，原来那个没重新定位的值不能再被用到。Go 1.14 让 goroutine 可以被异步抢占，解决的正是不含调用的循环迟迟停不下来的问题。',
      ),
    },
    {
      title: T('停顿有两段'),
      body: T(
        '别的线程感受到的停顿，是“等所有线程走到安全点”加上“收集本身”。实验 35 算的是后一段，分代收集和增量收集都在缩短它；本页算的是前一段，靠的是编译器插轮询的位置。原书说，Java 和 Go 一直在减少垃圾收集带来的停顿，最新的收集器已经把停顿降到几毫秒以内。',
      ),
    },
  ],
  misconception: T(
    '“收集器停下以后，自己把栈扫一遍就能找到所有地址”：栈上的一个数是不是地址、是哪个对象的地址再加多少偏移，只看数值分不出来。搬动对象的收集器必须确切知道每个位置，这正是编译器在安全点上记下的栈图；离开安全点就没有栈图。“随时停下”那一版只认得作用域里的变量，就在写字段时用到了没改的旧地址。',
  ),
  limit: T(
    '输入是实验 34 的对象方言，第一行可以写 // heap size=256 every=40 poll=8：size 是堆每一半的字节数（64–8192），every 是别的线程每隔多少条指令请求一次收集（0–5000，0 表示不请求），poll 是第四版隔几轮回边检查一次（2–64）。对象头 16 字节、每个字段 8 字节，和实验 34 按类型算字节不同。没有真的线程，也没有寄存器：别的线程只用定时请求模拟，临时值和字段地址都放在帧里；一条指令算一步，轮询不算。收集器只有停止-拷贝一种。每个版本最多执行 100000 条指令、创建 5000 个对象、调用 64 层；回放只记录“栈图只记活着的引用”这一版的前 12 次收集。',
  ),
  challenge: T('选“原书的例子”，说出第 2 次收集时 t11 是怎样改成 @1056 的，“随时停下”的一版又为什么写错了地方；再选“不申请对象的循环”，对照前两版的最长等待。'),
  answer: T(
    '第 2 次收集停在第 13 行的 new 上，这里的栈图记着 t11（&p.next，基址 p）。收集器先记下 t11 比 p 多 24 字节（2120 − 2096），把 p 指着的 Node#5 搬到 @1032、改好 p，再把 t11 改成 1032 + 24 = @1056；new 完成以后，[t11] = t16 写进的正是搬过去的 Node#5。“随时停下”的一版在 t11 = p + 24 之后、new 之前就停了：那里不是安全点，没有栈图，收集器只改了作用域里的 head、p、junk，t11 还是 @2120，写字段时用到了旧地址。“不申请对象的循环”里，第一次请求在第 100 条指令，只在申请对象处停的一版要等到循环结束后的 new Box(sum)，等了 2310 条指令；回边加了轮询，每轮都检查，最长只等 10 条。',
  ),
  quiz: {
    question: T('第 13 行先算出 t11 = p + 24（p.next 的地址），再执行 new。new 时收集器把 p 指着的对象搬走了。之后 [t11] = t16 要写对地方，需要什么？'),
    options: [
      T('什么也不用：地址会自动跟着对象走'),
      T('这个 new 的栈图要记下 t11 和它的基址 p，收集器按 p 的新地址加 24 重新算出 t11'),
      T('把 t11 当成普通整数，收集器不用管它'),
    ],
    correct: 1,
    explain: T(
      't11 是由 p 算出来的派生指针。对象搬走以后，只有栈图里记着的位置才会被改：收集器先记下 t11 比 p 多 24 字节，搬完以后按 p 的新地址重新算出 t11。“随时停下”的一版停在没有栈图的地方，t11 没改，写字段时就用到了旧地址。',
    ),
  },
};

export const safepointPresets = [
  {
    id: 'sp-book',
    label: T('原书的例子 · 字段地址跟着对象搬'),
    code: `// heap size=192 every=30 poll=8\n${T('// 原书第 32 讲：字段地址是对象地址加偏移量，对象搬走了，它也得跟着改')}\nclass Node {\n  int v;\n  Node next;\n}\nint main() {\n  Node head = new Node(0, null);\n  Node p = head;\n  int i = 1;\n  while (i < 5) {\n    Node junk = new Node(i * 100, null);\n    p.next = new Node(i + junk.v, null);\n    p = p.next;\n    i = i + 1;\n  }\n  int sum = 0;\n  p = head;\n  i = 0;\n  while (i < 5) {\n    sum = sum + p.v;\n    p = p.next;\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('第 13 行先算出 p.next 的地址，再申请新对象。申请时堆满了，p 指着的对象被搬走，这个地址怎么办？'),
  },
  {
    id: 'sp-loop',
    label: T('不申请对象的循环 · 别的线程一直等'),
    code: `// heap size=256 every=100 poll=8\n${T('// 循环里没有 new：只在申请对象处停，别的线程要等到循环结束')}\nclass Box {\n  int v;\n}\nint main() {\n  Box b = new Box(3);\n  int sum = 0;\n  int i = 0;\n  while (i < 200) {\n    sum = sum + b.v * i;\n    i = i + 1;\n  }\n  Box c = new Box(sum);\n  print(c.v);\n  return 0;\n}`,
    prediction: T('别的线程每 100 条指令请求一次收集。只在 new 处停，第一次请求要等多久？回边加了轮询以后呢？'),
  },
  {
    id: 'sp-recursion',
    label: T('没有循环的递归 · 函数入口的轮询'),
    code: `// heap size=128 every=50 poll=8\n${T('// 递归里既没有循环也没有 new：只能靠函数入口的轮询停下')}\nclass Box {\n  int v;\n}\nint fib(int n) {\n  if (n < 2) {\n    return n;\n  }\n  return fib(n - 1) + fib(n - 2);\n}\nint main() {\n  Box b = new Box(fib(12));\n  print(b.v);\n  return 0;\n}`,
    prediction: T('fib 里没有循环，回边的轮询帮不上忙。哪里的轮询能让别的线程少等？'),
  },
  {
    id: 'sp-dead',
    label: T('死变量撑大了堆 · 只记活着的引用'),
    code: `// heap size=256 every=0 poll=8\n${T('// big 读完第一个值就不再用，可它还在作用域里')}\nclass Node {\n  int v;\n  Node next;\n}\nNode build(int n) {\n  Node list = null;\n  int i = 0;\n  while (i < n) {\n    list = new Node(i, list);\n    i = i + 1;\n  }\n  return list;\n}\nint main() {\n  Node big = build(6);\n  int first = big.v;\n  int sum = 0;\n  int i = 0;\n  while (i < 6) {\n    Node t = build(3);\n    sum = sum + t.v;\n    i = i + 1;\n  }\n  print(first + sum);\n  return 0;\n}`,
    prediction: T('big 的 6 个节点占 192 字节，堆的一半是 256 字节。栈图按作用域记和只记活着的引用，哪一版会内存不够？'),
  },
  {
    id: 'sp-frames',
    label: T('每一帧都要栈图 · 停在最里面的 new'),
    code: `// heap size=192 every=0 poll=8\n${T('// 收集发生在最深的一层，外面每一帧都停在调用上，用调用点的栈图')}\nclass Node {\n  int v;\n  Node next;\n}\nclass Pair {\n  Node a;\n  Node b;\n}\nint walk(Node keep, int n) {\n  if (n == 0) {\n    Pair p = new Pair(new Node(7, null), new Node(8, keep));\n    return p.a.v + p.b.next.v;\n  }\n  Node mine = new Node(n, keep);\n  int r = walk(mine, n - 1);\n  return r + mine.v;\n}\nint main() {\n  int x = new Node(99, null).v;\n  print(walk(new Node(100, null), 2) + x);\n  return 0;\n}`,
    prediction: T('收集时有 4 层调用。外面三层停在哪里？它们的栈图各记了什么？'),
  },
  {
    id: 'sp-global',
    label: T('全局变量也是根'),
    code: `// heap size=160 every=0 poll=8\n${T('// keep 是全局变量：不在任何一帧里，收集器每次都从它出发')}\nclass Node {\n  int v;\n  Node next;\n}\nNode keep = null;\nint remember(int v) {\n  keep = new Node(v, keep);\n  return v;\n}\nint main() {\n  int i = 0;\n  int sum = 0;\n  while (i < 10) {\n    Node t = new Node(i, null);\n    sum = sum + t.v;\n    if (i / 3 * 3 == i) {\n      sum = sum + remember(i);\n    }\n    i = i + 1;\n  }\n  print(sum + keep.v + keep.next.v);\n  return 0;\n}`,
    prediction: T('10 个临时节点、4 个存进 keep 的节点。每次收集后堆里还剩几个？'),
  },
  {
    id: 'sp-strip',
    label: T('热循环 · 隔 16 轮才轮询'),
    code: `// heap size=256 every=200 poll=16\n${T('// 每轮都检查一次太费：隔 16 轮才检查，代价是等得久一些')}\nclass Box {\n  int v;\n}\nint main() {\n  Box total = new Box(0);\n  int i = 0;\n  while (i < 400) {\n    total.v = total.v + i;\n    i = i + 1;\n  }\n  print(total.v);\n  return 0;\n}`,
    prediction: T('每轮检查和隔 16 轮检查，各检查多少次？最长等待差多少？'),
  },
  {
    id: 'sp-anywhere',
    label: T('随时停下 · 写字段只差一步'),
    code: `// heap size=256 every=7 poll=8\n${T('// 收到请求立刻停：算好了 &a.x 还没写进去，对象就被搬走了')}\nclass Point {\n  int x;\n  int y;\n}\nint main() {\n  Point a = new Point(1, 2);\n  int sum = 0;\n  int i = 0;\n  while (i < 20) {\n    a.x = a.y + i;\n    sum = sum + a.x;\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('随时停下不用等，也不用轮询。为什么它会在第 12 行出错？'),
  },
];
