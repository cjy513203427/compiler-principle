import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type Compilation } from '../compiler';
import { analyzeActivation } from '../compiler/activation';
import { analyzeAttributes } from '../compiler/attribute';
import { analyzeAutomata } from '../compiler/automata';
import { analyzeContextFree } from '../compiler/contextfree';
import { defaultCodegenSettings } from '../compiler/codegen';
import { analyzeEscapeSource } from '../compiler/escape';
import { analyzeGenGcSource } from '../compiler/gengc';
import { analyzeLalr } from '../compiler/lalr';
import { analyzeSpeculation } from '../compiler/speculate';
import { analyzeVectorization } from '../compiler/vectorize';
import { analyzeBounds } from '../compiler/bounds';
import { analyzeBacktrack } from '../compiler/backtrack';
import { analyzeClosures } from '../compiler/closure';
import { analyzeTypeInference } from '../compiler/typeinfer';
import { analyzeFlow } from '../compiler/flowcheck';
import { analyzeRefcount } from '../compiler/refcount';
import { analyzeSafepoint } from '../compiler/safepoint';
import { analyzeDevirt } from '../compiler/devirt';
import { analyzeAlias } from '../compiler/alias';
import { analyzeBurs } from '../compiler/burs';
import { analyzeConcurrent } from '../compiler/concurrent';
import { analyzeLocks } from '../compiler/locks';
import { analyzeSlp } from '../compiler/slp';
import { analyzeRecovery } from '../compiler/recovery';
import { analyzePrecedence } from '../compiler/precedence';
import { analyzeCoroutines } from '../compiler/coroutine';
import { analyzeGenerics } from '../compiler/generics';
import { analyzeVariance } from '../compiler/variance';
import { analyzeSugar } from '../compiler/desugar';
import { analyzeMacros } from '../compiler/macro';
import { analyzeShapes } from '../compiler/shapes';
import { analyzeLazy } from '../compiler/lazy';
import { analyzeIgnition } from '../compiler/ignition';
import { analyzeDispatch } from '../compiler/dispatch';
import { analyzeSpecialize } from '../compiler/specialize';
import { analyzeSeaNodes } from '../compiler/seanodes';
import { analyzeMemory } from '../compiler/memmodel';
import { analyzeActors } from '../compiler/actors';
import { analyzeObjects } from '../compiler/cppobjects';
import { analyzeLazyEval } from '../compiler/lazyeval';
import { analyzeSqlQuery } from '../compiler/sqlquery';
import { analyzeLevels } from '../compiler/levels';
import { analyzePgen } from '../compiler/pgen';
import { analyzePycompile } from '../compiler/pycompile';
import { analyzePyobject } from '../compiler/pyobject';
import { analyzeTiered } from '../compiler/tiered';
import { analyzeSymtab } from '../compiler/symtab';
import { analyzeExceptions } from '../compiler/exceptions';
import { analyzeRewrite } from '../compiler/rewrite';
import { analyzeNullsafe } from '../compiler/nullsafe';
import { analyzeLinking } from '../compiler/linking';
import { analyzeLookahead } from '../compiler/lookahead';
import { analyzeLineends } from '../compiler/lineends';
import { analyzeTiles } from '../compiler/tiles';
import { analyzeGo } from '../compiler/gosched';
import { analyzeOwnership } from '../compiler/ownership';
import { analyzeBorrows } from '../compiler/borrowck';
import { analyzeMatching } from '../compiler/matching';
import { analyzeContracts } from '../compiler/contracts';
import { analyzeProven } from '../compiler/proven';
import { analyzeTraits } from '../compiler/traits';
import { analyzeTurbofan } from '../compiler/turbofan';
import { analyzeMemssa } from '../compiler/memssa';
import { analyzeFunctions } from '../compiler/functions';
import { analyzeGc } from '../compiler/gc';
import { analyzeGrammar } from '../compiler/grammar';
import { analyzeInterproc } from '../compiler/interproc';
import { analyzeTailCalls } from '../compiler/tailcall';
import { analyzeLr } from '../compiler/lr';
import { analyzeMinimization } from '../compiler/minimize';
import { analyzeCopyExperiment } from '../compiler/outssa';
import { defaultRegisterSettings } from '../compiler/regalloc';
import { extractMessages } from '../i18n/extract';
import { activationPresets } from './activation';
import { escapePresets } from './escape';
import { gengcPresets } from './gengc';
import { lalrPresets } from './lalr';
import { speculatePresets } from './speculate';
import { vectorizePresets } from './vectorize';
import { boundsPresets } from './bounds';
import { backtrackPresets } from './backtrack';
import { closurePresets } from './closure';
import { typeInferPresets } from './typeinfer';
import { flowCheckPresets } from './flowcheck';
import { refcountPresets } from './refcount';
import { safepointPresets } from './safepoint';
import { devirtPresets } from './devirt';
import { aliasPresets } from './alias';
import { bursPresets } from './burs';
import { concurrentPresets } from './concurrent';
import { locksPresets } from './locks';
import { slpPresets } from './slp';
import { recoveryPresets } from './recovery';
import { precedencePresets } from './precedence';
import { coroutinePresets } from './coroutine';
import { genericsPresets } from './generics';
import { variancePresets } from './variance';
import { desugarPresets } from './desugar';
import { macroPresets } from './macro';
import { shapesPresets } from './shapes';
import { lazyPresets } from './lazy';
import { ignitionPresets } from './ignition';
import { dispatchPresets } from './dispatch';
import { specializePresets } from './specialize';
import { seaNodesPresets } from './seanodes';
import { memoryModelPresets } from './memmodel';
import { actorsPresets } from './actors';
import { objectsPresets } from './objects';
import { lazyevalPresets } from './lazyeval';
import { sqlqueryPresets } from './sqlquery';
import { levelsPresets } from './levels';
import { pgenPresets } from './pgen';
import { pycompilePresets } from './pycompile';
import { pyobjectPresets } from './pyobject';
import { tieredPresets } from './tiered';
import { symtabPresets } from './symtab';
import { exceptionsPresets } from './exceptions';
import { rewritePresets } from './rewrite';
import { nullsafePresets } from './nullsafe';
import { linkingPresets } from './linking';
import { lookaheadPresets } from './lookahead';
import { lineendsPresets } from './lineends';
import { tilesPresets } from './tiles';
import { goschedPresets } from './gosched';
import { ownershipPresets } from './ownership';
import { borrowckPresets } from './borrowck';
import { matchingPresets } from './matching';
import { contractsPresets } from './contracts';
import { provenPresets } from './proven';
import { traitsPresets } from './traits';
import { turbofanPresets } from './turbofan';
import { memssaPresets } from './memssa';
import { attributePresets } from './attribute';
import { automataPresets } from './automata';
import { codegenPresets } from './codegen';
import { contextFreePresets } from './contextfree';
import { functionPresets } from './functions';
import { gcPresets } from './gc';
import { glossary } from './glossary';
import { grammarPresets } from './grammar';
import { interprocPresets } from './interproc';
import { tailCallPresets } from './tailcall';
import { defaultOptions, lessons, presets } from './lessons';
import { lrPresets } from './lr';
import { minimizationPresets } from './minimize';
import { copyPresets } from './outssa';
import { readerTexts, usesOf, withoutEnglish } from './term-match';

