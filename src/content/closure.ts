import type { Lesson } from './lessons';
import { T } from '../i18n';

export const FUNARG_REFERENCE = 'https://en.wikipedia.org/wiki/Funarg_problem';
export const CLOSURE_REFERENCE = 'https://en.wikipedia.org/wiki/Closure_(computer_programming)';
export const UPVALUE_REFERENCE = 'https://craftinginterpreters.com/closures.html';
export const GO_CAPTURE_REFERENCE = 'https://github.com/golang/go/blob/master/src/cmd/compile/internal/escape/escape.go';

export const closureLesson: Lesson = {
  id: 'closure',
  number: '41',
  title: T('闭包与自由变量'),
  english: 'Closures and free variables',
  question: T('函数返回以后，它里面创建的函数还要用它的变量，这些变量放在哪？'),
  intro: T(
    '原书第 04 讲把闭包分析列为语义分析里和上下文有关的工作之一：要正确地使用闭包，编译期就必须知道哪些变量是自由变量，也就是在本函数外面定义、却被本函数的代码用到的变量；运行时，编译器要用特殊的内存管理机制来管理它们。实验 33 的嵌套函数不能当值返回，用访问链接就够了。这一页让函数可以当值传递和返回：先做引用消解，找出每个函数的自由变量，再决定被捕获的变量是按值捕获还是装箱放到堆上，最后把四种做法真实执行一遍，和参考解释器逐项对照。',
  ),
  chapter: '04',
  minutes: 24,
  icon: 'λ',
  color: 'blue',
  walkthrough: [
    {
      title: T('回到实验 33：栈帧拆掉以后'),
      body: T(
        '实验 33 的嵌套函数沿访问链接去外层函数的栈帧里找变量。那里函数不能当值返回，内层函数只能在外层函数还没返回时被调用，外层的栈帧一定还在。现在允许把函数当值返回：makeCounter 返回 next，makeCounter 的栈帧随即拆掉，可 next 以后还要被调用，还要用 makeCounter 里的 count。沿访问链接找到的，是一块已经拆掉、随时会被别的调用覆盖的栈内存。这叫向上的 funarg 问题（Upwards funarg problem）。',
      ),
      example: T('func makeCounter(start) {\n  var count = start;\n  func next() {\n    count = count + 1;   // 用的是 makeCounter 的 count\n    return count;\n  }\n  return next;           // makeCounter 的栈帧就要拆掉了\n}'),
    },
    {
      title: T('引用消解：每个名字指向哪个声明'),
      body: T(
        '要知道 next 用了谁的变量，先得给每个名字找到它的声明，原书第 04 讲叫引用消解（Reference resolution），也叫名称消解。做法和实验 03 的作用域一样：从用到名字的地方开始，一层层往外找，第一个找到的声明就是它。本页规定名字要先声明后使用，也不许同名的名字遮住外面的，所以找到的只有一个。找到的声明分四种：自己的形参、变量或内层函数；外层函数的；写在顶层的；还有函数自己的名字，递归时用的就是正在执行的这个函数。',
      ),
      example: T('next 里的 count → makeCounter 的变量\nmakeCounter 里的 start → 它自己的形参\n顶层的 makeCounter → 写在顶层的函数'),
    },
    {
      title: T('自由变量与闭包'),
      body: T(
        '在本函数外面定义、却被本函数的代码用到的变量，叫自由变量（Free variable）。next 的自由变量是 count。写在顶层的变量放在实验 33 讲过的静态数据区，程序结束前一直都在，不用另外处理。外层函数的变量就不一样了，next 离开 makeCounter 以后还要用 count，所以执行到 func next 时，要在堆上做一个对象，把 next 的代码和它的自由变量放在一起。这个对象叫闭包（Closure）。函数当值传来传去，传的就是指向闭包的引用；调用时，自由变量从闭包里拿，不再沿访问链接找。',
      ),
      example: T('执行 func next 时，在堆上创建闭包 #2：\n  代码：next\n  count：从 makeCounter 那里带过来'),
    },
    {
      title: T('里层要用的，中间层也要带上'),
      body: T(
        'inner 写在 middle 里面，middle 写在 outer 里面。inner 要用 outer 的 a，可 inner 的闭包是在 middle 里创建的，创建时只能从 middle 手上拿到 a。所以 middle 虽然自己一个字也没用 a，它的闭包也要带上 a，好在创建 inner 时交给它。一个函数的自由变量，是它自己直接用到的外层变量，加上它里面的函数要用、又不是它自己声明的那些。本页从最里层往外算，一层层往上交。',
      ),
      example: T('func outer(a) {\n  func middle(b) {\n    func inner(c) {\n      return a + b + c;   // inner 的自由变量：a、b\n    }\n    return inner;         // middle 的自由变量：a（替 inner 带上）\n  }\n  ...\n}'),
    },
    {
      title: T('按值捕获：拷贝一份'),
      body: T(
        '最简单的做法，是在创建闭包时把每个自由变量的值拷贝一份放进去，叫按值捕获（Capture by value）。makeAdder 的 n 声明以后再没被赋值，拷贝的那份永远和原来一样，这样就对了。可 count 会被 next 改掉。拷贝出来以后，外层函数的栈帧里一份，闭包里一份，几个闭包又各有一份，谁改了都只改自己那份，别处看不到。Java 只允许内部类引用 effectively final 的外层变量，也就是声明以后不再赋值的变量，就是为了只用拷贝。',
      ),
      example: T('var total = 5;\nfunc deposit(k) { total = total + k; ... }   // 改的是 deposit 那份\nfunc balance() { return total; }             // 读的是 balance 那份：还是 5'),
    },
    {
      title: T('装箱：会被改的变量放到堆上'),
      body: T(
        '被捕获、声明以后还会被赋值的变量，就在堆上放一个小格子（本页叫箱子），把变量放进去，这叫装箱（Boxing）。外层函数的栈帧和每个闭包里都只放指向箱子的引用，谁改了都改同一个箱子。本页的规则是：没被捕获的变量留在栈帧里；被捕获、以后不再赋值的按值捕获；被捕获、以后还会赋值的装箱。Go 编译器的逃逸分析里也写着：没被取过地址、不再被赋值、不超过 128 字节的变量按值捕获，其余按引用捕获。',
      ),
      example: T('count 被 next 赋值 → 装箱\nn 只被 add 读      → 按值捕获\nx 没被捕获         → 留在栈帧'),
    },
    {
      title: T('循环里：每轮都是新变量'),
      body: T(
        '参考解释器每执行一次 var，就新开一个变量。写在 while 主体里的 var k，每一轮都是一个新的 k，这一轮创建的闭包抓住的是这一轮的 k。如果只用访问链接，k 在栈帧里始终是同一格：第二轮写进去，第一轮的闭包看到的也变了。“循环里每轮一个新变量”预设里，step 调用上一轮的 prev，只用访问链接时 prev 指向的却是这一轮的 step 自己，一直调用下去，超过 64 层才停下。按值捕获每轮拷贝这一轮的值；装箱也要每轮开一个新箱子。',
      ),
      example: T('while (i < n) {\n  var k = i * 10;      // 每轮一个新的 k\n  var prev = acc;\n  func step() { return prev() + k; }\n  acc = step;\n  i = i + 1;\n}'),
    },
    {
      title: T('四种做法对照'),
      body: T(
        '同一个程序按四种做法各执行一遍：只用访问链接，全部按值捕获，本页的闭包分析，全部装箱。参考解释器不用这一页的分析，按名字一层层往外找，每个变量都是自己的一格，所以结果一定对。前两种是反例，它们出错的地方，正好是闭包分析要处理的两件事：栈帧拆掉了，变量还要用；变量被共享，又会被改。全部装箱也对，只是箱子多得多。本页数出每种做法创建的闭包、箱子、堆上的格子和经过箱子的读写，再标出前两种第一次出问题的地方。',
      ),
      example: T('计数器：参考解释器输出 11、12、101、13\n只用访问链接：11、12、101、102（读到了拆掉的栈帧）\n本页的闭包分析：11、12、101、13，装箱 2 个'),
    },
  ],
  note: [
    {
      title: T('堆上的格子怎么数'),
      body: T(
        '每个闭包，代码记 1 格，捕获的每个变量记 1 格，只用访问链接时再加 1 格放访问链接；每个箱子记 1 格。写在顶层的函数没有自由变量，函数值就是它的代码，不用在堆上分配。本页不做垃圾收集，堆上的对象只增不减；实验 20 的垃圾收集会回收不再被引用的闭包和箱子。',
      ),
    },
    {
      title: T('真实的编译器还会做什么'),
      body: T(
        '只在外层函数里直接调用、从不当值传出去的闭包，活不过外层函数，变量可以留在栈帧里，用访问链接就够，这要靠实验 34 讲过的逃逸分析来判断。Lua 和 Crafting Interpreters 的 clox 用 upvalue：闭包里先放指回栈上那个变量的引用，叫打开的 upvalue；变量要离开作用域时，才把值挪到堆上，叫关闭 upvalue，尽量晚地挪。本页没有做这些，只按“会不会被赋值”决定拷贝还是装箱。',
      ),
    },
    {
      title: T('参考解释器怎样核对分析'),
      body: T(
        '参考解释器执行时，每读写一个名字，都看找到的那一格属于哪一次调用。属于外层的调用，就核对这个名字是不是在当前函数的自由变量里；如果是写，还要核对这个变量是不是装了箱。任何一处不符都会列出来，说明本页的分析有错。',
      ),
    },
  ],
  misconception: T(
    '“闭包把外层变量的值复制了一份”只对一半：声明以后不再赋值的变量可以这样做，会被赋值的变量必须共享，否则闭包和外层函数各改各的。另一个误解是“被闭包用到的变量都要放到堆上”：没被捕获的变量留在栈帧里，按值捕获的变量拷贝进闭包就行，只有被捕获、又会被赋值的变量才要装箱。',
  ),
  limit: T(
    '输入是本页的闭包方言：值只有整数、真假值和函数，不写类型，类型错误在运行时报出；var 声明变量，func 声明函数，函数可以写在函数、if 和 while 的主体里，函数名不能被赋值；名字要先声明后使用，不允许同名遮住外面的名字，所以内层函数之间不能互相递归，只能调用自己和写在前面的函数；每个函数的每条路径都要 return 一个值；print 只能输出整数和真假值，函数之间只能比较是否相等。最多 16 个函数、套 4 层，每个函数最多 6 个形参，形参、变量和内层函数合起来最多 24 个，顶层最多 16 个名字。执行最多 20000 条语句、调用 64 层、输出 60 行；回放只记录本页的闭包分析的前 200 个事件。不做垃圾收集、逃逸分析和 upvalue；只用访问链接时，经过已拆掉的栈帧也照样沿原来的访问链接走，不模拟访问链接本身被覆盖。',
  ),
  challenge: T(
    '用“两个闭包共用一个变量”预设：全部按值捕获为什么两次都输出 5？把 deposit 的函数体改成只写 return total + k;，本页的做法还会装箱吗？四种做法的结果还有不同吗？',
  ),
  answer: T(
    'deposit 改的是自己闭包里那份 total，balance 和 account 的栈帧里那份一直是 5，所以 both 返回 5，account 也返回 5。改成 return total + k; 以后，total 声明以后再没被赋值，本页改为按值捕获，装箱 0 个；四种做法都输出 5、5：只用访问链接时两个闭包都在 account 返回之前用完，栈帧还在。',
  ),
  quiz: {
    question: T('makeAdder(n) 返回的 add 只读 n，从来不给 n 赋值。本页怎样处理 n？'),
    options: [
      T('创建 add 的闭包时，把 n 的值拷贝进去'),
      T('把 n 装箱，放到堆上'),
      T('让 add 沿访问链接去 makeAdder 的栈帧里找 n'),
    ],
    correct: 0,
    explain: T(
      'n 被 add 捕获，但声明以后再没被赋值，拷贝的那份永远和原来一样，按值捕获就够了，不用装箱。访问链接不行：makeAdder 返回以后它的栈帧已经拆掉，“只用访问链接”的做法在“加法器”预设里输出 2、2、20，而不是 4、11、18。',
    ),
  },
};

