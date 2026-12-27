import type { Stage } from '../compiler/model';
import { T } from '../i18n';
import { dominanceLesson, dominancePresets } from './dominance';
import { automataLesson } from './automata';
import { grammarLesson } from './grammar';
import { lrLesson } from './lr';
import { ssaLesson, ssaPresets } from './ssa';
import { minimizationLesson } from './minimize';
import { outSsaLesson, outSsaPresets } from './outssa';
import { functionsLesson } from './functions';
import { regallocLesson, regallocPresets } from './regalloc';
import { scheduleLesson, schedulePresets } from './schedule';
import { redundancyLesson, redundancyPresets } from './redundancy';
import { gcLesson } from './gc';
import { ssaOptLesson, ssaOptPresets } from './ssaopt';
import { codegenLesson } from './codegen';
import { interprocLesson } from './interproc';
import { attributeLesson } from './attribute';
import { loopOptLesson, loopOptPresets } from './loopopt';
import { preLesson, prePresets } from './pre';
import { irFormsLesson, irFormsPresets } from './irforms';
import { pdgLesson, pdgPresets } from './pdg';
import { flowOptLesson, flowOptPresets } from './flowopt';
import { tailCallLesson } from './tailcall';
import { machinesLesson, machinePresets } from './machines';
import { activationLesson } from './activation';
import { escapeLesson } from './escape';
import { gengcLesson } from './gengc';
import { lalrLesson } from './lalr';
import { speculateLesson } from './speculate';
import { vectorizeLesson } from './vectorize';
import { boundsLesson } from './bounds';
import { backtrackLesson } from './backtrack';
import { closureLesson } from './closure';
import { typeInferLesson } from './typeinfer';
import { flowCheckLesson } from './flowcheck';
import { refcountLesson } from './refcount';
import { safepointLesson } from './safepoint';
import { devirtLesson } from './devirt';
import { aliasLesson } from './alias';
import { bursLesson } from './burs';
import { concurrentLesson } from './concurrent';
import { locksLesson } from './locks';
import { slpLesson } from './slp';
import { lcmLesson, lcmPresets } from './lcm';
import { ivelimLesson, ivelimPresets } from './ivelim';
import { reassocLesson, reassocPresets } from './reassoc';
import { recoveryLesson } from './recovery';
import { precedenceLesson } from './precedence';
import { memssaLesson } from './memssa';
import { coroutineLesson } from './coroutine';
import { genericsLesson } from './generics';
import { varianceLesson } from './variance';
import { desugarLesson } from './desugar';
import { macroLesson } from './macro';
import { shapesLesson } from './shapes';
import { lazyLesson } from './lazy';
import { ignitionLesson } from './ignition';
import { dispatchLesson } from './dispatch';
import { specializeLesson } from './specialize';
import { seaNodesLesson } from './seanodes';
import { memoryModelLesson } from './memmodel';
import { actorsLesson } from './actors';
import { objectsLesson } from './objects';
import { lazyevalLesson } from './lazyeval';
import { sqlqueryLesson } from './sqlquery';
import { levelsLesson } from './levels';
import { pgenLesson } from './pgen';
import { pycompileLesson } from './pycompile';
import { pyobjectLesson } from './pyobject';
import { tieredLesson } from './tiered';
import { symtabLesson } from './symtab';
import { exceptionsLesson } from './exceptions';
import { rewriteLesson } from './rewrite';
import { nullsafeLesson } from './nullsafe';
import { linkingLesson } from './linking';
import { lookaheadLesson } from './lookahead';
import { lineendsLesson } from './lineends';
import { tilesLesson } from './tiles';
import { goschedLesson } from './gosched';
import { ownershipLesson } from './ownership';
import { borrowckLesson } from './borrowck';
import { matchingLesson } from './matching';
import { contractsLesson } from './contracts';
import { provenLesson } from './proven';
import { traitsLesson } from './traits';
import { turbofanLesson } from './turbofan';
import { contextFreeLesson } from './contextfree';

export const BOOK = 'https://learn.lianglianglee.com/专栏/编译原理实战课';
export const CONTROL_FLOW_REFERENCE =
  'https://llvm.org/docs/tutorial/MyFirstLanguageFrontend/LangImpl05.html';
export const DATAFLOW_REFERENCE = 'https://www.cs.cornell.edu/courses/cs4120/2026sp/notes/';
export const CONSTANT_PROPAGATION_REFERENCE =
  'https://llvm.org/docs/Passes.html#sccp-sparse-conditional-constant-propagation';
export const chapters = [
  {
    number: '02',
    title: T('词法分析：用两种方式构造有限自动机'),
    file: '02 词法分析：用两种方式构造有限自动机.md',
  },
  {
    number: '03',
    title: T('语法分析：两个基本功和两种算法思路'),
    file: '03 语法分析：两个基本功和两种算法思路.md',
  },
  {
    number: '04',
    title: T('语义分析：让程序符合语义规则'),
    file: '04 语义分析：让程序符合语义规则.md',
  },
  {
    number: '05',
    title: T('运行时机制：程序如何运行，你有发言权'),
    file: '05 运行时机制：程序如何运行，你有发言权.md',
  },
  {
    number: '06',
    title: T('中间代码：不是只有一副面孔'),
    file: '06 中间代码：不是只有一副面孔.md',
  },
  {
    number: '07',
    title: T('代码优化：跟编译器做朋友，让你的代码飞起来'),
    file: '07 代码优化：跟编译器做朋友，让你的代码飞起来.md',
  },
  {
    number: '08',
    title: T('代码生成：如何实现机器相关的优化？'),
    file: '08 代码生成：如何实现机器相关的优化？.md',
  },
  {
    number: '09',
    title: T('Java编译器（一）：手写的编译器有什么优势？'),
    file: '09 Java编译器（一）：手写的编译器有什么优势？.md',
  },
  {
    number: '10',
    title: T('Java编译器（二）：语法分析之后，还要做些什么？'),
    file: '10 Java编译器（二）：语法分析之后，还要做些什么？.md',
  },
  {
    number: '11',
    title: T('Java编译器（三）：属性分析和数据流分析'),
    file: '11 Java编译器（三）：属性分析和数据流分析.md',
  },
  {
    number: '12',
    title: T('Java编译器（四）：去除语法糖和生成字节码'),
    file: '12 Java编译器（四）：去除语法糖和生成字节码.md',
  },
  {
    number: '13',
    title: T('Java JIT编译器（一）：动手修改Graal编译器'),
    file: '13 Java JIT编译器（一）：动手修改Graal编译器.md',
  },
  {
    number: '14',
    title: T('Java JIT编译器（二）：Sea of Nodes为何如此强大？'),
    file: '14 Java JIT编译器（二）：Sea of Nodes为何如此强大？.md',
  },
  {
    number: '15',
    title: T('Java JIT编译器（三）：探究内联和逃逸分析的算法原理'),
    file: '15 Java JIT编译器（三）：探究内联和逃逸分析的算法原理.md',
  },
  {
    number: '17',
    title: T('Python编译器（一）：如何用工具生成编译器？'),
    file: '17 Python编译器（一）：如何用工具生成编译器？.md',
  },
  {
    number: '18',
    title: T('Python编译器（二）：从AST到字节码'),
    file: '18 Python编译器（二）：从AST到字节码.md',
  },
  {
    number: '19',
    title: T('Python编译器（三）：运行时机制'),
    file: '19 Python编译器（三）：运行时机制.md',
  },
  {
    number: '20',
    title: T('JavaScript编译器（一）：V8的解析和编译过程'),
    file: '20 JavaScript编译器（一）：V8的解析和编译过程.md',
  },
  {
    number: '21',
    title: T('JavaScript编译器（二）：V8的解释器和优化编译器'),
    file: '21 JavaScript编译器（二）：V8的解释器和优化编译器.md',
  },
  {
    number: '22',
    title: T('Julia编译器（一）：如何让动态语言性能很高？'),
    file: '22 Julia编译器（一）：如何让动态语言性能很高？.md',
  },
  {
    number: '23',
    title: T('Julia编译器（二）：如何利用LLVM的优化和后端功能？'),
    file: '23 Julia编译器（二）：如何利用LLVM的优化和后端功能？.md',
  },
  {
    number: '24',
    title: T('Go语言编译器：把它当作教科书吧'),
    file: '24 Go语言编译器：把它当作教科书吧.md',
  },
  {
    number: '25',
    title: T('MySQL编译器（一）：解析一条SQL语句的执行过程'),
    file: '25 MySQL编译器（一）：解析一条SQL语句的执行过程.md',
  },
  {
    number: '26',
    title: T('MySQL编译器（二）：编译技术如何帮你提升数据库性能？'),
    file: '26 MySQL编译器（二）：编译技术如何帮你提升数据库性能？.md',
  },
  {
    number: '28',
    title: T('前端总结：语言设计也有人机工程学'),
    file: '28 前端总结：语言设计也有人机工程学.md',
  },
  {
    number: '30',
    title: T('后端总结：充分发挥硬件的能力'),
    file: '30 后端总结：充分发挥硬件的能力.md',
  },
  {
    number: '31',
    title: T('运行时（一）：从0到语言级的虚拟化'),
    file: '31 运行时（一）：从0到语言级的虚拟化.md',
  },
  {
    number: '32',
    title: T('运行时（二）：垃圾收集与语言的特性有关吗？'),
    file: '32 运行时（二）：垃圾收集与语言的特性有关吗？.md',
  },
  {
    number: '33',
    title: T('并发中的编译技术（一）：如何从语言层面支持线程？'),
    file: '33 并发中的编译技术（一）：如何从语言层面支持线程？.md',
  },
  {
    number: '34',
    title: T('并发中的编译技术（二）：如何从语言层面支持协程？'),
    file: '34 并发中的编译技术（二）：如何从语言层面支持协程？.md',
  },
  {
    number: '35',
    title: T('并发中的编译技术（三）：Erlang语言厉害在哪里？'),
    file: '35 并发中的编译技术（三）：Erlang语言厉害在哪里？.md',
  },
  {
    number: '36',
    title: T('高级特性（一）：揭秘元编程的实现机制'),
    file: '36 高级特性（一）：揭秘元编程的实现机制.md',
  },
  {
    number: '37',
    title: T('高级特性（二）：揭秘泛型编程的实现机制'),
    file: '37 高级特性（二）：揭秘泛型编程的实现机制.md',
  },
  {
    number: '38',
    title: T('综合实现（一）：如何实现面向对象编程？'),
    file: '38 综合实现（一）：如何实现面向对象编程？.md',
  },
  {
    number: '39',
    title: T('综合实现（二）：如何实现函数式编程？'),
    file: '39 综合实现（二）：如何实现函数式编程？.md',
  },
  {
    number: '40',
    title: T('成果检验：方舟编译器的优势在哪里？'),
    file: '40 成果检验：方舟编译器的优势在哪里？.md',
  },
];
export const chapterUrl = (number: string) =>
  `${BOOK}/${encodeURIComponent(chapters.find((c) => c.number === number)!.file)}`;
