import { T } from '../i18n';
import { tokenize } from './lexer';
import { parse } from './parser';
import { analyze } from './semantic';
import { generateIR, optimize, hasControlFlow } from './ir';
import { generateBytecode, execute } from './vm';
import { buildCFG, traceCFG } from './cfg';
import { analyzeConstants, analyzeLiveness, analyzeReachingDefinitions } from './dataflow';
import { analyzeDominance } from './dominance';
import { buildSSA } from './ssa';
import { lowerSSA } from './outssa';
import { allocateRegisters, sweepRegisters, type RegisterSettings } from './regalloc';
import { scheduleAllocation, sweepSchedules } from './schedule';
import { analyzeRedundancy } from './redundancy';
import { analyzeLoopOptimization } from './loopopt';
import { analyzePartialRedundancy } from './pre';
import { analyzeLazyCodeMotion } from './lcm';
import { analyzeInductionElimination } from './ivelim';
import { analyzeReassociation } from './reassoc';
import { analyzeIrForms } from './irforms';
import { analyzePdg } from './pdg';
import { analyzeFlowOptimization } from './flowopt';
import { analyzeMachines } from './machines';
import { optimizeSSA } from './ssaopt';
import { generateCode, sweepCodegen, type CodegenSettings } from './codegen';
import { CompileError, type Diagnostic, type OptimizationOptions } from './model';
export * from './model';
export { tokenize, parse, analyze, generateIR, optimize, generateBytecode, execute };

