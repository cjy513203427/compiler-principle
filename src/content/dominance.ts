import type { Lesson } from './lessons';
import { T } from '../i18n';

export const DOMINANCE_REFERENCE =
  'https://courses.cs.cornell.edu/courses/cs4120/2026sp/notes/reachdef/index.html';
export const LOOP_REFERENCE = 'https://llvm.org/docs/LoopTerminology.html';
export const dominanceLesson: Lesson = {
  id: 'dominance',
  number: '09',
  title: T('支配关系'),
  english: 'Dominance & loops',
  question: T('到达这个基本块，哪些地方一定经过？'),
  intro: T(
    '从入口走到某个块，有些块不管走哪条路都会经过，叫必经块。逐轮求出每个块的必经块，再看它们组成的支配树、图里的循环和支配边界。试着找一条绕开某个块的路径，检验它是不是真的必经。',
  ),
  chapter: '06',
  minutes: 20,
  icon: '⋔',
  color: 'green',
  walkthrough: [
    {
      title: T('换一个问题：到这里之前，哪些块一定经过？'),
      body: T(
        '数据流分析问的是“值是什么”。这一页问的是控制流图本身的结构：从程序入口走到某个块，不管走哪条路，哪些块是必经之地？就像进城的每条路都要过同一座桥，这座桥就是必经之处。后面的实验会反复用到这种关系：实验 13 靠它找出不同路径上的值在哪里汇合，实验 19 靠它判断一段计算能不能挪到循环外面。',
      ),
    },
    {
      title: T('支配：每条路都经过'),
      body: T(
        '如果从入口到 B 的每一条路径都经过 A，就说 A 支配（Dominate）B。入口支配所有块，每个块也支配它自己。在 if / else 的菱形里，汇合块 B3 只被入口 B0 和它自己支配：真分支 B1 不支配 B3，因为走 B2 那条路可以绕开它。',
      ),
      example: T('B0 → B1 → B3\nB0 → B2 → B3\n\nB3 的支配者：{ B0, B3 }\nB1 不支配 B3：B0 → B2 → B3 绕开了 B1'),
      exampleLanguage: 'text',
    },
    {
      title: T('怎么算：取所有前驱的交集'),
      body: T(
        '要支配 B，就必须支配 B 的每一个前驱，否则就能从那个前驱绕过来；或者它就是 B 自己。所以 B 的支配集合 = { B } ∪ 所有前驱支配集合的交集。交集是“每个集合里都有的那些块”，∪ 表示把两边合在一起。一开始先假设“所有块都支配它”，再按这个公式一轮轮缩小，直到不再变化。这和实验 08 一样，是在求不动点。',
      ),
      example: T('B1 的支配者：{ B0, B1 }\nB2 的支配者：{ B0, B2 }\nB3 = { B3 } ∪ ({ B0, B1 } ∩ { B0, B2 }) = { B0, B3 }'),
      exampleLanguage: 'text',
    },
    {
      title: T('直接支配者与支配树'),
      body: T(
        '一个块除了自己以外的支配者中，离它最近的那个叫直接支配者（Immediate dominator）。把每个块挂在它的直接支配者下面，就得到一棵支配树（Dominator tree）。直接支配者不一定是图上直接相连的前驱：B3 的前驱是 B1 和 B2，它的直接支配者却是 B0。',
      ),
      example: T('支配树：\nB0\n├─ B1\n├─ B2\n└─ B3\n   └─ Exit'),
      exampleLanguage: 'text',
    },
    {
      title: T('自然循环：回边的终点支配起点'),
      body: T(
        '实验 07 把循环体指回条件的边叫回边。准确的判断是：对边 latch → header，如果 header 支配 latch，它就是回边；header 是循环头，latch 是回到循环头的那个块。从 latch 沿前驱倒着找，到 header 为止，找到的块就是循环成员，它们组成一个自然循环（Natural loop）。循环外唯一通向循环头的块叫 preheader。离开循环时，跳出前所在的循环成员叫 exiting block，跳出后到达的循环外的块叫 exit block。',
      ),
      example: T('int i = 0;\nwhile (i < 3) { i = i + 1; }\nprint(i);\n\nheader：B1（条件）\nlatch：B2（循环体），回边 B2 → B1\n循环成员：{ B1, B2 }\npreheader：B0\nexiting block：B1，条件为假时 B1 → B3\nexit block：B3'),
      exampleLanguage: 'text',
    },
    {
      title: T('支配边界：不同路径的值在哪里相遇'),
      body: T(
        'A 的支配边界（Dominance frontier，DF）是这样一些块：A 支配它的某个前驱，却不严格支配它本身（严格支配是指支配、但不是同一个块）。直观地说，就是 A 的“势力范围”刚好结束、别的路径汇合进来的地方。在菱形里，B1 和 B2 的支配边界都是 B3。如果 value 在 B1 里赋 7、在 B2 里赋 9，B3 就是两个值相遇的位置，需要一个叫 φ 的特殊赋值，按“刚从哪条路来”选出用哪一个。这就是 φ 候选，实验 13 会接着讲。',
      ),
      example: T('DF(B1) = { B3 }\nDF(B2) = { B3 }\nvalue 在 B1、B2 都被赋值 → B3 是 value 的 φ 候选'),
      exampleLanguage: 'text',
    },
  ],
  note: [
    {
      title: T('支配是所有入口路径的共同约束'),
      body: T(
        '如果从入口到 B 的每条 CFG 路径都经过 A，A 就支配 B；每个可达块也支配自身。入口的集合只有自身，其余块从全部可达块开始，用“自身 ∪ 所有可达前驱支配集合的交集”反复收缩。直接支配者是最近的一层必经块，不一定是 CFG 中直接连边的前驱；它们组成支配树。',
      ),
    },
    {
      title: T('循环头必须支配回边的起点'),
      body: T(
        '对边 latch → header，只有 header 支配 latch 时才把它作为自然循环的回边。从 latch 沿前驱反向收集、到 header 停止，可以找到循环成员。同一 header 的回边合并，循环可嵌套；preheader 在循环外且只有一个后继指向 header。循环里那个跳出循环的块（exiting block）与循环外接着执行的块（exit block）要区分，不能把图中画向上方的边都叫自然循环回边。',
      ),
    },
    {
      title: T('支配边界是理解 φ 位置的桥梁'),
      body: T(
        'DF(A) 包含这些块：A 支配它的某个前驱，却不严格支配它本身。循环头可以出现在自己的支配边界中。找一个变量的 φ 候选时，先把给它赋值的块都列进待办清单，逐个取出，把它的支配边界记为候选；新候选本身也算一次赋值，要放回清单继续找，直到清单为空。φ 按进入块时走的是哪条边选出一个值，不是把所有值相加；给每处赋值起新名字、补齐并核对 φ，是实验 13 的工作。本页没有按“之后还会不会被读到”筛掉候选，所以候选可能多余。',
      ),
    },
  ],
  misconception: T(
    '本次执行经过一个块，不代表它支配后面的块。反过来，while 条件本次为 false，也不会让原始 CFG 中的结构循环自动消失。这里保留全部结构边，不使用常量传播删边；一条结构路径也不保证所有条件能同时成立。',
  ),
  limit: T(
    '分析原始 IR 的入口可达 CFG：迭代支配集合、直接支配者、支配边界、自然循环与未裁剪的迭代 φ 候选。最多 200 轮，未收敛不发布后续结论；回放最多保留 240 次块处理，最终集合完整。不是 Lengauer–Tarjan 算法，不枚举所有有向环或不可约区域。本页不改写程序；继续到实验 13「静态单赋值」可观察 φ 裁剪、版本重命名与执行。',
  ),
  challenge: T(
    '选“两条路径的共同必经块”。解释为什么某个分支块不能支配汇合块，并找到绕过它的结构路径。再选嵌套循环，指出两个 header、各自 latch 和循环成员，最后解释循环头为何可能是 φ 候选。',
  ),
  answer: T(
    '分支的另一条路径可以绕过该分支块，因此它不是汇合块的必经点；两条路径共同经过的入口仍支配汇合块。自然循环由“目标支配起点”的边反向收集，内层成员包含在外层循环中。循环头同时接收入口初值与回边更新值，迭代支配边界会将它列为候选；是否保留 φ 仍需后续分析。',
  ),
  quiz: {
    question: T('A 支配 B，最准确的意思是什么？'),
    options: [
      T('这次运行先经过 A 再经过 B'),
      T('从入口到 B 的所有 CFG 路径都经过 A'),
      T('A 到 B 必须有一条直接连边'),
    ],
    correct: 1,
    explain: T('支配关系描述全部入口路径；一次运行和一条直接连边都不足以证明它。'),
  },
};
export const dominancePresets = [
  {
    id: 'dom-diamond',
    label: T('支配 · 两条路径的共同必经块'),
    code: 'bool choose = true;\nint value = 1;\nif (choose) {\n  value = 7;\n} else {\n  value = 9;\n}\nprint(value);',
    prediction: T('把 choose 改为 false，实际输出会改变。原始 CFG 的支配集合也会改变吗？'),
  },
  {
    id: 'dom-loop',
    label: T('支配 · 循环头与回边'),
    code: 'int i = 0;\nint total = 0;\nwhile (i < 4) {\n  total = total + i;\n  i = i + 1;\n}\nprint(total);',
    prediction: T(
      '循环体到循环头的边，为什么能被认定为自然循环回边？初始 i 和回边更新的 i 在哪里汇合？',
    ),
  },
  {
    id: 'dom-nested',
    label: T('支配 · 嵌套循环的成员'),
    code: 'int outer = 0;\nint total = 0;\nwhile (outer < 2) {\n  int inner = 0;\n  while (inner < 3) {\n    total = total + 1;\n    inner = inner + 1;\n  }\n  outer = outer + 1;\n}\nprint(total);',
    prediction: T('两个循环的成员是否重叠？内层循环的退出块，会不会仍在外层循环里？'),
  },
  {
    id: 'dom-sequential',
    label: T('支配 · 两个并列循环'),
    code: 'int left = 0;\nwhile (left < 2) {\n  left = left + 1;\n}\nint right = 0;\nwhile (right < 3) {\n  right = right + 1;\n}\nprint(left + right);',
    prediction: T('同样有两个 while，这次是嵌套还是两个独立循环？'),
  },
  {
    id: 'dom-zero',
    label: T('支配 · 本次零轮仍有结构循环'),
    code: 'int i = 0;\nwhile (false) {\n  i = i + 1;\n}\nprint(i);',
    prediction: T('VM 一次也不进入循环体，原始 CFG 中的自然循环应该消失吗？请与常量传播的结果区分。'),
  },
];
