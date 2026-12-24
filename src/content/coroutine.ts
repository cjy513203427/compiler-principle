import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LLVM_COROUTINES_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/docs/Coroutines.md';
export const LLVM_CORO_FRAME_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Coroutines/CoroFrame.cpp';
export const RUST_COROUTINE_REFERENCE = 'https://github.com/rust-lang/rust/blob/main/compiler/rustc_mir_transform/src/coroutine/layout.rs';
export const ROSLYN_CAPTURE_REFERENCE =
  'https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Lowering/StateMachineRewriter/IteratorAndAsyncCaptureWalker.cs';
export const KOTLIN_COROUTINES_REFERENCE =
  'https://github.com/JetBrains/kotlin/blob/master/compiler/backend/src/org/jetbrains/kotlin/codegen/coroutines/coroutines-codegen.md';
export const GCC_COROUTINES_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/cp/coroutines.cc';
export const V8_GENERATOR_REFERENCE = 'https://github.com/v8/v8/blob/main/src/interpreter/interpreter-generator.cc';
export const CPYTHON_GENERATOR_REFERENCE = 'https://github.com/python/cpython/blob/main/Objects/genobject.c';
export const GO_STACK_REFERENCE = 'https://github.com/golang/go/blob/master/src/runtime/stack.go';

export const GO_PREEMPT_SOURCE_REFERENCE = 'https://github.com/golang/go/blob/master/src/runtime/preempt.go';
export const JAVA_THREAD_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/java.base/share/classes/java/lang/Thread.java';
export const CPP_RESUMPTION_REFERENCE = 'https://github.com/cplusplus/draft/blob/main/source/support.tex';

