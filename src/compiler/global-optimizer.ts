import { T } from '../i18n';
import {
  analyzeConstants,
  analyzeLiveness,
  operandFact,
  type DataflowAnalysis,
  referencedVariables,
  transfer,
} from './dataflow';
import { algebraRecord, algebraSummary, simplifyAlgebra, type AlgebraRecord } from './algebra';
import {
  constant,
  type Instruction,
  type Operand,
  type OptimizationOptions,
  type OptimizationStep,
} from './model';
import { evaluateBinary } from './operations';

export function optimizeControlFlow(
  original: Instruction[],
  options: OptimizationOptions,
  analysis = analyzeConstants(original),
): OptimizationStep[] {
  const steps: OptimizationStep[] = [
    {
      title: T('原始三地址代码'),
      detail: T('先保留原始指令作为比较基线。这段程序有分支或循环，接下来按控制流图（实验 07）和数据流分析（实验 08）算出各处能确定的常量。'),
      instructions: original,
    },
  ];
  if (!analysis.converged)
    return [
      ...steps,
      {
        title: T('分析尚未完成'),
        detail: T('分析在限定轮数内没有稳定下来（没有到达实验 08 的不动点）；保留原始 IR，不删除尚未分析的路径。'),
        instructions: original,
      },
    ];
  // One round rewrites every block with the facts proven for the code it starts from. Algebra can
  // turn an operation into a constant (x - x, x * 0) that the facts did not know; then the rewritten
  // code is analysed again and rewritten once more, until a round simplifies nothing new.
  let facts = analysis;
  let rewritten: Instruction[] = [];
  let replacements = 0;
  let folds = 0;
  let rounds = 0;
  const records: AlgebraRecord[] = [];
  for (;;) {
    rounds++;
    const round = rewriteRound(facts, options);
    rewritten = round.code;
    replacements += round.replacements;
    folds += round.folds;
    records.push(...round.records.filter((record) => record.after || !records.some((seen) => seen.before === record.before)));
    if (!round.records.some((record) => record.after) || rounds >= MAX_ALGEBRA_ROUNDS) break;
    const next = analyzeConstants(rewritten);
    if (!next.converged) break;
    facts = next;
  }
  const detail = T(
    '数据流分析算了 {#0} 轮才稳定，据此替换 {#1} 处常量，折叠 {#2} 个表达式。分析不依赖程序这一次实际运行走过的路径。',
    analysis.iterations,
    replacements,
    folds,
  );
  steps.push({
    title: options.algebra ? T('跨块传播、折叠与代数化简') : T('跨块传播与折叠'),
    detail: options.algebra
      ? T(
          '{#0}{#1}',
          rounds > 1
            ? T('{#0}化简出的常量又重新做了数据流分析和传播，共 {#1} 轮。', detail, rounds)
            : detail,
          algebraSummary(records),
        )
      : detail,
    instructions: rewritten,
  });
  let reachable = rewritten;
  let removedBlocks = 0;
  let simplified = 0;
  if (options.dead) {
    reachable = [];
    for (const block of facts.graph.blocks) {
      if (!facts.blocks[block.id].reachable) {
        removedBlocks++;
        continue;
      }
      const environment = { ...facts.blocks[block.id].input };
      block.instructions.forEach((instruction, index) => {
        const updated = rewritten[block.start + index];
        if (instruction.op === 'branch') {
          const fact = operandFact(instruction.condition, environment);
          if (fact?.kind === 'constant' && typeof fact.value === 'boolean') {
            if (!fact.value)
              reachable.push({
                op: 'jump',
                target: instruction.target,
                nodeId: instruction.nodeId,
              });
            simplified++;
          } else reachable.push(updated);
        } else reachable.push(updated);
        transfer(instruction, environment);
      });
    }
  }
  steps.push({
    title: T('简化分支与不可达块'),
    detail: options.dead
      ? T(
          '证明条件恒为真或恒为假后，简化 {#0} 个跳转，移除 {#1} 个不可达块（不管输入是什么都走不到的代码块）。某条边这次没被执行过，并不能成为删除它的依据。',
          simplified,
          removedBlocks,
        )
      : T('清理选项未启用：保留分支和所有块。'),
    instructions: reachable,
  });
  let final = reachable;
  let livenessRounds = 0;
  if (options.dead) {
    for (let round = 0; round < original.length + 1; round++) {
      const live = analyzeLiveness(final);
      livenessRounds += live.iterations;
      if (!live.converged) break;
      const kept: Instruction[] = [];
      for (const block of live.graph.blocks) {
        const needed = new Set(live.output[block.id]);
        const reversed: Instruction[] = [];
        for (const instruction of [...block.instructions].reverse()) {
          if (instruction.op === 'move' && !needed.has(instruction.dest)) continue;
          // All non-folded binary operations are kept: even an unused result can trap.
          if ('dest' in instruction) needed.delete(instruction.dest);
          referencedVariables(instruction).forEach((name) => needed.add(name));
          reversed.push(instruction);
        }
        kept.push(...reversed.reverse());
      }
      if (kept.length === final.length) break;
      final = kept;
    }
    // A jump to the immediately following label has the same control flow as falling through.
    final = final.filter((instruction, index) => {
      const next = final[index + 1];
      return instruction.op !== 'jump' || next?.op !== 'label' || next.name !== instruction.target;
    });
    const targets = new Set(
      final.flatMap((instruction) =>
        instruction.op === 'branch' || instruction.op === 'jump' ? [instruction.target] : [],
      ),
    );
    final = final.filter(
      (instruction) => instruction.op !== 'label' || targets.has(instruction.name),
    );
  }
  steps.push({
    title: T('跨块活跃性与清理'),
    detail: options.dead
      ? T(
          '从后往前找出以后还会被读到的变量（实验 08 的活跃变量），累计 {#0} 轮，去掉 {#1} 条无用复制或标签。未折叠的算术仍保留，以维持报错和输出的顺序。',
          livenessRounds,
          reachable.length - final.length,
        )
      : T('清理选项未启用，保留全部写入。'),
    instructions: final,
  });
  return steps;
}