export function compile(source: string, options: OptimizationOptions, settings: { outOfSSA?: boolean; ssaOpt?: boolean; registers?: RegisterSettings; schedule?: boolean; redundancy?: boolean; loopopt?: boolean; pre?: boolean; lcm?: boolean; ivelim?: boolean; reassoc?: boolean; irforms?: boolean; pdg?: boolean; flowopt?: boolean; machines?: boolean; codegen?: CodegenSettings } = {}) {
  let lex: ReturnType<typeof tokenize> | undefined;
  let syntax: ReturnType<typeof parse> | undefined;
  let semantic: ReturnType<typeof analyze> | undefined;
  let ir: ReturnType<typeof generateIR> | undefined;
  let optimization: ReturnType<typeof optimize> | undefined;
  let bytecode: ReturnType<typeof generateBytecode> | undefined;
  let execution: ReturnType<typeof execute> | undefined;
  let baseline: ReturnType<typeof execute> | undefined;
  let diagnostic: Diagnostic | undefined;
  let cfg: ReturnType<typeof buildCFG> | undefined;
  let controlTrace: ReturnType<typeof traceCFG> | undefined;
  let baselineBytecode: ReturnType<typeof generateBytecode> | undefined;
  let dataflow: ReturnType<typeof analyzeConstants> | undefined;
  let liveness: ReturnType<typeof analyzeLiveness> | undefined;
  let reaching: ReturnType<typeof analyzeReachingDefinitions> | undefined;
  let dominance: ReturnType<typeof analyzeDominance> | undefined;
  let ssa: ReturnType<typeof buildSSA> | undefined;
  let outssa: ReturnType<typeof lowerSSA> | undefined;
  let regalloc: ReturnType<typeof allocateRegisters> | undefined;
  let registerSweep: ReturnType<typeof sweepRegisters> | undefined;
  let schedule: ReturnType<typeof scheduleAllocation> | undefined;
  let scheduleSweep: ReturnType<typeof sweepSchedules> | undefined;
  let redundancy: ReturnType<typeof analyzeRedundancy> | undefined;
  let loopopt: ReturnType<typeof analyzeLoopOptimization> | undefined;
  let pre: ReturnType<typeof analyzePartialRedundancy> | undefined;
  let lcm: ReturnType<typeof analyzeLazyCodeMotion> | undefined;
  let ivelim: ReturnType<typeof analyzeInductionElimination> | undefined;
  let reassoc: ReturnType<typeof analyzeReassociation> | undefined;
  let irforms: ReturnType<typeof analyzeIrForms> | undefined;
  let pdg: ReturnType<typeof analyzePdg> | undefined;
  let flowopt: ReturnType<typeof analyzeFlowOptimization> | undefined;
  let machines: ReturnType<typeof analyzeMachines> | undefined;
  let ssaopt: ReturnType<typeof optimizeSSA> | undefined;
  let codegen: ReturnType<typeof generateCode> | undefined;
  let codegenSweep: ReturnType<typeof sweepCodegen> | undefined;
  try {
    lex = tokenize(source);
    syntax = parse(lex.tokens);
    semantic = analyze(syntax.ast);
    ir = generateIR(syntax.ast, semantic);
    dataflow = analyzeConstants(ir);
    liveness = analyzeLiveness(ir);
    reaching = analyzeReachingDefinitions(ir);
    optimization = optimize(ir, options, dataflow);
    bytecode = generateBytecode(optimization.at(-1)!.instructions);
    execution = execute(bytecode);
    baselineBytecode = generateBytecode(ir);
    baseline = execute(baselineBytecode);
    cfg = buildCFG(ir);
    dominance = analyzeDominance(cfg);
    ssa = buildSSA(dominance, liveness);
    if (settings.outOfSSA) outssa = lowerSSA(ssa, dominance);
    if (settings.ssaOpt) ssaopt = optimizeSSA(ssa, dominance, dataflow);
    if (settings.redundancy) redundancy = analyzeRedundancy(ir, dominance);
    if (settings.loopopt) loopopt = analyzeLoopOptimization(ir, dominance, dataflow);
    if (settings.pre) pre = analyzePartialRedundancy(ir, dominance, ssa);
    if (settings.lcm) lcm = analyzeLazyCodeMotion(ir, dominance);
    if (settings.ivelim) ivelim = analyzeInductionElimination(ir, dominance, dataflow);
    if (settings.reassoc) reassoc = analyzeReassociation(ir, dominance);
    if (settings.irforms) irforms = analyzeIrForms(source, syntax.ast, semantic, ir, baselineBytecode, baseline);
    if (settings.pdg) pdg = analyzePdg(source, syntax.ast, ir, cfg, reaching, baselineBytecode, baseline);
    if (settings.flowopt) flowopt = analyzeFlowOptimization(ir);
    if (settings.machines) machines = analyzeMachines(source, syntax.ast, semantic, baseline);
    if (settings.codegen) {
      // Both inputs are checked against the original program, not against each other.
      const irs = { raw: ir, optimized: optimization.at(-1)!.instructions };
      codegen = generateCode(irs[settings.codegen.input], settings.codegen, 'tile', baseline);
      codegenSweep = sweepCodegen(irs, baseline);
    }
    if (settings.registers) {
      // Allocate the unoptimized IR so every temporary and its pressure stays visible.
      regalloc = allocateRegisters(ir, dominance, settings.registers);
      if (settings.schedule) {
        schedule = scheduleAllocation(regalloc);
        scheduleSweep = sweepSchedules(ir, dominance, settings.registers.algorithm, baseline);
      } else registerSweep = sweepRegisters(ir, dominance, baseline);
    }
    controlTrace = traceCFG(cfg, baselineBytecode, baseline);
    if (execution.error)
      diagnostic = { stage: 'vm', message: execution.error.message, start: 0, end: 0 };
    else if (execution.limited)
      diagnostic = {
        stage: 'vm',
        message: T(
          '达到 2000 条指令的回放上限，已暂停执行。请缩小循环次数，或检查循环条件和变量更新。',
        ),
        start: 0,
        end: 0,
      };
  } catch (error) {
    if (error instanceof CompileError) diagnostic = error.diagnostic;
    else throw error;
  }
  return {
    lex,
    syntax,
    semantic,
    ir,
    optimization,
    bytecode,
    execution,
    baseline,
    diagnostic,
    cfg,
    controlTrace,
    baselineBytecode,
    dataflow,
    liveness,
    reaching,
    dominance,
    ssa,
    outssa,
    regalloc,
    registerSweep,
    schedule,
    scheduleSweep,
    redundancy,
    loopopt,
    pre,
    lcm,
    ivelim,
    reassoc,
    irforms,
    pdg,
    flowopt,
    machines,
    ssaopt,
    codegen,
    codegenSweep,
    hasControlFlow: ir ? hasControlFlow(ir) : false,
  };
}
export type Compilation = ReturnType<typeof compile>;
