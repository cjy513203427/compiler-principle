import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LLVM_MEMORY_SSA_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/docs/MemorySSA.md';
export const LLVM_DSE_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Scalar/DeadStoreElimination.cpp';
export const GCC_VIRTUAL_OPERANDS_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/doc/tree-ssa.texi';

export const memssaLesson: Lesson = {
  id: 'memssa',
  number: '55',
  title: T('内存 SSA'),
  english: 'Memory SSA',
  question: T('局部变量在 SSA 里每写一次就换一个名字，谁用了谁一眼就能看出来。放在内存里的变量，能不能也这样？'),
  intro: T(
    '实验 13 给局部变量编了版本号，可是内存里的变量可以经过指针改掉，名字对不上，没法照搬。实验 47 算出了每次读写可能碰到谁，这里接着用它的结果：把整块内存当成一个变量来编版本号，再从每次读沿着版本往回找，看最后是谁可能改过它。输入还是那种像 C 的程序。六个版本都真的执行一遍，其中一版在汇合处故意只看一条边，看它什么时候读到旧值。',
  ),
  chapter: '07',
  minutes: 26,
  icon: '▣',
  color: 'orange',
  walkthrough: [
    {
      title: T('内存里的变量，名字靠不住'),
      body: T(
        '实验 13 里，局部变量每写一次就换一个版本名，读的时候名字相同，值就相同。内存里的变量做不到：*p = 5 没有提到 x，却可能改了 x。那么第二次读 x 之前，x 有没有被改过？最直接的办法是从这次读开始，一条条指令往回找，看哪条写可能碰到 x；碰到分支，每条路都要找。中间那些加减、比较和跳转和内存没有关系，也得一条条看过去。每次读都这样找一遍，程序长了就很慢。LLVM 的文档说，它以前的内存依赖分析稍不小心，就会写出平方级的算法。',
      ),
      example: T('x = 5;\ny = 6;\nprint(x);\n*p = 7;        // 会改到 x 吗？\nprint(x);      // 往回找：*p = 7、print、y = 6、x = 5 …'),
      exampleLanguage: 'text',
    },
    {
      title: T('把整块内存当成一个变量'),
      body: T(
        '内存 SSA（Memory SSA）的办法是：不管写的是哪个变量，都算把“内存”这一个变量改了一次，产生一个新版本。这样的写叫 MemoryDef，它记下自己是从哪个版本改来的。读不改内存，只记下自己看到的是哪个版本，叫 MemoryUse。刚进函数时的内存是版本 0，LLVM 叫它 liveOnEntry。调用函数也一样：可能写内存的调用是 MemoryDef，只读内存的调用是 MemoryUse，两样都不做的不用管。于是所有的写连成一条链，读挂在链上，不碰内存的指令都不在链上。',
      ),
      example: T('默认例子的开头：\n\nx = 5        1 = MemoryDef(0)\ny = 6        2 = MemoryDef(1)\nt1 = x       MemoryUse(2)\nt2 = x       MemoryUse(2)'),
      exampleLanguage: 'text',
    },
    {
      title: T('几条路汇合，放一个 φ'),
      body: T(
        '循环开头有两条进来的边：第一次进来，内存是版本 2；转完一圈回来，内存是循环里那次写产生的版本 4。两边的版本不同，就像实验 13 那样放一个 φ，叫 MemoryPhi，它自己也是一个新版本。放在哪里还是用支配边界来算，不用另学新办法。和实验 13 只有一点不同：普通的 φ 说“变量在这里换了值”，MemoryPhi 只说“内存在这里可能换了版本”，你关心的那个变量也许两边都没动过。',
      ),
      example: T('L1:          3 = MemoryPhi(2, 4)\nt3 = limit   MemoryUse(3)\n  …\n*t5 = t8     4 = MemoryDef(3)\ngoto L1'),
      exampleLanguage: 'text',
    },
    {
      title: T('版本相同，不用再读'),
      body: T(
        '编好版本号，马上就能用。两次读的地址相同，看到的版本也相同，中间就没有任何写，值一定一样，第二次不用读。刚写进去的值也可以直接拿来用：x = 5 产生版本 1，看到版本 1 的读，读 x 就是 5。本页沿支配树给每个值编号，做法和实验 19 的公共子表达式消除一样，只是读内存的“操作数”多了一个版本号。默认例子这样做，读内存从 17 次变成 10 次，一步都不用往回走。',
      ),
      example: T('t1 = x       MemoryUse(2)   → 地址 x，版本 2\nt2 = x       MemoryUse(2)   → 地址 x，版本 2\n\n地址和版本都相同，t2 就是 t1'),
      exampleLanguage: 'text',
    },
    {
      title: T('版本变了，变量不一定变'),
      body: T(
        '第 8 行的 x = 5 产生版本 1，下一行的 y = 6 产生版本 2，之后的 print(x) 看到的是版本 2。只比版本号，会以为 x 可能变了。所以要往回走一段：从看到的版本开始，每碰到一次写，就问实验 47 的别名分析“它可能改到 x 吗”。不可能，就跳到它的上一个版本接着问；可能，就停下。停下的地方叫改写点（Clobbering access），以后拿改写点代替看到的版本去比。LLVM 把这样往回走的程序叫 walker，找到的答案会记下来，下次不用再走。“写了一长串别的变量”里，最后一次读 p 要跳过 8 次写数组，走到版本 0。',
      ),
      example: T('print(x) 看到版本 2：\n\n  版本 2   y = 6   改不到 x，跳过\n  版本 1   x = 5   就是写 x，停下\n\n改写点是版本 1，值是 5，不用读'),
      exampleLanguage: 'text',
    },
    {
      title: T('走到 φ：每条边都要问'),
      body: T(
        '走到 φ，就顺着每条进来的边分别往上找。几条边都停在同一个版本，说明这几条路上都没有改过它，可以穿过 φ；答案不同，就停在 φ。循环里有一条边会绕回同一个 φ，那说明转一圈什么也没改，不算另一个答案。默认例子里，循环条件每一轮都读 limit，看到的是循环开头的 φ；两条边往上都到版本 0，改写点在循环外面，这次读就能提到循环外面，只读一次。故意写错的一版只看第一条边，也就是第一次进来的那条，于是以为循环里没有人改过 x，最后打印了 5，正确的是 8。',
      ),
      example: T('读 limit，看到版本 3 = MemoryPhi(2, 4)：\n\n  第一次进来   版本 2 → 1 → 0   都改不到 limit\n  转完一圈     版本 4 → 3       又回到这个 φ，不算\n\n改写点是版本 0 → 提到循环外面'),
      exampleLanguage: 'text',
    },
    {
      title: T('往下走：这次写有没有人读'),
      body: T(
        '链也可以往下走。从一次写出发，看谁用了它产生的版本：是读，就问可不可能读到它；是写同一个地址的写，这条路就到头了，旧值被盖掉；是别的写或者 φ，就接着往下看。每条路都走完，没有人读，这次写就可以删掉，也就是实验 47 说的死写入消除。“有人读和没人读的写”里，x = 1 在两条分支上都先被盖掉，可以删；y = 2 可能被 *p 读到，要留着。还有一条老规矩：指针可能是 null 时，这次写本来会报错，删掉就把错误藏起来了，所以没有人读也不删。',
      ),
      example: T('x = 1  产生版本 3，往下看：\n\n  版本 4   y = 2        不是 x，接着看\n  版本 5   x = 3        盖掉了，这条路到头\n  版本 6   x = 4        盖掉了，这条路到头\n\n没有人读版本 3 里的 x → 删掉 x = 1'),
      exampleLanguage: 'text',
    },
    {
      title: T('为什么不给每个变量各编一份'),
      body: T(
        '每个变量各有自己的版本号，读的时候就不用往回走，看上去更好。问题是一次写可能改到好几个变量：*p 有几个可能的目标，就要给几个变量各加一个新版本，一次函数调用常常要加一大串，每个变量还要各放自己的 φ。“只读的调用和会写的调用”里，整块内存只要 1 个 φ，每个变量各编一份要 2 个。LLVM 的文档还说，几种别名分析的结论会互相冲突，本来就分不出一种让每个优化都满意的办法；分成几份，只是多出一堆版本，优化还是得再去问别名。所以 LLVM 只用一个变量，GCC 起初分成好几份，后来也改成了一份。',
      ),
      example: T('*p = 1;       // p 可能指向 x、y、z\n\n各编一份：x2 = …  y2 = …  z2 = …   三个新版本\n只编一份：1 = MemoryDef(0)         一个新版本，\n                                   要用时再问它改到谁'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('怎样知道做得对'),
      body: T(
        '参考执行还是实验 47 那个单独的解释器，每次用到变量都读内存；五个正确版本的输出、报错和返回值都要和它一致，影子内存还会抓住“用了旧值但输出碰巧相同”的情况。这里再多查一件事：程序照写执行时，记下每个变量最后一次真正被改是什么时候，也记下每个版本是什么时候产生的。每次读内存，都核对改写点没有找得太早：真正改它的那次写，不能比改写点更晚。单元测试又随机生成一批带指针、循环、函数和 null 的程序，逐一核对这两件事。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        'LLVM 用 opt -passes=\'print<memoryssa-walker>\' 就能打印出本页这样的标注，MemoryDef、MemoryUse、MemoryPhi 和 liveOnEntry 都是它的写法。它的死写入消除从一次写往上找更早的写，再检查中间有没有人读；循环里地址会变的写要另外小心，不然会以为自己盖掉了自己。GCC 的做法相同，名字不一样：每条碰内存的语句只有一个虚拟操作数，写的标 # .MEM_3 = VDEF <.MEM_2>，读的标 # VUSE <.MEM_3>，往回走的函数叫 walk_non_aliased_vuses，它还限制最多问多少次，免得太慢。',
      ),
    },
    {
      title: T('和实验 47 的做法比'),
      body: T(
        '实验 47 在程序的每个位置都记一张表，写着哪些地址的值已经知道，再像实验 08 那样反复传，直到不再变。表里记的大多用不上。内存 SSA 只记一条链，谁要读，谁才去问。两种做法省下的读写在多数程序里一样多，也各有做不到的地方。两条分支都写了 x，写进去的值又相同时，实验 47 的表能看出汇合以后还是这个值；这里走到 φ，两边是两次不同的写，就停下来重读一次。',
      ),
    },
  ],
  misconception: T(
    '“内存 SSA 给每个变量、每个地址各编了一套版本号”：不是，整块内存只有一套。看到一个新版本，只知道内存里有什么东西可能变了，不知道是不是你要读的那个。所以版本相同能说明值没有变，版本不同却什么也说明不了，还得往回走，再问别名分析。',
  ),
  limit: T(
    '输入的方言、大小限制和执行上限都和实验 47 一样：int、int * 和 int **，全局的 int 数组，函数，if 和 while；程序最多 2000 个字符、12 个全局变量、8 个函数，参考执行最多 100000 步、64 层调用。问别名时只用包含式的结果，不分语句先后。版本号只在一个函数里面编，每次调用整个算一次写或一次读。走到 φ 两边答案不同就停下，不会再放一个新的 φ 把两边的值合起来。每次改完代码，版本号都从头重编；真实的编译器是边改边更新。提到循环外面的读，在循环一轮都不转时会多读一次。只数读写内存的次数，局部变量和临时值都算在寄存器里。程序结束以后没有人再看内存，所以最后的写也可以删掉。',
  ),
  challenge: T('选“只有一条分支写 x”，先看“穿过 φ”这一步：第一个 print(x) 不用读，第二个 print(x) 为什么还要读？再把 x = 8 改成 y = 8，看读写次数怎么变，为什么。'),
  answer: T(
    '第一个 print(x) 看到第一个 if 之后的 φ。两条边上写的都是 y，往上都停在 x = 7，答案相同，可以穿过去，值就是 7。第二个 print(x) 看到第二个 if 之后的 φ：走进分支的那条边停在 x = 8，没走进去的那条停在 x = 7，答案不同，只好停在 φ 再读一次。故意写错的一版只看第一条边，打印了 7。把 x = 8 改成 y = 8 以后，整段程序只有 x = 7 写过 x，两个 print(x) 都停在它那里，x 一次也不用读，x = 7 也就没有人读了，可以删掉：读内存从 3 次变成 2 次，只剩 on 和 y 各一次；写内存从 3 次变成 2 次。',
  ),
  quiz: {
    question: T('两次读 x 之间有一次写 *p。第一次读看到版本 3，第二次读看到版本 4。第二次读能省掉吗？'),
    options: [
      T('不能，版本不同，值就不同'),
      T('能，读的是同一个变量，版本号不用管'),
      T('要看 *p 会不会改到 x：不会，就能跳过版本 4，两次读的改写点相同'),
    ],
    correct: 2,
    explain: T(
      '版本 4 只说明内存里有东西可能变了。从版本 4 往回走，问别名分析 *p 可不可能改到 x：不可能，就跳到版本 3，两次读有同一个改写点，值相同，可以省掉；可能，就停在版本 4，要再读一次。',
    ),
  },
};

export const memssaPresets = [
  {
    id: 'ms-ladder',
    label: T('一步步省 · 从比版本号到穿过 φ'),
    code: `${T('// 循环经过 *p 改 x；x、limit 和 p 各要读几次？')}\nint x = 1;\nint y = 2;\nint limit = 3;\nint *p = &x;\nint main() {\n  int i = 0;\n  x = 5;\n  y = 6;\n  print(x);\n  print(x);\n  while (i < limit) {\n    *p = *p + i;\n    i = i + 1;\n  }\n  print(x);\n  print(y);\n  return 0;\n}`,
    prediction: T('正确的输出是 5、5、8、6。limit、p 和 y 在循环里都没有变过，哪一步开始看得出来？'),
  },
  {
    id: 'ms-branch',
    label: T('只有一条分支写 x · 什么时候能穿过 φ'),
    code: `${T('// 第一个 if 两边都写 y，第二个 if 只在一边写 x')}\nint x = 1;\nint y = 2;\nint on = 1;\nint main() {\n  x = 7;\n  if (on == 1) {\n    y = 3;\n  } else {\n    y = 4;\n  }\n  print(x);\n  if (on == 1) {\n    x = 8;\n  }\n  print(x);\n  print(y);\n  return 0;\n}`,
    prediction: T('两个 print(x) 都在汇合以后。哪一个可以不读内存？'),
  },
  {
    id: 'ms-nested',
    label: T('两层循环 · 读能提到多外面'),
    code: `${T('// 里层循环只写数组 a；rows 和 step 一直没有变')}\nint a[4] = {1, 2, 3, 4};\nint rows = 3;\nint step = 10;\nint main() {\n  int i = 0;\n  while (i < rows) {\n    int j = 0;\n    while (j < 4) {\n      a[j] = a[j] + step;\n      j = j + 1;\n    }\n    i = i + 1;\n  }\n  print(a[0]);\n  print(a[3]);\n  print(rows);\n  return 0;\n}`,
    prediction: T('step 在里层循环里读了 12 次。内存版本有两个 φ，要穿过几个，它才能只读一次？'),
  },
  {
    id: 'ms-overlap',
    label: T('指针指到数组自己 · 穿不过去的 φ'),
    code: `${T('// k 可能指向 a[1]，循环写 a[i] 时会把 *k 改掉')}\nint a[4] = {1, 2, 3, 4};\nint two = 2;\nvoid scale(int *k) {\n  int i = 0;\n  while (i < 4) {\n    a[i] = a[i] * *k;\n    i = i + 1;\n  }\n}\nint main() {\n  scale(&two);\n  scale(&a[1]);\n  print(a[0]);\n  print(a[1]);\n  print(a[2]);\n  return 0;\n}`,
    prediction: T('读 *k 走到循环开头的 φ，两条边的答案相同吗？只看第一条边会算错哪个元素？'),
  },
  {
    id: 'ms-call',
    label: T('只读的调用和会写的调用 · 谁算新版本'),
    code: `${T('// bonus 只读 limit，note 会写 count')}\nint count = 0;\nint total = 0;\nint limit = 4;\nvoid note() {\n  count = count + 1;\n}\nint bonus(int n) {\n  return n + limit;\n}\nint main() {\n  int i = 0;\n  while (i < limit) {\n    total = total + bonus(i);\n    note();\n    i = i + 1;\n  }\n  print(total);\n  print(count);\n  return 0;\n}`,
    prediction: T('循环里有两次调用，哪一次产生新的内存版本？limit 还要不要每一轮都读？'),
  },
  {
    id: 'ms-dead',
    label: T('有人读和没人读的写 · 沿链往下走'),
    code: `${T('// p 可能指向 y，也可能指向 x')}\nint x = 0;\nint y = 0;\nint on = 0;\nint *p = &x;\nint main() {\n  if (on == 1) {\n    p = &y;\n  }\n  x = 1;\n  y = 2;\n  if (on == 1) {\n    x = 3;\n    print(*p);\n  } else {\n    x = 4;\n  }\n  y = 5;\n  print(x);\n  print(y);\n  return 0;\n}`,
    prediction: T('x = 1 和 y = 2 后来都被盖掉了。为什么只有一个能删？'),
  },
  {
    id: 'ms-null',
    label: T('可能是 null 的写 · 没人读也要留着'),
    code: `${T('// 第一次写马上被盖掉，可是 p 有一次是 null')}\nint x = 0;\nint *pick(int n) {\n  if (n == 3) {\n    return null;\n  }\n  return &x;\n}\nint main() {\n  int i = 0;\n  while (i < 5) {\n    int *p = pick(i);\n    *p = i;\n    *p = i + 1;\n    print(x);\n    i = i + 1;\n  }\n  return 0;\n}`,
    prediction: T('*p = i 的值没有人读。删掉它，报错的行号会变吗？'),
  },
  {
    id: 'ms-long',
    label: T('写了一长串别的变量 · 往回走要多远'),
    code: `${T('// 中间 8 次写都在数组里，没有碰过 x 和 p')}\nint a[8];\nint x = 9;\nint *p = &x;\nint main() {\n  a[0] = *p;\n  a[1] = a[0] + 1;\n  a[2] = a[1] + 1;\n  a[3] = a[2] + 1;\n  a[4] = a[3] + 1;\n  a[5] = a[4] + 1;\n  a[6] = a[5] + 1;\n  a[7] = a[6] + 1;\n  print(a[0]);\n  print(a[7]);\n  print(*p);\n  return 0;\n}`,
    prediction: T('最后一次读 p 要跳过几个版本？没有版本号，要往回看多少条指令？'),
  },
];
