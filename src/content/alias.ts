import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LLVM_ALIAS_REFERENCE = 'https://llvm.org/docs/AliasAnalysis.html';
export const C_RESTRICT_REFERENCE = 'https://en.cppreference.com/w/c/language/restrict';
export const STEENSGAARD_REFERENCE = 'https://www.microsoft.com/en-us/research/publication/points-to-analysis-in-almost-linear-time/';

export const aliasLesson: Lesson = {
  id: 'alias',
  number: '47',
  title: T('别名分析与指针'),
  english: 'Alias analysis and pointers',
  question: T('两个名字可能指向同一块内存。编译器怎样知道它们会不会是同一个？不知道的时候，又要多做什么？'),
  intro: T(
    '原书第 07 讲说，代码优化要靠控制流分析、数据流分析、依赖分析和别名分析。前三种在实验 07、08 和 29 里做过，这里补上最后一种。输入是一段像 C 的程序，可以写 &x、*p 和 int **。编译器用四种由粗到细的办法，算出每个指针可能指向谁，再拿结果去省掉多余的内存读写。六个版本都真的执行一遍，其中一版故意当作指针从不重叠，看它什么时候读到旧值。',
  ),
  chapter: '07',
  minutes: 27,
  icon: '∩',
  color: 'purple',
  walkthrough: [
    {
      title: T('一块内存，两个名字'),
      body: T(
        '变量放在内存里，每个位置都有一个编号，叫地址。写 int *p = &x;，就是让 p 记住 x 的地址；p 这样的变量叫指针（Pointer）。之后 *p 就是“p 指向的那个变量”，也就是 x。这时 x 和 *p 是同一块内存的两个名字，互为别名（Alias）：改了 *p，x 也变了。原书说，在能用指针的语言里，同一个内存地址可能有好几个别名，编译器要知道不同的名字是不是别名，才能决定能不能做某些优化。判断这件事的分析叫别名分析，实验 38 用过它的结论，这里看结论是怎样算出来的。',
      ),
      example: 'int x = 1;\nint *p = &x;\n\nx = 10;\n*p = 20;\nprint(x);   // 20',
      exampleLanguage: 'c',
    },
    {
      title: T('知道不重叠，能省什么'),
      body: T(
        '本页的全局变量放在内存里，形参和局部变量放在寄存器里。原书第 08 讲说，访问内存比访问寄存器大约慢 100 倍，所以能少读写一次是一次。这里做三种优化。第一种，重用已经知道的值：刚写过或刚读过的变量，不用再读。第二种，把读提到循环外面：循环里谁也不改它，读一次就够。第三种，如果后面没有人再从内存里读这个值，就删掉这次写，叫死写入消除（Dead store elimination）。三种优化都要先回答同一个问题：中间那次写，会不会碰到我关心的这块内存？回答“说不准”，就只能再读一遍。',
      ),
      example: T('x = 10;\n*p = 20;      // 会改到 x 吗？\nprint(x);\n\n一定不会 → 直接打印 10，不用读\n一定会   → 直接打印 20，x = 10 也不用写了\n说不准   → 两次都写，再读一遍 x'),
      exampleLanguage: 'text',
    },
    {
      title: T('先排除明显不可能的'),
      body: T(
        '指针里的地址总有来处：要么是用 & 取来的，要么是从别的指针抄来的。一个变量如果从头到尾没有被 & 取过地址，任何指针都指不到它。类型也能帮忙：int * 只能指向 int，指不到另一个指针。还有数组，下标是两个不同的常数，一定不重叠。这几条只要把程序看一遍就知道，已经很有用：默认例子里的 n 没有被取过地址，print(n) 就不必再读。LLVM 也有一个很快的分析，专门找没有被取过地址的全局变量。',
      ),
      example: T('默认例子，每个版本读内存的次数：\n  不做分析          11 次\n  看谁取过地址       7 次\n\n取过地址的变量：x、y、z\nn 没有取过地址，*r、*p、*q 都改不到它'),
      exampleLanguage: 'text',
    },
    {
      title: T('指针的值从哪里来'),
      body: T(
        '要分得更细，就算出每个指针可能指向哪些变量。这个集合叫指向集合（Points-to set），写成 p → {x, y}。两个指针的集合里没有共同的变量，就一定不重叠。集合从哪里来？看程序里所有给指针赋值的地方，一共只有四种写法：取地址、复制指针、经过指针读出一个指针、经过指针写入一个指针。调用函数也算：实参抄给形参，返回值抄出来。指针也可能是 null，本页把 null 也记在集合里。',
      ),
      example: T('p = &x;      取地址\np = q;       复制指针\np = *pp;     经过指针读出指针\n*pp = p;     经过指针写入指针\n\naim(&p, &y)  相当于 where = &p;  to = &y;'),
      exampleLanguage: 'text',
    },
    {
      title: T('合并式：每条赋值只看一遍'),
      body: T(
        '第一种算法来自 Steensgaard。看到 t = p，就让 t 和 p 指向同一组变量；两边原来各有一组，就把两组合成一组，以后再也不分开。每条赋值只要看一遍，所以很快，论文的摘要说时间几乎是线性的。代价是太粗。默认例子里先写 t = p，再写 t = q，于是 {x} 和 {y} 合成一组：p 从来没有指过 y，也被算成可能指向 y。z 不在这一组里，所以 *p 和 *q 的写不会影响 z。',
      ),
      example: T('t = p;    t 和 p 指向同一组：{x}\nt = q;    {x} 和 {y} 合成一组：{x, y}\n\n结果：p → {x, y}   q → {x, y}   t → {x, y}\n      r → {z}'),
      exampleLanguage: 'text',
    },
    {
      title: T('包含式：反复传，直到不变'),
      body: T(
        '第二种算法来自 Andersen。看到 t = p，只说“t 的集合包含 p 的集合”，p 不受影响。于是 p 还是 {x}，q 还是 {y}，只有 t 是 {x, y}。麻烦在于一遍不够：后面的赋值让某个集合变大，前面看过的赋值就可能又有新东西要传。所以要反复检查每一条，直到没有集合变大；这就是实验 08 讲过的不动点。“指针的指针”里，先看到的是 *where = to，那时还不知道 where 指向谁，第二轮才传得过去。更细的结果要用更多的计算来换。',
      ),
      example: T('默认例子：\n            合并式     包含式\n  p         {x, y}     {x}\n  q         {x, y}     {y}\n  t         {x, y}     {x, y}\n\n  读内存     5 次       4 次'),
      exampleLanguage: 'text',
    },
    {
      title: T('按语句顺序，也看调用会改什么'),
      body: T(
        '前两种算法给每个指针只算一个集合，不管赋值的先后，这叫流不敏感（Flow-insensitive）。默认例子里 t 先指向 x，后来改指 y，集合却一直是 {x, y}。在每个位置各算一份，就叫流敏感（Flow-sensitive）：写到 t = q 以后，t 只剩 {y}，*t = 50 就碰不到 x。它最细，要记的东西也最多。函数调用同样要问：这次调用可能改掉哪些变量，可能读哪些变量？本页从最里面的函数往外累加。“函数会改哪些变量”里，note() 只写 count，所以循环里的 limit 只要读一次。',
      ),
      example: T('t = p;        t → {x}\nt = q;        t → {y}      ← 换掉，不是加上\n*p = 30;\n*t = 50;      只会改 y\nprint(*p);    还是 30，不用读'),
      exampleLanguage: 'text',
    },
    {
      title: T('证明不了，就老实再读一遍'),
      body: T(
        '“指针指到数组自己”里，scale 把数组的每个元素乘上 *k。第一次传进来的是 &ten，和数组没有关系；第二次传的是 &a[2]，循环走到第 3 个元素时，自己把 *k 改掉了。函数只有一份代码，要同时照顾两次调用，所以 *k 每一轮都要重读。故意写错的一版只在循环外面读一次，后面三个元素就乘错了。C 语言让程序员自己来保证：在指针前写 restrict，就是说经过它改动的内存，别的指针都不碰。保证没有做到，就是未定义行为，结果是什么都有可能。',
      ),
      example: T('a = {10, 20, 30, 40, 50, 60}，再执行 scale(&a[2])：\n\n  i = 2   a[2] = 30 × 30 = 900    ← *k 从 30 变成 900\n  i = 3   a[3] = 40 × 900 = 36000\n\n  只读一次 *k：a[3] = 40 × 30 = 1200，错'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('怎样知道做得对'),
      body: T(
        '参考执行是一个单独的解释器，直接走语法树，每次用到变量都老老实实读内存。五个正确版本的输出、报错和返回值都要和它一致。它还记下每个 *p 实际碰到过哪些变量，四种分析的集合都必须包含它们。各版本执行时另有一份影子内存：省掉的读照样在影子内存里读一遍，删掉的写照样写进去，只要用过的值和影子内存里的不同，就记下一次旧值，哪怕输出碰巧相同。单元测试又随机生成几百个带指针、循环、函数和 null 的程序，逐一核对。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        'LLVM 把别名分析做成统一的接口，可以换不同的实现。问两个地址会不会重叠，答案有四种：MustAlias（一定从同一处开始）、PartialAlias（有一部分重叠）、MayAlias（可能）和 NoAlias（一定不重叠）。它的 -basic-aa 用的是一眼就能看出来的事实：不同的全局变量不重叠，下标常数不同的数组元素不重叠。用到结果的优化也和本页一样：-licm 把读提到循环外面，-gvn 和 -dse 处理重复的读和没有用的写。按 Steensgaard 的算法改写的 -steens-aa 在可选的 poolalloc 模块里，不在 LLVM 的核心部分。',
      ),
    },
    {
      title: T('还可以更细'),
      body: T(
        '本页把一个函数的几次调用合在一起算，这叫上下文不敏感（Context-insensitive）。把每个调用点分开算，scale(&ten) 和 scale(&a[2]) 就不会互相影响，可是同一个函数也要生成两份代码，优化才用得上。有结构体时，还可以把每个字段分开；有 new 时，常见的做法是把同一处 new 出来的对象当作一个。每多分一层，结果更细，算得也更慢。',
      ),
    },
  ],
  misconception: T(
    '“两个指针名字不同，又是两个形参，就是两块内存”：名字说明不了什么，add2(&b, &b) 就让 p 和 q 指向同一个变量。编译器只有证明了两个指针不可能重叠，才能省掉中间的读；证明不了，就当作可能重叠。反过来，“可能重叠”也不是说真的会重叠，只是没有证明。',
  ),
  limit: T(
    '输入是一个像 C 的小方言：int、int * 和 int **，全局的 int 数组，函数，if 和 while。只能取全局变量和数组元素的地址，不能取局部变量的，所以没有指向已经消失的变量的指针；没有指针加减、结构体、malloc、类型转换和函数指针。if (p != null) 里面，分析不会因此去掉 p 的 null。整个数组当作一块：a[i] 和 a[j] 算作可能重叠。三种优化按固定的顺序各做一两遍，不追求最少。程序结束以后没有人再看内存，所以最后的写也可以删掉。只数读写内存的次数，局部变量和临时值都算在寄存器里，也不考虑寄存器够不够用和高速缓存。程序最多 2000 个字符、12 个全局变量、8 个函数；参考执行最多 100000 步、64 层调用。',
  ),
  challenge: T('选“同一个函数，两种实参”，说出五个正确的版本为什么都要读 8 次内存。再删掉 add2(&b, &b) 和 print(b) 两行，看读写次数从哪个版本开始变少，为什么。'),
  answer: T(
    'add2 只有一份代码，要同时照顾两次调用。形参 p 收到过 &a 和 &b，集合是 {a, b}；q 两次收到的都是 &b，集合是 {b}。它们有共同的 b，所以写完 *p，*q 就可能变了，必须重读。第二次调用里 p 和 q 真的都指向 b：第一行把 b 从 4 变成 8，第二行用新的 8 再加一次，得 16；故意写错的一版还用旧的 4，打印 12。删掉那两行以后，p → {a}，q → {b}，没有共同的变量。从合并式开始，*q 只读一次，第一次写 *p 也没有人读，可以删掉：读内存从 4 次变成 3 次，写内存从 2 次变成 1 次。看谁取过地址的一版省不掉，因为 a 和 b 都被取过地址，它分不开。',
  ),
  quiz: {
    question: T('程序执行 *p = 1; *q = 2; print(*p);。编译器什么时候可以直接打印 1，不再读内存？'),
    options: [
      T('p 和 q 名字不同就可以'),
      T('证明了 p 和 q 的指向集合没有共同的变量'),
      T('p 和 q 都是 int *，类型相同就可以'),
    ],
    correct: 1,
    explain: T(
      '*q = 2 改不到 p 指向的变量，*p 才一定还是 1。指向集合没有共同的变量，就证明了这一点。名字不同说明不了什么；类型相同反而说明它们可能指向同一个变量，类型不同才能用来排除。',
    ),
  },
};

export const aliasPresets = [
  {
    id: 'al-ladder',
    label: T('由粗到细 · 每种分析多省一点'),
    code: `${T('// 哪些读可以省掉，要看每个指针可能指向谁')}\nint n = 1;\nint x = 2;\nint y = 3;\nint z = 4;\nint *p = &x;\nint *q = &y;\nint *r = &z;\nint main() {\n  int *t = p;\n  t = q;\n  n = 10;\n  z = 15;\n  *r = 20;\n  *p = 30;\n  *q = 40;\n  print(n);\n  print(z);\n  print(x);\n  *t = 50;\n  print(*p);\n  print(y);\n  return 0;\n}`,
    prediction: T('正确的输出是 10、20、30、30、50。当作指针从不重叠的一版，会在哪几个 print 上出错？'),
  },
  {
    id: 'al-add2',
    label: T('同一个函数，两种实参 · p 和 q 可以是同一个'),
    code: `${T('// 把 *q 加到 *p 上，加两次；第二次调用时 p 和 q 指向同一个变量')}\nint a = 3;\nint b = 4;\nvoid add2(int *p, int *q) {\n  *p = *p + *q;\n  *p = *p + *q;\n}\nint main() {\n  add2(&a, &b);\n  print(a);\n  add2(&b, &b);\n  print(b);\n  return 0;\n}`,
    prediction: T('add2(&b, &b) 以后，b 是 12 还是 16？第二行的 *q 能不能不读？'),
  },
  {
    id: 'al-loop',
    label: T('循环里的 *k · 只读一次行不行'),
    code: `${T('// 每个元素都乘上 *k；k 指向过 two，也指向过 ten')}\nint a[6] = {1, 2, 3, 4, 5, 6};\nint two = 2;\nint ten = 10;\nvoid scale(int *k) {\n  int i = 0;\n  while (i < 6) {\n    a[i] = a[i] * *k;\n    i = i + 1;\n  }\n}\nint main() {\n  scale(&two);\n  scale(&ten);\n  print(a[0]);\n  print(a[5]);\n  return 0;\n}`,
    prediction: T('k 可能指向 two 或 ten，说不准是哪一个。这样还能把 *k 提到循环外面吗？'),
  },
  {
    id: 'al-overlap',
    label: T('指针指到数组自己 · 乘数中途变了'),
    code: `${T('// 第二次调用把 a[2] 的地址传进去，循环会改掉自己的乘数')}\nint a[6] = {1, 2, 3, 4, 5, 6};\nint ten = 10;\nvoid scale(int *k) {\n  int i = 0;\n  while (i < 6) {\n    a[i] = a[i] * *k;\n    i = i + 1;\n  }\n}\nint main() {\n  scale(&ten);\n  scale(&a[2]);\n  print(a[1]);\n  print(a[3]);\n  return 0;\n}`,
    prediction: T('scale 的代码和上一个例子一样，只是传进来的地址不同。a[3] 最后是多少？'),
  },
  {
    id: 'al-order',
    label: T('指针后来改指别处 · 先后有没有关系'),
    code: `${T('// p 先指向 x，后来改指 y')}\nint x = 1;\nint y = 2;\nint *p = &x;\nint main() {\n  *p = 5;\n  p = &y;\n  *p = 7;\n  print(x);\n  print(y);\n  return 0;\n}`,
    prediction: T('p 的集合是 {x, y}。*p = 7 会不会改到 x？哪种分析看得出来？'),
  },
  {
    id: 'al-double',
    label: T('指针的指针 · 换掉别人的指向'),
    code: `${T('// aim 经过 int ** 让 p 改指 y；q 没有变')}\nint x = 1;\nint y = 2;\nint *p = &x;\nint *q = &x;\nvoid aim(int **where, int *to) {\n  *where = to;\n}\nint main() {\n  x = 10;\n  aim(&p, &y);\n  *p = 20;\n  *q = 30;\n  print(x);\n  print(y);\n  print(*p + *q);\n  return 0;\n}`,
    prediction: T('main 里没有写过 p = …，可 p 还是变了。两种算法各认为 p 和 q 指向谁？'),
  },
  {
    id: 'al-null',
    label: T('可能是 null · 没有用的写也不能删'),
    code: `${T('// 第一次写马上被第二次盖掉，可是指针可能是 null')}\nint x = 0;\nint *pick(int n) {\n  if (n == 3) {\n    return null;\n  }\n  return &x;\n}\nint main() {\n  int i = 0;\n  while (i < 5) {\n    int *p = pick(i);\n    *p = i;\n    *p = i + 1;\n    print(x);\n    i = i + 1;\n  }\n  return 0;\n}`,
    prediction: T('第一次写的值没有人读，能删掉吗？删掉以后，程序会在哪一行报错？'),
  },
  {
    id: 'al-call',
    label: T('函数会改哪些变量 · 调用以后还要不要重读'),
    code: `${T('// 循环里有一次调用；limit 每一轮都要重新读吗')}\nint count = 0;\nint total = 0;\nint limit = 4;\nint *where = &total;\nvoid note() {\n  count = count + 1;\n}\nint main() {\n  int i = 0;\n  while (i < limit) {\n    *where = *where + i;\n    note();\n    i = i + 1;\n  }\n  print(total);\n  print(count);\n  return 0;\n}`,
    prediction: T('note() 和 *where = … 都夹在两次读 limit 中间。要知道什么，才敢只读一次？'),
  },
];
