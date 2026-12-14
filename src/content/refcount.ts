import type { Lesson } from './lessons';
import { T } from '../i18n';

export const CLANG_ARC_REFERENCE = 'https://clang.llvm.org/docs/AutomaticReferenceCounting.html';
export const PYTHON_BORROW_REFERENCE = 'https://docs.python.org/3/library/dis.html#opcode-LOAD_FAST_BORROW';
export const LEAN_RC_REFERENCE = 'https://arxiv.org/abs/1908.05647';

export const refcountLesson: Lesson = {
  id: 'refcount',
  number: '44',
  title: T('引用计数的插入与省略'),
  english: 'Compiler-inserted reference counting',
  question: T('引用计数要靠一次次 +1、−1 维持，这些加减由谁写进程序？哪些可以省掉？'),
  intro: T(
    '原书第 32 讲说，Python 的解释器执行字节码时自动增减对象的引用数；编译成机器码的语言，就要由编译器生成做增减的指令。这里先把实验 34 的对象程序按最朴素的规矩插入 +1 和 −1，再一步步省掉多余的：删掉中间什么都不会发生的一对，调用者拿着对象时把它借给函数，变量最后一次使用时直接转交。每个版本都带着真实的计数执行一遍，看有没有用到已经回收的对象、有没有泄漏。',
  ),
  chapter: '32',
  minutes: 28,
  icon: '±',
  color: 'green',
  walkthrough: [
    {
      title: T('谁来加减计数'),
      body: T(
        '实验 20 的引用计数（Reference counting）在每个对象里记下有多少地方指着它，计数降到 0 就立即回收。原书第 32 讲说，Python 由解释器负责：执行字节码时，根据不同的指令自动增加或减少对象里的 ob_refcnt，编译器只要生成字节码就行。编译成机器码的语言没有解释器替它做，就要由编译器在程序里插入做增减的指令，原书提到的 Swift 和方舟编译器都用引用计数。本页用实验 34 的对象方言，+1 表示增加计数（retain），−1 表示减少计数（release）。',
      ),
      example: T('Point q = p;      // q 也指着这个对象：+1\nq = null;         // q 不再指着它：旧值 −1\n                  // 计数降到 0：立即回收'),
    },
    {
      title: T('朴素插入：每多一个持有者就 +1'),
      body: T(
        '最朴素的规矩是：凡是拿着引用的地方都算一个持有者（Owner）。变量、字段、全局变量当然算；表达式算到一半的值也算，比如 p.x 先把 p 读出来，读完字段才用完。于是每读出一个引用就 +1，用完、被覆盖、离开作用域就 −1。传参也一样：实参交给形参时 +1，形参在函数结束时 −1。返回值要先 +1 再离开函数，否则局部变量一离开作用域，对象可能就被回收了。Clang 的 ARC 规范对“返回已保留的值”的函数也是这样规定的：在计算 return 的值时就 retain，然后才离开所有局部作用域。',
      ),
      example: T('int area(Rect r) {     // 进入：实参 +1，交给 r\n  return r.w * r.h;    // 读 r.w：+1 r（暂存）、−1 r（用完）\n}                      // 读 r.h：又是一对\n                       // 返回前：−1 r（形参，函数结束）'),
    },
    {
      title: T('先加后减'),
      body: T(
        '顺序很要紧。n = n.next 要先给新值 +1，再给旧值 −1：如果先减，旧的 n 可能就此回收，它的字段跟着各减 1，n.next 指着的对象也可能一起回收，接下来存进 n 的就是已经回收的对象。读 p.next.x 也一样，要先给 p.next 加 1，再减掉暂存的 p。本页插入的加减总是先 +1 后 −1；执行时还会检查，用到已经回收的对象，或者对它再减 1，都立即报错。',
      ),
      example: T('n = n.next;\n// +1 n.next    先拿住新值\n// −1 旧的 n    旧值可能就此回收\n// n 改指新值'),
    },
    {
      title: T('成对消去：中间什么都不会发生'),
      body: T(
        '朴素插入里有很多对 +1、−1，中间什么都没发生，比如读 p.x 时暂存的 p。中间没有任何东西能让计数减少，删掉这一对，计数只是少算了一会儿，不会因此降到 0。Clang 的 ARC 规范允许去掉这样的一对：对同一个对象先 retain 后 release，中间没有对它的 release。可编译时不知道两个变量是不是指着同一个对象，调用的函数里又可能做任何 −1，所以本页的条件更保守：同一条语句里，中间没有调用，也没有任何 −1。写字段时要先减掉旧值，那个 −1 夹在中间，暂存的那一对就删不掉。',
      ),
      example: T('print(p.x + p.y);\n// +1 p  读 x  −1 p     中间没有 −1：删掉\np.left = new Box(1);\n// +1 p  new  −1 旧的 p.left  写入  −1 p\n//            夹着一个 −1：删不掉'),
    },
    {
      title: T('借用：调用者拿着就不用加'),
      body: T(
        '原书举的例子是：调用者把一个对象通过参数传给函数，调用期间调用者一直引用着它，它不会成为垃圾，进入和退出函数时给它做的增减就可以省掉。这叫借用，形参拿着的是借用引用（Borrowed reference）：指着对象，但不算一个持有者。本页把函数里从不重新赋值的形参都改成借用；被重新赋值的形参仍由函数自己拿着，进出照样加减。同样的道理也用在一条语句里：本地变量拿着对象，读 p.x 时就不必暂存。Objective-C 的 ARC 默认就这样传参，Clang 的规范说函数总是按 +0 传递对象；CPython 3.14 加了 LOAD_FAST_BORROW 指令，把局部变量的借用引用压到栈上；Ullrich 和 de Moura 在 IFL 2019 的论文里描述的一个纯函数式语言编译器，还会自动推断哪些形参可以借用。',
      ),
      example: T('int area(Rect r) {    // r 是借用的：进出都不加减\n  return r.w * r.h;\n}\nprint(area(a));       // a 是 main 的本地变量，\n                      // 调用期间一直拿着这个 Rect'),
    },
    {
      title: T('只有改不掉的变量才靠得住'),
      body: T(
        '“调用者拿着”要靠得住：被调函数改不了调用者的本地变量，却改得了全局变量和对象的字段。实参如果是全局变量 cur，被调函数里一句 cur = null 就可能让计数降到 0，借来的形参指着的就是已经回收的对象。所以传全局变量、字段，或者 new、函数调用刚算出来的值时，调用者要在调用期间拿着：调用前 +1，调用后 −1。本页的“不保护的借用”故意省掉这一对，执行到 b.v 就会报错。',
      ),
      example: T('Box cur = null;\nint use(Box b) {\n  cur = null;       // 全局变量不再指着它\n  return b.v;       // 借来的 b：对象还在吗？\n}\nprint(use(cur));    // 借用：+1 cur（调用期间拿着）\n                    //       −1 cur（调用结束）'),
    },
    {
      title: T('最后一次使用时转交'),
      body: T(
        'q = p 要给对象 +1，因为 p 和 q 都拿着它。可如果 p 之后再也不读，p 那一份就白占着，要等 p 离开作用域才减掉。编译器可以用实验 09 的活跃变量分析（Liveness）找出变量最后一次被读的地方：这时直接把 p 的那一份转给 q，不再 +1，p 清空；p 离开作用域时的 −1 遇到空变量什么也不做。return n 也一样，局部变量 n 交出去以后再也用不到。对象还可能更早回收：变量不再替它多算一份，最后一个持有者一放手就收回。',
      ),
      example: T('Node push(Node head, int v) {\n  Node n = new Node(v, head);\n  return n;           // n 以后不再读：\n}                     //   不 +1，直接交给调用者\n                      //   −1 n（离开作用域）遇到空变量'),
    },
    {
      title: T('哪些计数要加锁'),
      body: T(
        '原书还指出，多线程时，几个线程可能同时改同一个对象的计数，要用锁防止冲突，频繁加锁会降低性能；现在的处理器多用原子操作（Atomic operation）来加减，代价同样比普通加减高。编译器可以做逃逸分析（实验 34）：不逃逸、或者只是作为参数传给别的函数的对象，不可能被别的线程访问，计数可以不加锁。本页没有线程，只按实验 34 的分析结果数一数：碰到 GlobalEscape 对象的加减要加锁，其余不用。逃逸分析按 new 的位置判断，同一处 new 出来的对象，只要有一个存进了全局变量，就全都算 GlobalEscape。',
      ),
      example: T('Point p = new Point(i, i + 1);  // 有一轮存进 last：\nif (i == 3) {                   //   这处 new 的对象都要加锁\n  last = p;\n}\nPoint q = new Point(5, 5);      // 只传给 norm：不用加锁'),
    },
  ],
  note: [
    {
      title: T('怎样知道省得对'),
      body: T(
        '五个版本都带着真实的计数执行一遍：用到已经回收的对象、对它再减 1，都立即报错；main 返回后全局变量各减 1，再看每个没回收的对象：计数比指着它的字段多，就是泄漏；只被别的没回收的对象指着，是引用计数回收不了的循环。输出和报错还要和完全不计数的执行一致。转交以后，对象只会更早、不会更晚回收，对照表也会核对这一点。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        'Objective-C 的 ARC 默认按 +0 传参，相当于借用；标了 ns_consumed 的形参由调用者先 retain，函数结束时 release，相当于本页函数自己拿着的形参。CPython 3.14 的 LOAD_FAST_BORROW 是解释器这边的借用。Ullrich 和 de Moura 在 IFL 2019 的论文里，为一门严格求值的纯函数式语言写了新的编译器，用借用引用减少计数的更新，并用启发式规则自动推断借用标注。原书建议研究 Swift 和方舟编译器时，留意它们对引用计数做了哪些优化。',
      ),
    },
    {
      title: T('引用计数的代价'),
      body: T(
        '原书说，引用计数实现简单，能边运行边回收，不用为了收集停下程序；可程序引用一个对象的前后都要修改计数，还有多线程竞争的可能，开销比较大，而且回收不了循环引用（实验 20）。省掉多余的加减、少加锁，降的就是这份开销；循环要靠 Python 那样的循环检测，或者追踪式的收集。',
      ),
    },
  ],
  misconception: T(
    '“调用者手里有这个对象，就可以不加 1 直接借出去”：只有被调函数改不掉的东西才算数。调用者的本地变量改不掉；全局变量和对象的字段，被调函数一句赋值就能让计数降到 0。“调用期间改掉全局变量”和“调用期间改掉字段”两个预设里，不保护的借用都在被调函数读字段时用到了已经回收的对象。',
  ),
  limit: T(
    '输入是实验 34 的对象方言：类只有字段，没有方法、继承和数组，对象引用不能比较。没有线程：要不要加锁只是按实验 34 的逃逸分析数出来，不改变执行。计数放在每个对象里，对 null 的加减不做也不算。成对消去只看同一条语句；借用只看形参在函数里有没有被重新赋值；转交只用于本地变量和函数自己拿着的形参，按活跃变量分析判断，不区分走哪条路。不做循环检测，循环引用只报告出来。每个版本最多执行 20000 条语句、创建 5000 个对象、调用 64 层，回放只记录朴素插入的前 40 步。',
  ),
  challenge: T('选“调用期间改掉全局变量”，说出借用版本为什么在调用前后各加了一次加减，不保护的借用又在哪里出错；再选“沿着链表往下走”，说说转交以后为什么有 3 个对象更早回收。'),
  answer: T(
    'use 的形参 b 从不重新赋值，借用版本让它借用；可实参 cur 是全局变量，use 里 cur = null 会减掉它的一份，所以调用者在调用前 +1、调用后 −1：cur = null 时计数从 2 降到 1，调用结束才降到 0、回收 Box#1。不保护的借用省掉了这一对，cur = null 时计数从 1 降到 0，Box#1 当场回收，return b.v 报错“Box#1 已经回收，程序却还在读它的字段 v”。链表那边，sum(list, 3) 之后 list 再也不读，转交版本把 list 那一份直接交给形参 n；sum 给 n 重新赋值，n 由函数自己拿着。每次 n = n.next 减掉旧节点时，它的计数从 1 降到 0，当场回收；朴素插入里 list 还拿着链表头，3 个节点要等 main 结束才回收。',
  ),
  quiz: {
    question: T('print(use(cur)) 里 cur 是全局变量，use 的形参 b 从不重新赋值、是借用的。借用版本为什么还要在调用前 +1、调用后 −1？'),
    options: [
      T('use 能改掉全局变量 cur，对象可能只剩借来的 b 指着，而借用不算持有者'),
      T('GlobalEscape 的对象每次加减都要加锁'),
      T('借用的形参在函数结束时还要 −1'),
    ],
    correct: 0,
    explain: T(
      '借用靠的是“调用期间有人拿着”。本地变量被调函数改不掉，可全局变量改得掉：use 里 cur = null 以后，如果调用者没有另外拿着一份，计数就降到 0。所以传全局变量、字段或刚算出来的值时，调用者要自己在调用期间拿着；“不保护的借用”省掉这一对，就在 b.v 用到了已经回收的对象。',
    ),
  },
};

