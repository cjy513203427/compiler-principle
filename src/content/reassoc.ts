import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LLVM_REASSOCIATE_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Scalar/Reassociate.cpp';
export const LLVM_OVERFLOW_TRACKING_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Utils/Local.cpp';
export const GCC_REASSOC_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/tree-ssa-reassoc.cc';
export const GCC_REASSOC_FLAGS_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/doc/invoke.texi';

export const reassocLesson: Lesson = {
  id: 'reassoc', number: '56', title: T('重新结合'), english: 'Reassociation',
  question: T('一长串加法，先加哪两个有区别吗？'),
  intro: T('base + i * 4 + gap + 3 从左往右算，每一步都沾上了循环变量 i，没有哪一步能提到循环外。换个顺序，先算 base + gap + 3，这一半就可以只算一次。重新结合就是给一长串加法或者乘法挑一个好顺序，让后面的公共子表达式消除、循环外提和常量折叠省得更多。难处在于顺序一变，中间结果也变：原来不报错的程序可能凭空报错。这一页先用区间分析证明改了也没事，再动手。同一个程序得到六个版本，其中一个故意不做证明，都交给 VM 真的运行。'),
  chapter: '07', minutes: 30, icon: '⇄', color: 'orange',
  walkthrough: [
    { title: T('照写的顺序，清理省不下什么'),
      body: T('print(base + i * 4 + gap + 3) 翻译成三地址代码，是从左往右一步步加：先 base + i * 4，再加 gap，再加 3。第一步用到 i，后面每一步又用到前一步的结果，所以每一步每轮都不一样，循环不变代码外提（实验 19）一条也提不走。可是 base、gap 和 3 在循环里根本不变。“重新结合 · 循环里不变的几项”转 6 轮，照写执行要做 37 次运算，做完清理还是 37 次。给这一长串换个更好的顺序再算，就叫重新结合（Reassociation）。'),
      example: T('t1 = v2_i * 4\nt2 = v0_base + t1    // 用到 i\nt3 = t2 + v1_gap     // 用到 t2\nt4 = t3 + 3          // 用到 t3\nprint t4'), exampleLanguage: 'text' },
    { title: T('先拆成一串项，再按等级排'),
      body: T('加法满足交换律和结合律，减法 a - b 又可以当成 a 加上 -b，所以一整串加减能拆成带正负号的项，随便怎么排。排的依据是等级（Rank）：常数是 0，在所有循环里都不变的值是 1，外层循环会改变的是 2，每深一层再加 1；从小到大算。这样不变的几项先凑在一起，能整块提出去；内层循环才变的留到最后。LLVM 的做法很接近：它的文档写着，常数的等级是 0，函数参数是 1，其他值按控制流图的逆后序从 2 往上排，深层循环里的值等级自然更高。'),
      example: T('+ base (1)   + i * 4 (2)   + gap (1)   + 3 (常数)\n→ ((base + gap) + 3) + i * 4\n    └── 循环里不变，只算一次 ──┘'), exampleLanguage: 'text' },
    { title: T('顺序一变，可能凭空报错'),
      body: T('数学上的加法怎么结合都一样，机器上的不一定。“改不得 · 换了顺序会越界”里，limit 离最大的安全整数只差 6：原来先减 used，每一步都在范围内；按等级排好却要先算 extra + limit，超出 9，立刻报错。这就是算术溢出（下面说的“越界”都指它，不是数组下标越界）。原来的程序输出 3 项，不做证明的那一版一项也没输出就停了。实验 05 不肯把 (x + 5) - 3 改成 x + 2，也是这个道理，只是方向相反：那里改了以后会把原来该报的错弄丢。'),
      example: T('limit = 9007199254740985   最大的安全整数是 9007199254740991\nlimit - used  = 9007199254740965     // 原来的顺序：没事\nextra + limit = 9007199254741000     // 想要的顺序：越界，报错'), exampleLanguage: 'text' },
    { title: T('先算区间，证明了再改'),
      body: T('区间分析（Interval analysis）和实验 08 的常量传播一样沿着控制流图往前推，只是每个变量记的不是一个常数，而是最小和最大可能是多少。i < 6 的循环里，i 是 0 到 5；加法把两头分别相加。循环会让上界一轮轮往上爬，所以在循环头直接跳到程序里出现过的下一个常数，这叫加宽（Widening），保证几轮就停；跳过了头，再按循环条件收回来。有了区间，就能算出新旧两种顺序的每个中间结果最大多大：全都在安全整数范围内，两种顺序都不会报错，改了没人看得出来。'),
      example: T('base：100    gap：7    i：0 到 5\nbase + gap              107\n(base + gap) + 3        110\n… + i * 4               110 到 130   全都放得下'), exampleLanguage: 'text' },
    { title: T('累加变量没有上界，还能改吗？'),
      body: T('total = total + (base + i + gap) 里，total 每轮都在长，区间分析只知道它不小于 0，上界是最大整数，所以最后的和可能越界。这时还有一条路：如果各项全都不是负数，部分和就不会超过最后的和。最后的和放得下，哪种顺序都不报错；放不下，哪种顺序都会报错，报的还是同一句话。所以照样能改。换成 base - i + gap，减掉的 i 让各项正负不一，这个理由就不成立了，本页宁可不改。LLVM 也用这条理由：原来的加法都带着“不会有符号溢出”的标记 nsw，各项又已知都不是负数，重排以后的加法就可以留着 nsw。'),
      example: T('total + (base + i + gap)    各项都 ≥ 0：能改\ntotal + (base - i + gap)    − i 是负的：证明不了，不改'), exampleLanguage: 'text' },
    { title: T('只看等级，会拆散别处算过的一对'),
      body: T('“常见的一对 · 只排序反而更差”里没有循环，每一项的等级都一样，只能按名字排。照写的顺序里 m + n 先算，前三行共用一次；按名字排以后变成 a + m 和 b + m，谁也共用不了，清理后的运算从 5 次涨到 6 次。办法是先数一数哪两项在最多的链里一起出现，把它们先合在一起：m + n 出现 4 次，四行都能共用，只要 4 次。LLVM 也有这样一张配对表，源码里的例子是 a*b*c*d*e：如果 c*e 出现得最多，就写成 (((c*e)*d)*b)*a。'),
      example: T('照写：  m + n    (m + n) + a    (m + n) + b    (z + m) + n     5 次\n按名字：m + n    (a + m) + n    (b + m) + n    (m + n) + z     6 次\n配对：  m + n    (m + n) + a    (m + n) + b    (m + n) + z     4 次'), exampleLanguage: 'text' },
    { title: T('几个乘积有同一个因数'),
      body: T('加法和乘法之间还有分配律：price * n + fee * n - off * n 等于 (fee - off + price) * n。三次乘法变成一次，括号里的加减又都是循环里不变的，可以整块提出去：运算次数从 36 降到 18。GCC 把这一步叫做撤销分配（undistribute），LLVM 叫提公因数（factor）。它同样要过区间这一关：原来的三个乘积、括号里的和，还有最后的乘积都要放得下。'),
      example: T('price * n + fee * n - off * n\n→ ((fee - off) + price) * n\n  └─ 循环里不变，提到外面 ─┘'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('会回绕的整数，随便排'), body: T('Java 的 int 相加只留低 32 位，越界就绕回来，不报错。只留低位的加法和乘法仍然满足交换律、结合律和分配律，所以怎么排结果都一样。本页把每个版本又放到这样的机器上跑了一遍：“不管越界”那一版在那里总是对的，2100 个随机程序也没有找到反例。错的不是改写本身，而是改写和“越界要报错”凑在一起。') },
    { title: T('C 的 int 夹在中间'), body: T('C 的有符号整数溢出是未定义行为：编译器可以假设它不会发生，可自己改出来的新顺序不能制造溢出。GCC 的这一遍只处理会回绕的整数类型（无符号数，或者打开了 -fwrapv）、不饱和的定点数，以及打开了 -fassociative-math 的浮点数，源码里的函数是 can_reassociate_type_p。LLVM 照样改有符号加法，但会去掉“不会溢出”的标记，除非能证明它还成立；去掉以后，新的加法就按回绕来算。') },
    { title: T('浮点数不满足结合律'), body: T('浮点数每算一步都要舍入：(0.1 + 0.2) + 0.3 得到 0.6000000000000001，0.1 + (0.2 + 0.3) 得到 0.6。所以 GCC 默认不改浮点数的顺序，要用 -fassociative-math 才行；手册说这违反 ISO C 和 C++ 标准，举的反例是 (x + 2**52) - 2**52，这种写法本来就是靠舍入来工作的。') },
    { title: T('顺序还影响能不能同时算'), body: T('((a + b) + c) + d 每一步都要等上一步，(a + b) + (c + d) 的前两次加法可以同时做。运算次数一样多，在能同时做几次加法的处理器上后一种更快。GCC 会按目标机器能同时做几次运算来选宽度（get_reassociation_width），还会把循环里的累加变量故意排到最后，好让循环展开以后各轮的计算能交错进行。本页只数运算次数，看不出这个差别。') },
  ],
  misconception: T('“加法满足结合律，编译器当然可以随便换顺序”不对：数学上的整数满足，会报错的整数和会舍入的浮点数都不满足。另一个误解是“重新结合自己就能省运算”：n 项加起来总要 n - 1 次加法，它省的是合并常数的那几次，其余要靠后面的公共子表达式消除和循环外提兑现；顺序挑得不好，反而会拆散原来能共用的计算。'),
  limit: T('面向 Mini C 的原始三地址代码，只处理同一个表达式里的加减链和乘法链，不跨语句，也不动除法和比较。一条链要么整条换成新顺序，要么保持原样，不会只改其中证明得了的一段。区间分析不记变量之间的关系，比如不知道 total 是由哪些项加出来的；证明不了就不改，所以会放过一些其实安全的改写。等级、配对和提公因数都是经验办法，不保证最省：随机程序里偶尔会比只清理多做几次运算。清理用的是实验 19 的公共子表达式消除，外加一个看区间的循环外提：算不出错的计算可以从循环体里提走，循环体里的除法留在原处。运算次数只数加减乘除和比较，不代表真实机器上的速度。VM 最多执行 2000 条字节码，任一版本超限时不判定行为一致。'),
  challenge: T('选“改不得 · 换了顺序会越界”，把 extra 改成 6，哪些版本会改写这条链？再改成 7 呢？先算 extra + limit 再看。'),
  answer: T('extra 是 6 时，extra + limit 正好是 9007199254740991，最大的安全整数，放得下。减去 used 再加 i 也都在范围内，所以三个做证明的版本都证明得了，都会改写。extra 是 7 时，extra + limit 超出 1，这一步证明不了，它们都保持原样；不做证明的那一版照改，在循环前就报错停下，一项也没输出。'),
  quiz: { question: T('total = total + (a + i + b)，a 和 b 在循环里不变，各项都不是负数，但 total 的上界不知道。能不能先算 a + b？'),
    options: [T('不能，最后的和可能越界'), T('能，部分和不会超过最后的和，两种顺序在同样的情况下报错'), T('能，加法永远满足结合律')], correct: 1,
    explain: T('各项都不是负数时，任何部分和都不超过最后的和。最后的和放得下，两种顺序都不报错；放不下，两种顺序都报错。加法在这里并不是永远可以重排：只要有一项可能是负数，这个理由就不成立。') },
};

export const reassocPresets = [
  { id: 'reassoc-loop', label: T('重新结合 · 循环里不变的几项'),
    code: 'int base = 100;\nint gap = 7;\nint i = 0;\nwhile (i < 6) {\n  print(base + i * 4 + gap + 3);\n  i = i + 1;\n}',
    prediction: T('base、gap 和 3 在循环里都不变。照写的顺序能提出去几次加法？换个顺序呢？') },
  { id: 'reassoc-nested', label: T('两层循环 · 每层各提一段'),
    code: 'int base = 100;\nint gap = 7;\nint i = 0;\nwhile (i < 3) {\n  int j = 0;\n  while (j < 4) {\n    print(j + base + i * 10 + gap);\n    j = j + 1;\n  }\n  i = i + 1;\n}',
    prediction: T('四项里，哪些能提到两层循环外，哪些只能提到内层循环外？') },
  { id: 'reassoc-overflow', label: T('改不得 · 换了顺序会越界'),
    code: 'int limit = 9007199254740985;\nint used = 20;\nint extra = 15;\nint i = 0;\nwhile (i < 3) {\n  print(limit - used + i + extra);\n  i = i + 1;\n}',
    prediction: T('最大的安全整数是 9007199254740991。先算 extra + limit 会怎样？') },
  { id: 'reassoc-sum', label: T('累加 · 各项都不是负数'),
    code: 'int base = 100;\nint gap = 7;\nint total = 0;\nint i = 0;\nwhile (i < 5) {\n  total = total + (base + i + gap);\n  i = i + 1;\n}\nprint(total);',
    prediction: T('total 的上界不知道，最后的和可能越界。还能证明换顺序没事吗？把 base + i 改成 base - i 再看。') },
  { id: 'reassoc-pairs', label: T('常见的一对 · 只排序反而更差'),
    code: 'int a = 3;\nint b = 4;\nint m = 5;\nint n = 6;\nint z = 7;\nprint(m + n);\nprint(m + n + a);\nprint(m + n + b);\nprint(z + m + n);',
    prediction: T('m + n 在四行里都有。照写的顺序能共用几次？按名字排好再算呢？') },
  { id: 'reassoc-factor', label: T('提公因数 · 三次乘法变一次'),
    code: 'int price = 12;\nint fee = 3;\nint off = 2;\nint n = 1;\nwhile (n < 6) {\n  print(price * n + fee * n - off * n);\n  n = n + 1;\n}',
    prediction: T('三个乘积都有 n。提出来以后，每轮还要做几次运算？') },
];