const CJK = /[一-鿿]/;
/** Every Chinese string reachable from an analysis result; code, IR and numbers carry none. */
function chineseStrings(value: unknown, seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') return CJK.test(value) ? [value] : [];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).flatMap((child) => (typeof child === 'function' ? [] : chineseStrings(child, seen)));
}

/** The parts of a Mini C compilation each lab page prints. */
const programParts: Record<string, (result: Compilation) => unknown[]> = {
  lex: (r) => [r.lex],
  parse: (r) => [r.syntax],
  semantic: (r) => [r.semantic],
  ir: (r) => [r.ir],
  optimize: (r) => [r.optimization],
  vm: (r) => [r.bytecode, r.execution, r.baseline, r.baselineBytecode],
  cfg: (r) => [r.cfg, r.controlTrace],
  dataflow: (r) => [r.dataflow, r.liveness],
  dominance: (r) => [r.dominance],
  ssa: (r) => [r.ssa],
  outssa: (r) => [r.outssa],
  regalloc: (r) => [r.regalloc, r.registerSweep],
  cse: (r) => [r.redundancy],
  loopopt: (r) => [r.loopopt],
  pre: (r) => [r.pre],
  lcm: (r) => [r.lcm],
  ivelim: (r) => [r.ivelim],
  reassoc: (r) => [r.reassoc],
  irforms: (r) => [r.irforms],
  pdg: (r) => [r.pdg],
  flowopt: (r) => [r.flowopt],
  machines: (r) => [r.machines],
  ssaopt: (r) => [r.ssaopt],
  codegen: (r) => [r.codegen, r.codegenSweep],
};
/** Labs with their own input language, with every preset their page offers. */
const ownInputs: [string, { code: string }[], (text: string) => unknown][] = [
  ['automata', automataPresets, analyzeAutomata],
  ['grammar', grammarPresets, analyzeGrammar],
  ['lr', lrPresets, analyzeLr],
  ['minimize', minimizationPresets, analyzeMinimization],
  ['outssa', copyPresets, analyzeCopyExperiment],
  ['functions', functionPresets, analyzeFunctions],
  ['gc', gcPresets, analyzeGc],
  ['interproc', [...interprocPresets, ...functionPresets], analyzeInterproc],
  ['tailcall', [...tailCallPresets, ...functionPresets], analyzeTailCalls],
  ['attribute', attributePresets, analyzeAttributes],
  ['contextfree', contextFreePresets, analyzeContextFree],
  ['activation', activationPresets, analyzeActivation],
  ['escape', escapePresets, analyzeEscapeSource],
  ['gengc', gengcPresets, analyzeGenGcSource],
  ['lalr', lalrPresets, analyzeLalr],
  ['speculate', speculatePresets, analyzeSpeculation],
  ['vectorize', vectorizePresets, analyzeVectorization],
  ['bounds', boundsPresets, analyzeBounds],
  ['backtrack', backtrackPresets, analyzeBacktrack],
  ['closure', closurePresets, analyzeClosures],
  ['typeinfer', typeInferPresets, analyzeTypeInference],
  ['flowcheck', flowCheckPresets, analyzeFlow],
  ['refcount', refcountPresets, analyzeRefcount],
  ['safepoint', safepointPresets, analyzeSafepoint],
  ['devirt', devirtPresets, analyzeDevirt],
  ['alias', aliasPresets, analyzeAlias],
  ['burs', bursPresets, analyzeBurs],
  ['concurrent', concurrentPresets, analyzeConcurrent],
  ['locks', locksPresets, analyzeLocks],
  ['slp', slpPresets, analyzeSlp],
  ['recovery', recoveryPresets, analyzeRecovery],
  ['memssa', memssaPresets, analyzeMemssa],
  ['precedence', precedencePresets, analyzePrecedence],
  ['coroutine', coroutinePresets, analyzeCoroutines],
  ['generics', genericsPresets, analyzeGenerics],
  ['variance', variancePresets, analyzeVariance],
  ['desugar', desugarPresets, analyzeSugar],
  ['macro', macroPresets, analyzeMacros],
  ['shapes', shapesPresets, analyzeShapes],
  ['lazy', lazyPresets, analyzeLazy],
  ['ignition', ignitionPresets, analyzeIgnition],
  ['dispatch', dispatchPresets, analyzeDispatch],
  ['specialize', specializePresets, analyzeSpecialize],
  ['seanodes', seaNodesPresets, analyzeSeaNodes],
  ['memmodel', memoryModelPresets, analyzeMemory],
  ['actors', actorsPresets, analyzeActors],
  ['objects', objectsPresets, analyzeObjects],
  ['lazyeval', lazyevalPresets, analyzeLazyEval],
  ['sqlquery', sqlqueryPresets, analyzeSqlQuery],
  ['levels', levelsPresets, analyzeLevels],
  ['pgen', pgenPresets, analyzePgen],
  ['pycompile', pycompilePresets, analyzePycompile],
  ['pyobject', pyobjectPresets, analyzePyobject],
  ['tiered', tieredPresets, analyzeTiered],
  ['symtab', symtabPresets, analyzeSymtab],
  ['exceptions', exceptionsPresets, analyzeExceptions],
  ['rewrite', rewritePresets, analyzeRewrite],
  ['nullsafe', nullsafePresets, analyzeNullsafe],
  ['linking', linkingPresets, analyzeLinking],
  ['lookahead', lookaheadPresets, analyzeLookahead],
  ['lineends', lineendsPresets, analyzeLineends],
  ['tiles', tilesPresets, analyzeTiles],
  ['gosched', goschedPresets, analyzeGo],
  ['ownership', ownershipPresets, analyzeOwnership],
  ['borrowck', borrowckPresets, analyzeBorrows],
  ['matching', matchingPresets, analyzeMatching],
  ['contracts', contractsPresets, analyzeContracts],
  ['proven', provenPresets, analyzeProven],
  ['traits', traitsPresets, analyzeTraits],
  ['turbofan', turbofanPresets, analyzeTurbofan],
];

