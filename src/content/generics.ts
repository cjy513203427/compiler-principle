import type { Lesson } from './lessons';
import { T } from '../i18n';

export const RUST_COLLECTOR_REFERENCE = 'https://github.com/rust-lang/rust/blob/main/compiler/rustc_monomorphize/src/collector.rs';
export const GO_SHAPE_REFERENCE = 'https://github.com/golang/proposal/blob/master/design/generics-implementation-dictionaries-go1.18.md';
export const JAVAC_ERASURE_REFERENCE =
  'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/comp/TransTypes.java';
export const DOTNET_SHARED_REFERENCE = 'https://github.com/dotnet/runtime/blob/main/docs/design/coreclr/botr/shared-generics.md';
export const SWIFT_METADATA_REFERENCE = 'https://github.com/swiftlang/swift/blob/main/docs/ABI/TypeMetadata.rst';
export const SWIFT_TIPS_REFERENCE = 'https://github.com/swiftlang/swift/blob/main/docs/OptimizationTips.rst';
export const GHC_SPECIALISE_REFERENCE = 'https://github.com/ghc/ghc/blob/master/compiler/GHC/Core/Opt/Specialise.hs';
export const CPP_TEMPLATES_REFERENCE = 'https://github.com/cplusplus/draft/blob/main/source/templates.tex';

