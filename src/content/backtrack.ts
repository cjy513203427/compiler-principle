import type { Lesson } from './lessons';
import { T } from '../i18n';

export const RECURSIVE_DESCENT_REFERENCE = 'https://en.wikipedia.org/wiki/Recursive_descent_parser';
export const LEFT_FACTORING_REFERENCE = 'https://en.wikipedia.org/wiki/LL_parser#Left_factoring';
export const PEG_REFERENCE = 'https://en.wikipedia.org/wiki/Parsing_expression_grammar';

export const backtrackLesson: Lesson = {
  id: 'backtrack',
  number: '40',
  title: T('回溯与左公因子'),
  english: 'Backtracking and left factoring',
  question: T('挨个试写法的解析器，到底白做了多少事？'),
  intro: T(
    '原书第 03 讲在讲递归下降时说，一个名字有几种写法，就一种种试，失败了就回退回来换另一种，这叫回溯；它的第二个缺点是浪费，办法是预读一个 Token 来选写法。实验 11 直接讲了预读用的 FIRST 集合和 FOLLOW 集合，这一页回头让回溯真的跑起来：同一份文法和输入交给三种做法，完整回溯、选中就不回头，以及提取左公因子以后的 LL(1)，数一数各试了多少种写法、白读了多少个 Token，再对照解析树和报错位置。',
  ),
  chapter: '03',
  minutes: 22,
  icon: '↶',
  color: 'purple',
  walkthrough: [
    {
      title: T('回到实验 11：挨个试'),
      body: T(
        '实验 11 提过最笨的办法：一个名字有几种写法，就按写的顺序一种种试，走不通就退回来换下一种，这就是实验 10 讲过的回溯。原书第 03 讲解析变量声明时正是这样做的：先试初始化部分 = exp，没认出来，就回溯，当作没有初始化部分，也就是 ε。这一页让程序真的这样解析，把每一次尝试、对上和退回都记下来。',
      ),
      example: T('init -> = exp | ε\nInt b ;\n      ↑ 要 = 却读到 ;：退回去，改试 init -> ε'),
    },
    {
      title: T('完整回溯：退回最近的岔路'),
      body: T(
        '每试一种写法，就像走进一条岔路。有时一种写法认完了，后面却走不通，比如开始符号认完了，输入还没读完。这时要回到最近的岔路：先看刚认完的名字还有没有别的认法，没有就试它的下一种写法，再不行就接着往回退。这样能把每一种认法都找一遍，所以只要输入符合文法、文法又不是左递归的，最后一定能解析成功，只是可能要试很多次。',
      ),
    },
    {
      title: T('选中就不回头：有序选择'),
      body: T(
        '很多手写的回溯解析器更省事：按顺序试写法，第一种认得出来的就定下来，后面走不通也不回来改。这叫有序选择（Ordered choice），PEG（解析表达式文法）就是这样规定的。它试得少，可写法的顺序会改变结果，还可能把合法的输入判成错误：type -> Int | Int [ ] 遇到 Int [ ] xs 时，Int 先认出来就定下了，接着要 Id 却读到 [，整个声明失败；完整回溯会回来改用 Int [ ]。',
      ),
      example: T('type -> Int | Int [ ]\nInt [ ] xs ;\n    ↑ type 已经定为 Int，这里要 Id'),
    },
    {
      title: T('白做的事从哪来：几种写法开头相同'),
      body: T(
        '原书为了避开左递归，把加法写成 add -> mul + add。可 add 的两种写法都以 mul 开头：先试 mul + add，认完一整个 mul 才发现后面不是 +，只好退回来改试 add -> mul，把同一个 mul 从头再认一遍。mul 的两种写法也都以 pri 开头。所以括号每多套一层，里面的内容就要多认好几遍：“右递归的表达式”预设 ( ( ( 1 ) ) ) + 2 要试 607 种写法，每多套一层大约变成 4 倍。',
      ),
      example: T('add -> mul + add | mul\n先试 mul + add：认完 mul，下一个不是 +\n再试 mul：同一个 mul 从头再认一遍'),
    },
    {
      title: T('提取左公因子'),
      body: T(
        "既然几种写法开头相同，就把相同的开头提出来只认一次，各自剩下的部分交给一个新名字，这叫提取左公因子（Left factoring）。程序的做法是：在一个名字的写法里，找出以同一个符号开头的几种，取它们最长的共同开头，换成“共同开头 + 新名字”；新名字的写法就是各自剩下的部分，剩下的是空的就写 ε。新名字的写法里也可能还有共同开头，所以一直做到没有为止。新名字在原名字后面加撇号，如 add'。",
      ),
      example: T("add -> mul + add | mul\n⇓ 提出 mul\nadd  -> mul add'\nadd' -> + add | ε"),
    },
    {
      title: T('提取以后只看一个 Token'),
      body: T(
        "提取以后，add' 的两种写法一个以 + 开头，一个是 ε。用实验 11 的 FIRST 集合和 FOLLOW 集合一查就知道选哪个：下一个 Token 是 + 就选第一种，是 ) 或 $ 就选 ε。分析表每格最多一条产生式、没有冲突时，就能用实验 11 的表驱动解析，一个 Token 也不用退回。解析出的树里多了 add' 这样的新名字；把它的孩子接回它在父节点里的位置，就得到原文法的树，和完整回溯找到的完全一样。",
      ),
      example: T('( ( ( 1 ) ) ) + 2\n完整回溯：试 607 种写法，比较 519 次 Token\n提取以后的 LL(1)：展开 25 次，比较 9 次 Token'),
    },
    {
      title: T('提取左公因子不是万能的'),
      body: T(
        "有三种情况它帮不上忙。左递归：add -> add + mul 和 add -> mul 开头不同，没有可提的，回溯一开始就会无限往下钻，要先用实验 11 的办法改写。共同开头藏在名字后面：stmt -> assign | call 两种写法开头是两个不同的名字，可这两个名字都以 Id 开头，要先把名字换成它的写法才能提取。悬空的 else：两种 if 写法提取以后，stmt' -> ε | Else stmt 在 Else 这一列仍有两条，因为 Else 也可能跟在整个 stmt 后面，只看一个 Token 定不下 Else 归哪个 If；完整回溯找到哪一种认法，取决于写法的顺序，照预设的顺序，Else 归了最近的 If。",
      ),
    },
    {
      title: T('输入有错时：回溯说不清错在哪'),
      body: T(
        '回溯每次失败，只说明“这条路走不通”。要把所有可能都试完，才知道输入真的不符合文法，可那时已经退回到了开头。所以本页记下最远失败位置（Farthest failure）：所有失败里读得最远的那一次，在第几个 Token，那里要的是什么。LL(1) 不用退回，读到第一个接不上的 Token 就当场报错；文法提取以后是 LL(1) 时，两者报的是同一个位置。',
      ),
      example: T('stmt -> Id = exp ; | Id ( ) ; | Print exp ;\nx = ( 1 ;\n        ↑ 最远的失败：这里要 )，读到的是 ;'),
    },
  ],
  note: [
    {
      title: T('完整回溯怎样找下一种认法'),
      body: T(
        '每个名字按写法的顺序，一种接一种地给出它所有的认法，每种认法用掉的 Token 个数可能不同。后面的符号失败时，回到最近一个还能给出别的认法的名字。开始符号认完了而输入还有剩余，也算失败。从同一个位置再次进入同一个名字、中间一个 Token 也没读，就是左递归，本页在这里停止，不然会无限地钻下去。',
      ),
    },
    {
      title: T('次数怎么数'),
      body: T(
        '两种回溯做法里，每试一种写法记 1 次，每拿一个终结符和下一个 Token 比较记 1 次，合计超过 20000 次就停止。对上了、读入了，最后却不在解析树里的，记作白读。LL(1) 每展开一次记 1 次，展开时看下一个 Token 查表，算在展开里；比较 Token 只数栈顶是终结符的那几次。',
      ),
    },
    {
      title: T('新名字怎样接回去'),
      body: T(
        '提取出的新名字只会出现在写法的最后。解析树里遇到它，就把它的孩子放到它原来的位置；它选了 ε 时什么也不放。从下往上这样做，直到树里没有新名字，得到的就是原文法的解析树。本页用这棵树和完整回溯的树逐个节点对照。',
      ),
    },
  ],
  misconception: T(
    '“回溯能解析任何文法”不对：左递归的文法会让它无限往下钻；就算能停下来，也可能要试的次数随输入长度成倍增长。另一个误解是“选中就不回头只是更快的完整回溯”：它不会回来改已经认出的写法，可能把合法的输入判成错误，调换写法的顺序也会改变结果。',
  ),
  limit: T(
    '纯 BNF 产生式，写法和限制同实验 11（最多 16 个非终结符、40 个候选，输入 60 个 Token）。完整回溯按写法的顺序找第一种能读完输入的认法；选中就不回头只保留每个名字第一种认得出的写法；两者都不记住已经算过的结果，不像 packrat 解析器那样用记忆换时间。两种做法各自尝试写法和比较 Token 合计最多 20000 次，回放只记录完整回溯的前 240 步。从同一个位置再次进入同一个名字就按左递归停止。提取左公因子只看写法里直接写出的第一个符号，不把名字换成它的写法，也不消除左递归；提取后仍有冲突时不做表驱动解析。不做错误恢复：三种做法都在第一处错误停下。',
  ),
  challenge: T(
    '用“右递归的表达式”预设：完整回溯试了多少种写法？把输入改成 ( ( ( ( 1 ) ) ) ) + 2 再运行，次数大约变成几倍？提取左公因子以后，LL(1) 又多展开了几次？',
  ),
  answer: T(
    "原来的输入要试 607 种写法；多套一层括号以后是 2399 种，大约 4 倍：add 和 mul 的两种写法都以同一个符号开头，每层括号里的内容要被 add 认两遍，每遍里 mul 又认两遍。LL(1) 从 25 次变成 30 次，只多了这层括号的 5 次展开：pri、add、mul、mul' 和 add' 各一次。",
  ),
  quiz: {
    question: T('type -> Int | Int [ ] 遇到 Int [ ] xs ;，选中就不回头的解析器会怎样？'),
    options: [
      T('先认出 Int 就定下来，接着要 Id 却读到 [，声明解析失败'),
      T('先认出 Int，读到 [ 时自动改用 Int [ ]'),
      T('直接选 Int [ ]，因为它更长'),
    ],
    correct: 0,
    explain: T(
      "有序选择只要第一种写法认得出来就定下来，后面失败也不回来改。完整回溯会回到 type，改用 Int [ ]；提取左公因子以后写成 type -> Int type'，读完 Int 再看下一个 Token：是 [ 就选 type' -> [ ]，否则选 ε。",
    ),
  },
};