export const closurePresets = [
  {
    id: 'clo-counter',
    label: T('闭包 · 计数器'),
    code: `${T('// 原书第 04 讲：闭包用到的自由变量，运行时要特殊管理')}\nfunc makeCounter(start) {\n  var count = start;\n  func next() {\n    count = count + 1;\n    return count;\n  }\n  return next;\n}\nvar c = makeCounter(10);\nprint(c());\nprint(c());\nvar d = makeCounter(100);\nprint(d());\nprint(c());`,
    prediction: T('count 被 next 修改。c 和 d 共用一个 count 吗？只用访问链接时，最后一次 c() 输出什么？'),
  },
  {
    id: 'clo-adder',
    label: T('闭包 · 加法器'),
    code: `${T('// n 只被读，从来不再赋值')}\nfunc makeAdder(n) {\n  func add(x) {\n    return x + n;\n  }\n  return add;\n}\nvar add3 = makeAdder(3);\nvar add10 = makeAdder(10);\nprint(add3(1));\nprint(add10(1));\nprint(add3(add10(5)));`,
    prediction: T('n 要装箱吗？全部装箱比本页的做法多用几个箱子？'),
  },
  {
    id: 'clo-shared',
    label: T('闭包 · 两个闭包共用一个变量'),
    code: `${T('// deposit 和 balance 都用 account 的 total')}\nfunc both(first, second) {\n  first(3);\n  first(4);\n  return second();\n}\nfunc account(start) {\n  var total = start;\n  func deposit(k) {\n    total = total + k;\n    return total;\n  }\n  func balance() {\n    return total;\n  }\n  print(both(deposit, balance));\n  return total;\n}\nprint(account(5));`,
    prediction: T('deposit 存了两次钱。全部按值捕获时，balance 看得到吗？只用访问链接呢？'),
  },
  {
    id: 'clo-later',
    label: T('闭包 · 创建以后外面又改了'),
    code: `${T('// 闭包创建以后，外层函数自己又给 x 赋值')}\nfunc later() {\n  var x = 1;\n  func get() {\n    return x;\n  }\n  x = 2;\n  return get();\n}\nprint(later());`,
    prediction: T('get 自己不改 x。x 还需要装箱吗？全部按值捕获会输出几？'),
  },
  {
    id: 'clo-loop',
    label: T('闭包 · 循环里每轮一个新变量'),
    code: `${T('// 每一轮的 k 和 prev 都是新的变量')}\nfunc zero() {\n  return 0;\n}\nfunc chain(n) {\n  var acc = zero;\n  var i = 0;\n  while (i < n) {\n    var k = i * 10;\n    var prev = acc;\n    func step() {\n      return prev() + k;\n    }\n    acc = step;\n    i = i + 1;\n  }\n  return acc();\n}\nprint(chain(4));`,
    prediction: T('acc 被赋值了好几次，它要装箱吗？只用访问链接时，step 里的 prev 指向谁？'),
  },
  {
    id: 'clo-nested',
    label: T('闭包 · 中间一层替里层带上'),
    code: `${T('// middle 自己不用 a 和 hits，可 inner 要用')}\nfunc outer(a) {\n  var hits = 0;\n  func middle(b) {\n    func inner(c) {\n      hits = hits + 1;\n      return a + b + c;\n    }\n    return inner;\n  }\n  var f = middle(10);\n  print(f(1));\n  print(f(2));\n  return hits;\n}\nprint(outer(100));`,
    prediction: T('middle 的自由变量有哪些？hits 和 a，哪个要装箱？'),
  },
  {
    id: 'clo-recursive',
    label: T('闭包 · 递归的内层函数'),
    code: `${T('// go 调用自己，又改外层的 total')}\nfunc sumTo(n) {\n  var total = 0;\n  func go(i) {\n    if (i > n) {\n      return total;\n    }\n    total = total + i;\n    return go(i + 1);\n  }\n  return go(1);\n}\nprint(sumTo(10));`,
    prediction: T('go 调用自己，要把自己捕获进闭包吗？全部按值捕获的结果为什么碰巧是对的？'),
  },
  {
    id: 'clo-compose',
    label: T('闭包 · 函数当参数和返回值'),
    code: `${T('// compose 把两个函数合成一个')}\nfunc compose(f, g) {\n  func both(x) {\n    return f(g(x));\n  }\n  return both;\n}\nfunc twice(f) {\n  return compose(f, f);\n}\nfunc inc(x) {\n  return x + 1;\n}\nfunc double(x) {\n  return x * 2;\n}\nvar h = compose(inc, double);\nprint(h(5));\nvar four = twice(twice(inc));\nprint(four(0));\nprint(twice(h)(1));`,
    prediction: T('both 的闭包里放了什么？只用访问链接时，调用 h(5) 会发生什么？'),
  },
];
