import type { Lesson } from './lessons';
import { T } from '../i18n';

export const IBURG_REFERENCE = 'https://cwf.github.io/pro/Fraser,%20Hanson,%20and%20Proebsting.%20Engineering%20a%20simple,%20efficient%20code-generator%20generator.pdf';
export const BURS_LECTURE_REFERENCE = 'https://pages.cs.wisc.edu/~fischer/cs701.f08/lectures/Lecture15.pdf';
export const X86_IMUL_REFERENCE = 'https://www.felixcloutier.com/x86/imul';
export const X86_LEA_REFERENCE = 'https://www.felixcloutier.com/x86/lea';
export const ARM_CONSTANTS_REFERENCE = 'https://devblogs.microsoft.com/oldnewthing/20210603-00/?p=105276';
export const ARM_ARITHMETIC_REFERENCE = 'https://devblogs.microsoft.com/oldnewthing/20210604-00/?p=105280/';

export const bursLesson: Lesson = {
  id: 'burs',
  number: '48',
  title: T('指令选择：怎样才最省'),
  english: 'Optimal instruction selection',
  question: T('同一条语句有好几种翻译法。编译器怎样保证挑到的是最省的一种？换一台机器，又要改多少？'),
  intro: T(
    '原书第 08 讲说，指令选择就是在功能相同的指令组合里挑代价最低的，算法有树覆盖和 BURS 等。实验 22 用过其中一种，叫最大吞进，它不保证最省。这里补上能保证的：动态规划，以及把它做成一张表的 BURS。同一段程序分别翻译成 x86 和 ARM 的指令，四个版本都真的执行一遍，其中一版故意漏掉一条规则，看它怎样改错变量。',
  ),
  chapter: '08',
  minutes: 28,
  icon: '▧',
  color: 'blue',
  walkthrough: [
    {
      title: T('一条语句，一棵树'),
      body: T(
        '实验 22 把三地址代码接回成表达式树，这里直接从语句得到树。叶子是变量、常数和数组的地址，上面是加、减、乘和读写内存。a[i] 要先算出地址：一个 int 占 4 个字节，所以第 i 个元素在“a 的地址 + i × 4”，原书第 08 讲也是这样写的。树里用 &a 表示 a 的地址，用方括号表示去内存里读或写那个地址。变量放在寄存器里，用到它不需要指令；常数和地址要不要先放进寄存器，就看用哪条指令了。',
      ),
      example: T('int s = y + x * 9;      a[i] = a[i] * 8;\n\n      s =                    写内存\n       |                    /      \\\n       +              &a + i×4      ×\n      / \\                         /   \\\n     y   ×                    读内存   8\n        / \\                      |\n       x   9                 &a + i×4'),
      exampleLanguage: 'text',
    },
    {
      title: T('一条指令，盖住一小块树'),
      body: T(
        '把每条指令看成一块瓦片，它能盖住树上固定形状的一小块。整棵树都盖住了，就翻译完了，这叫树覆盖（Tree covering）。最省事的办法是一个节点用一条指令，一定盖得住，可是很浪费。x86 的 mov t1, [a + i*4] 一条就能盖住六个节点：读内存、加、a 的地址、乘、i 和 4。方括号里能怎样写地址，叫寻址方式（Addressing mode）。本页给每条指令定了代价：普通指令 1，乘法 3，每访问一次内存再加 3。这些是教学用的数，只用来比较，不是真实的时钟周期。',
      ),
      example: 'a[i]\n\nmov  t1, offset a     1\nmov  t2, i            1\nmov  t3, 4            1\nimul t2, t3           3\nadd  t1, t2           1\nmov  t4, [t1]         4      → 11\n\nmov  t1, [a + i*4]    4      → 4',
      exampleLanguage: 'asm',
    },
    {
      title: T('把机器写成一张规则表'),
      body: T(
        '原书说，后端每支持一种新的 CPU 就要一套新代码，工作量很大；更好的办法是把 CPU 有哪些指令描述出来，再据此生成代码生成器。描述的办法和实验 11 的产生式很像：左边是一个非终结符，表示“变成了什么”；右边是树的一小块，后面写上代价和指令。这样的一组规则叫树文法（Tree grammar）。本页最常用的是两个名字：reg 是任意一个寄存器，只许读；tmp 是刚算出来、没有别人在用的寄存器，可以改写。有的规则没有指令，比如 x86 的 mem ← part + disp，只说明方括号里可以这样写，代价是 0。',
      ),
      example: T('ARM 的几条规则：\n\nop2 ← reg × pow     0   先左移，再参加运算，不用单独的指令\ntmp ← reg + op2     1   add tmp, reg, op2\ntmp ← reg × odd     1   add tmp, reg, reg, lsl #k\ntmp ← reg × reg     3   mul tmp, reg, reg\ntmp ← prod + reg    3   mla tmp, prod, reg'),
      exampleLanguage: 'text',
    },
    {
      title: T('最大吞进为什么会多花'),
      body: T(
        '最大吞进从树根开始，每次挑盖住节点最多的一块。ARM 有一条 mla，一次做完乘和加，盖得比 add 多，它当然选 mla。可是 mla 的两个因数都必须放在寄存器里，9 也要先用一条 mov 装进去，一共花 4。另一种盖法是用两条 add：第一条让 x 左移 3 位再加上 x，正好是 x × 9，原书第 07 讲介绍强度削减时也举了这个例子；第二条再加 y，一共只花 2。最大吞进选第一块的时候，只看它有多大，没有算剩下的部分要花多少。',
      ),
      example: 'y + x * 9\n\nmov t1, #9                1\nmla s, x, t1, y           3      → 4\n\nadd t1, x, x, lsl #3      1\nadd s, y, t1              1      → 2',
      exampleLanguage: 'asm',
    },
    {
      title: T('从叶子往上，记下每种结果的最小代价'),
      body: T(
        '要不漏掉更省的盖法，就从叶子往上走。走到一个节点，它的孩子都已经算好了：变成 reg 最少要多少，变成 tmp 最少要多少。于是只要把每条能用的规则试一遍，规则的代价加上孩子的代价，每种结果留下最小的，再记住用的是哪条规则。大问题的最优答案，用已经存好的小问题的最优答案拼出来，每个小问题只算一次，这种办法叫动态规划（Dynamic programming）。走到树根，就知道整棵树最少要多少。然后从树根往下再走一遍，照着记下的规则写出指令。',
      ),
      example: T('先写规则自己的代价；reg 1 表示那一部分变成 reg 要 1\n\nARM，节点 x × 9：\n\n  tmp ← reg × reg    3 + reg 0 + reg 1  = 4\n  tmp ← reg × odd    1 + reg 0 + odd 0  = 1   ← 留下\n\n节点 y + x × 9：\n\n  tmp ← prod + reg   3 + prod 1 + reg 0 = 4\n  tmp ← reg + op2    1 + reg 0 + op2 1  = 2   ← 留下'),
      exampleLanguage: 'text',
    },
    {
      title: T('把比较提前做完：BURS'),
      body: T(
        '动态规划每编译一条语句，都要在每个节点上试好多条规则。可是规则表不变，节点的结果又只取决于它是什么运算、孩子的结果是什么。结果里真正起作用的是代价差多少，不是绝对值，所以把最小的一项减成 0，剩下的不同结果就只有几十种，每一种叫一个状态。编译器做好的时候，就能把“运算 + 孩子的状态 → 自己的状态”整张表填满；以后每个节点查一次表，选出来的指令和动态规划一样省。这套做法叫 BURS，自底向上重写系统（Bottom-up rewrite system），原书第 16 讲说 HotSpot 的 C2 编译器用的就是它。代价是表里的数必须提前定死，不能看到程序以后再算。',
      ),
      example: T('默认例子有 37 个节点，ARM：\n\n  动态规划   试 544 次规则，每编译一次都要试\n  BURS       86 个状态，435 格，只填一次；以后查 37 次表'),
      exampleLanguage: 'text',
    },
    {
      title: T('换一台机器，只换表'),
      body: T(
        'x86 的加减可以直接用内存里的数：add t1, [a + i*4]。原书把这叫 Register-Memory 架构。ARM 只有 ldr 和 str 能碰内存，加减乘都在寄存器之间做，叫 Load-Store 架构；可是它的第二个操作数能在参加运算之前先左移几位。常数也不一样：x86 的指令里可以直接写 32 位的常数；ARM 的 add 只放得下一部分，本页只让它放 0 到 255，再大就先用 mov 装进寄存器，超过 65535 还要加一条 movt。这些差别都写在规则表里，覆盖树的算法一行也不用改。',
      ),
      example: T('a + b + 10\n\nx86：  lea s, [a + b + 10]      1\nARM：  add t1, a, b\n       add s, t1, #10           2\n\nx + 70000\n\nx86：  lea t1, [x + 70000]      1\nARM：  mov  t1, #4464\n       movt t1, #1               高 16 位\n       add  t2, x, t1           3'),
      exampleLanguage: 'text',
    },
    {
      title: T('漏写一条规则，就会改错变量'),
      body: T(
        'x86 的 sub t1, y 把结果写回 t1，原来的 t1 就没有了，这叫两地址指令。x 还要用的时候，不能写 sub x, y，要先用 mov t1, x 抄一份再减。规则表用 reg 和 tmp 把这件事管住：sub 的左边要 tmp，而变量只是 reg，从 reg 变成 tmp 要一条 mov，代价 1。故意写错的一版以为变量的寄存器也能随便改，省掉了这条 mov。代价看起来更低，可是 x 变成了 x − y，后面的 x 全错了。ARM 的 sub t1, x, y 把结果放进另一个寄存器，同样的错误就很少露出来。',
      ),
      example: T('int d = x - y;    // x 是 9，y 是 4\nprint(x);\n\n正确：  mov d, x        写错：  sub x, y      ← x 变成 5\n        sub d, y'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('怎样知道做得对，又怎样知道最省'),
      body: T(
        '选出来的指令在两台小机器上真的执行。机器只认指令，不知道树和规则，所以规则写错了就会算出别的数。输出、每个变量和每个数组元素，都要和一个直接走语法树的解释器一致；只有输出碰巧一样，会单独标出来。“最省”另外核对：单元测试随机生成几百段程序，用穷举的办法试遍每一种盖法，最小的代价必须和动态规划算出的一样，查表得到的也一样。',
      ),
    },
    {
      title: T('真实的编译器怎么做'),
      body: T(
        '原书第 16 讲说，Graal 的指令选择比较简单：从树根开始拿一张规则表去匹配，比如“加法的一边是读内存，而且这个读只有一个人用”，就合成一条 add；HotSpot 的 C2 用 BURS，花的时间更长，效果更好一些。1992 年的 iburg 论文比较过两种做法：iburg 在编译时做动态规划，burg 提前把表做好；装进同一个 C 编译器 lcc 里，burg 给节点标记的速度快 6 到 12 倍，不过这一步本来只占编译时间的 8.5%–12.4%，换成 burg 以后占 1.1%–2.0%。iburg 的好处是代价可以在编译时现算，也更容易读懂。',
      ),
    },
    {
      title: T('“最省”只对这棵树、这张表成立'),
      body: T(
        '(x + 1) * 8 和 x * 8 + 8 结果一样，树不一样，x86 上一个花 2，一个花 1：动态规划只负责把给定的树盖好，不会把它改写成另一棵。代价也只是表里写的数，改成 cost imul 1; 选法就跟着变。还有两件事没有算进来：一个结果被用好几次时，程序其实是一张图（实验 28 的 DAG），图上的最优覆盖是公认的难题；寄存器不够用时，多出来的读写内存要等寄存器分配（实验 17）才知道。',
      ),
    },
  ],
  misconception: T(
    '“一条指令做的事越多，代码就越省”：mla 一条顶两条，可是它要求因数都在寄存器里，9 得另外装一次。省不省要看整棵树加起来，不能只看一块。反过来，代价最低也不等于跑得最快：真实的 CPU 可以同时执行好几条指令，本页只把各条指令的代价加在一起。',
  ),
  limit: T(
    '输入只有 int 变量、全局的 int 数组、加减乘和 print，语句一条接一条，没有分支和循环；分支也能用同样的办法写成规则。算术按 32 位回绕，和两台机器的加减乘指令一致，所以怎样重新组合都不会改变结果。进入规则表之前，常数已经算好，减常数改写成加负数；a[i + 1] 先算 i + 1，没有把它并进地址。变量都放在寄存器里，寄存器不限个数：x\' 表示 x 换了一个新寄存器，因为旧值在那条语句里还要读。所以 x86 上 x = x + y 也会先抄一份再加：规则表不知道旧的 x 以后没人要了，真实的编译器靠活跃变量分析（实验 08）和复制合并（实验 21）省掉这条 mov。x86 部分按 32 位地址书写，ARM 部分只是子集：add 只放 0 到 255 的常数，真实的 ARM 还能表示另外一些数；lower16 和 upper16 表示数组地址的低、高 16 位。print 不算机器指令，代价 0。没有“读、改、写同一个内存位置”的一条指令，也没有除法。程序最多 2000 个字符、16 条语句，每棵树最多 40 个节点。',
  ),
  challenge: T('在默认程序最前面加一行 cost mla 1; 看 ARM 上 y + x * 9 的选法和代价有没有变。再把它改成 cost imul 1;，看 x86 上 a[i] * 8 换成了哪条指令，为什么。'),
  answer: T(
    'mla 的代价变成 1 以后，mov 加 mla 一共是 2，和两条 add 一样省。动态规划只在更小的时候才换，所以还是两条 add；最大吞进照旧选 mla，代价也降到 2，两种办法打平了。改成 cost imul 1; 以后，x86 的 imul t1, [a + i*4], 8 代价是 1 + 3 = 4，先读再左移是 4 + 1 = 5，于是动态规划换成一条 imul，把读内存也并了进去。x * 9 在 x86 上用 lea 和用 imul 都是 1，分不出高下，选哪条看规则在表里的先后。',
  ),
  quiz: {
    question: T('一棵树上，动态规划和最大吞进选出的代价一样。这说明什么？'),
    options: [
      T('最大吞进在别的树上也一定最省'),
      T('只说明在这棵树、这张代价表上，最大吞进恰好也最省'),
      T('动态规划没有起作用，可以去掉'),
    ],
    correct: 1,
    explain: T(
      '最大吞进每次只看眼前哪块最大，有时碰巧最省，有时不是，换一棵树或者改一个代价就可能多花。动态规划把每种结果的最小代价都算过，才能保证这棵树上没有更省的盖法。',
    ),
  },
};

export const bursPresets = [
  {
    id: 'bu-ladder',
    label: T('最大的一块，不一定最省'),
    code: `${T('// 看 x * 9 和 a[i] * 8：一条大指令，还是两条小指令')}\nint a[4] = {5, 6, 7, 8};\nint i = 2;\nint x = 3;\nint y = 10;\nint s = y + x * 9;\na[i] = a[i] * 8;\nprint(s);\nprint(a[i]);\nprint(y);`,
    prediction: T('ARM 有一条 mla，一次做完乘和加。y + x * 9 用它最省吗？'),
  },
  {
    id: 'bu-book',
    label: T('原书的例子 · a + b + 10 和 c[i] = b'),
    code: `${T('// 原书第 08 讲：clang -O2 用一条 lea 完成三个数相加')}\nint c[4] = {1, 2, 3, 4};\nint i = 1;\nint a = 7;\nint b = 2;\nint s = a + b + 10;\nc[i] = b;\nprint(s);\nprint(c[i]);`,
    prediction: T('两条语句在 x86 上各要几条指令？在 ARM 上呢？'),
  },
  {
    id: 'bu-two',
    label: T('两地址指令 · 减完以后 x 还在吗'),
    code: `${T('// x86 的 sub 和 imul 会改掉左边的寄存器')}\nint x = 9;\nint y = 4;\nint d = x - y;\nint m = x * y;\nprint(d);\nprint(m);\nprint(x);`,
    prediction: T('正确的输出是 5、36、9。故意写错的一版省掉了 mov，会打印什么？'),
  },
  {
    id: 'bu-memory',
    label: T('内存里的数 · 能不能直接拿来加'),
    code: `${T('// x86 的加减乘可以直接用内存里的数，ARM 要先读进寄存器')}\nint a[4] = {3, 1, 4, 1};\nint b[4];\nint i = 2;\nint sum = 100;\nint x = 5;\nsum = sum + a[i];\nsum = sum - a[0];\nb[i] = x * a[i];\nprint(sum);\nprint(b[i]);`,
    prediction: T('两台机器读写内存的次数一样吗？指令条数呢？'),
  },
  {
    id: 'bu-const',
    label: T('常数有多大 · 一条指令放不放得下'),
    code: `${T('// 同样是加一个常数，ARM 要看它有多大')}\nint x = 6;\nprint(x + 200);\nprint(x + 300);\nprint(x + 70000);\nprint(x - 200);\nprint(x * 7);\nprint(x * 10);\nprint(0 - x);`,
    prediction: T('ARM 的 add 在本页只放得下 0 到 255。x + 300 和 x + 70000 各要几条指令？'),
  },
  {
    id: 'bu-cost',
    label: T('改一个代价 · 选法跟着变'),
    code: `${T('// 假设这台 x86 的乘法和加法一样便宜')}\ncost imul 1;\nint a[4] = {5, 6, 7, 8};\nint i = 2;\nint x = 3;\nint y = 10;\nint s = y + x * 9;\na[i] = a[i] * 8;\nprint(s);\nprint(a[i]);\nprint(y);`,
    prediction: T('和第一个例子只差一行 cost。a[i] * 8 还会用左移吗？'),
  },
  {
    id: 'bu-lea',
    label: T('去掉一条指令 · 没有 lea 怎么办'),
    code: `${T('// without 把一条指令从规则表里去掉')}\nwithout lea;\nint x = 3;\nint y = 10;\nint s = x + y + 10;\nint t = x * 5;\nprint(s);\nprint(t);\nprint(x);`,
    prediction: T('lea 一条能做完 x + y + 10。去掉它，要多花几条指令？多出来的那条 mov 是干什么的？'),
  },
  {
    id: 'bu-shape',
    label: T('同一个意思，两棵树'),
    code: `${T('// (x + 1) * 8 和 x * 8 + 8 一样大，树不一样')}\nint x = 3;\nint p = (x + 1) * 8;\nint q = x * 8 + 8;\nprint(p);\nprint(q);`,
    prediction: T('动态规划能保证每棵树最省。两条语句的代价会一样吗？'),
  },
];
