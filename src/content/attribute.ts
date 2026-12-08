import type { Lesson } from './lessons';
import { T } from '../i18n';

export const attributeLesson: Lesson = {
  id: 'attribute',
  number: '24',
  title: T('属性计算与语法制导翻译'),
  english: 'Attribute grammars · syntax-directed translation',
  question: T('类型和值，能不能照着文法一条条算出来？'),
  intro: T(
    '实验 03 推类型时，有的节点从孩子算上来，有的从兄弟那里拿。原书把这种记在节点上的信息叫属性，把计算规则写在文法旁边。这里在实验 12 建出的树上把每个属性真正算出来，再比较三种计算顺序：按依赖图、一遍深度优先、边规约边算。',
  ),
  chapter: '04',
  minutes: 24,
  icon: '⇅',
  color: 'purple',
  walkthrough: [
    {
      title: T('先回到实验 03：类型是一个个推出来的'),
      body: T(
        '实验 03 对 int b = a + 3 做类型检查时，先知道 3 是 int，再从符号表查到 a 也是 int，于是 a + 3 是 int，最后和声明的 int 比较。推的过程中，每个节点都多了一条信息：它的类型。原书把这种记在语法树节点上的信息叫属性（Attribute）。类型是属性，值也是属性。语义分析的很多工作，就是把每个节点的属性算出来，再检查它们合不合规则。',
      ),
    },
    {
      title: T('从孩子往上算：综合属性'),
      body: T(
        'a + 3 的类型由两个孩子 a 和 3 的类型决定；2 + 3 * 5 的值，也是先算出 3 * 5，再和 2 相加。只用孩子的属性就能算出来的属性，叫综合属性（Synthesized attribute），原书叫 S 属性。算的顺序和实验 04 的后序遍历一样：孩子都算好了，才轮到自己。',
      ),
      example: T('2 + 3 * 5\n\nNum「3」.value = 3   Num「5」.value = 5\nmul「3 * 5」.value = 3 * 5 = 15\nadd「2 + 3 * 5」.value = 2 + 15 = 17'),
      exampleLanguage: 'text',
    },
    {
      title: T('从父节点和兄弟那里拿：继承属性'),
      body: T(
        'int b = a + 3 里的 b 是树叶，没有孩子，它的类型从哪来？来自它左边的兄弟 int：声明的意思就是“b 的类型是前面写的那个类型”。从父节点或兄弟节点得到的属性，叫继承属性（Inherited attribute），原书叫 I 属性。一次声明 int a, b, c 时，类型要从 int 经过父节点一路传给每个名字。',
      ),
      example: T(
        'int a , b , c ;\n\ntype.t = \'int\'        从 int 这个词得来（综合）\nlist.type = type.t     从左边的兄弟拿（继承）\nId.type = list.type    从父节点拿（继承）',
      ),
      exampleLanguage: 'text',
    },
    {
      title: T('把属性写在树上：带标注的语法树'),
      body: T(
        '每个节点的属性都算出来以后，把它们写在节点旁边，就是带标注的语法树（Annotated tree，也叫 Decorated tree）。树还是那棵树，只是多了类型、值这些语义信息，后面的阶段直接取用。原书标注的是抽象语法树；本实验的树来自实验 12 的移进与规约，是完整的解析树：括号、分号这样的终结符也在树上，每个终结符还自带一个属性 str，就是它在源码里的原文。',
      ),
    },
    {
      title: T('把规则写在产生式旁边：属性文法'),
      body: T(
        '属性怎么算，跟着文法写：每条产生式后面用 [ ] 写几条规则，说明这条产生式里各个符号的属性怎么算。带这样规则的文法叫属性文法（Attribute grammar）。同一个符号在一条产生式里出现两次时，从左往右编号：add1 是左边的 add，add2 是右边那个。赋值给产生式左边符号的规则算的是综合属性，赋值给右边某个符号的算的是继承属性。下面是原书的例子；本实验沿用实验 11、12 的写法，箭头写成 ->，数字写成 Num。',
      ),
      example:
        'add1 → add2 + mul [ add1.value = add2.value + mul.value ]\nadd → mul [ add.value = mul.value ]\nmul1 → mul2 * primary [ mul1.value = mul2.value * primary.value ]\nmul → primary [ mul.value = primary.value ]\nprimary → ( add ) [ primary.value = add.value ]\nprimary → integer [ primary.value = strToInt(integer.str) ]',
      exampleLanguage: 'text',
    },
    {
      title: T('先算谁？画出属性依赖图'),
      body: T(
        '规则只说“怎么算”，没说“先算谁”。把树上的每个属性当成一个点，规则读哪个属性，就从它连一条箭头到算出的属性，得到属性依赖图（Attribute dependency graph）。照着箭头排出先后，让每个属性的输入都排在它前面，这叫拓扑排序（Topological sort）。如果箭头绕成一个圈，比如 a.i 要用 a.s，a.s 又要用 a.i，就排不出先后：这组规则本身有问题。',
      ),
    },
    {
      title: T('边解析边算：语法制导翻译'),
      body: T(
        '不一定要等树建好再算。原书说，可以在解析的同时执行方括号里的规则，龙书把这种做法叫语法制导翻译（Syntax-directed translation, SDT），用来算属性、填符号表、生成中间代码。能不能边解析边算，要看规则从哪个方向拿值。只有综合属性的叫 S 属性文法：LR 每规约一次，孩子都已经在栈里，正好执行这条产生式的规则。继承属性只从父节点和左边的兄弟拿的叫 L 属性文法：递归下降从左往右调用，走进一个孩子之前，左边的都已经走过。规则要从右边的兄弟拿值时，两种都不行，只能先建树，再按依赖图算。',
      ),
    },
    {
      title: T('符号表也可以是一个属性'),
      body: T(
        '回到 int b = a + 3。把“到这里为止声明过哪些名字、各是什么类型”也当成一个属性 env：它从上一条声明传下来（继承属性），每条声明往里加一个名字，再把新的表传给下一条（综合属性）。用到 a 时，在传下来的 env 里查它的类型，查不到就是“用到之前没有声明”。这和实验 03 的符号表做的是同一件事，只是写成了规则；声明之后的下一句才能用这个名字，正是原书说的作用域。',
      ),
      example:
        "decl -> type Id = expr ;\n  [ Id.type = type.t ; expr.env = decl.env ]\n  [ decl.ok = Id.type == expr.t ]\n  [ decl.out = bind(decl.env, Id.str, Id.type) ]\nterm -> Id\n  [ Id.type = lookup(term.env, Id.str) ]",
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('综合属性与继承属性'),
      body: T(
        '规则给产生式左边的符号赋值，算的是综合属性，值从孩子往上走；给右边的某个符号赋值，算的是继承属性，值从父节点或兄弟传过来。终结符的 str 是词法分析给出的原文，不用规则。所有属性算好，就得到带标注的语法树。',
      ),
    },
    {
      title: T('依赖图决定先后'),
      body: T(
        '每个属性是一个点，规则读的属性指向它算出的属性。按拓扑排序依次计算，就不会用到还没算出的值。依赖图里有环时排不出先后，环上的属性都算不出来；某个属性没有规则时，等它的属性也都算不出来。',
      ),
    },
    {
      title: T('边解析边算的条件'),
      body: T(
        'S 属性文法可以在 LR 规约时算完；L 属性文法可以在递归下降时从左往右一遍算完；继承属性要从右边的兄弟或自己的孩子拿值时，只能先建树，再按依赖图算。',
      ),
    },
  ],
  misconception: T(
    '“继承属性就是从父类继承来的属性”是误会。这里的继承和面向对象的类无关，说的是值从语法树上的父节点或兄弟传过来：b 的类型来自左边的 int，就是继承属性。另一个误会是“有继承属性就不能边解析边算”：L 属性文法在递归下降时就能一遍算完。',
  ),
  limit: T(
    '规则写在产生式后面的 [ ] 里，一条产生式最多 8 条、全部最多 60 条；可用整数、单引号字符串、true / false、空符号表 {}，运算 + - * / == != < <= > >= && || ! ? :，以及 strToInt、bind、lookup、has 四个函数。属性一旦算出就不再改变；树上最多 600 个属性。树来自实验 12 的 SLR(1) 解析，有冲突的文法不计算。“规约时”只执行每次规约当场能执行的规则，不演示龙书在 LR 里读取继承属性的技巧（标记非终结符、按栈上位置取值）。“一遍深度优先”在建好的树上模拟递归下降的顺序，不是真的递归下降解析。',
  ),
  challenge: T(
    '用“继承属性：类型从左边的兄弟来”预设，先按依赖图算，再换成“规约时”。说出哪些属性在规约时算不出来、为什么；再换成“一遍深度优先”，结果又如何？',
  ),
  answer: T(
    '规约时，list → Id 最先规约，那时 decl 还没出现，list.type 没有值，Id「a」.type 只能等；等规约 decl 才算出最上面的 list.type，前面的规约已经过去，不会回头再算。所以下面两个 list 的 type 和三个 Id 的 type 都算不出来，而综合属性 n 每次规约都能算出来。一遍深度优先在走进 list 之前已经走过左边的 type，list.type 先算出来，再一路传给每个 Id，结果和依赖图一样：这是 L 属性文法。',
  ),
  quiz: {
    question: T('int a, b 里，b 的类型属于哪种属性？'),
    options: [
      T('综合属性：由 b 的孩子算出来'),
      T('继承属性：从父节点或兄弟那里传过来'),
      T('不需要属性，解析器直接知道'),
    ],
    correct: 1,
    explain: T('b 是树叶，没有孩子。它的类型来自左边写的 int，经过父节点一路传下来，所以是继承属性。'),
  },
};

