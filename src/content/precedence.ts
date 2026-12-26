import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JAVAC_PARSER_REFERENCE =
  'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/parser/JavacParser.java';
export const GO_PARSER_REFERENCE = 'https://github.com/golang/go/blob/master/src/go/parser/parser.go';
export const CLANG_PARSE_EXPR_REFERENCE = 'https://github.com/llvm/llvm-project/blob/main/clang/lib/Parse/ParseExpr.cpp';
export const GCC_C_PARSER_REFERENCE = 'https://github.com/gcc-mirror/gcc/blob/master/gcc/c/c-parser.cc';
export const BISON_PRECEDENCE_REFERENCE = 'https://github.com/akimd/bison/blob/master/doc/bison.texi';
export const PYTHON_GRAMMAR_REFERENCE = 'https://github.com/python/cpython/blob/main/Grammar/python.gram';

export const precedenceLesson: Lesson = {
  id: 'precedence', number: '57', title: T('运算符优先级解析'), english: 'Operator-precedence parsing',
  question: T('C 的运算符有十几级，解析表达式真的要写十几个函数吗？'),
  intro: T('实验 02 把优先级写进文法，加减一层、乘除一层，一层一个函数。级数一多，这样写又长又慢，所以 javac、Go、Clang、GCC 解析表达式都不这样做：优先级放在一张表里，一个函数或者两个栈就够了。这一页让你自己写运算符表，再用同一张表驱动四种做法：一级一个函数、绑定力、两个栈，以及带优先级声明的 SLR(1) 表，外加一种故意写错的。每棵树都按优先级和结合性的定义单独核对。'),
  chapter: '03', minutes: 30, icon: '≻', color: 'purple',
  walkthrough: [
    { title: T('同一串 Token，好几种读法'),
      body: T('1 + 2 * 3 - 4 有 5 种加括号的办法，每一种都是一棵不同的语法树。选哪一棵，由两条约定决定。优先级（Precedence）：不同级的运算符抢同一个运算数，紧的那个拿走，所以 2 归 *。结合性（Associativity）：同级的运算符抢同一个运算数，左结合的归左边，右结合的归右边。输入框里的表一行写一级，越往下越紧，left 是左结合，right 是右结合。按默认的表，5 种读法里只有 1 种符合。'),
      example: T('((1 + 2) * 3) - 4\n(1 + (2 * 3)) - 4     ← 符合表\n(1 + 2) * (3 - 4)\n1 + ((2 * 3) - 4)\n1 + (2 * (3 - 4))'), exampleLanguage: 'text' },
    { title: T('一级一个函数，级数多了就慢'),
      body: T('递归下降把优先级写进文法：每一级一个非终结符，每个非终结符一个函数。C 的二元运算符就有 10 级，加上赋值和前缀，照这样写，哪怕表达式只有一个 a，也要从最外面一路调到最里面。“C 的十二级 · 只有一个 a”里，13 个函数各调用一次，才读到这个 a。想多加一级，还得插进一个函数，改掉它外面的那一个。javac 的源码注释说，为了效率，二元运算的表达式用运算符优先级的办法解析。这一类做法就叫运算符优先级解析（Operator-precedence parsing）。'),
      example: T('= → || → && → | → ^ → & → == → < → << → + → * → 前缀 → 运算数\n只读一个 a：13 次调用'), exampleLanguage: 'text' },
    { title: T('给每个运算符两个数：绑定力'),
      body: T('优先级不写进文法，改成给每个运算符两个数，表示它抓住左边和右边的运算数有多紧，叫绑定力（Binding power）。第 k 级用 2k − 1 和 2k 这两个数。左结合的运算符，大数放在右边。10 - 3 - 2 里，3 夹在两个减号中间：左边那个 - 用右绑定力 2 抓它，右边那个 - 用左绑定力 1 抓它，2 比 1 大，3 归左边的 -。右结合的正好反过来，大数放在左边。前缀运算符只有右边的数，后缀运算符只有左边的数。'),
      example: T('        左   右\n+ -      1    2    左结合\n* /      3    4    左结合\n**       6    5    右结合\n\n10 - 3 - 2\n    2 1          2 > 1：3 归左边的 -'), exampleLanguage: 'text' },
    { title: T('一个函数就够了'),
      body: T('解析函数只要一个，带一个参数 min。先读一个运算数，再看下一个运算符：左绑定力不小于 min，就收下它，拿它的右绑定力当新的 min 去读右边；小于 min，就返回，把它留给外面那一层。这种写法叫优先级爬升（Precedence climbing），Pratt 解析器（Pratt parser）是同一个想法，把前缀和后缀也放进同一张表。Go 的 parseBinaryExpr 就是这样写的，右边用 oprec + 1 去读。这个 + 1 就是左结合：漏掉它，右边会把同级的运算符也收走，10 - 3 - 2 ** 3 ** 2 从 −505 变成 519。'),
      example: T('parse(min):\n  left = 读一个运算数\n  while 下一个运算符的左绑定力 >= min:\n    op = 读下这个运算符\n    right = parse(op 的右绑定力)\n    left = (left op right)\n  return left'), exampleLanguage: 'text' },
    { title: T('同一件事，用两个栈来做'),
      body: T('不想递归，也可以自己管栈：运算数放一个栈，运算符放另一个栈。新的运算符来了，先看栈顶的那个：栈顶的右绑定力比新来的左绑定力大，就把它弹出来，和它的运算数合成一棵子树，再看下一个栈顶；否则新的压上去等着。读完输入，剩下的依次弹出。递归的那一版里，每一层 parse 记着的“左边”和“等右边的运算符”，就是这里两个栈里的东西。javac 的 term2Rest 有 odStack 和 opStack 两个栈；GCC 的 C 解析器也用栈，注释里说，栈里的优先级从下往上严格递增。'),
      example: T('运算数 1  2  3     运算符 +  *     下一个 -\n* 的 4 > - 的 1：合成 2 * 3\n+ 的 2 > - 的 1：合成 1 + (2 * 3)\n运算数 1 + (2 * 3)     运算符 -'), exampleLanguage: 'text' },
    { title: T('文法照有歧义的写，用声明来选'),
      body: T('e -> e + e | e * e 这样的文法有歧义，实验 12 的 SLR(1) 表里，同一格会同时出现移进和规约。yacc 和 Bison 允许就这样写，再加上 %left、%right、%nonassoc 这样的优先级声明（Precedence declaration）。表里有冲突时，拿已经完整的产生式和下一个 Token 比：产生式的优先级高就规约，Token 的高就移进，一样高看结合性，左结合规约，右结合移进。默认例子的表里有 16 处移进/规约冲突，这样每一处都有了答案。规约就是先算栈里的，移进就是先等后面的，和两个栈的那次比较是同一件事。'),
      example: T('e → e + e ·    下一个 *    Token 更高：移进\ne → e * e ·    下一个 +    产生式更高：规约\ne → e - e ·    下一个 -    一样高，左结合：规约'), exampleLanguage: 'text' },
    { title: T('前缀运算符，和不许连着用的运算符'),
      body: T('同一个 - 可以是减号，也可以是负号。看它前面有没有运算数就能分清：没有，就是前缀。前缀也有自己的级：Python 的负号比 ** 松，-2 ** 2 是 -(2 ** 2)，得 −4。x ** -y 里，负号虽然比 ** 松，可它站在运算数的位置上，只能归 y，所以绑定力、两个栈和 SLR(1) 表都收；严格分层的文法却不认，Python 的文法专门让 ** 的右边回到一元那一级。写成 nonassoc 的运算符不能连着用，这叫不可结合（Non-associative）：a < b < c 会报错，要自己加括号。'),
      example: T('-2 ** 2\nprefix - 写在 right ** 上面（更松）：-(2 ** 2) = −4\nprefix - 写在 right ** 下面（更紧）：(-2) ** 2 = 4'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('C 的 & 比 == 松'), body: T('“C 的坑”里，6 & 4 == 4 是 6 & (4 == 4)，得 0；想写的多半是 (6 & 4) == 4，得 1。GCC 打开 -Wall 会提醒加括号。Go 把 & 放到和 * 同一级，6&4 == 4 就是 true。在表里把 & 移到 * 那一行，树马上就变。') },
    { title: T('真实的编译器各写各的'), body: T('Go 的二元运算符只有 5 级，一个带最低优先级的函数加一张表就写完了。Clang 的 ParseRHSOfBinaryExpression 也带这个参数，不过它先读一个运算数，再多看一个运算符，后面的更紧才递归，调用更少；赋值和条件运算按右结合处理。V8 里只有 ** 是右结合的二元运算符。CPython 走另一条路：python.gram 里仍然一级一条规则，由工具生成解析器。') },
    { title: T('-2 ** 2 在各种语言里不一样'), body: T('Python 得 −4。JavaScript 不许这样写，V8 报语法错误，要求用括号说明先算哪个。优先级是语言的约定，没有对错；设计语言时遇到大家容易看错的组合，直接不许写也是一种办法，nonassoc 就是干这个的。') },
    { title: T('怎样知道这些树是对的'), body: T('本页不拿一个解析器检查另一个：每棵树都从定义出发核对，读法不多时还把全部读法列出来，确认符合表的只有这一棵。写这一页时还和真的解析器对照过：按 Go 的表生成的 6000 个随机表达式，和 go/parser 的树全部相同；按 Python 的表生成的 6000 个里，Python 的 ast 收下 5367 个，树也全部相同；90 份随机的表交给 Bison 生成解析器，3750 个输入的树和报错位置都一样。') },
  ],
  misconception: T('“优先级高的先算”不准确：优先级只决定语法树的形状，运算数按什么顺序求值是另一条规定。a() + b() * c() 里，Java 仍然先调用 a()。另一个误解是“右结合就要从右往左读”：这里每一种做法都从左往右读 Token，右结合只是让同级的运算符先等着右边。还有人以为给有歧义的文法加上声明，文法就没有歧义了：文法照样有歧义，声明只是规定每次遇到冲突选哪一个。'),
  limit: T('运算符表最多 20 级、32 个运算符，表达式最多 60 个 Token。没有条件运算 ? :、函数调用和下标，它们要认一对符号，Pratt 的办法可以当成特殊的后缀来处理，本页没有做。同一级里不能既有左结合又有右结合；跟在运算数后面的同一个运算符，只能有一种读法。值按整数计算，只认常见的运算符，除法向 0 取整，比较得 1 或者 0；有名字或者不认识的运算符，就不算值。函数调用只数解析函数，不代表真实的速度。冲突按 SLR(1) 表来数，Bison 默认用 LALR(1)，数目可能更少。'),
  challenge: T('选“负号和乘方 · -2 ** 2”，把 prefix - 这一行移到 right ** 下面。树和值各变成什么？'),
  answer: T('变成 (-2) ** 2，值从 −4 变成 4。原来 - 是第 3 级，右绑定力是 6；** 是第 4 级，左绑定力是 8。8 不小于 6，读负号的运算数时把 ** 也收了进去，得到 -(2 ** 2)。移动以后 - 是第 4 级，右绑定力是 8；** 是第 3 级，左绑定力是 6，6 比 8 小，2 先归负号。'),
  quiz: { question: T('parse(min) 收下一个左结合的运算符以后，右边该用它的右绑定力去读。如果错用了左绑定力，会怎样？'),
    options: [T('10 - 3 - 2 变成 10 - (3 - 2)'), T('1 + 2 * 3 变成 (1 + 2) * 3'), T('解析停不下来')], correct: 0,
    explain: T('左结合的运算符，左绑定力是 2k − 1，右绑定力是 2k。右边用 2k − 1 去读，后面同级的运算符左绑定力正好也是 2k − 1，不小于它，于是被右边收走，左结合变成了右结合。不同级的比较不受影响，所以乘法还是先算；每收一个运算符都读掉一个 Token，解析照样会停。') },
};

const C_LEVELS = 'left ||\nleft &&\nleft |\nleft ^\nleft &\nleft == !=\nleft < <= > >=\nleft << >>\nleft + -\nleft * / %\nprefix - ~ !';
export const precedencePresets = [
  { id: 'prec-intro', label: T('四则运算 · 五种读法选一种'),
    code: 'left + -\nleft * /\n%%\n1 + 2 * 3 - 4',
    prediction: T('读到 - 的时候，2 * 3 和 1 + … 哪个先合成？故意写错的一版会得到哪棵树？') },
  { id: 'prec-assoc', label: T('左结合与右结合 · 减号和乘方'),
    code: 'left + -\nleft * /\nright **\n%%\n10 - 3 - 2 ** 3 ** 2',
    prediction: T('减号左结合，乘方右结合。3 归左边的 - 还是右边的 -？后面那个 3 呢？') },
  { id: 'prec-unary', label: T('负号和乘方 · -2 ** 2'),
    code: 'left + -\nleft * /\nprefix -\nright **\n%%\n-2 ** 2',
    prediction: T('表照 Python 写：负号比 ** 松。结果是 4 还是 −4？') },
  { id: 'prec-operand', label: T('松的前缀站在运算数的位置上'),
    code: 'left + -\nleft * /\nprefix -\nright **\n%%\nx ** -y * z',
    prediction: T('负号比 ** 松，却写在 ** 的右边。哪一种做法不收这段输入？') },
  { id: 'prec-c', label: T('C 的坑 · 6 & 4 == 4'),
    code: `${C_LEVELS}\n%%\n6 & 4 == 4`,
    prediction: T('在 C 里，这个式子是 1 还是 0？把 & 移到 * 那一行，也就是 Go 的放法，又是多少？') },
  { id: 'prec-single', label: T('C 的十二级 · 只有一个 a'),
    code: `right =\n${C_LEVELS}\n%%\na`,
    prediction: T('表达式只有一个名字。一级一个函数要调用几次？用绑定力呢？') },
  { id: 'prec-nonassoc', label: T('不许连着用 · a < b + 1 < c'),
    code: 'nonassoc < <= == !=\nleft + -\n%%\na < b + 1 < c',
    prediction: T('比较写成 nonassoc。会停在哪个 Token？把第一个比较加上括号呢？') },
  { id: 'prec-words', label: T('用单词当运算符 · or、not、and'),
    code: 'left or\nleft and\nprefix not\nnonassoc = <\nleft + -\n%%\na or not b = 1 and c',
    prediction: T('not 比 = 松、比 and 紧。它管到哪里为止？') },
  { id: 'prec-java', label: T('原书第 9 讲的一课一思 · a > b * 2 + 3'),
    code: 'nonassoc < <= > >=\nleft + -\nleft * /\n%%\na > b * 2 + 3',
    prediction: T('看两个栈的做法：读到 + 的时候，运算数栈和运算符栈里各有什么？哪两个先合成？') },
];
