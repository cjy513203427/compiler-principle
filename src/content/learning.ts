import type { Stage } from '../compiler/model';
import { T } from '../i18n';

export interface LearningRoute {
  id: string;
  title: string;
  description: string;
  stages: Stage[];
}

export const learningRoutes: LearningRoute[] = [
  {
    id: 'foundation',
    title: T('先跑通编译流程'),
    description: T('第一次阅读，从字符一直走到执行。沿用同一份 Mini C 程序，先建立全貌。'),
    stages: ['lex', 'parse', 'semantic', 'ir', 'optimize', 'vm'],
  },
  {
    id: 'frontend',
    title: T('词法与文法进阶'),
    description: T('熟悉词法和语法分析后，再看规则如何生成自动机与预测表，挨个试写法的回溯为什么浪费、提取左公因子以后怎样只看一个 Token，接着看移进规约表，看真实的编译器怎样用一张运算符表解析表达式，再看解析器碰到语法错误以后怎样跳过或补上 Token、接着检查后面的输入，然后回头给文法本身分类、看推导与歧义，然后在解析树上按属性文法计算类型和值，最后看 JavaScript 引擎怎样扫描得更快，又把用不到的函数先放一放。'),
    stages: ['automata', 'minimize', 'grammar', 'backtrack', 'lr', 'precedence', 'lalr', 'recovery', 'contextfree', 'attribute', 'lazy'],
  },
  {
    id: 'middle',
    title: T('程序表示与调用'),
    description: T(
      '先把同一段程序的语法树、三地址代码、字节码和汇编排在一起，比一比栈机和寄存器机执行同一棵语法树要几条指令，再画出控制流图、做数据流分析，顺着每条路径检查函数是否都有 return、变量读之前是否一定赋过值，然后从分支、数据流和支配关系画出程序依赖图并切片，接着走到 SSA，在 SSA 上做稀疏优化与复制合并，然后看消除 φ 与专用函数调用栈，再把函数写进函数里、看栈帧里的控制链接与访问链接，然后让函数可以当值返回，看闭包怎样带上外层函数的变量、哪些变量要放到堆上，接着看编译器怎样把能停在半路的函数改写成状态机，再一个类型都不写，看编译器怎样推断出每个名字的类型，再看同一个函数要处理大小不同的类型时该生成几份代码、装着猫的列表能不能当装着动物的列表用，然后把方便的写法一处一处改写成基本的写法、写出和 javac 一样的字节码，再让程序在编译时改写自己、看宏展开时名字为什么会认错，最后跨函数分析效果、传播常量与内联。',
    ),
    stages: ['irforms', 'machines', 'cfg', 'dataflow', 'flowcheck', 'dominance', 'pdg', 'ssa', 'ssaopt', 'outssa', 'functions', 'activation', 'closure', 'coroutine', 'typeinfer', 'generics', 'variance', 'desugar', 'macro', 'interproc'],
  },
  {
    id: 'backend',
    title: T('优化、后端与运行时'),
    description: T(
      '在数据流与循环分析之上消除重复计算、把循环里的乘法换成加法、再删掉只用来数轮数的变量、给一长串加法挑个好顺序、减少循环里的判断和跳转、补齐只在部分路径上算过的计算，在整张流图上找每个计算最早和最晚能放在哪里，再把值分到有限寄存器、重排指令，把互不影响的几轮循环合成一组、用一条向量指令一起算，没有循环时也把基本块里做同样事情的几条语句合成向量指令，证明循环里的下标不会越界、去掉数组的边界检查，算出每个指针可能指向谁、省掉多余的内存读写，再把整块内存也写成 SSA，沿着版本往回找每次读到的值是谁写的，或者干脆把函数变成一张节点图、最后才决定每个运算放在哪个基本块，然后把 IR 真正翻译成 x86-64 汇编，再看同一条语句有好几种翻译法时怎样保证挑到最省的一种、换一台机器又只要换一张规则表，并省掉函数调用的一部分开销；接着看运行时怎样回收不再使用的对象，以及编译器怎样判断对象不会逃逸、把它放进栈帧或拆成局部变量，怎样替引用计数插入加减、再省掉多余的那些，分代收集与增量收集又怎样缩短收集时的停顿，搬动对象的收集器又怎样靠编译器插入的安全点和栈图找到每一个旧地址，收集器和程序的几个线程同时运行时，写屏障又怎样保证不收走还在用的对象，逃逸分析又怎样找出只有一个线程拿得到的对象、去掉白加的锁，把紧挨着的锁合成一把，几个线程共用字段时，又为什么要靠锁、比较并交换和内存屏障才能得到该有的结果，或者干脆什么也不共用，只互相写信；最后看即时编译器怎样按运行时记下的次数只编译常走的那一边、推测落空时再退回解释器，又怎样按对象的类型统计把虚方法调用内联进来；JavaScript 的对象没有写明的类，V8 又怎样给它们配上隐藏类、记住每个属性放在第几格，它的字节码又怎样用一个累加器写得短、少读写内存；同一个函数有好几份实现时，再看 Julia 怎样按所有实参的类型选一份，又怎样按这些类型编译出专门的代码。',
    ),
    stages: ['cse', 'loopopt', 'ivelim', 'reassoc', 'flowopt', 'pre', 'lcm', 'regalloc', 'schedule', 'vectorize', 'slp', 'bounds', 'alias', 'memssa', 'seanodes', 'codegen', 'burs', 'tailcall', 'gc', 'escape', 'refcount', 'gengc', 'safepoint', 'concurrent', 'locks', 'memmodel', 'actors', 'speculate', 'devirt', 'shapes', 'ignition', 'dispatch', 'specialize'],
  },
];

