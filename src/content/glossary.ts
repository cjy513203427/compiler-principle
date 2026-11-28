import type { Stage } from '../compiler/model';
import { T } from '../i18n';

export interface GlossaryEntry {
  /** The term as shown; Chinese source text, translated by the catalog. */
  term: string;
  /** Standard English name, shown next to the term on non-English pages. */
  english: string;
  /** The lab whose step-by-step reading first explains the term. */
  lab: Stage;
  definition: string;
}

// Ordered like the labs, and within a lab like its walkthrough. glossary.test.ts checks that
// every term really appears in the walkthrough of the lab it points to.
export const glossary: GlossaryEntry[] = [
  { lab: 'lex', term: T('编译器'), english: 'Compiler', definition: T('把人写的源程序一站一站翻译成机器能执行的形式的程序。') },
  { lab: 'lex', term: T('词法分析'), english: 'Lexical analysis', definition: T('编译的第一站：把源码里的一串字符切成一个个词（Token）。') },
  { lab: 'lex', term: T('扫描器'), english: 'Scanner', definition: T('做词法分析的程序，从左到右一个字符一个字符地读。') },
  { lab: 'lex', term: 'Token', english: 'Token', definition: T('源码里切出来的一个“词”，也叫记号。它记下类别（关键字、名字、数字……）、原文和在源码里的位置。') },
  { lab: 'lex', term: T('词素'), english: 'Lexeme', definition: T('Token 在源码里的原文，比如 total、12。') },
  { lab: 'lex', term: T('标识符'), english: 'Identifier', definition: T('程序员起的名字，比如变量名 total。') },
  { lab: 'lex', term: T('有限自动机'), english: 'Finite automaton', definition: T('由若干状态组成、每读一个字符就按规则换到下一个状态的机器；扫描器就是一台有限自动机。') },
  { lab: 'lex', term: T('最长匹配'), english: 'Longest match', definition: T('扫描器一直读到当前的词接不上为止，再决定它是什么，所以 integer 是一个名字，不是 int 加 eger。') },
  { lab: 'lex', term: T('关键字'), english: 'Keyword', definition: T('语言预留了特殊含义的词，如 int、if、while。') },
  { lab: 'lex', term: 'EOF', english: 'End of file', definition: T('扫描器在最后补上的特殊 Token，表示输入到此结束。') },

  { lab: 'parse', term: T('语法分析'), english: 'Syntax analysis (parsing)', definition: T('编译的第二站：按文法把 Token 组装成语法树，确定谁先算、谁是谁的一部分。') },
  { lab: 'parse', term: T('解析器'), english: 'Parser', definition: T('做语法分析的程序。') },
  { lab: 'parse', term: T('抽象语法树'), english: 'Abstract syntax tree (AST)', definition: T('表示程序结构的树：叶子是数字和名字，节点是运算，越深的运算越先算；括号、分号这些外壳不成为节点。') },
  { lab: 'parse', term: T('文法'), english: 'Grammar', definition: T('描述“一段程序由哪些部分、按什么方式组成”的一组规则。') },
  { lab: 'parse', term: T('递归下降'), english: 'Recursive descent', definition: T('给文法的每一层写一个函数、函数顺着文法一层层往下调用的解析方法。') },
  { lab: 'parse', term: T('左结合'), english: 'Left associativity', definition: T('同一级的运算从左往右结合：10 - 3 - 2 是 (10 - 3) - 2。') },

  { lab: 'semantic', term: T('语义分析'), english: 'Semantic analysis', definition: T('编译的第三站：检查程序的意思，比如名字有没有声明、类型是否匹配。') },
  { lab: 'semantic', term: T('符号表'), english: 'Symbol table', definition: T('登记已声明的名字、类型和所在作用域的表；用到名字时就来这里查。') },
  { lab: 'semantic', term: T('作用域'), english: 'Scope', definition: T('一个名字能被看见的范围；本语言里每对 { } 开出一层新的作用域。') },
  { lab: 'semantic', term: T('遮蔽'), english: 'Shadowing', definition: T('内层作用域声明了同名变量，暂时挡住外层的那个。') },
  { lab: 'semantic', term: T('类型检查'), english: 'Type checking', definition: T('检查每个值的类型用得对不对，比如 + 两边必须都是 int，if 的条件必须是 bool。') },
  { lab: 'semantic', term: T('安全整数范围'), english: 'Safe integer range', definition: T('本语言 int 的取值范围 ±(2^53 − 1)；运行时算出范围外的结果会报错。') },
  { lab: 'semantic', term: T('算术溢出'), english: 'Arithmetic overflow', definition: T('运算结果超出安全整数范围，程序会报错停下。和寄存器分配里的“溢出”（Spill）不是一回事。') },

  { lab: 'ir', term: T('中间表示'), english: 'Intermediate representation (IR)', definition: T('介于源码和机器码之间的程序表示，也叫中间代码；优化和分析都在它上面做。') },
  { lab: 'ir', term: T('三地址代码'), english: 'Three-address code', definition: T('每条指令最多做一次运算的 IR，写成“目标 = 输入 运算 输入”。') },
  { lab: 'ir', term: T('临时变量'), english: 'Temporary', definition: T('编译器为算到一半的结果新造的名字，如 t0、t1。') },
  { lab: 'ir', term: T('后序遍历'), english: 'Post-order traversal', definition: T('先处理孩子、再处理自己的遍历顺序；翻译表达式时用它保证先算出操作数。') },
  { lab: 'ir', term: T('标签'), english: 'Label', definition: T('IR 里标记一个位置的名字，如 L0:，供跳转使用。') },
  { lab: 'ir', term: T('跳转'), english: 'Jump', definition: T('让下一条执行的不再是紧挨着的那条指令，如 goto L1、ifFalse t0 goto L0。') },

  { lab: 'optimize', term: T('优化'), english: 'Optimization', definition: T('在不改变可观察行为的前提下改写代码，让它少做事。') },
  { lab: 'optimize', term: T('可观察行为'), english: 'Observable behavior', definition: T('程序在外面看得到的效果：输出了什么、按什么顺序，以及会不会报错、在哪里报错。') },
  { lab: 'optimize', term: T('常量传播'), english: 'Constant propagation', definition: T('把已知的常数值直接代进用到它的地方。') },
  { lab: 'optimize', term: T('常量折叠'), english: 'Constant folding', definition: T('在编译时就把常数运算算好，比如把 2 * 3 写成 6。') },
  { lab: 'optimize', term: T('无用代码删除'), english: 'Dead code elimination', definition: T('删掉结果没人读、删了也不影响可观察行为的指令；可能报错的运算要保留。') },

  { lab: 'vm', term: T('虚拟机'), english: 'Virtual machine (VM)', definition: T('用程序模拟出来的一台计算机，有自己的一套指令。') },
  { lab: 'vm', term: T('字节码'), english: 'Bytecode', definition: T('虚拟机执行的指令。') },
  { lab: 'vm', term: T('栈'), english: 'Stack', definition: T('只能从顶上放入、从顶上取出的存放方式：后放进去的先取出来。') },
  { lab: 'vm', term: T('操作数栈'), english: 'Operand stack', definition: T('虚拟机暂存计算中间值的栈；指令默认从栈顶取操作数。') },
  { lab: 'vm', term: T('局部变量表'), english: 'Local-variable table', definition: T('虚拟机存放变量值的地方；STORE 写入、LOAD 读出。') },
  { lab: 'vm', term: T('程序计数器'), english: 'Program counter (PC)', definition: T('记住下一条要执行哪条指令；跳转就是改它的值。') },

  { lab: 'cfg', term: T('控制流'), english: 'Control flow', definition: T('程序执行的先后路线。') },
  { lab: 'cfg', term: T('基本块'), english: 'Basic block', definition: T('从第一条进入、一路执行到最后一条，中间不会跳进跳出的一段指令。') },
  { lab: 'cfg', term: T('前驱'), english: 'Predecessor', definition: T('控制流图里箭头从 A 指向 B 时，A 是 B 的前驱。') },
  { lab: 'cfg', term: T('后继'), english: 'Successor', definition: T('控制流图里箭头从 A 指向 B 时，B 是 A 的后继。') },
  { lab: 'cfg', term: T('控制流图'), english: 'Control-flow graph (CFG)', definition: T('以基本块为点、以“执行完可能去哪”为箭头画成的图。') },
  { lab: 'cfg', term: T('回边'), english: 'Back edge', definition: T('从循环体指回循环条件的边；严格的判定方法见实验 09。') },

  { lab: 'dataflow', term: T('数据流分析'), english: 'Dataflow analysis', definition: T('不运行程序，在控制流图上推算每个位置能确定什么的方法。') },
  { lab: 'dataflow', term: T('事实'), english: 'Fact', definition: T('分析在某个位置对变量得出的结论：⊥（还没信息）、确定的常数，或 ⊤（不确定）。') },
  { lab: 'dataflow', term: T('条件常量传播'), english: 'Conditional constant propagation', definition: T('传播常量的同时判断分支条件，只沿着走得通的边传播。') },
  { lab: 'dataflow', term: T('不动点'), english: 'Fixed point', definition: T('反复计算，直到结果不再变化时的状态。') },
  { lab: 'dataflow', term: T('活跃'), english: 'Live', definition: T('变量当前的值以后还可能被读到，它就是活跃的。') },
  { lab: 'dataflow', term: T('前向分析'), english: 'Forward analysis', definition: T('顺着执行方向推算的分析，比如常量传播。') },
  { lab: 'dataflow', term: T('后向分析'), english: 'Backward analysis', definition: T('从程序末尾往前推算的分析，比如活跃变量分析。') },

  { lab: 'dominance', term: T('支配'), english: 'Dominance', definition: T('从入口到 B 的每一条路径都经过 A，就说 A 支配 B。') },
  { lab: 'dominance', term: T('直接支配者'), english: 'Immediate dominator', definition: T('除了自己以外，离一个块最近的支配者。') },
  { lab: 'dominance', term: T('支配树'), english: 'Dominator tree', definition: T('把每个块挂在它的直接支配者下面得到的树。') },
  { lab: 'dominance', term: T('自然循环'), english: 'Natural loop', definition: T('由回边 latch → header（header 支配 latch）倒着收集到的块组成的循环。') },
  { lab: 'dominance', term: T('支配边界'), english: 'Dominance frontier', definition: T('A 支配它的某个前驱、却不严格支配它本身的那些块，也就是不同路径的值相遇的地方。') },
  { lab: 'dominance', term: T('严格支配'), english: 'Strict dominance', definition: T('支配，并且不是同一个块。') },

  { lab: 'automata', term: T('正则表达式'), english: 'Regular expression (regex)', definition: T('描述一类字符串的写法，比如 [0-9]+ 表示一串数字。') },
  { lab: 'automata', term: T('ε 边'), english: 'ε-edge', definition: T('不读任何字符就能走过去的边。') },
  { lab: 'automata', term: 'NFA', english: 'Nondeterministic finite automaton', definition: T('不确定的有限自动机：同一个字符可能有几条路可走，还有不读字符就能走的 ε 边。') },
  { lab: 'automata', term: T('回溯'), english: 'Backtracking', definition: T('先挑一条路试，走不通再退回来换一条。') },
  { lab: 'automata', term: T('ε-闭包'), english: 'ε-closure', definition: T('从一组状态出发，只走 ε 边能到达的全部状态。') },
  { lab: 'automata', term: 'DFA', english: 'Deterministic finite automaton', definition: T('确定的有限自动机：每读一个字符只有一条路可走。') },
  { lab: 'automata', term: T('子集构造'), english: 'Subset construction', definition: T('把“NFA 可能同时所在的一组状态”当成一个 DFA 状态，由 NFA 造出 DFA 的方法。') },

  { lab: 'grammar', term: T('产生式'), english: 'Production', definition: T('形如“名字 -> 写法”的文法规则，说明左边的名字可以展开成右边。') },
  { lab: 'grammar', term: T('非终结符'), english: 'Nonterminal', definition: T('在产生式左边出现过、还能继续展开的名字。') },
  { lab: 'grammar', term: T('终结符'), english: 'Terminal', definition: T('不能再展开的符号，也就是 Token。') },
  { lab: 'grammar', term: T('开始符号'), english: 'Start symbol', definition: T('第一条产生式左边的名字，代表一整段要解析的输入。') },
  { lab: 'grammar', term: T('FIRST 集合'), english: 'FIRST set', definition: T('一种写法可能以哪些 Token 开头。') },
  { lab: 'grammar', term: T('FOLLOW 集合'), english: 'FOLLOW set', definition: T('一个名字后面可能紧跟哪些 Token。') },
  { lab: 'grammar', term: 'LL(1)', english: 'LL(1)', definition: T('从左往右读、总是先展开最左边、只预读 1 个 Token 来选择规则的分析方法。') },
  { lab: 'grammar', term: T('冲突'), english: 'Conflict', definition: T('分析表的同一格里有两种动作，只看一个 Token 选不出来。') },
  { lab: 'grammar', term: T('左递归'), english: 'Left recursion', definition: T('产生式右边一开头就是左边的名字自己，如 add -> add + mul；递归下降会因此无限递归。') },

  { lab: 'lr', term: T('移进'), english: 'Shift', definition: T('把下一个 Token 放进工作区（栈）。') },
  { lab: 'lr', term: T('规约'), english: 'Reduce', definition: T('工作区顶上凑齐一条产生式的右边时，把它们合成左边的名字。') },
  { lab: 'lr', term: T('最右推导'), english: 'Rightmost derivation', definition: T('每次都展开最右边那个名字的推导；把规约的顺序倒过来就是它。') },
  { lab: 'lr', term: T('项目'), english: 'Item', definition: T('在产生式右边加一个点、标出已经认出多少的写法，如 add -> add · + mul。') },
  { lab: 'lr', term: 'SLR(1)', english: 'Simple LR(1)', definition: T('点走到末尾时，只有下一个 Token 在左边名字的 FOLLOW 集合里才规约的 LR 分析方法。') },

  { lab: 'ssa', term: T('静态单赋值'), english: 'Static single assignment (SSA)', definition: T('每个名字在代码里只在一处被赋值的写法；变量每被赋值一处就换一个版本名。') },
  { lab: 'ssa', term: 'φ', english: 'Phi function', definition: T('放在汇合块开头的特殊赋值，按“刚从哪个前驱来”选出对应的版本。') },
  { lab: 'ssa', term: T('版本栈'), english: 'Version stack', definition: T('SSA 重命名时为每个变量记录当前可见版本的栈，沿支配树进出时压入、弹出。') },

  { lab: 'minimize', term: T('区分后缀'), english: 'Distinguishing suffix', definition: T('让两个状态得出不同结果的一段后续输入，证明它们不能合并。') },
  { lab: 'minimize', term: T('广度优先搜索'), english: 'Breadth-first search (BFS)', definition: T('先试所有长度为 1 的可能，再试长度为 2 的，一层层往外找的搜索方法。') },
  { lab: 'minimize', term: T('状态积'), english: 'Product construction', definition: T('把两台机器的状态两两配对、让它们同时读同一份输入的做法。') },

  { lab: 'outssa', term: T('并行复制'), english: 'Parallel copy', definition: T('一组同时发生的复制，右边读到的都是这组复制开始之前的旧值。') },
  { lab: 'outssa', term: T('关键边'), english: 'Critical edge', definition: T('起点有多条出边、终点有多条入边的边；要在这条边上放复制，得在中间插入一个新块。') },

  { lab: 'functions', term: T('函数'), english: 'Function', definition: T('有名字的一段代码，可以传入参数调用它，再用 return 交回结果。') },
  { lab: 'functions', term: T('形参'), english: 'Parameter', definition: T('定义函数时写在括号里的变量。') },
  { lab: 'functions', term: T('实参'), english: 'Argument', definition: T('调用函数时实际传进去的值。') },
  { lab: 'functions', term: T('返回值'), english: 'Return value', definition: T('函数用 return 交回调用处的结果。') },
  { lab: 'functions', term: T('栈帧'), english: 'Stack frame', definition: T('一次尚未结束的调用所占的一层，保存它的局部变量和返回位置。') },
  { lab: 'functions', term: T('调用栈'), english: 'Call stack', definition: T('所有尚未返回的调用的栈帧叠成的栈；最后开始的调用最先结束。') },
  { lab: 'functions', term: T('签名'), english: 'Signature', definition: T('函数的返回类型、名字和每个形参的类型。') },

  { lab: 'regalloc', term: T('寄存器'), english: 'Register', definition: T('CPU 内部数量很少、读写最快的存储位置。') },
  { lab: 'regalloc', term: T('寄存器分配'), english: 'Register allocation', definition: T('为每个值找一个寄存器；放不下的值溢出到内存。') },
  { lab: 'regalloc', term: T('溢出'), english: 'Spill', definition: T('值放不进寄存器，只好存到内存的栈槽里，用时再读回来；和实验 03 的算术溢出不是一回事。') },
  { lab: 'regalloc', term: T('栈槽'), english: 'Stack slot', definition: T('内存里为一个溢出的值预留的一格。') },
  { lab: 'regalloc', term: T('寄存器压力'), english: 'Register pressure', definition: T('某个位置同时活跃的值的个数；超过寄存器的个数就必定有值溢出。') },
  { lab: 'regalloc', term: T('干涉边'), english: 'Interference edge', definition: T('两个值同时活跃、不能共用一个寄存器时，在干涉图里给它们连的边。') },
  { lab: 'regalloc', term: T('图着色'), english: 'Graph coloring', definition: T('用 K 种颜色给干涉图着色、相邻点颜色不同，对应把值分到 K 个寄存器。') },
  { lab: 'regalloc', term: T('度数'), english: 'Degree', definition: T('图中一个点连着几条边，也就是有几个邻居。') },
  { lab: 'regalloc', term: T('线性扫描'), english: 'Linear scan', definition: T('把每个值活跃的范围排成区间，按程序顺序扫一遍、依次发放寄存器的分配方法。') },

  { lab: 'schedule', term: T('周期'), english: 'Cycle', definition: T('CPU 工作的一拍。') },
  { lab: 'schedule', term: T('流水线'), english: 'Pipeline', definition: T('让多条指令重叠执行的 CPU 结构；一条指令的结果可能要过几个周期才能用。') },
  { lab: 'schedule', term: T('空转'), english: 'Stall', definition: T('下一条指令要用的结果还没准备好，只能白白等待的周期。') },
  { lab: 'schedule', term: T('真依赖'), english: 'True dependence (RAW)', definition: T('后一条指令要读前一条写入的值，必须等它算完。') },
  { lab: 'schedule', term: T('反依赖'), english: 'Anti-dependence (WAR)', definition: T('后一条指令会覆盖前一条还要读的位置，不能抢到它前面。') },
  { lab: 'schedule', term: T('输出依赖'), english: 'Output dependence (WAW)', definition: T('两条指令写同一个位置，先后不能颠倒。') },
  { lab: 'schedule', term: T('关键路径'), english: 'Critical path', definition: T('到块结束为止最长的一串依赖，决定至少要花多少周期。') },
  { lab: 'schedule', term: T('列表调度'), english: 'List scheduling', definition: T('每个周期从已经就绪的指令里挑一条（关键路径最长的）发出的排序方法。') },
  { lab: 'schedule', term: T('窥孔优化'), english: 'Peephole optimization', definition: T('用一个小窗口滑过代码，把固定的低效写法换成更好的写法。') },

  { lab: 'cse', term: T('可用表达式'), english: 'Available expression', definition: T('从入口到这里的每条路径上都算过、而且操作数没被改写的表达式。') },
  { lab: 'cse', term: T('部分冗余'), english: 'Partial redundancy', definition: T('只在部分路径上算过的重复计算。') },
  { lab: 'cse', term: T('值编号'), english: 'Value numbering', definition: T('给每个值一个编号，能看出名字不同、值却相同的计算。') },
  { lab: 'cse', term: T('公共子表达式消除'), english: 'Common subexpression elimination (CSE)', definition: T('已经算过的表达式不再重算，直接复用之前的结果。') },
  { lab: 'cse', term: T('循环不变代码外提'), english: 'Loop-invariant code motion', definition: T('把每一轮结果都一样的计算挪到循环前面，只算一次。') },

  { lab: 'gc', term: T('对象'), english: 'Object', definition: T('程序运行时申请的一块存放数据的内存。') },
  { lab: 'gc', term: T('堆'), english: 'Heap', definition: T('存放对象的内存区域。') },
  { lab: 'gc', term: T('引用'), english: 'Reference', definition: T('指向对象的值，可以理解成“对象在哪里”的地址。') },
  { lab: 'gc', term: T('垃圾收集'), english: 'Garbage collection (GC)', definition: T('自动找出不再用的对象，把它们的空间还给堆。') },
  { lab: 'gc', term: T('根'), english: 'Root', definition: T('程序能直接拿到的引用，比如变量里的引用；从根走不到的对象就是垃圾。') },
  { lab: 'gc', term: T('引用计数'), english: 'Reference counting', definition: T('为每个对象记录有多少引用指向它，降到 0 就立即回收。') },
  { lab: 'gc', term: T('三色标记'), english: 'Tri-color marking', definition: T('用白、灰、黑三种颜色区分“还没找到”“待检查”“已检查完”的对象，找出所有可达对象。') },
  { lab: 'gc', term: T('标记-清除'), english: 'Mark-sweep', definition: T('先标记从根能到达的对象，再回收所有没被标记的对象。') },
  { lab: 'gc', term: T('碎片'), english: 'Fragmentation', definition: T('空闲空间散落在对象之间，总量够却放不下一块较大的对象。') },
  { lab: 'gc', term: T('标记-整理'), english: 'Mark-compact', definition: T('标记以后把存活对象挪到一端，让空闲空间连成一片。') },
  { lab: 'gc', term: T('停止-拷贝'), english: 'Stop-and-copy', definition: T('把存活对象拷到另一半空间，原来那一半整个空出来。') },
  { lab: 'gc', term: T('追踪式收集'), english: 'Tracing GC', definition: T('从根出发沿引用追踪、找出存活对象的收集方法的总称，如标记-清除。') },
  { lab: 'gc', term: T('安全点'), english: 'Safepoint', definition: T('程序里事先约好、可以安全暂停下来做收集的位置。') },

  { lab: 'ssaopt', term: T('稠密分析'), english: 'Dense analysis', definition: T('每轮扫描全部块、在每个块维护一张完整变量表的分析做法。') },
  { lab: 'ssaopt', term: T('格值'), english: 'Lattice value', definition: T('分析给每个值记的三档结论：⊥、常数 c、⊤。') },
  { lab: 'ssaopt', term: T('def-use 链'), english: 'Def-use chain', definition: T('从一个定义直接连到所有读取它的地方的连线。') },
  { lab: 'ssaopt', term: T('稀疏分析'), english: 'Sparse analysis', definition: T('某个值变化时只沿 def-use 链通知用到它的地方，不重扫整张图的分析做法。') },
  { lab: 'ssaopt', term: T('稀疏条件常量传播'), english: 'Sparse conditional constant propagation (SCCP)', definition: T('在 SSA 上同时追踪哪些边可走、每个版本是什么常量的稀疏分析。') },
  { lab: 'ssaopt', term: T('丢失复制问题'), english: 'Lost-copy problem', definition: T('盲目把复制两端合成一个名字时，新值提前覆盖了还要用的旧值。') },
  { lab: 'ssaopt', term: T('保守复制合并'), english: 'Conservative coalescing', definition: T('只有复制两端从不同时活跃（干涉图里没有边）时，才把它们合成一个名字。') },

  { lab: 'codegen', term: T('汇编'), english: 'Assembly', definition: T('机器指令的文字写法，一行通常是一条指令。') },
  { lab: 'codegen', term: T('立即数'), english: 'Immediate', definition: T('直接写在指令里的数字。') },
  { lab: 'codegen', term: T('标志位'), english: 'Flags', definition: T('cmp 等指令记下比较结果的地方，后面的条件跳转据此决定跳不跳。') },
  { lab: 'codegen', term: T('最大吞进'), english: 'Maximal munch', definition: T('选指令时每次挑能覆盖表达式树上最多节点的指令模式。') },
  { lab: 'codegen', term: T('未定义行为'), english: 'Undefined behavior', definition: T('语言标准不规定后果的情况，编译器可以假设它不会发生，比如 C 的有符号整数溢出。') },
  { lab: 'codegen', term: T('调用约定'), english: 'Calling convention', definition: T('函数调用双方事先约好的规矩：参数和返回值放在哪，哪些寄存器在调用后可能被改掉。') },
  { lab: 'codegen', term: T('调用者保存寄存器'), english: 'Caller-saved register', definition: T('被调函数可以随意改写的寄存器；调用者之后还要用，就得自己先保存。') },
  { lab: 'codegen', term: T('被调者保存寄存器'), english: 'Callee-saved register', definition: T('被调函数要用就必须先保存、返回前恢复的寄存器，所以它的值能跨过调用。') },
  { lab: 'codegen', term: T('预着色'), english: 'Precoloring', definition: T('把必须使用的物理寄存器当作已经着好色的点放进干涉图。') },
  { lab: 'codegen', term: T('序曲'), english: 'Prologue', definition: T('函数开头固定的准备代码，比如保存要用的寄存器、留出栈槽。') },
  { lab: 'codegen', term: T('尾声'), english: 'Epilogue', definition: T('函数结尾固定的收尾代码，恢复寄存器后返回。') },

  { lab: 'interproc', term: T('调用图'), english: 'Call graph', definition: T('每个函数是一个点、每处调用是一条边的图。') },
  { lab: 'interproc', term: T('强连通分量'), english: 'Strongly connected component (SCC)', definition: T('图中互相可达的一组点；在调用图里就是互相递归的函数。') },
  { lab: 'interproc', term: T('纯函数'), english: 'Pure function', definition: T('不输出、不会报错、一定会结束的函数；调用它只是为了拿到结果。') },
  { lab: 'interproc', term: T('效果摘要'), english: 'Effect summary', definition: T('为每个函数总结的效果：会不会输出、可能报错、可能停不下来。') },
  { lab: 'interproc', term: T('跨过程常量传播'), english: 'Interprocedural constant propagation', definition: T('在所有调用点合并实参，把常量传进函数内部继续传播。') },
  { lab: 'interproc', term: T('内联'), english: 'Inlining', definition: T('把一次调用替换成被调函数的函数体。') },
];
