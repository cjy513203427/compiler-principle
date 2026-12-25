import type { Lesson } from './lessons';
import { T } from '../i18n';

export const GCC_MACRO_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/libcpp/macro.cc';
export const CLANG_MACRO_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/clang/lib/Lex/PPMacroExpansion.cpp';
export const RUST_HYGIENE_REFERENCE = 'https://github.com/rust-lang/rust/blob/master/compiler/rustc_span/src/hygiene.rs';
export const JULIA_MACRO_REFERENCE = 'https://docs.julialang.org/en/v1/manual/metaprogramming/';
export const JULIA_EXPAND_REFERENCE = 'https://github.com/JuliaLang/julia/blob/master/src/macroexpand.scm';

export const macroLesson: Lesson = {
  id: 'macro', number: '62', title: T('元编程与宏'), english: 'Metaprogramming and macros',
  question: T('一个交换两个变量的宏，为什么偏偏换不了名叫 tmp 的变量？'),
  intro: T('宏让程序在编译时改写自己：写一小段模板，编译器在每个用到它的地方换上真正的代码。换的是文字，还是语法树，名字又算谁的，结果会很不一样。这一页把同一段程序用五种做法展开，全部真实执行，再和一个从不展开、直接照宏的意思执行的解释器核对。'),
  chapter: '36', minutes: 35, icon: '⧉', color: 'purple',
  walkthrough: [
    { title: T('把程序当作数据'),
      body: T('平常的程序处理数字和文字。编译器处理的却是程序：读进一段程序，交出另一段程序。让程序能做同样的事，也就是在程序里读取、改写、生成程序，叫元编程（Metaprogramming）。好处是少写重复的代码，还能给语言添上它本来没有的写法。本页的方言里没有“重复三次”的语句，下面的例子先用几行定义一个 repeat，用起来就和语言自带的一样。'),
      example: T('macro repeat(times, body) {\n  int i = 0;\n  while (i < times) { body; i = i + 1; }\n}\n\nrepeat(3, { print(7); });     // 看起来像语言自带的语句'), exampleLanguage: 'c' },
    { title: T('宏：编译时换上去的一段代码'),
      body: T('宏（Macro）看起来像函数，做的事却不同。函数在运行时被调用，收到的是算好的值；宏在编译时就用完了，收到的是还没有算的代码，编译器把它换成宏的内容，参数的位置放上实参的代码，这叫宏展开（Macro expansion）。C 语言用的是最朴素的办法：编译器开工之前，先由预处理器（Preprocessor）把文字替换一遍，它不认识表达式，只认识一个一个的词。'),
      example: T('#define MUL(a,b) (a*b)      // C 的写法\nmacro mul(a, b) => (a * b);  // 本页的写法\n\nmul(2, 3)       →  (2 * 3)\nmul(1 + 2, 3)   →  (1 + 2 * 3)   // 是 7，不是 9'), exampleLanguage: 'text' },
    { title: T('换文字会弄乱先后，换树不会'),
      body: T('mul(1 + 2, 3) 想的是先加后乘，换成文字以后，编译器重新读一遍，就先算了 2 * 3。C 程序员的对策是到处加括号，写成 ((a) * (b))。另一条路是不换文字，换抽象语法树：实参已经是一棵树，整棵挂到参数的位置上，先后次序不会变，也用不着括号。Lisp 一直这样做，因为它的程序本来就写成括号套括号的 S 表达式（S-expression），看上去就是一棵树，宏拿到的和交出的都是这样的树。'),
      example: T('文字：(1 + 2 * 3)          树：    *\n        +                       / \\\n       / \\                     +   3\n      1   *                   / \\\n         / \\                 1   2\n        2   3'), exampleLanguage: 'text' },
    { title: T('抄了几份，就算几次'),
      body: T('max(a, b) 写成 a > b ? a : b，参数 a 出现两次，实参就抄两份。实参是一个数没有关系；如果是一次函数调用，就可能调用两次。这不是展开的错，宏的意思就是这样：它交出去的是代码，不是值。想只算一次，要在宏里先存进变量，int x = a;，以后都用 x。可是这样一来，宏就带来了自己的变量。'),
      example: T('macro max(a, b) => a > b ? a : b;\nmax(next(), 5)   →   next() > 5 ? next() : 5\n\nmacro maxOnce(a, b) { int x = a; int y = b; x > y ? x : y }'), exampleLanguage: 'c' },
    { title: T('名字可能认错主人'),
      body: T('宏里的临时变量叫 tmp，程序里碰巧也有一个 tmp，换上去以后两个 tmp 就分不清了，这叫变量捕获（Variable capture）。它有两个方向：宏的变量抓住了实参里的名字，或者程序的局部变量抓住了宏想用的全局变量。换文字、换树都会这样。解决的办法是给每个名字记下是谁写的：程序写的只找程序的变量，宏写的只找这一次展开带来的变量，找不到就去宏定义的地方找。能保证这一点的叫卫生宏（Hygienic macro），也就是上一个实验说的名字卫生。'),
      example: T('swap(tmp, other)\n\n{ int tmp = tmp; tmp = other; other = tmp; }        // 分不清\n{ int tmp$2 = tmp; tmp = other; other = tmp$2; }    // 宏的变量编上号'), exampleLanguage: 'c' },
    { title: T('展开时就能算出结果'),
      body: T('展开发生在编译时，如果展开时还能做选择，宏就能替程序先算好一部分。本页的 when (条件) … else … 在展开时算出条件，只留下选中的一半，所以 fact 里可以再用 fact，一层一层展开到 1 为止，剩下一串乘法，编译器接着做常量折叠，得到 120。这样做叫编译时求值（Compile-time evaluation）。C++ 的模板也能这样用：Fact<5> 要用到 Fact<4>，编译器一直实例化到 Fact<1>，叫模板元编程（Template metaprogramming）。换成普通的 ?: 就不行，它要到运行时才选，展开时两半都得换，永远换不完。'),
      example: T('macro fact(n) => when (n <= 1) 1 else n * fact(n - 1);\n\nfact(5)  →  5 * fact(5 - 1)\n         →  5 * ((5 - 1) * fact(5 - 1 - 1))\n         →  …  →  120'), exampleLanguage: 'text' },
    { title: T('到运行时再做，更灵活也更慢'),
      body: T('有些信息运行时才知道，元编程也可以留到那时。JavaScript 的 eval 把一段文字交给编译器，当场执行；Java 的反射（Reflection）让程序在运行时问一个对象属于哪个类、有哪些方法和字段，再按名字去调用。代价有两份：每次都要重新编译或者重新查找，写错了也要运行到那里才知道。本页第五种做法就是每次用到宏都拼一段文字交给 eval：循环三千轮，就编译三千次。'),
      example: T('eval("(" + "1 + 2" + ") * 3")            // JavaScript\n\nfor (Field f : obj.getClass().getDeclaredFields())\n  System.out.println(f.getName());       // Java 的反射'), exampleLanguage: 'text' },
    { title: T('站在哪一层说话'),
      body: T('“元”的意思是再往上一层。程序运行时造出的一个 Person 对象是第 0 层；你写的 Person 类描述这样的对象，是第 1 层；“类”“字段”“方法”这些概念由语言规定，用来描述所有的程序，是第 2 层，叫元模型（Metamodel）；用来规定语言的产生式和 EBNF 又高一层。普通程序在第 1 层，编译器和反射要用第 2 层的概念来说话。元编程学起来吃力，多半是因为同一行代码里同时站着两层：哪些字现在就执行，哪些字是要交出去的。'),
      example: T('第 3 层   class ::= "class" 名字 "{" 成员 "}"\n第 2 层   类、字段、方法、类型\n第 1 层   class Person { String name; }\n第 0 层   name = "Ada" 的那个对象'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('四种材料，越原始越容易出错'), body: T('原书按生成程序用的材料分了四类。语义层的对象，例如 Java 的注解处理器读到的类和方法，编译器已经检查过，最稳当，见实验 79；语法树，例如 Lisp 和 Julia 的宏，保证语法正确，不保证意思正确；文字，例如 C 的宏和 eval，连语法对不对都不保证；字节码，由第三方工具直接改写 class 文件，Spring 用的就是这一种。另一种分法看时机：宏、模板、注解处理器在编译时起作用，是静态的；反射、eval、Python 的元类在运行时起作用，是动态的。') },
    { title: T('C 的宏不能用到自己'), body: T('C 标准规定，展开一个宏的过程中又碰到它自己的名字，这个名字就不再展开，永远留在那里。gcc 的源码给这个词打上 NO_EXPAND 标记。所以本页的 fact 换成文字以后剩下一个 fact(5 - 1)，编译器找不到叫这个名字的函数。用 gcc -E 试过，确实如此。') },
    { title: T('Rust 和 Julia 都会分开名字'), body: T('Rust 给每个名字附上它来自哪一次展开，macro_rules! 里的局部变量按宏定义的地方去找，所以 swap!(tmp, other) 直接就是对的，已用 rustc 运行确认；函数和类型这类名字仍按使用的地方去找。Julia 展开宏时把宏里赋过值的局部变量改成新名字，想故意碰外面的变量，要写 esc(…) 声明。Common Lisp 的 defmacro 不管名字，写宏的人自己用 gensym 取一个不会重复的名字。') },
    { title: T('展开要有尽头'), body: T('宏能用到自己，就可能永远展开不完，编译器都设了上限。实例化模板太深时，gcc 13 停在 900 层，clang 18 停在 1024 层；Rust 的宏默认停在 128 层，报错时建议改成 256。本页的上限是 40 层、200 次。') },
    { title: T('eval 有多慢'), body: T('在 Node 22 里试过：一百万次 i * 2 + 1，直接写要 1 到 3 毫秒，每次都放进 eval 要 80 毫秒左右。反射也有类似的代价，原书说比直接调用慢好几倍。还有安全问题：拼进去的文字如果来自用户，就等于让用户在你的程序里执行代码。课后题用反射拼 SQL 也要当心，字段名可以从类里取，值要用占位符另外传。') },
    { title: T('怎样知道结果是对的'), body: T('写这一页时随机生成了约 1600 段程序。换文字的两种和 gcc、clang 的预处理结果逐词相同，用 clang 编译运行，输出也相同；有一段程序算了一次除以 0 却没有用到结果，clang 把它删掉了，gcc 不优化时和本页一样停下。换语法树的一种和 SBCL 的 defmacro 相同，名字分开的一种和 Rust 的 macro_rules! 相同，运行时拼文字的一种和 Node 的 eval 相同。') },
  ],
  misconception: T('“宏就是省掉调用开销的函数”只说对了表面。函数收到的是值，宏收到的是代码：实参可能算两次，也可能一次都不算，还能是一个运算符或者一段语句，这些函数都做不到；而省下调用开销，内联就能做到，不需要宏。另一个误解是“多加括号，宏就安全了”。括号只管先后次序，管不了名字，swap(tmp, other) 加多少括号都换不对。'),
  limit: T('方言只有 int 和函数，宏只有本页这一种写法：参数可以是式子、运算符或者一段语句，不能是名字的一部分，也不能一次收不定个数的实参。C 的 #、## 和条件编译，Rust 按样子匹配的多条规则，Lisp 用任意程序去算出语法树，这里都没有；when 只能用实参里的常数作选择。宏里不能写 return，也不能再定义宏。反射、注解处理器、元类和改写字节码只在笔记里介绍，没有做成可以运行的例子。JavaScript 的 let 从块的开头就生效，同一块里先用后声明会出错；本页运行时拼文字的一版照 C 的规则，从声明的地方开始。最多 8 个宏、8 个函数，每个最多 4 个参数；一处最多套 40 层。'),
  challenge: T('选“原书的 MUL，再添一个加法”。只改两个宏的定义，不改用到它们的地方，让“替换文字”的一版也算对。mul 和 add 各要添几对括号？'),
  answer: T('mul 本来就有最外面的一对，还要给 a 和 b 各加一对，写成 ((a) * (b))。add 在这段程序里只要最外面一对，(a + b) 就够了，因为 10 * 1 + 2 错在整体没有括起来。不过实参换成 x > 2 ? 1 : 2，add 又会算错，所以习惯上每个参数一对、整体一对，三对都写上。'),
  quiz: { question: T('宏 twice(a) => a + a; 写成 twice(next())，名字分开的那一版会调用 next 几次？'),
    options: [T('1 次'), T('2 次'), T('一次也不调用')], correct: 1,
    explain: T('参数写了两处，代码就抄两份，运行时各调用一次。名字分不分开只影响变量，不影响次数；要只算一次，得在宏里先存进变量。') },
};

export const macroPresets = [
  { id: 'mc-swap', label: T('宏里的 tmp 碰上我的 tmp'),
    code: 'macro swap(a, b) {\n  int tmp = a;\n  a = b;\n  b = tmp;\n}\n\nint left = 1;\nint right = 2;\nswap(left, right);\nprint(left);\n\nint tmp = 3;\nint other = 4;\nswap(tmp, other);\nprint(tmp);\nprint(other);',
    prediction: T('第一次交换没有问题。第二次换上去的第一句是什么？') },
  { id: 'mc-mul', label: T('原书的 MUL，再添一个加法'),
    code: 'macro mul(a, b) => (a * b);\nmacro add(a, b) => a + b;\n\nprint(mul(2, 3));\nprint(mul(1 + 2, 3));\nprint(10 * add(1, 2));',
    prediction: T('只换文字，不加括号，三行各输出多少？') },
  { id: 'mc-twice', label: T('实参抄了两份'),
    code: 'int count = 0;\nint next() {\n  count = count + 1;\n  return count * 10;\n}\nmacro max(a, b) => a > b ? a : b;\nmacro maxOnce(a, b) {\n  int x = a;\n  int y = b;\n  x > y ? x : y\n}\n\nprint(max(next(), 5));\nprint(count);\nint x = 50;\nprint(maxOnce(next(), x));\nprint(count);',
    prediction: T('max(next(), 5) 会让 count 变成几？maxOnce 修好了这一点，又带来了什么新问题？') },
  { id: 'mc-global', label: T('宏想用的变量被挡住了'),
    code: 'int total = 0;\nmacro record(n) {\n  total = total + n;\n}\nvoid report(int price) {\n  int total = 100;\n  record(price);\n  print(total);\n}\n\nrecord(5);\nreport(7);\nprint(total);',
    prediction: T('record 想改的是最外面的 total。在 report 里展开以后，它改的是哪一个？') },
  { id: 'mc-fact', label: T('原书的例子 · 编译时算阶乘'),
    code: 'macro fact(n) => when (n <= 1) 1 else n * fact(n - 1);\n\nint b = fact(5);\nprint(b);\nprint(fact(3) + b);',
    prediction: T('程序运行时还要做几次乘法？C 的宏能不能这样写？') },
  { id: 'mc-op', label: T('原书的例子 · 把运算符当实参'),
    code: 'macro pick(a, b, op) {\n  int x = a;\n  int y = b;\n  (x op y) ? x : y\n}\nint mymax(int a, int b) { return pick(a, b, >); }\nint mymin(int a, int b) { return pick(a, b, <); }\n\nprint(mymax(3, 8));\nprint(mymin(3, 8));',
    prediction: T('函数能不能收一个 > 当实参？宏为什么可以？') },
  { id: 'mc-loop', label: T('自己造一个循环语句'),
    code: 'macro repeat(times, body) {\n  int i = 0;\n  while (i < times) {\n    body;\n    i = i + 1;\n  }\n}\n\nint i = 10;\nrepeat(3, { print(i); });\nprint(i);',
    prediction: T('花括号里的 i 是我写的。每一轮该输出 10，还是第几轮？') },
  { id: 'mc-stop', label: T('永远展开不完的宏'),
    code: 'macro down(n) => n > 0 ? n + down(n - 1) : 0;\n\nint start = 3;\nprint(start);\nprint(down(start));',
    prediction: T('运行时最多走四层就停了。编译时展开也会停吗？') },
];
