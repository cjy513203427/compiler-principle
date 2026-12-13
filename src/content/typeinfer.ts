import type { Lesson } from './lessons';
import { T } from '../i18n';

export const HM_REFERENCE = 'https://en.wikipedia.org/wiki/Hindley%E2%80%93Milner_type_system';
export const OCCURS_REFERENCE = 'https://en.wikipedia.org/wiki/Occurs_check';
export const OCAML_POLY_REFERENCE = 'https://ocaml.org/manual/latest/polymorphism.html';

export const typeInferLesson: Lesson = {
  id: 'typeinfer',
  number: '42',
  title: T('类型推断'),
  english: 'Type inference',
  question: T('一个类型都不写，编译器怎样知道每个名字是什么类型？'),
  intro: T(
    '原书第 04 讲在类型分析里说，现代语言普遍增加了类型推断的能力：声明变量时可以不写类型，从声明语句的右边推断出来。可函数的形参没有右边。这一页拿实验 41 的闭包方言，一个类型都不写，用 Hindley–Milner（HM）推断给每个名字算出最一般的类型：先给不知道的类型起名占位，再按每个运算的要求把它们定下来，函数推断完以后决定哪些部分可以换成任意类型。最后把同一个程序交给四种做法推断，再真的执行一遍，看推断通过的程序在运行时会不会出类型错误。',
  ),
  chapter: '04',
  minutes: 26,
  icon: '∀',
  color: 'purple',
  walkthrough: [
    {
      title: T('从右边的值推断类型'),
      body: T(
        '实验 03 的小语言要写 int a = 2;，语义分析按写出来的类型检查每个运算。原书第 04 讲说，现代语言普遍增加了类型推断（Type inference）的能力：声明变量时可以不写类型，它的类型从声明语句的右边推断出来。var a = 2; 右边是整数，a 就是 int；var b = a + 3; 右边是 + 的结果，b 也是 int。原书还说，实验 24 那样的属性计算既能做类型检查，也能做类型推断：从叶子往上算出每个表达式的类型，就是一个综合属性。这一页的方言来自实验 41，不写任何类型，值有整数、真假值和函数三种。',
      ),
      example: T('var a = 2;          // 右边是整数：a : int\nvar b = a + 3;      // + 的结果是整数：b : int\nvar ok = a < b;     // < 的结果是真假值：ok : bool'),
    },
    {
      title: T('形参没有右边：先起名占位'),
      body: T(
        "func add(x, y) { return x + y; } 的形参没有右边可看。推断器先给每个还不知道的类型起一个占位的名字，叫类型变量（Type variable），本页写作 'a、'b、'c……：x : 'a，y : 'b，返回值 'c，add 暂时的类型是 ('a, 'b) → 'c。箭头左边括号里是形参的类型，右边是返回值的类型。接着逐个看函数体里的运算，每个运算都对类型提出要求，把这些类型变量一个个定下来。",
      ),
      example: T("func add(x, y) {     // x : 'a，y : 'b，返回值 'c\n  return x + y;\n}\n// add 暂时的类型：('a, 'b) → 'c"),
    },
    {
      title: T('合一：让两边的类型相同'),
      body: T(
        "x + y 要求两边都是 int，于是 'a = int、'b = int；return x + y 要求返回值和 x + y 同一种类型，于是 'c = int，add 的类型定下来：(int, int) → int。每条要求都是“这两个类型必须相同”，把两个类型变成相同的过程叫合一（Unification）：一边是类型变量，就让它等于另一边；两边都是函数类型，就逐个合一形参和返回值；一边 int、一边 bool，就对不上，程序有类型错误。本页按 Wikipedia 介绍的 Algorithm J，用并查集记录每个类型变量等于什么，查一个类型变量时顺着记录一路找下去。",
      ),
      example: T("x + y        → 'a = int，'b = int\nreturn x + y → 'c = int\nadd : (int, int) → int\n\nprint(add(1, true));   // 第 2 个实参：要求 int，这里是 bool"),
    },
    {
      title: T('不能等于含有自己的类型'),
      body: T(
        "func self(f) { return f(f); } 里，f 的类型是 'a。调用 f(f) 要求 'a 是函数类型，而且它的形参就是 f 自己的类型：'a = ('a) → 'b。把右边的 'a 再换进去，就是 (('a) → 'b) → 'b，再换还有，永远写不完。所以合一让类型变量等于一个类型之前，先看这个类型里面有没有这个类型变量，有就报错，这叫出现检查（Occurs check）。Wikipedia 举的例子正是 λx.(x x)：HM 推断不出它的类型。可在参考解释器里，self(one) 照样能运行，输出 1：类型推断拒绝的程序，不一定在运行时出错。",
      ),
      example: T("func self(f) {      // f : 'a\n  return f(f);      // 要 'a = ('a) → 'b：出现检查失败\n}"),
    },
    {
      title: T('泛化和实例化：一个函数用在两种类型上'),
      body: T(
        "func id(x) { return x; } 推断完，类型是 ('a) → 'a，'a 没被任何要求定下来，x 是什么类型都行。如果就把 'a 当成一个还没定下来的类型，id(7) 让 'a = int，接着 id(true) 就要求 int 和 bool 相同，报错。HM 的做法是：函数体推断完以后，把以后再也不会被定下来的类型变量换成“任意类型”，记作 ∀'a. ('a) → 'a，这叫泛化（Generalization）；以后每用到一次 id，都把 'a 换成一个新的类型变量，这叫实例化（Instantiation）。id(7) 用的是 ('c) → 'c，id(true) 用的是 ('d) → 'd，互不相干。本页只在 func 声明处泛化；形参不泛化，在函数体里，形参 f 只能有一种类型。",
      ),
      example: T("func id(x) { return x; }   // ∀'a. ('a) → 'a\nprint(id(7));              // 实例化成 ('c) → 'c，'c = int\nprint(id(true));           // 实例化成 ('d) → 'd，'d = bool"),
    },
    {
      title: T('泛化时要看外面的名字'),
      body: T(
        "func make(x) 里写了 func get() { return x; }。get 推断完，类型是 () → 'a，可 'a 也是 x 的类型。x 还在外面，make 的函数体接着用 x 时，'a 还会被定下来，所以不能把它当成任意类型。规则是：外面任何名字的类型里还有的类型变量，都不能泛化；Wikipedia 的说法是，只量化上下文里没有约束的类型变量。“泛化时要看环境”预设里，如果不看外面就泛化，if (get()) 把 get 实例化成返回 bool，get() + 1 又实例化成返回 int，推断就通过了；可 make(1) 运行时 get() 返回 1，在条件里报错。",
      ),
      example: T("func make(x) {          // x : 'a\n  func get() {\n    return x;           // get : () → 'a，'a 还在 x 的类型里\n  }\n  if (get()) { … }      // 'a = bool\n  …\n}"),
    },
    {
      title: T('var 为什么不泛化'),
      body: T(
        "var g = id; 让 g 的类型是 id 的一个实例 ('e) → 'e。为什么不像 func 那样泛化？因为 var 还能再赋值。“var 也泛化”的做法里，g = inc; 只要求 g 的一个实例等于 (int) → int，下一处 g(true) 又是新的实例，推断通过；运行时 g 已经是 inc，true + 1 报错。OCaml 的 ref 也有同样的问题，它用值限制（Value restriction）决定哪些定义可以泛化，手册也说这条规则是保守的：删掉 g = inc;，本页仍然拒绝 g(1) 和 g(true)，虽然它们运行起来没问题。函数名不能被赋值，所以 func 可以放心泛化。",
      ),
      example: T("var g = id;       // g : ('e) → 'e，不泛化\nprint(g(1));      // 'e = int\ng = inc;\nprint(g(true));   // 要求 int，这里是 bool"),
    },
    {
      title: T('和运行时检查对照'),
      body: T(
        '实验 41 的方言不写类型，参考解释器在运行时检查每个值：算术和比较的操作数是不是整数，条件是不是真假值，被调用的是不是函数，实参个数对不对。本页把同一个程序交给四种做法推断，再真的执行一遍：推断拒绝、运行也出了类型错误，是提前发现；推断通过、运行却出了类型错误，是漏掉，本页的推断不应该漏掉。推断通过以后，参考解释器还逐个核对变量和返回值是否符合推断出的类型，并数出运行时检查了多少次；这些检查一次也不会失败，编译器可以把它们省掉。“没走到的分支”预设里，出错的分支第 3 次调用才走到，运行时先输出两行才报错；类型推断在运行之前就发现了。',
      ),
      example: T('不泛化          → 一个函数只能有一种类型\n本页的推断      → HM：func 泛化，看外面的名字\n泛化时不看环境  → 反例：可能漏掉\nvar 也泛化      → 反例：可能漏掉'),
    },
  ],
  note: [
    {
      title: T('本页的类型怎么写'),
      body: T(
        "int、bool 是整数和真假值。(int, bool) → int 是函数类型，括号里是形参的类型，箭头右边是返回值的类型；(int) → () → int 是返回函数的函数。'a、'b 是类型变量，按第一次显示的先后起名，同一次回放里同一个名字始终指同一个类型变量。∀'a. 表示 'a 每次用到都可以换成不同的类型。",
      ),
    },
    {
      title: T('真实的语言怎么做'),
      body: T(
        'ML 家族的 OCaml、Haskell 和 F# 以 HM 为基础：一个类型都不写，也能推断出最一般的类型，Wikipedia 把这列为 HM 最值得注意的性质之一。Java 10 的 var 和 C++11 的 auto 只从右边推断局部变量的类型，正是原书说的那种；Rust、Swift、Kotlin 要求写出函数形参的类型，函数体里再推断。OCaml 在值限制挡住泛化时，会把类型变量显示成 \'_weak1 这样的弱类型变量，第一次用到时再定下来。',
      ),
    },
    {
      title: T('执行时怎样核对推断'),
      body: T(
        '参考解释器每给变量绑定一个值、每读一次变量、每次函数返回，都把值和推断出的类型比一比：int 要是整数，bool 要是真假值，函数要是形参个数相同的函数，而且这个函数自己的类型要能和推断的类型合一；类型变量什么值都可以。任何一处不符都会列出来，说明推断有错误。',
      ),
    },
  ],
  misconception: T(
    '“类型推断就是看右边的值是什么”只对 var a = 2; 这样的声明成立：形参没有右边，要靠函数体里的用法反推，一处用法还会影响别处的类型。另一个误解是“推断出来的类型越一般越好，能泛化就泛化”：外面的名字的类型里还有的类型变量、var 的类型，都不能泛化，否则推断通过的程序在运行时仍会出类型错误。',
  ),
  limit: T(
    '输入是实验 41 的闭包方言：值只有整数、真假值和函数，不写类型；名字要先声明后使用，不允许同名遮住外面的名字，函数名不能被赋值，每条路径都要 return。类型只有 int、bool 和函数类型，没有元组、列表和自己定义的类型；只在 func 声明处泛化，形参和 var 不泛化，递归调用用还没泛化的类型。== 和 != 要求两边类型相同，所以运行时得 false 的 1 == true 会被拒绝；print 的值要推断成 int 或 bool，到最后还是类型变量也拒绝。类型推断最多做 200000 步，类型最多显示 160 个字符，回放只记录前 300 个事件；执行的限制和实验 41 相同：最多 20000 条语句、调用 64 层、输出 60 行。',
  ),
  challenge: T(
    '用“var 不泛化”预设：删掉 g = inc; 这一行，本页的推断还拒绝吗？运行时呢？再把 var g = id; 改成 func g(x) { return id(x); }，结果怎样？',
  ),
  answer: T(
    "删掉以后，本页仍在第 10 行拒绝：g 的类型是 id 的一个实例，g(1) 让它成了 (int) → int，g(true) 就对不上；运行时却正常输出 1 和 true，对照显示“拒绝，运行没出错”。改成 func g(x) { return id(x); } 以后，g 在 func 声明处泛化成 ∀'a. ('a) → 'a，两次调用各自实例化，推断通过，运行也没问题。g 是函数名，不能被赋值，所以泛化它是安全的。",
  ),
  quiz: {
    question: T("func make(x) 里写了 func get() { return x; }。get 推断完，类型是 () → 'a，'a 也是 x 的类型。本页为什么不把 get 泛化成 ∀'a. () → 'a？"),
    options: [
      T("'a 还在外面的 x 的类型里；x 的类型定下来时，get 的返回值也跟着定下来"),
      T('get 没有形参，没有形参的函数不能泛化'),
      T('get 写在别的函数里，内层函数都不能泛化'),
    ],
    correct: 0,
    explain: T(
      '泛化只能换掉外面的名字的类型里没有的类型变量。“泛化时要看环境”预设里，如果把 get 泛化，if (get()) 和 get() + 1 各实例化一次，一个当真假值、一个当整数，推断就通过了；可 make(1) 运行时条件是 1，报错停下。',
    ),
  },
};