/**
 * What each lab's panels print (replay steps, tables, verdicts, diagnostics), computed from every
 * preset its page offers with the settings that page compiles with.
 */
function labOutputs() {
  const byLab: Record<string, Set<string>> = {};
  const add = (lab: string, value: unknown) => {
    for (const text of chineseStrings(value)) (byLab[lab] ??= new Set()).add(text);
  };
  for (const { code } of [...presets, ...codegenPresets]) {
    // Lab 18 schedules the allocation instead of sweeping register counts, so it compiles on its own.
    const result = compile(code, defaultOptions, {
      outOfSSA: true,
      ssaOpt: true,
      redundancy: true,
      loopopt: true,
      pre: true,
      lcm: true,
      ivelim: true,
      reassoc: true,
      irforms: true,
      pdg: true,
      flowopt: true,
      machines: true,
      registers: defaultRegisterSettings,
      codegen: defaultCodegenSettings,
    });
    const scheduled = compile(code, defaultOptions, { registers: defaultRegisterSettings, schedule: true });
    for (const [lab, pick] of Object.entries(programParts)) add(lab, pick(result));
    add('schedule', [scheduled.schedule, scheduled.scheduleSweep]);
    // A compile error is reported by the stage that found it.
    if (result.diagnostic) add(result.diagnostic.stage, result.diagnostic.message);
  }
  for (const [lab, list, run] of ownInputs) for (const { code } of list) add(lab, run(code));
  return byLab;
}