export const genericsLesson: Lesson = {
  id: 'generics', number: '59', title: T('泛型的实现'), english: 'How generics are compiled',
  question: T('同一个函数要处理大小不同的类型，编译器该生成几份代码？'),
  intro: T('larger<T> 只写了一遍，却既能比较两个整数，也能比较两个结构体。机器代码不认识 T：搬一个值，要知道它占几格；比较大小，要知道调用哪个函数。这一页把同一段程序用五种做法编译并真实执行：每种类型一份，布局相同的合用一份，只编译一份再传字典，一律换成引用，最后还有一种故意写错的，看不管大小会怎样。'),
  chapter: '37', minutes: 35, icon: '⧉', color: 'purple',
  walkthrough: [
    { title: T('写一遍，用在许多类型上'),
      body: T('挑出两个值里较大的一个，整数要写一个函数，Point 又要写一个，除了类型，代码一模一样。泛型（Generics）让这段代码只写一遍：T 是类型参数（Type parameter），代表一个调用时才定下来的类型。调用时不用写 T 是什么，编译器拿实参的类型去对形参的类型，就能得出来，和实验 42 解类型方程是一个道理。得出来的类型叫类型实参（Type argument）。'),
      example: 'T larger<T: Order>(T a, T b) {\n  if (before(a, b)) { return b; }\n  return a;\n}\nlarger(3, 5);                    // T = int\nlarger(Point(3, 4), Point(5, 1)); // T = Point', exampleLanguage: 'c' },
    { title: T('编译函数体时，缺两样东西'),
      body: T('只看 larger 的函数体，有两件事说不出来。第一，a 占几格：int 是一格，Point 有两个字段，是两格，return b 要搬几格就不知道。第二，before 是哪一段代码：整数和 Point 的比较办法不一样。能不能调用 before 倒是清楚的，因为写了类型约束（Type constraint）：T: Order 保证换进来的类型一定实现了 Order。没有写约束的 T，只能搬来搬去。下面几种做法的区别，就在于这两样东西由谁补上、什么时候补上。'),
      example: T('trait Order { int before(Self a, Self b); }   // Self 是实现它的那个类型\nimpl Order for Point {\n  int before(Point a, Point b) { return a.x < b.x; }\n}\n\nreturn b;       // 搬 size(T) 格，size(T) 是多少？\nbefore(a, b)    // 是 int.before 还是 Point.before？'), exampleLanguage: 'c' },
    { title: T('办法一：每种类型一份代码'),
      body: T('最直接的办法是等知道了类型再编译：为 int 做一份 larger，为 Point 再做一份，副本里 T 已经换成具体的类型，大小和方法都直接写进代码。这叫单态化（Monomorphization），C++ 的模板和 Rust 的泛型都这样做。要做哪些副本，用一张清单来算：从不带类型参数的代码开始，看里面调用了哪些泛型函数、用了什么类型，记到清单上；取出一份来编译，里面又可能要用到新的，再记上，直到清单空了。跑起来最快，代价是类型越多，代码越多，编译也越慢。'),
      example: 'larger<int>(a, b):            larger<Point>(a:2, b:2):\n  t1 = int.before(a, b)         t1 = Point.before(a, b)\n  if not t1 goto L1             if not t1 goto L1\n  return b                      return b:2\nL1:                           L1:\n  return a                      return a:2', exampleLanguage: 'text' },
    { title: T('布局一样，就能合用'),
      body: T('Version 有两个整数，Box 也有两个整数，搬动它们的代码一条不差，没有必要做两份。只要格数相同，每一格放的又是同一类东西，就可以合用一份副本。可是两个类型的 before 不一样，合用的代码里不能写死。所以调用时多递一个隐藏的实参，叫字典（Dictionary）：里面写着这个类型的方法在哪里，要用的时候从里面查，再间接调用（实验 46）。Go 就这样做，不过分得更细：底层类型相同，或者都是指针，才合用。.NET 只让引用类型合用一份，每种值类型还是各做一份。'),
      example: 'larger[int int](D#T; a:2, b:2):\n  t1 = D#T.before(a, b)     // &Version → Version.before\n  if not t1 goto L1         // &Box     → Box.before\n  return b:2\nL1:\n  return a:2', exampleLanguage: 'text' },
    { title: T('办法二：只编译一份，再传字典'),
      body: T('再往前走一步，把大小也写进字典，泛型函数就只要编译一份：函数开头从字典里读出 size，搬几格、字段从第几格开始，都用它现算。swap 里 pair.second 的位置就是 size(A)，A 是 int 时从第 1 格开始，A 是 Point 时从第 2 格开始。Swift 是这样做的，类型的大小和怎样复制，写在每个类型自带的一张表里。Haskell 的类型类也靠传字典找方法，不过它的值本来就用引用表示，不用传大小。好处是不用看见谁来调用，函数就能先编译好；代价是每次都要查、要算。'),
      example: 'swap(D#A, D#B; pair:#1):\n  #A = D#A.size\n  #B = D#B.size\n  #1 = #A + #B\n  second:#B = pair.second@#A\n  t1:#A = pair.first@0\n  t2:#1 = Pair{second, t1}\n  return t2:#1', exampleLanguage: 'text' },
    { title: T('办法三：让所有类型一样大'),
      body: T('还有一个思路：干脆让每个值都只占一格。凡是写着 T 的地方，一律放一个引用，真正的值放在堆上。编译完，类型参数就不见了，这叫类型擦除（Type erasure），Java 就是这样。整数不是对象，要先放进堆上的一个小对象里，也就是装箱（实验 41 用它来放被捕获的变量）；取出来时，编译器插入一次类型核对，再拆箱。方法跟着对象走，从对象就能找到。代价是多出来的堆对象，和每次取值多绕的一步。'),
      example: T('t1 = box 3\nt2 = box 5\nt3 = larger(t1, t2)     // 得到一个引用\nt4 = (Int) t3           // 核对：真的是整数吗\nt5 = unbox t4'), exampleLanguage: 'text' },
    { title: T('列不完的类型'),
      body: T('nest 每次调用自己，都把 x 再包一层：T 是 int 时要用 Wrap<int>，T 是 Wrap<int> 时又要用 Wrap<Wrap<int>>。运行时 n 减到 0 就停了，可是单态化在编译时就要把类型列完，它不知道 n 是多少，清单永远不空。这叫多态递归（Polymorphic recursion）。编译器只能设一个上限：同一个函数一份套一份，到了上限就报错。只编译一份的两种做法不用列类型，所以都能跑；传字典时，Wrap<T> 的字典要在运行时现造。turn 也在递归时换类型，但只是来回交换，两份就够了。'),
      example: 'int nest<T>(T x, int n) {\n  if (n == 0) { return 0; }\n  return 1 + nest(Wrap(x, n), n - 1);\n}\n// nest<int> → nest<Wrap<int>> → nest<Wrap<Wrap<int>>> → …', exampleLanguage: 'c' },
  ],
  note: [
    { title: T('真实的编译器常常两样都用'), body: T('Swift 默认只编译一份；打开优化后，如果看得见函数体，又知道具体的类型，就专门为这个类型再做一份。Haskell 的编译器 GHC 也有这样一趟，把传进来的字典当常量代进去，字典就不用传了。反过来，单态化的语言也能只留一份：Rust 的 dyn Trait 传的是一个引用，外加一张方法表。') },
    { title: T('擦除以后，运行时就不知道了'), body: T('Java 的 List<String> 和 List<Integer> 运行时是同一个类，所以不能问一个对象是不是 List<String>，也不能写 new T[10]。类型参数也不能是 int，只能是 Integer。重载也受影响：foo(List<Integer>) 和 foo(List<Double>) 擦除以后一样，不能写在同一个类里。对象按方法名找到的是参数已经擦除的那个方法，而实现写的是具体类型，编译器就在中间补一个桥接方法（Bridge method）：先核对参数的类型，再去调用真正的实现。') },
    { title: T('要不要看见函数体'), body: T('单态化要拿到函数体才能做副本，所以 C++ 的模板通常写在头文件里，Rust 把泛型函数的中间代码存进编译好的库，用到它的程序再去做副本。只编译一份的做法只要知道函数的声明，库可以先编译好，以后换一个实现，调用它的程序也不用重新编译。') },
    { title: T('原书的分法：擦除、模板、具体化'), body: T('原书第 37 讲分成三种。Java 擦除类型；C++ 把模板当成元编程，为每种类型生成一段新程序，也就是单态化；C# 用具体化（Reification），类型参数一直留在中间语言里，运行时第一次用到 List<int>，再由即时编译器为它生成代码。所以 C# 能在运行时问出类型，也能创建 T 的新对象。它改变的是什么时候做副本，怎样分副本没有变：值类型各做一份，引用类型合用一份。') },
    { title: T('原书写成以后变了什么'), body: T('第 37 讲写于 2020 年。那时 Go 还没有泛型，2022 年的 Go 1.18 加进来了，做法就是按布局合用。书里说 C++ 的模板不检查类型参数，出错信息很难懂；C++20 可以给模板写约束，叫概念（Concept），实参不满足时会直接指出来。函数体仍然要等换进具体类型才检查，用 g++ 试过：模板里调用一个不存在的方法，只要没有人用这个模板，就不报错。') },
    { title: T('怎样知道结果是对的'), body: T('本页另有一个直接走语法树的解释器，它不看类型的大小，每次运行都拿来核对。写这一页时还和真的编译器对照过：600 个随机程序翻译成 C++、Rust、Go 和 Java，输出和有没有报错全部相同。C++ 和 Rust 做的副本，599 个程序和本页的单态化一样多，剩下那个少两份，因为真的编译器先删掉了走不到的分支；javac 插入的类型核对和装箱，600 个程序都和本页的类型擦除一处不差。') },
  ],
  misconception: T('“泛型会让程序变慢”要看怎样实现：单态化以后，副本和手写的专用函数一样，慢的是编译，大的是代码；类型擦除才要装箱和核对类型。另一个误解是“字典就是对象里的方法表”：方法表跟着对象走，字典跟着调用走，所以列表是空的，也照样有字典；两个参数类型相同，也只传一个。还有人以为 C++ 的模板和本页的泛型函数一样，先检查再使用：模板里和类型参数有关的代码，要等换进具体类型才检查，本页和 Rust、Go、Java、Swift 则只看约束，函数体检查一次就够。'),
  limit: T('只有整数、结构体和列表，没有泛型的方法、嵌套的泛型函数和函数值；类型实参不能写出来，只能从实参推出；impl 只能写给 int 和不带类型参数的结构体。最多 10 个函数、6 个结构体、3 个 trait，每个函数最多 3 个类型参数、4 个形参、16 个变量；一次运行的调用和循环合计最多 3000 次，调用最深 40 层，一个值最多 64 格。每一条代码都算一条指令，不管它搬几格，所以指令数和搬动的格子要一起看，都不代表真实的速度。本页让字典版把值直接搬过去，Swift 传的是地址；字典每次用到都现查现造，真实的实现会存下来重复用。javac 在泛型函数里面还会核对约束写的接口，真实的 Java 还会重复使用小整数的箱子，这里都没有做。'),
  challenge: T('选“布局相同，比较的办法不同”，给 Price 再加一个字段 int tax，把两处 Price(…) 也补上第二个数，例如 Price(250, 0)。单态化还是 3 份副本，按布局合用变成几份？'),
  answer: T('变成 1 份。Price 现在也是两个整数，布局和 Version、Box 一样，三个类型合用 larger[int int]。单态化不看布局，只看类型，所以还是 3 份。'),
  quiz: { question: T('按布局合用时，larger<Version> 和 larger<Box> 是同一份代码。为什么调用时还要传字典？'),
    options: [T('因为两个类型的 before 不是同一个函数'), T('因为代码不知道要搬几格'), T('因为结构体要放到堆上')], correct: 0,
    explain: T('能合用，正是因为布局相同，要搬几格已经写在代码里。不同的只有方法：比版本号，还是比面积，要从字典里查。值也不用放到堆上，那是类型擦除的做法。') },
};