// Suggestions are navigation aids, not gates. New labs must declare their connections here.
export const lessonConnections: Record<Stage, { before: Stage[]; after: Stage[] }> = {
  lex: { before: [], after: ['parse', 'automata'] },
  parse: { before: ['lex'], after: ['semantic', 'grammar'] },
  semantic: { before: ['parse'], after: ['ir', 'flowcheck'] },
  ir: { before: ['semantic'], after: ['optimize', 'cfg'] },
  optimize: { before: ['ir'], after: ['vm', 'dataflow'] },
  vm: { before: ['ir'], after: ['irforms', 'cfg', 'functions'] },
  cfg: { before: ['ir', 'vm'], after: ['dataflow', 'dominance'] },
  dataflow: { before: ['cfg'], after: ['cse', 'ssa', 'regalloc', 'flowcheck'] },
  dominance: { before: ['cfg'], after: ['pdg', 'ssa', 'cse'] },
  automata: { before: ['lex'], after: ['minimize'] },
  grammar: { before: ['parse'], after: ['backtrack', 'lr'] },
  lr: { before: ['grammar'], after: ['precedence', 'lalr', 'contextfree', 'attribute', 'semantic'] },
  ssa: { before: ['dominance', 'dataflow'], after: ['ssaopt', 'outssa'] },
  minimize: { before: ['automata'], after: ['grammar'] },
  outssa: { before: ['ssa', 'ssaopt'], after: ['regalloc', 'vm'] },
  functions: { before: ['vm', 'semantic'], after: ['activation', 'interproc', 'gc'] },
  regalloc: { before: ['dataflow', 'cse'], after: ['schedule', 'codegen'] },
  schedule: { before: ['regalloc', 'dataflow'], after: ['codegen', 'gc'] },
  cse: { before: ['dataflow', 'dominance'], after: ['loopopt', 'pre', 'regalloc', 'optimize'] },
  gc: { before: ['functions', 'schedule'], after: ['escape', 'refcount', 'gengc', 'vm'] },
  ssaopt: { before: ['ssa', 'outssa', 'dataflow'], after: ['regalloc', 'cse'] },
  codegen: { before: ['regalloc', 'schedule'], after: ['burs', 'tailcall', 'functions', 'gc'] },
  interproc: { before: ['functions', 'dataflow'], after: ['tailcall', 'optimize', 'codegen'] },
  attribute: { before: ['lr', 'semantic'], after: ['ir', 'typeinfer'] },
  loopopt: { before: ['cse', 'dataflow'], after: ['ivelim', 'flowopt', 'pre', 'regalloc', 'codegen'] },
  pre: { before: ['cse', 'ssa', 'outssa'], after: ['lcm', 'regalloc', 'ssaopt'] },
  contextfree: { before: ['lr', 'automata'], after: ['attribute', 'grammar'] },
  irforms: { before: ['vm', 'ir'], after: ['machines', 'cfg', 'codegen'] },
  pdg: { before: ['dominance', 'dataflow'], after: ['ssa', 'schedule'] },
  flowopt: { before: ['loopopt', 'dominance'], after: ['pre', 'schedule'] },
  tailcall: { before: ['interproc', 'codegen'], after: ['loopopt', 'gc'] },
  machines: { before: ['vm', 'irforms'], after: ['regalloc', 'functions', 'codegen'] },
  activation: { before: ['functions', 'machines'], after: ['closure', 'interproc', 'codegen', 'gc', 'escape'] },
  escape: { before: ['gc', 'interproc', 'activation'], after: ['refcount', 'locks', 'gengc', 'regalloc', 'optimize'] },
  gengc: { before: ['gc', 'escape'], after: ['safepoint', 'concurrent', 'codegen'] },
  lalr: { before: ['lr', 'grammar'], after: ['recovery', 'contextfree', 'attribute'] },
  speculate: { before: ['functions', 'interproc', 'dataflow'], after: ['devirt', 'escape', 'codegen', 'vm'] },
  vectorize: { before: ['schedule', 'flowopt', 'pdg'], after: ['slp', 'bounds', 'alias', 'codegen', 'machines', 'regalloc'] },
  bounds: { before: ['loopopt', 'cse', 'vectorize'], after: ['alias', 'speculate', 'codegen', 'flowopt'] },
  backtrack: { before: ['grammar', 'automata'], after: ['lr', 'contextfree'] },
  coroutine: { before: ['activation', 'dataflow', 'closure'], after: ['gc', 'regalloc', 'flowcheck', 'tailcall'] },
  closure: { before: ['activation', 'semantic'], after: ['coroutine', 'typeinfer', 'escape', 'gc', 'interproc'] },
  typeinfer: { before: ['closure', 'semantic', 'attribute'], after: ['generics', 'interproc', 'speculate'] },
  generics: { before: ['typeinfer', 'closure', 'functions'], after: ['variance', 'interproc', 'devirt', 'escape'] },
  variance: { before: ['generics', 'typeinfer', 'semantic'], after: ['desugar', 'devirt', 'interproc'] },
  desugar: { before: ['vm', 'semantic', 'generics'], after: ['macro', 'machines', 'interproc'] },
  macro: { before: ['desugar', 'parse', 'closure'], after: ['interproc', 'optimize'] },
  flowcheck: { before: ['semantic', 'cfg', 'dataflow'], after: ['dominance', 'closure', 'typeinfer'] },
  refcount: { before: ['gc', 'escape', 'dataflow'], after: ['gengc', 'interproc', 'speculate'] },
  safepoint: { before: ['gengc', 'gc', 'dataflow'], after: ['concurrent', 'speculate', 'regalloc'] },
  devirt: { before: ['interproc', 'speculate', 'escape'], after: ['shapes', 'tailcall', 'codegen', 'bounds'] },
  lazy: { before: ['lex', 'parse', 'closure'], after: ['recovery', 'machines', 'shapes', 'ignition'] },
  ignition: { before: ['machines', 'activation', 'shapes'], after: ['regalloc', 'speculate', 'codegen'] },
  dispatch: { before: ['devirt', 'shapes', 'variance'], after: ['specialize', 'generics', 'speculate'] },
  specialize: { before: ['dispatch', 'typeinfer', 'dataflow'], after: ['speculate', 'interproc', 'generics'] },
  seanodes: { before: ['pdg', 'lcm', 'memssa'], after: ['schedule', 'escape', 'speculate'] },
  memmodel: { before: ['locks', 'schedule', 'loopopt'], after: ['actors', 'concurrent', 'coroutine'] },
  actors: { before: ['memmodel', 'tailcall', 'gengc'], after: ['coroutine', 'safepoint', 'closure'] },
  shapes: { before: ['devirt', 'speculate', 'gc'], after: ['typeinfer', 'escape', 'codegen'] },
  alias: { before: ['dataflow', 'cse', 'vectorize'], after: ['memssa', 'escape', 'interproc', 'codegen'] },
  burs: { before: ['codegen', 'grammar', 'irforms'], after: ['tailcall', 'regalloc', 'schedule'] },
  concurrent: { before: ['gengc', 'safepoint', 'gc'], after: ['locks', 'refcount', 'escape', 'speculate'] },
  locks: { before: ['escape', 'concurrent', 'refcount'], after: ['interproc', 'speculate', 'devirt'] },
  slp: { before: ['vectorize', 'flowopt', 'schedule'], after: ['alias', 'codegen', 'regalloc'] },
  lcm: { before: ['pre', 'cse', 'dataflow'], after: ['regalloc', 'loopopt', 'speculate'] },
  ivelim: { before: ['loopopt', 'dataflow', 'optimize'], after: ['regalloc', 'gc', 'flowopt'] },
  reassoc: { before: ['optimize', 'cse', 'loopopt'], after: ['pre', 'vectorize', 'schedule'] },
  precedence: { before: ['parse', 'grammar', 'lr'], after: ['lalr', 'recovery', 'contextfree'] },
  recovery: { before: ['grammar', 'lr', 'lalr'], after: ['contextfree', 'semantic', 'attribute'] },
  memssa: { before: ['alias', 'ssa', 'cse'], after: ['codegen', 'loopopt', 'pre'] },
};
