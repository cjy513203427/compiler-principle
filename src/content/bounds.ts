import type { Lesson } from './lessons';
import { T } from '../i18n';

export const BOUNDS_CHECK_ELIMINATION_REFERENCE = 'https://en.wikipedia.org/wiki/Bounds-checking_elimination';
export const LLVM_IRCE_REFERENCE =
  'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Scalar/InductiveRangeCheckElimination.cpp';

export const boundsLesson: Lesson = {
  id: 'bounds',
  number: '39',
  title: T('边界检查消除'),
  english: 'Bounds-check elimination',
  question: T('循环条件已经保证下标不越界，还要每次都检查吗？'),
  intro: T(
    '原书第 07 讲把边界检查消除列为针对循环的第二种优化：读写数组元素时通常要检查下标是否越界，在循环里每次都检查，代价相当高；如果编译器能确定循环里用的下标不会越界，就可以把检查去掉。这一页用一个只有数组、标量和计数循环的小方言，把数组声明和循环头给出的已知条件写成“x ≤ y + 常数”，一条条连起来证明下标不越界；证不出来的检查，再试试把循环拆成三段，只在中间那段不检查。同一个程序交给四种做法真实执行：每次都检查、只靠证明、证明 + 拆分循环，以及完全不检查，对照结果和执行的检查次数。',
  ),
  chapter: '07',
  minutes: 24,
  icon: '[ ]',
  color: 'orange',
  walkthrough: [
    {
      title: T('每次读写数组都要检查两件事'),
      body: T(
        'Java、C# 这类语言保证不会读写数组以外的内存：每次读写 a[i]，都先检查 0 ≤ i，再检查 i < a.length，不满足就报错，这叫边界检查（Bounds check）。本页把前一个叫下界检查，后一个叫上界检查。C 不做这个检查，越界读写是实验 22 说过的未定义行为。检查本身只是一两次比较，可它在循环里每轮都要做，几个数组一起算的时候更多：“三个数组逐个相加”预设里 c[i] = a[i] + b[i] 一轮要读写 3 次数组，就是 6 次比较，12 轮一共 72 次。',
      ),
      example: T(
        'c[i] = a[i] + b[i];   相当于\nif (i < 0 || i >= a.length) 报错;\nif (i < 0 || i >= b.length) 报错;\nt = a[i] + b[i];\nif (i < 0 || i >= c.length) 报错;\nc[i] = t;',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('循环条件已经保证了'),
      body: T(
        '原书说，循环里的下标通常是循环变量，或者基于循环变量的归纳变量（实验 25）；编译器能确定它们不会越界，就可以消除边界检查的代码。for (i = 0; i < n; i++) 的循环体里，i 从 0 开始每轮加 1，所以 i ≥ 0；能进入循环体，说明 i < n，也就是 i ≤ n - 1。数组声明成 int a[n]，a.length 就等于 n。三条放在一起：0 ≤ i 已经成立，i ≤ n - 1 = a.length - 1 也成立，两个检查都不必做。编译时不知道 n 是多少也没关系，证明只用到它们之间的关系。像这样证明检查一定成立、把它去掉，就是边界检查消除（Bounds-check elimination）。',
      ),
      example: T(
        '// input n=12          n 编译时不知道\nint a[n];               a.length = n\nfor (i = 0; i < n; i++) {     i ≥ 0，i ≤ n - 1\n  a[i] = …;   0 ≤ i               ✓\n              i ≤ n - 1 ≤ a.length - 1   ✓\n}',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('把已知写成 x ≤ y + 常数，再连起来'),
      body: T(
        '这些已知条件都能写成“一个名字 ≤ 另一个名字 + 常数”的样子，叫差分约束（Difference constraint）：i ≤ n - 1、n ≤ a.length + 0，常数用 0 当名字，比如 0 ≤ i + 0。要证明的检查也写成这个样子：i < a.length 就是 i ≤ a.length - 1。把每条 x ≤ y + c 看成从 y 到 x、长度为 c 的一条边，从 y 走到 x 的一条路就是一串可以连起来的不等式，路的长度加起来就是推出的常数。所以找最短的那条路，看它的长度是否不超过要证明的常数就行。本页用 Bellman-Ford 算最短路，并把找到的那条路写成“i ≤ a.length - 1 ≤ 15 ≤ b.length - 5”这样的一串。',
      ),
      example: T(
        'int a[16];  int b[20];\nfor (i = 0; i < a.length; i++) { b[i + 4] = a[i] * 2; }\n要证 i + 4 < b.length，也就是 i ≤ b.length - 5\ni ≤ a.length - 1    循环条件\na.length = 16       声明\nb.length = 20       声明\n连起来：i ≤ a.length - 1 ≤ 15 ≤ b.length - 5   ✓',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('证不出来的检查'),
      body: T(
        '有三种情况证不出来。一是确实可能越界：for (i = 0; i <= a.length; i++) 最后一轮 i 等于 a.length，最多只能推出 i ≤ a.length。二是已知条件不够：b[i] = a[i + k] 要证 i + k ≤ a.length - 1，式子里同时有 i、k 和 a.length，写不成两个名字的差，最短路也帮不上忙。三是下标根本不是这种形式：a[idx[i]] 的下标是另一个数组的元素，要到运行时才知道；m[i * 4 + j] 有乘法，本页也不去推。证不出来不等于一定越界，只是编译器不能去掉这个检查。',
      ),
      example: T(
        'a[i]       i ≤ a.length - 1      能证就去掉\na[i + k]   i + k ≤ a.length - 1  三个名字，交给拆分循环\na[idx[i]]  idx[i] 运行时才知道   只能保留',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('拆分循环：中间那段不用检查'),
      body: T(
        '检查证不出来，但它只和循环变量差 ±1 倍、其余部分在循环里不变时，还可以在进入循环时算一下：i + k ≤ a.length - 1 就是 i ≤ a.length - k - 1，这一次运行里 a.length 和 k 都知道了，能算出一个数。于是把循环按 i 拆成三段：前段和后段照常检查，中间的主体一定满足条件，不用检查。LLVM 的 InductiveRangeCheckElimination 就这样把循环的迭代空间分成三段互不重叠的范围，主体循环可以证明不需要范围检查。本页叫它拆分循环（Loop splitting）。“偏移来自输入”预设里 k = 2 时，12 轮全在主体里；把 k 改成 5，主体只有 11 轮，最后一轮在后段，检查照样报错。',
      ),
      example: T(
        '进入循环时：hi = a.length - k - 1        一次计算\nfor (i = 0; i < n && i <= hi; i++)  主体，不检查 a[i + k] 的上界\nfor (; i < n; i++)                  后段，照常检查'
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('报错要在同一轮'),
      body: T(
        '会越界的程序，去掉检查以后也必须在同一个地方、以同样的方式停下，前面写过的值也要一样。拆分循环做到了：越界的那一轮一定在前段或后段，那里的检查原样保留。要是进入循环时算出“后面会越界”就直接报错，主体那些轮本该做的读写就都没做，结果和每次都检查时不同。完全不检查是另一种错法：本页把所有数组按声明的顺序连成一整块内存，a 后面紧接着 b。“多走一轮”预设里 a[8] 写进了 b[0]；“读过头”预设里 out 读到了隔壁 secret 的内容，程序却照样正常结束。',
      ),
      example: T(
        'int a[8];  int b[8] = 100 + i;\nfor (i = 0; i <= a.length; i++) { a[i] = i * 10; }\n每次都检查：i = 8 时报错，b 不变\n不检查：    a[8] 就是 b[0]，b[0] 从 100 变成 80'
      ),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('矛盾的已知条件：循环体不会执行'),
      body: T(
        '如果已知条件连成一个圈，圈上的常数加起来是负数，就会推出 x ≤ x - 1，这些条件不可能同时成立。比如 for (j = i + 1; j < i; j++) 要 j ≥ i + 1 又要 j ≤ i - 1。最短路算法会发现这样的负环：这个循环体一次也不会执行，里面的检查都可以去掉。',
      ),
    },
    {
      title: T('和其他优化的关系'),
      body: T(
        '原书在这一段举的例子是多个数组一起做向量运算：每次都检查，代价尤其高。去掉检查以后，循环体里少了可能报错的地方，实验 38 的循环向量化、实验 19 的循环外提也更容易做。本页能证明的都是循环变量加减常数和输入的下标；下标是用乘法算出来的归纳变量时，先像实验 25 那样认出它，才谈得上证明。',
      ),
    },
    {
      title: T('为什么不检查时读到了别的数组'),
      body: T(
        '本页的“不检查”把所有数组放进一整块连续的内存，下标越界就落到相邻的数组上，越出整块内存才崩溃。真实程序的内存布局更复杂，越界读写可能改掉别的变量、读出不该给出的数据，也可能直接崩溃。数组的边界检查正是为了把这种错误变成一个确定的报错。',
      ),
    },
  ],
  misconception: T(
    '“边界检查消除就是不检查边界”不对：只有证明一定不越界的检查才去掉，证不出来的要么保留，要么拆分循环后在前段和后段保留，越界的程序照样在同一轮报错。另一个误解是“既然能算出会越界，那就在循环开始前报错”：那样前面几轮该做的读写都没做，结果就和每次都检查不同了。',
  ),
  limit: T(
    '输入是本页的数组方言：第一行可以写 // input n=12 k=3 给出最多 4 个编译时不知道的输入（-1024–1024）；所有声明写在循环前面，int 数组的长度是整数或“输入 ± 整数”（运行时 0–1024，总共最多 4096 个元素），初值是下标 i 的表达式；int 标量的初值只能用输入和整数。循环写成 for (i = lo; i < hi; i++) 或 for (i = hi; i >= lo; i--)，起点和终点是整数，或输入、外层循环变量、a.length 加减一个整数；最多 8 个循环、套 3 层，每个循环最多 10 条语句。循环体只有赋值和内层循环，没有 if、break 和函数调用；% 右边只能是正整数，int 运算按 32 位回绕。证明只认“名字相加减再加减常数”的下标，不处理乘法、取余、数组元素和标量；拆分循环只处理循环变量系数为 ±1 的检查，前段、主体、后段是在一个循环里按轮次划分的，不真的生成三份代码。检查次数不含拆分时的计算，也不估算真实时间。',
  ),
  challenge: T(
    '用“偏移来自输入”预设，把第一行改成 // input n=12 k=5，看拆分循环的主体、后段各有几轮，报错停在哪里，和每次都检查是否一样。再把 k 改成 -1：这次是哪一段在检查，哪个检查报错？',
  ),
  answer: T(
    'k = 5 时，进入循环算出主体是 i ≤ a.length - k - 1 = 10，主体 11 轮（i = 0–10）不检查 a[i + k] 的上界，后段只有 i = 11 这一轮，a[16] 越界，和每次都检查一样停在第 5 行 i = 11，前 11 轮写的 b 也一样。k = -1 时，下界条件 i ≥ -k 变成 i ≥ 1，i = 0 落在前段，带着检查执行 a[-1]，下界检查报错；主体一轮也没来得及执行。',
  ),
  quiz: {
    question: T('int a[n]; 的循环 for (i = 0; i < n; i++) { b[i] = a[i + 1]; } 里，a[i + 1] 的上界检查能证明去掉吗？'),
    options: [
      T('能：i < n，而 a.length 就是 n'),
      T('不能：只能推出 i + 1 ≤ n，也就是 i + 1 ≤ a.length，要证的是 i + 1 ≤ a.length - 1'),
      T('不能：n 编译时不知道，含 n 的检查都证不出来'),
    ],
    correct: 1,
    explain: T(
      '要证 i + 1 < a.length，也就是 i ≤ a.length - 2。已知只有 i ≤ n - 1 = a.length - 1，差了 1；最后一轮 i = n - 1 时确实读 a[n]，越界了。n 不知道并不妨碍证明：同一个循环里 a[i] 的上界 i ≤ n - 1 = a.length - 1 就证得出来。',
    ),
  },
};

export const boundsPresets = [
  {
    id: 'bounds-basic',
    label: T('三个数组逐个相加 · 长度都是 n'),
    code: '// input n=12\nint a[n] = i * 3;\nint b[n] = 100 - i;\nint c[n];\nfor (i = 0; i < n; i++) {\n  c[i] = a[i] + b[i];\n}',
    prediction: T('n 编译时不知道。6 个检查里哪些能去掉？'),
  },
  {
    id: 'bounds-chain',
    label: T('i < a.length · 经过常数连起来'),
    code: 'int a[16] = i;\nint b[20];\nfor (i = 0; i < a.length; i++) {\n  b[i + 4] = a[i] * 2;\n}',
    prediction: T('循环条件只说了 i 和 a.length 的关系，b[i + 4] 的上界怎么证？'),
  },
  {
    id: 'bounds-reverse',
    label: T('倒着读、倒着走 · a[a.length - 1 - i]'),
    code: '// input n=10\nint a[n] = i;\nint b[n];\nfor (i = 0; i < n; i++) {\n  b[i] = a[a.length - 1 - i];\n}\nfor (i = n - 1; i >= 0; i--) {\n  a[i] = a[i] + b[i];\n}',
    prediction: T('a[a.length - 1 - i] 的下界要用到 i 的哪个范围？'),
  },
  {
    id: 'bounds-triangle',
    label: T('三角形的嵌套循环 · j 从 i 开始'),
    code: '// input n=6\nint a[n] = i + 1;\nint m[n];\nfor (i = 0; i < n; i++) {\n  for (j = i; j < n; j++) {\n    m[j] = m[j] + a[i] * a[j];\n  }\n}',
    prediction: T('内层循环只说了 j ≥ i，怎么知道 j ≥ 0？'),
  },
  {
    id: 'bounds-offset',
    label: T('偏移来自输入 · 拆分循环'),
    code: '// input n=12 k=2\nint a[n + 4] = i * i;\nint b[n];\nfor (i = 0; i < n; i++) {\n  b[i] = a[i + k] - a[i];\n}',
    prediction: T('k 编译时不知道，a[i + k] 的检查能证明吗？证不出来又能怎么办？'),
  },
  {
    id: 'bounds-off-by-one',
    label: T('多走一轮 · i <= a.length'),
    code: 'int a[8];\nint b[8] = 100 + i;\nfor (i = 0; i <= a.length; i++) {\n  a[i] = i * 10;\n}',
    prediction: T('最后一轮 i 等于几？不检查的话，a[8] 写到了哪里？'),
  },
  {
    id: 'bounds-overread',
    label: T('读过头 · 不检查就读到隔壁的 secret'),
    code: '// input n=6 m=8\nint data[n] = i + 1;\nint secret[4] = 7000 + i;\nint out[8];\nfor (i = 0; i < m; i++) {\n  out[i] = data[i];\n}',
    prediction: T('要读 m = 8 个，data 只有 6 个。每次都检查和不检查，out 里各是什么？'),
  },
  {
    id: 'bounds-indirect',
    label: T('间接下标与乘法下标 · 只能保留'),
    code: 'int idx[6] = i * 5 % 6;\nint a[6] = i * 10;\nint b[6];\nint m[16];\nfor (i = 0; i < 6; i++) {\n  b[i] = a[idx[i]];\n}\nfor (i = 0; i < 4; i++) {\n  for (j = 0; j < 4; j++) {\n    m[i * 4 + j] = i + j;\n  }\n}',
    prediction: T('a[idx[i]] 和 m[i * 4 + j] 都不会越界，为什么本页的编译器还是要检查？'),
  },
];
