import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JVMS_SELECTION_REFERENCE = 'https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-5.html#jvms-5.4.6';
export const DOTNET_GDV_REFERENCE = 'https://github.com/dotnet/runtime/blob/main/docs/design/coreclr/jit/GuardedDevirtualization.md';

export const devirtLesson: Lesson = {
  id: 'devirt',
  number: '46',
  title: T('虚方法与多态内联'),
  english: 'Virtual methods and polymorphic inlining',
  question: T('子类可以换掉父类的方法，编译时不知道会调用哪一个。这样的方法还能内联吗？'),
  intro: T(
    '原书第 15 讲说，内联能省掉调用，还能带来别的优化；可是有了类的继承，一个方法在子类里可能被覆盖，到运行时才知道用哪个实现。这里把实验 34 的对象程序加上继承和方法，看编译器的三种办法：查类层次，只有一种实现的直接内联；数一数运行时来的是什么类，把最常见的几种内联进来；猜不中时，照旧走虚分派。六个版本都真的执行一遍，其中一版故意去掉退路，看它什么时候出错。',
  ),
  chapter: '15',
  minutes: 26,
  icon: '⎇',
  color: 'rose',
  walkthrough: [
    {
      title: T('虚分派：看对象，再决定调用谁'),
      body: T(
        '变量 s 声明成 Shape，里面放的可能是 Square，也可能是 Rect，两个类各有自己的 area。原书说，这种情况下要在程序运行时根据对象的类型决定用哪个实现，这叫虚分派（Virtual dispatch）。JVM 规范写得很具体：先在对象的类里找这个方法，没有再到父类里找，一直往上。每次调用都这样找太慢，所以本页给每个类排一张方法表（Method table）：一个方法占一项，子类先抄下父类的表，再把覆盖的方法换成自己的。这样一次调用就是三条指令：从对象取出方法表，按序号取出方法的入口，再通过它调用。因为要调用谁存在变量里，这种调用叫间接调用。',
      ),
      example: T('方法表       第 0 项\n  Shape      Shape.area\n  Square     Square.area\n  Rect       Rect.area\n\ns.area()\n  t5 = table(s)      // 对象是哪个类，就取哪张表\n  t6 = t5[0]         // 第 0 项：area 的入口\n  t7 = call *t6(s)   // 间接调用'),
      exampleLanguage: 'text',
    },
    {
      title: T('为什么想内联'),
      body: T(
        '实验 23 讲过内联：把调用换成被调方法的方法体。原书说，内联省掉了调用本身的开销；被内联的方法要够热，又不能太大，getter 和 setter 这样的短方法最合适。原书举的例子是 add2，它调用 getX() 和 getY() 再相加；内联以后，两次调用变成两次读字段。内联还能让优化跨过方法的边界，实验 23 已经演示过。本页用 size= 设定多大的方法还能内联（按指令条数），用 hot= 设定调用多少次才算热。',
      ),
      example: T('“原书的 add2”，一次 p.add2()：\n  原来    3 次间接调用，读 6 次方法表\n  内联后\n    check p        // p 是 null 就报错\n    t3 = p.x       // 内联 getX\n    t4 = p.y       // 内联 getY\n    t2 = t3 + t4'),
      exampleLanguage: 'text',
    },
    {
      title: T('类层次分析：只有一种实现就不用查'),
      body: T(
        '原书说，final 或 private 的方法不会被覆盖，可以放心内联。没写 final 的也可能只有一种实现：看看声明的类和它的所有子类，如果谁都没有覆盖这个方法，结果就是确定的。这叫类层次分析（Class hierarchy analysis，CHA）。把间接调用变成直接调用或者内联，统称去虚化（Devirtualization）。去虚化不等于内联：方法太大，就只改成直接调用，省掉查表，调用还在。对象可能是 null，所以要留一条检查：哪怕内联进来的方法体一个字段也不读，该报的空引用错误也要照报。',
      ),
      example: T('Point 没有子类：getX、getY、add2 各只有一种实现\nShape.area 有 3 种实现：类层次分析帮不上忙'),
      exampleLanguage: 'text',
    },
    {
      title: T('内联以后，里面的调用也定下来'),
      body: T(
        '“final 和 private”这个例子里，run 是 final，可它里面调用的 step() 有 3 种实现，单看 run 定不下来。把 run 内联到 a.run() 的位置就不同了：a 声明成 Add，Add 又没有子类，所以这一份方法体里的 this 一定是 Add，step() 就是 Add.step，可以接着内联。b.run() 那一份里则是 Twice.step。同一个方法体，内联到不同的地方，能知道的东西不一样。',
      ),
      example: T('a.run()                 b.run()\n  内联 Task.run           内联 Task.run\n    内联 Task.before        内联 Task.before\n    内联 Add.step           内联 Twice.step\n间接调用：100 次 → 0 次'),
      exampleLanguage: 'text',
    },
    {
      title: T('类型统计：运行时来的是什么类'),
      body: T(
        '类层次定不下来的调用点，就在运行时数一数。原书的办法是先统计一个调用点实际用到了哪几个实现。实验 37 的剖析记的是条件的真假，这里记的是对象的类，叫类型统计（Type profile）。本页对每个调用点只数前 hot 次调用，数满了才算热，后面的版本按这份统计来内联；没数满的照旧虚分派。原书还说，提前编译（AOT）做不到这一点，因为它没有运行时的信息。',
      ),
      example: T('第 25 行 s.area()，前 20 次：\n  Square   13 次\n  Rect      7 次\n  Shape     0 次'),
      exampleLanguage: 'text',
    },
    {
      title: T('多态内联：测试类型，猜不中就走老路'),
      body: T(
        '把最常见的几个类的方法体都内联进来，开头逐个测试对象的类型，是哪个类就执行哪一段；都不是，就走原来的虚分派。这就是多态内联（Polymorphic inlining）。原书说，它的缺点是代码会变多；而有了最后的虚分派，哪怕来了没见过的类，程序也是对的。最多内联几种用 kinds= 设定。只猜一个类时，“两种图形”里的 20 次 Rect 都要退回虚分派；猜两个类，60 次全部猜中。',
      ),
      example: T('  t5 = table(s)\n  if t5 != Square goto L3\n  …Square.area 的方法体…\n  goto L5\nL3: if t5 != Rect goto L4\n  …Rect.area 的方法体…\n  goto L5\nL4: t11 = t5[0]\n  t6 = call *t11(s)    // 退路：照旧虚分派\nL5:'),
      exampleLanguage: 'text',
    },
    {
      title: T('测试类，还是测试方法'),
      body: T(
        'Book 和 Pen 都没有自己的 total，用的是从 Item 继承来的那一个。测试类就要测两次，同一个方法体还内联了两份；Food 排在第三，轮不到，只能退回虚分派。换一种测法：先从方法表里取出入口，看它是不是 Item.total。这样一次就认出 Book 和 Pen，第二次测试留给 Food.total。代价是每次都要多读一次方法表。.NET 的设计文档也讨论过这个选择：现在测的是确切的类型，可真正关心的是会调用哪个方法。',
      ),
      example: T('“共用一个实现”，60 次调用，最多测两种：\n              退回虚分派   读方法表   代码\n  测试类       20 次        80 次     34 条\n  测试方法      0 次       120 次     36 条'),
      exampleLanguage: 'text',
    },
    {
      title: T('退路不能省，猜错也要付钱'),
      body: T(
        '统计说的是过去。“统计以后变了”里，前 20 次全是 Square，后 10 次来了 Disc。有退路的版本测试不中，照旧虚分派，结果还是 200；故意去掉退路的一版连测试也省了，把 Disc 的 r 当成 Square 的 w 去算面积，打印 120。猜不中也有代价：“类型太多”里 5 个类轮流来，只内联两个，五次里有三次猜不中，执行的指令比全部虚分派还多。.NET 的设计文档也说，如果完全猜错，加了测试比不优化还慢。',
      ),
      example: T('“类型太多”，50 次调用：\n  全部虚分派   间接调用 50 次   测试  0 次   1136 条指令\n  多态内联     间接调用 30 次   测试 90 次   1196 条指令'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('怎样知道做得对'),
      body: T(
        '参考执行是一个单独的解释器，它不看方法表，而是按 JVM 规范的办法，从对象的类开始顺着父类一层层找方法。五个正确版本的输出、报错和返回值都要和它一致。每次进入内联的方法体或者直接调用一个方法时，还会核对对象的类是不是编译器以为的那几个。单元测试又随机生成几百个带继承、覆盖、递归和空引用的程序，逐一比较；并核对每个调用点的次数：内联、直接调用和间接调用加起来，正好等于参考执行里的调用次数。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        '.NET 的设计文档把这种做法叫有保护的去虚化（Guarded devirtualization）：即时编译器用一个 if-then-else 代替虚调用，测试成立就直接调用猜中的方法，不成立就执行原来的虚调用。文档说，只要猜得还算合理就能提高性能；也说了代价：代码变大、编译变慢，不加选择地对所有虚调用都这样做并不合适。测试好几个类也在文档的讨论里，好处是猜中得更多，坏处是又多一份代码和一次跳转。',
      ),
    },
    {
      title: T('后来又加载了新的类'),
      body: T(
        '本页一开始就看得到全部的类，所以类层次分析的结论不会变。Java 可以在运行中加载新的类：原来只有一种实现的方法，可能突然有了第二种。那时按旧结论内联的代码就不能再用，要像实验 37 那样逆优化：退回解释器，再重新编译。多态内联有退路，不怕来新的类；最多是多几次猜不中。',
      ),
    },
  ],
  misconception: T(
    '“统计里一直只有 Square，所以可以直接内联 Square.area，不用再测试了”：统计只说明过去来过什么，不保证以后。能不测试就内联的，只有类层次分析证明了只有一种实现的方法，包括 final 和 private。靠统计得来的内联，必须留着测试和虚分派这条退路。',
  ),
  limit: T(
    '输入是实验 34 的对象方言加上 extends、方法、this、final 和 private；没有 super、abstract、接口、重载和静态方法，new 按父类在前的顺序给出全部字段。第一行可以写 // inline hot=20 kinds=2 size=12：hot 是每个调用点统计几次（1–1000），kinds 是最多测试几种（1–4），size 是能内联的方法最多几条指令（0–60，0 表示都不内联）。统计来自先跑的一遍，之后各版本从头再跑；真实的即时编译器在同一次运行里换上新代码。只内联方法，不内联普通函数，内联以后也不再折叠常数，那些见实验 23。指令数只是条数：一次间接调用算一条，真实的调用还要传参数、保存返回地址，所以这里低估了内联省下的时间。最多 8 个类、40 处方法调用，参考执行最多 100000 步、64 层调用。',
  ),
  challenge: T('选“共用一个实现”，说出多态内联的一版为什么还剩 20 次间接调用，而测试方法的一版一次也不剩；再选“统计以后变了”，解释去掉退路的一版打印的 120 是怎样来的。'),
  answer: T(
    '前 20 次调用里 Book 7 次、Pen 7 次、Food 6 次，kinds=2，所以测试类的一版只测 Book 和 Pen，内联的还是同一个 Item.total；60 次调用里的 20 次 Food 都不中，退回虚分派。测试方法的一版按实现来数：Item.total 14 次、Food.total 6 次，两种实现都能测到，三个类全部认出来，代价是方法表从读 80 次变成读 120 次。“统计以后变了”里，统计的前 20 次全是 Square，去掉退路的一版不测试就执行 Square.area。前 20 次每次是 2 × 2 = 4，一共 80；后 10 次来的是 Disc，它的第一个字段 r 正好在 Square 的 w 的位置上，算出来也是 2 × 2 = 4，又加 40，一共 120。正确的面积是 3 × 2 × 2 = 12，应当加 120，得到 200。',
  ),
  quiz: {
    question: T('s.area() 有 3 种实现，统计的 20 次全是 Square。编译器想内联 Square.area，怎样做才对？'),
    options: [
      T('直接内联，不用测试：统计已经说明只会是 Square'),
      T('先测试对象是不是 Square，是就执行内联的方法体，不是就照旧虚分派'),
      T('不能内联：只要有覆盖，就只能查方法表'),
    ],
    correct: 1,
    explain: T(
      '统计只是过去的记录，以后可能来别的类，所以要先测试。测试不中时走原来的虚分派，结果总是对的；测试中了，就省下一次间接调用。“统计以后变了”里，去掉退路的一版正是把后来的 Disc 当成 Square 来算，结果错了。',
    ),
  },
};

export const devirtPresets = [
  {
    id: 'dv-shapes',
    label: T('两种图形 · 一个调用点，两种实现'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// 同一行 s.area()，有时是 Square，有时是 Rect')}\nclass Shape {\n  int area() { return 0; }\n}\nclass Square extends Shape {\n  int w;\n  int area() { return w * w; }\n}\nclass Rect extends Shape {\n  int w;\n  int h;\n  int area() { return w * h; }\n}\nint main() {\n  Shape a = new Square(3);\n  Shape b = new Rect(2, 5);\n  int sum = 0;\n  int i = 0;\n  while (i < 60) {\n    Shape s = a;\n    if (i / 3 * 3 == i) {\n      s = b;\n    }\n    sum = sum + s.area();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('s.area() 一共调用 60 次，40 次是 Square，20 次是 Rect。只猜一个类和猜两个类，各剩多少次间接调用？'),
  },
  {
    id: 'dv-getter',
    label: T('原书的 add2 · 取值方法变成读字段'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// 原书第 15 讲：add2 调用 getX() 和 getY()，内联以后只剩读字段')}\nclass Point {\n  int x;\n  int y;\n  int getX() { return x; }\n  int getY() { return y; }\n  int add2() { return getX() + getY(); }\n}\nint main() {\n  Point p = new Point(1, 2);\n  int sum = 0;\n  int i = 0;\n  while (i < 30) {\n    sum = sum + p.add2();\n    p.x = p.x + 1;\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('Point 没有子类。调用一次 p.add2() 原来要 3 次调用，类层次分析以后还剩几次？'),
  },
  {
    id: 'dv-template',
    label: T('final 和 private · 知道了对象的类，里面也定下来'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// run 是 final，before 是 private；step 由子类实现')}\nclass Task {\n  int n;\n  final int run() { return before() + step(); }\n  private int before() { return n * 10; }\n  int step() { return 0; }\n}\nclass Add extends Task {\n  int step() { return n + 1; }\n}\nclass Twice extends Task {\n  int step() { return n + n; }\n}\nint main() {\n  Add a = new Add(3);\n  Twice b = new Twice(4);\n  int sum = 0;\n  int i = 0;\n  while (i < 25) {\n    sum = sum + a.run() + b.run();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('run 里的 step() 有 3 种实现，单看 run 定不下来。把 run 内联进 main 以后呢？'),
  },
  {
    id: 'dv-drift',
    label: T('统计以后变了 · 退路不能省'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// 前 20 次全是 Square，之后才来 Disc')}\nclass Shape {\n  int area() { return 0; }\n}\nclass Square extends Shape {\n  int w;\n  int area() { return w * w; }\n}\nclass Disc extends Shape {\n  int r;\n  int area() { return 3 * r * r; }\n}\nint main() {\n  int sum = 0;\n  int i = 0;\n  while (i < 30) {\n    Shape s = new Square(2);\n    if (i >= 20) {\n      s = new Disc(2);\n    }\n    sum = sum + s.area();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('统计只见过 Square。之后来的 10 个 Disc，有退路的版本怎么办？去掉退路的版本会打印什么？'),
  },
  {
    id: 'dv-inherit',
    label: T('共用一个实现 · 测试类还是测试方法'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// Book 和 Pen 都继承 Item.total，只有 Food 自己写了一个')}\nclass Item {\n  int price;\n  int total() { return price; }\n}\nclass Book extends Item {}\nclass Pen extends Item {}\nclass Food extends Item {\n  int tax;\n  int total() { return price + tax; }\n}\nint main() {\n  int sum = 0;\n  int i = 0;\n  while (i < 60) {\n    Item it = new Book(30);\n    int k = i - i / 3 * 3;\n    if (k == 1) {\n      it = new Pen(5);\n    }\n    if (k == 2) {\n      it = new Food(8, 1);\n    }\n    sum = sum + it.total();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('三个类轮流来，却只有两种实现。最多测试 2 次，测试类和测试方法，哪个能认出全部三个类？'),
  },
  {
    id: 'dv-many',
    label: T('类型太多 · 测试白做'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// 5 个类轮流来：只内联两个，五次里有三次猜不中')}\nclass Op {\n  int run(int x) { return x; }\n}\nclass Inc extends Op {\n  int run(int x) { return x + 1; }\n}\nclass Dec extends Op {\n  int run(int x) { return x - 1; }\n}\nclass Neg extends Op {\n  int run(int x) { return -x; }\n}\nclass Dbl extends Op {\n  int run(int x) { return x + x; }\n}\nint main() {\n  int x = 1;\n  int i = 0;\n  while (i < 50) {\n    Op op = new Op();\n    int k = i - i / 5 * 5;\n    if (k == 1) { op = new Inc(); }\n    if (k == 2) { op = new Dec(); }\n    if (k == 3) { op = new Neg(); }\n    if (k == 4) { op = new Dbl(); }\n    x = op.run(x) - i;\n    i = i + 1;\n  }\n  print(x);\n  return 0;\n}`,
    prediction: T('50 次调用里有多少次测试没中？执行的指令比全部虚分派多还是少？'),
  },
  {
    id: 'dv-big',
    label: T('方法太大 · 去虚化不等于内联'),
    code: `// inline hot=20 kinds=2 size=6\n${T('// Loop.cost 有循环，超过 6 条指令：只改成直接调用，不搬进来')}\nclass Job {\n  int n;\n  int cost() { return n; }\n}\nclass Loop extends Job {\n  int cost() {\n    int sum = 0;\n    int i = 0;\n    while (i < n) {\n      sum = sum + i * i;\n      i = i + 1;\n    }\n    return sum;\n  }\n}\nint main() {\n  Job a = new Job(4);\n  Job b = new Loop(4);\n  int sum = 0;\n  int i = 0;\n  while (i < 40) {\n    Job j = a;\n    if (i / 4 * 4 == i) {\n      j = b;\n    }\n    sum = sum + j.cost();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('size=6 时，Job.cost 和 Loop.cost 各会怎样处理？间接调用还剩几次？'),
  },
  {
    id: 'dv-null',
    label: T('空引用 · 内联以后照样报错'),
    code: `// inline hot=20 kinds=2 size=12\n${T('// code() 根本不看对象，可对象是 null 时必须照样报错')}\nclass Tag {\n  int code() { return 7; }\n}\nclass Hot extends Tag {\n  int code() { return 9; }\n}\nint main() {\n  Tag a = new Tag();\n  Tag b = new Hot();\n  int sum = 0;\n  int i = 0;\n  while (i < 40) {\n    Tag t = a;\n    if (i / 2 * 2 == i) {\n      t = b;\n    }\n    if (i == 30) {\n      print(sum);\n      t = null;\n    }\n    sum = sum + t.code();\n    i = i + 1;\n  }\n  print(sum);\n  return 0;\n}`,
    prediction: T('内联进来的 code() 一个字段也不读。第 31 次 t 是 null，各版本会在哪里停下？'),
  },
];