export const typeInferPresets = [
  {
    id: 'ti-basic',
    label: T('类型推断 · 从右边推断'),
    code: `${T('// 原书第 04 讲：变量的类型可以从声明语句的右边推断出来')}\nvar a = 2;\nvar b = a + 3;\nfunc add(x, y) {\n  return x + y;\n}\nfunc less(x, y) {\n  return x < y;\n}\nprint(add(a, b));\nprint(less(a, b));`,
    prediction: T('a 和 b 的类型从哪里来？add 和 less 的形参没写类型，推断器怎么知道它们是 int？'),
  },
  {
    id: 'ti-id',
    label: T('类型推断 · 一个函数用在两种类型上'),
    code: `${T('// id 什么类型的值都原样返回')}\nfunc id(x) {\n  return x;\n}\nprint(id(7));\nprint(id(true));\nfunc pick(c, x, y) {\n  if (c) {\n    return x;\n  }\n  return y;\n}\nprint(pick(false, 1, 2));\nprint(pick(id(true), false, true));`,
    prediction: T('id 先用在 7 上，再用在 true 上。不泛化的做法在哪一行报错？本页为什么不报错？'),
  },
  {
    id: 'ti-higher',
    label: T('类型推断 · 函数当参数和返回值'),
    code: `${T('// 函数当参数和返回值，类型里也有函数')}\nfunc compose(f, g) {\n  func both(x) {\n    return f(g(x));\n  }\n  return both;\n}\nfunc twice(f) {\n  return compose(f, f);\n}\nfunc inc(x) {\n  return x + 1;\n}\nfunc isZero(x) {\n  return x == 0;\n}\nvar h = compose(isZero, inc);\nprint(h(-1));\nprint(twice(inc)(5));\nprint(twice(twice(inc))(0));`,
    prediction: T('compose 的类型里有几个类型变量？both 推断完时为什么不能泛化？'),
  },
  {
    id: 'ti-counter',
    label: T('类型推断 · 返回闭包'),
    code: `${T('// makeCounter 返回一个闭包')}\nfunc makeCounter(start) {\n  var count = start;\n  func next() {\n    count = count + 1;\n    return count;\n  }\n  return next;\n}\nvar c = makeCounter(10);\nprint(c());\nprint(c());`,
    prediction: T('count 一开始是什么类型？哪一行把它定成 int？'),
  },
  {
    id: 'ti-env',
    label: T('类型推断 · 泛化时要看环境'),
    code: `${T('// get 的类型里有 x 的类型变量')}\nfunc make(x) {\n  func get() {\n    return x;\n  }\n  if (get()) {\n    return get() + 1;\n  }\n  return 0;\n}\nprint(make(1));`,
    prediction: T('get 推断完以后能不能泛化？不看环境就泛化的做法会怎样？'),
  },
  {
    id: 'ti-var',
    label: T('类型推断 · var 不泛化'),
    code: `${T('// var 可以再赋值，所以 var 不泛化')}\nfunc id(x) {\n  return x;\n}\nfunc inc(n) {\n  return n + 1;\n}\nvar g = id;\nprint(g(1));\ng = inc;\nprint(g(true));`,
    prediction: T('g 的类型是 id 的一个实例。var 也泛化的做法会通过吗？运行时呢？'),
  },
  {
    id: 'ti-occurs',
    label: T('类型推断 · 出现检查'),
    code: `${T('// f(f)：f 的类型里要包含它自己')}\nfunc self(f) {\n  return f(f);\n}\nfunc one(x) {\n  return 1;\n}\nprint(self(one));`,
    prediction: T('f(f) 要求 f 是什么类型？参考解释器运行 self(one) 会出错吗？'),
  },
  {
    id: 'ti-branch',
    label: T('类型推断 · 没走到的分支'),
    code: `${T('// 第 3 次调用才走到出错的分支')}\nfunc describe(n, verbose) {\n  if (verbose) {\n    return n + true;\n  }\n  return n * 2;\n}\nprint(describe(5, false));\nprint(describe(6, false));\nprint(describe(7, true));`,
    prediction: T('前两次调用都不走 if 里面。运行时第几次调用才报错？类型推断呢？'),
  },
];
