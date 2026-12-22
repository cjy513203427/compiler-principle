import type { Lesson } from './lessons';
import { T } from '../i18n';

export const LALR_REFERENCE = 'https://en.wikipedia.org/wiki/LALR_parser';
export const CANONICAL_LR_REFERENCE = 'https://en.wikipedia.org/wiki/Canonical_LR_parser';
export const BISON_DEFAULT_REDUCTIONS_REFERENCE =
  'https://www.gnu.org/software/bison/manual/html_node/Default-Reductions.html';

export const lalrLesson: Lesson = {
  id: 'lalr',
  number: '36',
  title: T('LR(1) 与 LALR(1)'),
  english: 'LR(1) and LALR(1) parsing',
  question: T('规约前多问一句“这里后面能跟什么”，能消掉多少冲突？又要多出多少状态？'),
  intro: T(
    '实验 12 的 SLR(1) 只要下一个 Token 在 FOLLOW 集合里就规约。FOLLOW 算的是整个文法里能跟在这个名字后面的 Token，不管现在读到了哪里，所以有些没有歧义的文法也会出冲突。原书说 LR(k) 会预读 k 个 Token，示例用的是 LR(1)。这一页把“后面能跟什么”写进每个项目，构造规范 LR(1) 的状态，再把只差这一点的状态合并成 LALR(1)，对同一个文法和输入并排比较三张表的状态数、冲突和解析过程。',
  ),
  chapter: '03',
  minutes: 26,
  icon: '⇈',
  color: 'orange',
  walkthrough: [
    {
      title: T('回到实验 12：FOLLOW 集合太粗'),
      body: T(
        'SLR(1) 在点走到末尾时，只要下一个 Token 在这个名字的 FOLLOW 集合里就规约。FOLLOW 是整个文法里“这个名字后面可能跟什么”，不管现在处在哪个位置。看赋值语句的文法 S -> L = R | R、L -> * R | Id、R -> L：读完一个 L、下一个是 = 时，状态 2 里有 S → L · = R，可以移进 =；也有 R → L ·，而 = 在 FOLLOW(R) 里（* p = q 里，* 后面的 p 就是一个 R，后面跟着 =），于是也想规约。这个文法没有歧义，SLR(1) 却在这里冲突了。',
      ),
      example: T('状态 2：S → L · = R     遇到 = 就移进\n        R → L ·         FOLLOW(R) = { $, = }，遇到 = 也想规约'),
      exampleLanguage: 'text',
    },
    {
      title: T('把“后面能跟什么”写进项目：向前看'),
      body: T(
        '在状态 2 里按 R → L 规约，得到的 R 就是整条语句（S -> R），后面只能是输入结束 $，不可能是 =。所以给每个项目多记一个集合：如果在这里规约，下一个 Token 必须是其中之一。这个集合叫向前看（Lookahead），带向前看的项目叫 LR(1) 项目，写成 [R → L ·, $]。原书说 LR(k) 会预读 k 个 Token，示例用的就是 LR(1)。只在下一个 Token 属于向前看时规约，= 不在 [R → L ·, $] 的向前看里，冲突就没了。',
      ),
      example: T('[S → L · = R, $]   遇到 = 就移进\n[R → L ·, $]       只有遇到 $ 才规约'),
      exampleLanguage: 'text',
    },
    {
      title: T('向前看从哪里来：求闭包时顺便算'),
      body: T(
        '和实验 12 一样，点后面是名字 B 时，要把 B 的产生式加进来。新项目的向前看，是 B 后面剩下部分开头可能出现的 Token，也就是剩下部分的 FIRST 集合；剩下部分能为空，或者 B 已经在末尾时，再带上原项目的向前看。状态 0 里，S → · L = R 让 L 的产生式带上 =，R → · L 让它们带上 $，合起来就是 [L → · * R, = / $]。点往后挪一格时，向前看原样带过去。',
      ),
      example: T(
        '[S′ → · S, $]\n[S → · L = R, $]\n[S → · R, $]\n[L → · * R, = / $]    = 来自 S → · L = R（L 后面是 = R）\n[L → · Id, = / $]     $ 来自 R → · L（L 后面什么也没有）\n[R → · L, $]',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('规范 LR(1)：向前看不同，就是不同的状态'),
      body: T(
        '从 [S′ → · S, $] 出发，按这个办法一个状态一个状态地求下去，得到的就是规范 LR(1)（Canonical LR(1)）的状态。两个状态的项目一样、只是向前看不同，也算两个状态。赋值语句的文法在实验 12 里是 10 个状态，这里是 14 个；原书的表达式文法从 13 个变成 23 个。每个规约只填在自己的向前看上，判断最准，代价是状态多、表大。文法越大，差得越多，这正是规范 LR(1) 被认为太占内存的原因。',
      ),
    },
    {
      title: T('LALR(1)：把只差向前看的状态合起来'),
      body: T(
        '去掉向前看以后，规范 LR(1) 的每个状态都是实验 12 的某个 LR(0) 状态。把对应同一个 LR(0) 状态的几个 LR(1) 状态合成一个，向前看取并集，就得到 LALR(1)（Look-Ahead LR）。它的状态数和转移都和 LR(0) 一样，只是规约改看合并后的向前看。赋值语句的 14 个状态合成 10 个；状态 2 只对应一个 LR(1) 状态，[R → L ·, $] 没有被合并改变，冲突仍然不会出现。LALR 由 DeRemer 在 1969 年的博士论文里提出，LR 则是 Knuth 在 1965 年提出的。',
      ),
      example: T('LR(1) 状态 8：[R → L ·, = / $]     读完 * 后再读 L\nLR(1) 状态 10：[R → L ·, $]        读完 L = 后再读 L\n合并成 LALR 状态 8：[R → L ·, = / $]'),
      exampleLanguage: 'text',
    },
    {
      title: T('合并的代价：多出规约/规约冲突'),
      body: T(
        '合并只把向前看取并集，可能让两个规约撞到同一个 Token 上。看 S -> a E c | a F d | b F c | b E d、E -> e、F -> e：读完 a e 时，E → e · 的向前看是 c、F → e · 的是 d；读完 b e 时正好反过来。两个状态去掉向前看后相同，合并后两个规约的向前看都是 { c, d }，遇到 c 不知道该规约成 E 还是 F。这个文法是 LR(1) 的，却不是 LALR(1) 的。不过合并不会多出移进/规约冲突：移进只看点后面的符号，合并前的每个状态都有同样的移进；如果合并后某个规约撞上了移进，那么合并前就有一个状态已经撞上了。',
      ),
      example: T('读完 a e：[E → e ·, c]     [F → e ·, d]\n读完 b e：[E → e ·, d]     [F → e ·, c]\n合并以后：[E → e ·, c / d] [F → e ·, c / d]   遇到 c 或 d 都有两条可以规约'),
      exampleLanguage: 'text',
    },
    {
      title: T('报错时：可能多规约几步，但不多读一个 Token'),
      body: T(
        '输入有错时，三张表在同一个 Token 处发现错误。它们只移进还能接着拼下去的 Token：栈里的符号串始终是可行前缀（Viable prefix），也就是最右推导某一行的开头部分，并且不越过那一行下一次要规约的那一段。区别在报错之前：合并后的向前看和 FOLLOW 集合把别处的 Token 也算了进来，所以 LALR(1) 和 SLR(1) 可能先做几次规约，才发现走不下去。原书的表达式文法读 2 * 3 ) 时，LR(1) 移进 3 以后马上报错；SLR(1) 和 LALR(1) 先把 3 规约成 pri、把 mul * pri 规约成 mul、再规约成 add，多做 3 次规约，才在同一个 ) 处报错。GNU Bison 的手册也提到，状态合并会推迟发现语法错误。',
      ),
      example: T('移进 3 之后，下一个是 )\nLR(1)      状态 5：[pri → Num ·, + / * / $]，) 不在里面，报错\nLALR(1)    状态 5：[pri → Num ·, + / * / ) / $]，先规约\n           → mul → add，到状态 2 只能是 + 或 $，报错'),
      exampleLanguage: 'text',
    },
    {
      title: T('三张表怎么选'),
      body: T(
        '三张表都只预读 1 个 Token，区别只在规约时看哪个集合：SLR(1) 看 FOLLOW，LALR(1) 看合并后的向前看，LR(1) 看各自的向前看。能处理的文法一个比一个多，状态数却是 SLR(1) 和 LALR(1) 一样少。所以 LALR(1) 常被当作折中：状态和 LR(0) 一样多，又能处理许多 SLR(1) 处理不了的文法。有歧义的文法，比如 e -> e + e，三张表都有冲突：多看一个 Token 也分不出该拼成哪棵树，只能改写文法，或者给运算符规定优先级和结合性，实验 57 就用后一种办法。',
      ),
    },
  ],
  note: [
    {
      title: T('三张表只差在规约'),
      body: T(
        'SLR(1) 和 LALR(1) 用同一组 LR(0) 状态，移进和 GOTO 完全一样；LR(1) 的状态更多，但去掉向前看后也落在这些状态上。规约填在哪些 Token 上：SLR(1) 是 FOLLOW(左边)，LALR(1) 是合并后的向前看，LR(1) 是各自的向前看。同一个项目的向前看，LR(1) 的包含在 LALR(1) 的里，LALR(1) 的又包含在 FOLLOW 里。',
      ),
    },
    {
      title: T('向前看的计算'),
      body: T(
        '[A → α · B β, a] 在闭包里加入 [B → · γ, b]，b 取 FIRST(β)；β 能为空时，b 还要取 a。读入 X 时，点后面是 X 的项目一起往后挪一格，向前看不变。合并成 LALR(1) 时，同一个 LR(0) 状态里的同一个项目，向前看取并集。',
      ),
    },
    {
      title: T('冲突会不会传下去'),
      body: T(
        'LR(1) 表有冲突的地方，LALR(1) 表一定也有；LALR(1) 表有冲突的地方，SLR(1) 表一定也有。反过来不成立：SLR(1) 的冲突可能在 LALR(1) 里消失，LALR(1) 多出的冲突只会是合并带来的规约/规约冲突。三张表都没有冲突时，对正确的输入做完全相同的移进和规约。',
      ),
    },
  ],
  misconception: T(
    '“LR(1) 比 SLR(1) 多看一个 Token”不对：三张表都只预读 1 个 Token，区别在规约时拿哪个集合来判断。另一个误解是“LALR(1) 只是把 LR(1) 压小了，能力一样”：合并可能带来规约/规约冲突，有些文法 LR(1) 能处理，LALR(1) 不能；出错时它也可能先多做几次规约。',
  ),
  limit: T(
    '复用实验 11 的文法写法和 FIRST / FOLLOW、实验 12 的 LR(0) 状态与 SLR(1) 表，LALR(1) 的状态编号与实验 12 相同。规范 LR(1) 的状态逐个求闭包得到，LALR(1) 由合并 LR(1) 状态得到；没有实现不经过 LR(1)、直接在 LR(0) 状态上传播向前看的高效算法，也没有 IELR、默认规约、错误恢复和优先级声明。最多 120 个 LR(1) 状态（LR(0) 状态仍最多 80 个）；有冲突的表不解析，其余每张表最多解析 600 步。',
  ),
  challenge: T(
    '用默认预设找到 SLR(1) 表在状态 2 遇到 = 时的冲突，说出 LR(1) 状态 2 里 R → L · 的向前看是什么、为什么不含 =。再选“报错前多规约几步”，说说 LALR(1) 为什么在 ) 前多做了 3 次规约，LR(1) 为什么一次也没做。',
  ),
  answer: T(
    'LR(1) 状态 2 是从状态 0 读入 L 得到的，项目是 [S → L · = R, $] 和 [R → L ·, $]：在这里规约出的 R 就是整条语句，后面只能是 $，所以遇到 = 只能移进，没有冲突。FOLLOW(R) 里的 = 来自 * p = q 中 * 后面的那个 R，和状态 2 无关。“报错前多规约几步”里，LALR 状态 5 由 LR(1) 状态 5 和 12 合成：一个在括号外，向前看是 + * $；一个在括号里，向前看是 + * )。合并后 ) 也在 pri → Num · 的向前看里，于是先规约成 pri、mul、add，到状态 2 才发现只能是 + 或 $。LR(1) 状态 5 的向前看里没有 )，移进 3 之后马上报错。三张表报错的位置都是第 4 个 Token )。',
  ),
  quiz: {
    question: T('把规范 LR(1) 的状态合并成 LALR(1)，可能多出哪种冲突？'),
    options: [T('移进/规约冲突'), T('规约/规约冲突'), T('两种都可能')],
    correct: 1,
    explain: T(
      '移进只看点后面的符号，去掉向前看后相同的几个状态，移进完全一样。如果合并后某个规约撞上了移进，那么向前看里的这个 Token 来自某个合并前的状态，它本来就有同样的移进，冲突早就存在。只有两个规约的向前看在合并后重叠，才是新冲突，比如“合并带来规约/规约冲突”预设里 a e 和 b e 之后的状态。',
    ),
  },
};

const header = `${T('# 和实验 11 一样的写法：左边 -> 右边，候选用 |，ε 表示空')}\n`;
const BOOK_GRAMMAR = 'start -> add\nadd -> add + mul | mul\nmul -> mul * pri | pri\npri -> Num | ( add )';
export const lalrPresets = [
  {
    id: 'lalr-assign',
    label: T('LALR · 赋值语句：SLR 的冲突在这里消失'),
    code: `${header}${T('# * p 表示 p 指向的值，可以写在等号左边')}\nS -> L = R | R\nL -> * R | Id\nR -> L\n%%\n* p = q`,
    prediction: T('读完 L、下一个是 = 时，SLR(1) 为什么既想移进又想规约？LR(1) 状态 2 里 R → L · 的向前看是什么？'),
  },
  {
    id: 'lalr-book',
    label: T('LALR · 原书的例子：状态数对比'),
    code: `${header}${BOOK_GRAMMAR}\n%%\n2 + 3 * 5`,
    prediction: T('三张表都没有冲突。LR(1) 比 LALR(1) 多出多少个状态？解析时哪一步不一样？'),
  },
  {
    id: 'lalr-error',
    label: T('LALR · 报错前多规约几步'),
    code: `${header}${T('# 多了一个右括号')}\n${BOOK_GRAMMAR}\n%%\n2 * 3 )`,
    prediction: T('读到 ) 时三张表都会报错吗？报错之前，谁会先做几次规约？'),
  },
  {
    id: 'lalr-merge',
    label: T('LALR · 合并带来规约/规约冲突'),
    code: `${header}${T('# 读完 a e 和 b e 以后，两个状态只差向前看')}\nS -> a E c | a F d | b F c | b E d\nE -> e\nF -> e\n%%\na e c`,
    prediction: T('a e 和 b e 之后的 LR(1) 状态只差向前看。合并以后遇到 c，该规约成 E 还是 F？'),
  },
  {
    id: 'lalr-precise',
    label: T('LALR · 不用合并，也比 SLR 准'),
    code: `${header}${T('# A 后面可能是 a 也可能是 c，但不是每个位置都可能')}\nS -> A a | b A c | d c | b d a\nA -> d\n%%\nb d c`,
    prediction: T('这里 LR(1) 和 LALR(1) 的状态一样多。SLR(1) 的两处冲突从哪里来？'),
  },
  {
    id: 'lalr-ambiguous',
    label: T('LALR · 有歧义的文法：多看也没用'),
    code: `${header}${T('# 2 + 3 + 4 能拼成两种树')}\ne -> e + e | Num\n%%\n2 + 3 + 4`,
    prediction: T('栈里是 e + e、下一个是 + 时，LR(1) 的向前看能分出该移进还是该规约吗？'),
  },
];