const MAX_ALGEBRA_ROUNDS = 8;
/** Rewrites the code the facts were computed for; its instructions are the blocks of analysis.graph. */
function rewriteRound(analysis: DataflowAnalysis, options: OptimizationOptions) {
  const rewritten: Instruction[] = [];
  const records: AlgebraRecord[] = [];
  let replacements = 0;
  let folds = 0;
  for (const block of analysis.graph.blocks) {
    const environment = { ...analysis.blocks[block.id].input };
    const resolve = (operand: Operand): Operand => {
      const fact = operandFact(operand, environment);
      if (
        options.propagate &&
        operand.kind === 'ref' &&
        fact?.kind === 'constant' &&
        analysis.blocks[block.id].reachable
      ) {
        replacements++;
        return constant(fact.value);
      }
      return operand;
    };
    for (const instruction of block.instructions) {
      let updated = instruction;
      if (instruction.op === 'move' || instruction.op === 'print')
        updated = { ...instruction, value: resolve(instruction.value) };
      else if (instruction.op === 'branch')
        updated = { ...instruction, condition: resolve(instruction.condition) };
      else if (instruction.op === 'binary') {
        const left = resolve(instruction.left);
        const right = resolve(instruction.right);
        const operands = { ...instruction, left, right };
        updated = operands;
        if (options.fold && left.kind === 'constant' && right.kind === 'constant') {
          try {
            updated = {
              op: 'move',
              dest: instruction.dest,
              value: constant(evaluateBinary(instruction.operator, left.value, right.value)),
              nodeId: instruction.nodeId,
            };
            folds++;
          } catch {
            /* Keep the faulting operation in its original order. */
          }
        }
        if (options.algebra && updated === operands && analysis.blocks[block.id].reachable) {
          const rewrite = simplifyAlgebra(operands);
          const record = algebraRecord(operands, rewrite);
          if (record) records.push(record);
          if (rewrite) updated = rewrite.result;
        }
      }
      rewritten.push(updated);
      transfer(instruction, environment);
    }
  }
  return { code: rewritten, records, replacements, folds };
}
