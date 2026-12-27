import type { Stage } from '../compiler/model';
import { glossary, type GlossaryEntry } from './glossary';

/**
 * Terms an earlier lab explains and a lab's notebook leans on, so a reader who starts in the middle
 * (from the search, a learning route or a shared link) can recall them first. Picked by hand, at most
 * eight, keyed by the glossary's standard English name so every language resolves the same entries.
 * recap.test.ts checks that each one is really used in the lab and explained in an earlier lab.
 */
const picks: Record<Stage, string[]> = {
  lex: [],
  parse: ['Token'],
  semantic: ['Expression', 'Syntax analysis (parsing)', 'Statement', 'Declaration'],
  ir: ['Expression', 'Declaration', 'Scope', 'Binding'],
  optimize: ['Literal', 'Safe integer range'],
  vm: ['Operand', 'Label', 'Jump'],
  cfg: ['Intermediate representation (IR)', 'Label', 'Jump', 'Virtual machine (VM)'],
  dataflow: ['Constant propagation', 'Basic block', 'Predecessor', 'Successor', 'Control-flow graph (CFG)', 'Back edge', 'Loop header'],
  dominance: ['Predecessor', 'Successor', 'Control-flow graph (CFG)', 'Back edge', 'Loop header', 'Dataflow analysis', 'Fixed point'],
  automata: ['Scanner', 'Token', 'Finite automaton', 'Keyword', 'Identifier', 'Longest match'],
  grammar: ['Token', 'Grammar', 'Recursive descent', 'Left associativity', 'Stack', 'Fixed point', 'Nondeterministic finite automaton', 'Backtracking'],
  lr: ['Token', 'Grammar', 'Stack', 'Deterministic finite automaton', 'Production', 'Start symbol', 'Conflict', 'Left recursion'],
  ssa: ['Stack', 'Predecessor', 'Back edge', 'Loop header', 'Live', 'Dominance', 'Dominator tree', 'Dominance frontier'],
  minimize: ['Scanner', 'Token', 'Longest match', 'Empty string', 'Accepting state', 'Nondeterministic finite automaton', 'Deterministic finite automaton', 'Subset construction'],
  outssa: ['Temporary', 'Label', 'Jump', 'Bytecode', 'Predecessor', 'Successor', 'Static single assignment (SSA)', 'Phi function'],
  functions: ['Recursion', 'Scope', 'Arithmetic overflow', 'Bytecode', 'Stack', 'Operand stack', 'Program counter (PC)', 'Local-variable table'],
  regalloc: ['Arithmetic overflow', 'Three-address code', 'Stack', 'Basic block', 'Live'],
  schedule: ['Arithmetic overflow', 'Observable behavior', 'Basic block', 'Register', 'Spill', 'Stack slot'],
  cse: ['Arithmetic overflow', 'Three-address code', 'Basic block', 'Loop header', 'Fact', 'Fixed point', 'Forward analysis', 'Natural loop'],
  gc: ['Stack', 'Register'],
  ssaopt: ['Fact', 'Conditional constant propagation', 'Fixed point', 'Live', 'Static single assignment (SSA)', 'Phi function', 'Parallel copy', 'Interference graph'],
  codegen: ['Safe integer range', 'Three-address code', 'Post-order traversal', 'Live', 'Stack frame', 'Register', 'Spill', 'Interference graph'],
  interproc: ['Recursion', 'Arithmetic overflow', 'Intermediate representation (IR)', 'Conditional constant propagation', 'Function', 'Parameter', 'Argument', 'Return value'],
  attribute: ['Abstract syntax tree (AST)', 'Recursive descent', 'Semantic analysis', 'Symbol table', 'Type checking', 'Post-order traversal', 'Production', 'Reduce'],
  loopopt: ['Safe integer range', 'Jump', 'Bytecode', 'Conditional constant propagation', 'Dominance', 'Natural loop', 'Loop-invariant code motion'],
  contextfree: ['Extended Backus–Naur form (EBNF)', 'Regular expression (regex)', 'Nondeterministic finite automaton', 'Subset construction', 'Production', 'Start symbol', 'Rightmost derivation', 'Ambiguity'],
  irforms: ['Abstract syntax tree (AST)', 'Three-address code', 'Temporary', 'Post-order traversal', 'Bytecode', 'Basic block', 'Value numbering', 'Assembly'],
  pdg: ['Basic block', 'Successor', 'Control-flow graph (CFG)', 'Back edge', 'Reaching definitions', 'Dominance', 'Immediate dominator', 'Dominator tree'],
  flowopt: ['Jump', 'Basic block', 'Conditional constant propagation', 'Arithmetic overflow', 'Algebraic simplification', 'Induction variable', 'Strength reduction', 'Loop inversion'],
  machines: ['Virtual machine (VM)', 'Bytecode', 'Operand stack', 'Local-variable table', 'Post-order traversal', 'Stack frame', 'Register', 'Register machine'],
  activation: ['Recursion', 'Scope', 'Argument', 'Return value', 'Stack frame', 'Call stack', 'Heap', 'Calling convention'],
  escape: ['Fixed point', 'Conservative', 'Stack frame', 'Register', 'Heap', 'Reference', 'Garbage collection (GC)', 'Inlining'],
  gengc: ['Garbage collection (GC)', 'Root', 'Heap', 'Tri-color marking', 'Stop-and-copy', 'Mark-compact', 'Safepoint'],
  speculate: ['Bytecode', 'Operand stack', 'Three-address code', 'Temporary', 'Conditional constant propagation', 'Dead code elimination', 'Inlining', 'Escape analysis'],
  vectorize: ['Basic block', 'Register', 'True dependence (RAW)', 'Anti-dependence (WAR)', 'Output dependence (WAW)', 'Loop unrolling'],
  bounds: ['Loop header', 'Undefined behavior', 'Induction variable', 'Vectorization'],
  backtrack: ['Backtracking', 'Production', 'FIRST set', 'FOLLOW set', 'LL(1)', 'Conflict', 'Left recursion'],
  closure: ['Scope', 'Stack frame', 'Heap', 'Garbage collection (GC)', 'Static data area', 'Nested function', 'Access link', 'Escape analysis'],
  typeinfer: ['Semantic analysis', 'Type checking', 'Conservative', 'Parameter', 'Argument', 'Return value', 'Synthesized attribute'],
  flowcheck: ['Semantic analysis', 'Statement', 'Control flow', 'Dataflow analysis', 'Return value'],
  refcount: ['Scope', 'Live', 'Parameter', 'Argument', 'Return value', 'Reference', 'Reference counting', 'Escape analysis'],
  safepoint: ['Garbage collection (GC)', 'Root', 'Heap', 'Stop-and-copy', 'Safepoint', 'Stop-the-world (STW)', 'Live', 'Back edge'],
  devirt: ['Inlining', 'Profiling', 'Deoptimization', 'Recursion', 'Return value'],
  alias: ['Dataflow analysis', 'Fixed point', 'Parameter', 'Argument', 'Return value', 'Register', 'Undefined behavior', 'Alias analysis'],
  concurrent: ['Heap', 'Root', 'Tri-color marking', 'Safepoint', 'Stop-the-world (STW)', 'Write barrier', 'Incremental collection', 'Floating garbage'],
  locks: ['Parameter', 'Argument', 'Inlining', 'Escape analysis', 'Lock elimination', 'Atomic operation'],
  ivelim: ['Induction variable', 'Strength reduction', 'Live', 'Reaching definitions', 'Dead code elimination', 'Register pressure', 'Reference counting', 'Mark-sweep'],
  reassoc: ['Arithmetic overflow', 'Undefined behavior', 'Constant folding', 'Common subexpression elimination (CSE)', 'Loop-invariant code motion', 'Constant propagation'],
  lcm: ['Critical edge', 'Spill', 'Register pressure', 'Available expression', 'Partial redundancy', 'Loop-invariant code motion', 'Loop inversion', 'Partial redundancy elimination (PRE)'],
  slp: ['Basic block', 'True dependence (RAW)', 'Anti-dependence (WAR)', 'Output dependence (WAW)', 'Loop unrolling', 'SIMD (single instruction, multiple data)', 'Vectorization'],
  burs: ['Three-address code', 'Production', 'Nonterminal', 'Register', 'Maximal munch', 'Strength reduction', 'Directed acyclic graph (DAG)'],
  precedence: ['Recursive descent', 'Left associativity', 'Production', 'Nonterminal', 'Shift', 'Reduce', 'Simple LR(1)', 'Ambiguity'],
  generics: ['Parameter', 'Argument', 'Heap', 'Boxing', 'Indirect call', 'Recursion'],
  desugar: ['Constant folding', 'Bytecode', 'Operand stack', 'Temporary', 'Boxing', 'Type erasure'],
  macro: ['Abstract syntax tree (AST)', 'Constant folding', 'Bytecode', 'Production', 'Inlining', 'Hygiene'],
  turbofan: ['Progressive lowering', 'Tagged value', 'Deoptimization', 'Sea of Nodes', 'Lowering', 'Feedback vector'],
  traits: ['Type inference', 'Type variable', 'Type constraint', 'Monomorphization', 'Dictionary', 'Polymorphic recursion', 'Structural induction'],
  proven: ['Peephole optimization', 'Immediate', 'Flags', 'Calling convention', 'Self-hosting', 'Contract', 'Prover', 'Induction hypothesis'],
  contracts: ['Semantic analysis', 'Type checking', 'Arithmetic overflow', 'Dataflow analysis', 'Conservative', 'Fixed point', 'Bounds check', 'Bounds-check elimination'],
  matching: ['Semantic analysis', 'Conservative', 'Backtracking', 'Directed acyclic graph (DAG)', 'Desugaring'],
  borrowck: ['Dataflow analysis', 'Fixed point', 'Live', 'Backward analysis', 'Signature', 'Alias analysis', 'Middle-level IR (MIR)', 'Ownership'],
  ownership: ['Scope', 'Basic block', 'Dataflow analysis', 'Fixed point', 'Forward analysis', 'Garbage collection (GC)', 'Reference counting', 'Middle-level IR (MIR)'],
  gosched: ['Asynchronous preemption', 'Coroutine', 'Stackful coroutine', 'Async function', 'Run queue', 'Cooperative scheduling', 'Preemptive scheduling', 'System call'],
  tiles: ['Operand', 'Register', 'Maximal munch', 'Directed acyclic graph (DAG)', 'Tree covering', 'Dynamic programming', 'Bottom-up rewrite system (BURS)'],
  lineends: ['Lexical analysis', 'Token', 'Identifier', 'Finite automaton', 'Expression', 'Statement', 'Bytecode'],
  lookahead: ['Token', 'Recursive descent', 'Backtracking', 'LL(1)', 'Left factoring', 'Longest match'],
  linking: ['Symbol table', 'Register', 'Assembly', 'Calling convention'],
  nullsafe: ['Dataflow analysis', 'Attribute', 'Type inference', 'Flow-sensitive', 'Syntactic sugar'],
  rewrite: ['Static single assignment (SSA)', 'Basic block', 'Fixed point', 'Lowering', 'Domain-specific language (DSL)'],
  exceptions: ['Virtual machine (VM)', 'Bytecode', 'Operand stack', 'Dataflow analysis', 'Call stack'],
  symtab: ['Abstract syntax tree (AST)', 'Declaration', 'Symbol table', 'Scope', 'Shadowing', 'Type checking', 'Reference resolution'],
  tiered: ['Operand stack', 'Stack frame', 'Back edge', 'Inlining', 'Profiling', 'Deoptimization'],
  pyobject: ['Operand stack', 'Stack frame', 'Heap', 'Reference counting', 'Constant table', 'Object header', 'Inline cache', 'Code object'],
  pycompile: ['Symbol table', 'Scope', 'Constant folding', 'Bytecode', 'Basic block', 'Peephole optimization', 'Stack machine', 'Free variable'],
  pgen: ['Token', 'Keyword', 'Extended Backus–Naur form (EBNF)', 'Recursive descent', 'Nondeterministic finite automaton', 'Subset construction', 'FIRST set', 'LL(1)'],
  levels: ['Bytecode', 'Operand stack', 'Reference counting', 'High-level IR (HIR)', 'Bounds check', 'Method table (vtable)', 'Class hierarchy analysis (CHA)', 'Lowering'],
  sqlquery: ['Look-ahead LR (LALR)', 'Precedence declaration', 'Scope', 'Symbol table', 'Constant propagation', 'Dynamic programming', 'Virtual machine (VM)', 'Register'],
  lazyeval: ['Recursion', 'Dataflow analysis', 'Pure function', 'Tail call', 'Generational collection', 'Write barrier', 'Free variable', 'Generator'],
  objects: ['Symbol table', 'Object header', 'Boxing', 'Method table (vtable)', 'Subtype', 'Monomorphization', 'Type erasure'],
  actors: ['Recursion', 'Bytecode', 'Stack frame', 'Register', 'Heap', 'Tail call', 'Stop-the-world (STW)', 'Lost update'],
  memmodel: ['Register', 'Loop-invariant code motion', 'Critical section', 'Lost update'],
  seanodes: ['Constant folding', 'Basic block', 'Dominator tree', 'Static single assignment (SSA)', 'Phi function', 'Loop-invariant code motion', 'Global value numbering (GVN)', 'Memory SSA'],
  specialize: ['Basic block', 'Fixed point', 'Inlining', 'Type inference', 'Monomorphization', 'Lowering', 'Type feedback', 'Multiple dispatch'],
  dispatch: ['Dispatch', 'Virtual dispatch', 'Inline cache'],
  ignition: ['Bytecode', 'Stack frame', 'Register', 'Stack machine', 'Frame pointer', 'Dispatch', 'Inline cache'],
  lazy: ['Token', 'Keyword', 'Scope', 'Bytecode', 'Stack frame', 'Heap'],
  shapes: ['Garbage collection (GC)', 'Guard', 'Deoptimization', 'Type profile'],
  variance: ['Dataflow analysis', 'Parameter', 'Type parameter', 'Type argument'],
  coroutine: ['Stack frame', 'Heap', 'Live', 'Temporary', 'Register'],
  recovery: ['Stack', 'Terminal', 'FOLLOW set', 'LL(1)', 'Shift', 'Reduce', 'Simple LR(1)', 'Look-ahead LR (LALR)'],
  memssa: ['Dominance frontier', 'Static single assignment (SSA)', 'Phi function', 'Common subexpression elimination (CSE)', 'Alias analysis', 'Dead store elimination', 'Dominator tree'],
  lalr: ['FIRST set', 'FOLLOW set', 'Conflict', 'Reduce', 'Rightmost derivation', 'Item', 'Simple LR(1)', 'Ambiguity'],
  tailcall: ['Recursion', 'Parallel copy', 'Stack frame', 'Call stack', 'Register', 'Calling convention', 'Prologue', 'Epilogue'],
  pre: ['Dominator tree', 'Static single assignment (SSA)', 'Critical edge', 'Available expression', 'Partial redundancy', 'Value numbering', 'Common subexpression elimination (CSE)', 'Loop-invariant code motion'],
};

const byName = new Map(glossary.map((entry) => [entry.english, entry]));

/** Each lab's recap, in the order the labs explain the terms. */
export const recaps = Object.fromEntries(
  Object.entries(picks).map(([stage, names]) => [
    stage,
    names
      .map((name) => {
        const entry = byName.get(name);
        if (!entry) throw new Error(`recap ${stage}: no glossary entry named ${name}`);
        return entry;
      })
      .sort((a, b) => glossary.indexOf(a) - glossary.indexOf(b)),
  ]),
) as Record<Stage, GlossaryEntry[]>;

/** The terms a lab explains for the first time, in the order its walkthrough meets them. */
export const newTerms = Object.fromEntries(
  Object.keys(picks).map((stage) => [
    stage,
    glossary.filter((entry) => entry.lab === stage).sort((a, b) => a.step - b.step),
  ]),
) as Record<Stage, GlossaryEntry[]>;