/** Panel components that belong to a single lab. The basic labs share Views.tsx. */
const panelFiles: Record<string, string> = {
  'ControlFlowView.tsx': 'cfg',
  'DataflowView.tsx': 'dataflow',
  'DominanceView.tsx': 'dominance',
  'AutomataView.tsx': 'automata',
  'GrammarView.tsx': 'grammar',
  'LrView.tsx': 'lr',
  'SsaView.tsx': 'ssa',
  'MinimizationView.tsx': 'minimize',
  'OutSsaView.tsx': 'outssa',
  'FunctionsView.tsx': 'functions',
  'RegallocView.tsx': 'regalloc',
  'ScheduleView.tsx': 'schedule',
  'RedundancyView.tsx': 'cse',
  'GcView.tsx': 'gc',
  'SsaOptView.tsx': 'ssaopt',
  'CodegenView.tsx': 'codegen',
  'InterprocView.tsx': 'interproc',
  'AttributeView.tsx': 'attribute',
  'LoopOptView.tsx': 'loopopt',
  'PreView.tsx': 'pre',
  'ContextFreeView.tsx': 'contextfree',
  'IrFormsView.tsx': 'irforms',
  'PdgView.tsx': 'pdg',
  'FlowOptView.tsx': 'flowopt',
  'TailCallView.tsx': 'tailcall',
  'MachinesView.tsx': 'machines',
  'ActivationView.tsx': 'activation',
  'EscapeView.tsx': 'escape',
  'GenGcView.tsx': 'gengc',
  'LalrView.tsx': 'lalr',
  'SpeculateView.tsx': 'speculate',
  'VectorizeView.tsx': 'vectorize',
  'BoundsView.tsx': 'bounds',
  'BacktrackView.tsx': 'backtrack',
  'ClosureView.tsx': 'closure',
  'TypeInferView.tsx': 'typeinfer',
  'FlowCheckView.tsx': 'flowcheck',
  'RefcountView.tsx': 'refcount',
  'SafepointView.tsx': 'safepoint',
  'DevirtView.tsx': 'devirt',
  'AliasView.tsx': 'alias',
  'BursView.tsx': 'burs',
  'ConcurrentView.tsx': 'concurrent',
  'LocksView.tsx': 'locks',
  'SlpView.tsx': 'slp',
  'LcmView.tsx': 'lcm',
  'IvelimView.tsx': 'ivelim',
  'ReassocView.tsx': 'reassoc',
  'RecoveryView.tsx': 'recovery',
  'MemssaView.tsx': 'memssa',
  'PrecedenceView.tsx': 'precedence',
  'CoroutineView.tsx': 'coroutine',
  'GenericsView.tsx': 'generics',
  'VarianceView.tsx': 'variance',
  'DesugarView.tsx': 'desugar',
  'MacroView.tsx': 'macro',
  'ShapesView.tsx': 'shapes',
  'LazyView.tsx': 'lazy',
  'IgnitionView.tsx': 'ignition',
  'DispatchView.tsx': 'dispatch',
  'SpecializeView.tsx': 'specialize',
  'SeaNodesView.tsx': 'seanodes',
  'MemoryModelView.tsx': 'memmodel',
  'ActorsView.tsx': 'actors',
  'ObjectsView.tsx': 'objects',
  'LazyEvalView.tsx': 'lazyeval',
  'SqlQueryView.tsx': 'sqlquery',
  'LevelsView.tsx': 'levels',
  'PgenView.tsx': 'pgen',
  'PycompileView.tsx': 'pycompile',
  'PyobjectView.tsx': 'pyobject',
  'TieredView.tsx': 'tiered',
  'SymtabView.tsx': 'symtab',
  'ExceptionsView.tsx': 'exceptions',
  'RewriteView.tsx': 'rewrite',
  'NullsafeView.tsx': 'nullsafe',
  'LinkingView.tsx': 'linking',
  'LookaheadView.tsx': 'lookahead',
  'LineendsView.tsx': 'lineends',
  'TilesView.tsx': 'tiles',
  'GoschedView.tsx': 'gosched',
  'OwnershipView.tsx': 'ownership',
  'BorrowckView.tsx': 'borrowck',
  'MatchingView.tsx': 'matching',
  'ContractsView.tsx': 'contracts',
  'ProvenView.tsx': 'proven',
  'TraitsView.tsx': 'traits',
  'TurbofanView.tsx': 'turbofan',
};
/** Headings, legends, labels and hints those panels write themselves. */
function panelTexts() {
  const byLab: Record<string, string[]> = {};
  for (const { file, zh } of extractMessages(path.resolve(import.meta.dirname, '../..')).messages) {
    const lab = panelFiles[path.basename(file)];
    if (lab) (byLab[lab] ??= []).push(zh);
  }
  return byLab;
}