const bookValue = (missing: boolean) =>
  [
    'add -> add + mul',
    '  [ add1.value = add2.value + mul.value ]',
    'add -> mul [ add.value = mul.value ]',
    'mul -> mul * primary',
    '  [ mul1.value = mul2.value * primary.value ]',
    missing ? 'mul -> primary' : 'mul -> primary [ mul.value = primary.value ]',
    'primary -> ( add ) [ primary.value = add.value ]',
    'primary -> Num',
    '  [ primary.value = strToInt(Num.str) ]',
    '%%',
    '2 + 3 * 5',
  ].join('\n');
const typeGrammar = (input: string) =>
  [
    'prog -> decls',
    '  [ decls.env = {} ; prog.table = decls.out ]',
    'decls -> decls decl',
    '  [ decls2.env = decls1.env ]',
    '  [ decl.env = decls2.out ; decls1.out = decl.out ]',
    'decls -> decl',
    '  [ decl.env = decls.env ; decls.out = decl.out ]',
    'decl -> type Id = expr ;',
    '  [ Id.type = type.t ; expr.env = decl.env ]',
    '  [ decl.ok = Id.type == expr.t ]',
    '  [ decl.out = bind(decl.env, Id.str, Id.type) ]',
    "type -> int [ type.t = 'int' ]",
    "type -> bool [ type.t = 'bool' ]",
    'expr -> expr + term',
    '  [ expr2.env = expr1.env ; term.env = expr1.env ]',
    "  [ expr1.ok = expr2.t == 'int' && term.t == 'int' ]",
    "  [ expr1.t = expr1.ok ? 'int' : 'error' ]",
    'expr -> term',
    "  [ term.env = expr.env ; expr.t = term.t ]",
    "  [ expr.ok = term.t == 'int' ]",
    "term -> Num [ term.t = 'int' ]",
    'term -> Id',
    '  [ Id.type = lookup(term.env, Id.str) ]',
    '  [ term.t = Id.type ]',
    '%%',
    input,
  ].join('\n');