export const coroutineLesson: Lesson = {
  id: 'coroutine', number: '58', title: T('协程与状态机'), english: 'Coroutines as state machines',
  question: T('函数停在半路，栈帧已经拆了，下次怎样从原处接着执行？'),
  intro: T('普通函数一返回，这次调用就结束了。协程不一样：它可以停在半路，过一会儿再接着跑，Python 的 yield、JavaScript 和 C# 的 await 背后都是它。难处在于停下来的时候，变量放在哪里。这一页让同一段程序用六种做法真实执行：每个协程一个栈，或者由编译器改写成状态机，从“全部存起来”一步步减到“只存非存不可的”，最后还有一种故意写错的，看漏存一个变量会怎样。'),
  chapter: '34', minutes: 35, icon: '⏸', color: 'green',
  walkthrough: [
    { title: T('能停在半路的函数'),
      body: T('普通函数一旦返回，栈帧就拆掉了，下次调用从头来过。协程（Coroutine）是能停在半路的函数：执行到 yield，它把一个值交出去，把控制权还给恢复它的人；下次恢复时，从这个 yield 的后面接着执行，变量还是停下时的值。用来一个一个给出值的协程，也叫生成器（Generator），Python、JavaScript 和 C# 里都有。本页用 gen 定义这样的函数。range(1, 4) 只创建协程，函数体一条也不执行；next(a) 让它执行到下一个 yield，给出了值就得 1，已经结束就得 0；value(a) 取刚才给出的那个值。'),
      example: T('gen range(int from, int to) {\n  int i = from;\n  while (i < to) {\n    yield i;\n    i = i + 1;\n  }\n}\ngen a = range(1, 4);  // 只创建，不执行\nnext(a);              // 执行到 yield，给出 1\nnext(a);              // 从 yield 后面接着走，给出 2'), exampleLanguage: 'c' },
    { title: T('停下来，要记住两件事'),
      body: T('函数里的每个 yield 都是一个挂起点（Suspension point），本页从 1 开始编号。要从半路接着执行，得记住两件事：停在哪个挂起点，每个变量是多少。平时这两样都在栈上：返回地址记着执行到哪里，栈帧里放着变量（实验 33）。可是协程停下以后，恢复它的函数还要接着跑，还会调用别的函数，用的是同一个栈。协程的栈帧要是留在原处，很快就会被后来的栈帧盖掉。'),
      example: T('调用 next(a) 时      挂起以后，main 又调用 f\n┌──────────┐        ┌──────────┐\n│ main     │        │ main     │\n├──────────┤        ├──────────┤\n│ a: i, to │        │ f: x, y  │  ← 同一块地方\n└──────────┘        └──────────┘'), exampleLanguage: 'text' },
    { title: T('办法一：各有自己的栈'),
      body: T('最直接的办法是给每个协程一个单独的栈，这叫有栈协程（Stackful coroutine）。挂起时记下栈顶和下一条指令的地址，换到另一个栈上接着跑，变量留在原处，编译器几乎不用做什么。协程调用了普通函数，在普通函数里也能挂起，因为整条调用链都在这个栈上。Go 的 goroutine 就是这样，每个栈最小 2048 字节，不够用了再换一个大的。代价是协程只要没结束，就占着一整个栈，哪怕它只有两个变量要记。'),
      example: T('main 的栈      a 的栈          b 的栈\n┌────────┐    ┌───────────┐    ┌────────────┐\n│ main   │    │ range     │    │ range      │\n│        │    │ i=2, to=4 │    │ i=11, to=13│\n└────────┘    └───────────┘    └────────────┘\n恢复和挂起：换一个栈，变量不动'), exampleLanguage: 'text' },
    { title: T('办法二：改写成状态机'),
      body: T('另一个办法不要单独的栈，叫无栈协程（Stackless coroutine）：编译器把函数改写成一个状态机（State machine）。挂起就是真的返回，栈帧照常拆掉；返回之前，把变量存进堆上的一块地方，叫协程帧（Coroutine frame），再记下状态号，也就是停在哪个挂起点。恢复就是再调用一次这个函数：开头按状态号跳到对应的标签，把变量取回来，接着往下走。把变量留在堆上，闭包（实验 41）也这样做，不过它只留自由变量，每次调用都从头执行；协程还要记住停在哪里。状态 0 是还没开始执行，形参在创建的时候就存进了帧里。下面是 range 改写以后的样子。'),
      example: 'switch state { 0 → S0, 1 → S1 }\nS0:\n  from = frame[0]\n  to = frame[1]\n  i = from\nL1:\n  t1 = i < to\n  if not t1 goto L2\n  frame[1] = to\n  frame[2] = i\n  state = 1\n  return i\nS1:\n  to = frame[1]\n  i = frame[2]\n  i = i + 1\n  goto L1\nL2:\n  finish', exampleLanguage: 'text' },
    { title: T('只存还会读到的变量'),
      body: T('不是每个变量都要存。恢复以后先被重新赋值的，或者再也不读的，丢了也没关系。要存的正好是挂起点后面的活跃变量（实验 08）：从那里往下走，有一条路会读到它现在的值。range 里，i 要存；临时变量 t1 每一轮都重新算，不用存；from 只在开头读一次，到了挂起点 1 也不用存。容易漏掉的是 to：yield 后面的代码里没有它，可是循环会跳回开头，i < to 又要读它。所以活跃性要沿着循环反复算，直到不再变化。故意写错的一版只从后往前扫一遍，漏存了 to，恢复以后一读它就出错。'),
      example: T('while (i < to) {   // 绕回来以后，还要读 to\n  yield i;         // 挂起点 1\n  i = i + 1;       // 往下走，先读 i\n}\n// 要存：i、to    不用存：from、t1'), exampleLanguage: 'c' },
    { title: T('帧再小一点，存得再少一点'),
      body: T('两个变量只要没有在同一个挂起点上都要存，就能轮流用同一格。“算完就丢的变量”里，创建时要存 price 和 count，后来要存的是 total 和 half，4 个变量合用 2 格就够了。这和给变量分寄存器是同一个问题（实验 17）。还可以少存几次：从帧里取回来以后没有重新赋值的变量，帧里那一份还是对的。range 的 to 从来不变，创建时存一次就行。不过这要在走到挂起点的每一条路上都成立，只要有一条路改过它，就得再存。'),
      example: T('            状态 0   状态 1   状态 2   状态 3\nframe[0]    price    total    total    total\nframe[1]    count                      half\n\ntotal 在状态 1 存一次，状态 2 和 3 不用再存'), exampleLanguage: 'text' },
    { title: T('等结果，也是挂起'),
      body: T('yield 还能收到值：send(a, 10) 恢复协程，同时送进去 10，它停在的那个 yield 就得到 10。异步函数（Async function）里的 await 就是这样做的：发出请求，挂起，把控制权交给调度程序；结果到了，调度程序恢复它，把结果送进去。代码看上去一行接一行，等待的时候却没有占着线程。无栈协程只能在自己的函数体里挂起，调用它的函数要想跟着等，也得写成协程，所以 async 会一层层往上传。嵌套的协程也有代价：“递归走一棵树”里主程序只恢复 8 次，一共却恢复了 32 次，因为每个值都要从最里面一层层交上来。'),
      example: T('int reply = await fetch(7);   // 看上去和普通的一句一样\n\nint reply = yield 7;          // 交出请求，挂起\n// 调度程序拿到结果以后：send(task, 结果)\n// 恢复时，reply 就是送进来的结果'), exampleLanguage: 'c' },
  ],
  note: [
    { title: T('真实的编译器各写各的'), body: T('Rust、C#、Kotlin 和 LLVM 都把协程改写成状态机，只留要跨过挂起点的变量。C# 借用确定赋值分析（实验 43）：走到 yield 或 await，就把所有变量都当成没赋过值，后面读到没赋值的变量，它就是要存的；调试版本则多留一些，好让调试器看得到。Kotlin 在每个挂起点都从第一个字段开始放。V8 的解释器不挑，把形参和寄存器整份抄进生成器对象。CPython 的生成器自带一个栈帧，挂起时不用搬。') },
    { title: T('帧有多大，量一量就知道'), body: T('把“算完就丢的变量”写成 C++20 的协程，量出帧的大小，再减去什么变量都没有的协程：clang 18 打开 -O2，多出 16 字节，正好 2 格，和本页合用格子以后一样；g++ 13 多出 56 字节，6 个变量全在里面，占 48 字节，其余是它自己的记录和对齐。打不打开优化都一样，因为它在优化之前就给每个局部变量留好了位置。') },
    { title: T('帧里的旧引用会拖住对象'), body: T('协程帧在堆上，里面存着引用，指向的对象就还活着。变量已经没用了，格子里却留着旧的引用，垃圾收集就不敢回收那个对象。Kotlin 因此会在挂起之前，把不再使用的引用字段写成 null。本页只数存取的次数，没有做这一步。') },
    { title: T('谁把控制权交给谁'), body: T('本页的协程是非对称的（Asymmetric）：next 恢复它，yield 挂起它，控制权总是还给恢复它的人，像主程序和子程序。对称的（Symmetric）协程彼此平等，用同一个操作把控制权交给另一个协程，不必先回到谁那里。原书第 34 讲把 Julia 和 Go 归在这一类：它们的协程用通道（Channel）交换数据，取不到或者放不下的时候就停下来，让别的协程先跑。') },
    { title: T('每个协程一个栈，内存怎么省'), body: T('原书第 34 讲举了两个例子。微信的 libco 给每个协程分 128 KB 的栈，一千万个就要大约 1.2 TB，所以让许多协程轮流用同一个栈：轮到别人时，把自己用到的那一段抄到别处。Go 的栈从 2048 字节开始，编译器在函数开头放一小段检查，不够就换一个大的。只用库来实现协程，就插不进这样的检查，这是编译器参与的好处。') },
    { title: T('原书写成以后变了什么'), body: T('第 34 讲写于 2020 年，有三处要对照着读。那时 Java 没有自带协程，JDK 21 起有了虚拟线程（Virtual thread）。书里讲 Go 在被调用函数的开头检查要不要让出；现在 Go 还能发信号，把 goroutine 停在没有函数调用的循环中间。书里说无栈协程基本绑定在创建它的线程上，可这不是状态机带来的限制：C++ 标准允许协程在一个 std::thread 里挂起，到另一个里恢复。后两条写这一页时都实际运行过。') },
    { title: T('怎样知道结果是对的'), body: T('本页另有一个直接走语法树的解释器，它从不搬动变量，每次运行都拿来核对。写这一页时还和真的协程对照过：6008 个程序翻译成 JavaScript 和 Python 的生成器，400 个翻译成 C++20 的协程，输出和有没有报错全部相同。') },
  ],
  misconception: T('“协程就是会同时执行的小线程”不对：协程自己让出控制权，恢复它的人才接着跑，本页里任何时刻都只有一个在执行；要真的同时执行，还得有几个线程分别去恢复它们，Go 的运行时就是这样分配 goroutine 的。另一个误解是“yield 会把整个调用栈存下来”：无栈协程只存自己这个函数的变量，所以它没法替调用它的函数挂起。还有人以为要存的就是 yield 后面出现过的变量：循环会绕回去，写在 yield 前面的也可能要存。'),
  limit: T('只有整数和协程两种类型，没有普通函数、数组、&& 和 ||。最多 6 个 gen 函数，每个最多 4 个形参、16 个变量、120 条中间代码；一次运行最多创建 120 个协程，一个恢复一个最多 30 层，最多执行 2 万条指令、输出 200 项。协程不能从外面取消，也没有 try/finally，所以没有讲挂起时怎样清理。占几格只数变量，状态号和给出的值另外算；有栈的一版也只数用到的格子，真实的栈要预先留出更多。格子按先来先得分配，不保证最少。存取次数不代表真实的速度：短的协程常常会被内联，根本不建帧。'),
  challenge: T('选“算完就丢的变量”，在最后一个 yield 前面加一句 print(net);。合用格子以后，帧从几格变成几格？为什么？'),
  answer: T('从 2 格变成 3 格。原来 net 在第一次挂起之前就用完了，不用存；现在前三个挂起点的后面都还要读它。状态 3 上 net、total、half 要同时存，不管怎样合用，都至少要 3 格。'),
  quiz: { question: T('range 里，yield 后面的代码没有提到 to。为什么挂起时还要存它？'),
    options: [T('因为循环会跳回开头，i < to 又要读它'), T('因为它是形参，形参都要存'), T('因为它的值从来不变')], correct: 0,
    explain: T('要不要存，只看恢复以后有没有一条路会读到它现在的值。to 要绕回循环开头才读到，光往下看代码就会漏掉。from 也是形参，却不用存；值不变只说明存一次就够，不是要存的理由。') },
};