let replayCache: ReturnType<typeof labOutputs> | undefined;
let panelCache: ReturnType<typeof panelTexts> | undefined;
const labOutputsOnce = () => (replayCache ??= labOutputs());
const panelTextsOnce = () => (panelCache ??= panelTexts());

describe('glossary', () => {
  it('points every term at the lab and step whose walkthrough first explains it', () => {
    for (const entry of glossary) {
      const lesson = lessons.find((item) => item.id === entry.lab);
      const steps = (lesson?.walkthrough ?? []).map((step) => withoutEnglish(`${step.title}\n${step.body}`));
      const first = steps.findIndex((step) => step.includes(entry.term));
      expect(first, `${entry.term} → ${entry.lab}`).toBeGreaterThanOrEqual(0);
      // Recaps link to this step, so it must be the step where a reader first meets the term.
      expect(first + 1, `${entry.term} → ${entry.lab} step`).toBe(entry.step);
    }
  });

  it('has unique terms, a definition for each, and entries for every lab', () => {
    const terms = glossary.map((entry) => entry.term);
    expect(new Set(terms).size).toBe(terms.length);
    for (const entry of glossary) {
      expect(entry.definition.trim(), entry.term).not.toBe('');
      expect(entry.english.trim(), entry.term).not.toBe('');
    }
    for (const lesson of lessons) expect(glossary.some((entry) => entry.lab === lesson.id), lesson.id).toBe(true);
  });

  it('keeps entries in lab order', () => {
    const order = glossary.map((entry) => lessons.findIndex((lesson) => lesson.id === entry.lab));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  // What a reader of a lab sees: its notebook texts (see readerTexts; the implementation limits are left
  // out on purpose), what the lab's panels print for every preset, and the panels' own labels.
  // None of it should lean on a term that only a later lab explains. Each allowed early use says why it
  // is fine; stale entries fail too, so the list stays honest.
  const allowedEarlyUses: Record<string, string> = {
    'lex 语法分析': 'names the next stage and points to lab 02',
    'lex 解析器': 'names the next stage, introduced right after in lab 02',
    'parse 作用域': 'replay names what the next stage builds, glossed in place',
    'parse 语义分析': 'replay names the next stage, lab 03',
    'ir 优化': 'points ahead to lab 05',
    'optimize 数据流分析': 'points ahead to lab 08',
    'optimize 控制流图': 'replay for programs with branches points to lab 07',
    'optimize 控制流': 'part of 控制流图 in the same pointer to lab 07',
    'optimize 活跃': 'replay for programs with branches points to lab 08',
    'vm 寄存器': 'explained in place; lab 17 goes deeper',
    'dominance φ': 'explained in place; lab 13 goes deeper',
    'dominance 静态单赋值': 'the panel names lab 13 by its title as where to go next',
    'minimize 签名': 'a state signature, defined in place; unrelated to function signatures',
    'outssa 寄存器': 'names what this lab leaves to lab 17',
    'outssa 寄存器分配': 'names what this lab leaves to lab 17',
    'functions 调用约定': "this lab's own convention, spelled out in the same note",
    'cse 未定义行为': 'explained in place; lab 22 goes deeper',
    'ssaopt 未定义行为': 'explained in place; lab 22 goes deeper',
    'desugar 副作用': 'the note on temporaries says why nothing may run twice; lab 72 defines the word',
    'seanodes 副作用': 'the step on fixed nodes uses the everyday word; lab 72 defines it',
    'optimize 常量表': 'only inside 常量表达式 (constant expression), a different word',
    'interproc 常量表': 'the same 常量表达式, from the lab 05 optimizer it runs on main',
    'codegen 帧指针': 'the prologue comment on push rbp names it; lab 33 explains it',
    'codegen 树覆盖': "labels the listing under this lab's own step on covering the tree; lab 48 compares the ways to do it",
    'codegen 动态规划': 'the note names what maximal munch cannot promise and points to lab 48',
    'codegen BURS': 'the same pointer to lab 48',
    'codegen 自底向上重写系统': 'BURS spelled out in the same pointer to lab 48',
    'irforms 帧指针': 'its x86-64 listing carries the same push rbp comment; lab 33 explains it',
    'activation 逃逸分析': 'points ahead to lab 34, which explains it',
    'gc 分代收集': 'the pauses step names the ways to shorten pauses in one line; lab 35 explains them',
    'gc 增量收集': 'the pauses step names the ways to shorten pauses in one line; lab 35 explains them',
    'gc 并发收集': 'the same line names concurrent collection; lab 49 explains it',
    'gengc 并发收集': 'the last step names it in one line and leaves it to lab 49',
    'loopopt 守卫': 'the plain if in front of an inverted loop; lab 37 uses the word for speculation checks',
    'locks 比较并交换': 'a note on how HotSpot takes a lock; lab 69 explains the instruction',
    'locks 数据竞争': 'the message for a program that races outside its locks; lab 69 defines the word',
    'pdg 节点之海': 'a note on what grew out of the PDG; lab 68 builds one',
    'ivelim 规范化': 'a note on LLVM turning loop exits into one fixed form; lab 68 explains the word',
    'pdg 向量化': 'a history note: Ferrante et al. built the PDG with vectorization in mind; lab 38 explains it',
    'speculate 多态内联': 'the note on real JITs sums it up in one sentence and points to lab 46',
    'vectorize 超字级并行': 'the note names what this lab leaves out and points to lab 51',
    'vectorize SLP': 'the same pointer to lab 51',
    'pre 懒惰代码移动': 'the note names what this lab leaves out and points to lab 52',
    'pre 代码提升': 'the book mentions it; the note points to lab 52, which explains it',
    'automata 状态机': 'another name for the finite automaton this lab is about; lab 58 uses it for a rewritten function',
    'grammar 结合性': 'the pitfall spells it out in the same sentence; 左结合 is known from lab 02',
    'lr 结合性': 'the hint on conflicts names the remedy and points to lab 57',
    'lalr 结合性': 'the note on ambiguous grammars names the same remedy and points to lab 57',
    'generics 拆箱': 'the opposite of 装箱, named and explained in the same line; lab 61 shows where the compiler adds it',
    'desugar 宏': 'the step on names contrasts C macros in passing and says what they do in the same sentence; lab 62 explains them',
    'generics 元编程': 'the note lists how the book classifies C++ templates; lab 62 explains the word',
    'loopopt 归纳变量消除': 'the note names what this lab leaves out and points to lab 53',
    'generics 重载': 'the note names a consequence of erasure in Java; lab 66 explains the word',
    'variance 最具体的方法': 'the note tells how Julia uses subtyping, as the book does; lab 66 is about it',
    'tailcall 累加器': 'the parameter that carries the partial result of a recursion; lab 65 uses the word for a register',
    'tailcall 区间分析': 'one sentence says what it computes and names lab 56, which explains it',
    'macro 元类': 'a note names it as Python’s way to do this at run time',
    'macro 注解处理': 'a pointer to lab 79 stands next to it',
    'vectorize 通道': 'a lane of a vector register, explained in place; unrelated to channels in Go',
    'slp 通道': 'a lane of a vector register, as in lab 38; unrelated to channels in Go',
    'coroutine 通道': 'names what Go uses between goroutines; lab 87 explains it',
    'desugar 模式匹配': 'names a step of the Java compiler; lab 90 explains it',
    'symtab 模式匹配': 'names a step of the Java compiler; lab 90 explains it',
    'borrowck 契约': 'lab 89 says what Rattle has to prove; lab 91 explains contracts',
    'automata 截断': 'the replay is cut off, the everyday meaning',
    'dominance 截断': 'the replay is cut off, the everyday meaning',
    'ssa 截断': 'the replay is cut off, the everyday meaning',
    'safepoint 检查点': 'a place that polls for a pause, explained in place',
    'linking 内置函数': 'a function that GCC provides itself, explained in place',
    'specialize 内置函数': 'the source of the operation, explained in place',
    'tiered 迁移': 'plain verb: local variables move from one frame to another',
  };
  // Everyday words that are also glossary terms; matches are nearly always the everyday sense
  // (树根, 根据, 引用变量, 本项目, 运算对象, 规则冲突, a function in a program, which scanner rule wins: 规则优先级,
  // a code or bytecode generator: 代码生成器, something that stays the same: 循环不变代码,
  // the seam in 类型变成).
  const everydayWords = new Set(['根', '引用', '项目', '对象', '函数', '冲突', '优先级', '生成器', '不变', '型变', '借用', '来源']);
  // The abbreviation in an English name, e.g. AST in Abstract syntax tree (AST), belongs to that term's lab.
  const abbreviations = glossary.flatMap((entry) =>
    [...entry.english.matchAll(/\(([A-Z]{2,})\)/g)].map((match) => ({ lab: entry.lab, term: match[1] })),
  );

  it('does not use a term in a lab before the lab that explains it', { timeout: 120_000 }, () => {
    const position = (lab: string) => lessons.findIndex((lesson) => lesson.id === lab);
    const found = new Set<string>();
    const replay = labOutputsOnce();
    const panels = panelTextsOnce();
    lessons.forEach((lesson, here) => {
      const text = withoutEnglish(
        [...(replay[lesson.id] ?? []), ...(panels[lesson.id] ?? []), ...readerTexts(lesson)].join('\n'),
      );
      // A match inside a longer term that is already explained (溢出 in 算术溢出) does not count.
      const known = glossary.filter((entry) => position(entry.lab) <= here);
      for (const entry of [...glossary, ...abbreviations]) {
        if (position(entry.lab) <= here || everydayWords.has(entry.term)) continue;
        if (usesOf(text, entry.term, known).length) found.add(`${lesson.id} ${entry.term}`);
      }
    });
    expect([...found].sort()).toEqual(Object.keys(allowedEarlyUses).sort());
  });

  // Lab 17 gives 溢出 its register meaning (Spill). From there on, a value that leaves the safe
  // integer range is called 算术溢出 (or 整数溢出), so a reader never has to guess which one is meant.
  // Next to 除零 the arithmetic meaning is certain, which makes it a cheap check.
  it('says 算术溢出 for arithmetic overflow once 溢出 also means a spill', { timeout: 120_000 }, () => {
    const from = lessons.findIndex((lesson) => lesson.id === 'regalloc');
    const replay = labOutputsOnce();
    const panels = panelTextsOnce();
    const bare: string[] = [];
    for (const lesson of lessons.slice(from)) {
      const text = [...(replay[lesson.id] ?? []), ...(panels[lesson.id] ?? []), ...readerTexts(lesson), lesson.limit].join('\n');
      for (const match of text.matchAll(/(?<!算术|整数)溢出/g)) {
        const around = text.slice(Math.max(0, match.index - 4), match.index + 6);
        if (around.includes('除零')) bare.push(`${lesson.id}: …${around}…`);
      }
    }
    expect(bare).toEqual([]);
  });
});