export const refcountPresets = [
  {
    id: 'rc-book',
    label: T('引用计数 · 调用期间不用加减'),
    code: `${T('// 原书第 32 讲：调用期间调用者拿着对象，进出函数时的加减可以省掉')}\nclass Rect {\n  int w;\n  int h;\n}\nint area(Rect r) {\n  return r.w * r.h;\n}\nint main() {\n  Rect a = new Rect(3, 4);\n  int sum = 0;\n  int i = 0;\n  while (i < 5) {\n    sum = sum + area(a);\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('调用 5 次 area，朴素插入每次要做几次加减？借用以后还剩几次？'),
  },
  {
    id: 'rc-chain',
    label: T('引用计数 · 沿着链表往下走'),
    code: `${T('// n = n.next：先给新值 +1，再给旧值 −1')}\nclass Node {\n  int v;\n  Node next;\n}\nint sum(Node n, int k) {\n  int s = 0;\n  while (k > 0) {\n    s = s + n.v;\n    n = n.next;\n    k = k - 1;\n  }\n  return s;\n}\nint main() {\n  Node list = new Node(1, new Node(2, new Node(3, null)));\n  print(sum(list, 3));\n  return 0;\n}`,
    prediction: T('sum 给形参 n 重新赋值，n 还能借用吗？链表的三个节点什么时候回收？'),
  },
  {
    id: 'rc-store',
    label: T('引用计数 · 写字段时的暂存'),
    code: `${T('// 写字段要先减掉旧值，夹在中间的 −1 让暂存的那一对删不掉')}\nclass Box {\n  int v;\n}\nclass Pair {\n  Box left;\n  Box right;\n}\nint main() {\n  Pair p = new Pair(new Box(1), new Box(2));\n  int i = 0;\n  while (i < 3) {\n    p.left = new Box(i * 10);\n    p.right = p.left;\n    i = i + 1;\n  }\n  print(p.left.v + p.right.v);\n  return 0;\n}`,
    prediction: T('p.left = … 里暂存 p 的 +1、−1，成对消去删得掉吗？借用呢？'),
  },
  {
    id: 'rc-global',
    label: T('引用计数 · 调用期间改掉全局变量'),
    code: `${T('// 调用期间全局变量被改掉：借出去的对象必须有人拿着')}\nclass Box {\n  int v;\n}\nBox cur = null;\nint use(Box b) {\n  cur = null;\n  return b.v;\n}\nint main() {\n  cur = new Box(7);\n  print(use(cur));\n  return 0;\n}`,
    prediction: T('b 从不重新赋值，可以借用。实参是全局变量 cur 时，调用者还要做什么？'),
  },
  {
    id: 'rc-field',
    label: T('引用计数 · 调用期间改掉字段'),
    code: `${T('// 从字段里读出来再借出去，同样要在调用期间拿着')}\nclass Box {\n  int v;\n}\nclass Holder {\n  Box box;\n}\nint take(Holder h, Box b) {\n  h.box = new Box(0);\n  return b.v;\n}\nint main() {\n  Holder h = new Holder(new Box(5));\n  print(take(h, h.box));\n  print(h.box.v);\n  return 0;\n}`,
    prediction: T('h 是本地变量，h.box 是字段。两个实参哪个可以直接借出去？'),
  },
  {
    id: 'rc-move',
    label: T('引用计数 · 返回局部对象'),
    code: `${T('// 返回局部对象：最后一次使用时不再 +1，直接转交')}\nclass Node {\n  int v;\n  Node next;\n}\nNode push(Node head, int v) {\n  Node n = new Node(v, head);\n  return n;\n}\nint main() {\n  Node list = new Node(0, null);\n  int i = 1;\n  while (i < 4) {\n    list = push(list, i);\n    i = i + 1;\n  }\n  Node first = list;\n  list = null;\n  print(first.v + first.next.v);\n  return 0;\n}`,
    prediction: T('return n 之后 n 还会被读吗？Node first = list 之后呢？'),
  },
  {
    id: 'rc-cycle',
    label: T('引用计数 · 互相指着的对象'),
    code: `${T('// 两个对象互相指着：计数都不会降到 0')}\nclass Node {\n  int v;\n  Node next;\n}\nint main() {\n  Node a = new Node(1, null);\n  Node b = new Node(2, a);\n  a.next = b;\n  Node c = new Node(3, null);\n  print(a.next.v + b.next.v + c.v);\n  return 0;\n}`,
    prediction: T('main 结束时 a、b、c 都离开作用域，哪个对象能回收？省掉加减能帮上忙吗？'),
  },
  {
    id: 'rc-lock',
    label: T('引用计数 · 哪些计数要加锁'),
    code: `${T('// 逃逸分析：只有可能被别的线程拿到的对象，计数才要加锁')}\nclass Point {\n  int x;\n  int y;\n}\nPoint last = null;\nint norm(Point p) {\n  return p.x * p.x + p.y * p.y;\n}\nint main() {\n  int i = 0;\n  int sum = 0;\n  while (i < 4) {\n    Point p = new Point(i, i + 1);\n    sum = sum + norm(p);\n    if (i == 3) {\n      last = p;\n    }\n    i = i + 1;\n  }\n  Point q = new Point(5, 5);\n  print(sum + norm(q) + last.x);\n  return 0;\n}`,
    prediction: T('循环里只有一轮把 p 存进 last，这处 new 出来的对象都要加锁吗？q 呢？'),
  },
];
