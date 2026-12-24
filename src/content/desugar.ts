import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JAVAC_LOWER_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/comp/Lower.java';
export const JAVAC_GEN_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/jvm/Gen.java';
export const JAVAC_ITEMS_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/jvm/Items.java';
export const JAVAC_STATES_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/comp/CompileStates.java';
export const JAVAC_TWICE_REFERENCE = 'https://bugs.openjdk.org/browse/JDK-8204322';
export const RUST_LOWERING_REFERENCE = 'https://github.com/rust-lang/rust/blob/master/compiler/rustc_ast_lowering/src/expr.rs';
export const ROSLYN_FOREACH_REFERENCE =
  'https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Lowering/LocalRewriter/LocalRewriter_ForEachStatement.cs';
export const ROSLYN_COMPOUND_REFERENCE =
  'https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Lowering/LocalRewriter/LocalRewriter_CompoundAssignmentOperator.cs';

export const desugarLesson: Lesson = {
  id: 'desugar', number: '61', title: T('去除语法糖'), english: 'Desugaring',
  question: T('for (int x : a) 在字节码里并不存在，编译器把它变成了什么？'),
  intro: T('写程序时有许多方便的写法：遍历每一个元素、+=、++、把 int 直接当 Integer 用。虚拟机一个也不认识。编译器先把它们改写成更基本的写法，再生成字节码。这一页照着 javac 的规则一处一处改写，写出和 javac 一样的字节码，再真实执行；旁边放着三种看起来差不多、其实改错了的做法。'),
  chapter: '12', minutes: 35, icon: '⇣', color: 'orange',
  walkthrough: [
    { title: T('方便的写法，另有基本的说法'),
      body: T('for (int x : a) 的意思是“把 a 的每个元素轮流交给 x”。不写它，用下标、比较和加一也能说清楚，只是啰嗦。这种只为了写起来方便、用别的语法也能做到的写法，叫语法糖（Syntactic sugar）。本页有六种：遍历数组、遍历列表、个数不定的实参、复合赋值 +=、加一减一 ++ --，还有 assert。还有一种连一个字都不用写：该用 int 的地方放了 Integer，或者反过来，编译器会悄悄补上转换。'),
      example: T('for (int x : a) { print(x); }     // 方便的写法\n\nfor (int i = 0; i < a.length; i = i + 1) {\n  int x = a[i];                   // 基本的写法\n  print(x);\n}'), exampleLanguage: 'c' },
    { title: T('改的是语法树，不是文字'),
      body: T('编译器先把整段程序读成语法树，查好每个名字和类型，然后把带糖的节点换成一组基本的节点，这一步叫去除语法糖（Desugaring）。javac 里做这件事的类叫 Lower，意思是往机器那边走一步；凡是这样的改写，不管是不是语法糖，都叫代码降低（Lowering）。遍历数组时要用三个临时变量：arr$ 存数组，len$ 存长度，i$ 数到第几个。遍历列表时只要一个：先向列表要一个迭代器，再反复问它还有没有下一个。'),
      example: T('for (int[] arr$ = a, int len$ = arr$.length, int i$ = 0;\n     i$ < len$; ++i$) {\n  int x = arr$[i$];\n  …\n}'), exampleLanguage: 'c' },
    { title: T('每个部分只能算一次'),
      body: T('为什么要 arr$，直接把 a 抄两遍不行吗？a 如果是一个函数调用，抄两遍就会调用两次，要是每一轮都抄，就调用很多次。cells[next()] += 5 也是一样：读一次、写一次，next() 却只能调用一次。javac 有两种办法。格子里是 int 时，把数组和下标放上操作数栈，用一条 dup2 指令各复制一份，一份读、一份写，不需要变量。格子里是 Integer 时，中间要先把数取出来，加完再装进新的对象，就老老实实存进临时变量。'),
      example: T('cells[next()] += 5;\n\ncells[next()] = cells[next()] + 5;           // 错：调用了两次\n(let arr$ = cells; idx$ = next()\n in arr$[idx$] = arr$[idx$] + 5)             // 对：各算一次'), exampleLanguage: 'c' },
    { title: T('新变量不能和旧变量撞名'),
      body: T('假如临时变量就叫 i，而程序员自己也有一个 i，循环体里写的 i 就指到了编译器的变量上，结果悄悄变了。编译器有两种办法避开：名字里带上程序员不会写的符号，比如 javac 的 $；或者让树上的每个名字直接指着它的变量，根本不靠名字去找，javac 两样都做。改写时不让两边的名字互相抓错，叫名字卫生（Hygiene）。C 的宏只是原样代换，没有这层保护，写宏的人只好自己取一个古怪的名字。'),
      example: T('int i = 100;\nfor (int x : a) { i += x; }     // i 是程序员的\n\nfor (…, int i = 0; i < len; ++i) {\n  int x = arr[i];\n  i += x;                       // 现在改的是编译器的 i\n}'), exampleLanguage: 'c' },
    { title: T('类型也会引出改写'),
      body: T('Integer a = 5; 左边要一个对象，右边是一个整数，编译器就加一次 Integer.valueOf(5)，把数装进对象，这是装箱。反过来，要整数的地方来了一个 Integer，就加一次 intValue()，把数取出来，这叫拆箱（Unboxing）。a++ 两样都要：拆箱、加一、再装箱，变量从此指着另一个对象。装箱还有一条规定：−128 到 127 的数每次都得到同一个对象，所以 127 装两次用 == 比较是相同，128 装两次就不相同。'),
      example: T('Integer a = 127, b = 127;   a == b   // true，同一个对象\nInteger c = 128, d = 128;   c == d   // false，两个对象\n\nc += 1;   // c = Integer.valueOf(c.intValue() + 1)'), exampleLanguage: 'c' },
    { title: T('能先定下来的，先定下来'),
      body: T('4 * 8 在检查类型时就算成 32，这是常量折叠。if (false) 的那一半根本不会写进字节码，true || check() 也不会调用 check。断言（Assertion）写作 assert 条件，意思是“走到这里，条件一定成立，不成立就停下”。它改写成一个 if，多问一句断言有没有打开；这要到加载这个类时才知道，所以检查只能留在字节码里。除此以外 javac 几乎不做优化，没有用的 int b = a + 3 也照样翻译，留给运行时的即时编译器去删。'),
      example: T('assert total > 3;\n\nif (!$assertionsDisabled && !(total > 3))\n  throw new AssertionError();'), exampleLanguage: 'c' },
    { title: T('剩下的走一遍树就行'),
      body: T('改写完只剩基本的节点，生成字节码就是把树从头到尾走一遍：先写两个操作数，再写运算。要挑选的地方不多，原书举的是 return a + 3：3 换成 7，指令从 iconst_3 变成 bipush 7；换成 128 是 sipush；再大到 32768，就要放进常量池，用 ldc 去取。数越小，指令越短。局部变量加一个常数还有专门的 iinc，这正是 += 不用全部改写掉的原因：把它留到这一步，才认得出能用哪条指令。'),
      example: T('a + 3        iload_0  iconst_3      iadd     // 常数占 1 个字节\na + 7        iload_0  bipush 7      iadd     // 2 个字节\na + 128      iload_0  sipush 128    iadd     // 3 个字节\na + 32768    iload_0  ldc 32768     iadd     // 2 个字节，数在常量池里'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('javac 也犯过“照抄两遍”的错'), body: T('JDK 9 换了拼接字符串的办法，a[i++] += "x" 就被编译成了 a[i++] = a[i++] + "x"。用 JDK 9.0.7 试过：数组 p、q、r 变成 qx、q、r，i 加了两次；同一段程序用 JDK 21 编译，得到 px、q、r，i 只加一次。这条缺陷的编号是 JDK-8204322，后来修好了。int 的 a[i++] += 1 不受影响，因为它走的是另一条路，用 dup2。') },
    { title: T('四个阶段，次序后来变了'), body: T('原书讲的是 JDK 14，去除语法糖分四个阶段：TRANSTYPES 做类型擦除（实验 59），TRANSPATTERNS 处理模式匹配，UNLAMBDA 把 Lambda 变成普通方法，LOWER 处理其余的，本页讲的就是 LOWER。现在的 OpenJDK 源码里，LOWER 已经排到 UNLAMBDA 前面。类型擦除的后果在遍历列表时看得见：迭代器交出来的只知道是 Object，所以改写时要加一次强制转换。') },
    { title: T('别的编译器也是这样做的'), body: T('Rust 把语法树变成下一层表示时，把 for 改写成 loop 加 match：先取得迭代器，每一轮要下一个，没有了就 break。C# 的编译器把遍历数组的 foreach 改写成带下标的 for，遍历集合的改写成 while；改写复合赋值时，源码里的注释写着用临时变量是为了不让副作用发生两次。做法各有不同，要守住的两件事是一样的：每个部分只算一次，新名字不碰旧名字。') },
    { title: T('改写得越彻底越好吗'), body: T('“全部改成基本写法”的一版也完全正确，生成字节码的部分还能更简单，代价是用不上 iinc 和 dup2，多执行一些指令，多占几个变量。javac 选了折中：能用专门指令的留到最后，不能用的才改写。留得太多也不好，生成字节码的部分就要认识很多种写法，上面那条缺陷就出在这种特殊处理里。') },
    { title: T('怎样知道结果是对的'), body: T('本页另有一个直接解释源程序的解释器，不做任何改写，每次运行都拿来核对。写这一页时还和真的 javac 对照过：随机生成 16000 段程序，本页写出的字节码和 JDK 21 的 javac 写出的逐条相同，一共约 330 万条指令，连每条指令的位置也一样；用 Java 真实运行，输出和抛出的异常也相同。') },
  ],
  misconception: T('“语法糖只是少打几个字，照着替换就行”忽略了两件事：替换时不能让函数多调用一次，也不能让新名字碰上旧名字，本页的两种错法就是这样来的。另一个误解是“foreach 比普通的 for 慢”：去掉语法糖以后，它就是一个普通的 for，而且长度只取一次。还有人以为 Integer 用 == 比较的是数的大小，其实比较的是不是同一个对象，小的数碰巧相同，是因为有缓存。'),
  limit: T('方言只有 int、boolean、Integer、int[]、Integer[] 和 List<Integer>，没有类、字符串、long、浮点数，所以看不到类型转换的指令、字符串拼接和内部类，也没有 Lambda、switch、枚举和 try。泛型的擦除在实验 59，Lambda 怎样变成函数在实验 41。列表只能用 List.of 新建，不能改。字节码照 JDK 21 的 javac 的规则写，常量池只显示内容，不显示编号，也不生成行号表和栈图；断言当作已经打开，对应 java -ea，实际默认是关着的。最多 8 个函数，每个函数最多 4 个形参、16 个变量，一个数组最多 64 格；一次运行的调用和循环合计最多 3000 次，调用最深 40 层。照抄两遍、名字撞上、每次新建三版是故意写错的；第一种 javac 真的犯过，第三种是没有缓存时的样子。'),
  challenge: T('选“方括号里有一次函数调用”，把 int[] cells 改成 Integer[] cells，其余不动。javac 还能不能把 cells[next(count)] += 5 留给生成字节码的一步？临时变量从 0 个变成几个？'),
  answer: T('不能了。格子里放的是 Integer，加之前要拆箱，加完要装箱，中间还要用到数组和下标，只好存进变量。这一句要 arr$ 和 idx$ 两个；后面的 cells[0]++ 要 arr$2 和 old$ 两个，同名的第二个在后面加编号，下标 0 是常数，不用存。一共 4 个。'),
  quiz: { question: T('for (int x : load()) { … } 转了 3 轮，load() 调用了几次？'),
    options: [T('1 次'), T('3 次'), T('7 次')], correct: 0,
    explain: T('冒号后面的式子先算好，存进 arr$，以后只用这个变量。照抄的一版在每次比较和每次取元素时都要再调用。') },
};

export const desugarPresets = [
  { id: 'de-target', label: T('方括号里有一次函数调用'),
    code: 'int next(int[] count) {\n  count[0] += 1;\n  return count[0];\n}\n\nint[] count = {0};\nint[] cells = {10, 20, 30};\ncells[next(count)] += 5;\nprint(cells[1]);\nprint(cells[2]);\nint old = cells[0]++;\nprint(old);',
    prediction: T('如果把 += 照抄成“读一次、写一次”，next 会调用几次？cells[1] 会变成多少？') },
  { id: 'de-loop', label: T('遍历数组 · 我也有一个 i'),
    code: 'int i = 100;\nfor (int x : new int[]{4, 5, 6}) {\n  i += x;\n}\nprint(i);',
    prediction: T('编译器也需要一个变量来数第几个。如果它也叫 i，输出会是几？') },
  { id: 'de-list', label: T('原书的例子 · 遍历列表'),
    code: 'List<Integer> names = List.of(3, 4, 5);\nint i = 0;\nfor (int name : names) {\n  print(name);\n  i++;\n}\nprint(i);',
    prediction: T('列表没有下标可数，编译器靠什么知道还有没有下一个？') },
  { id: 'de-load', label: T('冒号后面是一次函数调用'),
    code: 'int[] load(int size) {\n  print(size);\n  return new int[size];\n}\n\nint turns = 0;\nfor (int x : load(3)) {\n  turns++;\n}\nprint(turns);',
    prediction: T('load 每次调用都会输出一次。三轮循环，一共该看到几个 3？') },
  { id: 'de-box', label: T('装进对象再比较 · 127 和 128'),
    code: 'Integer a = 127;\nInteger b = 127;\nprint(a == b);\nInteger c = 128;\nInteger d = 128;\nprint(c == d);\nc += 1;\nprint(c == 129);\nInteger before = d++;\nprint(before < d);',
    prediction: T('同样是装两次再用 == 比较，127 和 128 的答案一样吗？') },
  { id: 'de-varargs', label: T('个数不定的实参'),
    code: 'int sum(int first, int... rest) {\n  int total = first;\n  for (int x : rest) {\n    total += x;\n  }\n  return total;\n}\n\nprint(sum(1, 2, 3));\nprint(sum(7));\nint[] many = {4, 5, 6};\nprint(sum(1, many));',
    prediction: T('sum(7) 没有写后面的实参，函数里的 rest 是什么？') },
  { id: 'de-assert', label: T('断言和已经知道的条件'),
    code: 'boolean check(int x) {\n  print(x);\n  return x > 0;\n}\n\nfinal boolean debug = false;\nfinal int size = 4 * 8;\nint total = 5;\nif (debug) { print(1000); }\nif (!debug || check(2)) { print(size); }\nassert size == 32;\nassert total > 3 && check(total);\nassert total > 9;\nprint(total);',
    prediction: T('哪几句在编译时就能定下来，完全不出现在字节码里？') },
  { id: 'de-width', label: T('原书的例子 · 常数有多大，指令有多长'),
    code: 'int foo(int a) { return a + 3; }\nint bar(int a) { return a + 7; }\nint baz(int a) { return a + 128; }\nint big(int a) { return a + 32768; }\n\nint e = 1;\ne += 100;\ne -= 200;\ne *= 2;\nif (e != 0) { print(foo(e) + bar(e)); }\nprint(baz(e) + big(e));',
    prediction: T('e += 100 和 e -= 200 都只用一条指令，为什么长短不同？') },
];
