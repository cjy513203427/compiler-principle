import type { Lesson } from './lessons';
import { T } from '../i18n';

export const V8_SCANNER_REFERENCE = 'https://v8.dev/blog/scanner';
export const V8_PREPARSER_REFERENCE = 'https://v8.dev/blog/preparser';
export const V8_HINTS_REFERENCE = 'https://v8.dev/blog/explicit-compile-hints';
export const V8_PREPARSER_SOURCE = 'https://github.com/v8/v8/blob/main/src/parsing/preparser.cc';
export const V8_KEYWORDS_SOURCE = 'https://github.com/v8/v8/blob/main/src/parsing/keywords.txt';

export const lazyLesson: Lesson = {
  id: 'lazy', number: '64', title: T('懒解析与快速扫描'), english: 'Lazy parsing and fast scanning',
  question: T('网页一打开就要运行，几兆字节的 JavaScript 怎么来得及解析？'),
  intro: T('用户打开网页，JavaScript 才下载下来，解析多花一秒，用户就多等一秒。V8 从两头省：扫描时用查表代替比较，解析时把暂时用不到的函数先放一放。这一页用五种做法真实加载同一段程序，数清每个 Token 读了几遍、建了多少节点；其中照 V8 的一种，先看哪个函数、什么时候才真正解析，都和真正的 V8 核对过。'),
  chapter: '20', minutes: 35, icon: '◌', color: 'blue',
  walkthrough: [
    { title: T('解析的时候，用户在等'),
      body: T('C 和 Java 的程序先编译好再交给用户，编译慢一点没有关系。JavaScript 交给用户的是源代码：浏览器下载以后，当场切 Token、建语法树、生成字节码，然后才能执行第一行。可是一个网页带来的代码，常常大半在这次访问里用不到。所以引擎有两件事要做：读得快，以及少读、少建。'),
      example: T('下载 → 扫描 → 解析 → 生成字节码 → 执行\n        └── 这一段越短，网页出来得越快 ──┘'), exampleLanguage: 'text' },
    { title: T('用一张表代替六次比较'),
      body: T('名字只能以字母、下划线或 $ 开头，后面还可以有数字。照字面写成一串比较，一个字符最多要比六次。换一种写法：ASCII 只有 128 个字符，事先做一张 128 格的表，写好每个字符能不能开头、能不能放在后面。扫描时拿字符当下标，读一次表就知道答案。表是编译 V8 时就算好的，用户那里不花时间。'),
      example: T('// 一串比较\nif (ch >= \'A\' && ch <= \'Z\' || ch >= \'a\' && ch <= \'z\' || ch == \'$\' || ch == \'_\') …\n\n// 查表\nif (table[ch] & START) …'), exampleLanguage: 'c' },
    { title: T('只和一个关键字比'),
      body: T('读完一个名字，还要知道它是不是关键字。V8 要认的词有 51 个，一个个比过去太慢。关键字是固定的，可以事先挑好一个算法，让每个关键字算出的格号都不同，这叫完美哈希（Perfect hashing）。V8 只用长度和前两个字母来算。算出格号，看那一格里是哪个关键字，长度相同才比较字母；一个名字最多和一个关键字比。名字里要是有大写字母、数字、下划线或 $，连格号也不用算，因为没有关键字含有这些字符。'),
      example: T('格号 = 长度 + 甲表[第一个字母] + 乙表[第二个字母]\n\nconst  算出一格，里面是 const → 是关键字\ncount  算出同一格，里面是 const → 字母不同，是名字'), exampleLanguage: 'text' },
    { title: T('函数先看一遍，用到再建树'),
      body: T('读得再快，也不如不读。V8 碰到一个函数，先不给它建语法树，只用预解析器（Pre-parser）看一遍：它按同样的语法规则往下读，但什么也不建。等程序第一次调用这个函数，再回头完整地解析，生成字节码。这叫懒解析（Lazy parsing）。没有调用过的函数，就省下了建树和生成字节码的时间，也不占内存。'),
      example: T('function add(a, b) { return a + b; }   // 先看一遍\nfunction sub(a, b) { return a - b; }   // 先看一遍，以后再没有碰过\n\nprint(add(1, 2));                      // 这时才给 add 建树'), exampleLanguage: 'c' },
    { title: T('为什么不能数花括号'),
      body: T('只想知道函数在哪里结束，数花括号配对不就行了？不行，原因有两个。第一，JavaScript 规定，有些错误必须在程序执行以前就报出来，叫先期错误（Early error），例如括号不配对，或者同一个作用域里把一个名字声明两次。错误写在从来不调用的函数里也算。数花括号的做法看不见它，程序就错误地跑起来了。'),
      example: T('print(1);              // 不能打印：下面有错\n\nfunction never() {\n  let total = 1;\n  const total = 2;     // 声明了两次\n}'), exampleLanguage: 'c' },
    { title: T('外面的变量放在哪里'),
      body: T('第二个原因和变量有关。局部变量平常放在栈帧里，函数返回就没有了。可是里面的函数可能用到它，还可能活得更久，这样的变量就要放到堆上，V8 把放它们的那块内存叫上下文对象（Context）。编译外层函数时，就得知道里面的函数用了哪些名字；不知道，就只好把全部变量都放到堆上。所以预解析器还要记住每个函数用到了外面的哪些名字。'),
      example: T('function make(d, e) {\n  // d 被里面的函数用到，放到堆上；e 留在栈帧里\n  return function (a) { return a + d; };\n}'), exampleLanguage: 'c' },
    { title: T('记下来，别看第二遍'),
      body: T('函数套着函数时还有一个麻烦。调用外层函数，要完整地解析它，里面的函数又碰到了，又得看一遍。套了几层，最里面的就要看几遍，再加上最后完整的一遍。V8 从 6.3 版起把看过的结果留下来：在哪里结束，外面的哪些变量要放到堆上。下次碰到，照记录直接跳到函数的末尾。这样不管套多少层，每个函数最多看一遍、解析一遍。'),
      example: T('                 套在第 4 层的函数读几遍\n不留记录          4 遍预解析 + 1 遍解析\n留下记录          1 遍预解析 + 1 遍解析'), exampleLanguage: 'text' },
    { title: T('猜哪个函数马上要调用'),
      body: T('有的函数写完就调用，写成 (function () { … })()，叫立即调用函数表达式（Immediately invoked function expression, IIFE），打包工具常用它把模块包起来。这样的函数先看一遍就是白看。可是读到开头时，还看不到末尾那对括号。V8 就猜：function 前面紧挨着左括号或 !，多半马上要调用，于是直接完整地解析。猜错了，也只是多建一棵树，结果不会错。'),
      example: T('(function () { … })();       猜：马上调用，直接解析\n!function () { … }();        同样\nconst f = function () { … }();   看不出来，先看一遍'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('在这里量到的差别'), body: T('用 Node 22 加载两个真实的打包文件，只编译，不执行。一个 8.5 MB，懒解析约 110 毫秒，占 1.6 MB 内存；把所有函数一次编译完约 305 毫秒，占 16 MB。另一个 3.6 MB，是 30 毫秒对 120 毫秒，0.6 MB 对 7.5 MB。省下的内存比省下的时间还多。') },
    { title: T('和原书说法不同的一点'), body: T('原书说预解析器只检查语法，和上下文有关的检查不归它管。以前确实如此，现在不是了：为了知道哪些变量要放到堆上，它已经在记录声明和使用，顺便就能发现同一个作用域里声明了两次。原书推荐的那篇 V8 文章讲了这个变化，用 Node 22 试，结果也是这样。名字根本没有声明则是另一回事：它可能是别的脚本里的变量，所以要等执行到那一行才报错。') },
    { title: T('真正的 JavaScript 连花括号也数不准'), body: T('本页的方言没有字符串和正则表达式，数花括号还能找到函数的末尾。真正的 JavaScript 里，花括号可以写在字符串、模板字符串和正则表达式里，而一个 / 是除号还是正则表达式的开头，要看它前面是什么。V8 的作者在文章里说，除了把语法完整地读一遍，没有捷径。') },
    { title: T('边下载边解析'), body: T('原书讲的第一个原因是流式处理：代码还没有下载完，V8 就在另一个线程上开始扫描；不管原来是什么编码，扫描器看到的都是 UTF-16。这一点和网络有关，本页没有模拟。原书还提到 V8 用运算符优先级的办法解析二元表达式，那是第 57 个实验的内容。') },
    { title: T('要不要自己加括号'), body: T('既然加一对括号就会提前解析，有人做过工具，替许多函数都加上。V8 的作者不建议这样做：现在每个函数最多只多看一遍，加错了反而多花时间和内存。2025 年起 Chrome 136 可以在文件开头写 //# allFunctionsCalledOnLoad，请引擎把整个文件一次解析完，只适合启动时一定用到的文件。') },
    { title: T('怎样知道结果是对的'), body: T('这个方言的每段程序也是 JavaScript 程序。写这一页时随机生成了近 6000 段，一半故意放进一处错误，原样交给 Node 22：2561 段有先期错误的，两边都一行也没有执行；其余的输出相同，V8 用 --log-function-events 记下的三万五千多次预解析和解析，次序和起止位置都和本页一致。另外挑出 1000 段，对照 V8 的字节码，每个函数有几个变量放进上下文对象，也都相同。') },
  ],
  misconception: T('“懒解析让总的工作变少”不一定。用得到的函数要先看一遍、再解析一遍，比一次解析完还多读一遍；省下的是没有用到的那些函数。另一个误解是“没有调用的函数里写错了也不要紧”。括号不配对、同一个名字声明两次这样的错误，写在哪里都会让整个脚本不能执行。'),
  limit: T('方言是 JavaScript 的一小部分：只有 32 位以内的整数、真假、undefined 和函数，没有字符串、对象、数组和箭头函数，写在式子里的函数不能有名字，每句都要写分号。程序按严格模式执行。这里数的是读了几个 Token、建了几个节点，不是时间；字节码没有生成，V8 过一段时间会丢掉不用的字节码、再用时重新解析，这里也没有做。V8 的完美哈希表由 gperf 生成，本页用同样的公式自己挑了一组数，格号和 V8 的不同。一段程序最多 {#0} 个函数，最多套 {#1} 层。', 24, 8),
  challenge: T('选“写完就调用的函数”。去掉包住整个函数的那对括号，写成 const counter = function () { … }();，输出不变。V8 的一种现在要把第 2 行读几遍？为什么它看不出这个函数也是马上调用的？'),
  answer: T('两遍，原来只要一遍。V8 要在读函数以前就决定怎么读，这时末尾那对括号还没有读到，前面又没有左括号或 !，只好当成以后才用的函数：先看一遍，执行到调用时再完整地解析一遍。'),
  quiz: { question: T('三个函数一层套一层，程序从外到里各调用一次。照 V8 的做法，最里层的函数一共读了几遍？'),
    options: [T('一遍：第一次调用时才读'), T('两遍：先看一遍，调用时完整解析一遍'), T('四遍：每解析一层都要再看它一遍')], correct: 1,
    explain: T('开头看最外层的函数时，里面的一起看过了，并且留下了记录。以后解析外面两层，都照记录跳过它；到它自己第一次调用，才完整地读第二遍。') },
};

export const lazyPresets = [
  { id: 'lz-add', label: T('原书的 add，再加两个用不到的'),
    code: 'function add(a, b) {\n  return a + b;\n}\n\nfunction sub(a, b) {\n  return a - b;\n}\n\nfunction square(a) {\n  return a * a;\n}\n\nprint(add(1, 2));',
    prediction: T('三个函数里，哪几个会建成树？哪几个只看一遍？') },
  { id: 'lz-nest', label: T('一层套一层'),
    code: 'function level1(a) {\n  function level2(b) {\n    function level3(c) {\n      function level4(d) {\n        return a + b + c + d;\n      }\n      return level4(c + 1);\n    }\n    return level3(b + 1);\n  }\n  return level2(a + 1);\n}\n\nprint(level1(1));',
    prediction: T('不留记录的话，第 5 行一共要读几遍？留下记录呢？') },
  { id: 'lz-early', label: T('错误藏在没有调用的函数里'),
    code: 'print(1);\n\nfunction never() {\n  let total = 1;\n  const total = 2;\n  return total;\n}\n\nprint(2);',
    prediction: T('never 从来没有调用。1 和 2 会打印出来吗？数花括号的一种会怎样？') },
  { id: 'lz-undeclared', label: T('名字没有声明，不算语法错误'),
    code: 'print(1);\n\nfunction price(n) {\n  return n * rate;\n}\n\nprint(price(3));\nprint(2);',
    prediction: T('rate 哪里都没有声明。1 会打印出来吗？') },
  { id: 'lz-module', label: T('写完就调用的函数'),
    code: 'const counter = (function () {\n  let count = 0;\n  function add(step) {\n    count = count + step;\n    return count;\n  }\n  function reset() {\n    count = 0;\n  }\n  return add;\n})();\n\nprint(counter(5));\nprint(counter(2));',
    prediction: T('最外面的函数只读一遍还是两遍？add 和 reset 呢？') },
  { id: 'lz-wrong', label: T('加了括号，却没有调用'),
    code: 'const debug = false;\n\nconst report = (function (a, b) {\n  function line(n) {\n    print(n);\n  }\n  line(a);\n  line(b);\n  line(a - b);\n  return a + b;\n});\n\nif (debug) {\n  print(report(8, 3));\n}\nprint(8 * 3);',
    prediction: T('V8 的一种会给 report 建树吗？这棵树用上了吗？') },
  { id: 'lz-capture', label: T('哪些变量要放到堆上'),
    code: 'function makeCounter(start, step) {\n  const first = start + step;\n  let count = start;\n  let total = first * 2;\n  function next() {\n    count = count + step;\n    return count;\n  }\n  total = total + next();\n  print(total);\n  return next;\n}\n\nconst tick = makeCounter(10, 5);\nprint(tick());\nprint(tick());',
    prediction: T('makeCounter 有两个参数、三个变量和一个函数名。哪几个要放到堆上？') },
  { id: 'lz-words', label: T('长得像关键字的名字'),
    code: 'let lets = 2;\nlet iff = 3;\nlet count = 4;\nlet whale = 5;\nlet Return = 6;\n\nfunction get(of) {\n  return of + lets;\n}\n\nif (iff < count) {\n  print(get(whale) + Return);\n}',
    prediction: T('count 和 const 的长度、前两个字母都一样，会算到同一格吗？get 和 of 算不算关键字？') },
];