export const attributePresets = [
  {
    id: 'attr-book-value',
    label: T('属性 · 原书的例子：value 是综合属性'),
    code: `${T('# 原书第 04 讲的值计算，只有综合属性')}\n${bookValue(false)}`,
    prediction: T('add「2 + 3 * 5」.value 要等哪几个属性先算出来？按依赖图会先算哪一个？'),
  },
  {
    id: 'attr-postfix',
    label: T('属性 · 语法制导翻译：中缀变后缀'),
    code: `${T('# code 是字符串属性：每次规约拼出一段后缀式')}\n${[
      'add -> add + mul',
      "  [ add1.code = add2.code + ' ' + mul.code + ' +' ]",
      'add -> add - mul',
      "  [ add1.code = add2.code + ' ' + mul.code + ' -' ]",
      'add -> mul [ add.code = mul.code ]',
      'mul -> mul * pri',
      "  [ mul1.code = mul2.code + ' ' + pri.code + ' *' ]",
      'mul -> pri [ mul.code = pri.code ]',
      'pri -> ( add ) [ pri.code = add.code ]',
      'pri -> Num [ pri.code = Num.str ]',
      '%%',
      '(2 + 3) * 5 - 4',
    ].join('\n')}`,
    prediction: T('括号在后缀式里还会出现吗？换成“规约时”，结果会不会变？'),
  },
  {
    id: 'attr-decl',
    label: T('属性 · 继承属性：类型从左边的兄弟来'),
    code: `${T('# 原书的 b：类型来自左边的 int（L 属性文法）')}\n${[
      'decl -> type list ;',
      '  [ list.type = type.t ; decl.n = list.n ]',
      "type -> int [ type.t = 'int' ]",
      "type -> bool [ type.t = 'bool' ]",
      'list -> list , Id',
      '  [ list2.type = list1.type ]',
      '  [ Id.type = list1.type ]',
      '  [ list1.n = list2.n + 1 ]',
      'list -> Id',
      '  [ Id.type = list.type ; list.n = 1 ]',
      '%%',
      'int a , b , c ;',
    ].join('\n')}`,
    prediction: T('Id「c」.type 是从哪里一路传过来的？换成“规约时”，还能算出来吗？'),
  },
  {
    id: 'attr-book-type',
    label: T('属性 · 原书的 int b = a + 3：符号表也是属性'),
    code: `${T('# env 记着声明过的名字：从上一条声明传下来')}\n${typeGrammar('int a = 2 ;\nint b = a + 3 ;')}`,
    prediction: T('第二条声明里的 a 查的是哪一个 env？它和第一条声明的 out 是什么关系？'),
  },
  {
    id: 'attr-type-error',
    label: T('属性 · 类型不符与没声明的名字'),
    code: `${T('# 同一套规则：c 的类型对不上，d 用了没声明的 e')}\n${typeGrammar('int a = 2 ;\nbool c = a + 3 ;\nint d = e ;')}`,
    prediction: T('decl「bool c = a + 3 ;」.ok 会是什么？查不到 e 时，哪些属性跟着算不出来？'),
  },
  {
    id: 'attr-right',
    label: T('属性 · 类型写在后面：不是 L 属性文法'),
    code: `${T('# 像 Pascal 那样先写名字，再写类型')}\n${[
      'decl -> list : type [ list.type = type.t ]',
      "type -> int [ type.t = 'int' ]",
      "type -> bool [ type.t = 'bool' ]",
      'list -> list , Id',
      '  [ list2.type = list1.type ]',
      '  [ Id.type = list1.type ]',
      'list -> Id [ Id.type = list.type ]',
      '%%',
      'a , b : bool',
    ].join('\n')}`,
    prediction: T('一遍深度优先走进 list 时，type 走过了吗？三种顺序里哪种能全部算出来？'),
  },
  {
    id: 'attr-cycle',
    label: T('属性 · 互相等待：依赖图里有环'),
    code: `${T('# a.i 要用 a.s，a.s 又要用 a.i')}\n${[
      's -> a [ a.i = a.s ; s.v = a.s ]',
      'a -> Num [ a.s = a.i + strToInt(Num.str) ]',
      '%%',
      '7',
    ].join('\n')}`,
    prediction: T('拓扑排序会卡在哪里？s.v 为什么也算不出来？'),
  },
  {
    id: 'attr-missing',
    label: T('属性 · 少写一条规则'),
    code: `${T('# mul -> primary 忘了写 mul.value 的规则')}\n${bookValue(true)}`,
    prediction: T('哪些节点的 value 会缺？2 + 3 * 5 里还有哪部分能算出来？'),
  },
];
