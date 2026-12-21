import type { Lesson } from './lessons';
import { T } from '../i18n';

export const GCC_IVOPTS_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/tree-ssa-loop-ivopts.cc';
export const GCC_SCEV_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/tree-scalar-evolution.cc';
export const LLVM_INDVARS_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Scalar/IndVarSimplify.cpp';
export const LLVM_ADCE_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/llvm/lib/Transforms/Scalar/ADCE.cpp';

export const ivelimLesson: Lesson = {
  id: 'ivelim', number: '53', title: T('归纳变量消除'), english: 'Induction variable elimination',
  question: T('强度削减以后，只用来数轮数的 i 还要留着吗？'),
  intro: T('实验 25 把循环里的 i * 4 换成了每轮加 4 的保存变量，可 i 自己还在：循环的检查要读它，每轮仍要加 1。这一页接着做三件事：把检查里的 i 换成保存变量，叫线性函数测试替换；循环之后还要读 i，就直接补上它出循环时的值，叫出口值替换；最后用积极的无用代码删除把只喂给自己的 i 删掉。同一个程序得到六个版本：原始代码、强度削减、测试替换、只按活跃性删、归纳变量消除，还有一个故意做错、不看乘数正负的版本，都交给 VM 真的运行。'),
  chapter: '07', minutes: 30, icon: '⊖', color: 'orange',
  walkthrough: [
    { title: T('强度削减以后，i 还在'),
      body: T('实验 25 的强度削减把 i * 4 存进保存变量 sr0：进入循环前乘一次，之后 i 每加 1，sr0 就加 4。可是循环的检查 i < 10 还要读 i，所以 i 每轮照样加 1。循环里有两个一起涨的变量，每轮各做一次加法，还多占一个变量。在本页的 VM 上，“入门”这个程序强度削减以后执行的字节码从 256 条变成了 280 条：乘法省了，加法多了。要把 i 也去掉，得先让检查不再读它。'),
      example: T('sr0 = v0_i * 4      // 进入循环前\nL0:\n  t0 = v0_i < 10    // 检查还读 i\n  ifFalse t0 goto L1\n  t1 = sr0          // 原来是 v0_i * 4\n  …\n  t3 = v0_i + 1     // i 每轮加 1\n  v0_i = t3\n  sr0 = sr0 + 4     // sr0 每轮加 4\n  goto L0'), exampleLanguage: 'text' },
    { title: T('线性函数测试替换：检查改读 sr0'),
      body: T('在循环头，sr0 总是等于 i * 4。乘数 4 是正数，i < 10 和 i * 4 < 40 同真同假，所以检查可以改成 sr0 < 40。检查里的 i 换成了它的一个线性函数，这叫线性函数测试替换（Linear function test replacement）。GCC 的 ivopts 在文件开头说，它包括强度削减、归纳变量合并和归纳变量消除，循环检查里的比较是它要处理的一类“用处”；LLVM 的 IndVarSimplify 里也有一个函数叫 linearFunctionTestReplace。乘出来的 40 和 sr0 的每个值都不能超出安全整数范围：实验 25 已经证明过，否则不会有 sr0。'),
      example: T('t0 = v0_i < 10    // 换掉前\nt0 = sr0 < 40     // 换掉后：sr0 = i * 4，两边同乘 4'), exampleLanguage: 'text' },
    { title: T('乘数是负数，不等号要反过来'),
      body: T('两边同乘一个负数，不等号的方向要反过来：i < 10 乘 -3 是 i * -3 > -30。“测试替换 · 乘数是负数”里，sr0 从 0 开始每轮减 6，检查应当换成 sr0 > -30。故意做错的那一版照抄 <，换成 sr0 < -30：一开始 0 < -30 就不成立，循环一轮都不转，输出从 -60 变成 0。GCC 的 may_eliminate_iv 还要检查候选变量的周期，确认它在循环退出之前不会绕回来；本页的值都在安全整数范围内，不会绕回，只要管好正负。'),
      example: T('i < 10        →  sr0 > -30    // 正确：乘 -3，不等号反过来\ni < 10        →  sr0 < -30    // 照抄：一轮都不转'), exampleLanguage: 'text' },
    { title: T('出口值替换：循环之后还要读 i'),
      body: T('换掉检查以后，如果循环之后还要读 i，i 就还得留着。可 i 出循环时的值是算得出来的：它从初值开始按固定步长变，循环只从检查失败的地方出来，出循环时 i 就是第一个让条件不成立的值。“出口值 · 循环之后还要读 i”里，i 从 10 开始每次减 3，依次是 10、7、4、1，下一个 -2 让 i > 0 不成立。在出口标签后面补一条 i = -2，循环之后读到的 i 都来自这一条，这叫出口值替换（Exit value replacement）。LLVM 的 IndVarSimplify 开头写着，循环之外对归纳变量的用处会改成在循环外算出来；GCC 的 final_value_replacement_loop 说，不知道循环转几轮，就不能替换出口值。'),
      example: T('L1:\n  v0_i = -2      // 补上的出口值\n  print v1_s\n  print v0_i     // 读到的是 -2'), exampleLanguage: 'text' },
    { title: T('只看活跃性，删不掉 i'),
      body: T('现在循环里读 i 的只剩它自己的更新 t3 = v0_i + 1。按活跃性（实验 08）来删：一条赋值的值后面没人读，才删掉它。可是 v0_i = t3 写下的 i，下一轮的 t3 = v0_i + 1 要读；t3 又被 v0_i = t3 读。回到循环头时 i 总是“活着”，两条指令互相撑着，谁也删不掉。这和实验 20 讲的引用计数回收不了循环引用是同一个道理：每个对象都有人指着，可整个环没人从外面指着。'),
      example: T('L0:\n  t0 = sr0 < 40\n  ifFalse t0 goto L1\n  …\n  t3 = v0_i + 1    // 读 i：i 活着\n  v0_i = t3        // 读 t3：t3 活着\n  sr0 = sr0 + 4\n  goto L0          // 回到循环头，下一轮又要读 i'), exampleLanguage: 'text' },
    { title: T('积极的无用代码删除：先当作全没用'),
      body: T('反过来做：先假定每条指令都没用，只从一定有用的指令出发往回找。一定有用的是 print、跳转与标签，以及可能报错的运算；一条指令有用，它读的每个变量是哪几条赋值给的（实验 08 的可达定义），那几条也有用。i 的更新只被自己的更新读，从 print 和检查出发永远找不到它，于是连同 v0_i = t3 一起删掉。这就是 LLVM 的 ADCE（Aggressive dead code elimination）：文件开头写着，它乐观地假定所有指令都是死的，直到证明不是，因此能删掉别的无用代码删除抓不到的、特别是循环里的计算。和实验 20 的标记-清除一样，是从根出发标记。'),
      example: T('起点：print v1_s、ifFalse t0、goto L0、标签、t2 = v1_s + t1（可能算术溢出）\nt0 = sr0 < 40      ← ifFalse 读 t0\nsr0 = sr0 + 4      ← t0 读 sr0\nt3 = v0_i + 1      没人找到：删掉\nv0_i = t3          没人找到：删掉'), exampleLanguage: 'text' },
    { title: T('删掉的更新，不能让程序少报错'),
      body: T('t3 = v0_i + 1 是加法，原则上可能算术溢出；删掉一条会报错的运算，原程序报的错就没了。所以可能报错的运算都算起点，删不掉。i 的更新能删，是因为实验 25 已经算出 i 的取值区间：i 从 0 到 10，加 1 不会越界；保存变量的初值和更新也一样。s = s + i * 4 里的加法没有这样的证明，它就是起点。还有一个代价要看：强度削减多了一个 sr0，归纳变量消除又少了一个 i，“入门”程序循环里同时活着的变量最多是 3 个、4 个、3 个，执行的字节码是 256、280、220 条。'),
      example: T('t3 = v0_i + 1     i 在 [0, 10]：不会算术溢出，不是起点\nsr0 = sr0 + 4     sr0 在 [0, 40]：不是起点\nt2 = v1_s + t1    s 的大小不知道：是起点'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('GCC 按代价挑选归纳变量'), body: T('GCC 的 ivopts 不是见到就换：它先收集循环里归纳变量的各种用处（非线性表达式里的、数组地址、比较），列出候选变量，再用代价函数挑出一组。代价包括每个用处要怎么从候选变量算出来、每个候选变量每轮更新的代价，以及变量多了带来的寄存器压力，这些都由目标机器的描述决定。本页没有代价模型：能换就换，i 在循环里还有别的用处时，换了也省不下什么，照实写出来。') },
    { title: T('LLVM 换的方向正好相反'), body: T('LLVM 的 IndVarSimplify 也做线性函数测试替换，但方向相反：它把循环的退出条件规范成拿计数器和出口值比较，用 !=，文件开头举的例子是把 for (i = 7; i*i < 1000; ++i) 改成 for (i = 0; i != 25; ++i)。规范的计数器方便后面的分析和变换；源码注释也说，没有后面的循环强度削减（LSR）来收拾，这种规范化可能反而变慢。本页从 i 换到强度削减留下的 sr，更接近 GCC ivopts 的做法。') },
    { title: T('只按活跃性删的那一版'), body: T('“只按活跃性删”和“归纳变量消除”从同一份代码出发：检查已经换掉，出口值已经补上，能证明不会算术溢出的更新也一样不算起点，两版只差删除的方法。本页用 600 个随机程序检查过：换过检查的循环里，按活跃性删一次也没有删掉归纳变量的更新；换过检查、循环里又没有别的用处的，积极的无用代码删除每次都删掉了它。只按活跃性删因为补了出口值又什么都没删，有时比测试替换还多执行几条。') },
    { title: T('整个循环都没用'), body: T('本页把跳转和标签都当作起点，循环的骨架总会留下：一个只数数、结果没人用的循环，删到最后还在空转。LLVM 的 ADCE 能借助后支配树删掉没用的分支，可它也有一个开关：不打开删除循环时，带回边的跳转一律当作有用，和本页一样留下循环。删掉整个循环还要证明它一定会停，本页不做。') },
  ],
  misconception: T('“强度削减以后，归纳变量自然就没了”不对：检查还读 i，i 每轮照样更新，强度削减反而多了一个变量。另一个误解是“测试替换只是换个变量名”：两边同乘的数是负数时，不等号要反过来，照抄会让循环转错轮数。还有人以为无用代码删除总能删掉没用的变量：一条条按活跃性删，删不掉只喂给自己的更新，要从一定有用的指令出发标记才行。'),
  limit: T('面向 Mini C 的原始三地址代码，从实验 25 强度削减的结果出发，只处理实验 25 认得的 while 循环。只有循环条件拿基本归纳变量和常数用 <、<=、>、>= 比较，实验 25 算出了它的取值区间，而且给它乘常数的结果开过保存变量时，才换掉检查；多个保存变量取第一个，不做代价比较，也不新建计数器。出口值只在循环之后还读这个变量时补，按初值、步长和界直接算出。两种删除都不删跳转与标签；可能算术溢出或除零的运算都不删，只有取值区间证明过的归纳变量更新和保存变量的计算例外。积极的无用代码删除按可达定义往回标记，不做控制依赖，不删整个循环。VM 最多执行 2000 条字节码，任一版本超限时不判定行为一致。'),
  challenge: T('选“出口值 · 循环之后还要读 i”，说出补上的出口值为什么是 -2 而不是 0。再把 i = i - 3; 改成 i = i - 5;，出口值是多少？检查换成了什么？'),
  answer: T('i 从 10 开始每次减 3，依次是 10、7、4、1，都满足 i > 0；下一次是 -2，检查失败，循环从这里出来，所以出口值是 -2。它是第一个让条件不成立的值，不是条件的界 0。改成每次减 5 以后，i 依次是 10、5，下一次是 0，0 > 0 不成立，出口值是 0，更新 2 次。保存变量还是 i * 5，乘数是正数，检查仍是 sr0 > 0，只是 sr0 每轮减 25。'),
  quiz: { question: T('检查已经换成 sr0 < 40，循环之后也不读 i。只按活跃性删，为什么删不掉 i 的更新？'),
    options: [T('删除时不会进到循环里面'), T('下一轮的更新要读 i，回到循环头时 i 总是活着'), T('加 1 可能算术溢出，必须留着')], correct: 1,
    explain: T('t3 = v0_i + 1 读 i，v0_i = t3 读 t3，两条互相撑着：按活跃性看，每条赋值的值后面都有人读。加 1 会不会越界，本页已经用取值区间证明过，两种删除都不把它当作起点；要删掉这样的环，得从一定有用的指令出发标记。') },
};

export const ivelimPresets = [
  { id: 'ive-intro', label: T('归纳变量消除 · 只用来数轮数的 i'),
    code: 'int i = 0;\nint s = 0;\nwhile (i < 10) {\n  s = s + i * 4;\n  i = i + 1;\n}\nprint(s);',
    prediction: T('强度削减以后循环里有 i 和 sr0 两个归纳变量。哪一个能删掉？删掉以后执行的字节码比原始代码少吗？') },
  { id: 'ive-negative', label: T('测试替换 · 乘数是负数'),
    code: 'int i = 0;\nint s = 0;\nint k = 0 - 3;\nwhile (i < 10) {\n  s = s + i * k;\n  i = i + 2;\n}\nprint(s);',
    prediction: T('sr0 = i * -3，每轮减 6。i < 10 应该换成 sr0 的什么条件？照抄 < 会怎样？') },
  { id: 'ive-after', label: T('出口值 · 循环之后还要读 i'),
    code: 'int i = 10;\nint s = 0;\nwhile (i > 0) {\n  s = s + i * 5;\n  i = i - 3;\n}\nprint(s);\nprint(i);',
    prediction: T('循环结束时 i 是多少？是条件里的 0 吗？') },
  { id: 'ive-used', label: T('删不掉 · 循环里还要打印 i'),
    code: 'int i = 0;\nint s = 0;\nwhile (i < 5) {\n  s = s + i * 6;\n  print(i);\n  i = i + 1;\n}\nprint(s);',
    prediction: T('检查照样能换成 sr0，可 print(i) 还要读 i。i 的更新删得掉吗？') },
  { id: 'ive-nested', label: T('两层循环 · 各自换掉计数器'),
    code: 'int s = 0;\nint i = 0;\nwhile (i < 3) {\n  int j = 0;\n  while (j < 4) {\n    s = s + i * 10 + j * 2;\n    j = j + 1;\n  }\n  i = i + 1;\n}\nprint(s);',
    prediction: T('i * 10 属于外层循环，j * 2 属于内层循环。两个计数器都能删掉吗？') },
  { id: 'ive-counter', label: T('换不了 · 循环里没有乘法'),
    code: 'int i = 0;\nint s = 0;\nwhile (i < 6) {\n  s = s + 3;\n  i = i + 1;\n}\nprint(s);',
    prediction: T('i 只用来数轮数，可循环里没有 i 乘常数。检查还能换成别的变量吗？') },
];