export const genericsPresets = [
  { id: 'gen-larger', label: T('两种大小的值 · 挑出较大的'),
    code: 'struct Point { int x; int y; }\ntrait Order { int before(Self a, Self b); }\nimpl Order for int {\n  int before(int a, int b) { return a < b; }\n}\nimpl Order for Point {\n  int before(Point a, Point b) { return a.x * a.x + a.y * a.y < b.x * b.x + b.y * b.y; }\n}\n\nT larger<T: Order>(T a, T b) {\n  if (before(a, b)) { return b; }\n  return a;\n}\n\nprint(larger(3, 5));\nPoint p = larger(Point(3, 4), Point(5, 1));\nprint(p.x);\nprint(p.y);',
    prediction: T('int 占一格，Point 占两格。同一个 larger，只编译一份的话，return b 要搬几格？') },
  { id: 'gen-swap', label: T('两个类型参数 · 字段的位置会变'),
    code: 'struct Point { int x; int y; }\nstruct Pair<A, B> { A first; B second; }\n\nPair<B, A> swap<A, B>(Pair<A, B> pair) {\n  B second = pair.second;\n  return Pair(second, pair.first);\n}\n\nvar a = swap(Pair(1, 2));\nprint(a.first);\nprint(a.second);\nvar b = swap(Pair(Point(3, 4), 5));\nprint(b.first);\nprint(b.second.x);\nprint(b.second.y);',
    prediction: T('swap 里取 pair.second，要从第几格开始取？两次调用答案一样吗？') },
  { id: 'gen-sort', label: T('排序 · 整数和任务'),
    code: 'struct Task { int due; int id; }\ntrait Order { int before(Self a, Self b); }\nimpl Order for int {\n  int before(int a, int b) { return a < b; }\n}\nimpl Order for Task {\n  int before(Task a, Task b) { return a.due < b.due; }\n}\n\nvoid sort<T: Order>(List<T> items) {\n  int i = 1;\n  while (i < len(items)) {\n    int j = i;\n    while (j > 0) {\n      T a = items[j - 1];\n      T b = items[j];\n      if (before(b, a)) {\n        items[j - 1] = b;\n        items[j] = a;\n      }\n      j = j - 1;\n    }\n    i = i + 1;\n  }\n}\n\nvar numbers = [30, 10, 20];\nsort(numbers);\nprint(numbers[0]);\nprint(numbers[2]);\nvar tasks = [Task(9, 1), Task(5, 2), Task(7, 3)];\nsort(tasks);\nprint(tasks[0].id);\nprint(tasks[1].id);\nprint(tasks[2].id);',
    prediction: T('列表里的 Task 一个占两格。当成都是一格的那一版会把列表排成什么样？') },
  { id: 'gen-shape', label: T('布局相同，比较的办法不同'),
    code: 'struct Version { int major; int minor; }\nstruct Box { int wide; int high; }\nstruct Price { int cents; }\ntrait Order { int before(Self a, Self b); }\nimpl Order for Version {\n  int before(Version a, Version b) { return a.major * 100 + a.minor < b.major * 100 + b.minor; }\n}\nimpl Order for Box {\n  int before(Box a, Box b) { return a.wide * a.high < b.wide * b.high; }\n}\nimpl Order for Price {\n  int before(Price a, Price b) { return a.cents < b.cents; }\n}\n\nT larger<T: Order>(T a, T b) {\n  if (before(a, b)) { return b; }\n  return a;\n}\n\nprint(larger(Version(2, 9), Version(3, 1)).major);\nprint(larger(Box(2, 9), Box(3, 1)).wide);\nprint(larger(Price(250), Price(199)).cents);',
    prediction: T('三个类型里，哪两个能合用一份代码？合用以后，怎样知道该比面积还是比版本号？') },
  { id: 'gen-chain', label: T('泛型函数调用泛型函数'),
    code: 'struct Point { int x; int y; }\nstruct Pair<A, B> { A first; B second; }\n\nPair<T, T> twice<T>(T x) { return Pair(x, x); }\nPair<Pair<T, T>, Pair<T, T>> four<T>(T x) { return twice(twice(x)); }\nint count<T>(List<T> items) { return len(items); }\n\nvar a = four(7);\nprint(a.second.first);\nvar b = twice(8);\nprint(b.first);\nvar c = four(Point(1, 2));\nprint(c.second.second.y);\nprint(count([a, a, a]));',
    prediction: T('主程序只写了四次调用，单态化要做几份副本？') },
  { id: 'gen-boxes', label: T('整数列表 · 装箱多少次'),
    code: 'trait Same { int same(Self a, Self b); }\nimpl Same for int {\n  int same(int a, int b) { return a == b; }\n}\n\nint find<T: Same>(List<T> items, T wanted) {\n  int i = 0;\n  while (i < len(items)) {\n    if (same(items[i], wanted)) { return i; }\n    i = i + 1;\n  }\n  return -1;\n}\n\nList<int> squares = [];\nint n = 0;\nwhile (n < 10) {\n  push(squares, n * n);\n  n = n + 1;\n}\nprint(find(squares, 49));\nprint(find(squares, 50));',
    prediction: T('列表里全是整数。类型擦除要装箱几次、核对几次类型？') },
  { id: 'gen-turn', label: T('递归时交换类型 · 停得下来'),
    code: 'struct Point { int x; int y; }\nstruct Pair<A, B> { A first; B second; }\n\nint turn<A, B>(A a, B b, int n) {\n  if (n == 0) { return 0; }\n  return 1 + turn(b, a, n - 1);\n}\n\nprint(turn(1, Point(2, 3), 5));\nprint(turn(Point(2, 3), 1, 4));',
    prediction: T('turn 调用自己时，两个类型参数互换了。副本会不会越做越多？') },
  { id: 'gen-nest', label: T('递归时越包越大 · 停不下来'),
    code: 'struct Wrap<T> { T value; int level; }\n\nint nest<T>(T x, int n) {\n  if (n == 0) { return 0; }\n  return 1 + nest(Wrap(x, n), n - 1);\n}\n\nprint(nest(7, 3));',
    prediction: T('nest 每次都把 x 再包一层。哪几种做法编译不出来？') },
];