export const coroutinePresets = [
  { id: 'co-intro', label: T('两个计数器轮流走'),
    code: 'gen range(int from, int to) {\n  int i = from;\n  while (i < to) {\n    yield i;\n    i = i + 1;\n  }\n}\n\ngen a = range(1, 4);\ngen b = range(10, 13);\nwhile (next(a)) {\n  next(b);\n  print(value(a) * value(b));\n}',
    prediction: T('a 和 b 各走各的，变量会不会互相影响？挂起时，from、to、i 里哪几个要存？') },
  { id: 'co-fib', label: T('斐波那契 · 哪些变量跨过 yield'),
    code: 'gen fib(int count) {\n  int a = 0;\n  int b = 1;\n  while (count > 0) {\n    yield a;\n    int sum = a + b;\n    a = b;\n    b = sum;\n    count = count - 1;\n  }\n}\n\ngen f = fib(7);\nwhile (next(f)) {\n  print(value(f));\n}',
    prediction: T('sum 要不要存？这里有没有哪个变量可以少存一次？') },
  { id: 'co-report', label: T('算完就丢的变量'),
    code: 'gen report(int price, int count) {\n  int net = price * count;\n  int tax = net * 19 / 100;\n  int total = net + tax;\n  yield net;\n  yield total;\n  int half = total / 2;\n  yield half;\n  yield total - half;\n}\n\ngen r = report(50, 4);\nwhile (next(r)) {\n  print(value(r));\n}',
    prediction: T('一共 6 个变量，还有两个临时变量。真正要跨过挂起点的有几个？最少几格就够？') },
  { id: 'co-phases', label: T('前后两段 · 合用格子'),
    code: 'gen phases(int n) {\n  int i = 0;\n  while (i < n) {\n    yield i;\n    i = i + 1;\n  }\n  int k = n * 10;\n  int step = 3;\n  while (k > 0) {\n    yield k;\n    k = k - step * n;\n  }\n}\n\ngen p = phases(3);\nwhile (next(p)) {\n  print(value(p));\n}',
    prediction: T('前一个循环用 i，后一个用 k 和 step。哪两个能用同一格？n 要存几次？') },
  { id: 'co-send', label: T('送值进去 · 求平均'),
    code: 'gen average() {\n  int total = 0;\n  int count = 0;\n  int got = yield 0;\n  while (got >= 0) {\n    total = total + got;\n    count = count + 1;\n    got = yield total / count;\n  }\n  yield total * 100 + (yield count);\n}\n\ngen a = average();\nnext(a);\nsend(a, 10);\nprint(value(a));\nsend(a, 20);\nprint(value(a));\nsend(a, 60);\nprint(value(a));\nsend(a, -1);\nprint(value(a));\nsend(a, 7);\nprint(value(a));',
    prediction: T('最后一行里，yield 夹在式子中间。挂起的时候，已经算好的 total * 100 放在哪里？') },
  { id: 'co-tree', label: T('递归走一棵树 · 一层层交上来'),
    code: 'gen walk(int low, int high) {\n  if (low < high) {\n    int middle = (low + high) / 2;\n    gen left = walk(low, middle);\n    while (next(left)) { yield value(left); }\n    yield middle;\n    gen right = walk(middle + 1, high);\n    while (next(right)) { yield value(right); }\n  }\n}\n\ngen t = walk(0, 7);\nwhile (next(t)) {\n  print(value(t));\n}',
    prediction: T('主程序恢复 8 次就走完了。算上里面的协程，一共恢复多少次？') },
  { id: 'co-sieve', label: T('筛素数 · 没有尽头的协程'),
    code: 'gen naturals(int n) {\n  while (1) {\n    yield n;\n    n = n + 1;\n  }\n}\ngen without(gen source, int prime) {\n  while (next(source)) {\n    int n = value(source);\n    if (n % prime != 0) { yield n; }\n  }\n}\n\ngen numbers = naturals(2);\nint found = 0;\nwhile (found < 6) {\n  next(numbers);\n  int prime = value(numbers);\n  print(prime);\n  numbers = without(numbers, prime);\n  found = found + 1;\n}',
    prediction: T('naturals 的循环永远不结束，程序为什么能停？without 挂起时，source 和 prime 要不要再存？') },
  { id: 'co-tasks', label: T('两个任务轮流做 · 参数从来不变'),
    code: 'gen worker(int id, int size, int rounds) {\n  int done = 0;\n  while (done < rounds) {\n    int reply = yield id * 100 + done;\n    done = done + reply * size;\n  }\n}\n\ngen a = worker(1, 2, 6);\ngen b = worker(2, 1, 4);\nint busy = 1;\nwhile (busy > 0) {\n  busy = 0;\n  if (send(a, 1)) { print(value(a)); busy = busy + 1; }\n  if (send(b, 1)) { print(value(b)); busy = busy + 1; }\n}',
    prediction: T('主程序当调度程序，让两个任务轮流走。四个要存的变量里，每次挂起真正要写进帧的有几个？') },
];