const header = `${T('# 产生式写法同实验 11：左边 -> 右边，候选之间用 |，ε 表示空\n# 候选按书写顺序尝试；%% 下面是要解析的输入')}\n`;
export const backtrackPresets = [
  {
    id: 'bt-init',
    label: T('回溯 · 原书的变量声明'),
    code: `${header}${T('# 原书第 03 讲：初始化部分可有可无，没认出来就回溯，匹配 ε')}\ndecls -> varDecl decls | ε\nvarDecl -> Int Id init ;\ninit -> = exp | ε\nexp -> Num | Id | ( exp )\n%%\nInt a = 2 ;\nInt b ;`,
    prediction: T('解析 Int b ; 时，init 先试哪种写法？读到分号以后会退回到哪里？'),
  },
  {
    id: 'bt-right',
    label: T('回溯 · 右递归的表达式'),
    code: `${header}${T('# 原书为避开左递归改成 add -> mul + add；两种写法都以 mul 开头')}\nadd -> mul + add | mul\nmul -> pri * mul | pri\npri -> Num | ( add )\n%%\n( ( ( 1 ) ) ) + 2`,
    prediction: T('每多套一层括号，完整回溯要试的写法大约变成几倍？提取左公因子以后呢？'),
  },
  {
    id: 'bt-stmt',
    label: T('回溯 · 赋值和调用都以 Id 开头'),
    code: `${header}stmts -> stmt stmts | ε\nstmt -> Id = exp ; | Id ( ) ; | Print exp ;\nexp -> Num | Id | ( exp )\n%%\nx = 1 ;\nf ( ) ;\nPrint x ;`,
    prediction: T('解析 f ( ) ; 时，回溯要先失败几次？提取左公因子以后，stmt 会变成什么样？'),
  },
  {
    id: 'bt-commit',
    label: T('回溯 · 选中就不回头会漏掉'),
    code: `${header}${T('# type 的第一种写法 Int 先成功；选中就不回头的做法不会再试 Int [ ]')}\ndecls -> decl decls | ε\ndecl -> type Id ;\ntype -> Int | Int [ ]\n%%\nInt n ;\nInt [ ] xs ;`,
    prediction: T('第二个声明里，type 先认出 Int，接着要 Id 却读到 [。两种回溯的做法分别会怎样？'),
  },
  {
    id: 'bt-else',
    label: T('回溯 · 悬空的 else'),
    code: `${header}${T('# 两种 if 写法开头相同；提取左公因子以后还剩一个冲突')}\nstmt -> If Id Then stmt | If Id Then stmt Else stmt | Print Id\n%%\nIf a Then If b Then Print x Else Print y`,
    prediction: T('完整回溯会把 Else 交给哪个 If？提取左公因子以后，stmt\' 在 Else 这一列为什么有两条？'),
  },
  {
    id: 'bt-left',
    label: T('回溯 · 左递归'),
    code: `${header}${T('# 原书的左递归写法：回溯也会一直往下钻')}\nadd -> add + mul | mul\nmul -> Num | ( add )\n%%\n1 + 2`,
    prediction: T('回溯第一步试 add -> add + mul，接着要做什么？提取左公因子能不能解决？'),
  },
  {
    id: 'bt-indirect',
    label: T('回溯 · 藏在名字后面的共同开头'),
    code: `${header}${T('# assign 和 call 都以 Id 开头，但 stmt 的两种写法开头的符号不同')}\nstmts -> stmt stmts | ε\nstmt -> assign | call\nassign -> Id = Num ;\ncall -> Id ( ) ;\n%%\nx = 1 ;\nf ( ) ;`,
    prediction: T('提取左公因子会改动这个文法吗？分析表里的冲突还在不在？'),
  },
  {
    id: 'bt-error',
    label: T('回溯 · 输入有错'),
    code: `${header}stmts -> stmt stmts | ε\nstmt -> Id = exp ; | Id ( ) ; | Print exp ;\nexp -> Num | Id | ( exp )\n%%\nx = ( 1 ;\nPrint x ;`,
    prediction: T('完整回溯要试完所有可能才知道出错。它会说错在第几个 Token？LL(1) 呢？'),
  },
];