export interface Lesson {
  id: Stage;
  number: string;
  title: string;
  english: string;
  question: string;
  intro: string;
  chapter: string;
  minutes: number;
  icon: string;
  color: string;
  /** Replaces the default lead above the walkthrough, e.g. for the first lab, which has no earlier lab to build on. */
  walkthroughLead?: string;
  /** Optional gentle path from what the reader already knows; shown before the summary notes. */
  walkthrough?: {
    title: string;
    body: string;
    example?: string;
    exampleLanguage?: import('../components/highlight').SnippetLanguage;
  }[];
  note: { title: string; body: string }[];
  misconception: string;
  limit: string;
  challenge: string;
  answer: string;
  quiz: { question: string; options: string[]; correct: number; explain: string };
}
export const lessons: Lesson[] = [
  {
    id: 'lex',
    number: '01',
    title: T('词法分析'),
    english: 'Lexical analysis',
    question: T('字符，什么时候成为一个词？'),
    intro: T(
      '编译器的第一站：把源码里的字符切成一个个“词”，每个词叫 Token。点播放，看扫描器怎样一个字符一个字符地读，读到哪里才认出一个完整的词。试试把 int 改成 integer，它还是关键字吗？',
    ),
    chapter: '02',
    minutes: 8,
    icon: 'Aa',
    color: 'green',
    walkthroughLead: T(
      '不需要编译原理基础，也不需要读过原书。先从“读一句话要先分词”讲起，每一步只多走一点。读完再看下面的三条小结。',
    ),
    walkthrough: [
      {
        title: T('编译器的第一件事：把字符分成词'),
        body: T(
          '你写的程序，在计算机看来只是一长串字符：int total = 12; 就是 15 个字符，空格也算。编译器（Compiler）要把它一路翻译成机器能执行的形式，中间要经过好几站，这里是第一站。就像读一句中文要先分出词语，编译器也先把字符切成一个个“词”。这一步叫词法分析（Lexical analysis），做这件事的程序叫扫描器（Scanner）。',
        ),
        example: T('int total = 12;\n// 字符：i n t ␣ t o t a l ␣ = ␣ 1 2 ;\n// 词：  int | total | = | 12 | ;'),
        exampleLanguage: 'c',
      },
      {
        title: T('每个词叫 Token：类别 + 原文'),
        body: T(
          '切出来的每个词叫 Token（记号）。它记下两样东西：一是类别，比如关键字、名字、数字、运算符、标点；二是它在源码里的原文，叫词素（Lexeme）。后面的阶段主要看类别：比如下一站的语法分析，只关心“这里是一个数字”，至于是 12 还是 99，要到计算时才用得上。Token 还记下自己在第几行第几列，出错时才能指出位置。',
        ),
        example: T(
          'int    → keyword（关键字）\ntotal  → identifier（标识符，也就是名字）\n=      → operator（运算符）\n12     → number（整数）\n;      → punctuation（标点）',
        ),
        exampleLanguage: 'text',
      },
      {
        title: T('一次读一个字符，用“状态”记住正在读什么'),
        body: T(
          '扫描器从左到右，每次只看一个字符。它要记住自己正在读什么：刚开始（start）、正在读名字（identifier）、正在读数字（number），还是正在读符号（symbol），这就是“状态”。读 total 时，t 让它进入“读名字”状态；o、t、a、l 还是字母，状态不变；读到空格，这个词就结束了。“若干状态 + 每读一个字符决定下一个状态”的机器叫有限自动机（Finite automaton），实验 10 会让程序自动造出这样的机器。',
        ),
        example: T('start —t→ identifier —o→ identifier —…l→ identifier —␣→ 结束，生成 total'),
        exampleLanguage: 'text',
      },
      {
        title: T('空白和注释：分隔词，但不变成 Token'),
        body: T(
          '空格、换行和 // 开头的单行注释只负责把词隔开，或者写给人看。扫描器读过就扔掉，不为它们生成 Token。不过它们仍然占位置：换行会让后面 Token 的行号加一，这样报错时指出的位置才和你看到的源码对得上。',
        ),
        example: T('int a = 1; // 这是注释\nprint(a);\n// Token：int a = 1 ; print ( a ) ; EOF'),
        exampleLanguage: 'c',
      },
      {
        title: T('最长匹配：读完整个词，再决定它是什么'),
        body: T(
          'int 是关键字，integer 却只是一个普通名字。扫描器读到 int 时并不急着停下，而是继续读，直到下一个字符接不上为止（空格、符号或结尾），这叫最长匹配（Longest match）。读完整个词以后，才去查关键字表：整个词正好是 int，类别就是关键字；是 integer，就是标识符。符号也一样：<= 是一个运算符，不会被切成 < 和 =。',
        ),
        example: T(
          'int integer = 3;\n// int     → keyword\n// integer → identifier（不是 int + eger）\nprint(integer <= 4);\n// <=      → 一个 operator',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('最后补一个 EOF，交给下一站'),
        body: T(
          '读完全部字符后，扫描器在末尾补一个特殊的 EOF Token（End of file，文件结束），告诉后面的阶段“输入到此为止”。得到的 Token 序列交给实验 02 的语法分析，由它判断这些词怎样组成句子。扫描器只管切词：int = 5; 里每个词都合法，它照样切出来；少了变量名这个错误，要等语法分析才发现。',
        ),
      },
    ],
    note: [
      {
        title: T('先找边界，再决定类别'),
        body: T(
          '扫描器顺序读取输入，在标识符、数字和符号状态之间切换。字母开头的串会持续吸收字母与数字，直到边界。完整词素是 int 时才识别为关键字；integer 整体是一个标识符。',
        ),
      },
      {
        title: T('最长匹配与规则优先级'),
        body: T(
          '最长匹配负责确定词素的长度。完整词素同时符合关键字和标识符规则时，再用关键字表确定类别。这两件事有先后关系：读到 integer 开头的 int 时，不能急着把它切成关键字。',
        ),
      },
      {
        title: T('Token 保留了什么？'),
        body: T(
          '每个 Token 带有类别、原始词素和源码区间。空白与单行注释不进入 Token 串；它们仍影响源码位置。EOF 用来告诉后续解析器，输入已结束。',
        ),
      },
    ],
    misconception: T('读到的字符已经能凑成一个词，不代表马上就切出 Token：int 后面如果还跟着 eger，这个词还会继续变长。'),
    limit: T(
      '手写确定性扫描器，仅支持本实验语言；由词法规则自动构造 NFA / DFA 的过程见实验 10「正则与自动机」。',
    ),
    challenge: T(
      '不看说明，解释 integer 为什么不是 int + eger。再说明关键字表在什么时候参与判断。',
    ),
    answer: T(
      '先按标识符规则读取完整的 integer，再查关键字表。最长匹配得到的词素不是 int，因此类别是 identifier。',
    ),
    quiz: {
      question: T('int total = 12; 中，不计 EOF，一共有几个 Token？'),
      options: [T('4 个'), T('5 个'), T('6 个')],
      correct: 1,
      explain: T('int、total、=、12、;，共 5 个。数字的字符数不会增加 Token 的数量。'),
    },
  },
  {
    id: 'parse',
    number: '02',
    title: T('语法分析'),
    english: 'Syntax analysis',
    question: T('为什么乘法会长在树的更深处？'),
    intro: T(
      '第二站：按规则把一串 Token 组装成一棵树，叫抽象语法树（AST），树的形状决定了先算什么。跟着解析器一步步组装，再改改括号或连续的减号，看树怎样变化。',
    ),
    chapter: '03',
    minutes: 12,
    icon: '⑂',
    color: 'blue',
    walkthrough: [
      {
        title: T('一串 Token 还看不出谁先算'),
        body: T(
          '像 2 + 3 * 4 这样能算出一个值的式子叫表达式（Expression）。实验 01 把它切成了 5 个 Token，但它们只是排成一行。按数学习惯，乘法先算，结果是 14；如果从左往右算，会得到 20。编译器需要一种表示，把“谁先算、谁是谁的一部分”写清楚。语法分析（Syntax analysis，也叫 Parsing）负责这件事，做这件事的程序叫解析器（Parser）。',
        ),
        example: T('2 + 3 * 4\n// 先算乘法：2 + 12 = 14  ✓\n// 从左往右：5 * 4 = 20   ✗'),
        exampleLanguage: 'c',
      },
      {
        title: T('用一棵树表示结构'),
        body: T(
          '解析器把 Token 组织成一棵树。树叶是数字和变量名；每个运算是一个节点，下面挂着参与这次运算的值，叫操作数（Operand），它们是这个节点的孩子。计算时要先算出孩子，才能算父节点，所以越深的运算越先算，树根最后算。这棵树叫抽象语法树（AST，Abstract syntax tree）。“抽象”是说它只留下结构：括号、分号这些“外壳”不会成为节点。',
        ),
        example: '    +\n   / \\\n  2   *\n     / \\\n    3   4',
        exampleLanguage: 'text',
      },
      {
        title: T('文法：写下“一个表达式由什么组成”'),
        body: T(
          '解析器按一套规则组装树，这套规则叫文法（Grammar）。本实验的表达式文法分成几层，越往下的层越先算。每一层都说：我由下一层的东西组成，中间可以用本层的运算符连接。( … )* 表示括号里的部分可以重复零次或多次。这种可以用 * 写重复的格式叫扩展巴科斯范式（EBNF）。加减式上面还有比较（<、<= 等）和相等（==、!=）两层，所以 a + 1 < b 会先算加法。',
        ),
        example: T(
          '加减式 → 乘除式 ( (+ | -) 乘除式 )*\n乘除式 → 一元式 ( (* | /) 一元式 )*\n一元式 → - 一元式 | 基本式\n基本式 → 数字 | 名字 | ( 表达式 )',
        ),
        exampleLanguage: 'grammar',
      },
      {
        title: T('递归下降：每一层写成一个函数'),
        body: T(
          '最直接的实现是给每一层写一个函数：解析加减式的函数先调用解析乘除式的函数，乘除式再调用一元式……函数顺着文法一层层往下调用。基本式遇到括号时，又要回头调用最上层的函数，解析括号里的整个表达式：函数绕了一圈，又调用到了自己，这叫递归（Recursion）。所以这种写法叫递归下降（Recursive descent）。解析 2 + 3 * 4 时，加减层先向下要到 2；看到 +，再向下要右边的一项。乘除层读到 3 后发现后面是 *，就先把 3 * 4 组装成一棵子树再交回去。所以乘法长在更深处。',
        ),
        example: T(
          '加减层：要一项 → 2\n加减层：看到 +，再要一项\n  乘除层：读到 3，看到 *，再读 4 → 组装 (3 * 4)\n加减层：组装 2 + (3 * 4)',
        ),
        exampleLanguage: 'text',
      },
      {
        title: T('左结合：连续减法从左往右组装'),
        body: T(
          '10 - 3 - 2 应该是 (10 - 3) - 2 = 5，而不是 10 - (3 - 2) = 9。加减层用一个循环来做：先拿到左边的 10；每遇到一个 -，就再读一项，并把“已经组装好的整棵树”放在新节点的左边。于是最先组装的 10 - 3 被压在深处，最后一个减号在树根。这叫左结合（Left associativity）。',
        ),
        example: '10 - 3 - 2\n\n      -\n     / \\\n    -   2\n   / \\\n 10   3',
        exampleLanguage: 'text',
      },
      {
        title: T('括号与语句：语法对了，意思还没检查'),
        body: T(
          '遇到 ( 时，基本式会从最上层重新解析一整个表达式，所以 (2 + 3) * 4 里加法反而更深、先算。除了表达式，程序由一句句语句（Statement）组成：声明（Declaration，像 int x = 1; 这样引入一个新变量）、赋值、print、if、while 和 { } 语句块，它们也各有规则。Token 不符合规则时，解析器就停下报错，比如少了分号。但解析器不检查变量有没有声明、类型对不对，那是实验 03 的工作。',
        ),
        example: T(
          'int r = (2 + 3) * 4;   // 括号里的加法先算，r = 20\n\nint x = 1\nprint(x);   // 报错：期望「;」，实际读到「print」',
        ),
        exampleLanguage: 'c',
      },
    ],
    note: [
      {
        title: T('文法决定树的结构'),
        body: T(
          '加减层调用乘除层，乘除层再读取一元运算和基本表达式。因此 2 + 3 * 4 中，乘法子树先被构建，并成为加法的右孩子。括号则重新进入完整的表达式解析。',
        ),
      },
      {
        title: T('循环保留左结合'),
        body: T(
          '加减层先取左项，再循环读取运算符和右项，每次把已有子树作为新节点的左孩子。因此 10 - 3 - 2 的树表示 (10 - 3) - 2，而不是 10 - (3 - 2)。',
        ),
      },
      {
        title: T('AST 省略了语法外壳'),
        body: T(
          '括号与分号参与解析，却通常不成为独立的 AST 节点。运算顺序已经编码在树的连接关系里。本实验展示最终树，并用回放高亮当时刚构造的节点。',
        ),
      },
    ],
    misconception: T('语法正确只说明结构符合文法；引用不存在的变量也可能成功构建 AST。'),
    limit: T('预测式递归下降，固定的表达式文法；没有通用 LL/LR 表生成、错误恢复与多错误报告。'),
    challenge: T('分别画出 10 - 3 - 2 和 10 - (3 - 2) 的树，解释哪个减号在根部。'),
    answer: T(
      '前者最后一个减号在根部，左孩子为 10 - 3；后者第一个减号在根部，右孩子为 3 - 2。两者分别得到 5 与 9。',
    ),
    quiz: {
      question: T('2 + 3 * 4 对应表达式子树的根节点是什么？'),
      options: ['+', '*', '2'],
      correct: 0,
      explain: T('乘法先成为子树，再被加法引用。树根的操作最后执行。'),
    },
  },
  {
    id: 'semantic',
    number: '03',
    title: T('语义分析'),
    english: 'Semantic analysis',
    question: T('同一个名字，指向同一个变量吗？'),
    intro: T(
      '第三站：检查程序的意思对不对，比如用到的名字有没有声明、类型是否匹配。跟着检查器进出每个 { } 语句块，看它怎样在符号表（记录变量的登记簿）里登记和查找名字。试试在块里再声明一个同名变量。',
    ),
    chapter: '04',
    minutes: 10,
    icon: '{ }',
    color: 'purple',
    walkthrough: [
      {
        title: T('语法正确，意思不一定对'),
        body: T(
          '实验 02 只检查“形状”：int count = true; 和 print(y); 都能组装成合法的树。可是 count 声明成整数，拿到的却是真假值；y 从来没有声明过。语义分析（Semantic analysis）检查程序的意思：每个名字指的是哪个变量，每个值的类型合不合适。它沿着语法树走一遍，在出错的节点报出原因。',
        ),
        example: T(
          'int count = true;   // 不能用 bool 初始化 int 变量「count」\nprint(y);           // 变量「y」尚未声明，或已离开它的作用域',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('声明就是登记，符号表就是登记簿'),
        body: T(
          '读到 int x = 10; 时，语义分析把 x 登记下来：名字、类型 int、在哪一层声明。这本登记簿叫符号表（Symbol table）。以后每次用到 x，就去符号表里查：查到了，就知道它是哪个变量、什么类型；查不到，就报“尚未声明”。同一层里把 x 声明两次，也会被拒绝。',
        ),
        example: T('int x = 10;   // 登记：x，类型 int，最外层\nprint(x);     // 查表：找到 x'),
        exampleLanguage: 'c',
      },
      {
        title: T('花括号开出一个新作用域'),
        body: T(
          '一对 { } 是一个语句块，它开出新的一层，叫作用域（Scope）。块里声明的变量只在块里可见；离开块，它就不在查找范围里了。查找名字时从当前这一层开始，找不到再往外一层，找到的第一个声明就是答案，叫这个名字的绑定（Binding）。所以块里可以再声明一个同名的 x，它会暂时遮住外面的 x，这叫遮蔽（Shadowing）。',
        ),
        example: T(
          'int x = 10;\n{\n  int x = 20;\n  print(x);   // 20：先找到里层的 x\n}\nprint(x);     // 10：里层的 x 已经离开',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('同名的变量，各有一个内部名字'),
        body: T(
          '上面两个 x 名字相同，却是两个不同的变量。语义分析给每个声明一个独立的内部名字：按声明出现的顺序编号，写成 v0_x、v1_x。后面的阶段只用内部名字，就不会把两个 x 混在一起。还要注意：初始化表达式先算，然后才登记新变量。所以块里的 int x = x + 1; 右边读到的还是外面的 x。',
        ),
        example: T(
          'int x = 1;          // v0_x\n{\n  int x = x + 1;    // 右边的 x 是 v0_x；左边新登记 v1_x\n  print(x);         // 2\n}\nprint(x);           // 1',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('类型检查：每个值是整数还是真假值'),
        body: T(
          '本语言只有两种类型：int（整数）和 bool（真假值 true / false）。像 12、true 这样直接写在代码里的值叫字面量（Literal）：数字是 int，true、false 是 bool。变量的类型从符号表里查。语义分析从树叶往上推：+ - * / 要求两边都是 int，结果也是 int；<、== 这类比较的结果是 bool；if 和 while 的条件必须是 bool。声明和赋值时，左右两边的类型必须相同。另外，int 能表示的范围是 −9007199254740991 到 9007199254740991，也就是 ±(2^53 − 1)（2^53 是 2 的 53 次方），叫安全整数范围；运行时算出这个范围以外的结果叫算术溢出（Overflow），程序会报错停下。',
        ),
        example: T(
          '3 + 4      // int + int → int\n3 < 4      // int < int → bool\ntrue + 1   // 报错：算术运算的操作数必须是 int',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('不做自动转换，错误尽早挡住'),
        body: T(
          '有些语言会悄悄把 1 当成“真”，或把 true 当成 1。本语言不这样做：if (1) 会被拒绝。规则严格一些，错误就能在编译阶段被挡住，不用等到运行时才出问题。通过检查后，带着内部名字和类型的语法树交给实验 04，翻译成一条条指令。',
        ),
        example: T(
          'if (1) {\n  print(1);\n}\n// 报错：if / while 的条件必须是 bool；整数不会自动转换成布尔值。',
        ),
        exampleLanguage: 'c',
      },
    ],
    note: [
      {
        title: T('从内向外查找声明'),
        body: T(
          '每个语句块创建一层作用域。用到变量时从当前作用域向外查找，首次找到的声明就是它的绑定。内部同名变量可以遮蔽外部变量；离开语句块后，它便不再可见。',
        ),
      },
      {
        title: T('名称相同，身份不同'),
        body: T(
          '每个声明获得独立的内部名称，例如 v0_x 与 v1_x。后面翻译成指令（实验 04）时使用内部名称，避免把两个作用域中的 x 混在一起。同层重复声明会被拒绝。',
        ),
      },
      {
        title: T('把类型沿树向上传递'),
        body: T(
          '字面量直接带有 int 或 bool 类型；变量类型来自符号表；算术节点要求两个操作数都是 int。声明与赋值再比较目标类型和表达式类型。本语言不会自动把一种类型换成另一种。',
        ),
      },
    ],
    misconception: T(
      '是否允许内部变量遮蔽外部变量，由具体语言规定。本实验允许遮蔽，不能把规则直接当成 Java 的规则。',
    ),
    limit: T(
      '只有 int、bool 和块作用域；初始化表达式先求值，随后引入新绑定。未实现函数、闭包、重载和泛型。',
    ),
    challenge: T(
      '用遮蔽预设说明两次 print(x) 的查找路径。把内部声明改成 x = 20; 后，又会发生什么？',
    ),
    answer: T(
      '内部声明时绑定独立，先输出 20，退出后输出外层的 10。改为赋值会找到外层的 x 并修改它，两次都输出 20。',
    ),
    quiz: {
      question: T('int count = true; 最早应该在哪一阶段被拒绝？'),
      options: [T('词法分析'), T('语法分析'), T('语义分析')],
      correct: 2,
      explain: T('Token 和声明结构都合法，但 int 与 bool 不兼容；这是类型检查的工作。'),
    },
  },
  {
    id: 'ir',
    number: '04',
    title: T('中间代码'),
    english: 'Intermediate representation',
    question: T('一棵树，如何变成线性的指令？'),
    intro: T(
      '第四站：把语法树压平成一串简单指令，每条只做一次运算，叫三地址代码；算到一半的结果放进 t0、t1 这样的临时变量。逐步回放，看每条指令来自源码的哪一部分。',
    ),
    chapter: '06',
    minutes: 8,
    icon: 't₀',
    color: 'orange',
    walkthrough: [
      {
        title: T('树看得清结构，却不方便一步步执行'),
        body: T(
          '机器执行程序时，是一条指令接一条指令地做。语法树适合表达“谁是谁的一部分”，却没有现成的先后顺序。所以编译器把树翻译成一串简单的指令。它介于源码和机器码（计算机的处理器 CPU 能直接执行的二进制指令）之间，叫中间表示（IR，Intermediate representation），也常叫中间代码。后面的优化、分析和执行，都在这串指令上进行。',
        ),
      },
      {
        title: T('三地址代码：每条指令只做一次运算'),
        body: T(
          '本项目的 IR 叫三地址代码（Three-address code）：每条指令最多做一次运算，写成“目标 = 输入 运算 输入”。一条指令最多涉及三个名字（两个输入、一个目标），这就是“三地址”的来历，并不是说只有三条指令。除了运算，还有复制（x = y）和输出（print x）。',
        ),
        example: T(
          't1 = 2 + t0       // 运算：两个输入，一个目标\nv0_result = t1    // 复制\nprint v0_result   // 输出',
        ),
        exampleLanguage: 'c',
      },
      {
        title: T('中间结果要有名字：临时变量'),
        body: T(
          '2 + 3 * 4 里，3 * 4 的结果在源码中没有名字，但接下来的加法要用它。编译器就新造一个名字来存放它，叫临时变量（Temporary），按顺序写成 t0、t1……。源码里声明的变量使用实验 03 的内部名字，比如 v0_result，所以不会和临时变量撞名。',
        ),
      },
      {
        title: T('后序遍历：先翻译孩子，再翻译自己'),
        body: T(
          '翻译一个运算节点时，先翻译它的左孩子和右孩子，得到两个输入的名字，再生成本节点的指令。这种“先孩子、后自己”的走法叫后序遍历（Post-order traversal）。对 2 + 3 * 4：左孩子 2 是常数，不需要指令；右孩子 3 * 4 先生成 t0；最后才生成加法 t1，再把 t1 复制给 result。',
        ),
        example: 'int result = 2 + 3 * 4;\nprint(result);\n\nt0 = 3 * 4\nt1 = 2 + t0\nv0_result = t1\nprint v0_result',
        exampleLanguage: 'text',
      },
      {
        title: T('分支和循环变成标签与跳转'),
        body: T(
          '一串指令本来只能从上往下执行。遇到 if，就用跳转改变下一条执行的位置：L0: 这样的标签（Label）标记一个位置；ifFalse t0 goto L0 表示“条件 t0 为假就跳到 L0”；goto L1 表示无条件跳过去。while 也是这样，只是循环体末尾跳回条件处。实验 07 会把这些跳转画成一张图。',
        ),
        example:
          'int x = 5;\nif (x < 3) { print(1); } else { print(2); }\n\nv0_x = 5\nt0 = v0_x < 3\nifFalse t0 goto L0\nprint 1\ngoto L1\nL0:\nprint 2\nL1:',
        exampleLanguage: 'text',
      },
    ],
    note: [
      {
        title: T('先处理孩子，再产生当前指令'),
        body: T(
          '对二元表达式，先生成左、右子表达式的代码，再用一个临时变量保存本次运算结果。例如乘法的结果 t0 会成为随后加法的一项输入。',
        ),
      },
      {
        title: T('三地址不是三条指令'),
        body: T(
          '一条典型的三地址指令具有一个写入位置和最多两个输入，如 t1 = v0_x + t0。声明和赋值产生复制指令，print 则是可观察的输出操作。',
        ),
      },
      {
        title: T('IR 是编译阶段之间的接口'),
        body: T(
          '表达式树适合表达结构，线性指令便于逐条执行和分析。真实编译器往往从高到低用好几种 IR，一层层往下翻译；实验 28 会把本项目用到的几种排在一起对照。',
        ),
      },
    ],
    misconception: T(
      'IR 没有统一的唯一格式；这里的文本是本项目自己定的，不是 LLVM 等真实编译器的 IR，也不是 CPU 能直接执行的机器指令。',
    ),
    limit: T(
      '三地址代码支持条件跳转与回边，控制流图见第 07 个实验；尚无 SSA、φ 节点、寄存器分配或机器码生成。',
    ),
    challenge: T('为 int result = 2 + 3 * 4; 写出未优化的三地址代码，解释 t0 为什么先于 t1 出现。'),
    answer: T(
      't0 = 3 * 4；t1 = 2 + t0；v0_result = t1。乘法是加法的依赖，必须先得到它的结果。',
    ),
    quiz: {
      question: T('为什么内部变量名要包含声明的独立编号？'),
      options: [T('让变量都变成常量'), T('区别不同作用域中的同名声明'), T('让所有指令更短')],
      correct: 1,
      explain: T('作用域退出后，IR 仍需准确表达每次引用原本绑定的声明。'),
    },
  },
  {
    id: 'optimize',
    number: '05',
    title: T('代码优化'),
    english: 'Optimization passes',
    question: T('少算几步，结果还能一样吗？'),
    intro: T(
      '让程序少做些事，但输出和报错必须一模一样。四个开关可以分别打开：常量传播（把已知的值直接代进去）、常量折叠（提前算好常数运算）、代数化简（按 x * 1 = x 这类恒等式改写）和清理无用写入（删掉没人读的结果）。比较改写前后的指令，再把两版程序都实际运行，核对输出。',
    ),
    chapter: '07',
    minutes: 12,
    icon: '↦',
    color: 'rose',
    walkthrough: [
      {
        title: T('优化的规矩：可观察行为不能变'),
        body: T(
          '实验 04 生成的代码老老实实，有不少可以省掉的步骤。优化（Optimization）就是改写代码，让它少做些事。但有一条铁律：可观察行为（Observable behavior）不能变。在本项目里，可观察行为就是 print 输出了什么、按什么顺序输出，以及程序会不会报错、在哪里报错。只要这些不变，中间怎么改都可以。',
        ),
      },
      {
        title: T('常量传播：已知的值直接代进去'),
        body: T(
          '执行 v0_a = 2 之后，只要 a 没被重新赋值，后面读 a 的地方读到的一定是 2。那就可以把这些地方直接写成 2，这叫常量传播（Constant propagation）。',
        ),
        example: 'v0_a = 2\nt0 = v0_a * 3     →     t0 = 2 * 3',
        exampleLanguage: 'text',
      },
      {
        title: T('常量折叠：能提前算的，编译时就算好'),
        body: T(
          '2 * 3 两边都是常数，结果在编译时就能确定，不必等到运行时再算，直接写成 6，这叫常量折叠（Constant folding）。传播和折叠会接力：t0 变成常数 6 以后，又能传播给用到 t0 的地方，引出新的折叠。页面把这两步放在同一栏里。',
        ),
        example: T('v0_a = 2\nt0 = v0_a * 3\nv1_b = t0\nt1 = v1_b + 1\n\n传播并折叠后：\nt0 = 6\nv1_b = 6\nt1 = 7'),
        exampleLanguage: 'text',
      },
      {
        title: T('代数化简：不知道 x 也能少算一步'),
        body: T(
          '常量折叠要求两边都是常数。有些运算只有一边是常数，结果也已经确定：x * 1 就是 x，x + 0 就是 x，x * 0 一定是 0，x - x 一定是 0。按这类代数恒等式改写，叫代数化简（Algebraic simplification）。条件是对 x 的每一个可能的值都成立，包括让原程序报错的值：x / x 看起来是 1，可 x 为 0 时原程序会报除零错误，所以不能化简；0 / x 也一样。',
        ),
        example: T('t0 = v0_x * 1     →  t0 = v0_x\nt1 = v0_x - v0_x  →  t1 = 0\nt2 = v0_x / v0_x  保留：v0_x 可能为 0'),
        exampleLanguage: 'text',
      },
      {
        title: T('重新赋值以后，旧信息要作废'),
        body: T(
          '变量可以被重新赋值。x = 2 之后又执行 x = 5，那么再往后读到的 x 就是 5。优化器按顺序往下读，每遇到一次赋值，就更新它记住的值；如果新值不是常数，就把旧值忘掉，不再传播。遇到分支和循环时，同一个位置可能从几条路走到，就需要实验 08 的数据流分析。',
        ),
        example: T('int x = 2;\nx = 5;\nprint(x);   // 传播的是 5，不是 2'),
        exampleLanguage: 'c',
      },
      {
        title: T('清理无用写入：从输出倒着找'),
        body: T(
          '传播以后，很多变量再也没人读了。优化器从 print 出发倒着找：输出要用到哪些值？这些值又是哪些指令算出来的？没被找到的写入，删掉也不影响结果，这叫无用代码删除（Dead code elimination），也常叫死代码删除。下面的例子里，print 已经直接写成 print 6，前面的写入全都可以删掉，包括 unused。',
        ),
        example: T('int a = 2;\nint b = a * 3;\nint unused = b + 1;\nprint(b);\n\n// 优化后只剩：print 6'),
        exampleLanguage: 'c',
      },
      {
        title: T('会报错的运算不能删'),
        body: T(
          'int unused = 1 / 0; 的结果也没人用，但这次除法会让程序报错停下。如果删掉它，程序就会正常运行并输出，可观察行为变了。所以凡是可能除零、可能超出安全整数范围（见实验 03）、又没能在编译时算出结果的运算，优化器都会保留。这个例子优化后仍有 t0 = 1 / 0，后面的 print 1 永远执行不到。',
        ),
        example: T('int unused = 1 / 0;\nprint(1);\n\n// 优化后：\n// t0 = 1 / 0   保留：运行时报错，除数不能为 0\n// print 1'),
        exampleLanguage: 'c',
      },
    ],
    note: [
      {
        title: T('传播与折叠相互配合'),
        body: T(
          '传播把已知常量替换到使用位置，折叠把合法常量算术提前算出。直线代码可以从上往下扫描一遍；遇到分支和循环，同一位置可能从几条路走到，要先同时考虑所有路径（实验 08 的数据流分析），再用得出的结论改写。可变变量的每次赋值都会更新或清除旧信息。',
        ),
      },
      {
        title: T('化简出常量，分支也跟着简化'),
        body: T(
          '传播会给化简创造机会：已知 one 是 1，x * one 先变成 x * 1，再化简成 x。化简也会反过来帮助传播：x - x 化成 0 以后，if (x - x == 0) 的条件就成了常量，不会走的分支可以删掉。有分支的程序里，这时要再做一次数据流分析，页面会说明一共做了几轮。',
        ),
      },
      {
        title: T('从可观察行为反向看'),
        body: T(
          '清理从 print 和可能报错的算术操作出发，逆向追踪它们需要哪些值。若一个复制操作写入的值以后不再使用，就可以删除；如果它的输入仍被需要，则保留依赖。',
        ),
      },
      {
        title: T('异常也是程序行为'),
        body: T(
          '未被使用的除法也可能除零；算术还可能超出安全整数范围。本实现宁可留下没折叠掉的算术操作，避免清理时把错误一起删掉。两版执行结果的对照是检查线索，并不是一般性的正确性证明。',
        ),
      },
    ],
    misconception: T(
      '指令更少并不等于实测运行更快。本页统计指令条数，没有进行 CPU 性能测试。另一个误解是“数学上相等就能互换”：x / x 在数学上等于 1，可 x 为 0 时原程序会报错。化简必须对每一个可能的值都成立。',
    ),
    limit: T(
      '支持直线代码与基于 CFG 的常量传播、分支简化和活跃性清理；没有 SSA、范围分析、浮点重排、CSE 或循环展开。代数化简只用单条指令内的恒等式（x + 0、x - 0、x * 1、x / 1、x * 0、x - x，以及 x 和自己比较），不做重组：把 (x + 5) - 3 改成 x + 2，x 很大时原程序在 x + 5 处就超出安全整数范围，改写后却不报错。怎么证明改了也没事，见实验 56。',
    ),
    challenge: T(
      '关闭常量传播后，为什么有些折叠消失了？再试试 int unused = 1 / 0;，解释它为何必须保留。',
    ),
    answer: T(
      '未传播的变量引用不是字面量，折叠无法直接求值。除零会产生可观察错误，即使 unused 没有被读取，也不能删除这次运算。',
    ),
    quiz: {
      question: T('已知 x = 2 后又执行 x = 5，下一次 print(x) 应传播什么？'),
      options: ['2', '5', T('始终不能传播')],
      correct: 1,
      explain: T('顺序扫描必须更新 x 的常量信息，不能使用过期的 2。'),
    },
  },
  {
    id: 'vm',
    number: '06',
    title: T('栈式虚拟机'),
    english: 'Stack virtual machine',
    question: T('没有寄存器，也能执行程序吗？'),
    intro: T(
      '基础流程的最后一站：把指令交给一台用程序模拟的小计算机执行，叫虚拟机。它不用寄存器（CPU 内部数量很少、读写最快的存储位置，实验 17 会细讲），而是用一个栈暂存数值。单步执行，看“下一条执行哪里”（PC）、栈、变量和输出怎样一起变化。',
    ),
    chapter: '06',
    minutes: 10,
    icon: '▤',
    color: 'green',
    walkthrough: [
      {
        title: T('谁来执行这些指令？'),
        body: T(
          '真正的 CPU 只认机器码。本项目不生成机器码，而是用一个虚拟机（VM，Virtual machine）来执行：它是用程序模拟出来的一台简单计算机，有自己的一套指令，叫字节码（Bytecode）。Java、Python 也是先把程序翻译成字节码，再交给虚拟机执行。这里的字节码是本项目自己设计的，比它们简单得多。',
        ),
      },
      {
        title: T('操作数栈：像一摞盘子'),
        body: T(
          '真实 CPU 计算时常把数放在寄存器里，那是 CPU 内部数量很少、读写最快的存储位置（实验 17 会细讲）。这台虚拟机没有寄存器，计算时用一个栈（Stack）。栈像一摞盘子：只能往最上面放（压栈，push），也只能从最上面拿（弹栈，pop）。指令不用写出操作数在哪里，默认就从栈顶拿，所以叫操作数栈。PUSH 10 把 10 放上去；SUB 从栈顶拿走两个数，相减，再把结果放回去。',
        ),
        example: T('PUSH 10    栈：[10]\nPUSH 3     栈：[10, 3]   ← 3 在栈顶\nSUB        栈：[7]       算的是 10 - 3'),
        exampleLanguage: 'text',
      },
      {
        title: T('先弹出的是右项'),
        body: T(
          '先压左边的 10，再压右边的 3，所以 3 在上面，会最先被弹出。SUB 因此先弹出右项 3，再弹出左项 10，计算“左 - 右”。如果顺序弄反，就会算成 3 - 10。加法和乘法交换顺序没关系，减法和除法不行。',
        ),
      },
      {
        title: T('变量放在局部变量表里'),
        body: T(
          '栈只用来暂存算到一半的值。变量的值放在另一个地方，叫局部变量表。STORE x 把栈顶弹出，存进变量 x；LOAD x 把 x 的值复制一份压到栈顶，x 本身不变。PRINT 弹出栈顶并输出它。',
        ),
        example: T('PUSH 7       栈：[7]\nSTORE v0_x   栈：[]     变量：v0_x = 7\nLOAD v0_x    栈：[7]    变量：v0_x = 7\nPRINT        栈：[]     输出：7'),
        exampleLanguage: 'text',
      },
      {
        title: T('一条三地址指令变成几条字节码'),
        body: T(
          '实验 04 的一条“目标 = 输入 运算 输入”，在这里变成：先把两个输入压栈，执行运算，再 STORE 到目标。输入是常数就用 PUSH，是变量就用 LOAD。所以 t0 = 10 - 3 变成 4 条字节码。每种运算有自己的指令名：ADD、SUB、MUL、DIV 是加、减、乘、除；LT、LE、GT、GE、EQ、NE 分别比较 <、<=、>、>=、==、!=，压回 true 或 false。程序最后一条是 HALT，表示停机。',
        ),
        example: 'int x = 10 - 3;\nprint(x);\n\nPUSH 10\nPUSH 3\nSUB\nSTORE t0\nLOAD t0\nSTORE v0_x\nLOAD v0_x\nPRINT\nHALT',
        exampleLanguage: 'text',
      },
      {
        title: T('PC：下一条执行哪一条'),
        body: T(
          '虚拟机用程序计数器（PC，Program counter）记住下一条要执行的指令编号。通常每执行一条就加 1；JUMP 和 BR_FALSE 会把 PC 改到别的位置，if 和 while 就是这样实现的。实验 04 的标签变成一条 LABEL，它只标出跳转的目的地，执行时什么也不做。回放的每一步都记下当时的 PC、栈、变量表和已有输出，所以可以随时退回去看。',
        ),
        example: T('BR_FALSE 11   // 弹出条件；为假就把 PC 改成 11\nJUMP 14       // 无条件把 PC 改成 14'),
        exampleLanguage: 'c',
      },
    ],
    note: [
      {
        title: T('操作数默认在栈顶'),
        body: T(
          'PUSH 把常量压栈，LOAD 读取局部变量并压栈。算术指令从栈顶取出两个操作数，计算后把结果压回去；STORE 再把栈顶写入局部变量。',
        ),
      },
      {
        title: T('弹出顺序影响减法与除法'),
        body: T(
          '先压左项，再压右项，意味着右项在栈顶。执行 SUB 或 DIV 时必须先弹出右项，再弹出左项。颠倒这个顺序，10 - 3 就会算成 3 - 10。',
        ),
      },
      {
        title: T('程序状态不止一个栈'),
        body: T(
          'PC 标明下一条要执行的指令。局部变量表保存已经 STORE 的值，print 输出也构成状态的一部分。回放展示每条指令执行后的快照，因此可以准确回退到之前的状态。',
        ),
      },
    ],
    misconception: T('这里的操作数栈只暂存计算到一半的数。以后实验 16 讲函数时，还会有一种记录“谁调用了谁”的栈，两者不是一回事；本实验还没有函数。'),
    limit: T('自定义教学字节码，由浏览器内解释器执行；不是 CPython、JVM 字节码，也没有真实机器码。'),
    challenge: T('只看栈状态，手动执行 PUSH 10、PUSH 3、SUB，解释为什么最后留下 7。'),
    answer: T(
      '栈底是 10，栈顶是 3。SUB 依次取出 right = 3、left = 10，计算 left - right，再把 7 压栈。',
    ),
    quiz: {
      question: T('执行 STORE v0_x 后，操作数栈通常会怎样变化？'),
      options: [T('多一个元素'), T('少一个元素'), T('完全不变')],
      correct: 1,
      explain: T('STORE 弹出栈顶的值，把它存进指定局部变量；栈高减一。'),
    },
  },
  {
    id: 'cfg',
    number: '07',
    title: T('控制流图'),
    english: 'Control flow graph',
    question: T('程序为什么会走向另一条路？'),
    intro: T(
      '有了 if 和 while，程序不再只从上往下走。这里把指令切成一段段连续执行的基本块，再用箭头连成控制流图。改改 if 条件或循环次数，逐块回放，看这次实际走了哪条边，在哪里汇合、从哪里离开循环。',
    ),
    chapter: '06',
    minutes: 15,
    icon: '◇',
    color: 'blue',
    walkthrough: [
      {
        title: T('有了跳转，程序就不只往下走'),
        body: T(
          '实验 04 里，if 和 while 变成了标签与跳转。一长串带 goto 的指令，很难一眼看出会走哪条路。控制流（Control flow）说的就是“执行的先后路线”。把路线画成一张图，就清楚多了。',
        ),
      },
      {
        title: T('基本块：一口气执行完的一段'),
        body: T(
          '先把指令切成小段：每段从第一条进入，一路执行到最后一条，中间不会有别处跳进来，也不会中途跳出去。这样的一段叫基本块（Basic block）。切分规则很简单：程序的第一条、每个标签、每条跳转的下一条，都是一个新块的开始。',
        ),
        example: T(
          'v0_x = 5\nt0 = v0_x < 3\nifFalse t0 goto L0   ← B0 到此结束\nprint 1              ← B1 开始：跳转的下一条\ngoto L1\nL0:                  ← B2 开始：标签\nprint 2\nL1:                  ← B3 开始：标签\nprint v0_x',
        ),
        exampleLanguage: 'text',
      },
      {
        title: T('边：执行完一块，下一步去哪'),
        body: T(
          '块与块之间画箭头，表示“这块执行完，下一步可能去哪”。条件跳转有两条边：条件为真（true）和为假（false）；goto 是一条无条件边（jump）；块末没有跳转时，顺着落到下一块（next）。箭头从 A 指向 B 时，A 是 B 的前驱（Predecessor），B 是 A 的后继（Successor）。这些块和边合起来，就是控制流图（CFG，Control flow graph）。',
        ),
        example: 'B0 —true→  B1\nB0 —false→ B2\nB1 —jump→  B3\nB2 —next→  B3',
        exampleLanguage: 'text',
      },
      {
        title: T('if 的形状：分开，再汇合'),
        body: T(
          'if / else 在图上像一个菱形：条件块分出两条边，两个分支各走各的，最后汇合到同一个块，比如上例的 B3。一次运行只会走其中一条，但图上两条都要画，因为换一个输入，就可能走另一条。',
        ),
      },
      {
        title: T('while 的形状：回边'),
        body: T(
          'while 先在条件块里判断：为真就进入循环体，循环体末尾的 goto 跳回条件块再判断一次；为假就离开循环。这条从循环体指回条件块的边叫回边（Back edge），回边指向的条件块叫循环头（Loop header）。条件检查总比循环体多执行一次：最后一次检查失败，才会离开。',
        ),
        example: T(
          'int i = 0;\nwhile (i < 3) { i = i + 1; }\nprint(i);\n\nB0: v0_i = 0\nB1: L0: t0 = v0_i < 3; ifFalse t0 goto L1\nB2: t1 = v0_i + 1; v0_i = t1; goto L0   ← 回边 B2 → B1\nB3: L1: print v0_i',
        ),
        exampleLanguage: 'text',
      },
      {
        title: T('图画出所有可能，回放只走这一次'),
        body: T(
          '控制流图画出所有可能的路线，不管这次运行走没走。回放时，页面按虚拟机的真实执行一块一块前进，高亮这次实际经过的边。没经过的块不代表永远到不了，只是这次的输入没有走到那里。',
        ),
      },
    ],
    note: [
      {
        title: T('基本块：连续执行的一小段代码'),
        body: T(
          '基本块只有一个入口，跳转发生在块的末尾。先把 IR 的开头、标签位置、跳转后的指令标为首指令，再切分基本块。图上的方框是这些块；连线表示允许的下一步。标签和跳转地址来自实际生成的指令。',
        ),
      },
      {
        title: T('分支汇合，循环回到条件'),
        body: T(
          'if 的条件为 bool，运行时只进入真或假路径，随后汇合。while 先检查条件，条件为真时进入循环体，再沿回边重新判断；为假时退出。图包含所有可能的边，回放只高亮本次实际选择的一条边。',
        ),
      },
      {
        title: T('把结构和执行分开看'),
        body: T(
          '点击图中的块可检查完整 IR 和后继边；播放时看到执行后的变量与输出快照。循环会重复经过相同的块，但每次的变量状态可能不同。尚未经过的块不代表永远不可达。',
        ),
      },
    ],
    misconception: T(
      '不能把某条分支里算出的值，直接当成汇合以后的值：另一条路可能给出不同的值。实验 08 会讲怎样同时考虑所有可能走到这里的路。',
    ),
    limit: T(
      '支持 if / else、while、比较与嵌套块，主体必须用花括号；没有 break / continue、逻辑短路、函数与 SSA。每次最多执行 2000 条字节码；达到上限只表示本次回放暂停。',
    ),
    challenge: T(
      '先预测循环累加预设的输出。说明循环条件为什么比循环体多执行一次；把 i < 4 改成 i <= 4 后，经过哪些边、输出怎样变化？',
    ),
    answer: T(
      'i 从 1 开始，i < 4 执行 3 轮，sum 为 1 + 2 + 3 = 6。最后还要检查 i = 4 才能走 false 退出边，因此条件检查 4 次。改成 <= 后执行 4 轮，输出 10，条件检查 5 次。',
    ),
    quiz: {
      question: T('while 的条件第一次就是 false 时，循环体会执行几次？'),
      options: [T('0 次'), T('1 次'), T('仍然会一直执行')],
      correct: 0,
      explain: T('while 先判断条件，为 false 就直接走退出边；循环体可以一次都不执行。'),
    },
  },
  {
    id: 'dataflow',
    number: '08',
    title: T('数据流分析'),
    english: 'Dataflow analysis',
    question: T('跨过分支，还能确定一个常量吗？'),
    intro: T(
      '不运行程序，编译器能不能断定某个变量在某处一定是固定的值？它在控制流图上为每个块记下“已知事实”：遇到分支就合并，遇到循环就反复计算，直到不再变化。看两条路径怎样汇合，循环又怎样让常量变成“不确定”。',
    ),
    chapter: '07',
    minutes: 18,
    icon: '⋈',
    color: 'purple',
    walkthrough: [
      {
        title: T('回到优化：汇合处该信哪条路？'),
        body: T(
          '实验 05 的常量传播，在直线代码里从上往下读一遍就行。可是在 if 的汇合块里，变量的值可能来自两条路：一条路上 value = 7，另一条路上 value = 9，汇合以后就不能说它一定是 7。编译器不知道运行时会走哪条路，只能同时考虑所有可能到达这里的路。这种不运行程序、只看代码得出、对任何输入都成立的结论叫静态（Static）结论；运行一次看到的结果则只代表这一次。在控制流图上推算“每个位置能确定什么”，就叫数据流分析（Dataflow analysis）。',
        ),
      },
      {
        title: T('在每个块的入口和出口记下“事实”'),
        body: T(
          '分析为每个基本块记两张表：入口处的 IN 和出口处的 OUT。表里写的是关于每个变量的“事实”，分三档：⊥ 表示还没有信息（比如这条路还没分析到）；一个常数 c 表示确定就是这个值；⊤ 表示可能是不同的值，确定不了。从 IN 出发，按顺序处理块里的指令，就得到 OUT，做法和实验 05 一样。',
        ),
        example: T('B0 的 IN：  x = ⊤（还没赋值，值不确定）\n  v0_x = 5\nB0 的 OUT： x = 5'),
        exampleLanguage: 'text',
      },
      {
        title: T('汇合：把几条路的事实合在一起'),
        body: T(
          '一个块的 IN，由它所有前驱的 OUT 合并而来。规则是：都给出 7，合并后还是 7；一个给 7、一个给 9，就合并成 ⊤；某条路还是 ⊥（还没信息），先不算它。这样得到的结论对每一条路都成立，所以是安全的。宁可说“确定不了”，也不给出可能出错的结论，这种做法叫保守（Conservative）。',
        ),
        example: T('7 和 7 → 7\n7 和 9 → ⊤\n⊥ 和 7 → 7\n⊤ 和 7 → ⊤'),
        exampleLanguage: 'text',
      },
      {
        title: T('条件已知时，只走得通的那条边'),
        body: T(
          '如果条件本身就能算出来，比如 x = 5 时 x < 3 一定为假，那么真分支根本到不了。分析只启用“为假”那条边，真分支的块一直是 ⊥，被判定为不可达，它的事实也不会混进汇合处。这叫条件常量传播（Conditional constant propagation）。条件算不出来时，两条边都要启用。',
        ),
        example: T('int x = 5;\nif (x < 3) { print(1); } else { print(2); }\nprint(x);\n\n// 优化后只剩：\n// print 2\n// print 5'),
        exampleLanguage: 'c',
      },
      {
        title: T('循环：反复计算，直到不再变化'),
        body: T(
          '循环头有两个前驱：循环前的入口，和循环体末尾的回边。第一轮分析循环头时，回边那条路还是 ⊥，只看到 i = 0。分析完循环体，回边带来 i = 1；第二轮再合并：0 和 1 不同，变成 ⊤。只要还有事实在变，就再算一轮，直到所有块都不再改变。这个不再变化的状态叫不动点（Fixed point）。事实只会从 ⊥ 变成常数、再变成 ⊤，不会往回变，所以分析一定会停下来。',
        ),
        example: T('int i = 0;\nwhile (i < 3) { i = i + 1; }\n\n第 1 轮 循环头：i = 0（回边还没信息）\n第 2 轮 循环头：0 和 1 合并 → ⊤\n第 3 轮 没有任何变化：到达不动点'),
        exampleLanguage: 'text',
      },
      {
        title: T('反过来问：这个值以后还会被读吗？'),
        body: T(
          '删除无用写入，需要另一种分析：变量当前的值如果以后可能被读到，它就是活跃的（Live）。这要从程序末尾往前推，叫后向分析（Backward analysis）；常量传播顺着执行方向推，叫前向分析（Forward analysis）。一个块出口的活跃变量，是所有后继入口活跃变量的并集：只要有一条路会读，就算活跃。块入口的活跃变量再这样算：从出口的活跃变量里去掉本块赋过值的变量（DEF，入口处的旧值会被覆盖），再加上本块在赋值之前就要读的变量（USE）。面板把它写成 IN = USE ∪ (OUT − DEF)：− 是去掉，∪ 是合在一起，∅ 表示一个变量也没有。写入一个不活跃的变量，删掉也不影响结果。',
        ),
        example: T('int i = 0;\nwhile (i < 3) { i = i + 1; }\nprint(i);\n\n循环头入口：i 活跃（条件和 print 都要读它）'),
        exampleLanguage: 'text',
      },
      {
        title: T('顺着问：这个值是哪条赋值写的？'),
        body: T(
          '每条赋值叫一个定义（Definition）。在某处读 x，读到的值是哪条赋值写的？从某个定义出发，只要有一条路能走到这里、途中没有再给 x 赋值，就说这个定义能到达这里，这叫可达定义（Reaching definitions）。它和常量传播一样顺着执行方向推，是前向分析；合并时又和活跃变量一样取并集：任一条路带来，就算到达。块里最后写下的定义记作 GEN，被块里的赋值盖掉的同名旧定义记作 KILL，于是 OUT = GEN ∪ (IN − KILL)。读 x 时只有一条定义到达、而且写的是常数，就可以做常量传播；有两条以上，读到哪个值要看运行时走哪条路。',
        ),
        example: T('d0: x = 1\nif (…) { d1: x = 2 }\nprint(x)   // d0、d1 都可能到达\n\n常量传播：前向，按 ⊥ / 常数 / ⊤ 合并\n活跃变量：后向，取并集\n可达定义：前向，取并集'),
        exampleLanguage: 'text',
      },
    ],
    note: [
      {
        title: T('合并事实，需要同时考虑多条路径'),
        body: T(
          '本实验用三层信息表示变量：⊥ 是尚无信息，常量 c 表示确定的值，⊤ 表示不能确定唯一常量。两个前驱都给出 7，汇合后仍是 7；若分别给出 7 与 9，就合并为 ⊤。bool true 与整数 1 也不是同一个常量。',
        ),
      },
      {
        title: T('循环要求反复传播到不动点'),
        body: T(
          '先从入口出发，合并当前可能执行的边传来的 OUT，再顺序处理本块指令。常量条件只启用一条边，未知条件保守启用两条；启用不代表已经证明这条路径实际可走。回边加入后可能推翻早期常量；重新处理各块，直到事实和边都不再变化。这里没有借用 VM 本次运行的结果。',
        ),
      },
      {
        title: T('向后求活跃性，再删除无用写入'),
        body: T(
          '变量的当前值若可能沿后续路径被读取，它就是活跃的。各块的 OUT 合并后继 IN，IN 则加入本块使用并扣除本块定义。优化器在改写后的 CFG 上重新求解，清理无用复制；未折叠算术仍保留，以免吞掉除零或算术溢出。',
        ),
      },
    ],
    misconception: T(
      '循环实际跑完后 i 等于 2，不代表常量分析一定能证明它等于 2。这里的分析只记“确定的常数”或“确定不了”，不追踪取值范围或循环次数；⊤ 是保守结论，不是计算错误。',
    ),
    limit: T(
      '可变变量上的稠密条件常量传播、活跃性分析与可达定义；不是 LLVM 的稀疏 SSA 实现。可达定义只用来展示每处读取可能来自哪些赋值，不参与改写。最多 200 轮，未收敛则保留原始 IR。中间回放最多记录 240 次处理，最后一步仍展示完整结果。没有范围分析、SSA 或通用等价证明。',
    ),
    challenge: T(
      '运行“两条路径相同常量”，找到汇合后的 value。把 else 中的 7 改成 9，解释静态事实为什么变成 ⊤，而本次实际输出仍可能是 7。',
    ),
    answer: T(
      '循环让 i 的常量事实变成 ⊤，分析必须考虑 if 的两条路径。两边都赋 7 时，value 汇合为 7；其中一边变成 9 后，不能选任意一个值，必须合并成 ⊤。VM 本次走真分支而输出 7，只是一次执行，不能代替对所有路径的静态分析。',
    ),
    quiz: {
      question: T('两个可执行前驱分别给 x = 7 与 x = 9，汇合点的常量事实是什么？'),
      options: ['7', '9', T('⊤：无法确定唯一常量')],
      correct: 2,
      explain: T(
        '任一前驱都可能到达；没有额外证明时必须保留两种可能，不能只取一次运行的值。',
      ),
    },
  },
  dominanceLesson,
  automataLesson,
  grammarLesson,
  lrLesson,
  ssaLesson,
  minimizationLesson,
  outSsaLesson,
  functionsLesson,
  regallocLesson,
  scheduleLesson,
  redundancyLesson,
  gcLesson,
  ssaOptLesson,
  codegenLesson,
  interprocLesson,
  attributeLesson,
  loopOptLesson,
  preLesson,
  contextFreeLesson,
  irFormsLesson,
  pdgLesson,
  flowOptLesson,
  tailCallLesson,
  machinesLesson,
  activationLesson,
  escapeLesson,
  gengcLesson,
  lalrLesson,
  speculateLesson,
  vectorizeLesson,
  boundsLesson,
  backtrackLesson,
  closureLesson,
  typeInferLesson,
  flowCheckLesson,
  refcountLesson,
  safepointLesson,
  devirtLesson,
  aliasLesson,
  bursLesson,
  concurrentLesson,
  locksLesson,
  slpLesson,
  lcmLesson,
  ivelimLesson,
  recoveryLesson,
  memssaLesson,
  reassocLesson,
  precedenceLesson,
  coroutineLesson,
  genericsLesson,
  varianceLesson,
  desugarLesson,
  macroLesson,
  shapesLesson,
  lazyLesson,
  ignitionLesson,
  dispatchLesson,
  specializeLesson,
  seaNodesLesson,
  memoryModelLesson,
  actorsLesson,
  objectsLesson,
  lazyevalLesson,
  sqlqueryLesson,
  levelsLesson,
  pgenLesson,
  pycompileLesson,
  pyobjectLesson,
  tieredLesson,
  symtabLesson,
  exceptionsLesson,
  rewriteLesson,
  nullsafeLesson,
  linkingLesson,
  lookaheadLesson,
  lineendsLesson,
  tilesLesson,
  goschedLesson,
  ownershipLesson,
  borrowckLesson,
  matchingLesson,
  contractsLesson,
  provenLesson,
  traitsLesson,
  turbofanLesson,
];
export const flowPresets = [
  {
    id: 'branch',
    label: T('控制流 · 两条分支在哪里汇合'),
    code: 'int score = 75;\nint result = 0;\nif (score >= 60) {\n  result = 1;\n} else {\n  result = 2;\n}\nprint(result);',
    prediction: T('把 score 从 75 改成 40，哪条边会改变？两条路径在哪里汇合？'),
  },
  {
    id: 'loop',
    label: T('控制流 · 循环累加与回边'),
    code: 'int i = 1;\nint sum = 0;\nwhile (i < 4) {\n  sum = sum + i;\n  i = i + 1;\n}\nprint(sum);',
    prediction: T('输出是 6 还是 10？条件检查次数与循环体执行次数一样吗？'),
  },
  {
    id: 'zero-loop',
    label: T('对照 · 循环体一次都不执行'),
    code: 'int i = 4;\nwhile (i < 4) {\n  print(i);\n  i = i + 1;\n}\nprint(99);',
    prediction: T('图中存在的循环体，这次运行一定会经过吗？'),
  },
  {
    id: 'nested-flow',
    label: T('控制流 · 循环里的分支'),
    code: 'int i = 1;\nwhile (i <= 3) {\n  if (i == 2) {\n    print(20);\n  } else {\n    print(i);\n  }\n  i = i + 1;\n}',
    prediction: T('同一个 if 基本块，不同轮次会选择相同的边吗？'),
  },
  {
    id: 'unselected-error',
    label: T('对照 · 没有执行的除零'),
    code: 'bool ready = false;\nif (ready) {\n  print(1 / 0);\n} else {\n  print(42);\n}',
    prediction: T('语义合法的除零位于未选中的分支，本次运行会报错吗？'),
  },
  {
    id: 'loop-limit',
    label: T('回放边界 · 忘记更新循环变量'),
    code: 'int i = 0;\nwhile (i < 1) {\n  int unchanged = i;\n}\nprint(99);',
    prediction: T('条件一直为真时会怎样？回放上限能否证明程序永远不终止？'),
  },
];
export const dataflowPresets = [
  {
    id: 'merge-same',
    label: T('数据流 · 两条路径相同常量'),
    code: 'int i = 0;\nwhile (i < 2) {\n  i = i + 1;\n}\nint value = 0;\nif (i == 2) {\n  value = 7;\n} else {\n  value = 7;\n}\nprint(value);',
    prediction: T(
      '分析不能确定循环结束时的 i，但两个分支都给出 7。value 在汇合后还是常量吗？',
    ),
  },
  {
    id: 'merge-different',
    label: T('数据流 · 两条路径不同常量'),
    code: 'int i = 0;\nwhile (i < 2) {\n  i = i + 1;\n}\nint value = 0;\nif (i == 2) {\n  value = 7;\n} else {\n  value = 9;\n}\nprint(value);',
    prediction: T('本次输出还是 7，静态分析为什么不能直接传播 7？'),
  },
  {
    id: 'constant-branch',
    label: T('数据流 · 证明分支不可达'),
    code: 'bool ready = false;\nint value = 3;\nif (ready) {\n  value = 1 / 0;\n} else {\n  value = 7;\n}\nprint(value);',
    prediction: T(
      'ready 已知为 false，哪一条边能被证明不可执行？除零可以随该分支一起删除吗？',
    ),
  },
  {
    id: 'loop-facts',
    label: T('数据流 · 回边改变早期事实'),
    code: 'int i = 0;\nint fixed = 5;\nwhile (i < 3) {\n  i = i + 1;\n}\nprint(i + fixed);',
    prediction: T('回边合并后，i 与 fixed 的常量事实会一起消失吗？'),
  },
  {
    id: 'live-across-edge',
    label: T('数据流 · 跨边界的活跃变量'),
    code: 'int value = 7;\nint dead = 99;\nint i = 0;\nwhile (i < 2) {\n  if (i == 1) {\n    print(value);\n  }\n  i = i + 1;\n}',
    prediction: T('关闭常量传播后，value 的写入还能删除吗？dead 与 i 呢？'),
  },
  {
    id: 'reaching-defs',
    label: T('数据流 · 这个 x 是哪条赋值写的'),
    code: 'int x = 1;\nint y = 5;\nint n = 0;\nwhile (n < 3) {\n  if (n < 1) {\n    x = 2;\n  }\n  print(x);\n  n = n + 1;\n}\nprint(x + y);',
    prediction: T('最后的 x + y 里，x 可能来自哪几条赋值？y 呢？哪一个能做常量传播？'),
  },
];
export const presets = [
  {
    id: 'precedence',
    label: T('优先级 · 先乘后加'),
    code: 'int result = 2 + 3 * 4;\nprint(result);',
    prediction: T('先预测：输出是 14，还是 20？'),
  },
  {
    id: 'parentheses',
    label: T('括号 · 改写运算顺序'),
    code: 'int result = (2 + 3) * 4;\nprint(result);',
    prediction: T('只加了一对括号，AST 的根会变化吗？'),
  },
  {
    id: 'associativity',
    label: T('结合性 · 连续减法'),
    code: 'int result = 10 - 3 - 2;\nprint(result);',
    prediction: T('先预测：是 (10 - 3) - 2，还是 10 - (3 - 2)？'),
  },
  {
    id: 'keyword',
    label: T('最长匹配 · int 与 integer'),
    code: 'int integer = 12;\nprint(integer);',
    prediction: T('integer 会成为一个 Token，还是两个？'),
  },
  {
    id: 'shadow',
    label: T('作用域 · 同名变量'),
    code: 'int x = 10;\n{\n  int x = 20;\n  print(x);\n}\nprint(x);',
    prediction: T('两次输出是否一样？内部的 x 会修改外层吗？'),
  },
  {
    id: 'mutable',
    label: T('常量传播 · 重新赋值'),
    code: 'int x = 2;\nx = 5;\nint y = x * 3;\nprint(y);',
    prediction: T('x 被修改后，优化器会使用哪个常量？'),
  },
  {
    id: 'type-error',
    label: T('反例 · 类型不匹配'),
    code: 'int count = true;\nprint(count);',
    prediction: T('哪一个阶段会首先发现错误？'),
  },
  {
    id: 'undefined',
    label: T('反例 · 变量未声明'),
    code: 'int result = missing + 1;\nprint(result);',
    prediction: T('语法树能成功构建吗？'),
  },
  {
    id: 'syntax-error',
    label: T('反例 · 缺少分号'),
    code: 'int result = 2 + 3\nprint(result);',
    prediction: T('解析器在哪个 Token 处发现了问题？'),
  },
  {
    id: 'trap',
    label: T('优化边界 · 无用的除零'),
    code: 'int unused = 1 / 0;\nprint(42);',
    prediction: T('变量未被使用，除零指令能直接删掉吗？'),
  },
  {
    id: 'algebra',
    label: T('代数化简 · 不知道 x 也能化简'),
    code: 'int x = 1;\nint i = 0;\nwhile (i < 3) {\n  x = x * 2;\n  i = i + 1;\n}\nint a = x * 1;\nint b = a + 0;\nif (b - b == 0) {\n  print(b);\n} else {\n  print(0 - b);\n}',
    prediction: T('循环结束后，x 不是编译时能确定的常数。x * 1、a + 0、b - b 还能化简吗？else 分支会怎样？'),
  },
  {
    id: 'algebra-trap',
    label: T('代数化简 · x / x 不能写成 1'),
    code: 'int x = 3;\nint i = 0;\nwhile (i < 3) {\n  x = x - 1;\n  i = i + 1;\n}\nprint(x / x);',
    prediction: T('循环结束后 x 等于 0。数学上 x / x 等于 1，优化器能把它写成 1 吗？'),
  },
  ...flowPresets,
  ...dataflowPresets,
  ...dominancePresets,
  ...ssaPresets,
  ...outSsaPresets,
  ...regallocPresets,
  ...schedulePresets,
  ...redundancyPresets,
  ...loopOptPresets,
  ...prePresets,
  ...lcmPresets,
  ...ivelimPresets,
  ...reassocPresets,
  ...ssaOptPresets,
  ...irFormsPresets,
  ...pdgPresets,
  ...flowOptPresets,
  ...machinePresets,
];
export const defaultOptions = { fold: true, propagate: true, dead: true, algebra: true };
