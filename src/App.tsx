import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  HTML_LANG,
  LOCALE,
  LOCALE_LABEL,
  LOCALES,
  localePath,
  T,
  type Locale,
} from './i18n';
import { Tx } from './i18n/jsx';
import { assemblyTopics, ASSEMBLY_SOURCES } from './content/assembly';
import { assemblyShareUrl } from './assembly/state';
import { defaultParameters } from './content/assembly';
import { ASSEMBLY_TITLE, assemblyBookReferences } from './content/assembly-reading';
import { dominancePresets, DOMINANCE_REFERENCE, LOOP_REFERENCE } from './content/dominance';
import { automataPresets, REGEX_REFERENCE } from './content/automata';
import { analyzeAutomata } from './compiler/automata';
import { AutomataView } from './components/AutomataView';
import { grammarPresets, LEFT_RECURSION_REFERENCE } from './content/grammar';
import { analyzeGrammar } from './compiler/grammar';
import { GrammarView } from './components/GrammarView';
import { CodeBlock } from './components/CodeBlock';
import { lrPresets } from './content/lr';
import { analyzeLr } from './compiler/lr';
import { LrView } from './components/LrView';
import { ssaPresets, SSA_REFERENCE, PHI_REFERENCE } from './content/ssa';
import { minimizationPresets, MINIMIZATION_REFERENCE } from './content/minimize';
import { analyzeMinimization } from './compiler/minimize';
import { MinimizationView } from './components/MinimizationView';
import { LearningRoutes, LessonConnections } from './components/LearningRoutes';
import { outSsaPresets, OUT_SSA_REFERENCE, SSA_DECONSTRUCTION_REFERENCE } from './content/outssa';
import { functionPresets, CALL_STACK_REFERENCE, CALL_FRAMES_REFERENCE } from './content/functions';
import { analyzeFunctions } from './compiler/functions';
import { analyzeInterproc } from './compiler/interproc';
import { interprocPresets, INTERPROC_REFERENCE, IPSCCP_REFERENCE } from './content/interproc';
import { InterprocView } from './components/InterprocView';
import { analyzeTailCalls } from './compiler/tailcall';
import { tailCallPresets, TAIL_CALL_REFERENCE } from './content/tailcall';
import { TailCallView } from './components/TailCallView';
import { FunctionsView } from './components/FunctionsView';
import { regallocPresets, REGALLOC_REFERENCE } from './content/regalloc';
import { schedulePresets } from './content/schedule';
import { redundancyPresets } from './content/redundancy';
import { loopOptPresets } from './content/loopopt';
import { prePresets } from './content/pre';
import { GCC_INVOKE_REFERENCE, GCC_LCM_REFERENCE, GCC_PRE_REFERENCE, lcmPresets } from './content/lcm';
import { GCC_REASSOC_FLAGS_REFERENCE, GCC_REASSOC_REFERENCE, LLVM_OVERFLOW_TRACKING_REFERENCE, LLVM_REASSOCIATE_REFERENCE, reassocPresets } from './content/reassoc';
import { GCC_IVOPTS_REFERENCE, GCC_SCEV_REFERENCE, ivelimPresets, LLVM_ADCE_REFERENCE, LLVM_INDVARS_REFERENCE } from './content/ivelim';
import { irFormsPresets } from './content/irforms';
import { pdgPresets } from './content/pdg';
import { flowOptPresets } from './content/flowopt';
import { machinePresets, JVM_FRAMES_REFERENCE, LUA_VM_REFERENCE } from './content/machines';
import { ssaOptPresets, SCCP_REFERENCE, SSA_OPT_REFERENCE, LOST_COPY_REFERENCE } from './content/ssaopt';
import { codegenPresets, TILING_REFERENCE, SYSV_ABI_REFERENCE, INTEL_SDM_REFERENCE } from './content/codegen';
import { CodegenSettingsFieldset } from './components/CodegenView';
import type { CodegenSettings } from './compiler/codegen';
import { gcPresets } from './content/gc';
import { analyzeGc } from './compiler/gc';
import { GcView } from './components/GcView';
import { analyzeAttributes, type AttributeOrder } from './compiler/attribute';
import { attributePresets } from './content/attribute';
import { AttributeOrderFieldset, AttributeView } from './components/AttributeView';
import { analyzeContextFree } from './compiler/contextfree';
import { contextFreePresets } from './content/contextfree';
import { ContextFreeView } from './components/ContextFreeView';
import { analyzeActivation } from './compiler/activation';
import { activationPresets, STATIC_CHAIN_REFERENCE } from './content/activation';
import { ActivationView } from './components/ActivationView';
import { analyzeEscapeSource } from './compiler/escape';
import { escapePresets, HOTSPOT_ESCAPE_REFERENCE, SCALAR_REPLACEMENT_REFERENCE } from './content/escape';
import { EscapeView } from './components/EscapeView';
import { GenGcView } from './components/GenGcView';
import { analyzeGenGcSource } from './compiler/gengc';
import { gengcPresets, GO_BARRIER_REFERENCE, V8_GC_REFERENCE } from './content/gengc';
import { analyzeLalr } from './compiler/lalr';
import { BISON_DEFAULT_REDUCTIONS_REFERENCE, CANONICAL_LR_REFERENCE, LALR_REFERENCE, lalrPresets } from './content/lalr';
import { LalrView } from './components/LalrView';
import { analyzeSpeculation } from './compiler/speculate';
import { GRAAL_FRAME_STATE_REFERENCE, V8_SPECULATION_REFERENCE, speculatePresets } from './content/speculate';
import { SpeculateView } from './components/SpeculateView';
import { analyzeVectorization } from './compiler/vectorize';
import { AUTO_VECTORIZATION_REFERENCE, LLVM_VECTORIZERS_REFERENCE, vectorizePresets } from './content/vectorize';
import { VectorizeView } from './components/VectorizeView';
import { analyzeBounds } from './compiler/bounds';
import { BOUNDS_CHECK_ELIMINATION_REFERENCE, LLVM_IRCE_REFERENCE, boundsPresets } from './content/bounds';
import { BoundsView } from './components/BoundsView';
import { analyzeBacktrack } from './compiler/backtrack';
import { LEFT_FACTORING_REFERENCE, PEG_REFERENCE, RECURSIVE_DESCENT_REFERENCE, backtrackPresets } from './content/backtrack';
import { BacktrackView } from './components/BacktrackView';
import { analyzeClosures } from './compiler/closure';
import { CLOSURE_REFERENCE, FUNARG_REFERENCE, GO_CAPTURE_REFERENCE, UPVALUE_REFERENCE, closurePresets } from './content/closure';
import { ClosureView } from './components/ClosureView';
import { analyzeTypeInference } from './compiler/typeinfer';
import { HM_REFERENCE, OCAML_POLY_REFERENCE, OCCURS_REFERENCE, typeInferPresets } from './content/typeinfer';
import { TypeInferView } from './components/TypeInferView';
import { analyzeFlow } from './compiler/flowcheck';
import { GO_TERMINATING_REFERENCE, JLS_DA_REFERENCE, JLS_REACH_REFERENCE, flowCheckPresets } from './content/flowcheck';
import { FlowCheckView } from './components/FlowCheckView';
import { analyzeRefcount } from './compiler/refcount';
import { CLANG_ARC_REFERENCE, LEAN_RC_REFERENCE, PYTHON_BORROW_REFERENCE, refcountPresets } from './content/refcount';
import { RefcountView } from './components/RefcountView';
import { analyzeSafepoint } from './compiler/safepoint';
import { GO_PREEMPT_REFERENCE, LLVM_STATEPOINTS_REFERENCE, safepointPresets } from './content/safepoint';
import { SafepointView } from './components/SafepointView';
import { analyzeDevirt } from './compiler/devirt';
import { DOTNET_GDV_REFERENCE, JVMS_SELECTION_REFERENCE, devirtPresets } from './content/devirt';
import { DevirtView } from './components/DevirtView';
import { analyzeAlias } from './compiler/alias';
import { C_RESTRICT_REFERENCE, LLVM_ALIAS_REFERENCE, STEENSGAARD_REFERENCE, aliasPresets } from './content/alias';
import { AliasView } from './components/AliasView';
import { analyzeBurs } from './compiler/burs';
import {
  ARM_ARITHMETIC_REFERENCE,
  ARM_CONSTANTS_REFERENCE,
  BURS_LECTURE_REFERENCE,
  IBURG_REFERENCE,
  X86_IMUL_REFERENCE,
  X86_LEA_REFERENCE,
  bursPresets,
} from './content/burs';
import { BursView } from './components/BursView';
import { analyzeConcurrent } from './compiler/concurrent';
import { concurrentPresets, GO_HYBRID_REFERENCE, GO_MGC_REFERENCE } from './content/concurrent';
import { ConcurrentView } from './components/ConcurrentView';
import { analyzeLocks } from './compiler/locks';
import {
  HOTSPOT_LOCK_ELIMINATION_REFERENCE,
  HOTSPOT_LOCK_FLAGS_REFERENCE,
  HOTSPOT_LOCK_NODES_REFERENCE,
  HOTSPOT_MONITOR_REFERENCE,
  locksPresets,
} from './content/locks';
import { LocksView } from './components/LocksView';
import { analyzeSlp } from './compiler/slp';
import { LLVM_SLP_DOCS_REFERENCE, LLVM_SLP_VECTORIZER_REFERENCE, slpPresets } from './content/slp';
import { SlpView } from './components/SlpView';
import { analyzeRecovery } from './compiler/recovery';
import {
  ANTLR_ERROR_STRATEGY_REFERENCE,
  BISON_ERROR_RECOVERY_REFERENCE,
  BISON_YACC_SKELETON_REFERENCE,
  recoveryPresets,
} from './content/recovery';
import { RecoveryView } from './components/RecoveryView';
import { analyzePrecedence, PREC_LIMITS } from './compiler/precedence';
import {
  BISON_PRECEDENCE_REFERENCE,
  CLANG_PARSE_EXPR_REFERENCE,
  GCC_C_PARSER_REFERENCE,
  GO_PARSER_REFERENCE,
  JAVAC_PARSER_REFERENCE,
  PYTHON_GRAMMAR_REFERENCE,
  precedencePresets,
} from './content/precedence';
import { PrecedenceView } from './components/PrecedenceView';
import { analyzeCoroutines } from './compiler/coroutine';
import { CO_LIMITS } from './compiler/colang';
import {
  coroutinePresets,
  CPYTHON_GENERATOR_REFERENCE,
  GCC_COROUTINES_REFERENCE,
  CPP_RESUMPTION_REFERENCE,
  GO_PREEMPT_SOURCE_REFERENCE,
  GO_STACK_REFERENCE,
  JAVA_THREAD_REFERENCE,
  KOTLIN_COROUTINES_REFERENCE,
  LLVM_COROUTINES_REFERENCE,
  LLVM_CORO_FRAME_REFERENCE,
  ROSLYN_CAPTURE_REFERENCE,
  RUST_COROUTINE_REFERENCE,
  V8_GENERATOR_REFERENCE,
} from './content/coroutine';
import { CoroutineView } from './components/CoroutineView';
import { analyzeGenerics } from './compiler/generics';
import { GEN_LIMITS } from './compiler/genericlang';
import {
  CPP_TEMPLATES_REFERENCE,
  DOTNET_SHARED_REFERENCE,
  GHC_SPECIALISE_REFERENCE,
  GO_SHAPE_REFERENCE,
  JAVAC_ERASURE_REFERENCE,
  RUST_COLLECTOR_REFERENCE,
  SWIFT_METADATA_REFERENCE,
  SWIFT_TIPS_REFERENCE,
  genericsPresets,
} from './content/generics';
import { GenericsView } from './components/GenericsView';
import { analyzeVariance } from './compiler/variance';
import { VA_LIMITS } from './compiler/variancelang';
import {
  DART_SPEC_REFERENCE,
  DOTNET_VARIANCE_REFERENCE,
  JAVAC_SUBTYPE_REFERENCE,
  JULIA_TYPES_REFERENCE,
  JVM_AASTORE_REFERENCE,
  KOTLIN_GENERICS_REFERENCE,
  RUSTC_VARIANCE_REFERENCE,
  TYPESCRIPT_COMPAT_REFERENCE,
  variancePresets,
} from './content/variance';
import { VarianceView } from './components/VarianceView';
import { analyzeSugar } from './compiler/desugar';
import { analyzeMacros } from './compiler/macro';
import { MA_LIMITS } from './compiler/macrolang';
import { analyzeShapes, SH_LIMITS } from './compiler/shapes';
import { analyzeLazy, LZ_LIMITS } from './compiler/lazy';
import { analyzeIgnition, IG_LIMITS } from './compiler/ignition';
import { analyzeDispatch, JL_LIMITS } from './compiler/dispatch';
import { analyzeSpecialize } from './compiler/specialize';
import { analyzeSeaNodes } from './compiler/seanodes';
import { analyzeMemory } from './compiler/memmodel';
import { analyzeActors } from './compiler/actors';
import { analyzeObjects } from './compiler/cppobjects';
import { analyzeLazyEval } from './compiler/lazyeval';
import { analyzeSqlQuery } from './compiler/sqlquery';
import { analyzeLevels } from './compiler/levels';
import { analyzePgen } from './compiler/pgen';
import { analyzePycompile } from './compiler/pycompile';
import { analyzePyobject } from './compiler/pyobject';
import { analyzeTiered } from './compiler/tiered';
import { analyzeSymtab } from './compiler/symtab';
import { analyzeExceptions } from './compiler/exceptions';
import { analyzeRewrite } from './compiler/rewrite';
import { analyzeNullsafe } from './compiler/nullsafe';
import { analyzeLinking } from './compiler/linking';
import { analyzeLookahead } from './compiler/lookahead';
import { analyzeLineends } from './compiler/lineends';
import { analyzeTiles } from './compiler/tiles';
import { analyzeGo } from './compiler/gosched';
import { analyzeOwnership } from './compiler/ownership';
import { analyzeBorrows } from './compiler/borrowck';
import { analyzeMatching } from './compiler/matching';
import { analyzeContracts } from './compiler/contracts';
import { analyzeProven } from './compiler/proven';
import { analyzeTraits } from './compiler/traits';
import { analyzeTurbofan } from './compiler/turbofan';
import { SU_LIMITS } from './compiler/sugarlang';
import {
  desugarPresets,
  JAVAC_GEN_REFERENCE,
  JAVAC_ITEMS_REFERENCE,
  JAVAC_LOWER_REFERENCE,
  JAVAC_STATES_REFERENCE,
  JAVAC_TWICE_REFERENCE,
  ROSLYN_COMPOUND_REFERENCE,
  ROSLYN_FOREACH_REFERENCE,
  RUST_LOWERING_REFERENCE,
} from './content/desugar';
import {
  CLANG_MACRO_REFERENCE,
  GCC_MACRO_REFERENCE,
  JULIA_EXPAND_REFERENCE,
  JULIA_MACRO_REFERENCE,
  macroPresets,
  RUST_HYGIENE_REFERENCE,
} from './content/macro';
import {
  PYTHON_ADAPTIVE_REFERENCE,
  shapesPresets,
  V8_IC_REFERENCE,
  V8_MAP_REFERENCE,
  V8_POINTER_REFERENCE,
  V8_PROPERTIES_REFERENCE,
} from './content/shapes';
import { DesugarView } from './components/DesugarView';
import { MacroView } from './components/MacroView';
import {
  lazyPresets,
  V8_HINTS_REFERENCE,
  V8_KEYWORDS_SOURCE,
  V8_PREPARSER_REFERENCE,
  V8_PREPARSER_SOURCE,
  V8_SCANNER_REFERENCE,
} from './content/lazy';
import {
  ignitionPresets,
  V8_BYTECODES_SOURCE,
  V8_IGNITION_REFERENCE,
  V8_MAGLEV_REFERENCE,
  V8_OPTIMIZER_SOURCE,
  V8_SPARKPLUG_REFERENCE,
} from './content/ignition';
import {
  dispatchPresets,
  JULIA_DISPATCH_SOURCE,
  JULIA_FUNCTIONS_REFERENCE,
  JULIA_METHODS_REFERENCE,
  JULIA_SUBTYPE_SOURCE,
} from './content/dispatch';
import {
  JULIA_INFERENCE_REFERENCE,
  JULIA_INFERENCE_SOURCE,
  JULIA_INLINING_SOURCE,
  JULIA_PERFORMANCE_REFERENCE,
  specializePresets,
} from './content/specialize';
import { SEA_CLICK_GCM, SEA_CLICK_IR, SEA_GRAAL_SOURCE, SEA_V8_REFERENCE, seaNodesPresets } from './content/seanodes';
import { MEMORY_COOKBOOK, MEMORY_GRAAL_SOURCE, MEMORY_JLS, memoryModelPresets } from './content/memmodel';
import { ACTORS_GUIDE, ACTORS_MESSAGES, ACTORS_SIGNALS, ACTORS_SUPERVISORS, actorsPresets } from './content/actors';
import { OBJECTS_ABI, OBJECTS_GO, OBJECTS_ITABLE, objectsPresets } from './content/objects';
import { LAZYEVAL_DEMAND, LAZYEVAL_GC, LAZYEVAL_STG, lazyevalPresets } from './content/lazyeval';
import { SQLQUERY_JIT, SQLQUERY_NEUMANN, SQLQUERY_SELINGER, SQLQUERY_WHERE, sqlqueryPresets } from './content/sqlquery';
import { LEVELS_CHOW, LEVELS_MAPLE, LEVELS_MLIR, LEVELS_RAMSEY, levelsPresets } from './content/levels';
import { PGEN_ASDL, PGEN_PEP339, PGEN_PEP617, pgenPresets } from './content/pgen';
import { PYCOMPILE_DIS, PYCOMPILE_PEP227, PYCOMPILE_PEP3104, pycompilePresets } from './content/pycompile';
import { PYOBJECT_DATAMODEL, PYOBJECT_PEP659, PYOBJECT_TYPEOBJ, pyobjectPresets } from './content/pyobject';
import { TIERED_MICROSOFT, TIERED_OSR, TIERED_SELF, tieredPresets } from './content/tiered';
import { SYMTAB_JLS, SYMTAB_OVERVIEW, SYMTAB_PROCESSOR, symtabPresets } from './content/symtab';
import { EXCEPTIONS_ITANIUM, EXCEPTIONS_JLS, EXCEPTIONS_JVMS, exceptionsPresets } from './content/exceptions';
import { REWRITE_CROCUS, REWRITE_RULES, REWRITE_SSA, rewritePresets } from './content/rewrite';
import { NULLSAFE_DOCS, NULLSAFE_HOARE, NULLSAFE_SPEC, nullsafePresets } from './content/nullsafe';
import { LINKING_LD, LINKING_LLD, LINKING_START, linkingPresets } from './content/linking';
import { LOOKAHEAD_JLS, LOOKAHEAD_LLSTAR, LOOKAHEAD_MAIL, lookaheadPresets } from './content/lookahead';
import { LINEENDS_ECMA, LINEENDS_GO, LINEENDS_KOTLIN, lineendsPresets } from './content/lineends';
import { TILES_DAG, TILES_IBURG, TILES_PPCI, tilesPresets } from './content/tiles';
import { GOSCHED_DESIGN, GOSCHED_PREEMPT, GOSCHED_STACKS, goschedPresets } from './content/gosched';
import { OWNERSHIP_ELABORATION, OWNERSHIP_RATTLE, OWNERSHIP_RFC, ownershipPresets } from './content/ownership';
import { BORROWCK_NLL, BORROWCK_POLONIUS, BORROWCK_RATTLE, borrowckPresets } from './content/borrowck';
import { MATCHING_RATTLE, MATCHING_RUSTC, MATCHING_TREES, matchingPresets } from './content/matching';
import { CONTRACTS_DIJKSTRA, CONTRACTS_OMEGA, CONTRACTS_RATTLE, contractsPresets } from './content/contracts';
import { PROVEN_ALIVE, PROVEN_CROCUS, PROVEN_LEROY, PROVEN_MCCARTHY, PROVEN_RATTLE, provenPresets } from './content/proven';
import { TRAITS_CHALK, TRAITS_COHERENCE, TRAITS_NEXT, TRAITS_ORPHAN, TRAITS_RATTLE, TRAITS_RESOLUTION, traitsPresets } from './content/traits';
import { TURBO_BUILTINS, TURBO_CSA, TURBO_LOWERING, TURBO_POINTERS, TURBO_SEA, turbofanPresets } from './content/turbofan';
import { ShapesView } from './components/ShapesView';
import { LazyView } from './components/LazyView';
import { IgnitionView } from './components/IgnitionView';
import { DispatchView } from './components/DispatchView';
import { SpecializeView } from './components/SpecializeView';
import { SeaNodesView } from './components/SeaNodesView';
import { MemoryModelView } from './components/MemoryModelView';
import { ActorsView } from './components/ActorsView';
import { ObjectsView } from './components/ObjectsView';
import { LazyEvalView } from './components/LazyEvalView';
import { SqlQueryView } from './components/SqlQueryView';
import { LevelsView } from './components/LevelsView';
import { PgenView } from './components/PgenView';
import { PycompileView } from './components/PycompileView';
import { PyobjectView } from './components/PyobjectView';
import { TieredView } from './components/TieredView';
import { SymtabView } from './components/SymtabView';
import { ExceptionsView } from './components/ExceptionsView';
import { RewriteView } from './components/RewriteView';
import { NullsafeView } from './components/NullsafeView';
import { LinkingView } from './components/LinkingView';
import { LookaheadView } from './components/LookaheadView';
import { LineendsView } from './components/LineendsView';
import { TilesView } from './components/TilesView';
import { GoschedView } from './components/GoschedView';
import { OwnershipView } from './components/OwnershipView';
import { BorrowckView } from './components/BorrowckView';
import { MatchingView } from './components/MatchingView';
import { ContractsView } from './components/ContractsView';
import { ProvenView } from './components/ProvenView';
import { TraitsView } from './components/TraitsView';
import { TurbofanView } from './components/TurbofanView';
import { analyzeMemssa } from './compiler/memssa';
import {
  GCC_VIRTUAL_OPERANDS_REFERENCE,
  LLVM_DSE_REFERENCE,
  LLVM_MEMORY_SSA_REFERENCE,
  memssaPresets,
} from './content/memssa';
import { MemssaView } from './components/MemssaView';
import { RegisterSettingsFieldset } from './components/RegallocView';
import type { RegisterSettings } from './compiler/regalloc';
import { compile, type Stage, type OptimizationOptions } from './compiler';
import { ResultView, traceLength, traceMessage } from './components/Views';
import {
  lessons,
  presets,
  chapters,
  chapterUrl,
  BOOK,
  defaultOptions,
  flowPresets,
  CONTROL_FLOW_REFERENCE,
  dataflowPresets,
  DATAFLOW_REFERENCE,
  CONSTANT_PROPAGATION_REFERENCE,
  type Lesson,
} from './content/lessons';
import {
  emptyNotebook,
  validateNotebook,
  readUrl,
  shareUrl,
  STORAGE_KEY,
  MAX_SOURCE,
  type Route,
  type Notebook,
  type NoteId,
} from './state';
import type { SearchTarget } from './content/search';
import { noteAnchor, readingAnchor } from './content/search-anchors';
import type { GlossaryEntry } from './content/glossary';
import { newTerms, recaps } from './content/recap';
import type { AssemblyTopic } from './compiler/assembly/model';

const AssemblyAppendix = lazy(() => import('./components/AssemblyAppendix'));
const GlossaryView = lazy(() => import('./components/GlossaryView'));
const loadSearch = () => import('./components/SearchDialog');
const SearchDialog = lazy(loadSearch);
type AssemblyJump = { topic: AssemblyTopic; panel: 'guide' | 'lab' | 'reading' | 'recall'; key: number };
type RecapReturn = { from: Stage; to: Stage; index: number };
const initial = readUrl(window.location.search);
const stageNames: Record<Stage, string> = {
  lex: T('词法分析'),
  parse: T('语法分析'),
  semantic: T('语义分析'),
  ir: T('中间代码'),
  optimize: T('代码优化'),
  vm: T('虚拟机执行'),
  cfg: T('控制流图'),
  dataflow: T('数据流分析'),
  dominance: T('支配关系'),
  automata: T('正则与自动机'),
  grammar: T('文法与预测分析'),
  lr: T('移进与规约'),
  ssa: T('静态单赋值'),
  minimize: T('DFA 最小化'),
  outssa: T('SSA 消除'),
  functions: T('函数与调用栈'),
  regalloc: T('寄存器分配'),
  schedule: T('指令排序与窥孔优化'),
  cse: T('公共子表达式与循环外提'),
  gc: T('垃圾收集'),
  ssaopt: T('SSA 优化与复制合并'),
  codegen: T('指令选择与代码生成'),
  interproc: T('跨过程分析与内联'),
  attribute: T('属性计算'),
  loopopt: T('强度削减与循环倒置'),
  pre: T('部分冗余消除与全局值编号'),
  lcm: T('代码提升与懒惰代码移动'),
  ivelim: T('归纳变量消除'),
  reassoc: T('重新结合'),
  irforms: T('中间代码的层次与形态'),
  pdg: T('程序依赖图'),
  flowopt: T('控制流优化'),
  tailcall: T('尾调用与叶子函数'),
  machines: T('栈机与寄存器机'),
  activation: T('活动记录与访问链接'),
  escape: T('逃逸分析与标量替换'),
  gengc: T('分代收集与增量收集'),
  lalr: T('LR(1) 与 LALR(1)'),
  speculate: T('推测优化与逆优化'),
  vectorize: T('循环向量化'),
  bounds: T('边界检查消除'),
  backtrack: T('回溯与左公因子'),
  closure: T('闭包与自由变量'),
  typeinfer: T('类型推断'),
  flowcheck: T('控制流检查'),
  refcount: T('引用计数的插入与省略'),
  safepoint: T('安全点与栈图'),
  devirt: T('虚方法与多态内联'),
  alias: T('别名分析与指针'),
  burs: T('指令选择：怎样才最省'),
  concurrent: T('并发收集与写屏障'),
  locks: T('锁消除与锁粗化'),
  slp: T('SLP 向量化'),
  recovery: T('语法错误恢复'),
  memssa: T('内存 SSA'),
  precedence: T('运算符优先级解析'),
  coroutine: T('协程与状态机'),
  generics: T('泛型的实现'),
  variance: T('子类型与型变'),
  desugar: T('去除语法糖'),
  macro: T('宏展开'),
  shapes: T('隐藏类'),
  lazy: T('懒解析'),
  ignition: T('累加器字节码'),
  dispatch: T('多重分派'),
  specialize: T('方法特化'),
  seanodes: T('节点之海'),
  memmodel: T('线程与内存模型'),
  actors: T('Actor 与信箱'),
  objects: T('对象的布局与多重继承'),
  lazyeval: T('延迟求值'),
  sqlquery: T('编译一条 SQL 查询'),
  levels: T('一种 IR，从高到低'),
  pgen: T('用工具生成语法分析器'),
  pycompile: T('Python 的符号表和字节码'),
  pyobject: T('Python 的对象、类型和协议'),
  tiered: T('分层编译和栈上替换'),
  symtab: T('符号表分几遍建立'),
  exceptions: T('异常：从检查到执行'),
  rewrite: T('用规则改写 SSA'),
  nullsafe: T('Null 安全：检查过的值换一个类型'),
  linking: T('从汇编到进程：汇编、链接和启动'),
  lookahead: T('往后看几个 Token：手写的语法分析器怎样选路'),
  lineends: T('行尾要不要分号：Go、Kotlin 和 JavaScript 的三种规则'),
  tiles: T('自己写一张指令表：贪婪地选，还是算清楚再选'),
  gosched: T('goroutine 怎样排队：通道、调度器和线程'),
  ownership: T('谁来丢弃：Rust 和 Rattle 的所有权'),
  borrowck: T('借出去多久：Rust 和 Rattle 的借用检查'),
  matching: T('一种情况也不漏：模式匹配的检查与编译'),
  contracts: T('先证明，再编译：契约与证明义务'),
  proven: T('编译器自己对不对：逐条证明编译规则'),
  traits: T('trait 求解：编译器怎样找到该用的 impl'),
  turbofan: T('逐级降低：a + b 怎样变成机器操作'),
  contextfree: T('上下文无关文法'),
};
type InputKind = 'program' | 'automata' | 'grammar' | 'lr' | 'lalr' | 'minimize' | 'functions' | 'gc' | 'attribute' | 'contextfree' | 'activation' | 'escape' | 'gengc' | 'speculate' | 'vectorize' | 'bounds' | 'backtrack' | 'closure' | 'typeinfer' | 'flowcheck' | 'refcount' | 'safepoint' | 'devirt' | 'alias' | 'burs' | 'concurrent' | 'locks' | 'slp' | 'recovery' | 'memssa' | 'precedence' | 'coroutine' | 'generics' | 'variance' | 'desugar' | 'macro' | 'shapes' | 'lazy' | 'ignition' | 'dispatch' | 'specialize' | 'seanodes' | 'memmodel' | 'actors' | 'objects' | 'lazyeval' | 'sqlquery' | 'levels' | 'pgen' | 'pycompile' | 'pyobject' | 'tiered' | 'symtab' | 'exceptions' | 'rewrite' | 'nullsafe' | 'linking' | 'lookahead' | 'lineends' | 'tiles' | 'gosched' | 'ownership' | 'borrowck' | 'matching' | 'contracts' | 'proven' | 'traits' | 'turbofan';
// Rules and grammar labs keep their own input instead of a Mini C program.
const kindOf = (route: Route): InputKind =>
  route === 'interproc' || route === 'tailcall' ? 'functions' // share the function program with lab 16
    : route === 'automata' || route === 'grammar' || route === 'lr' || route === 'lalr' || route === 'minimize' || route === 'functions' || route === 'gc' || route === 'attribute' || route === 'contextfree' || route === 'activation' || route === 'escape' || route === 'gengc' || route === 'speculate' || route === 'vectorize' || route === 'bounds' || route === 'backtrack' || route === 'closure' || route === 'typeinfer' || route === 'flowcheck' || route === 'refcount' || route === 'safepoint' || route === 'devirt' || route === 'alias' || route === 'burs' || route === 'concurrent' || route === 'locks' || route === 'slp' || route === 'recovery' || route === 'memssa' || route === 'precedence' || route === 'coroutine' || route === 'generics' || route === 'variance' || route === 'desugar' || route === 'macro' || route === 'shapes' || route === 'lazy' || route === 'ignition' || route === 'dispatch' || route === 'specialize' || route === 'seanodes' || route === 'memmodel' || route === 'actors' || route === 'objects' || route === 'lazyeval' || route === 'sqlquery' || route === 'levels' || route === 'pgen' || route === 'pycompile' || route === 'pyobject' || route === 'tiered' || route === 'symtab' || route === 'exceptions' || route === 'rewrite' || route === 'nullsafe' || route === 'linking' || route === 'lookahead' || route === 'lineends' || route === 'tiles' || route === 'gosched' || route === 'ownership' || route === 'borrowck' || route === 'matching' || route === 'contracts' || route === 'proven' || route === 'traits' || route === 'turbofan' ? route : 'program';
const inputCopy = {
  program: {
    title: T('源程序'),
    format: T('Mini C / 教学语言'),
    custom: T('自定义程序'),
    file: 'experiment.mc',
    field: T('源程序代码'),
    run: T('运行编译'),
    dirty: T('代码已修改。运行编译后更新右侧结果。'),
    presets,
  },
  functions: {
    title: T('函数程序'), format: T('Mini C / 函数方言'), custom: T('自定义函数程序'), file: 'functions.mc',
    field: T('函数程序代码'), run: T('编译并执行函数'), dirty: T('函数程序已修改。编译并执行后更新右侧结果。'),
    presets: functionPresets,
  },
  activation: {
    title: T('嵌套函数程序'), format: T('Mini C / 嵌套函数方言'), custom: T('自定义嵌套函数程序'), file: 'nested.mc',
    field: T('嵌套函数程序代码'), run: T('编译并运行'), dirty: T('程序已修改。编译并运行后更新右侧结果。'),
    presets: activationPresets,
  },
  escape: {
    title: T('对象程序'), format: T('Mini C / 对象方言'), custom: T('自定义对象程序'), file: 'objects.mc',
    field: T('对象程序代码'), run: T('分析并运行'), dirty: T('程序已修改。分析并运行后更新右侧结果。'),
    presets: escapePresets,
  },
  gengc: {
    title: T('对象程序与堆'), format: T('Mini C / 对象方言 + 堆的设置'), custom: T('自定义对象程序'), file: 'heap.mc',
    field: T('对象程序与堆的设置'), run: T('运行并收集'), dirty: T('程序已修改。运行并收集后更新右侧结果。'),
    presets: gengcPresets,
  },
  speculate: {
    title: T('函数程序与编译的设置'), format: T('Mini C / 函数方言 + // jit 设置'), custom: T('自定义函数程序'), file: 'program.jit',
    field: T('函数程序与编译的设置'), run: T('解释并编译'), dirty: T('程序已修改。解释并编译后更新右侧结果。'),
    presets: speculatePresets,
  },
  vectorize: {
    title: T('数组循环与向量宽度'), format: T('数组方言 + // simd 设置'), custom: T('自定义数组循环'), file: 'loops.simd',
    field: T('数组循环与向量宽度'), run: T('分析并向量化'), dirty: T('程序已修改。分析并向量化后更新右侧结果。'),
    presets: vectorizePresets,
  },
  bounds: {
    title: T('数组循环与输入'), format: T('数组方言 + // input 输入'), custom: T('自定义数组循环'), file: 'loops.bce',
    field: T('数组循环与输入'), run: T('证明并运行'), dirty: T('程序已修改。证明并运行后更新右侧结果。'),
    presets: boundsPresets,
  },
  backtrack: {
    title: T('文法与输入'), format: T('产生式 / %% / 输入'), custom: T('自定义文法'), file: 'grammar.bt',
    field: T('文法与输入'), run: T('回溯并提取'), dirty: T('文法或输入已修改。回溯并提取后更新右侧结果。'),
    presets: backtrackPresets,
  },
  closure: {
    title: T('闭包程序'), format: T('闭包方言'), custom: T('自定义闭包程序'), file: 'closures.fn',
    field: T('闭包程序代码'), run: T('分析并运行'), dirty: T('程序已修改。分析并运行后更新右侧结果。'),
    presets: closurePresets,
  },
  typeinfer: {
    title: T('不写类型的程序'), format: T('闭包方言'), custom: T('自定义程序'), file: 'infer.fn',
    field: T('程序代码'), run: T('推断并运行'), dirty: T('程序已修改。推断并运行后更新右侧结果。'),
    presets: typeInferPresets,
  },
  flowcheck: {
    title: T('控制流程序'), format: T('控制流方言'), custom: T('自定义程序'), file: 'flow.fn',
    field: T('程序代码'), run: T('检查并运行'), dirty: T('程序已修改。检查并运行后更新右侧结果。'),
    presets: flowCheckPresets,
  },
  refcount: {
    title: T('对象程序'), format: T('Mini C / 对象方言'), custom: T('自定义对象程序'), file: 'refcount.mc',
    field: T('对象程序代码'), run: T('插入加减并运行'), dirty: T('程序已修改。插入加减并运行后更新右侧结果。'),
    presets: refcountPresets,
  },
  safepoint: {
    title: T('对象程序'), format: T('Mini C / 对象方言'), custom: T('自定义对象程序'), file: 'safepoint.mc',
    field: T('对象程序代码'), run: T('插入安全点并运行'), dirty: T('程序已修改。插入安全点并运行后更新右侧结果。'),
    presets: safepointPresets,
  },
  devirt: {
    title: T('带继承的程序'), format: T('Mini C / 类与方法'), custom: T('自定义带继承的程序'), file: 'devirt.mc',
    field: T('带继承的程序代码'), run: T('分析并内联'), dirty: T('程序已修改。分析并内联后更新右侧结果。'),
    presets: devirtPresets,
  },
  alias: {
    title: T('带指针的程序'), format: T('像 C 的方言 / & 与 *'), custom: T('自定义带指针的程序'), file: 'alias.c',
    field: T('带指针的程序代码'), run: T('分析指针并优化'), dirty: T('程序已修改。分析指针并优化后更新右侧结果。'),
    presets: aliasPresets,
  },
  burs: {
    title: T('程序与代价'), format: T('直线程序 / cost 与 without'), custom: T('自定义直线程序'), file: 'burs.c',
    field: T('直线程序代码'), run: T('选择指令并执行'), dirty: T('程序已修改。选择指令并执行后更新右侧结果。'),
    presets: bursPresets,
  },
  concurrent: {
    title: T('多线程的对象程序与堆'), format: T('Mini C / 对象方言 + spawn + 堆的设置'), custom: T('自定义多线程程序'), file: 'threads.mc',
    field: T('多线程程序与堆的设置'), run: T('运行并收集'), dirty: T('程序已修改。运行并收集后更新右侧结果。'),
    presets: concurrentPresets,
  },
  locks: {
    title: T('多线程的对象程序与锁'), format: T('Mini C / 对象方言 + spawn + synchronized'), custom: T('自定义加锁的程序'), file: 'locks.mc',
    field: T('多线程程序与调度的设置'), run: T('分析并运行'), dirty: T('程序已修改。分析并运行后更新右侧结果。'),
    presets: locksPresets,
  },
  slp: {
    title: T('直线代码与向量宽度'), format: T('数组方言 + // simd 设置'), custom: T('自定义直线代码'), file: 'block.simd',
    field: T('直线代码与向量宽度'), run: T('分析并向量化'), dirty: T('程序已修改。分析并向量化后更新右侧结果。'),
    presets: slpPresets,
  },
  recovery: {
    title: T('文法与输入'), format: T('产生式 / %% / 输入'), custom: T('自定义文法'), file: 'grammar.rec',
    field: T('文法与输入'), run: T('解析并恢复'), dirty: T('文法或输入已修改。解析并恢复后更新右侧结果。'),
    presets: recoveryPresets,
  },
  memssa: {
    title: T('带指针的程序'), format: T('像 C 的方言 / & 与 *'), custom: T('自定义带指针的程序'), file: 'memssa.c',
    field: T('带指针的程序代码'), run: T('编版本号并优化'), dirty: T('程序已修改。编版本号并优化后更新右侧结果。'),
    presets: memssaPresets,
  },
  precedence: {
    title: T('运算符表与表达式'), format: T('运算符表 / %% / 表达式'), custom: T('自定义运算符表'), file: 'operators.prec',
    field: T('运算符表与表达式'), run: T('解析表达式'), dirty: T('运算符表或表达式已修改。解析表达式后更新右侧结果。'),
    presets: precedencePresets,
  },
  coroutine: {
    title: T('带 yield 的程序'), format: T('gen 函数 / next / send / value'), custom: T('自定义协程程序'), file: 'coroutine.c',
    field: T('协程程序代码'), run: T('改写成状态机'), dirty: T('程序已修改。改写成状态机后更新右侧结果。'),
    presets: coroutinePresets,
  },
  generics: {
    title: T('带类型参数的程序'), format: T('struct / trait / impl / 泛型函数'), custom: T('自定义泛型程序'), file: 'generics.c',
    field: T('泛型程序代码'), run: T('用五种做法编译'), dirty: T('程序已修改。用五种做法编译后更新右侧结果。'),
    presets: genericsPresets,
  },
  variance: {
    title: T('带子类型的程序'), format: T('class / extends / List<out T> / fn(A): B'), custom: T('自定义子类型程序'), file: 'variance.c',
    field: T('子类型程序代码'), run: T('用五种规则检查'), dirty: T('程序已修改。用五种规则检查后更新右侧结果。'),
    presets: variancePresets,
  },
  desugar: {
    title: T('带语法糖的程序'), format: T('for (int x : a) / += / ++ / Integer / int... / assert'), custom: T('自定义带语法糖的程序'), file: 'Sugar.java',
    field: T('带语法糖的程序代码'), run: T('改写并生成字节码'), dirty: T('程序已修改。改写并生成字节码后更新右侧结果。'),
    presets: desugarPresets,
  },
  macro: {
    title: T('带宏的程序'), format: 'macro f(a, b) => … / { … } / when … else …', custom: T('自定义带宏的程序'), file: 'macros.txt',
    field: T('带宏的程序代码'), run: T('用五种做法展开'), dirty: T('程序已修改。用五种做法展开后更新右侧结果。'),
    presets: macroPresets,
  },
  shapes: {
    title: T('JavaScript 程序'), format: 'const p = {x: 1} / p.y = 2 / delete p.x', custom: T('自定义 JavaScript 程序'), file: 'shapes.js',
    field: T('JavaScript 程序代码'), run: T('用五种做法执行'), dirty: T('程序已修改。用五种做法执行后更新右侧结果。'),
    presets: shapesPresets,
  },
  lazy: {
    title: T('JavaScript 程序'), format: 'function f(a) { … } / (function () { … })()', custom: T('自定义 JavaScript 程序'), file: 'lazy.js',
    field: T('JavaScript 程序代码'), run: T('用五种做法加载'), dirty: T('程序已修改。用五种做法加载后更新右侧结果。'),
    presets: lazyPresets,
  },
  ignition: {
    title: T('JavaScript 程序'), format: 'function f(a, b) { … } / print(f(1, 2));', custom: T('自定义 JavaScript 程序'), file: 'ignition.js',
    field: T('JavaScript 程序代码'), run: T('编译成五种代码并执行'), dirty: T('程序已修改。编译并执行后更新右侧结果。'),
    presets: ignitionPresets,
  },
  dispatch: {
    title: T('Julia 程序'), format: 'f(x::Int64) = … / println(f(1))', custom: T('自定义 Julia 程序'), file: 'dispatch.jl',
    field: T('Julia 程序代码'), run: T('按五种规则执行'), dirty: T('程序已修改。按五种规则执行后更新右侧结果。'),
    presets: dispatchPresets,
  },
  specialize: {
    title: T('Julia 程序'), format: 'f(x) = … / println(f(1))', custom: T('自定义 Julia 程序'), file: 'specialize.jl',
    field: T('Julia 程序代码'), run: T('按五种做法执行'), dirty: T('程序已修改。按五种做法执行后更新右侧结果。'),
    presets: specializePresets,
  },
  seanodes: {
    title: T('一个函数和对它的调用'), format: 'int f(int a) { … } / f(3);', custom: T('自定义函数'), file: 'seanodes.java',
    field: T('函数代码'), run: T('建图并放回基本块'), dirty: T('函数已修改。重新建图后更新右侧结果。'),
    presets: seaNodesPresets,
  },
  memmodel: {
    title: T('几个线程和它们共用的字段'), format: 'int x = 0; / thread A { … } / print(x);', custom: T('自定义线程'), file: 'threads.java',
    field: T('线程代码'), run: T('走遍所有先后'), dirty: T('代码已修改。重新执行后更新右侧结果。'),
    presets: memoryModelPresets,
  },
  actors: {
    title: T('互相写信的 Actor'), format: 'main() -> P = spawn(fun() -> … end), P ! {hello, self()}.', custom: T('自定义 Actor'), file: 'actors.erl',
    field: T('Erlang 代码'), run: T('编译并执行'), dirty: T('代码已修改。重新执行后更新右侧结果。'),
    presets: actorsPresets,
  },
  objects: {
    title: T('类和对象'), format: 'class C : public A, public B { … }; int main() { … }', custom: T('自定义类'), file: 'objects.cpp',
    field: T('C++ 代码'), run: T('排布局并执行'), dirty: T('代码已修改。重新执行后更新右侧结果。'),
    presets: objectsPresets,
  },
  lazyeval: {
    title: T('函数式程序'), format: 'f x = …   main = do { print … }', custom: T('自定义程序'), file: 'lazy.hs',
    field: T('Haskell 代码'), run: T('翻译并执行'), dirty: T('代码已修改。重新执行后更新右侧结果。'),
    presets: lazyevalPresets,
  },
  sqlquery: {
    title: T('表和查询'), format: 'create table …;   insert into …;   select …;', custom: T('自定义查询'), file: 'query.sql',
    field: T('SQL 语句'), run: T('编译并执行'), dirty: T('语句已修改。重新执行后更新右侧结果。'),
    presets: sqlqueryPresets,
  },
  levels: {
    title: T('一段 Java 程序'), format: 'class C { … }   static int f(int[] a) { … }   print(…);', custom: T('自定义程序'), file: 'Main.java',
    field: T('Java 程序'), run: T('逐级降低'), dirty: T('程序已修改。重新执行后更新右侧结果。'),
    presets: levelsPresets,
  },
  pgen: {
    title: T('文法和程序'), format: 'add: mul (\'+\' mul)* … %% 2 + 3 %% add: fold', custom: T('自定义文法'), file: 'Grammar',
    field: T('文法和程序'), run: T('生成并分析'), dirty: T('文法或程序已修改。重新执行后更新右侧结果。'),
    presets: pgenPresets,
  },
  pycompile: {
    title: T('Python 程序'), format: 'def … / class … / if … / while … / nonlocal …', custom: T('自定义程序'), file: 'main.py',
    field: T('Python 程序'), run: T('编译'), dirty: T('程序已修改。重新编译后更新右侧结果。'),
    presets: pycompilePresets,
  },
  pyobject: {
    title: T('Python 程序'), format: 'def … / class … / if … / while … / nonlocal …', custom: T('自定义程序'), file: 'main.py',
    field: T('Python 程序'), run: T('执行'), dirty: T('程序已修改。重新执行后更新右侧结果。'),
    presets: pyobjectPresets,
  },
  tiered: {
    title: T('要执行的程序'), format: '// jvm …; int f(int x) { … } / while / if / print', custom: T('自定义程序'), file: 'main.fn',
    field: T('要执行的程序'), run: T('执行'), dirty: T('程序已修改。重新执行后更新右侧结果。'),
    presets: tieredPresets,
  },
  symtab: {
    title: T('要检查的程序'), format: 'class A extends B { int x = 1; void f(int n) { … } }', custom: T('自定义程序'), file: 'Main.java',
    field: T('要检查的程序'), run: T('检查'), dirty: T('程序已修改。重新检查后更新右侧结果。'),
    presets: symtabPresets,
  },
  exceptions: {
    title: T('会抛出异常的程序'), format: 'class E extends Exception { } class Main { static void f() throws E { … } … }', custom: T('自定义程序'), file: 'Main.java',
    field: T('会抛出异常的程序'), run: T('编译并执行'), dirty: T('程序已修改。重新编译并执行后更新右侧结果。'),
    presets: exceptionsPresets,
  },
  rewrite: {
    title: T('规则和函数'), format: '(Mul64 (Const64 [1]) x) => x %% (Mul64 ...) => (MULQ ...) %% func f(a int64) int64 { return a * 1 }', custom: T('自定义规则'), file: 'rewrite.rules',
    field: T('规则和函数'), run: T('用规则改写'), dirty: T('输入已修改。重新改写后更新右侧结果。'),
    presets: rewritePresets,
  },
  nullsafe: {
    title: T('要检查 null 的程序'), format: 'class T(val a: String?) fun f(x: T?) { if (x != null) println(x.a?.length) } fun main() { … }', custom: T('自定义程序'), file: 'main.kt',
    field: T('要检查 null 的程序'), run: T('检查并执行'), dirty: T('程序已修改。重新检查并执行后更新右侧结果。'),
    presets: nullsafePresets,
  },
  linking: {
    title: T('要链接的汇编文件'), format: '%% main.s … call print … %% libmini.a: print.s … %% run world', custom: T('自定义文件'), file: 'program.s',
    field: T('要链接的汇编文件'), run: T('汇编、链接并执行'), dirty: T('文件已修改。重新汇编、链接并执行后更新右侧结果。'),
    presets: linkingPresets,
  },
  lookahead: {
    title: T('要分析的 Java 语句'), format: 'a = (x) + 1; b = (x) y; c = (x) -> y; Map<String, List<A>> m; yield x;', custom: T('自定义语句'), file: 'Statements.java',
    field: T('要分析的 Java 语句'), run: T('分析语句'), dirty: T('语句已修改。重新分析后更新右侧结果。'),
    presets: lookaheadPresets,
  },
  lineends: {
    title: T('要读的语句'), format: 'total = price ⏎ - discount ⏎ if (ready) { start() }', custom: T('自定义语句'), file: 'statements.txt',
    field: T('要读的语句'), run: T('读语句'), dirty: T('语句已修改。重新读取后更新右侧结果。'),
    presets: lineendsPresets,
  },
  tiles: {
    title: T('指令表和一条语句'), format: 'Lea 4: reg <- reg + 4 * reg ⏎ … ⏎ %% ⏎ a[i] = b', custom: T('自定义指令表'), file: 'instructions.txt',
    field: T('指令表和要翻译的语句'), run: T('选指令'), dirty: T('指令表或语句已修改。重新选指令后更新右侧结果。'),
    presets: tilesPresets,
  },
  gosched: {
    title: T('一小段 Go 程序'), format: '// GOMAXPROCS=2 slice=10 ⏎ func main() { c := make(chan int); go f(c); println(<-c) }', custom: T('自定义 Go 程序'), file: 'program.go',
    field: T('要运行的 Go 程序'), run: T('运行程序'), dirty: T('程序已修改。重新运行后更新右侧结果。'),
    presets: goschedPresets,
  },
  ownership: {
    title: T('一小段 Rust 程序'), format: '// ask = 1 0 ⏎ struct File(&\'static str); ⏎ fn main() { let f = File("a"); if ask() { drop(f); } }', custom: T('自定义 Rust 程序'), file: 'program.rs',
    field: T('要检查的 Rust 程序'), run: T('检查并运行'), dirty: T('程序已修改。重新运行后更新右侧结果。'),
    presets: ownershipPresets,
  },
  borrowck: {
    title: T('一小段借来借去的 Rust'), format: 'fn main() { let mut n = 1; let r = &mut n; *r += 1; n += 10; }', custom: T('自定义借用程序'), file: 'program.rs',
    field: T('要检查借用的 Rust 程序'), run: T('检查借用'), dirty: T('程序已修改。重新检查后更新右侧结果。'),
    presets: borrowckPresets,
  },
  matching: {
    title: T('一小段带枚举和 match 的 Rust'), format: 'fn sign(n: i32) -> i32 { match n { 0 => 0, 1.. => 1, _ => -1 } }', custom: T('自定义模式匹配程序'), file: 'program.rs',
    field: T('要检查模式的 Rust 程序'), run: T('检查模式'), dirty: T('程序已修改。重新检查后更新右侧结果。'),
    presets: matchingPresets,
  },
  contracts: {
    title: T('一小段带契约的 Rattle'), format: 'fn half(n: u8) -> u8 ensures { result ≤ n } { n / 2 }', custom: T('自定义带契约的程序'), file: 'program.rt',
    field: T('要证明的 Rattle 程序'), run: T('列出目标并证明'), dirty: T('程序已修改。重新证明后更新右侧结果。'),
    presets: contractsPresets,
  },
  proven: {
    title: T('一个小编译器的规则'), format: 'a + b => b; push rax; a; pop rcx; add rax, rcx', custom: T('自定义编译规则'), file: 'rules.txt',
    field: T('要证明的编译规则'), run: T('逐条证明'), dirty: T('规则已修改。重新证明后更新右侧结果。'),
    presets: provenPresets,
  },
  traits: {
    title: T('一小块真的 Rust'), format: 'impl<A: Show, B: Show> Show for (A, B) { … }', custom: T('自定义 Rust 程序'), file: 'traits.rs',
    field: T('要求解的 Rust 程序'), run: T('检查并运行'), dirty: T('程序已修改。重新检查后更新右侧结果。'),
    presets: traitsPresets,
  },
  turbofan: {
    title: T('一个 JavaScript 函数和对它的调用'), format: 'function add(a, b) { return a + b; }', custom: T('自定义 JavaScript 程序'), file: 'turbofan.js',
    field: T('要编译的 JavaScript 程序'), run: T('编译并运行'), dirty: T('程序已修改。重新编译后更新右侧结果。'),
    presets: turbofanPresets,
  },
  gc: {
    title: T('堆与操作'), format: T('对象 / 根 / %% / 操作'), custom: T('自定义堆'), file: 'heap.gc',
    field: T('堆描述与操作'), run: T('运行垃圾收集'), dirty: T('堆或操作已修改。运行垃圾收集后更新右侧结果。'),
    presets: gcPresets,
  },
  automata: {
    title: T('词法规则与输入'),
    format: T('名称: 正则 / %% / 输入'),
    custom: T('自定义规则'),
    file: 'rules.lex',
    field: T('词法规则与输入'),
    run: T('生成自动机'),
    dirty: T('规则或输入已修改。生成自动机后更新右侧结果。'),
    presets: automataPresets,
  },
  minimize: {
    title: T('词法规则与输入'),
    format: T('名称: 正则 / %% / 输入'),
    custom: T('自定义规则'),
    file: 'rules.min.lex',
    field: T('词法规则与输入'),
    run: T('最小化 DFA'),
    dirty: T('规则或输入已修改。最小化 DFA 后更新右侧结果。'),
    presets: minimizationPresets,
  },
  grammar: {
    title: T('文法与输入'),
    format: T('产生式 / %% / 输入'),
    custom: T('自定义文法'),
    file: 'grammar.ll',
    field: T('文法与输入'),
    run: T('计算分析表'),
    dirty: T('文法或输入已修改。计算分析表后更新右侧结果。'),
    presets: grammarPresets,
  },
  lr: {
    title: T('文法与输入'),
    format: T('产生式 / %% / 输入'),
    custom: T('自定义文法'),
    file: 'grammar.lr',
    field: T('文法与输入'),
    run: T('构造 LR 表'),
    dirty: T('文法或输入已修改。构造 LR 表后更新右侧结果。'),
    presets: lrPresets,
  },
  lalr: {
    title: T('文法与输入'),
    format: T('产生式 / %% / 输入'),
    custom: T('自定义文法'),
    file: 'grammar.lalr',
    field: T('文法与输入'),
    run: T('构造三张表'),
    dirty: T('文法或输入已修改。构造三张表后更新右侧结果。'),
    presets: lalrPresets,
  },
  attribute: {
    title: T('属性文法与输入'),
    format: T('产生式 [ 规则 ] / %% / 输入'),
    custom: T('自定义属性文法'),
    file: 'grammar.ag',
    field: T('属性文法与输入'),
    run: T('计算属性'),
    dirty: T('文法、规则或输入已修改。计算属性后更新右侧结果。'),
    presets: attributePresets,
  },
  contextfree: {
    title: T('文法与输入'),
    format: T('EBNF 或产生式 / %% / 输入'),
    custom: T('自定义文法'),
    file: 'grammar.ebnf',
    field: T('文法与输入'),
    run: T('分析文法'),
    dirty: T('文法或输入已修改。分析文法后更新右侧结果。'),
    presets: contextFreePresets,
  },
};
function readNotebook(): Notebook {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? validateNotebook(JSON.parse(raw)) : emptyNotebook();
  } catch {
    return emptyNotebook();
  }
}
function Arrow({ direction = 'right' }: { direction?: 'right' | 'left' }) {
  return <span aria-hidden="true">{direction === 'right' ? '↗' : '←'}</span>;
}

export default function App() {
  const [route, setRoute] = useState<Route>(initial.route);
  const [source, setSource] = useState(initial.source);
  const [draft, setDraft] = useState(initial.source);
  const [step, setStep] = useState(initial.step);
  const [options, setOptions] = useState<OptimizationOptions>(initial.options);
  const [registers, setRegisters] = useState<RegisterSettings>(initial.registers);
  const [codegenSettings, setCodegenSettings] = useState<CodegenSettings>(initial.codegen);
  const [attributeOrder, setAttributeOrder] = useState<AttributeOrder>(initial.attributeOrder);
  const [notebook, setNotebook] = useState<Notebook>(readNotebook);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [panel, setPanel] = useState<'lab' | 'reading' | 'recall'>('lab');
  const [menuOpen, setMenuOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [shareFallback, setShareFallback] = useState('');
  // The search dialog loads on first use and then stays mounted, so the last query is kept.
  const [searchMounted, setSearchMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [landing, setLanding] = useState('');
  const [glossaryJump, setGlossaryJump] = useState<{ query: string; key: number }>();
  const [assemblyJump, setAssemblyJump] = useState<AssemblyJump>();
  // Set when a recap sends the reader to an earlier step, so that step offers the way back.
  const [recapReturn, setRecapReturn] = useState<RecapReturn>();
  const jumps = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lesson = lessons.find((item) => item.id === route);
  const mainCompleted = notebook.completed.filter((id): id is Stage =>
    lessons.some((item) => item.id === id),
  );
  const needsOutSSA = route === 'outssa';
  const inputKind = kindOf(route);
  const programSource = inputKind === 'program' ? source : '';
  const usesRegisters = route === 'regalloc' || route === 'schedule';
  const allocationSettings = usesRegisters ? registers : undefined;
  const needsSchedule = route === 'schedule';
  const needsRedundancy = route === 'cse';
  const needsLoopOpt = route === 'loopopt';
  const needsPre = route === 'pre';
  const needsLcm = route === 'lcm';
  const needsIvelim = route === 'ivelim';
  const needsReassoc = route === 'reassoc';
  const needsIrForms = route === 'irforms';
  const needsPdg = route === 'pdg';
  const needsFlowOpt = route === 'flowopt';
  const needsMachines = route === 'machines';
  const needsSsaOpt = route === 'ssaopt';
  const generation = route === 'codegen' ? codegenSettings : undefined;
  const result = useMemo(
    () => compile(programSource, options, { outOfSSA: needsOutSSA, ssaOpt: needsSsaOpt, registers: allocationSettings, schedule: needsSchedule, redundancy: needsRedundancy, loopopt: needsLoopOpt, pre: needsPre, lcm: needsLcm, ivelim: needsIvelim, reassoc: needsReassoc, irforms: needsIrForms, pdg: needsPdg, flowopt: needsFlowOpt, machines: needsMachines, codegen: generation }),
    [programSource, options, needsOutSSA, needsSsaOpt, allocationSettings, needsSchedule, needsRedundancy, needsLoopOpt, needsPre, needsLcm, needsIvelim, needsReassoc, needsIrForms, needsPdg, needsFlowOpt, needsMachines, generation],
  );
  const ownInput = inputKind !== 'program';
  const copy = inputCopy[inputKind];
  // Own-input labs never go through compile(); each has its own analysis.
  const automata = useMemo(
    () => (inputKind === 'automata' ? analyzeAutomata(source) : undefined),
    [inputKind, source],
  );
  const grammarResult = useMemo(
    () => (inputKind === 'grammar' ? analyzeGrammar(source) : undefined),
    [inputKind, source],
  );
  const lrResult = useMemo(
    () => (inputKind === 'lr' ? analyzeLr(source) : undefined),
    [inputKind, source],
  );
  const minimization = useMemo(
    () => (inputKind === 'minimize' ? analyzeMinimization(source) : undefined),
    [inputKind, source],
  );
  const functions = useMemo(
    () => (route === 'functions' ? analyzeFunctions(source) : undefined),
    [route, source],
  );
  const interproc = useMemo(
    () => (route === 'interproc' ? analyzeInterproc(source) : undefined),
    [route, source],
  );
  const tailCalls = useMemo(
    () => (route === 'tailcall' ? analyzeTailCalls(source) : undefined),
    [route, source],
  );
  const gcResult = useMemo(
    () => (inputKind === 'gc' ? analyzeGc(source) : undefined),
    [inputKind, source],
  );
  const attributeResult = useMemo(
    () => (inputKind === 'attribute' ? analyzeAttributes(source, attributeOrder) : undefined),
    [inputKind, source, attributeOrder],
  );
  const contextFreeResult = useMemo(
    () => (inputKind === 'contextfree' ? analyzeContextFree(source) : undefined),
    [inputKind, source],
  );
  const activationResult = useMemo(
    () => (inputKind === 'activation' ? analyzeActivation(source) : undefined),
    [inputKind, source],
  );
  const escapeResult = useMemo(
    () => (inputKind === 'escape' ? analyzeEscapeSource(source) : undefined),
    [inputKind, source],
  );
  const gengcResult = useMemo(
    () => (inputKind === 'gengc' ? analyzeGenGcSource(source) : undefined),
    [inputKind, source],
  );
  const lalrResult = useMemo(
    () => (inputKind === 'lalr' ? analyzeLalr(source) : undefined),
    [inputKind, source],
  );
  const speculateResult = useMemo(
    () => (inputKind === 'speculate' ? analyzeSpeculation(source) : undefined),
    [inputKind, source],
  );
  const vectorizeResult = useMemo(
    () => (inputKind === 'vectorize' ? analyzeVectorization(source) : undefined),
    [inputKind, source],
  );
  const boundsResult = useMemo(
    () => (inputKind === 'bounds' ? analyzeBounds(source) : undefined),
    [inputKind, source],
  );
  const backtrackResult = useMemo(
    () => (inputKind === 'backtrack' ? analyzeBacktrack(source) : undefined),
    [inputKind, source],
  );
  const closureResult = useMemo(
    () => (inputKind === 'closure' ? analyzeClosures(source) : undefined),
    [inputKind, source],
  );
  const typeInferResult = useMemo(
    () => (inputKind === 'typeinfer' ? analyzeTypeInference(source) : undefined),
    [inputKind, source],
  );
  const flowCheckResult = useMemo(
    () => (inputKind === 'flowcheck' ? analyzeFlow(source) : undefined),
    [inputKind, source],
  );
  const refcountResult = useMemo(
    () => (inputKind === 'refcount' ? analyzeRefcount(source) : undefined),
    [inputKind, source],
  );
  const safepointResult = useMemo(
    () => (inputKind === 'safepoint' ? analyzeSafepoint(source) : undefined),
    [inputKind, source],
  );
  const devirtResult = useMemo(
    () => (inputKind === 'devirt' ? analyzeDevirt(source) : undefined),
    [inputKind, source],
  );
  const aliasResult = useMemo(
    () => (inputKind === 'alias' ? analyzeAlias(source) : undefined),
    [inputKind, source],
  );
  const bursResult = useMemo(
    () => (inputKind === 'burs' ? analyzeBurs(source) : undefined),
    [inputKind, source],
  );
  const concurrentResult = useMemo(
    () => (inputKind === 'concurrent' ? analyzeConcurrent(source) : undefined),
    [inputKind, source],
  );
  const locksResult = useMemo(
    () => (inputKind === 'locks' ? analyzeLocks(source) : undefined),
    [inputKind, source],
  );
  const slpResult = useMemo(
    () => (inputKind === 'slp' ? analyzeSlp(source) : undefined),
    [inputKind, source],
  );
  const recoveryResult = useMemo(
    () => (inputKind === 'recovery' ? analyzeRecovery(source) : undefined),
    [inputKind, source],
  );
  const memssaResult = useMemo(
    () => (inputKind === 'memssa' ? analyzeMemssa(source) : undefined),
    [inputKind, source],
  );
  const precedenceResult = useMemo(
    () => (inputKind === 'precedence' ? analyzePrecedence(source) : undefined),
    [inputKind, source],
  );
  const coroutineResult = useMemo(
    () => (inputKind === 'coroutine' ? analyzeCoroutines(source) : undefined),
    [inputKind, source],
  );
  const genericsResult = useMemo(
    () => (inputKind === 'generics' ? analyzeGenerics(source) : undefined),
    [inputKind, source],
  );
  const varianceResult = useMemo(
    () => (inputKind === 'variance' ? analyzeVariance(source) : undefined),
    [inputKind, source],
  );
  const sugarResult = useMemo(
    () => (inputKind === 'desugar' ? analyzeSugar(source) : undefined),
    [inputKind, source],
  );
  const macroResult = useMemo(
    () => (inputKind === 'macro' ? analyzeMacros(source) : undefined),
    [inputKind, source],
  );
  const shapesResult = useMemo(
    () => (inputKind === 'shapes' ? analyzeShapes(source) : undefined),
    [inputKind, source],
  );
  const lazyResult = useMemo(
    () => (inputKind === 'lazy' ? analyzeLazy(source) : undefined),
    [inputKind, source],
  );
  const ignitionResult = useMemo(
    () => (inputKind === 'ignition' ? analyzeIgnition(source) : undefined),
    [inputKind, source],
  );
  const dispatchResult = useMemo(
    () => (inputKind === 'dispatch' ? analyzeDispatch(source) : undefined),
    [inputKind, source],
  );
  const specializeResult = useMemo(
    () => (inputKind === 'specialize' ? analyzeSpecialize(source) : undefined),
    [inputKind, source],
  );
  const seaNodesResult = useMemo(
    () => (inputKind === 'seanodes' ? analyzeSeaNodes(source) : undefined),
    [inputKind, source],
  );
  const memoryModelResult = useMemo(
    () => (inputKind === 'memmodel' ? analyzeMemory(source) : undefined),
    [inputKind, source],
  );
  const actorsResult = useMemo(
    () => (inputKind === 'actors' ? analyzeActors(source) : undefined),
    [inputKind, source],
  );
  const objectsResult = useMemo(
    () => (inputKind === 'objects' ? analyzeObjects(source) : undefined),
    [inputKind, source],
  );
  const lazyevalResult = useMemo(
    () => (inputKind === 'lazyeval' ? analyzeLazyEval(source) : undefined),
    [inputKind, source],
  );
  const sqlqueryResult = useMemo(
    () => (inputKind === 'sqlquery' ? analyzeSqlQuery(source) : undefined),
    [inputKind, source],
  );
  const levelsResult = useMemo(
    () => (inputKind === 'levels' ? analyzeLevels(source) : undefined),
    [inputKind, source],
  );
  const pgenResult = useMemo(
    () => (inputKind === 'pgen' ? analyzePgen(source) : undefined),
    [inputKind, source],
  );
  const pycompileResult = useMemo(
    () => (inputKind === 'pycompile' ? analyzePycompile(source) : undefined),
    [inputKind, source],
  );
  const pyobjectResult = useMemo(
    () => (inputKind === 'pyobject' ? analyzePyobject(source) : undefined),
    [inputKind, source],
  );
  const tieredResult = useMemo(
    () => (inputKind === 'tiered' ? analyzeTiered(source) : undefined),
    [inputKind, source],
  );
  const symtabResult = useMemo(
    () => (inputKind === 'symtab' ? analyzeSymtab(source) : undefined),
    [inputKind, source],
  );
  const exceptionsResult = useMemo(
    () => (inputKind === 'exceptions' ? analyzeExceptions(source) : undefined),
    [inputKind, source],
  );
  const rewriteResult = useMemo(
    () => (inputKind === 'rewrite' ? analyzeRewrite(source) : undefined),
    [inputKind, source],
  );
  const nullsafeResult = useMemo(
    () => (inputKind === 'nullsafe' ? analyzeNullsafe(source) : undefined),
    [inputKind, source],
  );
  const linkingResult = useMemo(
    () => (inputKind === 'linking' ? analyzeLinking(source) : undefined),
    [inputKind, source],
  );
  const lookaheadResult = useMemo(
    () => (inputKind === 'lookahead' ? analyzeLookahead(source) : undefined),
    [inputKind, source],
  );
  const lineendsResult = useMemo(
    () => (inputKind === 'lineends' ? analyzeLineends(source) : undefined),
    [inputKind, source],
  );
  const tilesResult = useMemo(
    () => (inputKind === 'tiles' ? analyzeTiles(source) : undefined),
    [inputKind, source],
  );
  const goschedResult = useMemo(
    () => (inputKind === 'gosched' ? analyzeGo(source) : undefined),
    [inputKind, source],
  );
  const ownershipResult = useMemo(
    () => (inputKind === 'ownership' ? analyzeOwnership(source) : undefined),
    [inputKind, source],
  );
  const borrowckResult = useMemo(
    () => (inputKind === 'borrowck' ? analyzeBorrows(source) : undefined),
    [inputKind, source],
  );
  const matchingResult = useMemo(
    () => (inputKind === 'matching' ? analyzeMatching(source) : undefined),
    [inputKind, source],
  );
  const contractsResult = useMemo(
    () => (inputKind === 'contracts' ? analyzeContracts(source) : undefined),
    [inputKind, source],
  );
  const provenResult = useMemo(
    () => (inputKind === 'proven' ? analyzeProven(source) : undefined),
    [inputKind, source],
  );
  const traitsResult = useMemo(
    () => (inputKind === 'traits' ? analyzeTraits(source) : undefined),
    [inputKind, source],
  );
  const turbofanResult = useMemo(
    () => (inputKind === 'turbofan' ? analyzeTurbofan(source) : undefined),
    [inputKind, source],
  );
  const ownOutcome = automata || grammarResult || lrResult || minimization || functions || interproc || tailCalls || gcResult || attributeResult || contextFreeResult || activationResult || escapeResult || gengcResult || lalrResult || speculateResult || vectorizeResult || boundsResult || backtrackResult || closureResult || typeInferResult || flowCheckResult || refcountResult || safepointResult || devirtResult || aliasResult || bursResult || concurrentResult || locksResult || slpResult || recoveryResult || memssaResult || precedenceResult || coroutineResult || genericsResult || varianceResult || sugarResult || macroResult || shapesResult || lazyResult || ignitionResult || dispatchResult || specializeResult || seaNodesResult || memoryModelResult || actorsResult || objectsResult || lazyevalResult || sqlqueryResult || levelsResult || pgenResult || pycompileResult || pyobjectResult || tieredResult || symtabResult || exceptionsResult || rewriteResult || nullsafeResult || linkingResult || lookaheadResult || lineendsResult || tilesResult || goschedResult || ownershipResult || borrowckResult || matchingResult || contractsResult || provenResult || traitsResult || turbofanResult;
  const ownIssue = ownOutcome && !ownOutcome.ok ? ownOutcome.issue : undefined;
  const ownFrames = ownOutcome?.ok ? ownOutcome.analysis.frames : undefined;
  const length = lesson
    ? ownInput
      ? ownFrames?.length || 0
      : traceLength(result, lesson.id)
    : 0;
  const currentStep = Math.max(0, Math.min(step, Math.max(0, length - 1)));
  const dirty = draft !== source;
  const preferredPresets = route === 'ssa' ? ssaPresets : route === 'ssaopt' ? ssaOptPresets : route === 'codegen' ? codegenPresets : route === 'interproc' ? interprocPresets : route === 'tailcall' ? tailCallPresets : route === 'outssa' ? outSsaPresets : route === 'regalloc' ? regallocPresets : route === 'schedule' ? schedulePresets : route === 'cse' ? redundancyPresets : route === 'loopopt' ? loopOptPresets : route === 'pre' ? prePresets : route === 'lcm' ? lcmPresets : route === 'ivelim' ? ivelimPresets : route === 'reassoc' ? reassocPresets : route === 'irforms' ? irFormsPresets : route === 'pdg' ? pdgPresets : route === 'flowopt' ? flowOptPresets : route === 'machines' ? machinePresets : undefined;
  const labPresets = preferredPresets
    ? [...preferredPresets, ...copy.presets.filter((item) => !preferredPresets.some((own) => own.code === item.code))]
    : copy.presets;
  const selectedPreset = labPresets.find((p) => p.code === draft);
  // Keep applied input and pending edits separate across in-app navigation.
  const stash = useRef<Record<InputKind, { source: string; draft: string }>>({
    program: { source: presets[0].code, draft: presets[0].code },
    automata: { source: automataPresets[0].code, draft: automataPresets[0].code },
    grammar: { source: grammarPresets[0].code, draft: grammarPresets[0].code },
    lr: { source: lrPresets[0].code, draft: lrPresets[0].code },
    lalr: { source: lalrPresets[0].code, draft: lalrPresets[0].code },
    minimize: { source: minimizationPresets[0].code, draft: minimizationPresets[0].code },
    functions: { source: functionPresets[0].code, draft: functionPresets[0].code },
    gc: { source: gcPresets[0].code, draft: gcPresets[0].code },
    attribute: { source: attributePresets[0].code, draft: attributePresets[0].code },
    contextfree: { source: contextFreePresets[0].code, draft: contextFreePresets[0].code },
    activation: { source: activationPresets[0].code, draft: activationPresets[0].code },
    escape: { source: escapePresets[0].code, draft: escapePresets[0].code },
    gengc: { source: gengcPresets[0].code, draft: gengcPresets[0].code },
    speculate: { source: speculatePresets[0].code, draft: speculatePresets[0].code },
    vectorize: { source: vectorizePresets[0].code, draft: vectorizePresets[0].code },
    bounds: { source: boundsPresets[0].code, draft: boundsPresets[0].code },
    backtrack: { source: backtrackPresets[0].code, draft: backtrackPresets[0].code },
    closure: { source: closurePresets[0].code, draft: closurePresets[0].code },
    typeinfer: { source: typeInferPresets[0].code, draft: typeInferPresets[0].code },
    flowcheck: { source: flowCheckPresets[0].code, draft: flowCheckPresets[0].code },
    refcount: { source: refcountPresets[0].code, draft: refcountPresets[0].code },
    safepoint: { source: safepointPresets[0].code, draft: safepointPresets[0].code },
    devirt: { source: devirtPresets[0].code, draft: devirtPresets[0].code },
    alias: { source: aliasPresets[0].code, draft: aliasPresets[0].code },
    burs: { source: bursPresets[0].code, draft: bursPresets[0].code },
    concurrent: { source: concurrentPresets[0].code, draft: concurrentPresets[0].code },
    locks: { source: locksPresets[0].code, draft: locksPresets[0].code },
    slp: { source: slpPresets[0].code, draft: slpPresets[0].code },
    recovery: { source: recoveryPresets[0].code, draft: recoveryPresets[0].code },
    memssa: { source: memssaPresets[0].code, draft: memssaPresets[0].code },
    precedence: { source: precedencePresets[0].code, draft: precedencePresets[0].code },
    coroutine: { source: coroutinePresets[0].code, draft: coroutinePresets[0].code },
    generics: { source: genericsPresets[0].code, draft: genericsPresets[0].code },
    variance: { source: variancePresets[0].code, draft: variancePresets[0].code },
    desugar: { source: desugarPresets[0].code, draft: desugarPresets[0].code },
    macro: { source: macroPresets[0].code, draft: macroPresets[0].code },
    shapes: { source: shapesPresets[0].code, draft: shapesPresets[0].code },
    lazy: { source: lazyPresets[0].code, draft: lazyPresets[0].code },
    ignition: { source: ignitionPresets[0].code, draft: ignitionPresets[0].code },
    dispatch: { source: dispatchPresets[0].code, draft: dispatchPresets[0].code },
    specialize: { source: specializePresets[0].code, draft: specializePresets[0].code },
    seanodes: { source: seaNodesPresets[0].code, draft: seaNodesPresets[0].code },
    memmodel: { source: memoryModelPresets[0].code, draft: memoryModelPresets[0].code },
    actors: { source: actorsPresets[0].code, draft: actorsPresets[0].code },
    objects: { source: objectsPresets[0].code, draft: objectsPresets[0].code },
    lazyeval: { source: lazyevalPresets[0].code, draft: lazyevalPresets[0].code },
    sqlquery: { source: sqlqueryPresets[0].code, draft: sqlqueryPresets[0].code },
    levels: { source: levelsPresets[0].code, draft: levelsPresets[0].code },
    pgen: { source: pgenPresets[0].code, draft: pgenPresets[0].code },
    pycompile: { source: pycompilePresets[0].code, draft: pycompilePresets[0].code },
    pyobject: { source: pyobjectPresets[0].code, draft: pyobjectPresets[0].code },
    tiered: { source: tieredPresets[0].code, draft: tieredPresets[0].code },
    symtab: { source: symtabPresets[0].code, draft: symtabPresets[0].code },
    exceptions: { source: exceptionsPresets[0].code, draft: exceptionsPresets[0].code },
    rewrite: { source: rewritePresets[0].code, draft: rewritePresets[0].code },
    nullsafe: { source: nullsafePresets[0].code, draft: nullsafePresets[0].code },
    linking: { source: linkingPresets[0].code, draft: linkingPresets[0].code },
    lookahead: { source: lookaheadPresets[0].code, draft: lookaheadPresets[0].code },
    lineends: { source: lineendsPresets[0].code, draft: lineendsPresets[0].code },
    tiles: { source: tilesPresets[0].code, draft: tilesPresets[0].code },
    gosched: { source: goschedPresets[0].code, draft: goschedPresets[0].code },
    ownership: { source: ownershipPresets[0].code, draft: ownershipPresets[0].code },
    borrowck: { source: borrowckPresets[0].code, draft: borrowckPresets[0].code },
    matching: { source: matchingPresets[0].code, draft: matchingPresets[0].code },
    contracts: { source: contractsPresets[0].code, draft: contractsPresets[0].code },
    proven: { source: provenPresets[0].code, draft: provenPresets[0].code },
    traits: { source: traitsPresets[0].code, draft: traitsPresets[0].code },
    turbofan: { source: turbofanPresets[0].code, draft: turbofanPresets[0].code },
  });
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!narrow || !menuOpen) return;
    sidebar.current?.querySelector<HTMLElement>('a[aria-current="page"]')?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [narrow, menuOpen]);
  useEffect(() => {
    // “/” outside a text field, or Ctrl / ⌘ + K anywhere, opens the site search.
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      const typing = !!target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
      const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !typing;
      const combo = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
      if (!slash && !combo) return;
      event.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => {
    // A search hit lands on a section that may still be loading (the glossary is a separate chunk).
    if (!landing) return;
    let tries = 0;
    let timer = 0;
    const land = () => {
      const target = document.getElementById(landing);
      if (!target) {
        if (++tries < 40) timer = window.setTimeout(land, 50);
        else setLanding('');
        return;
      }
      target.scrollIntoView({ block: target instanceof HTMLTextAreaElement ? 'center' : 'start' });
      target.focus({ preventScroll: true });
      target.classList.add('search-landing');
      window.setTimeout(() => target.classList.remove('search-landing'), 2400);
      setLanding('');
    };
    timer = window.setTimeout(land, 30);
    return () => clearTimeout(timer);
  }, [landing]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notebook));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [notebook]);
  useEffect(() => {
    const onPop = () => {
      const restored = readUrl(window.location.search);
      setRoute(restored.route);
      setSource(restored.source);
      setDraft(restored.source);
      setStep(restored.step);
      setOptions(restored.options);
      setRegisters(restored.registers);
      setCodegenSettings(restored.codegen);
      setAttributeOrder(restored.attributeOrder);
      setPlaying(false);
      setPanel('lab');
      setMenuOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    if (!playing || length < 2) return;
    const interval = window.setInterval(
      () =>
        setStep((previous) => {
          if (previous >= length - 1) {
            setPlaying(false);
            return length - 1;
          }
          return previous + 1;
        }),
      800 / speed,
    );
    return () => clearInterval(interval);
  }, [playing, length, speed]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, []);
  useEffect(() => {
    const pageTitle =
      lesson?.title ||
      (route === 'assembly'
        ? ASSEMBLY_TITLE
        : route === 'notes'
          ? T('我的笔记')
          : route === 'sources'
            ? T('阅读来源')
            : route === 'glossary'
              ? T('术语表')
              : T('动手理解编译原理'));
    document.title = T('{#0} · 编译手记', pageTitle);
  }, [lesson, route]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  function navigate(next: Route, nextPanel: 'lab' | 'reading' | 'recall' = 'lab') {
    setGlossaryJump(undefined);
    setAssemblyJump(undefined);
    setRecapReturn(undefined);
    setLanding('');
    let base = source;
    let pendingDraft = draft;
    if (kindOf(route) !== kindOf(next)) {
      stash.current[kindOf(route)] = { source, draft };
      const restored = stash.current[kindOf(next)];
      base = restored.source;
      pendingDraft = restored.draft;
    }
    const nextSource =
      next === 'interproc' && (base === functionPresets[0].code || base === tailCallPresets[0].code) && pendingDraft === base
        ? interprocPresets[0].code
        : next === 'tailcall' && (base === functionPresets[0].code || base === interprocPresets[0].code) && pendingDraft === base
        ? tailCallPresets[0].code
        : base === presets[0].code && pendingDraft === base
        ? next === 'cfg'
          ? flowPresets[0].code
          : next === 'dataflow'
            ? dataflowPresets[0].code
            : next === 'regalloc'
              ? regallocPresets[0].code
              : next === 'schedule'
              ? schedulePresets[0].code
              : next === 'cse'
              ? redundancyPresets[0].code
              : next === 'loopopt'
              ? loopOptPresets[0].code
              : next === 'pre'
              ? prePresets[0].code
              : next === 'lcm'
              ? lcmPresets[0].code
              : next === 'ivelim'
              ? ivelimPresets[0].code
              : next === 'reassoc'
              ? reassocPresets[0].code
              : next === 'irforms'
              ? irFormsPresets[0].code
              : next === 'pdg'
              ? pdgPresets[0].code
              : next === 'flowopt'
              ? flowOptPresets[0].code
              : next === 'machines'
              ? machinePresets[0].code
              : next === 'ssaopt'
              ? ssaOptPresets[0].code
              : next === 'codegen'
              ? codegenPresets[0].code
              : next === 'outssa'
              ? outSsaPresets[0].code
              : next === 'ssa'
                ? ssaPresets[0].code
                : next === 'dominance'
                  ? dominancePresets[0].code
                  : base
        : base;
    setSource(nextSource);
    setDraft(nextSource === base ? pendingDraft : nextSource);
    const nextOptions =
      next === 'vm' && route !== 'optimize'
        ? { fold: false, propagate: false, dead: false, algebra: false }
        : options;
    setOptions(nextOptions);
    setRoute(next);
    setStep(0);
    setPlaying(false);
    setPanel(nextPanel);
    setMenuOpen(false);
    setShareFallback('');
    const baseUrl = new URL(localePath('/'), window.location.origin).href;
    window.history.pushState(
      null,
      '',
      next === 'assembly' || next === 'glossary'
        ? new URL(`?lab=${next}`, baseUrl).href
        : shareUrl(baseUrl, next, nextSource, 0, nextOptions, registers, codegenSettings, attributeOrder),
    );
    window.scrollTo({ top: 0, behavior: 'instant' });
    window.setTimeout(() => heading.current?.focus({ preventScroll: true }), 0);
  }
  function openSearch() {
    setMenuOpen(false);
    setSearchMounted(true);
    setSearchOpen(true);
  }
  function recallTerm(from: Stage, entry: GlossaryEntry) {
    openTarget({ route: entry.lab, panel: 'reading', anchor: readingAnchor.step(entry.step - 1) });
    setRecapReturn({ from, to: entry.lab, index: entry.step - 1 });
  }
  function openTarget(target: SearchTarget) {
    setSearchOpen(false);
    const key = ++jumps.current;
    if (target.route === 'glossary') {
      navigate('glossary');
      setGlossaryJump({ query: target.query, key });
      setLanding(target.anchor);
    } else if (target.route === 'assembly') {
      navigate('assembly');
      setAssemblyJump({ topic: target.topic, panel: target.panel, key });
    } else if (target.route === 'notes') {
      navigate('notes');
      setLanding(target.anchor);
    } else {
      navigate(target.route, target.panel);
      if (target.anchor) setLanding(target.anchor);
    }
  }
  function languageHref(target: Locale) {
    const baseUrl = new URL(localePath('/', target), window.location.origin).href;
    if (lesson) {
      const u = new URL(
        shareUrl(baseUrl, route, source, currentStep, options, registers, codegenSettings, attributeOrder),
      );
      return `${u.pathname}${u.search}${window.location.hash}`;
    }
    if (route === 'assembly') {
      return `${localePath('/', target)}${window.location.search || '?lab=assembly'}${window.location.hash}`;
    }
    return `${localePath('/', target)}${route === 'home' ? '' : `?lab=${route}`}${window.location.hash}`;
  }
  function applySource(code: string) {
    setSource(code);
    setDraft(code);
    setStep(0);
    setPlaying(false);
    setShareFallback('');
  }
  function changeRegisters(next: RegisterSettings) {
    setRegisters(next);
    setPlaying(false);
    setStep(0);
  }
  function changeCodegen(next: CodegenSettings) {
    setCodegenSettings(next);
    setPlaying(false);
    setStep(0);
  }
  function changeAttributeOrder(next: AttributeOrder) {
    setAttributeOrder(next);
    setPlaying(false);
    setStep(0);
  }
  function changeOptions(key: keyof OptimizationOptions) {
    setOptions((previous) => ({ ...previous, [key]: !previous[key] }));
    setPlaying(false);
    setStep(0);
  }
  async function copyShare() {
    const baseUrl = new URL(localePath('/'), window.location.origin).href;
    const url = shareUrl(baseUrl, route, source, currentStep, options, registers, codegenSettings, attributeOrder);
    window.history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      setNotice(T('实验链接已复制，包含代码、选项和当前步骤。'));
    } catch {
      setShareFallback(url);
    }
  }
  function updateNote(id: NoteId, text: string) {
    setNotebook((previous) => ({ ...previous, notes: { ...previous.notes, [id]: text } }));
  }
  function toggleComplete(id: NoteId) {
    setNotebook((previous) => ({
      ...previous,
      completed: previous.completed.includes(id)
        ? previous.completed.filter((item) => item !== id)
        : [...previous.completed, id],
    }));
  }
  function exportNotebook() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(notebook, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = T('编译手记.json');
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importNotebook(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 1000000) throw new Error(T('笔记文件不能超过 1 MB。'));
      const data = validateNotebook(JSON.parse(await file.text()));
      setNotebook((previous) => ({
        version: 1,
        notes: { ...previous.notes, ...data.notes },
        completed: [...new Set([...previous.completed, ...data.completed])],
      }));
      setNotice(T('笔记已合并导入。同一实验的内容以导入文件为准。'));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : T('导入失败，请检查 JSON 文件。'));
    }
    event.target.value = '';
  }
  const availableStages = lessons.filter((item) => traceLength(result, item.id) > 0);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        {T('跳到正文')}
      </a>
      {menuOpen && (
        <button
          className="sidebar-backdrop"
          aria-label={T('关闭目录')}
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside
        ref={sidebar}
        className={`sidebar ${menuOpen ? 'is-open' : ''}`}
        aria-label={T('课程目录')}
        inert={narrow && !menuOpen}
        aria-hidden={narrow && !menuOpen}
      >
        <a
          className="brand"
          href={`${localePath('/')}?lab=home`}
          onClick={(event) => {
            event.preventDefault();
            navigate('home');
          }}
        >
          <span className="brand-mark">⌘</span>
          <span>
            {T('编译手记')}
            {LOCALE !== 'en' && <small>THE COMPILER NOTEBOOK</small>}
          </span>
        </a>
        <div className="sidebar-book">
          <span>{T('一本可以运行的笔记')}</span>
          <p>{T('基于《编译原理实战课》')}</p>
        </div>
        <nav>
          <a
            className={`nav-home ${route === 'home' ? 'active' : ''}`}
            aria-current={route === 'home' ? 'page' : undefined}
            href={`${localePath('/')}?lab=home`}
            onClick={(event) => {
              event.preventDefault();
              navigate('home');
            }}
          >
            <span>▧</span> {T('学习概览')} <span className="nav-arrow">↗</span>
          </a>
          <div className="nav-label">
            {T('动手实验')} <span>{lessons.length}</span>
          </div>
          {lessons.map((item) => (
            <a
              className={`nav-lesson ${route === item.id ? 'active' : ''}`}
              key={item.id}
              href={`${localePath('/')}?lab=${item.id}`}
              aria-current={route === item.id ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault();
                navigate(item.id);
              }}
            >
              <span className="nav-number">{item.number}</span>
              <span>
                {item.title}
                {LOCALE !== 'en' && <small>{item.english}</small>}
              </span>
              {notebook.completed.includes(item.id) && (
                <span className="nav-check" aria-label={T('已复习')}>
                  ✓
                </span>
              )}
            </a>
          ))}
          <div className="nav-label extra-label">{T('按需附录')}</div>
          <a
            className={`nav-home ${route === 'assembly' ? 'active' : ''}`}
            href={`${localePath('/')}?lab=assembly`}
            aria-current={route === 'assembly' ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              navigate('assembly');
            }}
          >
            <span>⇄</span> {ASSEMBLY_TITLE}
          </a>
          <a
            className={`nav-home ${route === 'glossary' ? 'active' : ''}`}
            href={`${localePath('/')}?lab=glossary`}
            aria-current={route === 'glossary' ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              navigate('glossary');
            }}
          >
            <span>≡</span> {T('术语表')}
          </a>
          <div className="nav-label extra-label">{T('留给自己')}</div>
          <a
            className={`nav-home ${route === 'notes' ? 'active' : ''}`}
            href={`${localePath('/')}?lab=notes`}
            aria-current={route === 'notes' ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              navigate('notes');
            }}
          >
            <span>✎</span> {T('我的笔记')}
          </a>
          <a
            className={`nav-home ${route === 'sources' ? 'active' : ''}`}
            href={`${localePath('/')}?lab=sources`}
            aria-current={route === 'sources' ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              navigate('sources');
            }}
          >
            <span>↗</span> {T('阅读来源')}
          </a>
        </nav>
        <div className="sidebar-bottom">
          <div className="progress-label">
            <span>{T('我的复习进度')}</span>
            <b>
              {mainCompleted.length} / {lessons.length}
            </b>
          </div>
          <div className="progress-track">
            <span style={{ width: `${(mainCompleted.length / lessons.length) * 100}%` }} />
          </div>
          <p>
            <span className="status-dot" /> {T('在浏览器中运行 · 无需服务端')}
          </p>
          <nav className="site-language" aria-label={T('界面语言')}>
            {LOCALES.map((lang) => (
              <a
                key={lang}
                href={languageHref(lang)}
                lang={HTML_LANG[lang]}
                aria-current={lang === LOCALE ? 'true' : undefined}
              >
                {LOCALE_LABEL[lang]}
              </a>
            ))}
          </nav>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="menu-button"
              ref={menuButton}
              onClick={() => setMenuOpen(!menuOpen)}
              aria-expanded={menuOpen}
              aria-label={T('切换课程目录')}
            >
              ☰
            </button>
            <span>{T('学习路径')}</span>
            <i>/</i>
            <strong>
              {lesson?.title ||
                (route === 'assembly'
                  ? ASSEMBLY_TITLE
                  : route === 'notes'
                    ? T('我的笔记')
                    : route === 'sources'
                      ? T('阅读来源')
                      : route === 'glossary'
                        ? T('术语表')
                        : T('编译器基础'))}
            </strong>
          </div>
          <div className="topbar-tools">
            <button
              className="search-button"
              aria-haspopup="dialog"
              aria-keyshortcuts="/ Control+K Meta+K"
              onClick={openSearch}
              onPointerEnter={() => void loadSearch()}
              onFocus={() => void loadSearch()}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15">
                <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="m11 11 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              {T('搜索')}
              <kbd aria-hidden="true">/</kbd>
            </button>
            <span className="local-badge">
              <span className="status-dot" /> {T('本地实验室')}
            </span>
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          {route === 'home' && (
            <Home navigate={navigate} headingRef={heading} completed={mainCompleted} />
          )}
          {route === 'assembly' && (
            <Suspense fallback={<p role="status">{T('正在打开汇编附录…')}</p>}>
              <AssemblyAppendix
                jump={assemblyJump}
                headingRef={heading}
                notebook={notebook}
                onNote={updateNote}
                onComplete={toggleComplete}
                storageError={storageError}
              />
            </Suspense>
          )}
          {route === 'glossary' && (
            <>
              <PageHeading
                title={T('遇到生词，先查这里。')}
                eyebrow={T('GLOSSARY')}
                description={T('每个术语用一句话解释，并标出它在哪个实验的原理笔记里第一次细讲。按实验顺序排列，也可以直接搜索。')}
                headingRef={heading}
              />
              <Suspense fallback={<p role="status">{T('正在打开术语表…')}</p>}>
                <GlossaryView
                  key={glossaryJump?.key ?? 0}
                  initialQuery={glossaryJump?.query}
                  onOpenReading={(stage) => navigate(stage, 'reading')}
                />
              </Suspense>
            </>
          )}
          {lesson && (
            <>
              <section className="lesson-heading">
                <div className="eyebrow">
                  {T('实验 {#0}', lesson.number)} <span>/</span> {T('CHAPTER {#0}', lesson.chapter)}{' '}
                  <span>·</span> {T('约 {#0} 分钟', lesson.minutes)}
                </div>
                <div className="title-row">
                  <h1 ref={heading} tabIndex={-1}>
                    {lesson.question}
                  </h1>
                  <button className="button secondary share-button" onClick={copyShare}>
                    {T('分享实验')} <Arrow />
                  </button>
                </div>
                <p>{lesson.intro}</p>
                {panel !== 'reading' && (
                  <p className="lesson-start">
                    {Tx(
                      '第一次接触这些概念？{#0}：那里一步一步讲，每步只讲一个新概念。遇到生词也可以随时查{#1}。',
                      // Named differently from the “原理笔记” tab so the two controls stay distinguishable.
                      <button
                        className="text-button"
                        onClick={() => {
                          setPanel('reading');
                          setPlaying(false);
                        }}
                      >
                        {T('先读原理笔记')}
                      </button>,
                      <button className="text-button" onClick={() => navigate('glossary')}>
                        {T('术语表')}
                      </button>,
                    )}
                  </p>
                )}
              </section>
              {shareFallback && (
                <label className="share-fallback">
                  {T('复制这个链接')}
                  <input
                    value={shareFallback}
                    readOnly
                    onFocus={(event) => event.target.select()}
                  />
                </label>
              )}
              <div className="lesson-tabs" aria-label={T('学习方式')}>
                {(
                  [
                    { id: 'lab', name: T('动手实验') },
                    { id: 'reading', name: T('原理笔记') },
                    { id: 'recall', name: T('复述自测') },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    className={panel === tab.id ? 'active' : ''}
                    aria-pressed={panel === tab.id}
                    onClick={() => {
                      setPanel(tab.id);
                      setPlaying(false);
                    }}
                  >
                    {tab.name}
                  </button>
                ))}
                <span>
                  {notebook.completed.includes(lesson.id) ? T('✓ 已复习') : T('先预测，再运行')}
                </span>
              </div>
              {panel === 'lab' && (
                <>
                  <div className="experiment-layout">
                    <section className="input-panel" aria-label={T('程序输入')}>
                      <div className="panel-title">
                        <h2>{copy.title}</h2>
                        <span>{copy.format}</span>
                      </div>
                      <label className="field-label" htmlFor="preset">
                        {T('选择一个观察角度')}
                      </label>
                      <select
                        id="preset"
                        value={selectedPreset?.id || 'custom'}
                        onChange={(event) => {
                          const preset = labPresets.find((item) => item.id === event.target.value);
                          if (preset) applySource(preset.code);
                        }}
                      >
                        <option value="custom" disabled>
                          {copy.custom}
                        </option>
                        {labPresets.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                      <div className="editor">
                        <div className="editor-toolbar">
                          <span className="file-dot" /> {copy.file}{' '}
                          <span>{dirty ? T('待运行') : T('已编译')}</span>
                        </div>
                        <div className="editor-body">
                          <div className="line-numbers" aria-hidden="true">
                            {draft.split('\n').map((_, index) => (
                              <div key={index}>{index + 1}</div>
                            ))}
                          </div>
                          <textarea
                            id="source-code"
                            aria-label={copy.field}
                            spellCheck={false}
                            maxLength={MAX_SOURCE}
                            value={draft}
                            onChange={(event) => {
                              setDraft(event.target.value);
                              setPlaying(false);
                            }}
                            onKeyDown={(event) => {
                              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                                event.preventDefault();
                                applySource(draft);
                              }
                            }}
                          />
                        </div>
                      </div>
                      <div className="editor-actions">
                        <button className="button primary" onClick={() => applySource(draft)}>
                          {copy.run} <span aria-hidden="true">↵</span>
                        </button>
                        <button
                          className="text-button"
                          onClick={() => {
                            applySource(labPresets[0].code);
                            if (!ownInput) setOptions(defaultOptions);
                          }}
                        >
                          {T('恢复示例')}
                        </button>
                      </div>
                      <p className="keyboard-hint">
                        {T('Ctrl / ⌘ + Enter 运行 · {#0}/{#1} 字符', draft.length, MAX_SOURCE)}
                      </p>
                      {dirty && (
                        <p className="dirty-note" role="status">
                          {copy.dirty}
                        </p>
                      )}
                      <div className="prediction">
                        <span>{T('动手之前，想一想')}</span>
                        <p>
                          {selectedPreset?.prediction ||
                            T('修改输入前，先写下你预测会变化的节点、指令或输出。')}
                        </p>
                      </div>
                      {(lesson.id === 'optimize' ||
                        lesson.id === 'vm' ||
                        lesson.id === 'dataflow') && (
                        <fieldset
                          className="optimization-options"
                          disabled={result.dataflow?.converged === false}
                        >
                          <legend>{T('编译选项')}</legend>
                          {(
                            [
                              { key: 'fold', label: T('常量折叠') },
                              { key: 'propagate', label: T('常量传播') },
                              { key: 'dead', label: T('清理无用写入') },
                              { key: 'algebra', label: T('代数化简') },
                            ] as const
                          ).map((option) => (
                            <label key={option.key}>
                              <input
                                type="checkbox"
                                checked={!!options[option.key]}
                                onChange={() => changeOptions(option.key)}
                              />
                              {option.label}
                            </label>
                          ))}
                          <small>
                            {result.dataflow?.converged === false
                              ? T('分析尚未完成，保留原始 IR。')
                              : result.hasControlFlow
                                ? T('这段程序有分支或循环：先用实验 07、08 的方法算出各处能确定的常量，再改写 IR；清理还会删掉怎么也走不到的代码块。切换开关重置回放。')
                                : T('切换选项后，回放将从头开始。')}
                          </small>
                        </fieldset>
                      )}
                      {usesRegisters && (
                        <RegisterSettingsFieldset settings={registers} onChange={changeRegisters} />
                      )}
                      {lesson.id === 'codegen' && (
                        <CodegenSettingsFieldset settings={codegenSettings} onChange={changeCodegen} />
                      )}
                      {lesson.id === 'attribute' && (
                        <AttributeOrderFieldset order={attributeOrder} onChange={changeAttributeOrder} />
                      )}
                      {inputKind === 'attribute' ? (
                        <details className="language-help">
                          <summary>{T('属性文法怎么写？')}</summary>
                          <p>
                            {T('产生式和实验 11、12 一样写成“左边 -> 右边”，带规则的产生式一行只写一个候选。规则写在行末的 [ ] 里，多条用 ; 分开；规则太长时，可以另起一行，只写 [ … ]，它属于上面那条产生式。')}
                          </p>
                          <p>
                            {T('每条规则是“符号.属性 = 表达式”。给左边的符号赋值是综合属性，给右边的符号赋值是继承属性；同一个符号出现两次时写成 add1、add2（从左往右，左边算第 1 个）。终结符自带 str（原文）。表达式可用整数、单引号字符串、true / false、{} 空符号表，+ - * / == != < <= > >= && || ! 和 条件 ? 值1 : 值2，以及 strToInt(s)、bind(env, 名字, 值)、lookup(env, 名字)、has(env, 名字)。')}
                          </p>
                        </details>
                      ) : inputKind === 'contextfree' ? (
                        <details className="language-help">
                          <summary>{T('文法怎么写？')}</summary>
                          <p>
                            {T('%% 上方每行一条规则，第一条规则的名字是开始符号。“名字 : …”是 EBNF：终结符写在引号里（没在左边出现过的名字也算终结符），可用 * 重复、+ 至少一次、? 可有可无、( ) 分组、| 分开候选，[0-9] 这样的字符类匹配一个字符；规则末尾的 ; 可写可不写。“名字 -> …”是产生式，写法同实验 11，空串写 ε。以 | 开头的行接着上一行，# 或 // 开头为注释。')}
                          </p>
                          <p>
                            {T('%% 下方是要分析的输入。终结符都是单个字符或字符类时，一个字符就是一个 Token，空格忽略；否则按实验 11 的办法切分：和终结符同名的单词、符号直接对应，文法里有 Num 时数字记作 Num，有 Id 时其余单词记作 Id。最多 24 个非终结符、60 条产生式、30 个 Token。')}
                          </p>
                        </details>
                      ) : inputKind === 'grammar' || inputKind === 'lr' || inputKind === 'lalr' || inputKind === 'backtrack' ? (
                        <details className="language-help">
                          <summary>{T('文法怎么写？')}</summary>
                          <p>
                            {T('%% 上方每行一条“左边 -> 右边”，候选之间用 |，空串写 ε；以 | 开头的行接着上一行。第一条产生式的左边是开始符号。出现在左边的名字是非终结符，其余符号都是终结符（Token）。')}
                          </p>
                          <p>
                            {T('%% 下方是要解析的输入，空格可省略。和终结符同名的单词、符号直接对应；文法里有 Num 时，数字记作 Num；有 Id 时，其余单词记作 Id。只支持纯产生式，不支持 * + ? 写法。')}
                          </p>
                        </details>
                      ) : inputKind === 'automata' || inputKind === 'minimize' ? (
                        <details className="language-help">
                          <summary>{T('规则怎么写？')}</summary>
                          <p>
                            {T('%% 上方每行一条“名称: 正则”，越靠前优先级越高；# 开头为注释。名为 skip 的规则匹配后丢弃。%% 下方全部内容都是待扫描的输入。')}
                          </p>
                          <p>
                            {T('支持字符、[a-z] 字符集与 [^…] 取反、.（除换行）、\\d \\w \\s、\\n \\t、| * + ? 和括号。正则里的空格会被忽略，字面空格写成反斜杠加空格或 [ ]；( ) [ ] | * + ? . \\ { } 需要转义。不支持 {m,n}、锚点和捕获组。')}
                          </p>
                        </details>
                      ) : inputKind === 'gc' ? (
                        <details className="language-help">
                          <summary>{T('堆怎么写？')}</summary>
                          <p>{T('每行一个对象：名字 大小 -> 引用1, 引用2（大小 1–8 格，按声明顺序紧挨着放进堆）。root a, b 写出根；heap N 指定堆容量；request N 指定回收后要申请的连续空间。# 开头为注释。')}</p>
                          <p>{T('%% 下方是程序依次做的修改：drop x 去掉一个根，root x 新增一个根，link x -> y 新增引用，cut x -> y 删除引用。程序只能修改当前可达的对象。最多 24 个对象、24 个操作、1200 字符。')}</p>
                        </details>
                      ) : inputKind === 'vectorize' ? (
                        <details className="language-help">
                          <summary>{T('数组循环怎么写？')}</summary>
                          <p>{T('先声明：int a[16] = i * 2; 是 16 个元素的数组，初值是下标 i 的表达式，不写初值就是 0；int *p = a + 2; 是指向 a[2] 的指针，p[k] 就是 a[k + 2]；int s = 0; 是标量。然后写 for (i = 0; i < 16; i++) { … } 循环，循环里只有赋值语句，例如 a[i + 1] = b[i] * 3 + s; 或 s += a[i];，可用 + - * % 和括号，% 右边只能是正整数。')}</p>
                          <p>{T('数组下标只能写成 i、i + 常数或 i - 常数，超出数组时在执行前就报错。第一行可以写 // simd width=4，宽度可选 2 / 4 / 8 / 16，不写就是 4。最多 8 个数组和指针、8 个标量、6 个循环，每个循环最多 12 条语句，数组最长 1024。')}</p>
                        </details>
                      ) : inputKind === 'bounds' ? (
                        <details className="language-help">
                          <summary>{T('数组循环和输入怎么写？')}</summary>
                          <p>{T('第一行可以写 // input n=12 k=3，给出最多 4 个编译时不知道的输入（-1024–1024），证明时只知道它们的名字。然后在所有循环前面声明：int a[n + 1] = i * 2; 是长度为 n + 1 的数组，长度写整数或“输入 ± 整数”，初值是下标 i 的表达式，不写就是 0；int s = 0; 是标量，初值只能用输入和整数。')}</p>
                          <p>{T('循环写成 for (i = 0; i < n; i++) { … } 或 for (i = n - 1; i >= 0; i--) { … }，起点和终点是整数，或输入、外层循环变量、a.length 加减一个整数，最多套 3 层。循环体里是赋值语句和内层循环，例如 b[i] = a[i + k] * 3 + s; 或 s += a[i];，可用 + - * % 和括号，% 右边只能是正整数。最多 6 个数组、6 个标量、8 个循环，每个循环最多 10 条语句；每种做法最多执行 20000 步。')}</p>
                        </details>
                      ) : inputKind === 'speculate' ? (
                        <details className="language-help">
                          <summary>{T('程序和编译的设置怎么写？')}</summary>
                          <p>{T('程序用实验 16 的函数方言：顶层定义形如 int add(int a, int b) { return a + b; }，用 add(3, 4) 调用；形参与返回值使用 int / bool，支持递归、块作用域、if / else、while 和 print。顶层语句一直由解释器执行，只有函数会被编译。')}</p>
                          <p>{T('第一行可以写 // jit hot=100 rare=0：hot 是函数被解释执行多少次以后编译（1–5000），rare 是冷的一边最多占这个条件执行次数的百分之几（0–20，0 表示一次也没走过才算冷）。不写的项用这些默认值。每种做法最多执行 200000 条字节码和指令、32 帧（含入口）。')}</p>
                        </details>
                      ) : inputKind === 'concurrent' ? (
                        <details className="language-help">
                          <summary>{T('线程和堆的设置怎么写？')}</summary>
                          <p>{T('程序用实验 34 的对象方言：class 只有字段，new Point(1, 2) 按字段顺序给出初值，p.x 读写字段，对象引用可以是 null；程序从 int main() 开始执行。每条路径都要 return。')}</p>
                          <p>{T('spawn worker(list); 启动一个线程执行 worker，实参在启动时算好，返回值丢掉。同时最多 4 个线程（含 main），一次运行最多 spawn 32 次；main 返回以后等其他线程都结束。线程之间没有锁，只通过全局变量和对象交换数据。')}</p>
                          <p>{T('第一行可以写 // heap size=512 trigger=50 every=3 quantum=4：size 是堆的字节数（64–8192），trigger 是已用空间到了百分之几开始一轮标记（10–90），every 是收集器隔几条指令做一份工作（1–50），quantum 是每个线程连续执行几条指令（1–50）。不写的项用这些默认值。每个版本最多执行 100000 条指令、申请 5000 个对象、调用 64 层。')}</p>
                          <p>{T('右侧先把程序降低成指令，再让七个版本各跑一遍：停下整个世界、不加屏障、插入屏障不重扫栈、插入屏障加结束时重扫栈、删除屏障加开始时扫完全部栈、删除屏障但栈一个一个扫，以及混合屏障，其中三个故意做错。每轮清除之前都独立核对一遍可达性。')}</p>
                        </details>
                      ) : inputKind === 'dispatch' || inputKind === 'specialize' ? (
                        <details className="language-help">
                          <summary>{T('可以写哪些 Julia？')}</summary>
                          <p>{T('类型写成 abstract type A end，或者 struct S <: A … end，字段一行一个，可以带类型 x::Float64。函数写成 f(x::S, y) = …，或者 function f(x::S, y) … end；同名的定义合成一个函数的几个方法。给运算符加方法写成 Base.:+(a::S, b::S) = …。')}</p>
                          <p>{T('函数里有赋值、if / elseif / else、while 和 return，最后一句的值就是返回值。值有整数、浮点数、字符串、true、false、nothing 和结构体；式子有 + - * / %、比较、&& || !、c ? a : b、x.字段，还有 println、string、typeof、isa、div、abs、sqrt 和 Float64。函数里不能用外面的变量。')}</p>
                          <p>{T('最多 {#0} 个类型、{#1} 个方法，一个函数最多 {#2} 个参数、{#3} 个变量；最多执行 {#4} 步，最多套 {#5} 层调用。', JL_LIMITS.types, JL_LIMITS.methods, JL_LIMITS.params, JL_LIMITS.variables, JL_LIMITS.steps, JL_LIMITS.calls)}</p>
                        </details>
                      ) : inputKind === 'ignition' ? (
                        <details className="language-help">
                          <summary>{T('可以写哪些 JavaScript？')}</summary>
                          <p>{T('函数写成 function f(a, b) { … }，只能写在最外层，里面只能用自己的参数和变量，以及调用别的函数。变量用 let 或 const 声明。语句还有赋值、if / else、while、return 和 print(x);，每句以分号结尾；赋值加上括号也可以写在式子里：a - (a = b)。')}</p>
                          <p>{T('值有整数、true、false 和 undefined；式子有 + - *、比较、=== !==、&& || !、负号和函数调用。加减乘和比大小只收整数，实参的个数要和参数一样，这两点比真正的 JavaScript 严格。')}</p>
                          <p>{T('最多 {#0} 个函数，一个函数最多 {#1} 个参数、{#2} 个变量，整数不超过正负 {#3}；最多执行 {#4} 条指令，最多套 {#5} 层调用。', IG_LIMITS.functions, IG_LIMITS.params, IG_LIMITS.variables, IG_LIMITS.integer, IG_LIMITS.steps, IG_LIMITS.calls)}</p>
                        </details>
                      ) : inputKind === 'lazy' ? (
                        <details className="language-help">
                          <summary>{T('可以写哪些 JavaScript？')}</summary>
                          <p>{T('变量用 let 或 const 声明。函数写成 function f(a) { … }，可以写在另一个函数里，但不能写在 if 和 while 里；也可以当值用：const f = function (a) { … };。语句还有赋值、if / else、while、return 和 print(x);，每句以分号结尾。print 是本页加的，放到浏览器里试时换成 console.log。')}</p>
                          <p>{T('值有整数、true、false、undefined 和函数；式子有 + - *、比较、=== !==、&& || ! 和负号。没有字符串、对象、数组和箭头函数。加减乘和比大小只收整数，这一点比真正的 JavaScript 严格。')}</p>
                          <p>{T('最多 {#0} 个函数，最多套 {#1} 层，一个函数最多 {#2} 个参数，整数不超过正负 {#3}；最多执行 {#4} 步。', LZ_LIMITS.functions, LZ_LIMITS.depth, LZ_LIMITS.params, LZ_LIMITS.integer, LZ_LIMITS.steps)}</p>
                        </details>
                      ) : inputKind === 'shapes' ? (
                        <details className="language-help">
                          <summary>{T('可以写哪些 JavaScript？')}</summary>
                          <p>{T('变量用 let 或 const 声明，函数写成 function f(o) { … }，放在最外层。语句有赋值、if / else、while、for (const p of 数组)、return、delete p.x; 和 print(x);，每句以分号结尾。print 是本页加的，放到浏览器里试时换成 console.log。')}</p>
                          <p>{T('值有整数、true、false、undefined、对象 {x: 1, y: 2} 和数组 [a, b]；式子有 + - *、比较、=== !==、&& || ! 和负号。属性只能写成 p.x，不能写成 p["x"]。没有的属性读出来是 undefined，拿 undefined 做加减会报错，这一点比真正的 JavaScript 严格。')}</p>
                          <p>{T('最多 {#0} 个函数、{#1} 处读写属性，一个对象最多 {#2} 个属性，整数不超过正负 {#3}；最多执行 {#4} 步，造 {#5} 个对象或数组。', SH_LIMITS.functions, SH_LIMITS.sites, SH_LIMITS.properties, SH_LIMITS.integer, SH_LIMITS.steps, SH_LIMITS.objects)}</p>
                        </details>
                      ) : inputKind === 'macro' ? (
                        <details className="language-help">
                          <summary>{T('带宏的程序怎么写？')}</summary>
                          <p>{T('变量只有 int，声明时要写初值。语句有赋值、if / else、while、return、print(x); 和函数调用；式子有 + - * / %、比较、&& || !、负号和 ? :。函数写成 int f(int a) { … } 或 void f() { … }，写在最外层；写在函数外面的语句是主程序。')}</p>
                          <p>{T('宏也写在最外层。macro f(a, b) => 式子; 代表一个式子。macro f(a, b) { 语句 } 代表一组语句，最后一行可以写一个不带分号的式子，当作它的值。用的时候和函数调用一样，写 f(1, 2)。')}</p>
                          <p>{T('实参可以是一个式子；宏里写成 (a op b)，op 就要给一个运算符，例如 <；宏里单独写一句 body;，body 就要给一段花括号里的语句。宏里还可以写 when (条件) 式子 else 式子，条件在展开时就要算得出来。宏里不能写 return。')}</p>
                          <p>{T('最多 {#0} 个宏、{#1} 个函数，每个最多 {#2} 个参数；一处最多套 {#3} 层，一共最多展开 {#4} 次。', MA_LIMITS.macros, MA_LIMITS.functions, MA_LIMITS.params, MA_LIMITS.depth, MA_LIMITS.instances)}</p>
                        </details>
                      ) : inputKind === 'desugar' ? (
                        <details className="language-help">
                          <summary>{T('带语法糖的程序怎么写？')}</summary>
                          <p>{T('写法是 Java 的一小部分。类型有 int、boolean、Integer、int[]、Integer[] 和 List<Integer>；变量声明时要写初值，可以加 final。数组写成 {1, 2, 3}、new int[]{1, 2, 3} 或者 new int[4]，长度是 a.length；列表写成 List.of(1, 2, 3)，用 list.get(0) 和 list.size() 读。')}</p>
                          <p>{T('可以用的语法糖：for (int x : a)、+= -= *= /= %=、写在前面或后面的 ++ 和 --、最后一个形参写成 int... xs、int 和 Integer 互相代替、assert 条件;。还有 if / else、while、普通的 for、break、continue、return、&& || ! 和 ? :。')}</p>
                          <p>{T('函数写在最外层，例如 int sum(int... xs) { … }；写在函数外面的语句是主程序。print(x) 输出一个数或者一个真假。Integer 和 null 用 == 比较时看是不是同一个对象。执行不到的语句和 Java 一样算错误。')}</p>
                          <p>{T('最多 {#0} 个函数；每个函数最多 {#1} 个形参、{#2} 个变量；一次最多直接写 {#3} 个元素或实参，一个数组最多 {#4} 格。', SU_LIMITS.functions, SU_LIMITS.params, SU_LIMITS.locals, SU_LIMITS.items, SU_LIMITS.cells)}</p>
                        </details>
                      ) : inputKind === 'variance' ? (
                        <details className="language-help">
                          <summary>{T('子类型程序怎么写？')}</summary>
                          <p>{T('class Cat extends Animal { int lives; } 定义类，父类的字段排在前面；用 Cat(4, 9) 新建，不写 new。字段默认只能读，写成 var T item; 才能改。类可以带类型参数：class Box<T> { T item; }，新建时不写类型实参，由变量的类型或字段的值推出。')}</p>
                          <p>{T('List<Cat> 能读也能放，List<out Animal> 只能读，List<in Cat> 只能放。[Cat(4, 9)] 新建列表，items[i] 读，items[i] = x; 改，push(items, x); 在末尾添一个，len(items) 是长度。')}</p>
                          <p>{T('fn(Cat): int 是函数类型，函数名可以当值传来传去，再用 measure(x) 调用。Any 是所有类、列表和函数共同的父类型。写在最外层的语句是主程序，还有变量、if / else、while、print 和 return；条件不等于 0 就算成立，除法向 0 取整。')}</p>
                          <p>{T('最多 {#0} 个类、{#1} 个函数；每个类最多 {#2} 个类型参数、{#3} 个字段，每个函数最多 {#4} 个形参、{#5} 个变量。', VA_LIMITS.classes, VA_LIMITS.functions, VA_LIMITS.typeParams, VA_LIMITS.fields, VA_LIMITS.params, VA_LIMITS.locals)}</p>
                        </details>
                      ) : inputKind === 'generics' ? (
                        <details className="language-help">
                          <summary>{T('泛型程序怎么写？')}</summary>
                          <p>{T('struct Pair<A, B> { A first; B second; } 定义结构体，用 Pair(1, 2) 新建一个，字段只能读，不能改。trait Order { int before(Self a, Self b); } 列出方法，Self 代表实现它的类型；impl Order for Point { … } 写出实现，只能给 int 和不带类型参数的结构体。')}</p>
                          <p>{T('T larger<T: Order>(T a, T b) { … } 是泛型函数，约束有好几个时用 + 连接，方法按 before(a, b) 这样调用。调用泛型函数不写类型实参，由实参推出来。写在最外层的语句是主程序。')}</p>
                          <p>{T('List<int> 是列表：[1, 2] 新建，items[i] 读，items[i] = 3; 写，push(items, 3); 在末尾添一个，len(items) 是长度；列表传的是引用。变量写类型或 var，还有 if / else、while、print 和 return；条件不等于 0 就算成立，除法向 0 取整。')}</p>
                          <p>{T('最多 {#0} 个函数、{#1} 个结构体、{#2} 个 trait；每个函数最多 {#3} 个类型参数、{#4} 个形参、{#5} 个变量。', GEN_LIMITS.functions, GEN_LIMITS.structs, GEN_LIMITS.traits, GEN_LIMITS.typeParams, GEN_LIMITS.params, GEN_LIMITS.locals)}</p>
                        </details>
                      ) : inputKind === 'coroutine' ? (
                        <details className="language-help">
                          <summary>{T('协程程序怎么写？')}</summary>
                          <p>{T('gen range(int from, int to) { … } 定义一个协程函数，写在最外层；形参和变量的类型是 int 或者 gen（一个协程）。函数体里可以用声明、赋值、if、while、print、yield 和 return;。')}</p>
                          <p>{T('写在 gen 函数外面的语句是主程序。gen a = range(1, 4); 创建协程；next(a) 恢复它，给出了值得 1，已经结束得 0；value(a) 取刚才给出的值；send(a, 10) 恢复它，同时送进去 10。')}</p>
                          <p>{T('int x = yield 1; 里的 x 是恢复时送进来的值，用 next 恢复就是 0；yield 夹在式子中间时要加括号，例如 total + (yield 1)。条件不等于 0 就算成立，除法向 0 取整。')}</p>
                          <p>{T('最多 {#0} 个 gen 函数，每个最多 {#1} 个形参、{#2} 个变量。', CO_LIMITS.functions, CO_LIMITS.params, CO_LIMITS.locals)}</p>
                        </details>
                      ) : inputKind === 'precedence' ? (
                        <details className="language-help">
                          <summary>{T('运算符表怎么写？')}</summary>
                          <p>{T('%% 上方一行写一级，从松到紧：left + - 是左结合，right ** 是右结合，nonassoc < == 不能连着用，prefix - 是前缀，postfix ! 是后缀。运算符之间用空格隔开，可以全是符号，也可以是 and 这样的单词。# 后面是注释。')}</p>
                          <p>{T('同一个运算符可以既是前缀又是二元，比如 -；二元、后缀里同一个运算符只能写一次。最多 {#0} 级、{#1} 个运算符。', PREC_LIMITS.levels, PREC_LIMITS.operators)}</p>
                          <p>{T('%% 下方写一个表达式：整数、名字、括号和表里的运算符，最多 {#0} 个 Token。符号按最长匹配切开，所以有 ** 时，2**3 里是一个运算符。', PREC_LIMITS.tokens)}</p>
                          <p>{T('右侧先数出不看优先级时有几种读法，再用同一张表驱动五种做法：一级一个函数、绑定力、两个栈、带声明的 SLR(1) 表，以及故意写错的一版。')}</p>
                        </details>
                      ) : inputKind === 'recovery' ? (
                        <details className="language-help">
                          <summary>{T('文法怎么写？')}</summary>
                          <p>
                            {T('%% 上方每行一条“左边 -> 右边”，候选之间用 |，空串写 ε；以 | 开头的行接着上一行。第一条产生式的左边是开始符号。出现在左边的名字是非终结符，其余符号都是终结符（Token）。')}
                          </p>
                          <p>
                            {T('%% 下方是要解析的输入，空格可省略。和终结符同名的单词、符号直接对应；文法里有 Num 时，数字记作 Num；有 Id 时，其余单词记作 Id。只支持纯产生式，不支持 * + ? 写法。')}
                          </p>
                          <p>
                            {T('右边可以写终结符 error，比如 stmt -> error ;：只有 error 记号那一版用它，LL(1) 的几个版本先把带 error 的候选去掉。error 不能写在左边，也不能出现在输入里。')}
                          </p>
                        </details>
                      ) : inputKind === 'slp' ? (
                        <details className="language-help">
                          <summary>{T('直线代码和向量宽度怎么写？')}</summary>
                          <p>{T('先声明数组：int a[8]; 的初值全是 0，int b[8] = i + 1; 用下标 i、整数和 + - * % 写初值。数组长度 1–64，所有数组合计最多 256 个元素，最多 8 个数组。')}</p>
                          <p>{T('再写语句：int t = b[0] * 2; 声明标量，t = t + 1; 给标量赋值，a[0] = t; 写数组元素，print(a[0]); 输出。表达式只有整数、标量、下标是整数的数组元素、+ - * 和括号，int 运算按 32 位回绕。没有循环、分支和函数调用。最多 40 条语句、16 个标量，一个表达式最多 24 个数字、名字和运算符。')}</p>
                          <p>{T('第一行可以写 // simd width=4：一条向量指令一次处理几个 int，可选 2、4、8，不写就是 4。')}</p>
                          <p>{T('右侧先把程序降低成标量指令、找出种子，再让六个版本各做一遍：只用标量、只试整组、也试更窄的组、再调换操作数、不看代价，以及故意做错的不检查内存依赖。每个版本生成的代码都真的执行，再和标量执行核对。')}</p>
                        </details>
                      ) : inputKind === 'locks' ? (
                        <details className="language-help">
                          <summary>{T('synchronized 和调度怎么写？')}</summary>
                          <p>{T('程序用实验 34 的对象方言：class 只有字段，new Box(1) 按字段顺序给出初值，b.v 读写字段，对象引用可以是 null；程序从 int main() 开始执行。每条路径都要 return。')}</p>
                          <p>{T('synchronized (b) { … } 进块时拿 b 指向的对象的锁，离开时放开，括号里要写一个对象，主体要用花括号；在块里 return 也会先放开锁。同一个线程可以重入自己拿着的锁。spawn worker(b); 启动一个线程执行 worker，实参在启动时算好，返回值丢掉。同时最多 4 个线程（含 main），一次运行最多 spawn 32 次；main 返回以后等其他线程都结束。')}</p>
                          <p>{T('第一行可以写 // threads quantum=4：每个线程连续执行几条指令再轮到下一个（1–50），不写就是 4。加锁、解锁不算指令。每个版本最多执行 100000 条指令、调用 64 层。')}</p>
                          <p>{T('右侧先列出每个 synchronized 块，再让六个版本各跑一遍：照写加锁、只看本函数、逃逸分析、看形参从哪里来、再合并相邻与嵌套的锁，以及故意做错的把 spawn 当成普通调用。执行时核对有没有两个线程同时在临界区里。')}</p>
                        </details>
                      ) : inputKind === 'burs' ? (
                        <details className="language-help">
                          <summary>{T('语句和代价怎么写？')}</summary>
                          <p>{T('语句一条接一条，没有分支和循环：int x = 3; 声明变量，后面可以重新赋值；int a[4] = {5, 6}; 声明数组，没写到的元素是 0；a[i] = x * 2; 写内存；print(x); 输出。能用 +、-、* 和括号。')}</p>
                          <p>{T('程序最前面可以写设置。without lea; 去掉一条指令；cost imul 1; 把一条指令的代价改成 1 到 20 的整数；cost memory 5; 改每次访问内存另加的代价。x86 有 mov、add、sub、imul、lea、shl、neg，ARM 有 mov、movt、mvn、add、sub、rsb、mul、mla、mls、ldr、str；同一个名字在两台机器上都有时，一起改。mov、movt、add、sub、imul、mul、ldr、str 不能去掉，没有它们，有的语句就翻译不出来。')}</p>
                          <p>{T('右侧先把每条语句画成树，再列出两台机器的规则。每台机器有四个版本：一个节点一条指令、最大吞进、动态规划，以及故意漏掉一条规则的一版；四个版本都真的执行，再和直接走语法树的解释器对照。')}</p>
                        </details>
                      ) : inputKind === 'memssa' ? (
                        <details className="language-help">
                          <summary>{T('指针、数组和函数怎么写？')}</summary>
                          <p>{T('全局变量写在函数外面，都要写初值：int x = 1; int *p = &x; int **pp = &p; int a[4] = {1, 2}; 数组没写到的元素是 0。& 只能取全局变量或数组元素的地址，例如 &x、&a[2]；*p 读或写 p 指向的变量，指针也可以是 null。')}</p>
                          <p>{T('函数写成 void add(int *p, int n) { … }，也可以返回 int 或指针。形参和局部变量放在寄存器里，不能取地址。程序从 int main() 开始执行；有返回类型的函数，每条路径都要 return。语句有声明、赋值、调用、if / else、while 和 print；条件要写成比较，例如 i < 6、p != null。')}</p>
                          <p>{T('写法和实验 47 完全相同，也没有指针加减（p + 1、p[i]）、结构体、malloc 和类型转换。右侧先给内存编版本号，再让六个版本各跑一遍：照写执行、只比版本号、跳过碰不到的写、穿过 φ、再删没人读的写，以及故意只看 φ 一条边的一版。')}</p>
                        </details>
                      ) : inputKind === 'alias' ? (
                        <details className="language-help">
                          <summary>{T('指针、数组和函数怎么写？')}</summary>
                          <p>{T('全局变量写在函数外面，都要写初值：int x = 1; int *p = &x; int **pp = &p; int a[4] = {1, 2}; 数组没写到的元素是 0。& 只能取全局变量或数组元素的地址，例如 &x、&a[2]；*p 读或写 p 指向的变量，指针也可以是 null。')}</p>
                          <p>{T('函数写成 void add(int *p, int n) { … }，也可以返回 int 或指针。形参和局部变量放在寄存器里，不能取地址。程序从 int main() 开始执行；有返回类型的函数，每条路径都要 return。语句有声明、赋值、调用、if / else、while 和 print；条件要写成比较，例如 i < 6、p != null。')}</p>
                          <p>{T('没有指针加减（p + 1、p[i]）、结构体、malloc 和类型转换。右侧先列出内存里的变量，再让六个版本各跑一遍：不做分析、看谁取过地址、合并式、包含式、按语句顺序，以及故意当作从不重叠的一版。')}</p>
                        </details>
                      ) : inputKind === 'devirt' ? (
                        <details className="language-help">
                          <summary>{T('类、方法和内联的设置怎么写？')}</summary>
                          <p>{T('class Rect extends Shape { … } 里可以写字段和方法；子类写一个同名、同形参、同返回类型的方法就是覆盖。方法前可以加 final（子类不能覆盖）或 private（只在本类里调用）。方法里直接写字段名和方法名，或者写 this.w、this.area()。new Rect(2, 5) 按父类在前的顺序给出全部字段。程序从 int main() 开始执行，每条路径都要 return。')}</p>
                          <p>{T('第一行可以写 // inline hot=20 kinds=2 size=12：hot 是每个调用点统计前几次调用，数满才按统计内联（1–1000）；kinds 是最多测试几种（1–4）；size 是能内联的方法最多几条指令（0–60，0 表示只改成直接调用）。不写的项用这些默认值。')}</p>
                          <p>{T('右侧先列出每个类的方法表，再让六个版本各跑一遍：全部虚分派、类层次分析、只猜一个类、多态内联、测试方法而不是类，以及故意去掉退路的一版。输出都和一个不用方法表的解释器对照。')}</p>
                        </details>
                      ) : inputKind === 'safepoint' ? (
                        <details className="language-help">
                          <summary>{T('程序和堆的设置怎么写？')}</summary>
                          <p>{T('程序用实验 34 的对象方言：class 只有字段，new Point(1, 2) 按字段顺序给出初值，p.x 读写字段，对象引用可以是 null；程序从 int main() 开始执行。每条路径都要 return。')}</p>
                          <p>{T('第一行可以写 // heap size=256 every=40 poll=8：size 是堆每一半的字节数（64–8192），every 是别的线程每隔多少条指令请求一次收集（0–5000，0 表示不请求），poll 是第四版隔几轮回边才检查一次（2–64）。不写的项用这些默认值。每个版本最多执行 100000 条指令、申请 5000 个对象、调用 64 层。')}</p>
                          <p>{T('右侧先把程序降低成指令，列出每个安全点的栈图，再让五个版本各跑一遍：只在申请对象处停、回边和函数入口轮询、栈图只记活着的引用、隔几轮才轮询，以及故意随时停下的一版。收集器每次都搬动所有活着的对象，用到没改的旧地址就停下报错。')}</p>
                        </details>
                      ) : inputKind === 'gengc' ? (
                        <details className="language-help">
                          <summary>{T('程序和堆的设置怎么写？')}</summary>
                          <p>{T('程序用实验 34 的对象方言：class 只有字段，new Point(1, 2) 按字段顺序给出初值，p.x 读写字段，对象引用可以是 null；程序从 int main() 开始执行。每条路径都要 return。')}</p>
                          <p>{T('第一行可以写 // heap young=192 old=384 age=2 step=2：young 是新生代每一半的字节数（32–2048），old 是老年代的字节数（32–8192），age 是熬过几次新生代收集晋升（1–8），step 是增量收集每次申请对象时处理几个灰色对象（1–16）。不写的项用这些默认值。每种做法最多执行 20000 条语句、申请 5000 个对象。')}</p>
                        </details>
                      ) : inputKind === 'escape' || inputKind === 'refcount' ? (
                        <details className="language-help">
                          <summary>{T('对象方言怎么写？')}</summary>
                          <p>{T('先写类：class Point { int x; int y; }，只有字段，字段类型是 int、bool 或类名，不写初值。new Point(1, 2) 按字段顺序给出全部初值，p.x 读字段，p.x = 3; 写字段。变量、形参和返回值的类型也可以是类名，对象引用可以是 null，但不能用 == 比较。')}</p>
                          <p>{T('最外层写类、全局变量和函数，全局变量的初值只能是常数，对象引用只能是 null；程序从 int main() 开始执行。函数体支持 if / else、while、print、return 和块作用域，每条路径都要 return。最多 8 个类、每类 6 个字段、32 处 new、16 个函数；每个版本最多执行 20000 条语句、创建 5000 个对象、调用 64 层。')}</p>
                          {inputKind === 'refcount' && (
                            <p>{T('右侧先按最朴素的规矩插入 +1 和 −1，再依次做成对消去、借用和最后一次使用时转交，另有一版故意不保护借出去的对象。每一版都带着真实的计数执行一遍：用到已经回收的对象就停下报错，main 返回后检查有没有泄漏。')}</p>
                          )}
                        </details>
                      ) : inputKind === 'flowcheck' ? (
                        <details className="language-help">
                          <summary>{T('控制流方言怎么写？')}</summary>
                          <p>{T('最外层写函数和语句：func sign(n) { … } 定义函数，函数只能写在最外层，每个函数都要返回一个值；var x = 1; 声明变量并给值，var x; 只声明、先不给值，x = 2; 赋值。语句还有 print(…);、按名字调用函数、return、break、continue、if / else、while 和语句块，值只有整数和 true / false，没有 && 和 ||。')}</p>
                          <p>{T('右侧先按 Java 的规则检查：执行不到的语句、缺少 return、读之前没赋值、break / continue / return 写错位置，都报错并接着检查；程序照样执行一遍，用来对照。函数看不到顶层的变量，名字要先声明后使用，不能和外面看得到的名字同名。最多 12 个函数；执行最多 20000 条语句、调用 64 层、输出 60 行。')}</p>
                        </details>
                      ) : inputKind === 'typeinfer' ? (
                        <details className="language-help">
                          <summary>{T('不写类型的程序怎么写？')}</summary>
                          <p>{T('写法和实验 41 的闭包方言一样：var x = 1; 声明变量，x = x + 1; 赋值，func add(a, b) { return a + b; } 声明函数；函数可以写在函数里，也可以当值传递、返回和存进变量。不写任何类型，值只有整数、true / false 和函数。')}</p>
                          <p>{T('类型由本页推断，有 int、bool 和函数类型，比如 (int, int) → bool。推断不出来或者对不上时，右侧显示第一个类型错误，程序照样交给参考解释器执行，用来对照。名字要先声明后使用，不能和外面看得到的名字同名，函数名不能被赋值，每条路径都要 return。最多 16 个函数、套 4 层；推断最多 200000 步，执行最多 20000 条语句、调用 64 层、输出 60 行。')}</p>
                        </details>
                      ) : inputKind === 'closure' ? (
                        <details className="language-help">
                          <summary>{T('闭包方言怎么写？')}</summary>
                          <p>{T('var x = 1; 声明变量，x = x + 1; 赋值；func add(a, b) { return a + b; } 声明函数。函数可以写在函数、if 和 while 的主体里，也可以当值传递、返回和存进变量，用 f(1) 或 make(1)(2) 调用。值只有整数、true / false 和函数，不写类型。支持 + - * / 和比较、一元负号、括号、if / else、while、print 和 // 注释；print 只能输出整数和真假值。')}</p>
                          <p>{T('名字要先声明后使用，不能和外面看得到的名字同名；函数名不能被赋值。每个函数的每条路径都要 return 一个值。顶层的语句按顺序执行，顶层的变量和函数放在静态数据区。最多 16 个函数、套 4 层，每个函数最多 6 个形参、24 个名字；每种做法最多执行 20000 条语句、调用 64 层、输出 60 行。')}</p>
                        </details>
                      ) : inputKind === 'activation' ? (
                        <details className="language-help">
                          <summary>{T('嵌套函数方言怎么写？')}</summary>
                          <p>{T('最外层只写全局变量和函数定义，全局变量的初值必须是常数；程序从 int main() 开始执行。函数体里可以再定义函数，写法和外面一样；内层函数能读写外层函数的参数和变量。形参与返回值使用 int / bool，支持 if / else、while、print 和块作用域。')}</p>
                          <p>{T('名字要先声明后使用：函数可以调用自己，也可以调用写在它前面、它看得到的函数，但不能调用写在后面的函数，所以不支持互相递归。函数不能当值传递。每条路径都要 return，while 不算保证返回。函数最多嵌套 6 层；代码区最多 400 条，栈最多 400 格，每种做法最多执行 5000 条指令。')}</p>
                        </details>
                      ) : inputKind === 'functions' ? (
                        <details className="language-help">
                          <summary>{T('函数方言怎么写？')}</summary>
                          <p>{T('顶层定义形如 int add(int a, int b) { return a + b; }，用 add(3, 4) 调用。形参与返回值使用 int / bool；支持递归、相互递归、块作用域、if / else、while 和 print。')}</p>
                          <p>{T('实参从左到右求值，按值传递。函数必须明确覆盖所有返回路径，while 不算保证返回。顶层语句是独立入口，变量不是全局变量；函数不能读取调用者的局部变量。最多 32 帧（含入口）和 2000 条执行指令。')}</p>
                        </details>
                      ) : inputKind === 'seanodes' ? (
                        <details className="language-help">
                          <summary>{T('函数和调用怎么写？')}</summary>
                          <p>{T('最前面可以写整数字段，例如 int count = 0;。然后写一个函数，形如 int f(int a) { … }，后面逐条写对它的调用，例如 f(3);。函数里可以写 int 变量、赋值、+= -= *= ++ --、if / else、while、for、print 和 return。算式可用 + - * / % << >> 和括号。')}</p>
                          <p>{T('条件只能是一次比较，例如 i < 10。函数里不能再调用函数，也没有数组和对象。最多 6 个字段、4 个参数、16 个变量、8 次调用。')}</p>
                        </details>
                      ) : inputKind === 'memmodel' ? (
                        <details className="language-help">
                          <summary>{T('线程怎么写？')}</summary>
                          <p>{T('先写共用的字段，例如 int x = 0; 或 volatile int ready = 0;。再写线程：thread A { … }，里面可以声明局部变量、赋值、写 if / else、while 和 synchronized (this) { … }。volatile 字段还可以写 x.compareAndSet(0, 1)，放在 if 或 while 的条件里。')}</p>
                          <p>{T('最后写一行 print，列出想看的字段或局部变量，例如 print(i, j);。每个线程有自己的局部变量，要共用就写成字段。最多 6 个字段、4 个线程、10 个局部变量，print 里最多 6 个名字。')}</p>
                        </details>
                      ) : inputKind === 'actors' ? (
                        <details className="language-help">
                          <summary>{T('Actor 怎么写？')}</summary>
                          <p>{T('写法照 Erlang：从 main() 开始执行；几个分支用分号隔开，最后写句点。变量以大写字母开头，原子以小写字母开头，还有整数、{元组} 和 [列表]。可以用 case、receive、when 和 =，发信写 P ! 消息。自带的函数只有 self、spawn、spawn_monitor 和 print，启动写成 spawn(fun() -> f(1) end)。')}</p>
                          <p>{T('第一行可以写 % budget=20 heap=60：budget 是每次最多走几步就换人（2–4000），heap 是每个 Actor 的堆有多少个字（20–2000）。除法写 div，余数写 rem。最多 10 个函数、40 个 Actor。')}</p>
                        </details>
                      ) : inputKind === 'objects' ? (
                        <details className="language-help">
                          <summary>{T('类和对象怎么写？')}</summary>
                          <p>{T('写法照 C++：class 或 struct，用 public 继承，可以有几个父类，virtual 方法可以写 = 0 和 override，字段的初值写在声明里。类型只有 char、int、long、类和指向类的指针。程序从 int main() 开始执行。')}</p>
                          <p>{T('语句有声明、赋值、if / else、while、return 和 print。对象用 C obj; 或 new C 得到，方法用点或 -> 调用，指针可以用 static_cast 转换。没有构造函数、引用、数组和 delete。最多 12 个类，每个类最多 4 个父类、12 个成员。')}</p>
                        </details>
                      ) : inputKind === 'lazyeval' ? (
                        <details className="language-help">
                          <summary>{T('函数式程序怎么写？')}</summary>
                          <p>{T('写法照 Haskell：函数写成 f x = …，可以按样子分几行写，可用 if、case、let、where、| 条件和 \\x -> …；新的类型用 data 声明。类型写不写都行。main = do 后面每行写一个 print 或 let，要缩进。整数只有 Int，除法写 div 和 mod。')}</p>
                          <p>{T('自带的函数有 map、filter、foldr、foldl、take、takeWhile、zipWith、sum、length、head、tail、seq 等，列表可以写 [1, 2] 或 [1..]。trace 能在算到的时候打印一句话。没有类型类、元组和列表推导。最多 16 个函数，main 里最多 12 行。')}</p>
                        </details>
                      ) : inputKind === 'sqlquery' ? (
                        <details className="language-help">
                          <summary>{T('表和查询怎么写？')}</summary>
                          <p>{T('先用 create table 建表，类型有 int、char(n)、varchar(n) 和 text，后面可以写 primary key 和 not null；create index i on t (列); 建索引；insert into t values (…), (…); 写进数据。最后写一条 select。')}</p>
                          <p>{T('select 可以有 join … on、where、group by、having、order by、limit 和 distinct，函数有 count、sum、min、max，子查询写在条件或 select 的项里。文字用单引号。最多 6 张表，每张 8 列、60 行，一个 select 最多连接 5 张表。')}</p>
                        </details>
                      ) : inputKind === 'levels' ? (
                        <details className="language-help">
                          <summary>{T('Java 程序怎么写？')}</summary>
                          <p>{T('写一个或几个 class，可以有 extends、abstract、final、字段、普通方法和 static 方法，程序从 static void main() 开始执行。类型有 int、boolean、类和它们的数组。语句有声明、赋值、if / else、while、do、for、break、continue、return 和 print(…);。')}</p>
                          <p>{T('&& 和 || 可以用在条件里，对象用 new C()，数组用 new int[5] 或 {1, 2, 3}。没有构造方法、重载、字符串、接口、异常处理和条件表达式。最多 10 个类，每个类 12 个成员，方法最多 4 个参数，一共 160 条语句。')}</p>
                        </details>
                      ) : inputKind === 'pgen' ? (
                        <details className="language-help">
                          <summary>{T('文法和程序怎么写？')}</summary>
                          <p>{T('先写文法，每行一条规则：名字: 右边。单引号里是关键字或运算符，NAME、NUMBER、STRING、NEWLINE、INDENT、DEDENT、ENDMARKER 是词法分析器给的种类，其余的是规则的名字。[ ] 里的可有可无，* + | 和括号同正则表达式。第一条规则是开始规则。# 开头为注释。')}</p>
                          <p>{T('单独一行 %% 以后写程序，词法照 Python。文法里没有提到 NEWLINE、INDENT、DEDENT 或 ENDMARKER，它们就不交给分析程序。再写一行 %% 可以规定树怎么变，例如 add mul: fold；可以写 fold、chain、unary 和 inner。最多 100 条规则。')}</p>
                        </details>
                      ) : inputKind === 'pycompile' ? (
                        <details className="language-help">
                          <summary>{T('Python 程序怎么写？')}</summary>
                          <p>{T('照平常的 Python 写，用缩进表示层次。可以用 def（参数可以有默认值）、class、lambda、赋值、+= 等、if、elif、else、while、for、break、continue、return、global、nonlocal 和 pass。')}</p>
                          <p>{T('表达式可以用数字、字符串、True、False、None、元组、列表、下标、属性、调用、算术和位运算、比较、in、is、and、or、not 和 a if b else c。没有 import、try、with、yield、字典、切片、推导式和装饰器，参数只按位置写。最多 2000 个字符、80 行。')}</p>
                        </details>
                      ) : inputKind === 'pyobject' ? (
                        <details className="language-help">
                          <summary>{T('Python 程序怎么写？')}</summary>
                          <p>{T('照平常的 Python 写，用缩进表示层次。可以用 def（参数可以有默认值）、class、lambda、赋值、+= 等、if、elif、else、while、for、break、continue、return、global、nonlocal 和 pass。没有 import、try、with、yield、字典、切片、推导式和装饰器。')}</p>
                          <p>{T('内置函数有 print、len、repr、abs、isinstance、issubclass、id、iter、next、getsizeof 和 getrefcount；类型有 int、float、bool、str、list、tuple、range、object、type 和 super。类里可以写 __add__、__radd__、__iadd__、__eq__、__call__、__len__、__getitem__ 等特殊方法。最多 2000 个字符、80 行。')}</p>
                        </details>
                      ) : inputKind === 'tiered' ? (
                        <details className="language-help">
                          <summary>{T('这里的程序怎么写？')}</summary>
                          <p>{T('函数方言和实验 16 一样：int 和 bool 变量，if、while、return、print，函数可以递归。函数写在前面，顶层代码最后执行，相当于只调用一次的 main。最多 2000 个字符。')}</p>
                          <p>{T('第一行可以写虚拟机的设置，例如 // jvm scale=0.02 cpus=4 c1=700 c2=6500。scale 把 HotSpot 的门槛按比例缩小（0.001–1），cpus 是处理器的个数（1–64），c1 和 c2 是编译一条字节码要的时间。再加上 batch，程序就停下来等编译；加上 noinline，C2 不内联。')}</p>
                        </details>
                      ) : inputKind === 'symtab' ? (
                        <details className="language-help">
                          <summary>{T('这里的程序怎么写？')}</summary>
                          <p>{T('Java 的一个小子集：class（可以写 public、static、extends，可以套在类里面），字段、方法、一个构造函数、局部变量；语句有赋值、if、while、return、调用和 System.out.println；类型有 int、boolean、String 和自己写的类。最多 2000 个字符。')}</p>
                          <p>{T('注解用一行注释说明它生成什么，例如 //@ HelloWorld: class Hello$ { String sayHello() { return "Hello $"; } }。最外层的类上写 @HelloWorld，处理时就多出一个文件，$ 换成这个类的名字。真的 javac 把这一行当注释，生成文件要另外写处理器。')}</p>
                        </details>
                      ) : inputKind === 'exceptions' ? (
                        <details className="language-help">
                          <summary>{T('这里的程序怎么写？')}</summary>
                          <p>{T('Java 的一个小子集：先写异常类，例如 class NotFound extends Exception { }，再写 class Main，里面是 static 方法，从 main() 开始执行。方法头上可以写 throws。最多 2000 个字符。')}</p>
                          <p>{T('语句有声明（要给初值）、赋值、if、while、break、continue、return、throw、try（catch 可以写 A | B）、finally 和 System.out.println；类型有 int、boolean 和异常类，用 new NotFound() 做出异常。')}</p>
                        </details>
                      ) : inputKind === 'rewrite' ? (
                        <details className="language-help">
                          <summary>{T('规则和函数怎么写？')}</summary>
                          <p>{T('分三段，用单独一行 %% 隔开：通用规则、AMD64 规则（可以没有）和一个 Go 函数。最多 2000 个字符。规则的写法和 Go 的 generic.rules 一样：(操作码 <类型> [数字] 参数 …) && 条件 => 结果，可以用 (8|16|32|64) 和三个点。')}</p>
                          <p>{T('通用操作码有 Add、Sub、Mul、Div、Mod、And、Or、Xor、Neg、Com、Const、Eq、Neq、Less、Leq（后面写位数，例如 Add64），Lsh64x64、Rsh64x64、Rsh64Ux64，以及 ConstBool、Not、AndB、OrB。机器操作码有 ADDQ、SUBQ、MULQ、ANDQ、ORQ、XORQ、SHLQ、SHRQ、SARQ（都可以加 const）、NEGQ、NOTQ、MOVQconst、LEAQ1、LEAQ2、LEAQ4、LEAQ8、CMPQ、TESTQ、TESTB 和 SETEQ 这一类。')}</p>
                          <p>{T('基本块的规则写成 (If 控制值 yes no) => (First yes no)。条件里可以用 isPowerOfTwo、log64、is32Bit、x.Uses、x.Op 等。函数里只能用 int64，语句有 :=、var、赋值、if / else 和 return，除数和移位的位数要是常数。')}</p>
                        </details>
                      ) : inputKind === 'nullsafe' ? (
                        <details className="language-help">
                          <summary>{T('这里的程序怎么写？')}</summary>
                          <p>{T('Kotlin 的一个小子集：类写成 class Teacher(val name: String?)，只有构造函数里的属性，可以是 val 或 var；函数写成 fun size(x: String?): Int { … }，从没有参数的 fun main() 开始执行。最多 2000 个字符。')}</p>
                          <p>{T('类型有 Int、Boolean、String 和自己写的类，后面加 ? 表示可以是 null。语句有 val、var、赋值、if、while、return；式子里可以用 ?.、?:、!!、==、!=、<、>、&&、||、!、加减乘除、if … else …，以及 println(…) 和 length。声明变量时要给初值。')}</p>
                        </details>
                      ) : inputKind === 'linking' ? (
                        <details className="language-help">
                          <summary>{T('这里的文件怎么写？')}</summary>
                          <p>{T('几个汇编文件写在一起，每个文件用一行 %% main.s 开头；%% libmini.a: print.s 表示它是库 libmini.a 里的一个文件，同一个库的文件要写在一起。文件的先后就是链接器命令行上的先后。最后一行 %% run one two 是运行时的参数，可以不写。最多 2000 个字符，8 个文件。')}</p>
                          <p>{T('指令用 GNU 的写法，结果写在右边：mov $1, %eax。寄存器有 64 位、32 位和 8 位三种，例如 %rax、%eax、%al。可以用 mov、lea、add、sub、imul、idiv、cmp、test、and、or、xor、shl、shr、sar、push、pop、call、ret、jmp、je 一类的跳转，以及 syscall。数据用 .byte、.long、.quad、.ascii、.string、.zero 和 .align，段用 .text、.data、.bss 和 .section .rodata。# 后面是注释。')}</p>
                        </details>
                      ) : inputKind === 'lookahead' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些语句？')}</summary>
                          <p>{T('直接写 Java 语句，不用写类和方法。可以用：变量声明、赋值、调用、if、while、两种 for、return、break、continue、标签、yield 和大括号；最多 2000 个字符，400 个 Token。')}</p>
                          <p>{T('表达式里可以用：四则、比较、移位、位运算、&&、||、? :、instanceof、++ 和 --、数组下标、new、强制转换、lambda、方法引用，以及带类型参数和问号的泛型类型。变量不用先声明。')}</p>
                        </details>
                      ) : inputKind === 'lineends' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些语句？')}</summary>
                          <p>{T('写三种语言都有的语句：赋值（包括 +=、-= 这几种）、调用、取成员、取下标、++、--、if 和 else、return；最多 2000 个字符，300 个 Token。if 的条件要加圆括号，大括号只能写在 if 的条件和 else 后面。')}</p>
                          <p>{T('表达式里可以用：+、-、*、/、%、==、!=、<=、>=、&&、||、!、圆括号、整数和小数、双引号的字符串、true 和 false；JavaScript 还认得方括号的列表和逗号。名字可以用中文和希腊字母。注释写成 // 或 /* */。')}</p>
                        </details>
                      ) : inputKind === 'tiles' ? (
                        <details className="language-help">
                          <summary>{T('指令表怎样写？')}</summary>
                          <p>{T('每条指令一行：名字、代价、冒号、模式，例如 Lea 4: reg <- reg + 4 * reg。箭头左边只能是 reg；写内存的指令没有箭头，写成 *reg = reg，写变量写成 mem = reg。模式里可以用 reg、mem、const、写死的常数、+、-、* 和圆括号，前面加一个 * 表示读内存。')}</p>
                          <p>{T('表写完用一行 %% 隔开，下面写一条语句：变量 = 表达式、a[i] = 表达式或者 *地址 = 表达式。# 后面是注释。最多 2000 个字符、24 条指令，语句的树最多 40 个节点。')}</p>
                        </details>
                      ) : inputKind === 'gosched' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Go？')}</summary>
                          <p>{T('第一行可以写 // GOMAXPROCS=2 slice=10：P 的个数是 1 到 4，时间片是 1 到 50 个时刻，不写就是 2 和 10。程序由若干个 func 组成，要有一个 main；参数的类型写 int、bool 或 chan int，返回值只能是一个 int。')}</p>
                          <p>{T('语句可以写：:=、=、+=、-=、*=、++、--、if、for（三种写法）、for x := range 通道、go f(x)、c <- x、x := <-c、x, ok := <-c、close(c)、println、return、break 和 continue；通道用 make(chan int) 或 make(chan int, 3) 创建。')}</p>
                          <p>{T('work(3) 计算 3 个时刻，fetch(6) 等网络 6 个时刻，syscall(6) 让线程停 6 个时刻，Gosched() 让别人先走。别的语句都不花时间。没有用到的变量会被拒绝，和 Go 一样。最多 2000 个字符。')}</p>
                        </details>
                      ) : inputKind === 'ownership' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Rust？')}</summary>
                          <p>{T('第一行可以写 // ask = 1 0 1：程序每次调用 ask() 就照次序拿一个回答，拿完以后都是 false。程序由 struct、impl Drop for 类型 和函数组成，要有一个 main。类型有 i32、bool、&\'static str 和自己声明的 struct；参数还可以是 &类型。')}</p>
                          <p>{T('语句可以写：let、let mut、let x;（以后再给值）、用模式拆开的 let Pair { a, b: _ } = p;、赋值、if、while、loop、break、continue、return 和 println!。if 可以当值用，写在 let、等号右边、return 后面或者一块代码的末尾。drop(x) 当场丢弃。没有方法、泛型、枚举和闭包。')}</p>
                          <p>{T('#[derive(Drop)] 是 Rattle 的写法，表示这个 struct 可以自动丢弃；Rust 的 struct 本来就这样，不用写。最多 2000 个字符。')}</p>
                        </details>
                      ) : inputKind === 'borrowck' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Rust？')}</summary>
                          <p>{T('程序由 struct、impl Drop for 类型 和函数组成，要有一个 main。类型有 i32、bool、&\'static str、自己声明的 struct，还有它们的引用 &T 和 &mut T。struct 和函数可以带生命周期参数，例如 struct View<\'a> { r: &\'a i32 } 和 fn pick<\'a, \'b: \'a>(x: &\'a i32, y: &\'b i32) -> &\'a i32。只有一个引用参数时，返回类型里的可以不写。')}</p>
                          <p>{T('语句可以写：let、赋值、*r = 1;、+= 这一类、用模式拆开、if、while、loop、break、continue、return 和 println!。drop(x) 当场丢弃，ask() 照第一行 // ask = 1 0 1 里的次序回答，拿完以后都是 false。没有方法、泛型、枚举、闭包和数组。')}</p>
                          <p>{T('最多 2000 个字符。报错的编号和 rustc 一样，可以用 rustc --explain E0502 看它的说明。')}</p>
                        </details>
                      ) : inputKind === 'matching' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Rust？')}</summary>
                          <p>{T('程序由 enum 和函数组成，要有一个 main。enum 前面写 #[derive(Clone, Copy)]，变体可以带字段，例如 Cons(i32, &\'static List)。类型有 i32、u8、bool、自己声明的 enum、元组和 &\'static T。写了 use List::*; 就可以省掉 List::。')}</p>
                          <p>{T('函数体是一个表达式：match、调用、变体、元组、整数运算、比较、&&、||、! 和 as。main 里只写 println!。模式可以写 _、名字、名字 @ 模式、常数、范围（1..=5、..0、7..）、变体、元组、&模式，用 | 连接几种写法，后面可以加 if。隔着引用直接写变体也可以。')}</p>
                          <p>{T('最多 2000 个字符。没有字符串、切片、struct、let 和循环，重复的事用递归写。')}</p>
                        </details>
                      ) : inputKind === 'contracts' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Rattle？')}</summary>
                          <p>{T('程序由函数和一个 main 组成。类型有 u8、u32、usize、bool、&[u8] 和 &[u32]。函数里可以写 let、赋值、if、while、return 和 prove!，运算有 + - * / %、比较、&&、||、! 和 as。main 里只写 println!，切片在这里写成 &[3, 1, 2]。')}</p>
                          <p>{T('函数头后面可以写 requires、ensures 和 measure，while 后面写 invariant 和 measure，都放在一对花括号里。可以用 ≡ ≢ ≤ < × ⊎ →，也可以写 ==、!=、<=、&&、||、->。切片的长度写成 length items.now。参数前面有 mut 时，契约里的 args.n 是传进来的值。')}</p>
                          <p>{T('最多 2000 个字符。没有负数、struct、可变引用、for、break 和 panic!。')}</p>
                        </details>
                      ) : inputKind === 'proven' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些规则？')}</summary>
                          <p>{T('一条规则写成 a + b => 代码，也可以把 => 写在下一行。左边是一种表达式：a 到 e 代表任何表达式，n、m、k 代表常数，也可以直接写数；同一个字母写两次，就要两处一样。运算有 + - * / & | ^ < == - ~ 和 a ? b : c。常数可以加条件，例如 a * n if n < 100。')}</p>
                          <p>{T('右边每行一步，或者用分号隔开。写一个字母，就是放进它的代码；写标号 end:，前面可以跳到它。常数写成 n，或者写成 {n + 1}。指令有 mov movzx push pop xchg add sub imul neg not inc dec and or xor shl shr sar lea cmp test cqo idiv，还有 jmp、je、setl、cmovl 这一类，条件是 e ne l le g ge。寄存器有 rax rbx rcx rdx rsi rdi。')}</p>
                          <p>{T('keep 后面写每段代码都要守住的东西：stack 或者寄存器。run 后面写要编译的表达式。结果一定放在 rax 里。最多 2000 个字符。')}</p>
                        </details>
                      ) : inputKind === 'traits' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 Rust？')}</summary>
                          <p>{T('顶层可以写 struct、trait、impl Trait for 类型 和 fn，main 是入口。struct 可以带类型参数。trait 可以带类型参数、父 trait、关联类型 type Item; 和方法签名；impl 和函数可以写 <T: Show> 或者 where T::Item: Show 这样的条件，包括 Source<Item = i32>。')}</p>
                          <p>{T('类型有 i32、i64、u8、bool、&str、String、元组、Vec、Option、Rc 和自己的 struct。标准库的 trait 有 Default 可以实现，Display 和 Send 只能当条件。Display 和 Rc 要先写 use std::fmt::Display; 和 use std::rc::Rc;。')}</p>
                          <p>{T('函数体里有 let、方法调用、T::make()、Trait::make()、<T as Trait>::make()、字段、if、四则运算里的 + - *、比较，还有 format!、println! 和 vec![]。没有引用、循环、match 和可变变量。最多 2000 个字符。')}</p>
                        </details>
                      ) : inputKind === 'turbofan' ? (
                        <details className="language-help">
                          <summary>{T('这里能写哪些 JavaScript？')}</summary>
                          <p>{T('一个函数，最多三个参数；函数体里可以有几行 let 或 const，最后是 return。运算有 + - *、| & ^、<< >> >>>、四种比较和负号。没有分支、循环、除法、对象和函数调用。')}</p>
                          <p>{T('函数后面先写 %PrepareFunctionForOptimization(add);，再写几次调用，让解释器收集反馈；然后写 %OptimizeFunctionOnNextCall(add);，后面的调用就用编译出来的代码。参数可以是数字、字符串、true、false、null 和 undefined。整个程序能用 node --allow-natives-syntax 运行。')}</p>
                          <p>{T('写一行注释 // smi 31，就按 Chrome 的办法，Smi 只有 31 位；不写就是 32 位，和 Node 一样。')}</p>
                          <p>{T('用 builtin Add(left, right) { … } 可以换掉一个内置函数，这部分 Node 不认识。里面只有 const、if 和 return，运算都写成宏；可用的宏看本页自带的那一份。最多 2000 个字符。')}</p>
                        </details>
                      ) : (
                      <details className="language-help">
                        <summary>{T('这门小语言支持什么？')}</summary>
                        <p>
                          {T('int / bool 声明与赋值、四则运算、比较运算、一元负号、括号、语句块、if / else、while、print 和 // 注释。语句以半角分号结尾，if / while 主体必须用花括号。')}
                        </p>
                        <p>
                          {T('if 和 while 的条件必须是 bool（true 或 false）。整数除法直接去掉小数部分：7 / 2 得 3，-7 / 2 得 -3。整数只能在 −9007199254740991 到 9007199254740991 之间，算出范围外的结果时程序报错停下。变量要先声明并给出初值，之后才能使用；花括号里可以再声明一个同名变量，它只在这对花括号里有效。暂不支持 break / continue、&& / || 和函数。每次最多执行 2000 条指令。')}
                        </p>
                      </details>
                      )}
                    </section>
                    <section className="output-panel" aria-label={T('{#0}实验结果', lesson.title)}>
                      <div className="panel-title">
                        <h2>
                          {lesson.title} {LOCALE !== 'en' && <small>{lesson.english}</small>}
                        </h2>
                        <span
                          className={`result-badge ${(ownInput ? ownIssue : result.diagnostic?.stage === lesson.id) ? 'error' : ''}`}
                        >
                          {(ownInput ? ownIssue : result.diagnostic?.stage === lesson.id)
                            ? T('发现问题')
                            : length
                              ? T('可回放')
                              : T('等待修复')}
                        </span>
                      </div>
                      {ownIssue && (
                        <div className="diagnostic" role="alert">
                          <strong>{T('{#0} · 输入未通过', stageNames[lesson.id])}</strong>
                          <p>{ownIssue.message}</p>
                          <small>
                            {T(
                              '第 {#0} 行 · 偏移 {#1}',
                              source.slice(0, ownIssue.start).split('\n').length,
                              ownIssue.start,
                            )}
                          </small>
                        </div>
                      )}
                      {!ownInput && result.diagnostic && (
                        <div className="diagnostic" role="alert">
                          <strong>
                            {stageNames[result.diagnostic.stage]} ·{' '}
                            {result.execution?.limited
                              ? T('回放已暂停')
                              : result.diagnostic.stage === 'vm'
                                ? T('运行时错误')
                                : T('编译未通过')}
                          </strong>
                          <p>{result.diagnostic.message}</p>
                          {result.diagnostic.stage !== 'vm' && (
                            <small>
                              {T(
                                '第 {#0} 行 · 源码偏移 {#1}',
                                source.slice(0, result.diagnostic.start).split('\n').length,
                                result.diagnostic.start,
                              )}
                            </small>
                          )}
                        </div>
                      )}
                      <div className="result-content">
                        {inputKind === 'turbofan' ? (
                          turbofanResult?.ok && <TurbofanView key={source} analysis={turbofanResult.analysis} step={currentStep} />
                        ) : inputKind === 'traits' ? (
                          traitsResult?.ok && <TraitsView key={source} analysis={traitsResult.analysis} step={currentStep} />
                        ) : inputKind === 'proven' ? (
                          provenResult?.ok && <ProvenView key={source} analysis={provenResult.analysis} step={currentStep} />
                        ) : inputKind === 'contracts' ? (
                          contractsResult?.ok && <ContractsView key={source} analysis={contractsResult.analysis} step={currentStep} />
                        ) : inputKind === 'matching' ? (
                          matchingResult?.ok && <MatchingView key={source} analysis={matchingResult.analysis} step={currentStep} />
                        ) : inputKind === 'borrowck' ? (
                          borrowckResult?.ok && <BorrowckView key={source} analysis={borrowckResult.analysis} step={currentStep} />
                        ) : inputKind === 'ownership' ? (
                          ownershipResult?.ok && <OwnershipView key={source} analysis={ownershipResult.analysis} step={currentStep} />
                        ) : inputKind === 'gosched' ? (
                          goschedResult?.ok && <GoschedView key={source} analysis={goschedResult.analysis} step={currentStep} />
                        ) : inputKind === 'tiles' ? (
                          tilesResult?.ok && <TilesView key={source} analysis={tilesResult.analysis} step={currentStep} />
                        ) : inputKind === 'lineends' ? (
                          lineendsResult?.ok && <LineendsView key={source} analysis={lineendsResult.analysis} step={currentStep} />
                        ) : inputKind === 'lookahead' ? (
                          lookaheadResult?.ok && <LookaheadView key={source} analysis={lookaheadResult.analysis} step={currentStep} />
                        ) : inputKind === 'linking' ? (
                          linkingResult?.ok && <LinkingView key={source} analysis={linkingResult.analysis} step={currentStep} />
                        ) : inputKind === 'nullsafe' ? (
                          nullsafeResult?.ok && <NullsafeView key={source} analysis={nullsafeResult.analysis} step={currentStep} />
                        ) : inputKind === 'rewrite' ? (
                          rewriteResult?.ok && <RewriteView key={source} analysis={rewriteResult.analysis} step={currentStep} />
                        ) : inputKind === 'exceptions' ? (
                          exceptionsResult?.ok && <ExceptionsView key={source} analysis={exceptionsResult.analysis} step={currentStep} />
                        ) : inputKind === 'symtab' ? (
                          symtabResult?.ok && <SymtabView key={source} analysis={symtabResult.analysis} step={currentStep} />
                        ) : inputKind === 'tiered' ? (
                          tieredResult?.ok && <TieredView key={source} analysis={tieredResult.analysis} step={currentStep} />
                        ) : inputKind === 'pyobject' ? (
                          pyobjectResult?.ok && <PyobjectView key={source} analysis={pyobjectResult.analysis} step={currentStep} />
                        ) : inputKind === 'pycompile' ? (
                          pycompileResult?.ok && <PycompileView key={source} analysis={pycompileResult.analysis} step={currentStep} />
                        ) : inputKind === 'pgen' ? (
                          pgenResult?.ok && <PgenView key={source} analysis={pgenResult.analysis} step={currentStep} />
                        ) : inputKind === 'levels' ? (
                          levelsResult?.ok && <LevelsView key={source} analysis={levelsResult.analysis} step={currentStep} />
                        ) : inputKind === 'sqlquery' ? (
                          sqlqueryResult?.ok && <SqlQueryView key={source} analysis={sqlqueryResult.analysis} step={currentStep} />
                        ) : inputKind === 'lazyeval' ? (
                          lazyevalResult?.ok && <LazyEvalView key={source} analysis={lazyevalResult.analysis} step={currentStep} />
                        ) : inputKind === 'objects' ? (
                          objectsResult?.ok && <ObjectsView key={source} analysis={objectsResult.analysis} step={currentStep} />
                        ) : inputKind === 'actors' ? (
                          actorsResult?.ok && <ActorsView key={source} analysis={actorsResult.analysis} step={currentStep} />
                        ) : inputKind === 'memmodel' ? (
                          memoryModelResult?.ok && <MemoryModelView key={source} analysis={memoryModelResult.analysis} step={currentStep} />
                        ) : inputKind === 'seanodes' ? (
                          seaNodesResult?.ok && <SeaNodesView key={source} analysis={seaNodesResult.analysis} step={currentStep} />
                        ) : inputKind === 'specialize' ? (
                          specializeResult?.ok && <SpecializeView key={source} analysis={specializeResult.analysis} step={currentStep} />
                        ) : inputKind === 'dispatch' ? (
                          dispatchResult?.ok && <DispatchView key={source} analysis={dispatchResult.analysis} step={currentStep} />
                        ) : inputKind === 'ignition' ? (
                          ignitionResult?.ok && <IgnitionView key={source} analysis={ignitionResult.analysis} step={currentStep} />
                        ) : inputKind === 'lazy' ? (
                          lazyResult?.ok && <LazyView key={source} analysis={lazyResult.analysis} step={currentStep} />
                        ) : inputKind === 'shapes' ? (
                          shapesResult?.ok && <ShapesView key={source} analysis={shapesResult.analysis} step={currentStep} />
                        ) : inputKind === 'macro' ? (
                          macroResult?.ok && <MacroView key={source} analysis={macroResult.analysis} step={currentStep} />
                        ) : inputKind === 'desugar' ? (
                          sugarResult?.ok && <DesugarView key={source} analysis={sugarResult.analysis} step={currentStep} />
                        ) : inputKind === 'variance' ? (
                          varianceResult?.ok && <VarianceView key={source} analysis={varianceResult.analysis} step={currentStep} />
                        ) : inputKind === 'generics' ? (
                          genericsResult?.ok && <GenericsView key={source} analysis={genericsResult.analysis} step={currentStep} />
                        ) : inputKind === 'coroutine' ? (
                          coroutineResult?.ok && <CoroutineView key={source} analysis={coroutineResult.analysis} step={currentStep} />
                        ) : inputKind === 'precedence' ? (
                          precedenceResult?.ok && <PrecedenceView key={source} analysis={precedenceResult.analysis} step={currentStep} />
                        ) : inputKind === 'memssa' ? (
                          memssaResult?.ok && <MemssaView key={source} analysis={memssaResult.analysis} step={currentStep} />
                        ) : inputKind === 'recovery' ? (
                          recoveryResult?.ok && <RecoveryView key={source} analysis={recoveryResult.analysis} step={currentStep} />
                        ) : inputKind === 'slp' ? (
                          slpResult?.ok && <SlpView key={source} analysis={slpResult.analysis} step={currentStep} />
                        ) : inputKind === 'locks' ? (
                          locksResult?.ok && <LocksView key={source} analysis={locksResult.analysis} step={currentStep} />
                        ) : inputKind === 'concurrent' ? (
                          concurrentResult?.ok && <ConcurrentView key={source} analysis={concurrentResult.analysis} step={currentStep} />
                        ) : inputKind === 'burs' ? (
                          bursResult?.ok && <BursView key={source} analysis={bursResult.analysis} step={currentStep} />
                        ) : inputKind === 'alias' ? (
                          aliasResult?.ok && <AliasView key={source} analysis={aliasResult.analysis} step={currentStep} />
                        ) : inputKind === 'devirt' ? (
                          devirtResult?.ok && <DevirtView key={source} analysis={devirtResult.analysis} step={currentStep} />
                        ) : inputKind === 'safepoint' ? (
                          safepointResult?.ok && <SafepointView key={source} analysis={safepointResult.analysis} step={currentStep} />
                        ) : inputKind === 'refcount' ? (
                          refcountResult?.ok && <RefcountView key={source} analysis={refcountResult.analysis} step={currentStep} />
                        ) : inputKind === 'flowcheck' ? (
                          flowCheckResult?.ok && <FlowCheckView key={source} analysis={flowCheckResult.analysis} step={currentStep} />
                        ) : inputKind === 'typeinfer' ? (
                          typeInferResult?.ok && <TypeInferView key={source} analysis={typeInferResult.analysis} step={currentStep} />
                        ) : inputKind === 'closure' ? (
                          closureResult?.ok && <ClosureView key={source} analysis={closureResult.analysis} step={currentStep} />
                        ) : inputKind === 'backtrack' ? (
                          backtrackResult?.ok && <BacktrackView key={source} analysis={backtrackResult.analysis} step={currentStep} />
                        ) : inputKind === 'bounds' ? (
                          boundsResult?.ok && <BoundsView key={source} analysis={boundsResult.analysis} step={currentStep} />
                        ) : inputKind === 'vectorize' ? (
                          vectorizeResult?.ok && <VectorizeView key={source} analysis={vectorizeResult.analysis} step={currentStep} />
                        ) : inputKind === 'speculate' ? (
                          speculateResult?.ok && <SpeculateView key={source} analysis={speculateResult.analysis} step={currentStep} />
                        ) : inputKind === 'gengc' ? (
                          gengcResult?.ok && <GenGcView key={source} analysis={gengcResult.analysis} step={currentStep} />
                        ) : inputKind === 'lalr' ? (
                          lalrResult?.ok && <LalrView key={source} analysis={lalrResult.analysis} step={currentStep} />
                        ) : inputKind === 'escape' ? (
                          escapeResult?.ok && <EscapeView key={source} analysis={escapeResult.analysis} step={currentStep} />
                        ) : inputKind === 'activation' ? (
                          activationResult?.ok && (
                            <ActivationView key={source} analysis={activationResult.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'contextfree' ? (
                          contextFreeResult?.ok && (
                            <ContextFreeView key={source} analysis={contextFreeResult.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'attribute' ? (
                          attributeResult?.ok && (
                            <AttributeView key={`${source}:${attributeOrder}`} analysis={attributeResult.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'gc' ? (
                          gcResult?.ok && <GcView key={source} analysis={gcResult.analysis} step={currentStep} />
                        ) : route === 'interproc' ? (
                          interproc?.ok && <InterprocView key={source} analysis={interproc.analysis} step={currentStep} />
                        ) : route === 'tailcall' ? (
                          tailCalls?.ok && <TailCallView key={source} analysis={tailCalls.analysis} step={currentStep} />
                        ) : inputKind === 'functions' ? (
                          functions?.ok && <FunctionsView key={source} analysis={functions.analysis} source={source} step={currentStep} />
                        ) : inputKind === 'minimize' ? (
                          minimization?.ok && (
                            <MinimizationView key={source} analysis={minimization.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'automata' ? (
                          automata?.ok && (
                            <AutomataView key={source} analysis={automata.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'lr' ? (
                          lrResult?.ok && (
                            <LrView key={source} analysis={lrResult.analysis} step={currentStep} />
                          )
                        ) : inputKind === 'grammar' ? (
                          grammarResult?.ok && (
                            <GrammarView
                              key={source}
                              analysis={grammarResult.analysis}
                              step={currentStep}
                              onApply={(code) => {
                                applySource(code);
                                setNotice(T('已换成改写后的文法，回放从头开始。'));
                              }}
                            />
                          )
                        ) : (
                          <ResultView
                            key={`${lesson.id}:${source}:${usesRegisters ? `${registers.count}${registers.algorithm}` : ''}:${generation ? `${generation.pool}${generation.input}${+options.fold}${+options.propagate}${+options.dead}${+!!options.algebra}` : ''}`}
                            stage={lesson.id}
                            result={result}
                            source={source}
                            step={currentStep}
                            options={options}
                          />
                        )}
                      </div>
                      {length > 0 && (
                        <div className="trace-player">
                          <div className="step-explanation" aria-live="polite" aria-atomic="true">
                            <span className="step-number">
                              {String(currentStep).padStart(2, '0')}
                            </span>
                            <p>
                              {ownFrames
                                ? ownFrames[currentStep]?.message
                                : traceMessage(result, lesson.id, currentStep)}
                            </p>
                          </div>
                          <input
                            aria-label={T('当前步骤')}
                            type="range"
                            min={0}
                            max={Math.max(0, length - 1)}
                            value={currentStep}
                            onChange={(event) => {
                              setStep(Number(event.target.value));
                              setPlaying(false);
                            }}
                          />
                          <div className="player-controls">
                            <div>
                              <button
                                aria-label={T('重置步骤')}
                                title={T('重置步骤')}
                                onClick={() => {
                                  setStep(0);
                                  setPlaying(false);
                                }}
                              >
                                ↺
                              </button>
                              <button
                                aria-label={T('上一步')}
                                disabled={currentStep === 0}
                                onClick={() => {
                                  setStep(currentStep - 1);
                                  setPlaying(false);
                                }}
                              >
                                ‹
                              </button>
                              <button
                                className="play-button"
                                disabled={dirty || length < 2}
                                aria-label={playing ? T('暂停') : T('播放')}
                                onClick={() => {
                                  if (currentStep >= length - 1) setStep(0);
                                  setPlaying(!playing);
                                }}
                              >
                                {playing ? T('Ⅱ 暂停') : T('▷ 播放')}
                              </button>
                              <button
                                aria-label={T('下一步')}
                                disabled={currentStep >= length - 1}
                                onClick={() => {
                                  setStep(currentStep + 1);
                                  setPlaying(false);
                                }}
                              >
                                ›
                              </button>
                            </div>
                            <span>
                              {currentStep} / {length - 1}
                            </span>
                            <label>
                              <span className="sr-only">{T('播放速度')}</span>
                              <select
                                aria-label={T('播放速度')}
                                value={speed}
                                onChange={(event) => setSpeed(Number(event.target.value))}
                              >
                                <option value={0.5}>0.5×</option>
                                <option value={1}>1×</option>
                                <option value={2}>2×</option>
                                <option value={4}>4×</option>
                              </select>
                            </label>
                            <button
                              className="jump-end"
                              onClick={() => {
                                setStep(length - 1);
                                setPlaying(false);
                              }}
                            >
                              {T('看最终结果 →')}
                            </button>
                          </div>
                        </div>
                      )}
                    </section>
                  </div>
                  {!ownInput && (
                  <div className="pipeline-strip">
                    <span>{T('同一段程序的旅程')}</span>
                    {lessons.filter((item) => kindOf(item.id) === 'program').map((item) => (
                      <button
                        key={item.id}
                        className={route === item.id ? 'active' : ''}
                        onClick={() => navigate(item.id)}
                      >
                        <i className={availableStages.includes(item) ? 'available' : ''} />
                        {item.title}
                        <span>→</span>
                      </button>
                    ))}
                  </div>
                  )}
                  <div className="learning-tip">
                    <span>✳</span>
                    <p>
                      <strong>{T('试试对照实验')}</strong>
                      {T('选择一个反例，先说出最早出错的阶段，再运行程序。切换到“原理笔记”核对你的解释。')}
                    </p>
                    <button className="text-button" onClick={() => setPanel('reading')}>
                      {T('读原理')} <Arrow />
                    </button>
                  </div>
                </>
              )}
              {panel === 'reading' && (
                <Reading
                  lesson={lesson}
                  navigate={navigate}
                  onRecall={(entry) => recallTerm(lesson.id, entry)}
                  back={recapReturn?.to === lesson.id ? recapReturn : undefined}
                  onBack={(from) => openTarget({ route: from, panel: 'reading', anchor: readingAnchor.recap })}
                />
              )}
              {panel === 'recall' && (
                <Recall
                  key={lesson.id}
                  lesson={lesson}
                  note={notebook.notes[lesson.id] || ''}
                  onNote={(text) => updateNote(lesson.id, text)}
                  completed={notebook.completed.includes(lesson.id)}
                  toggleComplete={() => toggleComplete(lesson.id)}
                  storageError={storageError}
                />
              )}
              <div className="lesson-pagination">
                <button
                  disabled={lesson.number === '01'}
                  onClick={() => navigate(lessons[Number(lesson.number) - 2].id)}
                >
                  <Arrow direction="left" /> {T('上一个实验')}
                </button>
                <span>
                  {lesson.number} / {String(lessons.length).padStart(2, '0')}
                </span>
                <button
                  onClick={() =>
                    navigate(
                      Number(lesson.number) === lessons.length
                        ? 'notes'
                        : lessons[Number(lesson.number)].id,
                    )
                  }
                >
                  {Number(lesson.number) === lessons.length
                    ? T('整理我的笔记')
                    : T('下一站 · {#0}', lessons[Number(lesson.number)].title)}{' '}
                  →
                </button>
              </div>
            </>
          )}
          {route === 'notes' && (
            <>
              <PageHeading
                title={T('把理解，留给以后的自己。')}
                eyebrow={T('MY NOTEBOOK')}
                description={T('每个实验留下自己的解释，比记住一个名词更有用。笔记与进度保存在当前浏览器，可随时导出备份。')}
                headingRef={heading}
              />
              <div className="notebook-toolbar">
                <span>
                  {T(
                    '{#0} / {#1} 个实验已复习 · 附录 {#2} / 6',
                    mainCompleted.length,
                    lessons.length,
                    notebook.completed.filter((id) => id.startsWith('assembly-')).length,
                  )}
                  {storageError && T(' · 本地存储不可用，请导出备份')}
                </span>
                <div>
                  <button className="button secondary" onClick={exportNotebook}>
                    {T('导出笔记 ↓')}
                  </button>
                  <button className="button secondary" onClick={() => fileInput.current?.click()}>
                    {T('导入合并 ↑')}
                  </button>
                  <button
                    className="text-button danger"
                    onClick={() => {
                      if (
                        window.confirm(T('清除当前浏览器中的全部笔记和复习进度？建议先导出备份。'))
                      ) {
                        setNotebook(emptyNotebook());
                        setNotice(T('本地笔记与复习进度已清除。'));
                      }
                    }}
                  >
                    {T('清除本地数据')}
                  </button>
                </div>
                <input
                  ref={fileInput}
                  className="sr-only"
                  type="file"
                  accept=".json,application/json"
                  onChange={importNotebook}
                  aria-label={T('导入笔记文件')}
                />
              </div>
              <div className="notebook-grid">
                {lessons.map((item) => (
                  <article className="note-card" key={item.id}>
                    <div>
                      <span>
                        {item.number} / {item.title}
                      </span>
                      <label>
                        <input
                          type="checkbox"
                          checked={notebook.completed.includes(item.id)}
                          onChange={() => toggleComplete(item.id)}
                        />
                        {T('已复习')}
                      </label>
                    </div>
                    <p>{item.challenge}</p>
                    <textarea
                      id={noteAnchor(item.id)}
                      aria-label={T('{#0}的笔记', item.title)}
                      placeholder={T('用自己的话解释一次……')}
                      maxLength={20000}
                      value={notebook.notes[item.id] || ''}
                      onChange={(event) => updateNote(item.id, event.target.value)}
                    />
                    <button className="text-button" onClick={() => navigate(item.id)}>
                      {T('回到实验')} <Arrow />
                    </button>
                  </article>
                ))}
              </div>
              <h2 className="appendix-notes-title">{T('汇编附录的笔记')}</h2>
              <div className="notebook-grid">
                {assemblyTopics.map((item) => (
                  <article className="note-card" key={item.noteId}>
                    <div>
                      <span>{T('附录 / {#0}', item.title)}</span>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={T('{#0}附录已复习', item.title)}
                          checked={notebook.completed.includes(item.noteId)}
                          onChange={() => toggleComplete(item.noteId)}
                        />
                        {T('已复习')}
                      </label>
                    </div>
                    <p>{item.challenge}</p>
                    <textarea
                      id={noteAnchor(item.noteId)}
                      aria-label={T('{#0}的附录笔记', item.title)}
                      placeholder={T('留下你对指令和状态的理解……')}
                      maxLength={20000}
                      value={notebook.notes[item.noteId] || ''}
                      onChange={(event) => updateNote(item.noteId, event.target.value)}
                    />
                    <button
                      className="text-button"
                      onClick={() => {
                        navigate('assembly');
                        history.replaceState(
                          null,
                          '',
                          assemblyShareUrl(
                            new URL(localePath('/'), window.location.origin).href,
                            item.id,
                            defaultParameters(item.id),
                            0,
                          ),
                        );
                        window.dispatchEvent(new PopStateEvent('popstate'));
                      }}
                    >
                      {T('回到本节附录 ↗')}
                    </button>
                  </article>
                ))}
              </div>
              <p className="privacy-note">
                {T('笔记不包含在实验分享链接中，也不会上传或跨设备同步。导入同一实验的笔记会覆盖该实验已有内容，其他实验保留。')}
              </p>
            </>
          )}
          {route === 'sources' && (
            <>
              <PageHeading
                title={T('从原书出发，亲手验证。')}
                eyebrow={T('READING & REFERENCES')}
                description={T('以宫文学《编译原理实战课》为学习主线，按可验证的问题组织实验。这里是章节映射与这份笔记的实现边界。')}
                headingRef={heading}
              />
              <div className="source-intro">
                <span className="source-book-icon">▤</span>
                <div>
                  <h2>{T('编译原理实战课')}</h2>
                  <p>{T('宫文学 · 课程目录与重点章节')}</p>
                  <a href={BOOK} target="_blank" rel="noreferrer">
                    {T('打开原书目录 ↗')}
                  </a>
                </div>
                <span>{T('选读 / 非全书复刻')}</span>
              </div>
              <div className="table-scroll source-table">
                <table>
                  <thead>
                    <tr>
                      <th>{T('本笔记实验')}</th>
                      <th>{T('原书章节')}</th>
                      <th>{T('当前覆盖')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lessons.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <button className="text-button" onClick={() => navigate(item.id)}>
                            {item.number} {item.title} ↗
                          </button>
                        </td>
                        <td>
                          <a href={chapterUrl(item.chapter)} target="_blank" rel="noreferrer">
                            {T('第 {#0} 讲 ↗', item.chapter)}
                          </a>
                        </td>
                        <td>
                          {item.id === 'vm'
                            ? T('P-code 概念 + 自定义栈机')
                            : item.limit.split(/[；;]/)[0]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="reading-page">
                <section>
                  <h2>{T('随书汇编阅读辅助')}</h2>
                  <p>
                    {T('已选读核对第 08、16 讲中的汇编示例、指令选择与寄存器分配讨论。附录说明原书的 AT&T / Intel 格式及调用上下文，并解释 LEA、缩放寻址、复制消除与指令排序。现有教学回放仍采用 Intel 语法和 Windows x64 ABI，与原书示例分别标注。核对日期：2026-11-16。')}
                  </p>
                  {assemblyBookReferences.map((item) => (
                    <a key={item.number} href={item.url} target="_blank" rel="noreferrer">
                      {T('原书第 {#0} 讲 · {#1} ↗', item.number, item.title)}
                    </a>
                  ))}
                  {ASSEMBLY_SOURCES.map((item) => (
                    <a key={item.url} href={item.url} target="_blank" rel="noreferrer">
                      {item.title} ↗
                    </a>
                  ))}
                  <button className="text-button" onClick={() => navigate('assembly')}>
                    {T('打开汇编附录 ↗')}
                  </button>
                </section>
                <section>
                  <h2>{T('如何参考这些材料')}</h2>
                  <p>
                    {T('已于 2026-11-16 顺序核对第 02、03、04、06、07 讲。原书用于主题选择与概念核对；界面文字、图形和编译器代码为本项目自行编写，没有镜像正文或图片。')}
                  </p>
                  <p>
                    {T('2026-11-18 通过缓存脚本单页重读第 02 讲，补充正则 → NFA → DFA 实验：构造规则沿用原书图 7–11 的思路（连接时合并状态），回溯对照参照原书 matchWithNFA 的过程。原书未展开的子集构造，按其推荐的龙书第 2 版 3.7.1 节思路实现，并核对 Russ Cox 关于 Thompson NFA、回溯与 DFA 状态膨胀的文章。')}
                  </p>
                  <a href={REGEX_REFERENCE} target="_blank" rel="noreferrer">
                    Russ Cox · Regular Expression Matching Can Be Simple And Fast ↗
                  </a>
                  <p>
                    {T('同日单页重读第 03 讲，补充“文法与预测分析”：产生式写法、左递归及改写、FIRST / FOLLOW 的不动点计算与 LL(1) 分析表，均按原书的讲法独立实现。第 03 讲后半的 LR 直观介绍，补充为“移进与规约”实验：LR(0) 项目集与 SLR(1) 表，原书示例的左递归文法可直接解析。')}
                  </p>
                  <p>
                    {T('第 18 讲可作为字节码主题的延伸阅读，本次未核对。虚拟机实验基于第 06 讲 P-code 的概念，自定义指令不代表 CPython 的行为。')}
                  </p>
                  <a href={chapterUrl('18')} target="_blank" rel="noreferrer">
                    {T('延伸：第 18 讲 · 从 AST 到字节码 ↗')}
                  </a>
                </section>
                <section>
                  <h2>{T('控制流的补充参考')}</h2>
                  <p>
                    {T('控制流图实验于 2026-11-16 核对 LLVM 官方教程中的基本块、分支汇合与循环回边概念。本项目采用 bool 条件和可变局部变量；标量 SSA 与 φ 在第 13 个实验中单独构造与执行。')}
                  </p>
                  <a href={CONTROL_FLOW_REFERENCE} target="_blank" rel="noreferrer">
                    {T('LLVM 官方教程 · 控制流与基本块 ↗')}
                  </a>
                  <p>
                    {T('第 08 个实验于 2026-11-16 补充核对 Cornell CS 4120 的数据流与活跃变量讲义，以及 LLVM 的条件常量传播说明。本项目使用稠密迭代与可变变量，没有实现稀疏 SSA。')}
                  </p>
                  <a href={DATAFLOW_REFERENCE} target="_blank" rel="noreferrer">
                    {T('Cornell CS 4120 · 数据流与活跃变量 ↗')}
                  </a>
                  <a href={CONSTANT_PROPAGATION_REFERENCE} target="_blank" rel="noreferrer">
                    {T('LLVM · 条件常量传播 ↗')}
                  </a>
                </section>
                <section>
                  <h2>{T('访问节制与离线内容')}</h2>
                  <p>
                    {T('编译器与笔记都在你的浏览器中运行，网站只提供静态文件；没有电子书抓取、外链图片或第三方字体。网站用 Cloudflare Web Analytics 统计页面访问量，不使用 Cookie，也不读取你的笔记。点击原文链接才会由浏览器访问原书。')}
                  </p>
                  <p>
                    {T('仓库提供手动、单页、串行的参考资料缓存脚本：默认复用缓存，跨进程请求间隔至少 15 秒，遇到 403 / 429 停止并记录冷却时间，不自动换 IP 或并发重试。全书内容没有打包到项目中。')}
                  </p>
                </section>
                <section>
                  <h2>{T('哪些内容还没有覆盖')}</h2>
                  <p>
                    {T('原书 40 讲都读过了，能动手做的机制做成了实验；第 27 讲是导读，没有对应的实验。词法与文法：正则 → NFA → DFA、DFA 最小化、上下文无关文法、回溯与提取左公因子、LL(1)、SLR(1)、LR(1) 与 LALR(1)、语法错误恢复、运算符优先级解析、手写解析器的预读、行尾的分号、解析器生成器、快速扫描与懒解析、属性计算。语义与中间代码：作用域与类型检查、控制流检查与确定赋值、闭包与自由变量、类型推断、子类型与型变、泛型的几种编译办法、空值安全、语法糖、宏、多遍建立的符号表、受检异常与异常表、三地址代码、IR 的层次与形态、程序依赖图。分析与优化：常量传播、活跃变量、支配树与自然循环，标量 SSA 的构造、优化与消除，复制合并、公共子表达式与循环外提、强度削减与归纳变量消除、重新结合、部分冗余消除与懒惰代码移动、控制流优化、节点之海、改写规则、按参数类型特化、跨过程分析与内联、虚方法的类层次分析与多态内联、尾调用、逃逸分析、锁消除与锁粗化、推测优化与逆优化、循环向量化与 SLP 向量化、边界检查消除、指针的别名分析与内存 SSA。后端：寄存器分配、指令排序、x86-64 指令选择与栈帧、用动态规划与 BURS 选最省的指令、可以改的指令表、逐层降低的 IR、汇编与链接、栈机与寄存器机。运行时：调用栈、活动记录、对象布局与多重继承、隐藏类与内联缓存、V8 的逐级降低与内置函数、多重分派、分层编译与栈上替换、协程与 goroutine 的调度、线程与内存模型、Actor、惰性求值、Python 的对象协议、SQL 查询的执行、垃圾收集、分代与增量收集、编译器插入的引用计数、安全点与栈图、并发收集与写屏障。原书以外：Rust 的移动、丢弃、借用检查和模式匹配，Rattle 的线性类型、契约和证明，怎样证明编译器自己是对的，还有编译器怎样为 trait 找到该用的实现。还没有做成实验：反射、元类和改写字节码只写在笔记里；各真实编译器（javac、Graal、V8、Go 等）怎样构建、调试和组织代码也没有讲。')}
                  </p>
                  <p>
                    {T('支配关系实验于 2026-11-17 补充核对 Cornell 与 LLVM 资料；分析原始结构图，不将一次运行路径当作静态证明，也不把候选 φ 当作完整 SSA。')}
                  </p>
                  <a href={DOMINANCE_REFERENCE} target="_blank" rel="noreferrer">
                    {T('Cornell · 支配关系与 SSA ↗')}
                  </a>
                  <a href={LOOP_REFERENCE} target="_blank" rel="noreferrer">
                    {T('LLVM · 循环术语 ↗')}
                  </a>
                  <p>{T('第 13 个实验于 2026-11-21 核对 Cornell 的 SSA 构造与活跃性说明，以及 LLVM φ 的前驱边语义。采用独立的教学表示与解释器，保留现有优化器。')}</p>
                  <a href={PHI_REFERENCE} target="_blank" rel="noreferrer">{T('LLVM · φ 指令的输入与语义 ↗')}</a>
                  <p>{T('第 14 个实验于 2026-11-21 核对 Cornell 的 DFA 最小化与词法动作说明，采用分割细化、最短区分后缀和独立状态积等价校验；未重新请求原书。')}</p>
                  <a href={MINIMIZATION_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell · DFA 最小化与词法扫描 ↗')}</a>
                  <p>{T('第 15 个实验于 2026-11-21 核对 Cornell 的 Out of SSA 与 CMU 的 SSA Deconstruction 讲义，补充边复制、关键边拆分、复制环调度和接回原 VM 的执行对照。')}</p>
                  <a href={SSA_DECONSTRUCTION_REFERENCE} target="_blank" rel="noreferrer">{T('CMU · SSA 消除与并行复制 ↗')}</a>
                  <p>{T('第 16 个实验于 2026-11-21 核对 Cornell 调用约定讲义与《Crafting Interpreters》作者的调用帧实现。专用函数方言支持参数、返回、递归与独立栈帧，未把函数调用接入现有 CFG、SSA 或优化器。')}</p>
                  <a href={CALL_STACK_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell · 调用约定、返回地址与栈帧 ↗')}</a>
                  <a href={CALL_FRAMES_REFERENCE} target="_blank" rel="noreferrer">Crafting Interpreters · Calls and Functions ↗</a>
                  <p>{T('第 17 个实验于 2026-11-22 从本地缓存重读原书第 08 讲的寄存器分配一节（无限虚拟寄存器、溢出到栈、图染色与线性扫描），并核对 Cornell CS 4120 的寄存器分配讲义。按循环深度加权的溢出代价是本项目选定的启发式，讲义未给出。')}</p>
                  <a href={REGALLOC_REFERENCE} target="_blank" rel="noreferrer">Cornell · Register Allocation ↗</a>
                  <p>{T('第 18 个实验于 2026-11-22 从本地缓存重读原书第 08 讲的指令排序（流水线、依赖、List Scheduling）与窥孔优化一节。教学延迟、关键路径优先级和精确异常约定是本项目自定的模型，未另找外部资料核对；不代表任何真实 CPU。')}</p>
                  <p>{T('第 19 个实验于 2026-11-22 通过缓存脚本单页重读原书第 07 讲，实现全局可用表达式、公共子表达式消除、本地值编号对照与循环不变代码外提；可能报错的运算只从循环条件中外提，这是本项目为保持输出与错误一致而定的约定。')}</p>
                  <p>{T('第 20 个实验于 2026-11-22 通过缓存脚本单页读取原书第 32 讲，补充引用计数、Python 式循环检测、三色标记的标记-清除、标记-整理与停止-拷贝；堆以格为单位，不模拟分代、增量、并发或停顿时间。')}</p>
                  <p>{T('第 21 个实验于 2026-11-26 核对 Wegman-Zadeck 稀疏条件常量传播（SCCP）、LLVM Passes 说明、Cornell CS 6120 的 SSA 优化讲义与 Briggs 等人的 Practical Improvements to the Construction and Destruction of Static Single Assignment Form（Lost-Copy 与 Swap 问题），实现标量 SSA 上的 SCCP、复制传播、异常安全的稀疏死代码删除，以及消除 φ 时的干涉图保守复制合并；未重新请求原书。')}</p>
                  <a href={SCCP_REFERENCE} target="_blank" rel="noreferrer">LLVM · Sparse Conditional Constant Propagation ↗</a>
                  <a href={SSA_OPT_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 6120 · SSA Optimization &amp; Deconstruction ↗</a>
                  <a href={LOST_COPY_REFERENCE} target="_blank" rel="noreferrer">{T('Briggs et al. · Practical Improvements to the Construction and Destruction of SSA Form（SPE 1998）↗')}</a>
                  <p>{T('第 22 个实验于 2026-11-26 通过缓存脚本单页重读原书第 08 讲的指令选择一节（选代价更低的指令组合、lea 一次完成三数相加、树覆盖与 BURS），并核对 Cornell CS 4120 的指令选择讲义（瓦片与最大吞进）、x86-64 psABI 仓库（System V 调用约定）与 Intel 手册入口。目标语义、r11 保留给范围检查、三个运行时函数和 x86-64 子集模拟器是本项目的约定；页面结果没有在真实 CPU 或汇编器上验证。')}</p>
                  <a href={TILING_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell CS 4120 · Instruction Selection（Tiles）↗')}</a>
                  <a href={SYSV_ABI_REFERENCE} target="_blank" rel="noreferrer">{T('x86-64 psABI · System V AMD64 调用约定 ↗')}</a>
                  <a href={INTEL_SDM_REFERENCE} target="_blank" rel="noreferrer">Intel 64 and IA-32 Architectures Software Developer's Manuals ↗</a>
                  <p>{T('第 23 个实验于 2026-11-26 把第 15 讲加入抓取脚本的允许列表，单页读取其中的内联一节（把被调方法体展开到调用处、热点且不太大、内联带来跨过程优化、atLeastTen(3) 示例），并核对 Cornell CS 6120 的跨过程分析课（内联、代码膨胀、递归无法完全展开）与 LLVM IPSCCP 的源码说明。效果摘要只区分输出、可能报错与可能不终止，是本项目的约定；没有实现逃逸分析与基于运行统计的内联。')}</p>
                  <a href={INTERPROC_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 6120 · Interprocedural Analysis ↗</a>
                  <a href={IPSCCP_REFERENCE} target="_blank" rel="noreferrer">LLVM · Interprocedural SCCP ↗</a>
                  <p>{T('第 24 个实验于 2026-12-07 通过缓存脚本单页重读原书第 04 讲的属性计算一节：S 属性与 I 属性、带标注的 AST、value 的属性文法和语法制导翻译。规则写法沿用原书示例，树用第 12 个实验的 SLR(1) 解析建出；S / L 属性文法、依赖图与拓扑排序按龙书第 2 版第 5 章的通行定义实现，未另找外部资料核对。')}</p>
                  <p>{T('第 25 个实验于 2026-12-07 通过缓存脚本单页重读原书第 07 讲：循环优化中的归纳变量与强度折减（j = 2 * i 示例）和循环反转（while 改成 do…while）。取值区间证明、倒置条件和三版本执行对照是本项目的约定；同一次重读还给第 05 个实验补了代数化简、给第 08 个实验补了可达定义。')}</p>
                  <p>{T('第 26 个实验于 2026-12-08 从本地缓存重读原书第 07 讲：值编号的本地与全局两种（w、x、y、z 示例）、部分冗余消除（x + 4 示例）和代码提升。在没算过的入边上补算、拆分关键边、不让可能报错的计算越过输出，以及在 SSA 上沿支配树做值编号，是本项目的做法，未另找外部资料核对；没有实现懒惰代码移动和代码提升。')}</p>
                  <p>{T('第 27 个实验于 2026-12-08 从本地缓存重读原书第 03 讲的上下文无关文法一节：EBNF 与产生式、文法的四个组成部分、正则文法与上下文无关文法的关系、“上下文无关”的含义、最左推导与最右推导。原书说正则文法就是线性文法、并以 X -> aYb 为例，这里按通行定义改正为右线性或左线性文法；歧义按龙书第 2 版第 4.2 节补充，未另找外部资料核对。')}</p>
                  <p>{T('第 28 个实验于 2026-12-08 从本地缓存重读原书第 06 讲：IR 按抽象层次分成 HIR、MIR、LIR（鲸书的分法），用于解释执行的 P-code，IR 的线性、树、DAG 与程序依赖图几种数据结构。语法树、三地址代码、字节码与 x86-64 汇编的四层对照，以及从树直接生成栈式字节码，是本项目的做法；三元式、四元式、逆波兰式与 DAG 的构造按通行写法补充，未另找外部资料核对。')}</p>
                  <p>{T('第 29 个实验于 2026-12-08 从本地缓存重读原书第 06 讲的程序依赖图一节（显式表示数据依赖与控制依赖、节点之海）和它列出的参考论文名 The Program Dependence Graph and its Use in Optimization。后支配、按后支配树计算控制依赖和程序切片按该论文与 Weiser 的程序切片的通行定义实现，未另找外部资料核对；节点按语句划分、只画先写后读的数据依赖、在虚拟机上核对切片，是本项目的做法。')}</p>
                  <p>{T('第 30 个实验于 2026-12-09 从本地缓存重读原书第 07 讲的“思路 6：针对循环，重点优化”（循环展开与 sum = sum + i 示例）和“思路 8：对控制流做优化”（循环简化、拉直、反分支）。从代码形状认出 if / while、只挪只做比较的条件、用条件常量传播算出轮数、展开时在编译时算好新的界，以及拉直只删 goto 和标签，是本项目为保持输出与错误一致而定的做法，未另找外部资料核对。')}</p>
                  <p>{T('第 31 个实验于 2026-12-09 从本地缓存重读原书第 07 讲的“思路 7：减少过程调用的开销”（尾调用与尾递归优化、f() 里 return g(a,b) 的例子、尾递归转化为循环、叶子程序优化与栈顶之外的内存），并核对 GCC 手册的 -foptimize-sibling-calls 说明（-O2、-O3、-Os 时打开）与 x86-64 psABI 对 red zone 的规定（rsp 下方 128 字节，信号和中断处理程序不会改写，叶子函数可以把整个栈帧放在这里）。只认 call 之后只剩复制和 return 的形状、尾递归在 IR 上改成循环、把打印也算作调用、机器代码按固定模板逐条翻译，是本项目的做法；页面结果没有在真实 CPU 或汇编器上验证。')}</p>
                  <p>{T('实验 31 的累积参数于 2026-12-27 补上，概念来自原书第 39 讲的 fact 和 fact2。要证明哪些范围、什么时候不改，是本项目为了保持溢出报错不变而定的；GCC 13.3 和 Clang 18 的做法用编译出来的代码核对过。')}</p>
                  <a href={TAIL_CALL_REFERENCE} target="_blank" rel="noreferrer">GCC · -foptimize-sibling-calls ↗</a>
                  <a href={SYSV_ABI_REFERENCE} target="_blank" rel="noreferrer">{T('x86-64 psABI · System V AMD64 调用约定 ↗')}</a>
                  <p>{T('第 32 个实验于 2026-12-09 把第 05 讲加入抓取脚本的允许列表，单页读取一次后从本地缓存阅读：物理机与虚拟机两种执行方式、指令指针、栈机与寄存器机的区别、2 + 3 * 5 的栈机代码与后序遍历、寄存器机省去 push 指令、寄存器可能只是栈帧中的位置。另外核对 JVM 规范第 2.6 节的栈帧（局部变量数组、操作数栈和常量池引用，大小在编译时确定）和 Lua 5.0 实现论文的寄存器式虚拟机（寄存器放在活动记录里、每条指令 32 位、寄存器机的代码体积与解码开销）。两种代码直接从语法树生成、本页的字节编码和帧里读写次数的统计，是本项目的做法。')}</p>
                  <a href={JVM_FRAMES_REFERENCE} target="_blank" rel="noreferrer">JVM Specification · 2.6 Frames ↗</a>
                  <a href={LUA_VM_REFERENCE} target="_blank" rel="noreferrer">The Implementation of Lua 5.0 ↗</a>
                  <p>{T('第 33 个实验于 2026-12-09 从本地缓存重读原书第 05 讲的内存一节：C 语言的代码区、静态数据区、栈和堆，活动记录（参数、返回地址、本地变量、要保护的寄存器）是逻辑概念，一种可能的栈帧结构（返回值、参数、控制链接、返回地址、本地变量、寄存器信息），main → bar → foo 的调用例子，以及生存期超过作用域的数据要放到堆里。2026-12-10 另核对 x86-64 psABI 的寄存器用法表：r10 用来传函数的静态链，rbp 可以用作帧指针。原书说控制链接能找到上一级作用域的栈帧，这里按龙书第 2 版第 7.3 节分成控制链接与访问链接，显示表也按该节的做法实现，未另找外部资料核对；按格编址的机器、栈帧里各格的顺序和读写次数的统计，是本项目的做法。')}</p>
                  <a href={STATIC_CHAIN_REFERENCE} target="_blank" rel="noreferrer">{T('x86-64 psABI · 寄存器用法（r10 传静态链） ↗')}</a>
                  <p>{T('第 34 个实验于 2026-12-11 从本地缓存重读原书第 15 讲的逃逸分析一节和第 07 讲的“思路 5：化整为零”（聚合体与 SROA）。另核对 OpenJDK HotSpot 的 opto/escape.hpp 与 escape.cpp：NoEscape 的对象可以做标量替换，ArgEscape 是作为实参传给调用、在调用中不逃逸，返回的对象算 GlobalEscape，锁消除用于不是 GlobalEscape 的对象；以及 Shipilëv 的 JVM Anatomy Quark #18：HotSpot 不做真正的栈上分配，用标量替换达到类似效果。原书推荐的部分逃逸分析论文页面返回 403，没有重试，也未读原文。对象方言、流不敏感的连接图、形参摘要、三个改写版本的条件、对象大小的算法和运行中的核对，是本项目的做法。')}</p>
                  <a href={HOTSPOT_ESCAPE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/escape.hpp ↗</a>
                  <a href={SCALAR_REPLACEMENT_REFERENCE} target="_blank" rel="noreferrer">JVM Anatomy Quark #18 · Scalar Replacement ↗</a>
                  <p>{T('第 35 个实验于 2026-12-12 从本地缓存重读原书第 32 讲：垃圾收集算法概述里的分代收集（新创建的对象往往很快死去，新生代适合复制，老一代适合标记-清除或标记-整理）、增量收集和并发收集，为什么要停下整个世界、安全点，以及三色标记的例子与“黑色对象永远不能指向白色对象”、往黑色对象里存指针时把其中一个涂灰、编译器插入读写屏障。另核对 V8 博客《Trash talk: the Orinoco garbage collector》（2019-01-03）：大多数对象死得早，新生代是一半总空着的半空间，熬过两次新生代收集的对象进入老年代，用写屏障维护老年代指向新生代的引用作为额外的根，标记结束时主线程再扫描一遍根；以及 Go 运行时 mbarrier.go 的注释：Dijkstra 式插入屏障把被写入的对象涂灰，编译器对写进当前栈帧的值不加写屏障。对象大小、停顿工作量的计法、提前晋升、增量标记的节奏和回收前的可达性核对，是本项目的做法。')}</p>
                  <a href={V8_GC_REFERENCE} target="_blank" rel="noreferrer">V8 · Trash talk: the Orinoco garbage collector ↗</a>
                  <a href={GO_BARRIER_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mbarrier.go ↗</a>
                  <p>{T('第 36 个实验于 2026-12-12 从本地缓存重读原书第 03 讲的 LR 部分：LR 是从左到右读、按最右推导规约，见到 LR(k) 就是预读 k 个 Token，示例采用 LR(1)；LR 的缺点是不利于输出全面的编译错误信息。另核对 Wikipedia 的 LALR parser 页（LALR 基于 LR(0)，状态数与 LR(0) 相同；合并核心相同的项目集可能带来规约/规约冲突；S → a E c | a F d | b F c | b E d 的例子；DeRemer 在 1969 年的博士论文里提出 LALR）与 Canonical LR parser 页（Knuth 在 1965 年提出 LR，规范 LR(1) 的内存需求很大），以及 GNU Bison 手册的 Default Reductions 一节（状态合并和 %nonassoc 会推迟发现语法错误；LALR 与 IELR 默认在几乎所有状态使用默认规约，规范 LR 只在接受时使用）。Bison 手册的另外几页返回 429，没有重试。逐个求闭包的构造、不用默认规约、三张表的同步回放和报错前规约次数的统计，是本项目的做法。')}</p>
                  <a href={LALR_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · LALR parser ↗</a>
                  <a href={CANONICAL_LR_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Canonical LR parser ↗</a>
                  <a href={BISON_DEFAULT_REDUCTIONS_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · Default Reductions ↗</a>
                  <p>{T('第 37 个实验于 2026-12-12 从本地缓存重读原书第 15 讲“基于推理的优化”一节：JIT 编译还会根据运行时收集的统计信息做优化；atLeastTen 被调用上万次、只有 9 次小于 10 时只编译另一个分支，参数换成 i%10 时反过来，遇到推测以外的情况导致逆优化，IR 里的 FrameState 节点保存栈帧状态供逆优化使用；只用来输出调试信息的分支根本不用生成代码；去掉导致逃逸的分支以后可以继续做逃逸分析；“全生命周期”优化。原书图 9、图 10 的说明文字与正文正好相反，本页按正文。另核对 Benedikt Meurer 2017 年的《An Introduction to Speculative Optimization in V8》（Ignition 把类型反馈记进 Feedback Vector，TurboFan 按反馈插入检查，检查失败就逆优化回字节码；反馈只在格上往前走，以免反复优化、逆优化；函数再次变热时会重新优化）和 Graal 源码中 FrameState.java 的注释（帧状态记录某一点的局部变量、操作数栈和锁住的对象，可作为调试或逆优化信息；bci 是这个帧状态对应的字节码位置）。OpenJDK 维基返回 403，没有重试。冷热的比例阈值、推测失败过的地方不再推测、按条数对照和“漏掉常量”的反例，是本项目的做法。')}</p>
                  <a href={V8_SPECULATION_REFERENCE} target="_blank" rel="noreferrer">Benedikt Meurer · An Introduction to Speculative Optimization in V8 ↗</a>
                  <a href={GRAAL_FRAME_STATE_REFERENCE} target="_blank" rel="noreferrer">Graal · FrameState.java ↗</a>
                  <p>{T('第 38 个实验于 2026-12-13 从本地缓存重读原书第 07 讲：“化零为整，向量计算”一节（很多 CPU 支持 SIMD 指令，一条指令计算多个数据；AVX-512 用 512 位寄存器，一条 add 能把 16 个整数加到另外 16 个整数上；16 万个整数相加时每次读 16 个、循环 1 万次，最后把 16 个数相加；超字级并行把基本块里的多个变量组成向量），循环优化里的循环向量化（在循环展开的基础上把多次计算合成一个向量计算），以及依赖分析与别名分析（指针可能让同一个地址有多个名字，编译器要知道是不是别名才能决定能否优化）。另核对 LLVM 文档《Auto-Vectorization in LLVM》（2026-12-13 版：不能确定两个数组不重叠时插入运行时检查，重叠就执行标量版本；归约变量变成向量，循环结束时把各元素合起来，浮点数归约需要允许重排的编译选项；轮数未知或不是宽度的倍数时保留标量循环执行最后几轮；SLP 向量化器把相似的独立指令合成向量指令）和 Wikipedia 的 Automatic vectorization 条目（依赖图只需保留距离不超过向量长度的依赖；a[i] = a[i] + a[i + 1] 先取右边再存，可以向量化；按向量长度分段；运行时检查放在循环前，剩下的轮数由普通循环执行）。按依赖距离判断宽度、调换语句顺序、只数条数的对照和“不检查依赖”的反例，是本项目的做法。')}</p>
                  <a href={LLVM_VECTORIZERS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Auto-Vectorization in LLVM ↗</a>
                  <a href={AUTO_VECTORIZATION_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Automatic vectorization ↗</a>
                  <p>{T('第 39 个实验于 2026-12-13 从本地缓存重读原书第 07 讲“针对循环，重点优化”里的第二种：边界检查消除（引用数组成员时通常要检查下标是否越界，在循环里每次都检查代价相当高，例如做多个数组的向量运算的时候；编译器能确定循环里的下标——通常是循环变量或基于循环变量的归纳变量——不会越界，就可以消除边界检查的代码）。另核对 Wikipedia 的 Bounds-checking elimination（在要求边界检查的语言里，找出运行时不必检查的下标并去掉；循环条件保证了下标不越界是常见的例子）和 LLVM 的 InductiveRangeCheckElimination.cpp 开头的说明（把循环的迭代空间分成三段互不重叠的范围，主体循环可以证明不需要范围检查）。')}</p>
                  <a href={BOUNDS_CHECK_ELIMINATION_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Bounds-checking elimination ↗</a>
                  <a href={LLVM_IRCE_REFERENCE} target="_blank" rel="noreferrer">LLVM · InductiveRangeCheckElimination.cpp ↗</a>
                  <p>{T('第 40 个实验于 2026-12-13 从本地缓存重读原书第 03 讲的递归下降一节：一个语法规则有多个可选的产生式时，只要有一个匹配成功就行，一个不成功就回退回来尝试另一个，这叫回溯；解析变量声明时，没有成功地匹配初始化部分就回溯、匹配 ε；递归下降的第二个缺点是产生式匹配失败时必须回溯，可能导致浪费，针对性的办法是预读后续的一个 Token 来选择产生式。另核对 Wikipedia 的 Recursive descent parser（带回溯的递归下降逐个尝试产生式，就算能停下来也可能需要指数时间；不需要回溯的预测分析器只适用于 LL(k) 文法，用线性时间）、LL parser 的 Left factoring 一节（两种写法以同一个符号开头时可以提取左公因子，例子是 A -> X | X Y Z 改成 A -> X B 和 B -> Y Z | ε）和 Parsing expression grammar（有序选择：第一种写法成功，第二种就被忽略，所以写法的顺序不能交换）。')}</p>
                  <a href={RECURSIVE_DESCENT_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Recursive descent parser ↗</a>
                  <a href={LEFT_FACTORING_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · LL parser: Left factoring ↗</a>
                  <a href={PEG_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Parsing expression grammar ↗</a>
                  <p>{T('第 41 个实验于 2026-12-13 从本地缓存重读原书第 04 讲“上下文相关的分析”里的两个场景：闭包分析（很多语言都支持闭包，要正确地使用闭包，就必须在编译期知道哪些变量是自由变量，也就是在本函数外面定义、却被这个函数中的代码所使用的变量，运行期编译器会用特殊的内存管理机制来管理这些变量）和引用消解（也叫名称消解）。向上的 funarg 问题，以及把活动记录都放到堆上、创建闭包时拷贝变量的值、Java 只允许引用 effectively final 的外层变量，按 Wikipedia 的 Funarg problem 核对；闭包是存放函数和环境的记录、按引用捕获变量，按 Wikipedia 的 Closure 核对；打开和关闭的 upvalue、循环里每一轮是不是新变量，按 Crafting Interpreters 的 Closures 一章核对；没被取过地址、不再赋值、不超过 128 字节的变量按值捕获，按 Go 编译器 escape.go 里的 flowClosure 核对。')}</p>
                  <a href={FUNARG_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Funarg problem ↗</a>
                  <a href={CLOSURE_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Closure (computer programming) ↗</a>
                  <a href={UPVALUE_REFERENCE} target="_blank" rel="noreferrer">Crafting Interpreters · Closures ↗</a>
                  <a href={GO_CAPTURE_REFERENCE} target="_blank" rel="noreferrer">Go · cmd/compile/internal/escape/escape.go ↗</a>
                  <p>{T('第 42 个实验于 2026-12-13 从本地缓存重读原书第 04 讲的类型分析和处理：现代语言普遍增加了类型推断的能力；基于属性计算的方法可以做类型检查，也可以做类型推断，有些现代语言声明变量时可以不写类型，从声明语句的右边推断出来。不写类型也能推断出最一般的类型、形参只能是单态的、只量化上下文里没有约束的类型变量、实例化时换成新的类型变量、Algorithm J 用并查集记录类型变量、用出现检查防止递归类型、λx.(x x) 推断不出类型，按 Wikipedia 的 Hindley–Milner type system 核对；变量和含有它的结构合一时失败，按 Wikipedia 的 Occurs check 核对；弱类型变量和值限制，以及这条限制是保守的，按 OCaml 手册的 Polymorphism and its limitations 一章核对。')}</p>
                  <a href={HM_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Hindley–Milner type system ↗</a>
                  <a href={OCCURS_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Occurs check ↗</a>
                  <a href={OCAML_POLY_REFERENCE} target="_blank" rel="noreferrer">OCaml · Polymorphism and its limitations ↗</a>
                  <p>{T('第 43 个实验于 2026-12-14 从本地缓存重读原书第 04 讲“上下文相关的分析”的场景 1，控制流检查：return、break 和 continue 等语句都与程序的控制流有关，必须符合控制流方面的规则；在 Java 里，返回值不是 void 时，退出函数体之前一定要执行一个 return 语句，要检查所有的控制流分支是否都以 return 结尾。能否正常完成、执行不到的语句是编译错误、while 认常量条件而 if 不认（为了条件编译），按 Java 语言规范第 14.22 节核对；有返回值的方法函数体能正常完成就报错，按第 8.4.7 节核对；读局部变量之前必须确定赋值、常量条件和 break 时的赋值状态、return 之后所有变量都算赋过值，按第 16 章核对；Go 的终止语句只认没写条件的 for，按 Go 规范的 Terminating statements 一节核对。')}</p>
                  <a href={JLS_REACH_REFERENCE} target="_blank" rel="noreferrer">JLS SE 21 · 14.22 Unreachable Statements ↗</a>
                  <a href={JLS_DA_REFERENCE} target="_blank" rel="noreferrer">JLS SE 21 · 16 Definite Assignment ↗</a>
                  <a href={GO_TERMINATING_REFERENCE} target="_blank" rel="noreferrer">Go spec · Terminating statements ↗</a>
                  <p>{T('第 44 个实验于 2026-12-14 从本地缓存重读原书第 32 讲的引用计数：Python 由解释器在执行字节码时增减引用数，编译成机器码的语言要由编译器生成增减引用数的指令；多线程下改计数要加锁，可用逃逸分析让不逃逸或只是参数逃逸的对象不加锁；调用期间调用者引用着对象，可以省掉进入和退出函数时的增减。按 +0 传递对象、consumed 形参、返回已保留的值和去掉成对的 retain / release，按 Clang 的 Objective-C ARC 规范核对；借用的加载指令按 Python dis 文档里 3.14 新增的 LOAD_FAST_BORROW 核对；自动推断借用标注按 Ullrich 与 de Moura 的论文摘要核对。')}</p>
                  <a href={CLANG_ARC_REFERENCE} target="_blank" rel="noreferrer">Clang · Objective-C Automatic Reference Counting ↗</a>
                  <a href={PYTHON_BORROW_REFERENCE} target="_blank" rel="noreferrer">Python · dis: LOAD_FAST_BORROW ↗</a>
                  <a href={LEAN_RC_REFERENCE} target="_blank" rel="noreferrer">arXiv · Counting Immutable Beans ↗</a>
                  <p>{T('第 45 个实验于 2026-12-14 从本地缓存重读原书第 32 讲“为什么在垃圾收集时，要停下整个程序”：整理或拷贝内存时，程序必须停在安全点，在这些地方修改对象的地址不会破坏数据的一致性；成员变量的地址由对象地址加偏移量算出，对象搬走以后还去访问原来的地址就会出错；安全点是编译器插入到代码中的片段；还要停下其他线程。安全点的定义、派生指针按同样的偏移量跟着对象重新定位、安全点之后不能再用没重新定位的值，按 LLVM 的 Statepoints 文档核对；异步抢占让不含函数调用的循环不再明显拖慢垃圾收集，按 Go 1.14 的发布说明核对。')}</p>
                  <a href={LLVM_STATEPOINTS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Garbage Collection Safepoints in LLVM ↗</a>
                  <a href={GO_PREEMPT_REFERENCE} target="_blank" rel="noreferrer">Go · Go 1.14 Release Notes ↗</a>
                  <p>{T('第 46 个实验于 2026-12-15 从本地缓存重读原书第 15 讲的内联一节：方法要够热又不太大才内联，add2 调用 getX 和 getY，final 或 private 的方法可以放心内联，虚分派按对象的类型选实现，多态内联先统计用到了哪几个实现，再在开头测试对象的类型，都不匹配时退回虚分派。按对象的类选方法、找不到再顺着父类往上找，按 JVM 规范 SE 21 第 5.4.6 节核对；用 if-then-else 代替虚调用、类型测试与方法测试的取舍、代码变大和完全猜错时的代价，按 .NET 运行时的 Guarded Devirtualization 设计文档核对。')}</p>
                  <a href={JVMS_SELECTION_REFERENCE} target="_blank" rel="noreferrer">JVMS SE 21 · 5.4.6 Method Selection ↗</a>
                  <a href={DOTNET_GDV_REFERENCE} target="_blank" rel="noreferrer">.NET runtime · Guarded Devirtualization ↗</a>
                  <p>{T('第 47 个实验于 2026-12-15 从本地缓存重读原书第 07 讲的“代码优化所依赖的分析方法”：优化要靠控制流分析、数据流分析、依赖分析和别名分析；在能使用指针的语言里，同一个内存地址可能有多个别名，编译器要知道不同的变量是不是别名，才能决定能否做某些优化；并用到第 08 讲“内存访问比寄存器访问大约慢 100 倍”。别名查询的四种回答、没有取过地址的全局变量、Mod / Ref 信息，以及循环外提、重复读写和死写入消除怎样使用它，按 LLVM 的 Alias Analysis 文档核对；restrict 的保证按 cppreference 核对；合并式按 Steensgaard 论文的摘要页核对。Andersen 的博士论文没有读到原文。')}</p>
                  <a href={LLVM_ALIAS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Alias Analysis Infrastructure ↗</a>
                  <a href={C_RESTRICT_REFERENCE} target="_blank" rel="noreferrer">cppreference · restrict type qualifier ↗</a>
                  <a href={STEENSGAARD_REFERENCE} target="_blank" rel="noreferrer">Microsoft Research · Points-to Analysis in Almost Linear Time ↗</a>
                  <p>{T('第 48 个实验于 2026-12-15 从本地缓存重读原书第 08 讲的指令选择：同样的功能挑代价最低的指令组合，后端按规则自动生成，算法有树覆盖和 BURS 等，例子是 clang 用一条 lea 完成三个数相加；第 07 讲用左移和加法代替 x * 9；并按单页规则抓取一次第 16 讲：Graal 从树根按规则匹配，HotSpot 的 C2 用 BURS。树文法、动态规划、状态与归一化的代价，按威斯康星大学 CS 701 第 15 讲的讲义核对；iburg 与 burg 的区别和标记所占的时间，按 iburg 论文核对；x86 的 imul 与 lea 按 felixcloutier.com 整理的指令说明核对；ARM 的常数、mla、mls 与移位操作数，按 Raymond Chen 的 ARM 系列文章核对。Arm 官方手册的网页没有读到正文，没有引用。')}</p>
                  <a href={BURS_LECTURE_REFERENCE} target="_blank" rel="noreferrer">UW–Madison CS 701 · Instruction Selection / BURS (PDF) ↗</a>
                  <a href={IBURG_REFERENCE} target="_blank" rel="noreferrer">Fraser, Hanson, Proebsting · iburg (PDF) ↗</a>
                  <a href={X86_IMUL_REFERENCE} target="_blank" rel="noreferrer">x86 · IMUL ↗</a>
                  <a href={X86_LEA_REFERENCE} target="_blank" rel="noreferrer">x86 · LEA ↗</a>
                  <a href={ARM_CONSTANTS_REFERENCE} target="_blank" rel="noreferrer">The Old New Thing · ARM constants ↗</a>
                  <a href={ARM_ARITHMETIC_REFERENCE} target="_blank" rel="noreferrer">The Old New Thing · ARM arithmetic ↗</a>
                  <p>{T('第 49 个实验于 2026-12-20 编写，这次没有重新读取原书，沿用第 35 个实验 2026-12-12 从本地缓存重读第 32 讲时的记录：增量收集和并发收集，三色标记，黑色对象永远不能指向白色对象，往黑色对象里存指针时把其中一个涂灰，编译器插入读写屏障。另核对 Go 的设计文档《Proposal: Eliminate STW stack re-scanning》（2016-10-21）：到 Go 1.7 时，停顿里唯一没有上限的部分是重扫栈；Dijkstra 屏障让栈一直是灰色、在停顿中重扫，Yuasa 屏障要在标记开始时停下来扫描或快照栈；混合屏障的伪代码，它要求新对象直接涂黑，可能留下更多浮动垃圾，启动 goroutine 时目标栈总是黑色、源栈是灰色时要把交过去的指针涂灰。还核对了 Go 运行时 mbarrier.go 的注释（混合屏障两次涂灰各防哪一种藏法，写全局变量也经过写屏障，免得结束时重扫全局变量）和 mgc.go 的阶段说明（停下所有线程打开写屏障，扫一个栈只停下那个 goroutine，新申请的对象直接标黑，标记结束时再停一次）。spawn、确定的轮转调度、收集器的节奏、停顿工作量的计法、七个版本的划分和回收前的可达性核对，是本项目的做法。')}</p>
                  <a href={GO_HYBRID_REFERENCE} target="_blank" rel="noreferrer">Go proposal 17503 · Eliminate STW stack re-scanning ↗</a>
                  <a href={GO_BARRIER_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mbarrier.go ↗</a>
                  <a href={GO_MGC_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mgc.go ↗</a>
                  <p>{T('第 50 个实验于 2026-12-20 编写，这次没有重新读取原书，沿用第 34 个实验 2026-12-11 从本地缓存重读第 15 讲时的记录：逃逸分析一节说，线程安全的类每次操作都要加锁，对象不会被别的线程拿到时可以去掉；ArgEscape 的对象不能放进栈帧，却能做锁消除。原书没有展开锁粗化和嵌套的锁，这两部分另核对 OpenJDK HotSpot C2 的源码：escape.cpp（锁住的对象不是全局逃逸、加锁和解锁成对，才去掉）、callnode.cpp（锁节点分 Regular、NonEscObj、Coarsened、Nested 四种；只在不成环的控制流里合并紧挨着的锁）、c2_globals.hpp（EliminateLocks、EliminateNestedLocks 开关）和 objectMonitor.hpp（重入次数 _recursions）。对象方言里的 synchronized、确定的轮转调度、六个版本的划分与执行中的互斥核对，是本项目的做法。')}</p>
                  <a href={HOTSPOT_LOCK_ELIMINATION_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/escape.cpp ↗</a>
                  <a href={HOTSPOT_LOCK_NODES_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/callnode.cpp ↗</a>
                  <a href={HOTSPOT_LOCK_FLAGS_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/c2_globals.hpp ↗</a>
                  <a href={HOTSPOT_MONITOR_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · runtime/objectMonitor.hpp ↗</a>
                  <p>{T('第 51 个实验于 2026-12-20 编写，这次没有重新读取原书，沿用第 38 个实验 2026-12-13 从本地缓存重读第 07 讲时的记录：“化零为整，向量计算”一节说，SIMD 指令在一条指令里计算多个数据，超字级并行把基本块里的多个变量组成向量。原书没有展开 SLP 的做法，这部分另核对 LLVM 的文档 Vectorizers.md 的 SLP 一节（把相似、互不依赖的指令合成向量指令；A[0] = a1*(a1 + b1) 的例子；自下而上地处理代码）和源码 SLPVectorizer.cpp（先找能合成向量写的相邻写，再顺着 use-def 链建树，找到划算的树才向量化；-slp-threshold 默认是 0；候选宽度从最大的开始一半一半地减；排不出调度的一组只好拼起来；树外还要用的值要取出来；重复的值先去重，再用 shuffle 复制；调换操作数的打分来自 Look-ahead SLP 论文）。直线代码方言、只数条数的代价、六个版本的划分、只比一层的调换操作数和执行后的核对，是本项目的做法。')}</p>
                  <a href={LLVM_SLP_DOCS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Vectorizers.md: The SLP Vectorizer ↗</a>
                  <a href={LLVM_SLP_VECTORIZER_REFERENCE} target="_blank" rel="noreferrer">LLVM · SLPVectorizer.cpp ↗</a>
                  <p>{T('第 52 个实验于 2026-12-20 编写，这次没有重新读取原书，沿用第 26 个实验 2026-12-08 从本地缓存重读第 07 讲时的记录：部分冗余消除把只在部分路径上算过的计算补到没算过的路径上；代码提升把 then 和 else 都算的 z = x + y 提到 if 前面，只写一次。原书没有展开懒惰代码移动，这部分另核对 GCC 的源码 lcm.cc（通用的懒惰代码移动例程，结点不一定是基本块；预期、最早、可推迟、插入与删除的边上公式）、tree-ssa-pre.cc（代码提升的五个条件，以及提得太远会有更多溢出的实验结论）和手册 invoke.texi（-fcode-hoisting 在 -O2 及以上默认打开）。最早放置和懒惰代码移动的名字出自 Knoop、Rüthing、Steffen 1992 年的论文，论文本身没有读。指令级的流图、可能报错的计算的三条限制、代码提升的简化条件、六个版本的划分和执行后的核对，是本项目的做法。')}</p>
                  <a href={GCC_LCM_REFERENCE} target="_blank" rel="noreferrer">GCC · lcm.cc ↗</a>
                  <a href={GCC_PRE_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-pre.cc ↗</a>
                  <a href={GCC_INVOKE_REFERENCE} target="_blank" rel="noreferrer">GCC · invoke.texi: -fcode-hoisting ↗</a>
                  <p>{T('第 53 个实验于 2026-12-21 编写，这次没有重新读取原书，沿用第 25 个实验 2026-12-07 通过缓存脚本单页重读第 07 讲时的记录：循环优化中的归纳变量与强度折减（j = 2 * i 示例）。原书没有展开归纳变量消除，这部分另核对 GCC 的源码 tree-ssa-loop-ivopts.cc（开头的说明：这一遍包括强度削减、归纳变量合并和归纳变量消除，先收集归纳变量的用处、列出候选、按代价挑选一组；may_eliminate_iv 要求候选变量的周期大于退出条件成立的轮数）、tree-scalar-evolution.cc（final_value_replacement_loop：不知道循环转几轮，就不能替换出口值）和 LLVM 的 IndVarSimplify.cpp（开头的说明与 linearFunctionTestReplace）、ADCE.cpp（开头的说明：乐观地假定所有指令都是死的，直到证明不是）。从强度削减留下的保存变量换掉检查、负数乘数时反转不等号、按初值步长和界算出口值、只有取值区间证明过的更新才不算起点、两种删除的对照和六个版本的执行核对，是本项目的做法。')}</p>
                  <a href={GCC_IVOPTS_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-loop-ivopts.cc ↗</a>
                  <a href={GCC_SCEV_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-scalar-evolution.cc ↗</a>
                  <a href={LLVM_INDVARS_REFERENCE} target="_blank" rel="noreferrer">LLVM · IndVarSimplify.cpp ↗</a>
                  <a href={LLVM_ADCE_REFERENCE} target="_blank" rel="noreferrer">LLVM · ADCE.cpp ↗</a>
                  <p>{T('第 54 个实验于 2026-12-21 编写，这次没有重新读取原书，沿用第 36 个实验 2026-12-12 从本地缓存重读第 03 讲 LR 部分时的记录：LR 的缺点是不利于输出全面的编译错误信息。以前几次重读第 03 讲的记录里没有错误恢复的具体做法，这部分另核对 GNU Bison 的手册 bison.texi 的 Error Recovery 一节（编译器应当恢复到足以解析后面的输入、检查其中的错误；stmt: error ; 和 ( error ) 两种写法；先弹出状态直到能移进 error，再丢掉接不上的 Token；错误恢复的策略都是猜；连着移进 3 个 Token 以后才重新报错；yyerrok 和 yyclearin）、Bison 的骨架 yacc.c（yyerrstatus 出错时设成 3，每移进一个真的 Token 减 1；刚移进 error 又出错时丢掉当前 Token，输入已经结束就放弃）和 ANTLR 4 的 DefaultErrorStrategy.java（进入恢复以后不再报错，等到有 Token 匹配成功；先试删掉一个 Token、再试补上一个；把调用链上每一层后面能跟的 Token 合起来同步，思路来自 Wirth 和 Grosch；同一位置第二次出错至少吃掉一个 Token）。恐慌模式按 FOLLOW 集合同步是龙书第 2 版第 4.4.5 节的通行做法，这次没有重新核对。五个版本的划分、按栈同步的近似和随机输入的检查，是本项目的做法。')}</p>
                  <a href={BISON_ERROR_RECOVERY_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · bison.texi: Error Recovery ↗</a>
                  <a href={BISON_YACC_SKELETON_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · data/skeletons/yacc.c ↗</a>
                  <a href={ANTLR_ERROR_STRATEGY_REFERENCE} target="_blank" rel="noreferrer">ANTLR 4 · DefaultErrorStrategy.java ↗</a>
                  <p>{T('第 55 个实验于 2026-12-22 编写，这次没有重新读取原书，沿用第 47 个实验 2026-12-15 从本地缓存重读第 07 讲时的记录：优化要靠控制流分析、数据流分析、依赖分析和别名分析，编译器要知道不同的名字是不是别名，才能决定能不能做某些优化。记录里没有提到内存 SSA。这部分另核对 LLVM 的文档 MemorySSA.md（目标是替换容易写出平方级算法的 MemoryDependenceAnalysis；给整块内存的状态编版本；MemoryDef、MemoryUse、MemoryPhi 与 liveOnEntry；getClobberingMemoryAccess 往回走并记下答案；分成几份不值得，所以只用一个变量；GCC 后来也改成一份；只在一个函数里面做）、MemorySSA.cpp 的 tryOptimizePhi（穿过 φ 时找所有路径都经过的最早一个版本）、DeadStoreElimination.cpp（从一次写往上找更早的写，再检查中间有没有人读；要求地址在循环里不变），以及 GCC 的 tree-ssa.texi 与 tree-ssa-alias.cc（每条语句一个虚拟操作数，VDEF 与 VUSE，walk_non_aliased_vuses 限制查询次数）。六个版本的划分、往下找没人读的写的做法和执行时的核对，是本项目的做法。')}</p>
                  <a href={LLVM_MEMORY_SSA_REFERENCE} target="_blank" rel="noreferrer">LLVM · MemorySSA.md ↗</a>
                  <a href={LLVM_DSE_REFERENCE} target="_blank" rel="noreferrer">LLVM · DeadStoreElimination.cpp ↗</a>
                  <a href={GCC_VIRTUAL_OPERANDS_REFERENCE} target="_blank" rel="noreferrer">GCC Internals · tree-ssa.texi: Alias analysis ↗</a>
                  <p>{T('第 56 个实验于 2026-12-22 编写，这次没有重新读取原书，沿用 2026-12-07 通过缓存脚本单页重读第 07 讲时的记录：代数化简和循环优化。以前的记录里没有提到重新结合，所以不说原书讲过它。这部分另核对 LLVM 的 Reassociate.cpp（开头的说明、等级、提公因数、配对表）、Local.cpp 的 OverflowTracking::applyFlags（重排以后什么时候还能保留 nsw），GCC 的 tree-ssa-reassoc.cc（can_reassociate_type_p、undistribute_ops_list、累加变量排到最后、get_reassociation_width）和手册 invoke.texi（-fassociative-math）。区间分析的证明、六个版本的划分和 32 位回绕的对照是本项目的约定；没有拿真实编译器的输出核对。')}</p>
                  <a href={LLVM_REASSOCIATE_REFERENCE} target="_blank" rel="noreferrer">LLVM · Reassociate.cpp ↗</a>
                  <a href={LLVM_OVERFLOW_TRACKING_REFERENCE} target="_blank" rel="noreferrer">LLVM · Local.cpp: OverflowTracking ↗</a>
                  <a href={GCC_REASSOC_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-reassoc.cc ↗</a>
                  <a href={GCC_REASSOC_FLAGS_REFERENCE} target="_blank" rel="noreferrer">GCC · invoke.texi: -fassociative-math ↗</a>
                  <p>{T('第 57 个实验于 2026-12-22 编写，这次没有重新读取原书，沿用 2026-11-18 通过缓存脚本单页重读第 03 讲的记录：产生式写法、左递归及改写、LL(1) 与 LR 的直观介绍。记录里没有提到运算符优先级解析。这部分另核对 Go 的 parser.go 与 token.go（二元运算符 5 级；parseBinaryExpr 带最低优先级，右边用 oprec + 1 去读）、OpenJDK 的 JavacParser.java（类注释：为了效率，二元运算用运算符优先级的办法解析；term2Rest 的 odStack 与 opStack）、GCC 的 c-parser.cc（c_parser_binary_expression 的注释：用运算符优先级解析，栈里的优先级严格递增）、Clang 的 ParseExpr.cpp（ParseRHSOfBinaryExpression；只有赋值和条件运算右结合）、V8 的 parser-base.h（二元运算符里只有 ** 右结合；一元表达式直接写在 ** 前面要报错）、GNU Bison 手册 bison.texi 的 Operator Precedence 一节（%left、%right、%nonassoc、%precedence、%prec；冲突时怎样比较），以及 CPython 的 python.gram（一级一条规则，** 的右边是 factor）。五种做法用同一张表、按定义核对每棵树、把冲突的选择从真实的 SLR(1) 表里取出来，是本项目的做法；Pratt 1973 年的论文没有读。')}</p>
                  <a href={GO_PARSER_REFERENCE} target="_blank" rel="noreferrer">Go · go/parser/parser.go ↗</a>
                  <a href={JAVAC_PARSER_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · JavacParser.java ↗</a>
                  <a href={GCC_C_PARSER_REFERENCE} target="_blank" rel="noreferrer">GCC · c-parser.cc ↗</a>
                  <a href={CLANG_PARSE_EXPR_REFERENCE} target="_blank" rel="noreferrer">Clang · ParseExpr.cpp ↗</a>
                  <a href={BISON_PRECEDENCE_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · bison.texi: Operator Precedence ↗</a>
                  <a href={PYTHON_GRAMMAR_REFERENCE} target="_blank" rel="noreferrer">CPython · Grammar/python.gram ↗</a>
                  <p>{T('第 58 个实验于 2026-12-22 编写，2026-12-24 单页读取原书第 34 讲（协程的特点与运行原理、有栈与无栈、对称与非对称、各语言的实现）以后补充。编译器的做法另核对源码：LLVM 的 Coroutines.md 与 CoroFrame.cpp（协程帧里放跨过挂起点的值；生存期不重叠的 alloca 合用一格）、Rust 的 coroutine.rs 与 layout.rs（跨过挂起点还活着的局部变量放进结构体，按状态号跳转；同时存活的不能重叠）、Roslyn 的 IteratorAndAsyncCaptureWalker.cs（在 yield 和 await 处把变量都标成没赋值，读到没赋值的就要提升到状态机里；调试版本多留一些）、Kotlin 的 coroutines-codegen.md（挂起前存、恢复后取，不存死变量，引用字段清成 null，每次从第一个字段放起）、GCC 的 coroutines.cc（register_local_var_uses 给每个局部变量留位置）、V8 的 interpreter-generator.cc（SuspendGenerator 把形参和寄存器存进生成器对象）、CPython 的 genobject.c（生成器自带栈帧 gi_iframe）、Go 的 stack.go（stackMin 是 2048 字节）。C++20 协程的帧大小用 clang 18.1 与 g++ 13.3 实际量得。虚拟线程、用信号停下 goroutine、在另一个线程里恢复协程这三条，于 2026-12-24 对照 OpenJDK 的 Thread.java、Go 的 preempt.go 和 C++ 标准草案的 support.tex。本页的 gen 方言、六个版本的划分和存取次数的数法是本项目的约定。')}</p>
                  <a href={LLVM_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">LLVM · Coroutines.md ↗</a>
                  <a href={LLVM_CORO_FRAME_REFERENCE} target="_blank" rel="noreferrer">LLVM · CoroFrame.cpp ↗</a>
                  <a href={RUST_COROUTINE_REFERENCE} target="_blank" rel="noreferrer">Rust · coroutine/layout.rs ↗</a>
                  <a href={ROSLYN_CAPTURE_REFERENCE} target="_blank" rel="noreferrer">Roslyn · IteratorAndAsyncCaptureWalker.cs ↗</a>
                  <a href={KOTLIN_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">Kotlin · coroutines-codegen.md ↗</a>
                  <a href={GCC_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">GCC · coroutines.cc ↗</a>
                  <a href={V8_GENERATOR_REFERENCE} target="_blank" rel="noreferrer">V8 · interpreter-generator.cc ↗</a>
                  <a href={CPYTHON_GENERATOR_REFERENCE} target="_blank" rel="noreferrer">CPython · genobject.c ↗</a>
                  <a href={GO_STACK_REFERENCE} target="_blank" rel="noreferrer">Go · runtime/stack.go ↗</a>
                  <a href={GO_PREEMPT_SOURCE_REFERENCE} target="_blank" rel="noreferrer">Go · runtime/preempt.go ↗</a>
                  <a href={JAVA_THREAD_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Thread.java ↗</a>
                  <a href={CPP_RESUMPTION_REFERENCE} target="_blank" rel="noreferrer">C++ · support.tex ↗</a>
                  <p>{T('第 59 个实验于 2026-12-22 编写，2026-12-24 单页读取原书第 37 讲（类型擦除、具体化、用模板实现泛型、型变，以及 Julia 怎样分派）以后补充。这一页只讲前一半，怎样实现泛型；型变在第 60 个实验。编译器的做法另核对源码与文档：Rust 的 collector.rs（从不带类型参数的代码出发，一份份找出要做的副本；同一个函数套得太深就当作停不下来，报错）、Go 的 generics-implementation-dictionaries-go1.18.md（底层类型相同或者都是指针的才合用一份，字典在编译时排好）、.NET 的 shared-generics.md（只有引用类型合用一份，值类型各做各的）、Swift 的 TypeMetadata.rst 与 OptimizationTips.rst（类型自带一张表，写着大小和怎样复制；一份代码可以给任何 T 用，看得见函数体时再专门做一份）、GHC 的 Specialise.hs（传字典，再把知道的字典代进去）、OpenJDK 的 TransTypes.java（擦除类型，插入类型核对和桥接方法）、C++ 标准草案的 templates.tex（模板无限实例化是未定义行为，编译器可以设上限）。单态化、按布局合用和类型擦除的结果，与 g++、clang++、rustc、go 和 javac 的实际输出对照过；.NET、Swift 和 GHC 只读了文档，没有运行。本页的泛型方言、五种做法的划分和指令的数法是本项目的约定。')}</p>
                  <a href={RUST_COLLECTOR_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_monomorphize/collector.rs ↗</a>
                  <a href={GO_SHAPE_REFERENCE} target="_blank" rel="noreferrer">Go · generics-implementation-dictionaries-go1.18.md ↗</a>
                  <a href={DOTNET_SHARED_REFERENCE} target="_blank" rel="noreferrer">.NET · shared-generics.md ↗</a>
                  <a href={SWIFT_METADATA_REFERENCE} target="_blank" rel="noreferrer">Swift · TypeMetadata.rst ↗</a>
                  <a href={SWIFT_TIPS_REFERENCE} target="_blank" rel="noreferrer">Swift · OptimizationTips.rst ↗</a>
                  <a href={GHC_SPECIALISE_REFERENCE} target="_blank" rel="noreferrer">GHC · Specialise.hs ↗</a>
                  <a href={JAVAC_ERASURE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · TransTypes.java ↗</a>
                  <a href={CPP_TEMPLATES_REFERENCE} target="_blank" rel="noreferrer">C++ · templates.tex ↗</a>
                  <p>{T('第 60 个实验于 2026-12-24 编写，来自同一天单页读取的原书第 37 讲后一半：子类型，不变、协变和逆变，上界，数组的协变，以及 Julia 按子类型关系分派。另核对源码与文档：rustc 开发指南的 variance.md（只看类型的定义，从字段算出每个类型参数的型变，反复算到不再变化）、OpenJDK 的 Types.java（javac 判断子类型的代码；数组按元素类型判断）与 bytecodeInterpreter.cpp（往对象数组里存一个引用时，先核对它是不是元素类型的子类，不是就抛出 ArrayStoreException）、Kotlin 的 generics.md（声明处型变与使用处型变）、.NET 的 covariance-and-contravariance.md（只有接口和委托的类型参数能标 out 和 in）、Dart 语言规范 dartLangSpec.tex（类型参数一律协变，往列表里添加时要在运行时核对）、TypeScript 的 Type Compatibility（写明了哪些地方是故意放宽的）、Julia 的 types.md（类型参数不变，Point{<:Real} 相当于协变）。javac、rustc、tsc、g++ 和 go 实际运行过；Kotlin、C#、Dart、Scala 和 Julia 只读了文档，没有运行。本页的方言、五种规则的划分和核对次数的数法是本项目的约定。')}</p>
                  <a href={RUSTC_VARIANCE_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc-dev-guide/variance.md ↗</a>
                  <a href={JAVAC_SUBTYPE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Types.java ↗</a>
                  <a href={JVM_AASTORE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · bytecodeInterpreter.cpp ↗</a>
                  <a href={KOTLIN_GENERICS_REFERENCE} target="_blank" rel="noreferrer">Kotlin · generics.md ↗</a>
                  <a href={DOTNET_VARIANCE_REFERENCE} target="_blank" rel="noreferrer">.NET · covariance-and-contravariance.md ↗</a>
                  <a href={DART_SPEC_REFERENCE} target="_blank" rel="noreferrer">Dart · dartLangSpec.tex ↗</a>
                  <a href={TYPESCRIPT_COMPAT_REFERENCE} target="_blank" rel="noreferrer">TypeScript · Type Compatibility.md ↗</a>
                  <a href={JULIA_TYPES_REFERENCE} target="_blank" rel="noreferrer">Julia · types.md ↗</a>
                  <p>{T('第 61 个实验于 2026-12-24 编写，来自同一天单页读取的原书第 12 讲：去除语法糖的四个阶段，foreach 循环怎样改写，字节码怎样从语法树生成，常数的大小怎样影响指令，以及 Java 编译器顺手做的几种优化。另核对源码：OpenJDK 的 Lower.java（遍历数组、遍历列表、装箱后的复合赋值和加一、断言怎样改写，哪些部分要先存进临时变量）、Gen.java 与 Items.java（一边走树一边写字节码，常数按大小挑指令，跳转先记下来等位置定了再填）、CompileStates.java（各阶段的次序）、缺陷 JDK-8204322、Rust 的 rustc_ast_lowering/expr.rs（for 改写成 loop 加 match），以及 C# 编译器的 LocalRewriter_ForEachStatement.cs 与 LocalRewriter_CompoundAssignmentOperator.cs。程序格式与 (let … in …) 的显示方式是本页的约定。')}</p>
                  <a href={JAVAC_LOWER_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Lower.java ↗</a>
                  <a href={JAVAC_GEN_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Gen.java ↗</a>
                  <a href={JAVAC_ITEMS_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Items.java ↗</a>
                  <a href={JAVAC_STATES_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · CompileStates.java ↗</a>
                  <a href={JAVAC_TWICE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · JDK-8204322 ↗</a>
                  <a href={RUST_LOWERING_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_ast_lowering/expr.rs ↗</a>
                  <a href={ROSLYN_FOREACH_REFERENCE} target="_blank" rel="noreferrer">C# · LocalRewriter_ForEachStatement.cs ↗</a>
                  <a href={ROSLYN_COMPOUND_REFERENCE} target="_blank" rel="noreferrer">C# · LocalRewriter_CompoundAssignmentOperator.cs ↗</a>
                  <p>{T('第 62 个实验于 2026-12-24 编写，来自同一天单页读取的原书第 36 讲：元编程的含义、Meta 的四个层次、按材料和按时机的两种分类，以及 Java、Python、Lisp、C++ 的做法。另核对源码与文档：GCC 的 libcpp/macro.cc 与 Clang 的 PPMacroExpansion.cpp（先展开实参，再替换，再扫描一遍；宏在自己里面不再展开）、Rust 的 rustc_span/hygiene.rs（局部变量按宏定义的地方找，其余按使用的地方找）、Julia 手册的 Metaprogramming 一章与 macroexpand.scm（给宏的局部变量改新名字，esc 可以放行）。程序格式、用编号显示宏的变量、五种做法的对照和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={GCC_MACRO_REFERENCE} target="_blank" rel="noreferrer">GCC · libcpp/macro.cc ↗</a>
                  <a href={CLANG_MACRO_REFERENCE} target="_blank" rel="noreferrer">Clang · PPMacroExpansion.cpp ↗</a>
                  <a href={RUST_HYGIENE_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_span/hygiene.rs ↗</a>
                  <a href={JULIA_MACRO_REFERENCE} target="_blank" rel="noreferrer">Julia · Metaprogramming ↗</a>
                  <a href={JULIA_EXPAND_REFERENCE} target="_blank" rel="noreferrer">Julia · macroexpand.scm ↗</a>
                  <p>{T('第 63 个实验于 2026-12-24 编写，来自同一天单页读取的原书第 21 讲：按推测生成的整数加法、标记指针、隐藏类与内联缓存。另核对 Node 22 所带的 V8 源码 ic.cc、map.cc、map.h、runtime-object.cc 和 stub-cache.h，并用 Node 22 的 --log-ic 与 %HaveSameMap 逐处对照。五种做法的对照、读内存的数法和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={V8_IC_REFERENCE} target="_blank" rel="noreferrer">V8 · ic.cc ↗</a>
                  <a href={V8_MAP_REFERENCE} target="_blank" rel="noreferrer">V8 · map.h ↗</a>
                  <a href={V8_PROPERTIES_REFERENCE} target="_blank" rel="noreferrer">V8 · Fast properties ↗</a>
                  <a href={V8_POINTER_REFERENCE} target="_blank" rel="noreferrer">V8 · Pointer compression ↗</a>
                  <a href={PYTHON_ADAPTIVE_REFERENCE} target="_blank" rel="noreferrer">Python · PEP 659 ↗</a>
                  <p>{T('第 64 个实验于 2026-12-24 编写，来自同一天单页读取的原书第 20 讲：查表认标识符、用完美哈希挑关键字、懒解析与预解析器。另核对原书推荐的两篇 V8 文章和 Node 22 所带的 V8 源码 preparser.cc、parser.cc、parser-base.h、scanner-inl.h、keywords.txt，并用 Node 22 的 --log-function-events 逐次对照。五种做法的对照、本页的哈希表和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={V8_SCANNER_REFERENCE} target="_blank" rel="noreferrer">V8 · Optimizing the scanner ↗</a>
                  <a href={V8_PREPARSER_REFERENCE} target="_blank" rel="noreferrer">V8 · Lazy parsing ↗</a>
                  <a href={V8_HINTS_REFERENCE} target="_blank" rel="noreferrer">V8 · Explicit compile hints ↗</a>
                  <a href={V8_PREPARSER_SOURCE} target="_blank" rel="noreferrer">V8 · preparser.cc ↗</a>
                  <a href={V8_KEYWORDS_SOURCE} target="_blank" rel="noreferrer">V8 · keywords.txt ↗</a>
                  <p>{T('第 65 个实验于 2026-12-24 编写，来自同一讲关于 Ignition 的部分：累加器、栈帧里的寄存器和 add 的字节码。另核对 V8 讲 Ignition、Sparkplug 和 Maglev 的三篇文章，以及 Node 22 所带的 V8 源码 bytecode-generator.cc、bytecode-register-optimizer.cc、bytecode-array-writer.cc、bytecodes.h、frame-constants.h，并用 Node 22 的 --print-bytecode 逐字节对照。另外两种机器、五种代码的对照和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={V8_IGNITION_REFERENCE} target="_blank" rel="noreferrer">V8 · Ignition ↗</a>
                  <a href={V8_SPARKPLUG_REFERENCE} target="_blank" rel="noreferrer">V8 · Sparkplug ↗</a>
                  <a href={V8_MAGLEV_REFERENCE} target="_blank" rel="noreferrer">V8 · Maglev ↗</a>
                  <a href={V8_BYTECODES_SOURCE} target="_blank" rel="noreferrer">V8 · bytecodes.h ↗</a>
                  <a href={V8_OPTIMIZER_SOURCE} target="_blank" rel="noreferrer">V8 · bytecode-register-optimizer.cc ↗</a>
                  <p>{T('第 66 个实验于 2026-12-24 编写，来自第 22 讲关于函数分派的部分：单一分派、多重分派和同名函数的多个方法。另核对 Julia 手册的 Methods 一章、开发者文档的 Functions 一章，以及 Julia 1.13.5 的源码 gf.c 和 subtype.c，并用官方的 Julia 1.13.5 逐段对照输出。另外四种规则、它们的对照和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={JULIA_METHODS_REFERENCE} target="_blank" rel="noreferrer">Julia · Methods ↗</a>
                  <a href={JULIA_FUNCTIONS_REFERENCE} target="_blank" rel="noreferrer">Julia · Functions (devdocs) ↗</a>
                  <a href={JULIA_DISPATCH_SOURCE} target="_blank" rel="noreferrer">Julia · gf.c ↗</a>
                  <a href={JULIA_SUBTYPE_SOURCE} target="_blank" rel="noreferrer">Julia · subtype.c ↗</a>
                  <p>{T('第 67 个实验于 2026-12-24 编写，来自第 22、23 讲关于按类型生成多个版本、类型推断、内联和内建函数的部分。另核对 Julia 开发者文档的 Inference 一章、手册的 Performance Tips，以及 Julia 1.13.5 的源码 abstractinterpretation.jl 和 inlining.jl，并用官方的 Julia 1.13.5 逐段对照输出和推断出的类型。另外几种做法、它们的对照和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={JULIA_INFERENCE_REFERENCE} target="_blank" rel="noreferrer">Julia · Inference (devdocs) ↗</a>
                  <a href={JULIA_PERFORMANCE_REFERENCE} target="_blank" rel="noreferrer">Julia · Performance Tips ↗</a>
                  <a href={JULIA_INFERENCE_SOURCE} target="_blank" rel="noreferrer">Julia · abstractinterpretation.jl ↗</a>
                  <a href={JULIA_INLINING_SOURCE} target="_blank" rel="noreferrer">Julia · inlining.jl ↗</a>
                  <p>{T('第 68 个实验于 2026-12-24 编写，来自第 14 讲。另核对 V8 的文章 Land ahoy: leaving the Sea of Nodes 和 Graal 23.1.2 的源码 SchedulePhase.java，并让真正的 Graal 给随机程序建图、排位置，逐个节点对照。另外几种做法、它们的对照和图形由本站编写，没有复制原书的图。')}</p>
                  <a href={SEA_CLICK_IR} target="_blank" rel="noreferrer">Click & Paleczny · A Simple Graph-Based Intermediate Representation ↗</a>
                  <a href={SEA_CLICK_GCM} target="_blank" rel="noreferrer">Click · Global Code Motion / Global Value Numbering ↗</a>
                  <a href={SEA_V8_REFERENCE} target="_blank" rel="noreferrer">V8 · Land ahoy: leaving the Sea of Nodes ↗</a>
                  <a href={SEA_GRAAL_SOURCE} target="_blank" rel="noreferrer">{T('Graal 23.1.2 · 源码包（SchedulePhase.java）')} ↗</a>
                  <p>{T('第 69 个实验于 2026-12-24 编写，来自第 33 讲。屏障怎样变成指令，核对的是 Graal 23.1.2 的源码；所有可能的结果和另一份按公理写的程序、模型检查工具 CBMC（x86）以及 JDK 21 的真线程对照过。原书列出的 JSR-133 手册和 Java 语言规范这次没有读到，只列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={MEMORY_GRAAL_SOURCE} target="_blank" rel="noreferrer">{T('Graal 23.1.2 · 源码包（MembarNode.java 等）')} ↗</a>
                  <a href={MEMORY_COOKBOOK} target="_blank" rel="noreferrer">Doug Lea · The JSR-133 Cookbook for Compiler Writers ↗</a>
                  <a href={MEMORY_JLS} target="_blank" rel="noreferrer">Java Language Specification 21 · Chapter 17, Threads and Locks ↗</a>
                  <p>{T('第 70 个实验于 2026-12-24 编写，来自第 35 讲。生成的指令交给真正的 Erlang/OTP 25.3 检查和执行过，随机程序的结果和它相同。四页 Erlang 文档只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={ACTORS_GUIDE} target="_blank" rel="noreferrer">Erlang System Documentation · Efficiency Guide, Processes ↗</a>
                  <a href={ACTORS_MESSAGES} target="_blank" rel="noreferrer">Erlang/OTP blog · A few notes on message passing ↗</a>
                  <a href={ACTORS_SIGNALS} target="_blank" rel="noreferrer">Erlang Reference Manual · Processes: links, monitors and signals ↗</a>
                  <a href={ACTORS_SUPERVISORS} target="_blank" rel="noreferrer">OTP Design Principles · Supervisor Behaviour ↗</a>
                  <p>{T('第 71 个实验于 2026-12-24 编写，来自第 38 讲。对象的布局和方法表与 g++ 13.3、clang 18 打印出来的相同，随机程序的结果也相同。三页文档只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={OBJECTS_ABI} target="_blank" rel="noreferrer">Itanium C++ ABI ↗</a>
                  <a href={OBJECTS_ITABLE} target="_blank" rel="noreferrer">OpenJDK Wiki · HotSpot, Interface Calls ↗</a>
                  <a href={OBJECTS_GO} target="_blank" rel="noreferrer">Russ Cox · Go Data Structures: Interfaces ↗</a>
                  <p>{T('第 72 个实验于 2026-12-24 编写，来自第 39 讲。随机程序打印的内容、trace 的先后和严格性分析的结论与 GHC 9.4.7 对照过。三篇论文只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={LAZYEVAL_STG} target="_blank" rel="noreferrer">Peyton Jones · Spineless Tagless G-machine (1992) ↗</a>
                  <a href={LAZYEVAL_DEMAND} target="_blank" rel="noreferrer">Sergey, Peyton Jones, Vytiniotis · Demand analysis in Haskell ↗</a>
                  <a href={LAZYEVAL_GC} target="_blank" rel="noreferrer">Marlow et al. · Parallel generational-copying GC ↗</a>
                  <p>{T('第 73 个实验于 2026-12-24 编写，来自第 25 讲和第 26 讲。随机查询的结果与 SQLite 3.54.1、PostgreSQL 16.15 和 MySQL 8.0.46 对照过，化简条件和编译的效果也在后两种数据库里试过。四篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={SQLQUERY_SELINGER} target="_blank" rel="noreferrer">Selinger et al. · Access path selection (1979) ↗</a>
                  <a href={SQLQUERY_NEUMANN} target="_blank" rel="noreferrer">Neumann · Efficiently compiling query plans (2011) ↗</a>
                  <a href={SQLQUERY_WHERE} target="_blank" rel="noreferrer">MySQL 8.0 · WHERE clause optimization ↗</a>
                  <a href={SQLQUERY_JIT} target="_blank" rel="noreferrer">PostgreSQL 16 · What is JIT compilation? ↗</a>
                  <p>{T('第 74 个实验于 2026-12-24 编写，来自第 40 讲。随机程序的字节码、输出和异常与 JDK 21 对照过，数组求和的例子也用 MLIR 18.1.3 降低过。四篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={LEVELS_MAPLE} target="_blank" rel="noreferrer">OpenArkCompiler · Maple IR Design ↗</a>
                  <a href={LEVELS_CHOW} target="_blank" rel="noreferrer">Chow · The increasing significance of intermediate representations in compilers (2013) ↗</a>
                  <a href={LEVELS_MLIR} target="_blank" rel="noreferrer">Lattner et al. · MLIR (2020) ↗</a>
                  <a href={LEVELS_RAMSEY} target="_blank" rel="noreferrer">Ramsey · Beyond Relooper (2022) ↗</a>
                  <p>{T('第 75 个实验于 2026-12-25 编写，来自第 17 讲。自动机、FIRST 集合和语法树与 Python 3.8.1 附带的 pgen2 对照过，动作记录与调试版的 python -d 对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={PGEN_PEP617} target="_blank" rel="noreferrer">PEP 617 · New PEG parser for CPython ↗</a>
                  <a href={PGEN_PEP339} target="_blank" rel="noreferrer">PEP 339 · Design of the CPython Compiler ↗</a>
                  <a href={PGEN_ASDL} target="_blank" rel="noreferrer">Wang et al. · The Zephyr Abstract Syntax Description Language (1997) ↗</a>
                  <p>{T('第 76 个实验于 2026-12-25 编写，来自第 18 讲。符号表的标记和代码对象的每个字段都与 Python 3.8.1 对照过，窥孔优化以前的字节码与关掉这一步的 CPython 3.8.2 对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={PYCOMPILE_PEP227} target="_blank" rel="noreferrer">PEP 227 · Statically Nested Scopes ↗</a>
                  <a href={PYCOMPILE_PEP3104} target="_blank" rel="noreferrer">PEP 3104 · Access to Names in Outer Scopes ↗</a>
                  <a href={PYCOMPILE_DIS} target="_blank" rel="noreferrer">Python 3.8 · dis — Disassembler for Python bytecode ↗</a>
                  <p>{T('第 77 个实验于 2026-12-25 编写，来自第 19 讲。输出、报错、执行的每条指令和引用计数都与 Python 3.8.1 对照过，找函数的顺序和函数的名字按 CPython 3.8.2 的 C 源代码核对。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={PYOBJECT_DATAMODEL} target="_blank" rel="noreferrer">Python 3.8 · Data model ↗</a>
                  <a href={PYOBJECT_TYPEOBJ} target="_blank" rel="noreferrer">Python 3.8 C API · Type Objects ↗</a>
                  <a href={PYOBJECT_PEP659} target="_blank" rel="noreferrer">PEP 659 · Specializing Adaptive Interpreter ↗</a>
                  <p>{T('第 78 个实验于 2026-12-25 编写，来自第 13 讲。编译策略的门槛和规则按 JDK 21 的 HotSpot 源代码核对，并与真的 JDK 21 打印的事件逐行对照过。三篇资料只看到检索摘要，列出供查阅。时间的单位由本站规定，图形由本站编写，没有复制原书的图。')}</p>
                  <a href={TIERED_MICROSOFT} target="_blank" rel="noreferrer">Microsoft for Java Developers · How Tiered Compilation works in OpenJDK ↗</a>
                  <a href={TIERED_SELF} target="_blank" rel="noreferrer">Hölzle & Ungar · A Third-Generation SELF Implementation ↗</a>
                  <a href={TIERED_OSR} target="_blank" rel="noreferrer">D’Elia & Demetrescu · On-Stack Replacement, Distilled ↗</a>
                  <p>{T('第 79 个实验于 2026-12-25 编写，来自第 10、11 讲。查找的次序和错误编号按 JDK 21 的 javac 源代码核对，并用随机程序逐个名字对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={SYMTAB_OVERVIEW} target="_blank" rel="noreferrer">OpenJDK · Compilation Overview (javac) ↗</a>
                  <a href={SYMTAB_JLS} target="_blank" rel="noreferrer">The Java Language Specification, SE 21 · Chapter 6. Names ↗</a>
                  <a href={SYMTAB_PROCESSOR} target="_blank" rel="noreferrer">Java SE 21 API · Interface Processor (javax.annotation.processing) ↗</a>
                  <p>{T('第 80 个实验于 2026-12-25 编写，从第 11 讲提到的异常分析讲起，后半部分原书没有。报错、字节码、异常表和执行结果用随机程序与 JDK 21 对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={EXCEPTIONS_JLS} target="_blank" rel="noreferrer">The Java Language Specification, SE 21 · Chapter 11. Exceptions ↗</a>
                  <a href={EXCEPTIONS_JVMS} target="_blank" rel="noreferrer">The Java Virtual Machine Specification, SE 21 · Chapter 3. Compiling for the JVM ↗</a>
                  <a href={EXCEPTIONS_ITANIUM} target="_blank" rel="noreferrer">C++ ABI for Itanium · Exception Handling ↗</a>
                  <p>{T('第 81 个实验于 2026-12-25 编写，从第 24 讲的重写规则讲起，也用到第 30 讲关于后端 DSL 的一段。生成的代码、每一步改写和函数的结果用随机规则与 Go 1.24.7 的编译器对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={REWRITE_SSA} target="_blank" rel="noreferrer">Go · Introduction to the Go compiler’s SSA backend ↗</a>
                  <a href={REWRITE_RULES} target="_blank" rel="noreferrer">Iskander Sharipov · SSA optimization rules description language ↗</a>
                  <a href={REWRITE_CROCUS} target="_blank" rel="noreferrer">Alexa VanHattum et al. · Lightweight, Modular Verification for WebAssembly-to-Native Instruction Selection (ASPLOS 2024) ↗</a>
                  <p>{T('第 82 个实验于 2026-12-26 编写，从第 28 讲的 Null 安全性讲起，跟踪检查的那部分原书没有展开。错误、警告和执行结果用随机程序与 Kotlin 2.5.0 对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={NULLSAFE_DOCS} target="_blank" rel="noreferrer">Kotlin documentation · Null safety ↗</a>
                  <a href={NULLSAFE_SPEC} target="_blank" rel="noreferrer">Kotlin language specification · Type inference and smart casts ↗</a>
                  <a href={NULLSAFE_HOARE} target="_blank" rel="noreferrer">Tony Hoare · Null References: The Billion Dollar Mistake (QCon London 2009) ↗</a>
                  <p>{T('第 83 个实验于 2026-12-26 编写，对应第 1 讲讲到的汇编、链接、加载，以及第 31 讲的 crt0.s 和三类库。机器码、布局、报错和执行结果用随机程序与 GNU as、GNU ld 和真的处理器对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={LINKING_LD} target="_blank" rel="noreferrer">GNU ld manual · Command line options ↗</a>
                  <a href={LINKING_LLD} target="_blank" rel="noreferrer">LLVM lld · Warn backrefs ↗</a>
                  <a href={LINKING_START} target="_blank" rel="noreferrer">Ian Wienand · Computer Science from the Bottom Up, Starting a process ↗</a>
                  <p>{T('第 84 个实验于 2026-12-26 编写，从第 9 讲小结里的一句话讲起。选路的规则和语法树用随机程序与 JDK 21 的 javac 对照过。三篇资料只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={LOOKAHEAD_LLSTAR} target="_blank" rel="noreferrer">Terence Parr, Kathleen Fisher · LL(*): The Foundation of the ANTLR Parser Generator (PLDI 2011) ↗</a>
                  <a href={LOOKAHEAD_JLS} target="_blank" rel="noreferrer">Java Language Specification SE 21 · Chapter 3, contextual keywords ↗</a>
                  <a href={LOOKAHEAD_MAIL} target="_blank" rel="noreferrer">OpenJDK lambda-dev, 2013 · Cast vs Boolean Expression ↗</a>
                  <p>{T('第 85 个实验于 2026-12-26 编写，从第 28 讲的“分号推断”讲起，这一讲的嵌套注释、Unicode 标识符、多行字符串、单例对象、数据类和“一切都是对象”写在笔记里。规则用随机程序与 go/parser、Kotlin 编译器和 acorn 对照过。三份规范只看到检索摘要，列出供查阅。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={LINEENDS_GO} target="_blank" rel="noreferrer">The Go Programming Language Specification · Semicolons ↗</a>
                  <a href={LINEENDS_ECMA} target="_blank" rel="noreferrer">ECMAScript Language Specification · Automatic Semicolon Insertion ↗</a>
                  <a href={LINEENDS_KOTLIN} target="_blank" rel="noreferrer">Kotlin language specification · Syntax and grammar ↗</a>
                  <p>{T('第 86 个实验于 2026-12-26 编写，来自第 30 讲的指令选择一节：书里的指令表、a[i] = b 的三种铺法、用 1、5、11 元凑 15 元的例子和 BURS 的三遍扫描。第 6 条指令只画在图里，没有补。最低代价和 ppci 的树匹配器用随机的指令表对照过。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={TILES_IBURG} target="_blank" rel="noreferrer">Fraser, Hanson & Proebsting · Engineering a Simple, Efficient Code Generator Generator (iburg) ↗</a>
                  <a href={TILES_DAG} target="_blank" rel="noreferrer">Koes & Goldstein · Near-Optimal Instruction Selection on DAGs (CGO 2008) ↗</a>
                  <a href={TILES_PPCI} target="_blank" rel="noreferrer">ppci documentation · Instruction selection ↗</a>
                  <p>{T('第 87 个实验于 2026-12-26 编写，来自第 34 讲的 Go 语言一节和同步、异步两种通讯的比较。调度的次序照 Go 1.24.7 的运行时源码写成，用一万个随机程序和真正的 Go 对照过；线程、goroutine 和虚拟线程的开销是在同一台机器上量的。图形由本站编写，没有复制原书的图。')}</p>
                  <a href={GOSCHED_DESIGN} target="_blank" rel="noreferrer">Dmitry Vyukov · Scalable Go Scheduler Design Doc (2012) ↗</a>
                  <a href={GOSCHED_PREEMPT} target="_blank" rel="noreferrer">Austin Clements · Proposal: Non-cooperative goroutine preemption ↗</a>
                  <a href={GOSCHED_STACKS} target="_blank" rel="noreferrer">Daniel Morsing · How Stacks are Handled in Go ↗</a>
                  <p>{T('第 88 个实验于 2026-12-26 编写，主题不在原书里，接着第 32 讲往下讲。跟踪移动、决定丢弃的规则照 rustc 1.97 写成，用 8710 个随机程序和它对照过；线性类型的规则来自 Rattle 仓库里的手册和 compiler/elaborate 的源码与测试。程序和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={OWNERSHIP_RATTLE} target="_blank" rel="noreferrer">Rattle · Guide (Anthropic, 2026) ↗</a>
                  <a href={OWNERSHIP_ELABORATION} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Drop elaboration ↗</a>
                  <a href={OWNERSHIP_RFC} target="_blank" rel="noreferrer">Rust RFC 320 · Non-zeroing dynamic drops ↗</a>
                  <p>{T('第 89 个实验于 2026-12-26 编写，主题不在原书里。NLL 与按路径的规则用随机程序和 rustc 1.101（稳定版，以及它的 -Zpolonius=next）对照过，十个预设还用 12 月 25 日的 nightly 编译过；31 个小函数的结论和 Rattle 的测试一致。按作用域的规则和 2018 年的 rustc 1.30.1 对照过。程序和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={BORROWCK_RATTLE} target="_blank" rel="noreferrer">Rattle · The borrow checker (Anthropic, 2026) ↗</a>
                  <a href={BORROWCK_NLL} target="_blank" rel="noreferrer">Rust RFC 2094 · Non-lexical lifetimes ↗</a>
                  <a href={BORROWCK_POLONIUS} target="_blank" rel="noreferrer">Rust Blog · Enabling the next iteration of the borrow checker on nightly (2026-08-04) ↗</a>
                  <p>{T('第 90 个实验于 2026-12-26 编写，主题接着原书第 12 讲的 TRANSPATTERNS。漏掉的值、轮不到的分支和运行结果用随机程序和 rustc 1.101 对照过，另外用一段独立的穷举程序核对；Rattle 的测试里能改写成这门小语言的例子，结论一致。程序和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={MATCHING_RATTLE} target="_blank" rel="noreferrer">Rattle · Choosing among patterns by nested switches (Anthropic, 2026) ↗</a>
                  <a href={MATCHING_RUSTC} target="_blank" rel="noreferrer">rustc · rustc_pattern_analysis, usefulness ↗</a>
                  <a href={MATCHING_TREES} target="_blank" rel="noreferrer">Luc Maranget · Compiling Pattern Matching to Good Decision Trees (2008) ↗</a>
                  <p>{T('第 91 个实验于 2026-12-26 编写，主题不在原书里，接着第 04 讲的语义分析。目标和结论用随机程序和 Z3 5.5 对照过，去掉契约以后的运行结果和 rustc 1.101 对照过；Rattle 的编译器和 AnTT 没有运行过。程序和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={CONTRACTS_RATTLE} target="_blank" rel="noreferrer">Rattle · A guide to Rattle, contracts and proofs (Anthropic, 2026) ↗</a>
                  <a href={CONTRACTS_DIJKSTRA} target="_blank" rel="noreferrer">E. W. Dijkstra · Guarded commands, non-determinacy and formal derivation of programs (1975) ↗</a>
                  <a href={CONTRACTS_OMEGA} target="_blank" rel="noreferrer">William Pugh · The Omega test (1992) ↗</a>
                  <p>{T('第 92 个实验于 2026-12-26 编写，主题不在原书里，挂在第 08 讲的代码生成下面。生成的代码用随机规则在真的 x86-64 处理器上运行过，每条规则的结论和 Z3 5.5 对照过；Rattle 的编译器、AnTT 和 exprc 没有运行过。规则、处理器模型和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={PROVEN_RATTLE} target="_blank" rel="noreferrer">Rattle · A verified compiler in Rattle (Anthropic, 2026) ↗</a>
                  <a href={PROVEN_MCCARTHY} target="_blank" rel="noreferrer">McCarthy, Painter · Correctness of a compiler for arithmetic expressions (1967) ↗</a>
                  <a href={PROVEN_LEROY} target="_blank" rel="noreferrer">Xavier Leroy · Formal verification of a realistic compiler (2009) ↗</a>
                  <a href={PROVEN_ALIVE} target="_blank" rel="noreferrer">Lopes et al. · Provably correct peephole optimizations with Alive (2015) ↗</a>
                  <a href={PROVEN_CROCUS} target="_blank" rel="noreferrer">VanHattum et al. · Lightweight, modular verification for WebAssembly-to-native instruction selection (2024) ↗</a>
                  <p>{T('第 93 个实验于 2026-12-27 编写，主题接着原书第 38 讲提到的 Trait。求解的步骤照 rustc 的办法重新写成，结果用随机程序和 rustc 1.101、1.103 nightly 对照过；Rattle 的规则来自它仓库里的文档，编译器没有运行过。程序、步骤和图形由本站编写，没有复制别人的代码。')}</p>
                  <a href={TRAITS_RESOLUTION} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Trait resolution ↗</a>
                  <a href={TRAITS_COHERENCE} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Coherence ↗</a>
                  <a href={TRAITS_NEXT} target="_blank" rel="noreferrer">Rust Blog · Enabling the next-generation trait solver on nightly (2026) ↗</a>
                  <a href={TRAITS_ORPHAN} target="_blank" rel="noreferrer">Rust RFC 2451 · Re-rebalancing coherence ↗</a>
                  <a href={TRAITS_CHALK} target="_blank" rel="noreferrer">The Chalk Book · Coherence ↗</a>
                  <a href={TRAITS_RATTLE} target="_blank" rel="noreferrer">Rattle · Named impls (Anthropic, 2026) ↗</a>
                  <p>{T('第 94 个实验于 2026-12-27 编写，补上原书第 21 讲里还没有做的两块。每一步的次序和节点名字照 Node 22 里的 V8，用随机函数逐步对照过它自己输出的图；31 位的 Smi 用 Chromium 对照。程序、步骤和图形由本站编写，没有复制 V8 的代码。')}</p>
                  <a href={TURBO_CSA} target="_blank" rel="noreferrer">V8 Blog · The CodeStubAssembler (2017) ↗</a>
                  <a href={TURBO_BUILTINS} target="_blank" rel="noreferrer">V8 docs · CodeStubAssembler and its successor ↗</a>
                  <a href={TURBO_LOWERING} target="_blank" rel="noreferrer">V8 source · simplified-lowering.cc ↗</a>
                  <a href={TURBO_POINTERS} target="_blank" rel="noreferrer">V8 Blog · Pointer Compression in V8 (2020) ↗</a>
                  <a href={TURBO_SEA} target="_blank" rel="noreferrer">V8 Blog · Leaving the Sea of Nodes (2025) ↗</a>
                </section>
              </div>
              <p className="figure-caption">
                {T('来源目录共记录 {#0} 个选读入口，具体章节可从各实验的“原理笔记”打开。', chapters.length)}
              </p>
            </>
          )}
        </main>
        <footer className="site-footer">
          <span>
            {T('编译手记')} <i> / </i> {T('理解，来自亲手运行。')}
          </span>
          <button onClick={() => navigate('sources')}>{T('来源与边界 ↗')}</button>
          <span>{T('浏览器内计算 · 笔记仅存本地')}</span>
        </footer>
      </div>
      <div className="toast" role="status" aria-live="polite">
        {notice}
      </div>
      {searchMounted && (
        <Suspense fallback={null}>
          <SearchDialog
            open={searchOpen}
            notes={notebook.notes}
            onClose={() => setSearchOpen(false)}
            onOpen={openTarget}
          />
        </Suspense>
      )}
    </div>
  );
}

function PageHeading({
  title,
  eyebrow,
  description,
  headingRef,
}: {
  title: string;
  eyebrow: string;
  description: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section className="page-heading">
      <div className="eyebrow">{eyebrow}</div>
      <h1 ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      <p>{description}</p>
    </section>
  );
}
function Home({
  navigate,
  headingRef,
  completed,
}: {
  navigate: (route: Route) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  completed: Stage[];
}) {
  const [brackets, setBrackets] = useState(false);
  const sample = brackets ? presets[1].code : presets[0].code;
  const preview = useMemo(() => compile(sample, defaultOptions), [sample]);
  return (
    <>
      <section className="home-hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="tiny-line" /> {T('BUILD AN UNDERSTANDING')}
          </div>
          <h1 ref={headingRef} tabIndex={-1}>
            {Tx('一段代码，{#0}如何变成{#1}', <br />, <span>{T('机器的语言。')}</span>)}
          </h1>
          <p>
            {Tx(
              '从字符到语法树，从中间代码到执行。{#0}把书里的抽象概念，变成手边可运行的实验。',
              <br />,
            )}
          </p>
          <div className="hero-actions">
            <button className="button primary" onClick={() => navigate('lex')}>
              {T('开始第一个实验')} <span>→</span>
            </button>
            <a href="#learning-path">{T('先看看学习路径 ↓')}</a>
          </div>
          <div className="hero-facts">
            <span>
              {Tx('{#0} 个动手实验', <b>{String(lessons.length).padStart(2, '0')}</b>)}
            </span>
            <i />
            <span>{T('自由修改 · 逐步验证')}</span>
          </div>
        </div>
        <div className="hero-demo">
          <div className="demo-top">
            <span>
              <i />
              <i />
              <i />
            </span>
            <code>experiment.mc</code>
            <small>{T('LIVE EXAMPLE')}</small>
          </div>
          <pre>
            <span className="syntax-keyword">int</span> result ={' '}
            <span className="syntax-number">{brackets ? '(2 + 3) * 4' : '2 + 3 * 4'}</span>;{'\n'}
            <span className="syntax-function">print</span>(result);
          </pre>
          <div className="demo-transform">
            <span>{T('源码')}</span>
            <div>
              ↓ <small>{T('编译与执行')}</small>
            </div>
            <span>{T('输出')}</span>
          </div>
          <div className="demo-result">
            <span>stdout</span>
            <strong key={String(brackets)}>{preview.execution?.output[0]}</strong>
            <small>{T('由这段程序实际计算')}</small>
          </div>
          <div className="demo-interaction">
            <button aria-pressed={brackets} onClick={() => setBrackets(!brackets)}>
              <span className={`toggle ${brackets ? 'on' : ''}`} />
              {T('给加法加一对括号')}
            </button>
            <span>{T('改一处，看变化 ↗')}</span>
          </div>
          <div className="demo-caption">{T('小小的括号，改变的是整棵语法树。')}</div>
        </div>
      </section>
      <section className="journey-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{T('THE BIG PICTURE')}</div>
            <h2>{T('先看清，这段旅程。')}</h2>
          </div>
          <p>{T('先沿六个编译环节跑通一段程序，再按主题深入：从词法规则到 DFA 最小化、从文法到分析表，或从控制流到数据流、支配关系与 SSA。')}</p>
        </div>
        <div className="journey">
          {lessons
            .filter((item) => kindOf(item.id) === 'program' && !['cfg', 'dataflow', 'dominance', 'ssa', 'ssaopt', 'outssa', 'regalloc', 'schedule', 'cse', 'loopopt', 'pre', 'lcm', 'ivelim', 'reassoc', 'irforms', 'pdg', 'flowopt', 'machines', 'codegen'].includes(item.id))
            .map((item, index) => (
              <button key={item.id} onClick={() => navigate(item.id)}>
                <span className={`journey-icon ${item.color}`}>{item.icon}</span>
                <strong>{item.title}</strong>
                <small>
                  {
                    [
                      T('字符 → Token'),
                      T('Token → AST'),
                      T('AST → 语义信息'),
                      T('AST → 三地址代码'),
                      T('IR → 更简洁的 IR'),
                      T('字节码 → 输出'),
                    ][index]
                  }
                </small>
                {index < 5 && <i>→</i>}
              </button>
            ))}
        </div>
        <p className="journey-caption">
          <span>↳</span>{' '}
          {T('前端理解代码的结构与含义，中端改写表示，虚拟机负责执行。这里用一门小语言把它们连起来。')}
        </p>
      </section>
      <section id="learning-path" className="learning-path">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{T('LEARN BY DOING')}</div>
            <h2>{T('每一站，回答一个问题。')}</h2>
          </div>
          <span className="section-count">
            {T('{#0} / {#1} 已复习', completed.length, lessons.length)}
          </span>
        </div>
        <LearningRoutes onNavigate={navigate} completed={completed} />
        <div className="lesson-grid">
          {lessons.map((item) => (
            <button className="lesson-card" key={item.id} onClick={() => navigate(item.id)}>
              <div className="card-top">
                <span className={`lesson-icon ${item.color}`}>{item.icon}</span>
                <span>
                  {T('第 {#0} 讲 · {#1} 分钟', item.chapter, item.minutes)}
                </span>
                <b>{completed.includes(item.id) ? '✓' : item.number}</b>
              </div>
              <h3>
                {item.title}
                {LOCALE !== 'en' && <span>{item.english}</span>}
              </h3>
              <p>{item.question}</p>
              <div className="card-bottom">
                <span>
                  {item.id === 'lex'
                    ? T('状态机 / 最长匹配')
                    : item.id === 'parse'
                      ? T('递归下降 / 优先级')
                      : item.id === 'semantic'
                        ? T('作用域 / 类型检查')
                        : item.id === 'ir'
                          ? T('后序遍历 / 临时变量')
                          : item.id === 'optimize'
                            ? T('常量传播 / 语义等价')
                            : item.id === 'lr'
                              ? T('移进 / 规约 / SLR 表')
                              : item.id === 'grammar'
                              ? T('FIRST / FOLLOW / LL(1) 表')
                              : item.id === 'minimize'
                              ? T('分割细化 / 区分后缀 / 扫描对照')
                              : item.id === 'automata'
                              ? T('NFA / 子集构造 / 最长匹配')
                              : item.id === 'cse'
                              ? T('可用表达式 / 复用 / 循环外提')
                              : item.id === 'loopopt'
                              ? T('归纳变量 / 强度削减 / 循环倒置')
                              : item.id === 'pre'
                              ? T('补算 / 关键边 / 全局值编号')
                              : item.id === 'lcm'
                              ? T('预期表达式 / 代码提升 / 最早放置 / 可推迟')
                              : item.id === 'ivelim'
                              ? T('测试替换 / 出口值 / 积极的无用代码删除')
                              : item.id === 'reassoc'
                              ? T('等级 / 区间分析 / 配对 / 提公因数')
                              : item.id === 'irforms'
                              ? T('HIR / MIR / LIR / 三元式 / DAG')
                              : item.id === 'pdg'
                              ? T('后支配 / 控制依赖 / 程序切片')
                              : item.id === 'flowopt'
                              ? T('反分支 / 循环简化 / 循环展开 / 拉直')
                              : item.id === 'machines'
                              ? T('后序遍历 / 操作数栈 / 寄存器 / 分派次数')
                              : item.id === 'activation'
                              ? T('代码区 / 静态数据区 / 控制链接 / 访问链接 / 显示表')
                              : item.id === 'escape'
                              ? T('连接图 / 逃逸状态 / 栈上分配 / 标量替换 / 部分逃逸')
                              : item.id === 'gengc'
                              ? T('新生代 / 晋升 / 记忆集 / 增量标记 / 写屏障')
                              : item.id === 'lalr'
                              ? T('向前看 / 规范 LR(1) / 合并状态 / 报错前的规约')
                              : item.id === 'speculate'
                              ? T('剖析 / 守卫 / 帧状态 / 逆优化 / 重新编译')
                              : item.id === 'vectorize'
                              ? T('依赖距离 / 调换顺序 / 归约 / 别名 / 收尾循环')
                              : item.id === 'bounds'
                              ? T('下界与上界 / 差分约束 / 证明链 / 拆分循环 / 同一轮报错')
                              : item.id === 'backtrack'
                              ? T('完整回溯 / 有序选择 / 白读的 Token / 提取左公因子 / 最远失败位置')
                              : item.id === 'closure'
                              ? T('引用消解 / 自由变量 / 按值捕获 / 装箱 / 拆掉的栈帧')
                              : item.id === 'flowcheck'
                              ? T('能否正常完成 / 执行不到的语句 / 缺少 return / 确定赋值 / 和运行对照')
                              : item.id === 'refcount'
                              ? T('朴素插入 / 成对消去 / 借用 / 转交 / 加锁')
                              : item.id === 'safepoint'
                              ? T('派生指针 / 安全点 / 栈图 / 轮询 / 随时停下')
                              : item.id === 'devirt'
                              ? T('方法表 / 类层次分析 / 类型统计 / 多态内联')
                              : item.id === 'alias'
                              ? T('指向集合 / 合并式 / 包含式 / 流敏感 / 省掉读写')
                              : item.id === 'burs'
                              ? T('树覆盖 / 最大吞进 / 动态规划 / BURS / x86 与 ARM')
                              : item.id === 'concurrent'
                              ? T('三色不变式 / 插入屏障 / 删除屏障 / 混合屏障 / 浮动垃圾')
                              : item.id === 'locks'
                              ? T('监视器 / 锁消除 / 形参与调用者 / 重入 / 锁粗化')
                              : item.id === 'turbofan'
                              ? T('每个运算看到过什么 / 节点图一层层怎样换 / 条件分出哪些基本块 / 循环头每一轮选了什么，第一轮为什么搬到前面 / 读写属性以前怎样查隐藏类 / 添加属性时换成哪个隐藏类，值放在哪里 / 写指针时要不要告诉垃圾回收器 / 每个值怎样存、要检查什么 / 展开以后有哪些机器操作 / 内置函数怎样写成 / 什么时候逆优化，从哪里接着算 / 再编译一次有什么不同')
                              : item.id === 'traits'
                              ? T('每个目标有哪些候选，为什么选这一条 / 证明树长成什么样 / 还不知道的类型怎样一个个定下来 / 哪两条 impl 会撞上 / 最后运行的是哪一份代码')
                              : item.id === 'proven'
                              ? T('每条规则是不是证明了 / 用不知道的数走一遍，寄存器和栈里是什么 / 哪个承诺没有守住 / 一个真的会算错的表达式和它的机器码 / 试一千次和证明一次的对比')
                              : item.id === 'contracts'
                              ? T('每个运算、下标和调用要证明什么 / 从目标倒着走回函数开头 / 证明用到了哪些已知，或者一个反例 / 反例代进去运行的结果 / 调试版、发布版和证明以后各做几次检查')
                              : item.id === 'matching'
                              ? T('哪些值没有分支接 / 哪些分支轮不到 / 分支表怎样一列一列地拆 / 两种次序的决策树和判断次数 / 每个值走到哪个分支')
                              : item.id === 'borrowck'
                              ? T('每个借用在三种规则下活到哪一行 / 每一步谁拿着哪些借用 / 哪一行冲突、为什么 / 哪些借用要沿着路再查一遍')
                              : item.id === 'ownership'
                              ? T('每一行后面补上的 drop / 每个变量是有值、移走了还是说不准 / 哪些丢弃要看标志 / Rust 和 Rattle 各接受不接受')
                              : item.id === 'gosched'
                              ? T('每个 P 正在运行谁、队列里有谁 / 通道的缓冲和等待名单 / 每个 goroutine 的时间图 / 三种办法的时间和线程数')
                              : item.id === 'tiles'
                              ? T('三种办法各铺了哪些指令 / 每个节点的最低代价 / 写出的指令和执行结果 / 铺法的种数')
                              : item.id === 'lineends'
                              ? T('每处换行的决定和理由 / 三种语言各自读出的语句 / 没有用到的值 / 三种规则对照')
                              : item.id === 'lookahead'
                              ? T('Token / 每个决定看过的 Token / 逐个排除的读法 / 语法树 / 往后看的次数和距离')
                              : item.id === 'linking'
                              ? T('机器码 / 重定位表和符号表 / 找齐名字的过程 / 每一段的地址 / 进程的内存、栈和寄存器 / 输出和退出码')
                              : item.id === 'nullsafe'
                              ? T('带可空标记的类型 / 每一步知道了什么 / 错误和警告 / 每一处要不要检查 / 执行结果')
                              : item.id === 'rewrite'
                              ? T('生成的 Go 代码 / SSA 的每一步改写 / 换成机器的操作码 / 每条规则的反例')
                              : item.id === 'exceptions'
                              ? T('受检异常的检查 / 字节码和异常表 / 虚拟机逐层查表 / 三种做法的对照')
                              : item.id === 'symtab'
                              ? T('每一步的符号表 / 查找的路线 / 类型错误 / 三种做法的对照')
                              : item.id === 'tiered'
                              ? T('时间线 / 计数器和队列 / 每一级的代码 / 五种做法的对照')
                              : item.id === 'pyobject'
                              ? T('操作数栈 / 找函数的过程 / 引用计数 / 对象的内存布局')
                              : item.id === 'pycompile'
                              ? T('两遍符号表 / 基本块和指令 / 字节码 / 窥孔优化')
                              : item.id === 'pgen'
                              ? T('规则变成自动机 / FIRST 集合 / DFA 的栈 / 两种树')
                              : item.id === 'levels'
                              ? T('四个层次 / 从字节码来 / 恢复结构 / 高层与低层优化')
                              : item.id === 'sqlquery'
                              ? T('数据字典 / 化简条件 / 次序与索引 / 迭代器 / 编译成循环')
                              : item.id === 'lazyeval'
                              ? T('换名调用 / 按需调用 / 挂起 / 严格性分析 / 不变性 / 写回与写屏障')
                              : item.id === 'objects'
                              ? T('字段偏移 / 多重继承 / 虚表指针 / 调整块 / 接口表 / 胖指针')
                              : item.id === 'actors'
                              ? T('Actor 模型 / 信箱 / 选择性接收 / 运行队列 / 抢占 / 私有堆')
                              : item.id === 'memmodel'
                              ? T('原子性 / 可见性 / 比较并交换 / 写缓冲 / 内存屏障 / 数据竞争')
                              : item.id === 'seanodes'
                              ? T('节点之海 / 浮动节点 / 固定节点 / 内存边 / 规范化 / 全局代码移动')
                              : item.id === 'specialize'
                              ? T('方法特化 / 抽象解释 / 联合类型 / 内建函数 / 类型稳定')
                              : item.id === 'dispatch'
                              ? T('重载 / 单一分派 / 多重分派 / 最具体的方法 / 分派缓存')
                              : item.id === 'ignition'
                              ? T('累加器 / 栈帧里的寄存器 / 等价集 / 反馈向量 / 基线编译器')
                              : item.id === 'lazy'
                              ? T('查表 / 完美哈希 / 预解析 / 先期错误 / 立即调用')
                              : item.id === 'shapes'
                              ? T('隐藏类 / 转换树 / 内联缓存 / 类型反馈 / 标记值')
                              : item.id === 'macro'
                              ? T('宏展开 / 卫生宏 / 编译时求值 / eval / 元模型')
                              : item.id === 'desugar'
                              ? T('foreach / 复合赋值 / 装箱与拆箱 / 断言 / 字节码')
                              : item.id === 'variance'
                              ? T('子类型 / 不变 / 协变 / 逆变 / 写入核对')
                              : item.id === 'generics'
                              ? T('单态化 / 布局 / 字典 / 类型擦除 / 装箱')
                              : item.id === 'coroutine'
                              ? T('挂起点 / 协程帧 / 状态机 / 跨过 yield 的变量 / await')
                              : item.id === 'precedence'
                              ? T('加括号的办法 / 绑定力 / 两个栈 / %left 与 %right / 不可结合')
                              : item.id === 'memssa'
                              ? T('MemoryDef / MemoryUse / MemoryPhi / 改写点 / 往回走')
                              : item.id === 'recovery'
                              ? T('恐慌模式 / 同步集合 / 连锁错误 / 删掉或补上一个 Token / error 记号')
                              : item.id === 'slp'
                              ? T('种子 / 同构 / 拼起来与取出来 / 代价模型 / 调换操作数')
                              : item.id === 'typeinfer'
                              ? T('类型变量 / 合一 / 出现检查 / 泛化与实例化 / 和运行对照')
                              : item.id === 'gc'
                              ? T('三色标记 / 引用计数 / 碎片')
                              : item.id === 'schedule'
                              ? T('依赖图 / 列表调度 / 窥孔窗口')
                              : item.id === 'regalloc'
                              ? T('干涉图 / 线性扫描 / 溢出到栈')
                              : item.id === 'codegen'
                              ? T('树覆盖 / 预着色 / x86-64 执行')
                              : item.id === 'interproc'
                              ? T('调用图 / 效果摘要 / 常量传播 / 内联')
                              : item.id === 'tailcall'
                              ? T('尾递归消除 / 尾调用跳转 / red zone')
                              : item.id === 'attribute'
                              ? T('综合 / 继承属性 / 依赖图 / SDT')
                              : item.id === 'contextfree'
                              ? T('EBNF / 推导 / 正则文法 / 歧义')
                              : item.id === 'functions'
                              ? T('CALL / RETURN / 独立栈帧 / 递归')
                              : item.id === 'outssa'
                              ? T('边复制 / 关键边拆分 / 原 VM 执行')
                              : item.id === 'ssa'
                              ? T('φ 裁剪 / 版本重命名 / 行为核对')
                              : item.id === 'ssaopt'
                              ? T('稀疏传播 / 死代码 / 复制合并')
                              : item.id === 'dominance'
                              ? T('支配树 / 自然循环 / φ 候选')
                              : item.id === 'dataflow'
                                ? T('IN / OUT / 不动点 / 活跃性')
                                : item.id === 'cfg'
                                  ? T('基本块 / 分支 / 循环回边')
                                  : T('操作数栈 / 程序状态')}
                </span>
                <b>→</b>
              </div>
            </button>
          ))}
        </div>
      </section>
      <section className="assembly-teaser">
        <div>
          <div className="eyebrow">{T('OPTIONAL APPENDIX / 按需阅读')}</div>
          <h2>{T('读到汇编时，先查清它在做什么。')}</h2>
          <p>
            {T('随书查阅第 08、16 讲中的指令、语法差异与编译器写法，保留交互对照。寄存器、8086 与 x86 的系统入门适合独立专题。')}
          </p>
        </div>
        <button className="button secondary" onClick={() => navigate('assembly')}>
          {T('打开汇编附录 ↗')}
        </button>
      </section>
      <section className="study-method">
        <span className="method-mark">✳</span>
        <div>
          <h2>{T('读懂之后，再亲手讲一遍。')}</h2>
          <p>{T('先预测，改输入，单步核对。最后合上说明，用自己的话解释发生了什么。')}</p>
        </div>
        <button className="button secondary" onClick={() => navigate('notes')}>
          {T('打开我的笔记')} <Arrow />
        </button>
      </section>
    </>
  );
}
/** Terms earlier labs explain that this reading leans on, and the ones it explains itself. */
function Recap({ lesson, onRecall }: { lesson: Lesson; onRecall: (entry: GlossaryEntry) => void }) {
  const recap = recaps[lesson.id];
  const own = newTerms[lesson.id];
  // English pages show the standard English name, as the glossary does.
  const name = (entry: GlossaryEntry) => (LOCALE === 'en' ? entry.english : entry.term);
  return (
    <section className="reading-recap" id={readingAnchor.recap} tabIndex={-1} aria-labelledby="reading-recap-title">
      <h3 id="reading-recap-title">{T('开始之前')}</h3>
      {recap.length ? (
        <>
          <p>{T('这一站会直接用到下面几个前面讲过的词。忘了也没关系：每个词后面都标着讲它的那一步，点一下就能回去重读。')}</p>
          <dl>
            {recap.map((entry, index) => {
              const home = lessons.find((item) => item.id === entry.lab)!;
              return (
                <div key={entry.english}>
                  <dt id={`reading-recap-term-${index}`}>
                    {name(entry)}
                    {LOCALE !== 'en' && entry.english !== entry.term && <small lang="en">{entry.english}</small>}
                  </dt>
                  <dd>{entry.definition}</dd>
                  <dd className="recap-link">
                    <button
                      className="text-button"
                      aria-describedby={`reading-recap-term-${index}`}
                      onClick={() => onRecall(entry)}
                    >
                      {T('{#0} · 第 {#1} 步', T('实验 {#0}', home.number), entry.step)} →
                    </button>
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      ) : (
        <p>{T('这是第一站，不需要任何基础，也不需要读过原书。')}</p>
      )}
      <p className="recap-new">
        {T('这一站会新讲 {#0} 个词：{#1}。读到时会当场解释，读完都能在术语表里查到。', own.length, own.map(name).join(T('、')))}
      </p>
    </section>
  );
}

function Reading({
  lesson,
  navigate,
  onRecall,
  back,
  onBack,
}: {
  lesson: Lesson;
  navigate: (stage: Stage) => void;
  onRecall: (entry: GlossaryEntry) => void;
  /** Present when a recap in another lab sent the reader to one of this lab's steps. */
  back?: RecapReturn;
  onBack: (from: Stage) => void;
}) {
  const from = back && lessons.find((item) => item.id === back.from);
  return (
    <article className="reading-page">
      <div className="reading-lead">
        <span className={`lesson-icon ${lesson.color}`}>{lesson.icon}</span>
        <div>
          {LOCALE !== 'en' && <small>{lesson.english}</small>}
          <h2>
            {lesson.walkthrough
              ? T('{#0}，一步一步读懂', lesson.title)
              : T('{#0}，需要记住的三件事', lesson.title)}
          </h2>
        </div>
      </div>
      <Recap lesson={lesson} onRecall={onRecall} />
      {lesson.walkthrough && (
        <section className="walkthrough" aria-label={T('一步一步读懂')}>
          <p className="walkthrough-lead">
            {lesson.walkthroughLead ??
              T('从你已经做过的实验出发，每一步只多走一点。读完再看下面的小结。')}
          </p>
          <ol>
            {lesson.walkthrough.map((item, index) => (
              <li key={item.title} id={readingAnchor.step(index)} tabIndex={-1}>
                <h4>{item.title}</h4>
                <p>{item.body}</p>
                {item.example && (
                  <CodeBlock
                    code={item.example}
                    language={item.exampleLanguage || (lesson.id === 'automata' ? 'regex' : 'grammar')}
                    title={T('示例')}
                  />
                )}
                {from && back.index === index && (
                  <p className="recap-return">
                    <button className="text-button" onClick={() => onBack(from.id)}>
                      {T('← 读完了，回到实验 {#0}「{#1}」', from.number, from.title)}
                    </button>
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {lesson.walkthrough && <h3 className="walkthrough-summary">{T('小结：需要记住的几件事')}</h3>}
      {lesson.note.map((note, index) => (
        <section key={note.title} id={readingAnchor.note(index)} tabIndex={-1}>
          <div className="reading-number">0{index + 1}</div>
          <h3>{note.title}</h3>
          <p>{note.body}</p>
        </section>
      ))}
      <aside className="misconception" id={readingAnchor.misconception} tabIndex={-1}>
        <strong>{T('一个容易混淆的地方')}</strong>
        <p>{lesson.misconception}</p>
      </aside>
      <section id={readingAnchor.limit} tabIndex={-1}>
        <h3>{T('这个实验的边界')}</h3>
        <p>{lesson.limit}</p>
      </section>
      <LessonConnections stage={lesson.id} onNavigate={navigate} />
      <div className="reading-source">
        <span>{T('对应原书 / 第 {#0} 讲', lesson.chapter)}</span>
        <a href={chapterUrl(lesson.chapter)} target="_blank" rel="noreferrer">
          {chapters.find((c) => c.number === lesson.chapter)!.title} ↗
        </a>
        <small>
          {T(
            '来源核对：{#0} · 本页说明与图形独立编写',
            lesson.id === 'coroutine' || lesson.id === 'generics' || lesson.id === 'variance' || lesson.id === 'desugar' || lesson.id === 'macro' || lesson.id === 'shapes' || lesson.id === 'lazy' || lesson.id === 'ignition' || lesson.id === 'dispatch' || lesson.id === 'specialize' || lesson.id === 'seanodes' || lesson.id === 'memmodel' || lesson.id === 'actors' || lesson.id === 'objects' || lesson.id === 'lazyeval' || lesson.id === 'sqlquery' || lesson.id === 'levels' || lesson.id === 'pgen' || lesson.id === 'pycompile' || lesson.id === 'pyobject' || lesson.id === 'tiered' || lesson.id === 'symtab' || lesson.id === 'exceptions' || lesson.id === 'rewrite' || lesson.id === 'nullsafe' || lesson.id === 'linking' || lesson.id === 'lookahead' || lesson.id === 'lineends' || lesson.id === 'tiles' || lesson.id === 'gosched' || lesson.id === 'ownership' || lesson.id === 'borrowck' || lesson.id === 'matching' || lesson.id === 'contracts' || lesson.id === 'proven' || lesson.id === 'traits' || lesson.id === 'turbofan'
              ? '2026-12-24'
              : lesson.id === 'devirt' || lesson.id === 'alias' || lesson.id === 'memssa' || lesson.id === 'burs'
              ? '2026-12-15'
              : lesson.id === 'flowcheck' || lesson.id === 'refcount' || lesson.id === 'safepoint'
              ? '2026-12-14'
              : lesson.id === 'vectorize' || lesson.id === 'slp' || lesson.id === 'bounds' || lesson.id === 'backtrack' || lesson.id === 'closure' || lesson.id === 'typeinfer'
              ? '2026-12-13'
              : lesson.id === 'gengc' || lesson.id === 'lalr' || lesson.id === 'recovery' || lesson.id === 'speculate' || lesson.id === 'concurrent'
              ? '2026-12-12'
              : lesson.id === 'escape' || lesson.id === 'locks'
              ? '2026-12-11'
              : lesson.id === 'activation'
              ? '2026-12-10'
              : lesson.id === 'flowopt' || lesson.id === 'tailcall' || lesson.id === 'machines'
              ? '2026-12-09'
              : lesson.id === 'pre' || lesson.id === 'lcm' || lesson.id === 'contextfree' || lesson.id === 'irforms' || lesson.id === 'pdg'
              ? '2026-12-08'
              : lesson.id === 'attribute' || lesson.id === 'loopopt' || lesson.id === 'ivelim' || lesson.id === 'reassoc'
              ? '2026-12-07'
              : ['automata', 'grammar', 'lr', 'minimize', 'precedence'].includes(lesson.id)
                ? '2026-11-18'
                : '2026-11-16',
          )}
        </small>
        {lesson.id === 'grammar' && (
          <a href={LEFT_RECURSION_REFERENCE} target="_blank" rel="noreferrer">
            {T('原书参考资料：Wikipedia · 左递归及其消除 ↗')}
          </a>
        )}
        {lesson.id === 'automata' && (
          <>
            <small>{T('子集构造：原书推荐龙书第 2 版 3.7.1 节（纸质书，未在线核对）')}</small>
            <a href={REGEX_REFERENCE} target="_blank" rel="noreferrer">
              {T('概念核对：Russ Cox · Thompson NFA、回溯与 DFA ↗')}
            </a>
          </>
        )}
        {lesson.id === 'dataflow' && (
          <>
            <a href={DATAFLOW_REFERENCE} target="_blank" rel="noreferrer">
              {T('概念核对：Cornell CS 4120 · 数据流与活跃变量 ↗')}
            </a>
            <a href={CONSTANT_PROPAGATION_REFERENCE} target="_blank" rel="noreferrer">
              {T('延伸：LLVM 条件常量传播（本项目未使用稀疏 SSA） ↗')}
            </a>
          </>
        )}
        {lesson.id === 'cfg' && (
          <a href={CONTROL_FLOW_REFERENCE} target="_blank" rel="noreferrer">
            {T('概念核对：LLVM 官方教程 · 控制流、基本块与跳转 ↗')}
          </a>
        )}
        {lesson.id === 'dominance' && (
          <>
            <small>{T('补充概念核对：2026-11-17 · 原始结构图上的静态分析')}</small>
            <a href={DOMINANCE_REFERENCE} target="_blank" rel="noreferrer">
              {T('Cornell CS 4120 · 支配关系、支配边界与 SSA ↗')}
            </a>
            <a href={LOOP_REFERENCE} target="_blank" rel="noreferrer">
              {T('LLVM · 自然循环与循环术语 ↗')}
            </a>
          </>
        )}
        {lesson.id === 'ssa' && (
          <>
            <small>{T('补充概念核对：2026-11-21 · 标量 SSA 与 φ 的前驱边语义')}</small>
            <a href={SSA_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell CS 4120 · SSA 构造、支配边界与活跃性 ↗')}</a>
            <a href={PHI_REFERENCE} target="_blank" rel="noreferrer">{T('LLVM Language Reference · φ 输入与前驱边 ↗')}</a>
          </>
        )}
        {lesson.id === 'minimize' && (
          <>
            <small>{T('补充概念核对：2026-11-21 · 输出规则、状态等价与区分后缀')}</small>
            <a href={MINIMIZATION_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell CS 4120 · DFA 最小化与词法动作 ↗')}</a>
          </>
        )}
        {lesson.id === 'outssa' && (
          <>
            <small>{T('补充概念核对：2026-11-21 · φ 消除、关键边与并行复制')}</small>
            <a href={OUT_SSA_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 6120 · Converting from SSA ↗</a>
            <a href={SSA_DECONSTRUCTION_REFERENCE} target="_blank" rel="noreferrer">CMU 15-411 · SSA Deconstruction ↗</a>
          </>
        )}
        {lesson.id === 'attribute' && (
          <small>{T('概念来源：2026-12-07 通过缓存脚本单页重读原书第 04 讲的属性计算一节（S 属性与 I 属性、带标注的 AST、value 的属性文法、语法制导翻译）。S / L 属性文法、属性依赖图与拓扑排序按龙书第 2 版第 5 章的通行定义实现，未另找外部资料核对；三种计算顺序的对照是本项目的教学设计。')}</small>
        )}
        {lesson.id === 'interproc' && (
          <>
            <small>{T('概念来源：2026-11-26 通过缓存脚本单页读取原书第 15 讲的内联一节（展开方法体、热点且不太大、内联带来跨过程优化、atLeastTen 示例）；补充核对 Cornell CS 6120 跨过程分析课与 LLVM IPSCCP。效果摘要的分类与迭代轮数是本项目的教学约定。')}</small>
            <a href={INTERPROC_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 6120 · Interprocedural Analysis ↗</a>
            <a href={IPSCCP_REFERENCE} target="_blank" rel="noreferrer">{T('LLVM · Interprocedural SCCP（IPO/SCCP.cpp）↗')}</a>
          </>
        )}
        {lesson.id === 'codegen' && (
          <>
            <small>{T('概念来源：2026-11-26 通过缓存脚本单页重读原书第 08 讲的指令选择一节；补充核对瓦片与最大吞进、System V AMD64 调用约定与 x86 指令手册。目标语义与运行时函数是本项目的教学约定。')}</small>
            <a href={TILING_REFERENCE} target="_blank" rel="noreferrer">{T('Cornell CS 4120 · Instruction Selection（Tiles）↗')}</a>
            <a href={SYSV_ABI_REFERENCE} target="_blank" rel="noreferrer">x86-64 psABI · System V AMD64 ↗</a>
            <a href={INTEL_SDM_REFERENCE} target="_blank" rel="noreferrer">Intel SDM ↗</a>
          </>
        )}
        {lesson.id === 'ssaopt' && (
          <>
            <small>{T('补充概念核对：2026-11-26 · 稀疏条件常量传播（SCCP）、稀疏死代码删除与干涉图保护的复制合并')}</small>
            <a href={SCCP_REFERENCE} target="_blank" rel="noreferrer">LLVM · Sparse Conditional Constant Propagation ↗</a>
            <a href={SSA_OPT_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 6120 · SSA Optimization &amp; Deconstruction ↗</a>
            <a href={LOST_COPY_REFERENCE} target="_blank" rel="noreferrer">{T('Briggs et al. · Practical Improvements to the Construction and Destruction of SSA Form（SPE 1998）↗')}</a>
          </>
        )}
        {lesson.id === 'regalloc' && (
          <>
            <small>{T('补充概念核对：2026-11-22 · 干涉图、Kempe 简化与乐观着色、线性扫描、溢出重写')}</small>
            <a href={REGALLOC_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 4120 · Register Allocation ↗</a>
          </>
        )}
        {lesson.id === 'cse' && (
          <small>{T('概念来源：2026-11-22 通过缓存脚本单页重读原书第 07 讲（公共子表达式消除、值编号、可用表达式分析、循环不变代码外提）；异常安全的外提条件是本项目的约定。')}</small>
        )}
        {lesson.id === 'loopopt' && (
          <small>{T('概念来源：2026-12-07 通过缓存脚本单页重读原书第 07 讲的循环优化部分（归纳变量与强度折减、j = 2 * i 示例、循环反转）。基本归纳变量的判定、取值区间的不越界证明和只在条件以一次比较结束时倒置，是本项目为保持输出与错误一致而定的约定，未另找外部资料核对。')}</small>
        )}
        {lesson.id === 'contextfree' && (
          <small>{T('概念来源：2026-12-08 从本地缓存重读原书第 03 讲的上下文无关文法一节（EBNF 与产生式、文法的四个组成部分、正则文法是上下文无关文法的子集、为什么叫“上下文无关”、最左推导与最右推导）。原书把正则文法等同于线性文法，本实验按通行定义改为：正则文法是右线性或左线性文法，线性文法比它宽。歧义原书未讲，按龙书第 2 版第 4.2 节的通行定义补充，未另找外部资料核对；EBNF 的改写方式与解析树计数是本项目的做法。')}</small>
        )}
        {lesson.id === 'irforms' && (
          <small>{T('概念来源：2026-12-08 从本地缓存重读原书第 06 讲（IR 的用途与 HIR、MIR、LIR 三个层次、lower、P-code、IR 的呈现格式、线性结构、树、DAG、b = (2 + a) + a * 3 的冗余子树、foo 与 fun1 示例）。三元式、四元式和逆波兰式原书只在小结里点名，按通行写法补充；DAG 的构造方法按龙书第 2 版第 8.5 节的通行做法实现，未另找外部资料核对。')}</small>
        )}
        {lesson.id === 'pdg' && (
          <small>{T('概念来源：2026-12-08 从本地缓存重读原书第 06 讲的程序依赖图一节（显式表示数据依赖和控制依赖、Java 与 JavaScript 编译器用类似的结构、节点之海）及其参考资料 The Program Dependence Graph and its Use in Optimization。后支配、沿后支配树计算控制依赖和程序切片按 Ferrante 等人与 Weiser 的通行定义实现，未另找外部资料核对；语句级节点和虚拟机核对是本项目的做法。')}</small>
        )}
        {lesson.id === 'activation' && (
          <>
            <small>{T('概念来源：2026-12-09 从本地缓存重读原书第 05 讲（内存的四块、活动记录是逻辑概念、一种可能的栈帧结构、main → bar → foo 的例子、生存期超过作用域的数据放到堆里）；2026-12-10 核对 x86-64 psABI 的寄存器用法（r10 传静态链）。控制链接与访问链接分开、显示表按龙书第 2 版第 7.3 节；按格编址的机器和栈帧格式是本项目的教学约定。')}</small>
            <a href={STATIC_CHAIN_REFERENCE} target="_blank" rel="noreferrer">{T('x86-64 psABI · 寄存器用法（r10 传静态链） ↗')}</a>
          </>
        )}
        {lesson.id === 'escape' && (
          <>
            <small>{T('概念来源：2026-12-11 从本地缓存重读原书第 15 讲的逃逸分析一节（escapeTest 与 Person 的例子、栈上分配的好处、对象头 16 字节与 24 字节、标量替换、NoEscape / ArgEscape / GlobalEscape、ArgEscape 可做锁消除、连接图与逃逸的传染、部分逃逸分析、JVM 开关）和第 07 讲的“思路 5：化整为零”（聚合体的标量替换 SROA）；另核对 HotSpot C2 escape.hpp / escape.cpp 对三种状态的定义（返回的对象算 GlobalEscape，传给调用而在调用中不逃逸的算 ArgEscape）与 Shipilëv 的 JVM Anatomy Quark #18。对象方言、按函数的流不敏感连接图、形参摘要的迭代、三个改写版本的条件和运行中的核对，是本项目的做法；部分逃逸分析的论文页面返回 403，未读原文。')}</small>
            <a href={HOTSPOT_ESCAPE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/escape.hpp ↗</a>
            <a href={SCALAR_REPLACEMENT_REFERENCE} target="_blank" rel="noreferrer">JVM Anatomy Quark #18 · Scalar Replacement ↗</a>
          </>
        )}
        {lesson.id === 'gengc' && (
          <>
            <small>{T('概念来源：2026-12-12 从本地缓存重读原书第 32 讲（分代收集、增量收集和并发收集，停下整个世界与安全点，三色标记的 8 个对象，黑色对象不能指向白色对象，读写屏障）；另核对 V8 博客《Trash talk》对新生代半空间、熬过两次晋升和老年代指向新生代引用的说明，以及 Go 运行时 mbarrier.go 对 Dijkstra 插入屏障和栈上写入不加屏障的说明。停顿工作量的计法、提前晋升和回收前的核对是本项目的做法。')}</small>
            <a href={V8_GC_REFERENCE} target="_blank" rel="noreferrer">V8 · Trash talk: the Orinoco garbage collector ↗</a>
            <a href={GO_BARRIER_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mbarrier.go ↗</a>
          </>
        )}
        {lesson.id === 'lalr' && (
          <>
            <small>{T('概念来源：2026-12-12 从本地缓存重读原书第 03 讲的 LR 部分（LR 是从左往右读、按最右推导规约，LR(k) 预读 k 个 Token，示例用 LR(1)，LR 不利于输出全面的编译错误信息）；另核对 Wikipedia 的 LALR parser 与 Canonical LR parser 两页（LALR 与 LR(0) 状态数相同，合并只会给没有歧义的 LR(1) 文法带来规约/规约冲突，a E c 的例子，DeRemer 1969 年与 Knuth 1965 年），以及 GNU Bison 手册的 Default Reductions 一节（状态合并会推迟发现语法错误）。逐个求闭包的构造、三张表的同步回放和报错前规约次数的统计，是本项目的做法。')}</small>
            <a href={LALR_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · LALR parser ↗</a>
            <a href={CANONICAL_LR_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Canonical LR parser ↗</a>
            <a href={BISON_DEFAULT_REDUCTIONS_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · Default Reductions ↗</a>
          </>
        )}
        {lesson.id === 'speculate' && (
          <>
            <small>{T('概念来源：2026-12-12 从本地缓存重读原书第 15 讲“基于推理的优化”一节（JIT 根据运行时收集的统计信息做优化，atLeastTen 只编译常走的分支，遇到另一种情况导致逆优化，IR 里的 FrameState 节点保存栈帧状态；只输出调试信息的分支不用生成代码；去掉导致逃逸的分支带来新的优化机会；“全生命周期”优化）和内联一节的多态内联。另核对 Benedikt Meurer 的《An Introduction to Speculative Optimization in V8》（解释器把反馈记进 Feedback Vector，TurboFan 按反馈插入检查，检查失败就逆优化回字节码，反馈只往前变以免反复逆优化）和 Graal 的 FrameState.java（帧状态记录局部变量、操作数栈和锁住的对象，可用于逆优化）。按次数比例决定冷的一边、推测失败过的地方不再推测、只数条数的对照和“漏掉常量”的反例，是本项目的做法。')}</small>
            <a href={V8_SPECULATION_REFERENCE} target="_blank" rel="noreferrer">Benedikt Meurer · Speculative Optimization in V8 ↗</a>
            <a href={GRAAL_FRAME_STATE_REFERENCE} target="_blank" rel="noreferrer">Graal · FrameState.java ↗</a>
          </>
        )}
        {lesson.id === 'vectorize' && (
          <>
            <small>{T('概念来源：2026-12-13 从本地缓存重读原书第 07 讲（“化零为整，向量计算”：SIMD 指令在一条指令里计算多个数据，AVX-512 的一条 add 把 16 个整数加到另外 16 个上，16 万个整数相加改成每次读 16 个、循环 1 万次、最后把 16 个数相加；超字级并行与循环向量化；循环向量化建立在循环展开的基础上；依赖分析与别名分析）。另核对 LLVM 的《Auto-Vectorization in LLVM》（运行时检查数组是否重叠，重叠就执行标量版本；加法、乘法等归约在循环结束时把各通道合起来；轮数不是宽度的倍数时用标量循环执行剩下几轮；SLP 向量化器合并相似的独立指令）和 Wikipedia 的 Automatic vectorization（距离不超过向量长度的依赖才需要留在依赖图里，a[i] = a[i] + a[i + 1] 先读后写可以向量化，向后的依赖可以通过调整语句顺序变成向前的）。只数条数的对照、“不检查依赖”的反例和数组方言，是本项目的做法。')}</small>
            <a href={LLVM_VECTORIZERS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Auto-Vectorization in LLVM ↗</a>
            <a href={AUTO_VECTORIZATION_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Automatic vectorization ↗</a>
          </>
        )}
        {lesson.id === 'bounds' && (
          <>
            <small>{T('概念来源：2026-12-13 从本地缓存重读原书第 07 讲（“针对循环，重点优化”的第二种，边界检查消除：引用数组成员时通常要检查下标是否越界，在循环里每次都检查代价相当高，例如做多个数组的向量运算的时候；编译器能确定循环中使用的数组下标——通常是循环变量或基于循环变量的归纳变量——不会越界，就可以消除边界检查的代码）。另核对 Wikipedia 的 Bounds-checking elimination（在要求边界检查的语言里，找出运行时不必检查的下标并去掉；常见的例子是循环条件保证了循环里的下标不越界）和 LLVM 的 InductiveRangeCheckElimination.cpp 开头的说明（把循环的迭代空间分成三段互不重叠的范围，主体循环可以证明不需要范围检查，前后两段照常检查）。差分约束和最短路的证明写法、按轮次划分的拆分循环、“不检查”时的连续内存反例和数组方言，是本项目的做法。')}</small>
            <a href={BOUNDS_CHECK_ELIMINATION_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Bounds-checking elimination ↗</a>
            <a href={LLVM_IRCE_REFERENCE} target="_blank" rel="noreferrer">LLVM · InductiveRangeCheckElimination.cpp ↗</a>
          </>
        )}
        {lesson.id === 'backtrack' && (
          <>
            <small>{T('概念来源：2026-12-13 从本地缓存重读原书第 03 讲（递归下降：一个规则有多个可选的产生式时，一个匹配不成功就回退回来尝试另一个，这叫回溯；解析变量声明时，没有成功地匹配初始化部分就回溯、匹配 ε；回溯可能导致浪费，办法是预读一个 Token 来选择产生式）。另核对 Wikipedia 的 Recursive descent parser（带回溯的递归下降逐个尝试产生式，可能需要指数时间；预测分析器不需要回溯、只适用于 LL(k) 文法）、LL parser 的 Left factoring 一节（A -> X | X Y Z 改成 A -> X B 和 B -> Y Z | ε）和 Parsing expression grammar（有序选择：第一种写法成功，第二种就被忽略）。完整回溯与选中就不回头的计数方式、最远失败位置的报告、把新名字接回原文法的对照，是本项目的做法。')}</small>
            <a href={RECURSIVE_DESCENT_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Recursive descent parser ↗</a>
            <a href={LEFT_FACTORING_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · LL parser: Left factoring ↗</a>
            <a href={PEG_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Parsing expression grammar ↗</a>
          </>
        )}
        {lesson.id === 'closure' && (
          <>
            <small>{T('概念来源：2026-12-13 从本地缓存重读原书第 04 讲（上下文相关的分析：场景 2 闭包分析，编译期要知道哪些变量是自由变量，运行期用特殊的内存管理机制管理它们；场景 3 引用消解）；补充核对 Wikipedia 的 Funarg problem 与 Closure、Crafting Interpreters 的 Closures 一章，以及 Go 编译器 escape.go 里按值捕获的规则。')}</small>
            <a href={FUNARG_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Funarg problem ↗</a>
            <a href={CLOSURE_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Closure (computer programming) ↗</a>
            <a href={UPVALUE_REFERENCE} target="_blank" rel="noreferrer">Crafting Interpreters · Closures ↗</a>
            <a href={GO_CAPTURE_REFERENCE} target="_blank" rel="noreferrer">Go · escape.go ↗</a>
          </>
        )}
        {lesson.id === 'flowcheck' && (
          <>
            <small>{T('概念来源：2026-12-14 从本地缓存重读原书第 04 讲（场景 1：控制流检查。return、break 和 continue 必须符合控制流方面的规则，返回值不是 void 时要检查所有的控制流分支是否都以 return 结尾）；补充核对 Java 语言规范第 14.22 节、第 8.4.7 节与第 16 章，以及 Go 规范的终止语句。四种做法的对照和执行一遍的核对是本项目的做法。')}</small>
            <a href={JLS_REACH_REFERENCE} target="_blank" rel="noreferrer">JLS · 14.22 Unreachable Statements ↗</a>
            <a href={JLS_DA_REFERENCE} target="_blank" rel="noreferrer">JLS · 16 Definite Assignment ↗</a>
            <a href={GO_TERMINATING_REFERENCE} target="_blank" rel="noreferrer">Go spec · Terminating statements ↗</a>
          </>
        )}
        {lesson.id === 'refcount' && (
          <>
            <small>{T('概念来源：2026-12-14 从本地缓存重读原书第 32 讲（引用计数；Python 由解释器在执行字节码时增减 ob_refcnt；编译成机器码的语言要由编译器生成增减引用数的指令；多线程下改计数要加锁，可用逃逸分析让不逃逸或只是参数逃逸的对象不加锁；调用期间调用者引用着对象，可以省掉进入和退出函数时的增减）；补充核对 Clang 的 Objective-C ARC 规范（函数按 +0 传递对象、consumed 形参与返回已保留的值、可以去掉中间没有 release 的一对 retain / release）、Python dis 文档里 3.14 新增的 LOAD_FAST_BORROW，以及 Ullrich 与 de Moura 在 IFL 2019 的论文摘要（借用引用与自动推断借用标注）。五个版本的插入规则、执行时的核对和对照是本项目的做法。')}</small>
            <a href={CLANG_ARC_REFERENCE} target="_blank" rel="noreferrer">Clang · Objective-C Automatic Reference Counting ↗</a>
            <a href={PYTHON_BORROW_REFERENCE} target="_blank" rel="noreferrer">Python · dis: LOAD_FAST_BORROW ↗</a>
            <a href={LEAN_RC_REFERENCE} target="_blank" rel="noreferrer">arXiv · Counting Immutable Beans ↗</a>
          </>
        )}
        {lesson.id === 'safepoint' && (
          <>
            <small>{T('概念来源：2026-12-14 从本地缓存重读原书第 32 讲（为什么在垃圾收集时要停下整个程序：整理或拷贝内存时，程序必须停在安全点，在这些地方修改对象的地址不会破坏数据的一致性；成员变量的地址由对象地址加偏移量算出，对象地址改了还去访问原来的地址就会出错；安全点是编译器插入到代码中的片段；还要停下其他线程）；补充核对 LLVM 的 Statepoints 文档（安全点的定义、派生指针按同样的偏移量跟着对象重新定位、gc.relocate 的基址操作数、安全点之后不能再用没重新定位的值）与 Go 1.14 的发布说明（异步抢占让不含函数调用的循环不再明显拖慢垃圾收集）。本页的语言、指令、栈图格式与轮询方式为教学设计。')}</small>
            <a href={LLVM_STATEPOINTS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Garbage Collection Safepoints in LLVM ↗</a>
            <a href={GO_PREEMPT_REFERENCE} target="_blank" rel="noreferrer">Go · Go 1.14 Release Notes ↗</a>
          </>
        )}
        {lesson.id === 'devirt' && (
          <>
            <small>{T('概念来源：2026-12-15 从本地缓存重读原书第 15 讲的内联一节（内联省掉调用的开销，方法要够热又不太大，add2 调用 getX 和 getY，final 或 private 的方法不会被覆盖，虚分派，多态内联先统计用到了哪几个实现、开头测试对象的类型、都不匹配时退回虚分派，缺点是代码变多，提前编译没有运行时信息）；补充核对 JVM 规范 SE 21 第 5.4.6 节（private 方法直接选中，其余从对象的类开始顺着父类找）与 .NET 运行时的 Guarded Devirtualization 设计文档（用 if-then-else 代替虚调用、类型测试与方法测试、代码变大、完全猜错时比不优化还慢）。原书引用的论文《Inlining of Virtual Methods》没有读到原文。本页的语言、指令、六个版本与设置为教学设计。')}</small>
            <a href={JVMS_SELECTION_REFERENCE} target="_blank" rel="noreferrer">JVMS SE 21 · 5.4.6 Method Selection ↗</a>
            <a href={DOTNET_GDV_REFERENCE} target="_blank" rel="noreferrer">.NET runtime · Guarded Devirtualization ↗</a>
          </>
        )}
        {lesson.id === 'alias' && (
          <>
            <small>{T('概念来源：2026-12-15 从本地缓存重读原书第 07 讲的“代码优化所依赖的分析方法”（控制流分析、数据流分析、依赖分析、别名分析；同一个内存地址可能有多个别名，因为不同的指针都可能指向同一个地址）与第 08 讲（内存访问比寄存器访问大约慢 100 倍）；补充核对 LLVM 的 Alias Analysis 文档（MustAlias、PartialAlias、MayAlias 与 NoAlias，-basic-aa、-globalsmodref-aa 与 -steens-aa，-licm、-gvn 和 -dse 怎样使用结果）、cppreference 的 restrict 词条，以及 Steensgaard 论文的摘要页（流不敏感、过程间、几乎线性的时间）。Andersen 的博士论文没有读到原文。本页的语言、指令、六个版本与三种优化为教学设计。')}</small>
            <a href={LLVM_ALIAS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Alias Analysis Infrastructure ↗</a>
            <a href={C_RESTRICT_REFERENCE} target="_blank" rel="noreferrer">cppreference · restrict type qualifier ↗</a>
            <a href={STEENSGAARD_REFERENCE} target="_blank" rel="noreferrer">Microsoft Research · Points-to Analysis in Almost Linear Time ↗</a>
          </>
        )}
        {lesson.id === 'concurrent' && (
          <>
            <small>{T('概念来源：沿用 2026-12-12 从本地缓存重读原书第 32 讲的记录（增量收集和并发收集，三色标记，黑色对象不能指向白色对象，编译器插入读写屏障），这次没有重新读取原书；2026-12-20 另核对 Go 设计文档 17503 与运行时源码 mbarrier.go、mgc.go（插入屏障与重扫栈、删除屏障与开始时扫栈、混合屏障、启动 goroutine 时的涂灰、新对象直接涂黑）。')}</small>
            <a href={GO_HYBRID_REFERENCE} target="_blank" rel="noreferrer">Go proposal 17503 · Eliminate STW stack re-scanning ↗</a>
            <a href={GO_BARRIER_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mbarrier.go ↗</a>
            <a href={GO_MGC_REFERENCE} target="_blank" rel="noreferrer">Go runtime · mgc.go ↗</a>
          </>
        )}
        {lesson.id === 'memssa' && (
          <>
            <small>{T('概念来源：沿用 2026-12-15 从本地缓存重读原书第 07 讲“代码优化所依赖的分析方法”的记录（控制流分析、数据流分析、依赖分析、别名分析），这次没有重新读取原书；记录里没有提到内存 SSA。这部分来自 2026-12-22 核对的 LLVM 与 GCC 的文档和源码：MemorySSA.md（给整块内存的状态编版本；MemoryDef、MemoryUse、MemoryPhi 与 liveOnEntry；walker 与它记下的答案；为什么只用一个变量）、MemorySSA.cpp 的 tryOptimizePhi、DeadStoreElimination.cpp 开头的说明，以及 GCC 的 tree-ssa.texi（VDEF、VUSE 与两个往回走的函数）和 tree-ssa-alias.cc。六个版本的划分、往下找没人读的写的做法和执行时的核对，是本项目的做法。')}</small>
            <a href={LLVM_MEMORY_SSA_REFERENCE} target="_blank" rel="noreferrer">LLVM · MemorySSA.md ↗</a>
            <a href={LLVM_DSE_REFERENCE} target="_blank" rel="noreferrer">LLVM · DeadStoreElimination.cpp ↗</a>
            <a href={GCC_VIRTUAL_OPERANDS_REFERENCE} target="_blank" rel="noreferrer">GCC Internals · tree-ssa.texi: Alias analysis ↗</a>
          </>
        )}
        {lesson.id === 'turbofan' && (
          <>
            <small>{T('概念来源：原书第 21 讲的 IR 逐步降低和“提升 Ignition 的速度”。V8 博客、文档和源码的说明这次只看到检索摘要，行为用真的 V8 核对过。')}</small>
            <a href={TURBO_CSA} target="_blank" rel="noreferrer">V8 Blog · The CodeStubAssembler (2017) ↗</a>
            <a href={TURBO_BUILTINS} target="_blank" rel="noreferrer">V8 docs · CodeStubAssembler and its successor ↗</a>
            <a href={TURBO_LOWERING} target="_blank" rel="noreferrer">V8 source · simplified-lowering.cc ↗</a>
            <a href={TURBO_POINTERS} target="_blank" rel="noreferrer">V8 Blog · Pointer Compression in V8 (2020) ↗</a>
            <a href={TURBO_SEA} target="_blank" rel="noreferrer">V8 Blog · Leaving the Sea of Nodes (2025) ↗</a>
          </>
        )}
        {lesson.id === 'traits' && (
          <>
            <small>{T('概念来源：原书第 38 讲提到 Rust 和 Scala 的 Trait，没有讲编译器怎样找 impl。rustc 开发指南、RFC 和 Chalk 的说明这次只看到检索摘要，行为用真的 rustc 核对过。')}</small>
            <a href={TRAITS_RESOLUTION} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Trait resolution ↗</a>
            <a href={TRAITS_COHERENCE} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Coherence ↗</a>
            <a href={TRAITS_NEXT} target="_blank" rel="noreferrer">Rust Blog · Enabling the next-generation trait solver on nightly (2026) ↗</a>
            <a href={TRAITS_ORPHAN} target="_blank" rel="noreferrer">Rust RFC 2451 · Re-rebalancing coherence ↗</a>
            <a href={TRAITS_CHALK} target="_blank" rel="noreferrer">The Chalk Book · Coherence ↗</a>
            <a href={TRAITS_RATTLE} target="_blank" rel="noreferrer">Rattle · Named impls (Anthropic, 2026) ↗</a>
          </>
        )}
        {lesson.id === 'proven' && (
          <>
            <small>{T('概念来源：原书第 08 讲讲代码生成，没有讲怎样证明编译器。算式语言和编译的办法照 Rattle 仓库里的例子 exprc；McCarthy 和 Painter、Leroy、Alive、Crocus 的论文这次只看到检索摘要。')}</small>
            <a href={PROVEN_RATTLE} target="_blank" rel="noreferrer">Rattle · A verified compiler in Rattle (Anthropic, 2026) ↗</a>
            <a href={PROVEN_MCCARTHY} target="_blank" rel="noreferrer">McCarthy, Painter · Correctness of a compiler for arithmetic expressions (1967) ↗</a>
            <a href={PROVEN_LEROY} target="_blank" rel="noreferrer">Xavier Leroy · Formal verification of a realistic compiler (2009) ↗</a>
            <a href={PROVEN_ALIVE} target="_blank" rel="noreferrer">Lopes et al. · Provably correct peephole optimizations with Alive (2015) ↗</a>
            <a href={PROVEN_CROCUS} target="_blank" rel="noreferrer">VanHattum et al. · Lightweight, modular verification for WebAssembly-to-native instruction selection (2024) ↗</a>
          </>
        )}
        {lesson.id === 'contracts' && (
          <>
            <small>{T('概念来源：原书第 04 讲讲语义分析，没有讲契约和证明。契约的写法、目标的名字和含义照 Rattle 仓库里的手册；倒着走的办法来自 Dijkstra，找反例的办法来自 Pugh，两篇论文这次只看到检索摘要。')}</small>
            <a href={CONTRACTS_RATTLE} target="_blank" rel="noreferrer">Rattle · A guide to Rattle, contracts and proofs (Anthropic, 2026) ↗</a>
            <a href={CONTRACTS_DIJKSTRA} target="_blank" rel="noreferrer">E. W. Dijkstra · Guarded commands, non-determinacy and formal derivation of programs (1975) ↗</a>
            <a href={CONTRACTS_OMEGA} target="_blank" rel="noreferrer">William Pugh · The Omega test (1992) ↗</a>
          </>
        )}
        {lesson.id === 'matching' && (
          <>
            <small>{T('概念来源：原书第 12 讲列出了处理模式匹配的步骤（TRANSPATTERNS），没有展开。检查的规则照 rustc 1.101 的行为写，并和它对照；先看第一行最左边的次序来自 Rattle 仓库里的说明。rustc 的文档和 Maranget 的论文这次只看到检索摘要。')}</small>
            <a href={MATCHING_RATTLE} target="_blank" rel="noreferrer">Rattle · Choosing among patterns by nested switches (Anthropic, 2026) ↗</a>
            <a href={MATCHING_RUSTC} target="_blank" rel="noreferrer">rustc · rustc_pattern_analysis, usefulness ↗</a>
            <a href={MATCHING_TREES} target="_blank" rel="noreferrer">Luc Maranget · Compiling Pattern Matching to Good Decision Trees (2008) ↗</a>
          </>
        )}
        {lesson.id === 'borrowck' && (
          <>
            <small>{T('概念来源：原书第 7 讲讲了数据流分析，没有讲借用检查，这一页把同一种分析用在引用上。三种规则分别和 rustc 1.30.1、1.101 以及它的 Polonius 对照过；按路径的规则同时照 Rattle 仓库里的说明和形式化规则写，没有运行过 Rattle 的编译器。RFC 2094 和 Rust 博客这次只看到检索摘要。')}</small>
            <a href={BORROWCK_RATTLE} target="_blank" rel="noreferrer">Rattle · The borrow checker (Anthropic, 2026) ↗</a>
            <a href={BORROWCK_NLL} target="_blank" rel="noreferrer">Rust RFC 2094 · Non-lexical lifetimes ↗</a>
            <a href={BORROWCK_POLONIUS} target="_blank" rel="noreferrer">Rust Blog · Enabling the next iteration of the borrow checker on nightly (2026-08-04) ↗</a>
          </>
        )}
        {lesson.id === 'ownership' && (
          <>
            <small>{T('概念来源：原书第 32 讲讲了释放内存的几种办法，没有讲所有权；Rust 的部分照 rustc 1.97 的行为写，并和它对照过。Rattle 的部分来自 Anthropic 公开的仓库（2026-12-17 的版本）里的手册、编译器源码和测试，它的编译器没有在这里运行过。后两份资料这次只看到检索摘要。')}</small>
            <a href={OWNERSHIP_RATTLE} target="_blank" rel="noreferrer">Rattle · Guide (Anthropic, 2026) ↗</a>
            <a href={OWNERSHIP_ELABORATION} target="_blank" rel="noreferrer">Rust Compiler Development Guide · Drop elaboration ↗</a>
            <a href={OWNERSHIP_RFC} target="_blank" rel="noreferrer">Rust RFC 320 · Non-zeroing dynamic drops ↗</a>
          </>
        )}
        {lesson.id === 'gosched' && (
          <>
            <small>{T('概念来源：2026-12-26 从本地缓存重读原书第 34 讲的 Go 语言一节：有栈协程、2 KB 的栈和函数序曲里的检查、通道、线程被系统调用卡住时把别的 goroutine 移走、用序曲做抢占。G、M、P 和取下一个的次序书里没有写，是照 Go 1.24.7 运行时的源码（proc.go、chan.go、preempt.go）补的，打印的次序和它对照过。下面三份资料这次只看到检索摘要，第三份是原书推荐的。')}</small>
            <a href={GOSCHED_DESIGN} target="_blank" rel="noreferrer">Dmitry Vyukov · Scalable Go Scheduler Design Doc (2012) ↗</a>
            <a href={GOSCHED_PREEMPT} target="_blank" rel="noreferrer">Austin Clements · Proposal: Non-cooperative goroutine preemption ↗</a>
            <a href={GOSCHED_STACKS} target="_blank" rel="noreferrer">Daniel Morsing · How Stacks are Handled in Go ↗</a>
          </>
        )}
        {lesson.id === 'tiles' && (
          <>
            <small>{T('概念来源：2026-12-26 单页读取原书第 30 讲的指令选择一节。八条指令的名字和代价、三种办法的结果 19、18、17 和凑钱的例子都来自书里；输入的写法、铺不满的情况、铺法的种数和执行核对是本站补的。iburg 论文是实验 48 用过的；另外两份这次只看到检索摘要，列出供查阅，ppci 的代码在开发时用来对照。')}</small>
            <a href={TILES_IBURG} target="_blank" rel="noreferrer">Fraser, Hanson & Proebsting · Engineering a Simple, Efficient Code Generator Generator (iburg) ↗</a>
            <a href={TILES_DAG} target="_blank" rel="noreferrer">Koes & Goldstein · Near-Optimal Instruction Selection on DAGs (CGO 2008) ↗</a>
            <a href={TILES_PPCI} target="_blank" rel="noreferrer">ppci documentation · Instruction selection ↗</a>
          </>
        )}
        {lesson.id === 'lineends' && (
          <>
            <small>{T('概念来源：2026-12-26 单页读取原书第 28 讲。书里只说 Kotlin 这样的语言可以省略分号，三种语言各自的规则是本站补的，照 Go 1.24、Kotlin 2.5 和 JavaScript 的真实分析器写成，并和它们对照过。下面三份规范这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={LINEENDS_GO} target="_blank" rel="noreferrer">The Go Programming Language Specification · Semicolons ↗</a>
            <a href={LINEENDS_ECMA} target="_blank" rel="noreferrer">ECMAScript Language Specification · Automatic Semicolon Insertion ↗</a>
            <a href={LINEENDS_KOTLIN} target="_blank" rel="noreferrer">Kotlin language specification · Syntax and grammar ↗</a>
          </>
        )}
        {lesson.id === 'lookahead' && (
          <>
            <small>{T('概念来源：2026-12-26 单页读取原书第 9 讲。书里只说 javac 按需要预读一个到几个 Token，哪些地方要预读、怎样判断是本站补的，照 JDK 21 的 javac 写成，并和它对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={LOOKAHEAD_LLSTAR} target="_blank" rel="noreferrer">Terence Parr, Kathleen Fisher · LL(*): The Foundation of the ANTLR Parser Generator (PLDI 2011) ↗</a>
            <a href={LOOKAHEAD_JLS} target="_blank" rel="noreferrer">Java Language Specification SE 21 · Chapter 3, contextual keywords ↗</a>
            <a href={LOOKAHEAD_MAIL} target="_blank" rel="noreferrer">OpenJDK lambda-dev, 2013 · Cast vs Boolean Expression ↗</a>
          </>
        )}
        {lesson.id === 'linking' && (
          <>
            <small>{T('概念来源：2026-12-26 单页读取原书第 1 讲和第 31 讲。书里给出 foo 的汇编代码和 crt0.s，并把库分成三类；汇编器、链接器和加载器怎样工作是本站补的，与 GNU as、GNU ld 2.42 和 x86-64 处理器对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={LINKING_LD} target="_blank" rel="noreferrer">GNU ld manual · Command line options ↗</a>
            <a href={LINKING_LLD} target="_blank" rel="noreferrer">LLVM lld · Warn backrefs ↗</a>
            <a href={LINKING_START} target="_blank" rel="noreferrer">Ian Wienand · Computer Science from the Bottom Up, Starting a process ↗</a>
          </>
        )}
        {lesson.id === 'nullsafe' && (
          <>
            <small>{T('概念来源：2026-12-26 单页读取原书第 28 讲，书里讲了 Nullable 属性、?. 和用 if 检查；从条件、赋值、分支和循环得出结论的规则是本站补的，与 Kotlin 2.5.0 的编译器对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={NULLSAFE_DOCS} target="_blank" rel="noreferrer">Kotlin documentation · Null safety ↗</a>
            <a href={NULLSAFE_SPEC} target="_blank" rel="noreferrer">Kotlin language specification · Type inference and smart casts ↗</a>
            <a href={NULLSAFE_HOARE} target="_blank" rel="noreferrer">Tony Hoare · Null References: The Billion Dollar Mistake (QCon London 2009) ↗</a>
          </>
        )}
        {lesson.id === 'rewrite' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 24 讲，书里介绍了规则文件、rulegen 和两条规则；匹配、改写次序和停止条件按 Go 1.24.7 的源代码写成，并与它对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={REWRITE_SSA} target="_blank" rel="noreferrer">Go · Introduction to the Go compiler’s SSA backend ↗</a>
            <a href={REWRITE_RULES} target="_blank" rel="noreferrer">Iskander Sharipov · SSA optimization rules description language ↗</a>
            <a href={REWRITE_CROCUS} target="_blank" rel="noreferrer">Alexa VanHattum et al. · Lightweight, Modular Verification for WebAssembly-to-Native Instruction Selection (ASPLOS 2024) ↗</a>
          </>
        )}
        {lesson.id === 'exceptions' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 11 讲，书里点出了 FLOW 阶段的四种数据流分析；字节码、异常表和执行是本站补的。结果与 JDK 21 的编译器和虚拟机对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={EXCEPTIONS_JLS} target="_blank" rel="noreferrer">The Java Language Specification, SE 21 · Chapter 11. Exceptions ↗</a>
            <a href={EXCEPTIONS_JVMS} target="_blank" rel="noreferrer">The Java Virtual Machine Specification, SE 21 · Chapter 3. Compiling for the JVM ↗</a>
            <a href={EXCEPTIONS_ITANIUM} target="_blank" rel="noreferrer">C++ ABI for Itanium · Exception Handling ↗</a>
          </>
        )}
        {lesson.id === 'symtab' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 10、11 讲，这一页讲其中的：Enter 的两个阶段、作用域、默认构造函数、注解处理、引用消解和类型检查。结果与 JDK 21 的 javac 对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={SYMTAB_OVERVIEW} target="_blank" rel="noreferrer">OpenJDK · Compilation Overview (javac) ↗</a>
            <a href={SYMTAB_JLS} target="_blank" rel="noreferrer">The Java Language Specification, SE 21 · Chapter 6. Names ↗</a>
            <a href={SYMTAB_PROCESSOR} target="_blank" rel="noreferrer">Java SE 21 API · Interface Processor (javax.annotation.processing) ↗</a>
          </>
        )}
        {lesson.id === 'tiered' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 13 讲，这一页讲其中的：解释器和 C1、C2 怎样配合，怎样检测热点，在另一个线程里编译，栈上替换，编译前后的速度差别。编译策略与 JDK 21 对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={TIERED_MICROSOFT} target="_blank" rel="noreferrer">Microsoft for Java Developers · How Tiered Compilation works in OpenJDK ↗</a>
            <a href={TIERED_SELF} target="_blank" rel="noreferrer">Hölzle & Ungar · A Third-Generation SELF Implementation ↗</a>
            <a href={TIERED_OSR} target="_blank" rel="noreferrer">D’Elia & Demetrescu · On-Stack Replacement, Distilled ↗</a>
          </>
        )}
        {lesson.id === 'pyobject' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 19 讲，这一页讲其中的：字节码的执行，对象的开头和大小，类型对象和函数槽，加法怎样找函数，可调用协议，创建对象，元类和基类，引用计数。结果与 Python 3.8.1 对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={PYOBJECT_DATAMODEL} target="_blank" rel="noreferrer">Python 3.8 · Data model ↗</a>
            <a href={PYOBJECT_TYPEOBJ} target="_blank" rel="noreferrer">Python 3.8 C API · Type Objects ↗</a>
            <a href={PYOBJECT_PEP659} target="_blank" rel="noreferrer">PEP 659 · Specializing Adaptive Interpreter ↗</a>
          </>
        )}
        {lesson.id === 'pycompile' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 18 讲，这一页讲其中的：符号表的两遍处理和标志位，global 与 nonlocal，基本块和指令，汇编，代码对象，窥孔优化。符号表和字节码与 Python 3.8.1 对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={PYCOMPILE_PEP227} target="_blank" rel="noreferrer">PEP 227 · Statically Nested Scopes ↗</a>
            <a href={PYCOMPILE_PEP3104} target="_blank" rel="noreferrer">PEP 3104 · Access to Names in Outer Scopes ↗</a>
            <a href={PYCOMPILE_DIS} target="_blank" rel="noreferrer">Python 3.8 · dis — Disassembler for Python bytecode ↗</a>
          </>
        )}
        {lesson.id === 'pgen' && (
          <>
            <small>{T('概念来源：2026-12-25 单页读取原书第 17 讲，这一页讲其中的：pgen 和它读的文法文件，规则怎样变成 NFA 和 DFA，LL(1) 分析时的 DFA 栈，具体语法树和抽象语法树，ASDL。自动机、FIRST 集合和树与 Python 3.8.1 的 pgen2 对照过。下面三篇资料这次没有打开原文，只看到检索摘要，列出供查阅。')}</small>
            <a href={PGEN_PEP617} target="_blank" rel="noreferrer">PEP 617 · New PEG parser for CPython ↗</a>
            <a href={PGEN_PEP339} target="_blank" rel="noreferrer">PEP 339 · Design of the CPython Compiler ↗</a>
            <a href={PGEN_ASDL} target="_blank" rel="noreferrer">Wang et al. · The Zephyr Abstract Syntax Description Language (1997) ↗</a>
          </>
        )}
        {lesson.id === 'levels' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 40 讲，这一页讲其中的：方舟编译器的定位，Maple IR 用一种树表示各个层次，操作码与代码结构，层次化和平面化的控制流，伪寄存器，从字节码译成 Maple IR，用方法表实现动态绑定。字节码、输出和异常与 JDK 21 对照过。下面四篇资料这次没有打开，只看到检索给出的摘要，列出供查阅。分成四层的办法、对象的布局、结构恢复、两种优化和图形由本站补充，没有复制原书的图。')}</small>
            <a href={LEVELS_MAPLE} target="_blank" rel="noreferrer">OpenArkCompiler · Maple IR Design ↗</a>
            <a href={LEVELS_CHOW} target="_blank" rel="noreferrer">Chow · The increasing significance of intermediate representations in compilers (2013) ↗</a>
            <a href={LEVELS_MLIR} target="_blank" rel="noreferrer">Lattner et al. · MLIR (2020) ↗</a>
            <a href={LEVELS_RAMSEY} target="_blank" rel="noreferrer">Ramsey · Beyond Relooper (2022) ↗</a>
          </>
        )}
        {lesson.id === 'sqlquery' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 25 讲和第 26 讲，这一页讲其中的：SQL 与关系代数，MySQL 的词法分析、语法分析和优先级，查询块与作用域，常量传播、去掉多余条件、常量折叠，三张表的执行计划，执行引擎与存储引擎，编译成机器码。查询结果和 SQLite 3.54.1、PostgreSQL 16.15、MySQL 8.0.46 对照过。下面四篇资料这次没有打开，只看到检索给出的摘要，列出供查阅。选次序的算法、三值逻辑、哈希连接、迭代器和图形由本站补充，没有复制原书的图。')}</small>
            <a href={SQLQUERY_SELINGER} target="_blank" rel="noreferrer">Selinger et al. · Access path selection (1979) ↗</a>
            <a href={SQLQUERY_NEUMANN} target="_blank" rel="noreferrer">Neumann · Efficiently compiling query plans (2011) ↗</a>
            <a href={SQLQUERY_WHERE} target="_blank" rel="noreferrer">MySQL 8.0 · WHERE clause optimization ↗</a>
            <a href={SQLQUERY_JIT} target="_blank" rel="noreferrer">PostgreSQL 16 · What is JIT compilation? ↗</a>
          </>
        )}
        {lesson.id === 'lazyeval' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 39 讲，这一页讲其中的：函数式编程的四个特点，g(condition, f(y)) 与 unless，换名调用和按需调用，不变性对垃圾收集的影响，fact 与 fact2。执行的先后和严格性分析的结论都和 Ubuntu 24.04 软件包里的 GHC 9.4.7 对照过。下面三篇论文这次没有打开，只看到检索给出的摘要，列出供查阅。挂起怎样生成代码、严格性分析、写回时的写屏障和图形由本站补充，没有复制原书的图。')}</small>
            <a href={LAZYEVAL_STG} target="_blank" rel="noreferrer">Peyton Jones · Spineless Tagless G-machine (1992) ↗</a>
            <a href={LAZYEVAL_DEMAND} target="_blank" rel="noreferrer">Sergey, Peyton Jones, Vytiniotis · Demand analysis in Haskell ↗</a>
            <a href={LAZYEVAL_GC} target="_blank" rel="noreferrer">Marlow et al. · Parallel generational-copying GC ↗</a>
          </>
        )}
        {lesson.id === 'objects' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 38 讲，这一页讲其中的：对象、类、重用和封装，在父类中查找名字，对象的内存布局，Base 与两个子类、c 继承 a 和 b 的例子，静态绑定、动态绑定和 vtable。布局、方法表和结果都和 Ubuntu 24.04 软件包里的 g++ 13.3、clang 18 对照过。下面三页文档这次没有打开，只看到检索给出的摘要，列出供查阅。另外两种做法的对照和图形由本站补充，没有复制原书的图。')}</small>
            <a href={OBJECTS_ABI} target="_blank" rel="noreferrer">Itanium C++ ABI ↗</a>
            <a href={OBJECTS_ITABLE} target="_blank" rel="noreferrer">OpenJDK Wiki · HotSpot, Interface Calls ↗</a>
            <a href={OBJECTS_GO} target="_blank" rel="noreferrer">Russ Cox · Go Data Structures: Interfaces ↗</a>
          </>
        )}
        {lesson.id === 'actors' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 35 讲，这一页讲其中的：Actor 模型、订票的例子、Erlang 的调度和 Reduction、每个 Actor 自己的栈和堆、send 和 receive 指令、出错以后重新启动。指令的样子、检查器、计数和结果，都用 Ubuntu 24.04 软件包里的 Erlang/OTP 25.3 试过。超时、链接、监督者和监督树原书没有细讲，是本站补充的。下面几页文档都没有打开，只看到检索给出的摘要，列出供查阅。五种做法的对照和图形由本站补充，没有复制原书的图。')}</small>
            <a href={ACTORS_GUIDE} target="_blank" rel="noreferrer">Erlang System Documentation · Efficiency Guide, Processes ↗</a>
            <a href={ACTORS_MESSAGES} target="_blank" rel="noreferrer">Erlang/OTP blog · A few notes on message passing ↗</a>
            <a href={ACTORS_SIGNALS} target="_blank" rel="noreferrer">Erlang Reference Manual · Processes: links, monitors and signals ↗</a>
            <a href={ACTORS_SUPERVISORS} target="_blank" rel="noreferrer">OTP Design Principles · Supervisor Behaviour ↗</a>
          </>
        )}
        {lesson.id === 'memmodel' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 33 讲，这一页讲其中的：并行与并发、线程、synchronized 与原子性、cmpxchg、volatile 与可见性、四种内存屏障、Java 的内存模型。屏障怎样变成指令，核对的是 Graal 23.1.2 的源码 MembarNode.java、MemoryOrderMode.java、AMD64Assembler.java 和 AArch64Move.java。原书在讲末列出了 JSR-133 手册和 Java 语言规范，这次没有读到这两页，只列出供查阅。写缓冲、ARM 的调换、穷举所有先后的办法和图形由本站补充，没有复制原书的图。')}</small>
            <a href={MEMORY_GRAAL_SOURCE} target="_blank" rel="noreferrer">{T('Graal 23.1.2 · 源码包（MembarNode.java 等）')} ↗</a>
            <a href={MEMORY_COOKBOOK} target="_blank" rel="noreferrer">Doug Lea · The JSR-133 Cookbook for Compiler Writers ↗</a>
            <a href={MEMORY_JLS} target="_blank" rel="noreferrer">Java Language Specification 21 · Chapter 17, Threads and Locks ↗</a>
          </>
        )}
        {lesson.id === 'seanodes' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 14 讲，这一页讲其中的：基于图的 IR、数据流和控制流、浮动节点和固定节点、规范化，以及“哪些优化更方便”这道思考题。同一天核对的是 V8 的文章 Land ahoy: leaving the Sea of Nodes，和 Graal 23.1.2 的源码 SchedulePhase.java；Click 的两篇论文列出供查阅。用来对照的是 Graal 23.1.2 和 JDK 21。另外几种做法、它们的对照和图形由本站编写，没有复制原书的图。')}</small>
            <a href={SEA_CLICK_IR} target="_blank" rel="noreferrer">Click & Paleczny · A Simple Graph-Based Intermediate Representation ↗</a>
            <a href={SEA_CLICK_GCM} target="_blank" rel="noreferrer">Click · Global Code Motion / Global Value Numbering ↗</a>
            <a href={SEA_V8_REFERENCE} target="_blank" rel="noreferrer">V8 · Land ahoy: leaving the Sea of Nodes ↗</a>
            <a href={SEA_GRAAL_SOURCE} target="_blank" rel="noreferrer">{T('Graal 23.1.2 · 源码包（SchedulePhase.java）')} ↗</a>
          </>
        )}
        {lesson.id === 'specialize' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 22、23 讲，这一页讲其中的：按参数类型生成多个版本的代码、@code_lowered 和 @code_typed、类型推断、内联、内建函数，以及“为什么 JavaScript 引擎一般只留一份”这道思考题。同一天核对的是 Julia 开发者文档的 Inference 一章、手册的 Performance Tips，以及 Julia 1.13.5 的源码 abstractinterpretation.jl 和 inlining.jl。用来对照的是官方的 Julia 1.13.5。另外几种做法、它们的对照和图形由本站编写，没有复制原书的图。')}</small>
            <a href={JULIA_INFERENCE_REFERENCE} target="_blank" rel="noreferrer">Julia · Inference (devdocs) ↗</a>
            <a href={JULIA_PERFORMANCE_REFERENCE} target="_blank" rel="noreferrer">Julia · Performance Tips ↗</a>
            <a href={JULIA_INFERENCE_SOURCE} target="_blank" rel="noreferrer">Julia · abstractinterpretation.jl ↗</a>
            <a href={JULIA_INLINING_SOURCE} target="_blank" rel="noreferrer">Julia · inlining.jl ↗</a>
          </>
        )}
        {lesson.id === 'dispatch' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 22 讲，这一页讲其中的函数分派：静态分派和动态分派、单一分派和多重分派、foo 的两个方法、+ 的一百多个方法，以及新加一种数据类型时的做法。同一天核对的是 Julia 手册的 Methods 一章、开发者文档的 Functions 一章，以及 Julia 1.13.5 的源码 gf.c 和 subtype.c。用来对照的是官方的 Julia 1.13.5。另外四种规则、它们的对照和图形由本站编写，没有复制原书的图。')}</small>
            <a href={JULIA_METHODS_REFERENCE} target="_blank" rel="noreferrer">Julia · Methods ↗</a>
            <a href={JULIA_FUNCTIONS_REFERENCE} target="_blank" rel="noreferrer">Julia · Functions (devdocs) ↗</a>
            <a href={JULIA_DISPATCH_SOURCE} target="_blank" rel="noreferrer">Julia · gf.c ↗</a>
            <a href={JULIA_SUBTYPE_SOURCE} target="_blank" rel="noreferrer">Julia · subtype.c ↗</a>
          </>
        )}
        {lesson.id === 'ignition' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 20 讲，这一页讲其中的 Ignition：add 的三条字节码、累加器、栈帧里的寄存器、为什么不分配处理器的寄存器，以及课后把它和 Java、Python 的字节码作比较的问题。同一天核对的是 V8 讲 Ignition、Sparkplug 和 Maglev 的三篇文章，以及 Node 22 所带的 V8 源码 bytecode-generator.cc、bytecode-register-optimizer.cc、bytecode-array-builder.cc、bytecode-array-writer.cc、bytecodes.h 和 frame-constants.h。用来对照的是 Node 22 的 --print-bytecode。另外两种机器、五种代码的对照和图形由本站编写，没有复制原书的图。')}</small>
            <a href={V8_IGNITION_REFERENCE} target="_blank" rel="noreferrer">V8 · Ignition ↗</a>
            <a href={V8_SPARKPLUG_REFERENCE} target="_blank" rel="noreferrer">V8 · Sparkplug ↗</a>
            <a href={V8_MAGLEV_REFERENCE} target="_blank" rel="noreferrer">V8 · Maglev ↗</a>
            <a href={V8_BYTECODES_SOURCE} target="_blank" rel="noreferrer">V8 · bytecodes.h ↗</a>
            <a href={V8_OPTIMIZER_SOURCE} target="_blank" rel="noreferrer">V8 · bytecode-register-optimizer.cc ↗</a>
          </>
        )}
        {lesson.id === 'lazy' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 20 讲（流式解析、查表认标识符、用完美哈希挑关键字、懒解析与预解析器、二元表达式的解析、Ignition 的字节码，以及 TurboFan 初步）。这一页讲其中的查表、完美哈希和懒解析。同一天核对的是原书推荐的两篇 V8 文章（扫描器、预解析器）、2025 年讲编译提示的一篇，以及 Node 22 所带的 V8 源码 preparser.cc、parser.cc、parser-base.h、scanner-inl.h 和 keywords.txt。用来对照的是 Node 22 的 --log-function-events 与 --print-bytecode。五种做法的对照、本页的哈希表和图形由本站编写，没有复制原书的图。')}</small>
            <a href={V8_SCANNER_REFERENCE} target="_blank" rel="noreferrer">V8 · Optimizing the scanner ↗</a>
            <a href={V8_PREPARSER_REFERENCE} target="_blank" rel="noreferrer">V8 · Lazy parsing ↗</a>
            <a href={V8_HINTS_REFERENCE} target="_blank" rel="noreferrer">V8 · Explicit compile hints ↗</a>
            <a href={V8_PREPARSER_SOURCE} target="_blank" rel="noreferrer">V8 · preparser.cc ↗</a>
            <a href={V8_KEYWORDS_SOURCE} target="_blank" rel="noreferrer">V8 · keywords.txt ↗</a>
          </>
        )}
        {lesson.id === 'shapes' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 21 讲（按推测生成的整数加法、标记指针、Sea of Nodes 与逐步降低、内联、隐藏类与内联缓存，以及用 TurboFan 编译解释器的内置函数）。这一页讲其中的隐藏类、内联缓存和标记值。同一天核对的源码取自 Node 22 所带的 V8：ic.cc（一处代码怎样从一种变成几种、再变成太多）、map.cc 与 map.h（隐藏类怎样添属性）、runtime-object.cc（删除属性）、stub-cache.h（合用的表）。用来对照的是 Node 22 的 %HaveSameMap、--log-ic、--trace-deopt 和 --print-opt-code，以及 Python 3.13 的 dis。五种做法的对照、读内存的数法和图形由本站编写，没有复制原书的图。')}</small>
            <a href={V8_IC_REFERENCE} target="_blank" rel="noreferrer">V8 · ic.cc ↗</a>
            <a href={V8_MAP_REFERENCE} target="_blank" rel="noreferrer">V8 · map.h ↗</a>
            <a href={V8_PROPERTIES_REFERENCE} target="_blank" rel="noreferrer">V8 · Fast properties ↗</a>
            <a href={V8_POINTER_REFERENCE} target="_blank" rel="noreferrer">V8 · Pointer compression ↗</a>
            <a href={PYTHON_ADAPTIVE_REFERENCE} target="_blank" rel="noreferrer">Python · PEP 659 ↗</a>
          </>
        )}
        {lesson.id === 'macro' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 36 讲（元编程的含义、Meta 的四个层次、按材料和按时机的两种分类，以及 Java、Python、Lisp、C++ 的做法）。同一天核对的源码与文档：GCC 的 libcpp/macro.cc 与 Clang 的 PPMacroExpansion.cpp（先展开实参，再替换，再扫描一遍；宏在自己里面不再展开）、Rust 的 rustc_span/hygiene.rs（局部变量按宏定义的地方找，其余按使用的地方找）、Julia 手册的 Metaprogramming 一章与 macroexpand.scm（给宏的局部变量改新名字，esc 可以放行）。用来对照的工具有 gcc 13、clang 18、rustc、SBCL 2.2.9 和 Node 22。五种做法的对照、程序格式和图形由本站编写，没有复制原书的图。')}</small>
            <a href={GCC_MACRO_REFERENCE} target="_blank" rel="noreferrer">GCC · libcpp/macro.cc ↗</a>
            <a href={CLANG_MACRO_REFERENCE} target="_blank" rel="noreferrer">Clang · PPMacroExpansion.cpp ↗</a>
            <a href={RUST_HYGIENE_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_span/hygiene.rs ↗</a>
            <a href={JULIA_MACRO_REFERENCE} target="_blank" rel="noreferrer">Julia · Metaprogramming ↗</a>
            <a href={JULIA_EXPAND_REFERENCE} target="_blank" rel="noreferrer">Julia · macroexpand.scm ↗</a>
          </>
        )}
        {lesson.id === 'desugar' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 12 讲（去除语法糖的四个阶段、foreach 循环怎样改写、从语法树生成字节码、常数的大小怎样影响指令，以及 Java 编译器顺手做的几种优化）。同一天核对的源码：OpenJDK 的 Lower.java（遍历数组、遍历列表、装箱后的复合赋值和加一、断言怎样改写，哪些部分要先存进临时变量）、Gen.java 与 Items.java（一边走树一边写字节码，常数按大小挑指令，跳转先记下来等位置定了再填）、CompileStates.java（各阶段的次序）、缺陷 JDK-8204322、Rust 的 rustc_ast_lowering/expr.rs（for 改写成 loop 加 match），以及 C# 编译器的 LocalRewriter_ForEachStatement.cs 与 LocalRewriter_CompoundAssignmentOperator.cs。程序格式与 (let … in …) 的显示方式是本页的约定。')}</small>
            <a href={JAVAC_LOWER_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Lower.java ↗</a>
            <a href={JAVAC_GEN_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Gen.java ↗</a>
            <a href={JAVAC_ITEMS_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Items.java ↗</a>
            <a href={JAVAC_STATES_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · CompileStates.java ↗</a>
            <a href={JAVAC_TWICE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · JDK-8204322 ↗</a>
            <a href={RUST_LOWERING_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_ast_lowering/expr.rs ↗</a>
            <a href={ROSLYN_FOREACH_REFERENCE} target="_blank" rel="noreferrer">C# · LocalRewriter_ForEachStatement.cs ↗</a>
            <a href={ROSLYN_COMPOUND_REFERENCE} target="_blank" rel="noreferrer">C# · LocalRewriter_CompoundAssignmentOperator.cs ↗</a>
          </>
        )}
        {lesson.id === 'variance' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 37 讲。这一页讲后一半：子类型，不变、协变和逆变，上界，数组的协变，以及 Julia 按子类型关系分派。同一天核对的源码与文档：rustc 开发指南的 variance.md（只看类型的定义，从字段算出每个类型参数的型变，反复算到不再变化）、OpenJDK 的 Types.java（javac 判断子类型的代码；数组按元素类型判断）与 bytecodeInterpreter.cpp（往对象数组里存一个引用时，先核对它是不是元素类型的子类，不是就抛出 ArrayStoreException）、Kotlin 的 generics.md（声明处型变与使用处型变）、.NET 的 covariance-and-contravariance.md（只有接口和委托的类型参数能标 out 和 in）、Dart 语言规范 dartLangSpec.tex（类型参数一律协变，往列表里添加时要在运行时核对）、TypeScript 的 Type Compatibility（写明了哪些地方是故意放宽的）、Julia 的 types.md（类型参数不变，Point{<:Real} 相当于协变）。javac、rustc、tsc、g++ 和 go 实际运行过；Kotlin、C#、Dart、Scala 和 Julia 只读了文档，没有运行。本页的方言、五种规则的划分和核对次数的数法是本项目的约定。')}</small>
            <a href={RUSTC_VARIANCE_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc-dev-guide/variance.md ↗</a>
            <a href={JAVAC_SUBTYPE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Types.java ↗</a>
            <a href={JVM_AASTORE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · bytecodeInterpreter.cpp ↗</a>
            <a href={KOTLIN_GENERICS_REFERENCE} target="_blank" rel="noreferrer">Kotlin · generics.md ↗</a>
            <a href={DOTNET_VARIANCE_REFERENCE} target="_blank" rel="noreferrer">.NET · covariance-and-contravariance.md ↗</a>
            <a href={DART_SPEC_REFERENCE} target="_blank" rel="noreferrer">Dart · dartLangSpec.tex ↗</a>
            <a href={TYPESCRIPT_COMPAT_REFERENCE} target="_blank" rel="noreferrer">TypeScript · Type Compatibility.md ↗</a>
            <a href={JULIA_TYPES_REFERENCE} target="_blank" rel="noreferrer">Julia · types.md ↗</a>
          </>
        )}
        {lesson.id === 'generics' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 37 讲（类型擦除、具体化、用模板实现泛型、型变，以及 Julia 怎样分派）。这一页讲前一半，怎样实现泛型；型变在实验 60。编译器的做法来自 2026-12-22 核对的源码与文档：Rust 的 collector.rs（从不带类型参数的代码出发，一份份找出要做的副本；同一个函数套得太深就当作停不下来，报错）、Go 的 generics-implementation-dictionaries-go1.18.md（底层类型相同或者都是指针的才合用一份，字典在编译时排好）、.NET 的 shared-generics.md（只有引用类型合用一份，值类型各做各的）、Swift 的 TypeMetadata.rst 与 OptimizationTips.rst（类型自带一张表，写着大小和怎样复制；一份代码可以给任何 T 用，看得见函数体时再专门做一份）、GHC 的 Specialise.hs（传字典，再把知道的字典代进去）、OpenJDK 的 TransTypes.java（擦除类型，插入类型核对和桥接方法）、C++ 标准草案的 templates.tex（模板无限实例化是未定义行为，编译器可以设上限）。单态化、按布局合用和类型擦除的结果，与 g++、clang++、rustc、go 和 javac 的实际输出对照过；.NET、Swift 和 GHC 只读了文档，没有运行。本页的泛型方言、五种做法的划分和指令的数法是本项目的约定。')}</small>
            <a href={RUST_COLLECTOR_REFERENCE} target="_blank" rel="noreferrer">Rust · rustc_monomorphize/collector.rs ↗</a>
            <a href={GO_SHAPE_REFERENCE} target="_blank" rel="noreferrer">Go · generics-implementation-dictionaries-go1.18.md ↗</a>
            <a href={DOTNET_SHARED_REFERENCE} target="_blank" rel="noreferrer">.NET · shared-generics.md ↗</a>
            <a href={SWIFT_METADATA_REFERENCE} target="_blank" rel="noreferrer">Swift · TypeMetadata.rst ↗</a>
            <a href={SWIFT_TIPS_REFERENCE} target="_blank" rel="noreferrer">Swift · OptimizationTips.rst ↗</a>
            <a href={GHC_SPECIALISE_REFERENCE} target="_blank" rel="noreferrer">GHC · Specialise.hs ↗</a>
            <a href={JAVAC_ERASURE_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · TransTypes.java ↗</a>
            <a href={CPP_TEMPLATES_REFERENCE} target="_blank" rel="noreferrer">C++ · templates.tex ↗</a>
          </>
        )}
        {lesson.id === 'coroutine' && (
          <>
            <small>{T('概念来源：2026-12-24 单页读取原书第 34 讲（协程的特点与运行原理、有栈与无栈、对称与非对称、各语言的实现）。编译器的做法来自 2026-12-22 核对的源码：LLVM 的 Coroutines.md 与 CoroFrame.cpp（协程帧里放跨过挂起点的值；生存期不重叠的 alloca 合用一格）、Rust 的 coroutine.rs 与 layout.rs（跨过挂起点还活着的局部变量放进结构体，按状态号跳转；同时存活的不能重叠）、Roslyn 的 IteratorAndAsyncCaptureWalker.cs（在 yield 和 await 处把变量都标成没赋值，读到没赋值的就要提升到状态机里；调试版本多留一些）、Kotlin 的 coroutines-codegen.md（挂起前存、恢复后取，不存死变量，引用字段清成 null，每次从第一个字段放起）、GCC 的 coroutines.cc（register_local_var_uses 给每个局部变量留位置）、V8 的 interpreter-generator.cc（SuspendGenerator 把形参和寄存器存进生成器对象）、CPython 的 genobject.c（生成器自带栈帧 gi_iframe）、Go 的 stack.go（stackMin 是 2048 字节）。C++20 协程的帧大小用 clang 18.1 与 g++ 13.3 实际量得。虚拟线程、用信号停下 goroutine、在另一个线程里恢复协程这三条，于 2026-12-24 对照 OpenJDK 的 Thread.java、Go 的 preempt.go 和 C++ 标准草案的 support.tex。本页的 gen 方言、六个版本的划分和存取次数的数法是本项目的约定。')}</small>
            <a href={LLVM_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">LLVM · Coroutines.md ↗</a>
            <a href={LLVM_CORO_FRAME_REFERENCE} target="_blank" rel="noreferrer">LLVM · CoroFrame.cpp ↗</a>
            <a href={RUST_COROUTINE_REFERENCE} target="_blank" rel="noreferrer">Rust · coroutine/layout.rs ↗</a>
            <a href={ROSLYN_CAPTURE_REFERENCE} target="_blank" rel="noreferrer">Roslyn · IteratorAndAsyncCaptureWalker.cs ↗</a>
            <a href={KOTLIN_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">Kotlin · coroutines-codegen.md ↗</a>
            <a href={GCC_COROUTINES_REFERENCE} target="_blank" rel="noreferrer">GCC · coroutines.cc ↗</a>
            <a href={V8_GENERATOR_REFERENCE} target="_blank" rel="noreferrer">V8 · interpreter-generator.cc ↗</a>
            <a href={CPYTHON_GENERATOR_REFERENCE} target="_blank" rel="noreferrer">CPython · genobject.c ↗</a>
            <a href={GO_STACK_REFERENCE} target="_blank" rel="noreferrer">Go · runtime/stack.go ↗</a>
            <a href={GO_PREEMPT_SOURCE_REFERENCE} target="_blank" rel="noreferrer">Go · runtime/preempt.go ↗</a>
            <a href={JAVA_THREAD_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · Thread.java ↗</a>
            <a href={CPP_RESUMPTION_REFERENCE} target="_blank" rel="noreferrer">C++ · support.tex ↗</a>
          </>
        )}
        {lesson.id === 'precedence' && (
          <>
            <small>{T('概念来源：沿用 2026-11-18 通过缓存脚本单页重读原书第 03 讲的记录（产生式写法、左递归及改写、LL(1) 与 LR 的直观介绍），这次没有重新读取原书；记录里没有提到运算符优先级解析。这部分来自 2026-12-22 核对的源码与手册：Go 的 parser.go 与 token.go（二元运算符 5 级；parseBinaryExpr 带最低优先级，右边用 oprec + 1 去读）、OpenJDK 的 JavacParser.java（类注释：为了效率，二元运算用运算符优先级的办法解析；term2Rest 的 odStack 与 opStack）、GCC 的 c-parser.cc（c_parser_binary_expression 的注释：用运算符优先级解析，栈里的优先级严格递增）、Clang 的 ParseExpr.cpp（ParseRHSOfBinaryExpression；只有赋值和条件运算右结合）、V8 的 parser-base.h（二元运算符里只有 ** 右结合；一元表达式直接写在 ** 前面要报错）、GNU Bison 手册 bison.texi 的 Operator Precedence 一节（%left、%right、%nonassoc、%precedence、%prec；冲突时怎样比较），以及 CPython 的 python.gram（一级一条规则，** 的右边是 factor）。五种做法用同一张表、按定义核对每棵树、把冲突的选择从真实的 SLR(1) 表里取出来，是本项目的做法；Pratt 1973 年的论文没有读。')}</small>
            <a href={GO_PARSER_REFERENCE} target="_blank" rel="noreferrer">Go · go/parser/parser.go ↗</a>
            <a href={JAVAC_PARSER_REFERENCE} target="_blank" rel="noreferrer">OpenJDK · JavacParser.java ↗</a>
            <a href={GCC_C_PARSER_REFERENCE} target="_blank" rel="noreferrer">GCC · c-parser.cc ↗</a>
            <a href={CLANG_PARSE_EXPR_REFERENCE} target="_blank" rel="noreferrer">Clang · ParseExpr.cpp ↗</a>
            <a href={BISON_PRECEDENCE_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · bison.texi: Operator Precedence ↗</a>
            <a href={PYTHON_GRAMMAR_REFERENCE} target="_blank" rel="noreferrer">CPython · Grammar/python.gram ↗</a>
          </>
        )}
        {lesson.id === 'recovery' && (
          <>
            <small>{T('概念来源：沿用 2026-12-12 从本地缓存重读原书第 03 讲 LR 部分的记录（LR 的缺点是不利于输出全面的编译错误信息），这次没有重新读取原书；以前几次重读第 03 讲的记录里没有错误恢复的具体做法。这部分来自 2026-12-21 核对的 GNU Bison 手册与源码：bison.texi 的 Error Recovery 一节（碰到语法错误就结束程序通常不能接受；error 记号与 stmt: error ;、( error ) 两种写法；先弹出状态直到能移进 error，再丢掉接不上的 Token；错误恢复的策略都是猜，猜错了一处错误会引出另一处；连着移进 3 个 Token 以后才重新报错；yyerrok、yyclearin），yacc.c 骨架里的 yyerrlab 和 yyerrlab1；以及 ANTLR 4 的 DefaultErrorStrategy.java（进入恢复以后不再报错，有 Token 匹配成功才结束；单个 Token 的删除与补上；把调用链上每一层后面能跟的 Token 合起来同步，[ ] 的例子；同一位置第二次出错至少吃掉一个 Token）。恐慌模式按 FOLLOW 集合同步是龙书第 2 版第 4.4.5 节的通行做法，这次没有重新核对。五个版本的划分、按栈同步的近似和随机输入的检查，是本项目的做法。')}</small>
            <a href={BISON_ERROR_RECOVERY_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · bison.texi: Error Recovery ↗</a>
            <a href={BISON_YACC_SKELETON_REFERENCE} target="_blank" rel="noreferrer">GNU Bison · data/skeletons/yacc.c ↗</a>
            <a href={ANTLR_ERROR_STRATEGY_REFERENCE} target="_blank" rel="noreferrer">ANTLR 4 · DefaultErrorStrategy.java ↗</a>
          </>
        )}
        {lesson.id === 'slp' && (
          <>
            <small>{T('概念来源：沿用 2026-12-13 从本地缓存重读原书第 07 讲的记录（“化零为整，向量计算”一节：SIMD 指令在一条指令里计算多个数据；超字级并行把基本块里的多个变量组成向量，不需要循环），这次没有重新读取原书。原书没有展开 SLP 的做法，这部分来自 2026-12-20 核对的 LLVM 文档与源码：Vectorizers.md 的 SLP 一节（目标是把相似、互不依赖的指令合成向量指令，读写内存、算术运算、比较都可以；A[0] = a1*(a1 + b1) 的例子；自下而上地处理代码；clang 用 -fno-slp-vectorize 关掉它），以及 SLPVectorizer.cpp（开头的说明：先找能合成向量写的相邻写，再顺着 use-def 链建一棵树，找到划算的树才向量化，思路来自 Rosen、Nuzman、Zaks 的论文 Loop-Aware SLP in GCC；-slp-threshold 默认是 0，代价小于它的相反数才向量化；候选宽度从最大的开始一半一半地减；排不出调度的一组只好拼起来；树外还要用的值要取出来；重复的值先去重，再用 shuffle 复制；调换操作数的打分来自 Porpodas 等人在 CGO 2018 的论文 Look-ahead SLP）。两篇论文本身没有读。直线代码方言、只数条数的代价、六个版本的划分、只比一层的调换操作数和执行后的核对，是本项目的做法。')}</small>
            <a href={LLVM_SLP_DOCS_REFERENCE} target="_blank" rel="noreferrer">LLVM · Vectorizers.md: The SLP Vectorizer ↗</a>
            <a href={LLVM_SLP_VECTORIZER_REFERENCE} target="_blank" rel="noreferrer">LLVM · SLPVectorizer.cpp ↗</a>
          </>
        )}
        {lesson.id === 'locks' && (
          <>
            <small>{T('概念来源：沿用 2026-12-11 从本地缓存重读原书第 15 讲的记录（逃逸分析一节：线程安全的类每次操作都要加锁，对象不会被别的线程拿到时可以去掉；ArgEscape 的对象不能放进栈帧，却能做锁消除），这次没有重新读取原书。原书没有展开锁粗化和嵌套的锁，这两部分来自 2026-12-20 核对的 HotSpot C2 源码：escape.cpp（锁住的对象不是全局逃逸、加锁和解锁成对，才去掉）、callnode.cpp（锁节点的 Regular、NonEscObj、Coarsened、Nested 四种，以及只在不成环的控制流里合并紧挨着的锁的注释）、c2_globals.hpp（EliminateLocks、EliminateNestedLocks 开关）与 objectMonitor.hpp（重入次数 _recursions）。对象方言里的 synchronized、确定的轮转调度、六个版本与执行中的互斥核对，是本项目的做法。')}</small>
            <a href={HOTSPOT_LOCK_ELIMINATION_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/escape.cpp ↗</a>
            <a href={HOTSPOT_LOCK_NODES_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/callnode.cpp ↗</a>
            <a href={HOTSPOT_LOCK_FLAGS_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · opto/c2_globals.hpp ↗</a>
            <a href={HOTSPOT_MONITOR_REFERENCE} target="_blank" rel="noreferrer">OpenJDK HotSpot · runtime/objectMonitor.hpp ↗</a>
          </>
        )}
        {lesson.id === 'burs' && (
          <>
            <small>{T('概念来源：2026-12-15 从本地缓存重读原书第 08 讲（指令选择是在功能相同的指令组合里选代价最低的；Register-Memory 与 Load-Store 架构；根据对 CPU 的描述生成代码生成器；算法有树覆盖、BURS 等）与第 07 讲（x * 9 等于 x 左移 3 位再加 x），并抓取一次第 16 讲（Graal 从树根按规则匹配，HotSpot 的 C2 用 BURS）；补充核对威斯康星大学 CS 701 第 15 讲的讲义（树文法、标记、状态与归一化的代价）、1992 年的 iburg 论文（编译时做动态规划，或者提前把表做好，以及两者所占的时间）、x86 的 IMUL 与 LEA 说明，以及 Raymond Chen 关于 ARM 常数与算术指令的文章。Arm 官方手册的网页没有读到正文，没有引用。本页的语言、规则表、代价和四个版本为教学设计。')}</small>
            <a href={BURS_LECTURE_REFERENCE} target="_blank" rel="noreferrer">UW–Madison CS 701 · Instruction Selection / BURS (PDF) ↗</a>
            <a href={IBURG_REFERENCE} target="_blank" rel="noreferrer">Fraser, Hanson, Proebsting · iburg (PDF) ↗</a>
            <a href={X86_IMUL_REFERENCE} target="_blank" rel="noreferrer">x86 · IMUL ↗</a>
            <a href={X86_LEA_REFERENCE} target="_blank" rel="noreferrer">x86 · LEA ↗</a>
            <a href={ARM_CONSTANTS_REFERENCE} target="_blank" rel="noreferrer">The Old New Thing · ARM constants ↗</a>
            <a href={ARM_ARITHMETIC_REFERENCE} target="_blank" rel="noreferrer">The Old New Thing · ARM arithmetic ↗</a>
          </>
        )}
        {lesson.id === 'typeinfer' && (
          <>
            <small>{T('概念来源：2026-12-13 从本地缓存重读原书第 04 讲（类型分析和处理：现代语言普遍增加了类型推断的能力；属性计算既能做类型检查，也能做类型推断，变量的类型可以从声明语句的右边推断出来）；补充核对 Wikipedia 的 Hindley–Milner type system 与 Occurs check，以及 OCaml 手册里的值限制。四种做法的对照和执行时的核对是本项目的做法。')}</small>
            <a href={HM_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Hindley–Milner type system ↗</a>
            <a href={OCCURS_REFERENCE} target="_blank" rel="noreferrer">Wikipedia · Occurs check ↗</a>
            <a href={OCAML_POLY_REFERENCE} target="_blank" rel="noreferrer">OCaml · Polymorphism and its limitations ↗</a>
          </>
        )}
        {lesson.id === 'machines' && (
          <>
            <small>{T('概念来源：2026-12-09 单页读取原书第 05 讲（物理机与虚拟机、栈机与寄存器机、2 + 3 * 5 的栈机代码、寄存器机省去 push 指令）；补充核对 JVM 规范的栈帧结构与 Lua 5.0 实现论文的寄存器式虚拟机。两种代码的生成方式与字节编码是本项目的教学约定。')}</small>
            <a href={JVM_FRAMES_REFERENCE} target="_blank" rel="noreferrer">JVM Specification · 2.6 Frames ↗</a>
            <a href={LUA_VM_REFERENCE} target="_blank" rel="noreferrer">The Implementation of Lua 5.0 ↗</a>
          </>
        )}
        {lesson.id === 'tailcall' && (
          <>
            <small>{T('概念来源：2026-12-09 从本地缓存重读原书第 07 讲的“思路 7：减少过程调用的开销”（尾调用和尾递归优化、尾递归转化为循环、叶子程序优化）；补充核对 GCC 的 -foptimize-sibling-calls 与 x86-64 psABI 的 red zone。尾调用的判定形状、把打印算作调用和逐条翻译的机器代码是本项目的教学约定。累积参数来自原书第 39 讲（2026-12-27 补上），改之前的证明是本项目加的。')}</small>
            <a href={TAIL_CALL_REFERENCE} target="_blank" rel="noreferrer">GCC · -foptimize-sibling-calls ↗</a>
            <a href={SYSV_ABI_REFERENCE} target="_blank" rel="noreferrer">x86-64 psABI · System V AMD64 ↗</a>
          </>
        )}
        {lesson.id === 'flowopt' && (
          <small>{T('概念来源：2026-12-09 从本地缓存重读原书第 07 讲（循环展开与 sum = sum + i 示例；对控制流做优化的七种方法，其中循环简化、拉直和反分支在本实验）。只挪只做比较的条件、轮数要由条件常量传播证明、展开后新循环的界在编译时算好、拉直只删跳到下一条的 goto 和没人跳转的标签，是本项目为保持输出与错误一致而定的做法，未另找外部资料核对。')}</small>
        )}
        {lesson.id === 'pre' && (
          <small>{T('概念来源：2026-12-08 从本地缓存重读原书第 07 讲（值编号与全局值编号、w、x 的例子、部分冗余消除与 x + 4 的例子、代码提升）。在没算过的入边上补算、拆分关键边、可能报错的计算不越过输出和其他可能报错的指令，以及沿支配树、遇到回边就当作新值的值编号，是本项目为保持输出与错误一致而定的做法，未另找外部资料核对。')}</small>
        )}
        {lesson.id === 'lcm' && (
          <>
            <small>{T('概念来源：沿用 2026-12-08 从本地缓存重读原书第 07 讲的记录（部分冗余消除与 x + 4 的例子；代码提升：then 和 else 都算了 z = x + y，就提到 if 前面只写一次），这次没有重新读取原书。原书没有展开懒惰代码移动，这部分来自 2026-12-20 核对的 GCC 源码与手册：lcm.cc（开头的说明：一套通用的懒惰代码移动例程，可以用于传统的部分冗余消除、寄存器保存与恢复的放置、load/store 的移动等，结点不一定是基本块；antin 与 antout、earliest、later 与 laterin、insert 与 delete 的边上公式）、tree-ssa-pre.cc（GCC 的 PRE 在值编号上做；代码提升要满足的五个条件，第四个条件防止提得离用的地方太远，SPEC 和 CSiBE 上的实验显示提得太远会有更多溢出）与 invoke.texi（-fcode-hoisting 在 -O2 及以上默认打开，主要用来减小代码，也常常让代码更快）。最早放置和懒惰代码移动这两个名字出自 Knoop、Rüthing、Steffen 1992 年的论文，论文本身没有读。指令级的流图、可能报错的计算不越过输出与其他可能报错的计算、只在有限步内一定算到时才算预期、代码提升的简化条件、六个版本的划分和执行后的核对，是本项目的做法。')}</small>
            <a href={GCC_LCM_REFERENCE} target="_blank" rel="noreferrer">GCC · lcm.cc ↗</a>
            <a href={GCC_PRE_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-pre.cc ↗</a>
            <a href={GCC_INVOKE_REFERENCE} target="_blank" rel="noreferrer">GCC · invoke.texi: -fcode-hoisting ↗</a>
          </>
        )}
        {lesson.id === 'ivelim' && (
          <>
            <small>{T('概念来源：沿用 2026-12-07 通过缓存脚本单页重读原书第 07 讲的记录（循环优化中的归纳变量与强度折减、j = 2 * i 示例），这次没有重新读取原书。原书没有展开归纳变量消除，这部分来自 2026-12-21 核对的源码：GCC 的 tree-ssa-loop-ivopts.cc（开头的说明：这一遍包括强度削减、归纳变量合并和归纳变量消除；循环检查里的比较是它要处理的一类用处；按用处、变量和寄存器压力的代价挑选一组归纳变量；may_eliminate_iv 要求候选变量的周期大于退出条件成立的轮数）、tree-scalar-evolution.cc（final_value_replacement_loop：不知道循环转几轮，就不能替换出口值），LLVM 的 IndVarSimplify.cpp（开头的说明：退出条件规范成拿计数器和出口值比较，循环之外的用处改在循环外算；linearFunctionTestReplace）与 ADCE.cpp（开头的说明：乐观地假定所有指令都是死的，直到证明不是，能删掉别的无用代码删除抓不到的、特别是循环里的计算；不打开删除循环时，带回边的跳转一律当作有用）。从强度削减留下的保存变量换掉检查、负数乘数时反转不等号、按初值步长和界算出口值、只有取值区间证明过的更新才不算起点、两种删除的对照和六个版本的执行核对，是本项目的做法。')}</small>
            <a href={GCC_IVOPTS_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-loop-ivopts.cc ↗</a>
            <a href={GCC_SCEV_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-scalar-evolution.cc ↗</a>
            <a href={LLVM_INDVARS_REFERENCE} target="_blank" rel="noreferrer">LLVM · IndVarSimplify.cpp ↗</a>
            <a href={LLVM_ADCE_REFERENCE} target="_blank" rel="noreferrer">LLVM · ADCE.cpp ↗</a>
          </>
        )}
        {lesson.id === 'reassoc' && (
          <>
            <small>{T('概念来源：沿用 2026-12-07 通过缓存脚本单页重读原书第 07 讲的记录（代数化简、循环优化），这次没有重新读取原书；以前的记录里没有提到重新结合，所以不说原书讲过它。这部分来自 2026-12-22 核对的源码与手册：LLVM 的 Reassociate.cpp（开头的说明：换成有利于常量传播、公共子表达式消除、循环外提和部分冗余消除的顺序，4 + (x + 5) 变成 x + (4 + 5)；等级按逆后序往上排；提公因数；配对表与 a*b*c*d*e 的例子）和 Local.cpp 的 OverflowTracking::applyFlags（原来的加法都带 nsw，各项又都不是负数或者都带 nuw，重排以后才留着 nsw），GCC 的 tree-ssa-reassoc.cc（can_reassociate_type_p：只处理会回绕的整数、不饱和的定点数和打开了 -fassociative-math 的浮点数；undistribute_ops_list；循环里的累加变量排到最后；get_reassociation_width）与 invoke.texi（-fassociative-math 的说明和 (x + 2**52) - 2**52）。先用区间分析证明再改、各项正负一致时只看最后的和、六个版本的划分、32 位回绕的对照和执行后的核对，是本项目的做法。')}</small>
            <a href={LLVM_REASSOCIATE_REFERENCE} target="_blank" rel="noreferrer">LLVM · Reassociate.cpp ↗</a>
            <a href={LLVM_OVERFLOW_TRACKING_REFERENCE} target="_blank" rel="noreferrer">LLVM · Local.cpp: OverflowTracking ↗</a>
            <a href={GCC_REASSOC_REFERENCE} target="_blank" rel="noreferrer">GCC · tree-ssa-reassoc.cc ↗</a>
            <a href={GCC_REASSOC_FLAGS_REFERENCE} target="_blank" rel="noreferrer">GCC · invoke.texi: -fassociative-math ↗</a>
          </>
        )}
        {lesson.id === 'gc' && (
          <small>{T('概念来源：2026-11-22 通过缓存脚本单页读取原书第 32 讲（可达性、标记-清除、标记-整理、停止-拷贝、引用计数与 Python 循环检测、三色标记）；堆模型为本项目的教学简化。')}</small>
        )}
        {lesson.id === 'schedule' && (
          <small>{T('概念来源：2026-11-22 从本地缓存重读原书第 08 讲的指令排序与窥孔优化两节；延迟数值、关键路径优先级与精确异常约定是本项目的教学模型，未另找外部资料核对。')}</small>
        )}
        {lesson.id === 'functions' && (
          <>
            <small>{T('补充概念核对：2026-11-21 · 调用约定、返回地址与活动记录；第 06 讲作为字节码概念入口')}</small>
            <a href={CALL_STACK_REFERENCE} target="_blank" rel="noreferrer">Cornell CS 3410 · Calling Conventions ↗</a>
            <a href={CALL_FRAMES_REFERENCE} target="_blank" rel="noreferrer">Crafting Interpreters · Calls and Functions ↗</a>
          </>
        )}
      </div>
    </article>
  );
}
function Recall({
  lesson,
  note,
  onNote,
  completed,
  toggleComplete,
  storageError,
}: {
  lesson: Lesson;
  note: string;
  onNote: (text: string) => void;
  completed: boolean;
  toggleComplete: () => void;
  storageError: boolean;
}) {
  const [answer, setAnswer] = useState<number | undefined>();
  const [showReference, setShowReference] = useState(false);
  return (
    <div className="recall-page">
      <section className="quiz-card">
        <div className="eyebrow">{T('QUICK CHECK / 快速核对')}</div>
        <h2>{lesson.quiz.question}</h2>
        <div className="quiz-options">
          {lesson.quiz.options.map((option, index) => (
            <button
              key={option}
              className={answer === index ? 'chosen' : ''}
              aria-pressed={answer === index}
              onClick={() => setAnswer(index)}
            >
              <span>{String.fromCharCode(65 + index)}</span>
              {option}
            </button>
          ))}
        </div>
        {answer !== undefined && (
          <div
            className={`quiz-feedback ${answer === lesson.quiz.correct ? 'correct' : ''}`}
            role="status"
          >
            <strong>{answer === lesson.quiz.correct ? T('✓ 判断正确') : T('再想一想')}</strong>
            <p>{lesson.quiz.explain}</p>
          </div>
        )}
      </section>
      <section className="recall-card">
        <div className="eyebrow">{T('TEACH IT BACK / 用自己的话')}</div>
        <h2>{T('现在，把原理讲给自己听。')}</h2>
        <p>{lesson.challenge}</p>
        <label className="sr-only" htmlFor="recall-note">
          {T('{#0}的复述笔记', lesson.title)}
        </label>
        <textarea
          id="recall-note"
          value={note}
          onChange={(event) => onNote(event.target.value)}
          maxLength={20000}
          placeholder={T('试着先不看参考解释，写下你的思考……')}
        />
        <div className="note-status">
          <span>
            {storageError ? T('本地存储不可用，请复制或导出备份') : T('自动保存在此浏览器 · 不上传')}
          </span>
          <button
            className="text-button"
            onClick={() => setShowReference(!showReference)}
            aria-expanded={showReference}
          >
            {showReference ? T('收起参考解释 ↑') : T('展开参考解释 ↓')}
          </button>
        </div>
        {showReference && <div className="reference-answer">{lesson.answer}</div>}
        <button
          className={`button ${completed ? 'secondary' : 'primary'}`}
          onClick={toggleComplete}
        >
          {completed ? T('✓ 已复习 · 点击撤销') : T('我能解释了，标记已复习 ✓')}
        </button>
      </section>
    </div>
  );
}
