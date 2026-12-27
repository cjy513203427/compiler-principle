import { it, expect } from 'vitest';
import { readUrl, shareUrl, validateNotebook } from './state';
import { ssaPresets } from './content/ssa';
import { minimizationPresets } from './content/minimize';
import { outSsaPresets } from './content/outssa';
import { functionPresets } from './content/functions';
import { regallocPresets } from './content/regalloc';
import { schedulePresets } from './content/schedule';
import { redundancyPresets } from './content/redundancy';
import { gcPresets } from './content/gc';
import { ssaOptPresets } from './content/ssaopt';
import { codegenPresets } from './content/codegen';
import { interprocPresets } from './content/interproc';
import { tailCallPresets } from './content/tailcall';
import { attributePresets } from './content/attribute';
import { loopOptPresets } from './content/loopopt';
import { prePresets } from './content/pre';
import { lcmPresets } from './content/lcm';
import { ivelimPresets } from './content/ivelim';
import { reassocPresets } from './content/reassoc';
import { irFormsPresets } from './content/irforms';
import { pdgPresets } from './content/pdg';
import { flowOptPresets } from './content/flowopt';
import { machinePresets } from './content/machines';
import { contextFreePresets } from './content/contextfree';
import { activationPresets } from './content/activation';
import { escapePresets } from './content/escape';
import { gengcPresets } from './content/gengc';
import { lalrPresets } from './content/lalr';
import { speculatePresets } from './content/speculate';
import { vectorizePresets } from './content/vectorize';
import { boundsPresets } from './content/bounds';
import { backtrackPresets } from './content/backtrack';
import { closurePresets } from './content/closure';
import { typeInferPresets } from './content/typeinfer';
import { flowCheckPresets } from './content/flowcheck';
import { refcountPresets } from './content/refcount';
import { safepointPresets } from './content/safepoint';
import { devirtPresets } from './content/devirt';
import { aliasPresets } from './content/alias';
import { bursPresets } from './content/burs';
import { concurrentPresets } from './content/concurrent';
import { locksPresets } from './content/locks';
import { slpPresets } from './content/slp';
import { recoveryPresets } from './content/recovery';
import { precedencePresets } from './content/precedence';
import { coroutinePresets } from './content/coroutine';
import { genericsPresets } from './content/generics';
import { variancePresets } from './content/variance';
import { desugarPresets } from './content/desugar';
import { macroPresets } from './content/macro';
import { shapesPresets } from './content/shapes';
import { lazyPresets } from './content/lazy';
import { ignitionPresets } from './content/ignition';
import { dispatchPresets } from './content/dispatch';
import { specializePresets } from './content/specialize';
import { seaNodesPresets } from './content/seanodes';
import { memoryModelPresets } from './content/memmodel';
import { actorsPresets } from './content/actors';
import { objectsPresets } from './content/objects';
import { lazyevalPresets } from './content/lazyeval';
import { sqlqueryPresets } from './content/sqlquery';
import { levelsPresets } from './content/levels';
import { pgenPresets } from './content/pgen';
import { pycompilePresets } from './content/pycompile';
import { pyobjectPresets } from './content/pyobject';
import { tieredPresets } from './content/tiered';
import { symtabPresets } from './content/symtab';
import { exceptionsPresets } from './content/exceptions';
import { rewritePresets } from './content/rewrite';
import { nullsafePresets } from './content/nullsafe';
import { linkingPresets } from './content/linking';
import { lookaheadPresets } from './content/lookahead';
import { lineendsPresets } from './content/lineends';
import { tilesPresets } from './content/tiles';
import { goschedPresets } from './content/gosched';
import { ownershipPresets } from './content/ownership';
import { borrowckPresets } from './content/borrowck';
import { matchingPresets } from './content/matching';
import { contractsPresets } from './content/contracts';
import { provenPresets } from './content/proven';
import { traitsPresets } from './content/traits';
import { turbofanPresets } from './content/turbofan';
import { memssaPresets } from './content/memssa';
import { defaultOptions } from './content/lessons';
it('restores SSA optimization lab with bounded inputs and local notes', () => {
  expect(readUrl('?lab=ssaopt').source).toBe(ssaOptPresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'ssaopt', ssaOptPresets[2].code, 6, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'ssaopt', source: ssaOptPresets[2].code, step: 6 });
  expect(new URL(shared).searchParams.get('regs')).toBeNull();
  expect(readUrl('?lab=ssaopt&code=' + 'a'.repeat(2001)).source).toBe(ssaOptPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { ssa: '构造', ssaopt: '稀疏传播' }, completed: ['ssa', 'ssaopt'] }))
    .toEqual({ version: 1, notes: { ssa: '构造', ssaopt: '稀疏传播' }, completed: ['ssa', 'ssaopt'] });
});
it('restores the redundancy and garbage collection labs with bounded inputs and local notes', () => {
  expect(readUrl('?lab=cse').source).toBe(redundancyPresets[0].code);
  expect(readUrl('?lab=gc').source).toBe(gcPresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'gc', gcPresets[2].code, 5, { fold: true, propagate: true, dead: true });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'gc', source: gcPresets[2].code, step: 5 });
  expect(new URL(shared).searchParams.get('regs')).toBeNull();
  expect(readUrl('?lab=gc&code=' + 'a'.repeat(2001)).source).toBe(gcPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { cse: '可用', gc: '可达' }, completed: ['cse', 'gc'] }))
    .toEqual({ version: 1, notes: { cse: '可用', gc: '可达' }, completed: ['cse', 'gc'] });
});
it('restores scheduling inputs with the shared register settings', () => {
  expect(readUrl('?lab=schedule').source).toBe(schedulePresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'schedule', schedulePresets[1].code, 3,
    { fold: true, propagate: true, dead: true }, { count: 2, algorithm: 'color' });
  expect(new URL(shared).searchParams.get('regs')).toBe('2');
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'schedule', source: schedulePresets[1].code, step: 3,
    registers: { count: 2, algorithm: 'color' } });
  expect(validateNotebook({ version: 1, notes: { schedule: '伪依赖' }, completed: ['schedule'] }).completed).toEqual(['schedule']);
});
it('restores register allocation settings from bounded URLs and keeps notes local', () => {
  expect(readUrl('?lab=regalloc')).toMatchObject({ source: regallocPresets[0].code, registers: { count: 3, algorithm: 'color' } });
  const shared = shareUrl('http://localhost:5173', 'regalloc', regallocPresets[2].code, 7,
    { fold: true, propagate: true, dead: true }, { count: 2, algorithm: 'linear' });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'regalloc', source: regallocPresets[2].code, step: 7,
    registers: { count: 2, algorithm: 'linear' } });
  expect(readUrl('?lab=regalloc&regs=99&alloc=%3Cscript%3E').registers).toEqual({ count: 3, algorithm: 'color' });
  expect(readUrl('?lab=regalloc&code=' + 'a'.repeat(2001)).source).toBe(regallocPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { dataflow: '活跃', regalloc: '溢出' }, completed: ['dataflow', 'regalloc'] }))
    .toEqual({ version: 1, notes: { dataflow: '活跃', regalloc: '溢出' }, completed: ['dataflow', 'regalloc'] });
});
it('restores bounded function inputs and retains function notes with older notebook entries', () => {
  expect(readUrl('?lab=functions').source).toBe(functionPresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'functions', functionPresets[1].code, 12,
    { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'functions', source: functionPresets[1].code, step: 12 });
  expect(readUrl('?lab=functions&code=' + 'a'.repeat(2001)).source).toBe(functionPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lex: '旧', functions: '调用' }, completed: ['lex', 'functions'] }))
    .toEqual({ version: 1, notes: { lex: '旧', functions: '调用' }, completed: ['lex', 'functions'] });
});
it('restores out-of-SSA experiments and retains their notes alongside older topics', () => {
  expect(readUrl('?lab=outssa').source).toBe(outSsaPresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'outssa', outSsaPresets[2].code, 4,
    { fold: false, propagate: true, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'outssa', source: outSsaPresets[2].code, step: 4 });
  expect(readUrl('?lab=outssa&code=' + 'a'.repeat(2001)).source).toBe(outSsaPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { ssa: '构造', outssa: '消除' }, completed: ['ssa', 'outssa'] }))
    .toEqual({ version: 1, notes: { ssa: '构造', outssa: '消除' }, completed: ['ssa', 'outssa'] });
});
it('restores minimization state and validates new and old notebook entries', () => {
  expect(readUrl('?lab=minimize').source).toBe(minimizationPresets[0].code);
  const url = shareUrl('http://localhost:5173', 'minimize', minimizationPresets[2].code, 2,
    { fold: true, propagate: true, dead: true });
  expect(readUrl(new URL(url).search)).toMatchObject({ route: 'minimize', source: minimizationPresets[2].code, step: 2 });
  expect(readUrl('?lab=minimize&code=' + 'x'.repeat(2001)).source).toBe(minimizationPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lex: '旧笔记', minimize: '新笔记' }, completed: ['lex', 'minimize'] }).completed)
    .toEqual(['lex', 'minimize']);
});
it('restores SSA inputs and retains both old and new local notes', () => {
  expect(readUrl('?lab=ssa').source).toBe(ssaPresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'ssa', ssaPresets[1].code, 8,
    { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'ssa', step: 8, source: ssaPresets[1].code });
  expect(validateNotebook({ version: 1, notes: { lex: '旧笔记', ssa: '新笔记' }, completed: ['lex', 'ssa'] }))
    .toEqual({ version: 1, notes: { lex: '旧笔记', ssa: '新笔记' }, completed: ['lex', 'ssa'] });
});
it('round-trips the current executable state without encoding private notes', () => {
  const options = { fold: true, propagate: false, dead: true, algebra: true };
  const code = 'int integer = 5;\nprint(integer); // & ?';
  const url = shareUrl('http://localhost:5173/?old=1#fragment', 'vm', code, 12, options);
  expect(new URL(url).searchParams.get('opt')).toBe('1011');
  expect(readUrl(new URL(url).search)).toEqual({ route: 'vm', source: code, step: 12, options,
    registers: { count: 3, algorithm: 'color' }, codegen: { pool: 'full', input: 'raw' }, attributeOrder: 'graph' });
  // Links made before the algebra switch carry three flags and keep their old result.
  expect(readUrl('?lab=optimize&opt=111').options).toEqual({ fold: true, propagate: true, dead: true, algebra: false });
  expect(url).not.toContain('regs=');
  expect(url).not.toContain('pool=');
  expect(url).not.toContain('order=');
  expect(url).not.toContain('notes');
  expect(new URL(url).hash).toBe('');
});
it('opens the interprocedural lab with its own preset and bounded input', () => {
  expect(readUrl('?lab=interproc')).toMatchObject({ route: 'interproc', source: interprocPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'interproc', interprocPresets[1].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'interproc', source: interprocPresets[1].code, step: 3 });
  expect(readUrl('?lab=interproc&code=' + 'a'.repeat(2001)).source).toBe(interprocPresets[0].code);
});
it('opens the tail-call lab with its own preset and bounded input', () => {
  expect(readUrl('?lab=tailcall')).toMatchObject({ route: 'tailcall', source: tailCallPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'tailcall', tailCallPresets[3].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'tailcall', source: tailCallPresets[3].code, step: 5 });
  expect(readUrl('?lab=tailcall&code=' + 'a'.repeat(2001)).source).toBe(tailCallPresets[0].code);
});
it('restores code generation settings from bounded URLs', () => {
  expect(readUrl('?lab=codegen')).toMatchObject({ route: 'codegen', source: codegenPresets[0].code, codegen: { pool: 'full', input: 'raw' } });
  const shared = shareUrl('http://localhost:5173', 'codegen', codegenPresets[3].code, 4, defaultOptions,
    undefined, { pool: 'tight', input: 'optimized' });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'codegen', source: codegenPresets[3].code, step: 4,
    codegen: { pool: 'tight', input: 'optimized' } });
  expect(readUrl('?lab=codegen&pool=%3Cscript%3E&ir=all').codegen).toEqual({ pool: 'full', input: 'raw' });
  expect(new URL(shareUrl('http://localhost:5173', 'regalloc', 'print(1);', 0, defaultOptions, undefined, { pool: 'tight', input: 'raw' })).searchParams.get('pool')).toBeNull();
});
it('bounds and validates untrusted URLs and imports', () => {
  const restored = readUrl('?lab=unknown&step=-22&opt=nope&code=' + 'a'.repeat(2001));
  expect(restored.route).toBe('home');
  expect(restored.step).toBe(0);
  expect(restored.source.length).toBeLessThan(2001);
  expect(readUrl('?lab=lex&step=Infinity').step).toBe(10000);
  expect(() => validateNotebook({ version: 2, notes: {}, completed: [] })).toThrow();
  expect(() => validateNotebook({ version: 1, notes: { lex: 5 }, completed: [] })).toThrow();
  expect(
    validateNotebook({
      version: 1,
      notes: { lex: '<script>alert(1)</script>' },
      completed: ['lex', 'unknown', 'lex'],
    }),
  ).toEqual({ version: 1, notes: { lex: '<script>alert(1)</script>' }, completed: ['lex'] });
});
it('opens the attribute lab with its preset and a bounded evaluation order', () => {
  expect(readUrl('?lab=attribute')).toMatchObject({ route: 'attribute', source: attributePresets[0].code, attributeOrder: 'graph' });
  const shared = shareUrl('http://localhost:5173', 'attribute', attributePresets[2].code, 5, defaultOptions, undefined, undefined, 'reduce');
  expect(new URL(shared).searchParams.get('order')).toBe('reduce');
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'attribute', source: attributePresets[2].code, step: 5, attributeOrder: 'reduce' });
  expect(readUrl('?lab=attribute&order=sideways').attributeOrder).toBe('graph');
  expect(readUrl('?lab=attribute&code=' + 'a'.repeat(2001)).source).toBe(attributePresets[0].code);
  // Other labs never carry the order.
  expect(new URL(shareUrl('http://localhost:5173', 'lr', 'x', 0, defaultOptions, undefined, undefined, 'dfs')).searchParams.get('order')).toBeNull();
});
it('restores the loop optimization and partial redundancy labs with bounded inputs', () => {
  expect(readUrl('?lab=loopopt').source).toBe(loopOptPresets[0].code);
  expect(readUrl('?lab=pre').source).toBe(prePresets[0].code);
  const shared = shareUrl('http://localhost:5173', 'pre', prePresets[4].code, 3, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'pre', source: prePresets[4].code, step: 3 });
  expect(readUrl('?lab=pre&code=' + 'a'.repeat(2001)).source).toBe(prePresets[0].code);
  expect(readUrl('?lab=lcm').source).toBe(lcmPresets[0].code);
  for (const preset of lcmPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const lcmShared = shareUrl('http://localhost:5173', 'lcm', lcmPresets[4].code, 9, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(lcmShared).search)).toMatchObject({ route: 'lcm', source: lcmPresets[4].code, step: 9 });
  expect(readUrl('?lab=lcm&code=' + 'a'.repeat(2001)).source).toBe(lcmPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lcm: '可推迟' }, completed: ['lcm'] }))
    .toEqual({ version: 1, notes: { lcm: '可推迟' }, completed: ['lcm'] });
  expect(readUrl('?lab=ivelim').source).toBe(ivelimPresets[0].code);
  for (const preset of ivelimPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const ivelimShared = shareUrl('http://localhost:5173', 'ivelim', ivelimPresets[2].code, 4, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(ivelimShared).search)).toMatchObject({ route: 'ivelim', source: ivelimPresets[2].code, step: 4 });
  expect(readUrl('?lab=ivelim&code=' + 'a'.repeat(2001)).source).toBe(ivelimPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { ivelim: '出口值' }, completed: ['ivelim'] }))
    .toEqual({ version: 1, notes: { ivelim: '出口值' }, completed: ['ivelim'] });
  expect(readUrl('?lab=reassoc').source).toBe(reassocPresets[0].code);
  for (const preset of reassocPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const reassocShared = shareUrl('http://localhost:5173', 'reassoc', reassocPresets[2].code, 4, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(reassocShared).search)).toMatchObject({ route: 'reassoc', source: reassocPresets[2].code, step: 4 });
  expect(readUrl('?lab=reassoc&code=' + 'a'.repeat(2001)).source).toBe(reassocPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { reassoc: '等级' }, completed: ['reassoc'] }))
    .toEqual({ version: 1, notes: { reassoc: '等级' }, completed: ['reassoc'] });
  expect(validateNotebook({ version: 1, notes: { pre: '补算' }, completed: ['pre'] }))
    .toEqual({ version: 1, notes: { pre: '补算' }, completed: ['pre'] });
});
it('opens the IR levels lab with its preset and a bounded Mini C program', () => {
  expect(readUrl('?lab=irforms')).toMatchObject({ route: 'irforms', source: irFormsPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'irforms', irFormsPresets[4].code, 5, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'irforms', source: irFormsPresets[4].code, step: 5 });
  expect(readUrl('?lab=irforms&code=' + 'a'.repeat(2001)).source).toBe(irFormsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { irforms: 'DAG' }, completed: ['irforms'] }))
    .toEqual({ version: 1, notes: { irforms: 'DAG' }, completed: ['irforms'] });
});
it('opens the program dependence graph lab with its preset and a bounded Mini C program', () => {
  expect(readUrl('?lab=pdg')).toMatchObject({ route: 'pdg', source: pdgPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'pdg', pdgPresets[1].code, 7, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'pdg', source: pdgPresets[1].code, step: 7 });
  expect(readUrl('?lab=pdg&code=' + 'a'.repeat(2001)).source).toBe(pdgPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { pdg: '切片' }, completed: ['pdg'] }))
    .toEqual({ version: 1, notes: { pdg: '切片' }, completed: ['pdg'] });
});
it('opens the control-flow optimization lab with its preset and a bounded Mini C program', () => {
  expect(readUrl('?lab=flowopt')).toMatchObject({ route: 'flowopt', source: flowOptPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'flowopt', flowOptPresets[5].code, 3, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'flowopt', source: flowOptPresets[5].code, step: 3 });
  expect(readUrl('?lab=flowopt&code=' + 'a'.repeat(2001)).source).toBe(flowOptPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { flowopt: '拉直' }, completed: ['flowopt'] }))
    .toEqual({ version: 1, notes: { flowopt: '拉直' }, completed: ['flowopt'] });
});
it('opens the stack and register machine lab with its preset and a bounded Mini C program', () => {
  expect(readUrl('?lab=machines')).toMatchObject({ route: 'machines', source: machinePresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'machines', machinePresets[1].code, 5, { fold: false, propagate: false, dead: false });
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'machines', source: machinePresets[1].code, step: 5 });
  expect(readUrl('?lab=machines&code=' + 'a'.repeat(2001)).source).toBe(machinePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { machines: '分派' }, completed: ['machines'] }))
    .toEqual({ version: 1, notes: { machines: '分派' }, completed: ['machines'] });
});
it('opens the activation record lab with its preset and a bounded nested-function program', () => {
  expect(readUrl('?lab=activation')).toMatchObject({ route: 'activation', source: activationPresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'activation', activationPresets[2].code, 7, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'activation', source: activationPresets[2].code, step: 7 });
  expect(readUrl('?lab=activation&code=' + 'a'.repeat(2001)).source).toBe(activationPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { activation: '访问链接' }, completed: ['activation'] }))
    .toEqual({ version: 1, notes: { activation: '访问链接' }, completed: ['activation'] });
});
it('opens the escape analysis lab with its preset and a bounded object program', () => {
  expect(readUrl('?lab=escape')).toMatchObject({ route: 'escape', source: escapePresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'escape', escapePresets[8].code, 6, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'escape', source: escapePresets[8].code, step: 6 });
  expect(readUrl('?lab=escape&code=' + 'a'.repeat(2001)).source).toBe(escapePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { escape: '标量替换' }, completed: ['escape'] }))
    .toEqual({ version: 1, notes: { escape: '标量替换' }, completed: ['escape'] });
});
it('opens the generational collection lab with its preset and a bounded object program', () => {
  expect(readUrl('?lab=gengc')).toMatchObject({ route: 'gengc', source: gengcPresets[0].code });
  for (const preset of gengcPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'gengc', gengcPresets[4].code, 9, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'gengc', source: gengcPresets[4].code, step: 9 });
  expect(readUrl('?lab=gengc&code=' + 'a'.repeat(2001)).source).toBe(gengcPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { gengc: '写屏障' }, completed: ['gengc'] }))
    .toEqual({ version: 1, notes: { gengc: '写屏障' }, completed: ['gengc'] });
});
it('opens the LR(1) and LALR(1) lab with its preset and a bounded grammar', () => {
  expect(readUrl('?lab=lalr')).toMatchObject({ route: 'lalr', source: lalrPresets[0].code });
  for (const preset of lalrPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'lalr', lalrPresets[2].code, 12, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'lalr', source: lalrPresets[2].code, step: 12 });
  expect(readUrl('?lab=lalr&code=' + 'a'.repeat(2001)).source).toBe(lalrPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lalr: '向前看' }, completed: ['lalr'] }))
    .toEqual({ version: 1, notes: { lalr: '向前看' }, completed: ['lalr'] });
});
it('opens the speculation lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=speculate')).toMatchObject({ route: 'speculate', source: speculatePresets[0].code });
  for (const preset of speculatePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'speculate', speculatePresets[3].code, 2, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'speculate', source: speculatePresets[3].code, step: 2 });
  expect(readUrl('?lab=speculate&code=' + 'a'.repeat(2001)).source).toBe(speculatePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { speculate: '逆优化' }, completed: ['speculate'] }))
    .toEqual({ version: 1, notes: { speculate: '逆优化' }, completed: ['speculate'] });
});
it('opens the vectorization lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=vectorize')).toMatchObject({ route: 'vectorize', source: vectorizePresets[0].code });
  for (const preset of vectorizePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'vectorize', vectorizePresets[7].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'vectorize', source: vectorizePresets[7].code, step: 3 });
  expect(readUrl('?lab=vectorize&code=' + 'a'.repeat(2001)).source).toBe(vectorizePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { vectorize: '依赖距离' }, completed: ['vectorize'] }))
    .toEqual({ version: 1, notes: { vectorize: '依赖距离' }, completed: ['vectorize'] });
});
it('opens the bounds-check lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=bounds')).toMatchObject({ route: 'bounds', source: boundsPresets[0].code });
  for (const preset of boundsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'bounds', boundsPresets[4].code, 2, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'bounds', source: boundsPresets[4].code, step: 2 });
  expect(readUrl('?lab=bounds&code=' + 'a'.repeat(2001)).source).toBe(boundsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { bounds: '差分约束' }, completed: ['bounds'] }))
    .toEqual({ version: 1, notes: { bounds: '差分约束' }, completed: ['bounds'] });
});
it('opens the context-free grammar lab with its preset and a bounded input', () => {
  expect(readUrl('?lab=contextfree')).toMatchObject({ route: 'contextfree', source: contextFreePresets[0].code });
  const shared = shareUrl('http://localhost:5173', 'contextfree', contextFreePresets[6].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'contextfree', source: contextFreePresets[6].code, step: 4 });
  expect(readUrl('?lab=contextfree&code=' + 'a'.repeat(2001)).source).toBe(contextFreePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { contextfree: '歧义' }, completed: ['contextfree'] }))
    .toEqual({ version: 1, notes: { contextfree: '歧义' }, completed: ['contextfree'] });
});

it('opens the backtracking lab with its preset and a bounded grammar', () => {
  expect(readUrl('?lab=backtrack')).toMatchObject({ route: 'backtrack', source: backtrackPresets[0].code });
  for (const preset of backtrackPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'backtrack', backtrackPresets[3].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'backtrack', source: backtrackPresets[3].code, step: 5 });
  expect(readUrl('?lab=backtrack&code=' + 'a'.repeat(2001)).source).toBe(backtrackPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { backtrack: '有序选择' }, completed: ['backtrack'] }))
    .toEqual({ version: 1, notes: { backtrack: '有序选择' }, completed: ['backtrack'] });
});

it('opens the closure lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=closure')).toMatchObject({ route: 'closure', source: closurePresets[0].code });
  for (const preset of closurePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'closure', closurePresets[4].code, 7, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'closure', source: closurePresets[4].code, step: 7 });
  expect(readUrl('?lab=closure&code=' + 'a'.repeat(2001)).source).toBe(closurePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { closure: '自由变量' }, completed: ['closure'] }))
    .toEqual({ version: 1, notes: { closure: '自由变量' }, completed: ['closure'] });
});

it('opens the type inference lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=typeinfer')).toMatchObject({ route: 'typeinfer', source: typeInferPresets[0].code });
  for (const preset of typeInferPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'typeinfer', typeInferPresets[4].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'typeinfer', source: typeInferPresets[4].code, step: 5 });
  expect(readUrl('?lab=typeinfer&code=' + 'a'.repeat(2001)).source).toBe(typeInferPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { typeinfer: '类型变量' }, completed: ['typeinfer'] }))
    .toEqual({ version: 1, notes: { typeinfer: '类型变量' }, completed: ['typeinfer'] });
});

it('opens the control-flow check lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=flowcheck')).toMatchObject({ route: 'flowcheck', source: flowCheckPresets[0].code });
  for (const preset of flowCheckPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'flowcheck', flowCheckPresets[3].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'flowcheck', source: flowCheckPresets[3].code, step: 4 });
  expect(readUrl('?lab=flowcheck&code=' + 'a'.repeat(2001)).source).toBe(flowCheckPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { flowcheck: '确定赋值' }, completed: ['flowcheck'] }))
    .toEqual({ version: 1, notes: { flowcheck: '确定赋值' }, completed: ['flowcheck'] });
});

it('opens the reference counting lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=refcount')).toMatchObject({ route: 'refcount', source: refcountPresets[0].code });
  for (const preset of refcountPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'refcount', refcountPresets[3].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'refcount', source: refcountPresets[3].code, step: 5 });
  expect(readUrl('?lab=refcount&code=' + 'a'.repeat(2001)).source).toBe(refcountPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { refcount: '借用引用' }, completed: ['refcount'] }))
    .toEqual({ version: 1, notes: { refcount: '借用引用' }, completed: ['refcount'] });
});

it('opens the safepoint lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=safepoint')).toMatchObject({ route: 'safepoint', source: safepointPresets[0].code });
  for (const preset of safepointPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'safepoint', safepointPresets[3].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'safepoint', source: safepointPresets[3].code, step: 4 });
  expect(readUrl('?lab=safepoint&code=' + 'a'.repeat(2001)).source).toBe(safepointPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { safepoint: '栈图' }, completed: ['safepoint'] }))
    .toEqual({ version: 1, notes: { safepoint: '栈图' }, completed: ['safepoint'] });
});

it('opens the virtual method lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=devirt')).toMatchObject({ route: 'devirt', source: devirtPresets[0].code });
  for (const preset of devirtPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'devirt', devirtPresets[3].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'devirt', source: devirtPresets[3].code, step: 5 });
  expect(readUrl('?lab=devirt&code=' + 'a'.repeat(2001)).source).toBe(devirtPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { devirt: '退路' }, completed: ['devirt'] }))
    .toEqual({ version: 1, notes: { devirt: '退路' }, completed: ['devirt'] });
});

it('opens the alias analysis lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=alias')).toMatchObject({ route: 'alias', source: aliasPresets[0].code });
  for (const preset of aliasPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'alias', aliasPresets[3].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'alias', source: aliasPresets[3].code, step: 5 });
  expect(readUrl('?lab=alias&code=' + 'a'.repeat(2001)).source).toBe(aliasPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { alias: '指向集合' }, completed: ['alias'] }))
    .toEqual({ version: 1, notes: { alias: '指向集合' }, completed: ['alias'] });
});

it('opens the instruction selection lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=burs')).toMatchObject({ route: 'burs', source: bursPresets[0].code });
  for (const preset of bursPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'burs', bursPresets[5].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'burs', source: bursPresets[5].code, step: 5 });
  expect(readUrl('?lab=burs&code=' + 'a'.repeat(2001)).source).toBe(bursPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { burs: '状态' }, completed: ['burs'] }))
    .toEqual({ version: 1, notes: { burs: '状态' }, completed: ['burs'] });
});

it('opens the concurrent collection lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=concurrent')).toMatchObject({ route: 'concurrent', source: concurrentPresets[0].code });
  for (const preset of concurrentPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'concurrent', concurrentPresets[4].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'concurrent', source: concurrentPresets[4].code, step: 3 });
  expect(readUrl('?lab=concurrent&code=' + 'a'.repeat(2001)).source).toBe(concurrentPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { concurrent: '混合屏障' }, completed: ['concurrent'] }))
    .toEqual({ version: 1, notes: { concurrent: '混合屏障' }, completed: ['concurrent'] });
});

it('opens the lock elimination lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=locks')).toMatchObject({ route: 'locks', source: locksPresets[0].code });
  for (const preset of locksPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'locks', locksPresets[5].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'locks', source: locksPresets[5].code, step: 4 });
  expect(readUrl('?lab=locks&code=' + 'a'.repeat(2001)).source).toBe(locksPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { locks: '锁粗化' }, completed: ['locks'] }))
    .toEqual({ version: 1, notes: { locks: '锁粗化' }, completed: ['locks'] });
});

it('opens the SLP vectorization lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=slp')).toMatchObject({ route: 'slp', source: slpPresets[0].code });
  for (const preset of slpPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'slp', slpPresets[5].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'slp', source: slpPresets[5].code, step: 4 });
  expect(readUrl('?lab=slp&code=' + 'a'.repeat(2001)).source).toBe(slpPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { slp: '调换操作数' }, completed: ['slp'] }))
    .toEqual({ version: 1, notes: { slp: '调换操作数' }, completed: ['slp'] });
});

it('opens the syntax error recovery lab with its preset and a bounded grammar', () => {
  expect(readUrl('?lab=recovery')).toMatchObject({ route: 'recovery', source: recoveryPresets[0].code });
  for (const preset of recoveryPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'recovery', recoveryPresets[3].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'recovery', source: recoveryPresets[3].code, step: 4 });
  expect(readUrl('?lab=recovery&code=' + 'a'.repeat(2001)).source).toBe(recoveryPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { recovery: '同步集合' }, completed: ['recovery'] }))
    .toEqual({ version: 1, notes: { recovery: '同步集合' }, completed: ['recovery'] });
});

it('opens the Memory SSA lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=memssa')).toMatchObject({ route: 'memssa', source: memssaPresets[0].code });
  for (const preset of memssaPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'memssa', memssaPresets[4].code, 5, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'memssa', source: memssaPresets[4].code, step: 5 });
  expect(readUrl('?lab=memssa&code=' + 'a'.repeat(2001)).source).toBe(memssaPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { memssa: '改写点' }, completed: ['memssa'] }))
    .toEqual({ version: 1, notes: { memssa: '改写点' }, completed: ['memssa'] });
});

it('opens the operator-precedence lab with its preset and a bounded table', () => {
  expect(readUrl('?lab=precedence')).toMatchObject({ route: 'precedence', source: precedencePresets[0].code });
  for (const preset of precedencePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'precedence', precedencePresets[4].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'precedence', source: precedencePresets[4].code, step: 3 });
  expect(readUrl('?lab=precedence&code=' + 'a'.repeat(2001)).source).toBe(precedencePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { precedence: '绑定力' }, completed: ['precedence'] }))
    .toEqual({ version: 1, notes: { precedence: '绑定力' }, completed: ['precedence'] });
});

it('opens the coroutine lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=coroutine')).toMatchObject({ route: 'coroutine', source: coroutinePresets[0].code });
  for (const preset of coroutinePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'coroutine', coroutinePresets[5].code, 9, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'coroutine', source: coroutinePresets[5].code, step: 9 });
  expect(readUrl('?lab=coroutine&code=' + 'a'.repeat(2001)).source).toBe(coroutinePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { coroutine: '协程帧' }, completed: ['coroutine'] }))
    .toEqual({ version: 1, notes: { coroutine: '协程帧' }, completed: ['coroutine'] });
});

it('opens the generics lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=generics')).toMatchObject({ route: 'generics', source: genericsPresets[0].code });
  for (const preset of genericsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'generics', genericsPresets[2].code, 9, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'generics', source: genericsPresets[2].code, step: 9 });
  expect(readUrl('?lab=generics&code=' + 'a'.repeat(2001)).source).toBe(genericsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { generics: '单态化' }, completed: ['generics'] }))
    .toEqual({ version: 1, notes: { generics: '单态化' }, completed: ['generics'] });
});

it('opens the variance lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=variance')).toMatchObject({ route: 'variance', source: variancePresets[0].code });
  for (const preset of variancePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'variance', variancePresets[3].code, 4, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'variance', source: variancePresets[3].code, step: 4 });
  expect(readUrl('?lab=variance&code=' + 'a'.repeat(2001)).source).toBe(variancePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { variance: '协变' }, completed: ['variance'] }))
    .toEqual({ version: 1, notes: { variance: '协变' }, completed: ['variance'] });
});

it('opens the desugaring lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=desugar')).toMatchObject({ route: 'desugar', source: desugarPresets[0].code });
  for (const preset of desugarPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'desugar', desugarPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'desugar', source: desugarPresets[2].code, step: 3 });
  expect(readUrl('?lab=desugar&code=' + 'a'.repeat(2001)).source).toBe(desugarPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { desugar: '语法糖' }, completed: ['desugar'] }))
    .toEqual({ version: 1, notes: { desugar: '语法糖' }, completed: ['desugar'] });
});

it('opens the macro lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=macro')).toMatchObject({ route: 'macro', source: macroPresets[0].code });
  for (const preset of macroPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'macro', macroPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'macro', source: macroPresets[2].code, step: 3 });
  expect(readUrl('?lab=macro&code=' + 'a'.repeat(2001)).source).toBe(macroPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { macro: '卫生宏' }, completed: ['macro'] }))
    .toEqual({ version: 1, notes: { macro: '卫生宏' }, completed: ['macro'] });
});
it('opens the hidden class lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=shapes')).toMatchObject({ route: 'shapes', source: shapesPresets[0].code });
  for (const preset of shapesPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'shapes', shapesPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'shapes', source: shapesPresets[2].code, step: 3 });
  expect(readUrl('?lab=shapes&code=' + 'a'.repeat(2001)).source).toBe(shapesPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { shapes: '内联缓存' }, completed: ['shapes'] }))
    .toEqual({ version: 1, notes: { shapes: '内联缓存' }, completed: ['shapes'] });
});

it('opens the lazy parsing lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=lazy')).toMatchObject({ route: 'lazy', source: lazyPresets[0].code });
  for (const preset of lazyPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'lazy', lazyPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'lazy', source: lazyPresets[2].code, step: 3 });
  expect(readUrl('?lab=lazy&code=' + 'a'.repeat(2001)).source).toBe(lazyPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lazy: '懒解析' }, completed: ['lazy'] }))
    .toEqual({ version: 1, notes: { lazy: '懒解析' }, completed: ['lazy'] });
});

it('opens the accumulator bytecode lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=ignition')).toMatchObject({ route: 'ignition', source: ignitionPresets[0].code });
  for (const preset of ignitionPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'ignition', ignitionPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'ignition', source: ignitionPresets[2].code, step: 3 });
  expect(readUrl('?lab=ignition&code=' + 'a'.repeat(2001)).source).toBe(ignitionPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { ignition: '累加器字节码' }, completed: ['ignition'] }))
    .toEqual({ version: 1, notes: { ignition: '累加器字节码' }, completed: ['ignition'] });
});

it('opens the multiple dispatch lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=dispatch')).toMatchObject({ route: 'dispatch', source: dispatchPresets[0].code });
  for (const preset of dispatchPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'dispatch', dispatchPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'dispatch', source: dispatchPresets[2].code, step: 3 });
  expect(readUrl('?lab=dispatch&code=' + 'a'.repeat(2001)).source).toBe(dispatchPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { dispatch: '多重分派' }, completed: ['dispatch'] }))
    .toEqual({ version: 1, notes: { dispatch: '多重分派' }, completed: ['dispatch'] });
});

it('opens the method specialization lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=specialize')).toMatchObject({ route: 'specialize', source: specializePresets[0].code });
  for (const preset of specializePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'specialize', specializePresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'specialize', source: specializePresets[2].code, step: 3 });
  expect(readUrl('?lab=specialize&code=' + 'a'.repeat(2001)).source).toBe(specializePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { specialize: '方法特化' }, completed: ['specialize'] }))
    .toEqual({ version: 1, notes: { specialize: '方法特化' }, completed: ['specialize'] });
});

it('opens the Sea of Nodes lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=seanodes')).toMatchObject({ route: 'seanodes', source: seaNodesPresets[0].code });
  for (const preset of seaNodesPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'seanodes', seaNodesPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'seanodes', source: seaNodesPresets[2].code, step: 3 });
  expect(readUrl('?lab=seanodes&code=' + 'a'.repeat(2001)).source).toBe(seaNodesPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { seanodes: '节点之海' }, completed: ['seanodes'] }))
    .toEqual({ version: 1, notes: { seanodes: '节点之海' }, completed: ['seanodes'] });
});

it('opens the threads and memory model lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=memmodel')).toMatchObject({ route: 'memmodel', source: memoryModelPresets[0].code });
  for (const preset of memoryModelPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'memmodel', memoryModelPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'memmodel', source: memoryModelPresets[2].code, step: 3 });
  expect(readUrl('?lab=memmodel&code=' + 'a'.repeat(2001)).source).toBe(memoryModelPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { memmodel: '线程与内存模型' }, completed: ['memmodel'] }))
    .toEqual({ version: 1, notes: { memmodel: '线程与内存模型' }, completed: ['memmodel'] });
});

it('opens the actors lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=actors')).toMatchObject({ route: 'actors', source: actorsPresets[0].code });
  for (const preset of actorsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'actors', actorsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'actors', source: actorsPresets[2].code, step: 3 });
  expect(readUrl('?lab=actors&code=' + 'a'.repeat(2001)).source).toBe(actorsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { actors: 'Actor 与信箱' }, completed: ['actors'] }))
    .toEqual({ version: 1, notes: { actors: 'Actor 与信箱' }, completed: ['actors'] });
});

it('opens the object layout lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=objects')).toMatchObject({ route: 'objects', source: objectsPresets[0].code });
  for (const preset of objectsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'objects', objectsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'objects', source: objectsPresets[2].code, step: 3 });
  expect(readUrl('?lab=objects&code=' + 'a'.repeat(2001)).source).toBe(objectsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { objects: '对象的布局与多重继承' }, completed: ['objects'] }))
    .toEqual({ version: 1, notes: { objects: '对象的布局与多重继承' }, completed: ['objects'] });
});

it('opens the lazy evaluation lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=lazyeval')).toMatchObject({ route: 'lazyeval', source: lazyevalPresets[0].code });
  for (const preset of lazyevalPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'lazyeval', lazyevalPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'lazyeval', source: lazyevalPresets[2].code, step: 3 });
  expect(readUrl('?lab=lazyeval&code=' + 'a'.repeat(2001)).source).toBe(lazyevalPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lazyeval: '延迟求值' }, completed: ['lazyeval'] }))
    .toEqual({ version: 1, notes: { lazyeval: '延迟求值' }, completed: ['lazyeval'] });
});

it('opens the SQL query lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=sqlquery')).toMatchObject({ route: 'sqlquery', source: sqlqueryPresets[0].code });
  for (const preset of sqlqueryPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'sqlquery', sqlqueryPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'sqlquery', source: sqlqueryPresets[2].code, step: 3 });
  expect(readUrl('?lab=sqlquery&code=' + 'a'.repeat(2001)).source).toBe(sqlqueryPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { sqlquery: '编译一条 SQL 查询' }, completed: ['sqlquery'] }))
    .toEqual({ version: 1, notes: { sqlquery: '编译一条 SQL 查询' }, completed: ['sqlquery'] });
});

it('opens the IR levels lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=levels')).toMatchObject({ route: 'levels', source: levelsPresets[0].code });
  for (const preset of levelsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'levels', levelsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'levels', source: levelsPresets[2].code, step: 3 });
  expect(readUrl('?lab=levels&code=' + 'a'.repeat(2001)).source).toBe(levelsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { levels: '一种 IR，从高到低' }, completed: ['levels'] }))
    .toEqual({ version: 1, notes: { levels: '一种 IR，从高到低' }, completed: ['levels'] });
});
it('opens the parser generator lab with its preset and a bounded program', () => {
  expect(readUrl('?lab=pgen')).toMatchObject({ route: 'pgen', source: pgenPresets[0].code });
  for (const preset of pgenPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'pgen', pgenPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'pgen', source: pgenPresets[2].code, step: 3 });
  expect(readUrl('?lab=pgen&code=' + 'a'.repeat(2001)).source).toBe(pgenPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { pgen: '用工具生成语法分析器' }, completed: ['pgen'] }))
    .toEqual({ version: 1, notes: { pgen: '用工具生成语法分析器' }, completed: ['pgen'] });
});
it('opens the lab on Python symbol tables and bytecode with its preset and a bounded program', () => {
  expect(readUrl('?lab=pycompile')).toMatchObject({ route: 'pycompile', source: pycompilePresets[0].code });
  for (const preset of pycompilePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'pycompile', pycompilePresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'pycompile', source: pycompilePresets[2].code, step: 3 });
  expect(readUrl('?lab=pycompile&code=' + 'a'.repeat(2001)).source).toBe(pycompilePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { pycompile: 'Python 的符号表和字节码' }, completed: ['pycompile'] }))
    .toEqual({ version: 1, notes: { pycompile: 'Python 的符号表和字节码' }, completed: ['pycompile'] });
});
it('opens the lab on Python objects, types and protocols with its preset and a bounded program', () => {
  expect(readUrl('?lab=pyobject')).toMatchObject({ route: 'pyobject', source: pyobjectPresets[0].code });
  for (const preset of pyobjectPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'pyobject', pyobjectPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'pyobject', source: pyobjectPresets[2].code, step: 3 });
  expect(readUrl('?lab=pyobject&code=' + 'a'.repeat(2001)).source).toBe(pyobjectPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { pyobject: 'Python 的对象、类型和协议' }, completed: ['pyobject'] }))
    .toEqual({ version: 1, notes: { pyobject: 'Python 的对象、类型和协议' }, completed: ['pyobject'] });
});
it('opens the lab on tiered compilation and on-stack replacement with its preset and a bounded program', () => {
  expect(readUrl('?lab=tiered')).toMatchObject({ route: 'tiered', source: tieredPresets[0].code });
  for (const preset of tieredPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'tiered', tieredPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'tiered', source: tieredPresets[2].code, step: 3 });
  expect(readUrl('?lab=tiered&code=' + 'a'.repeat(2001)).source).toBe(tieredPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { tiered: '分层编译和栈上替换' }, completed: ['tiered'] }))
    .toEqual({ version: 1, notes: { tiered: '分层编译和栈上替换' }, completed: ['tiered'] });
});
it('opens the lab on building the symbol table in passes with its preset and a bounded program', () => {
  expect(readUrl('?lab=symtab')).toMatchObject({ route: 'symtab', source: symtabPresets[0].code });
  for (const preset of symtabPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'symtab', symtabPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'symtab', source: symtabPresets[2].code, step: 3 });
  expect(readUrl('?lab=symtab&code=' + 'a'.repeat(2001)).source).toBe(symtabPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { symtab: '符号表分几遍建立' }, completed: ['symtab'] }))
    .toEqual({ version: 1, notes: { symtab: '符号表分几遍建立' }, completed: ['symtab'] });
});
it('opens the lab on exceptions, from the check to the machine with its preset and a bounded program', () => {
  expect(readUrl('?lab=exceptions')).toMatchObject({ route: 'exceptions', source: exceptionsPresets[0].code });
  for (const preset of exceptionsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'exceptions', exceptionsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'exceptions', source: exceptionsPresets[2].code, step: 3 });
  expect(readUrl('?lab=exceptions&code=' + 'a'.repeat(2001)).source).toBe(exceptionsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { exceptions: '异常：从检查到执行' }, completed: ['exceptions'] }))
    .toEqual({ version: 1, notes: { exceptions: '异常：从检查到执行' }, completed: ['exceptions'] });
});
it('opens the lab on rewriting SSA with rules with its preset and a bounded program', () => {
  expect(readUrl('?lab=rewrite')).toMatchObject({ route: 'rewrite', source: rewritePresets[0].code });
  for (const preset of rewritePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'rewrite', rewritePresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'rewrite', source: rewritePresets[2].code, step: 3 });
  expect(readUrl('?lab=rewrite&code=' + 'a'.repeat(2001)).source).toBe(rewritePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { rewrite: '用规则改写 SSA' }, completed: ['rewrite'] }))
    .toEqual({ version: 1, notes: { rewrite: '用规则改写 SSA' }, completed: ['rewrite'] });
});
it('opens the lab on null safety with flow-sensitive types with its preset and a bounded program', () => {
  expect(readUrl('?lab=nullsafe')).toMatchObject({ route: 'nullsafe', source: nullsafePresets[0].code });
  for (const preset of nullsafePresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'nullsafe', nullsafePresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'nullsafe', source: nullsafePresets[2].code, step: 3 });
  expect(readUrl('?lab=nullsafe&code=' + 'a'.repeat(2001)).source).toBe(nullsafePresets[0].code);
  expect(validateNotebook({ version: 1, notes: { nullsafe: 'Null 安全：检查过的值换一个类型' }, completed: ['nullsafe'] }))
    .toEqual({ version: 1, notes: { nullsafe: 'Null 安全：检查过的值换一个类型' }, completed: ['nullsafe'] });
});
it('opens the lab on assembling, linking and starting a program with its preset and a bounded program', () => {
  expect(readUrl('?lab=linking')).toMatchObject({ route: 'linking', source: linkingPresets[0].code });
  for (const preset of linkingPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'linking', linkingPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'linking', source: linkingPresets[2].code, step: 3 });
  expect(readUrl('?lab=linking&code=' + 'a'.repeat(2001)).source).toBe(linkingPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { linking: '从汇编到进程：汇编、链接和启动' }, completed: ['linking'] }))
    .toEqual({ version: 1, notes: { linking: '从汇编到进程：汇编、链接和启动' }, completed: ['linking'] });
});
it('opens the lab on how many Tokens a hand-written parser looks ahead with its preset and a bounded program', () => {
  expect(readUrl('?lab=lookahead')).toMatchObject({ route: 'lookahead', source: lookaheadPresets[0].code });
  for (const preset of lookaheadPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'lookahead', lookaheadPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'lookahead', source: lookaheadPresets[2].code, step: 3 });
  expect(readUrl('?lab=lookahead&code=' + 'a'.repeat(2001)).source).toBe(lookaheadPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lookahead: '往后看几个 Token：手写的语法分析器怎样选路' }, completed: ['lookahead'] }))
    .toEqual({ version: 1, notes: { lookahead: '往后看几个 Token：手写的语法分析器怎样选路' }, completed: ['lookahead'] });
});
it('opens the lab on line ends that finish a statement with its preset and a bounded program', () => {
  expect(readUrl('?lab=lineends')).toMatchObject({ route: 'lineends', source: lineendsPresets[0].code });
  for (const preset of lineendsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'lineends', lineendsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'lineends', source: lineendsPresets[2].code, step: 3 });
  expect(readUrl('?lab=lineends&code=' + 'a'.repeat(2001)).source).toBe(lineendsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { lineends: '行尾要不要分号：Go、Kotlin 和 JavaScript 的三种规则' }, completed: ['lineends'] }))
    .toEqual({ version: 1, notes: { lineends: '行尾要不要分号：Go、Kotlin 和 JavaScript 的三种规则' }, completed: ['lineends'] });
});
it('opens the lab on writing an instruction table with its preset and a bounded program', () => {
  expect(readUrl('?lab=tiles')).toMatchObject({ route: 'tiles', source: tilesPresets[0].code });
  for (const preset of tilesPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'tiles', tilesPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'tiles', source: tilesPresets[2].code, step: 3 });
  expect(readUrl('?lab=tiles&code=' + 'a'.repeat(2001)).source).toBe(tilesPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { tiles: '自己写一张指令表：贪婪地选，还是算清楚再选' }, completed: ['tiles'] }))
    .toEqual({ version: 1, notes: { tiles: '自己写一张指令表：贪婪地选，还是算清楚再选' }, completed: ['tiles'] });
});
it('opens the lab on goroutines and their scheduler with its preset and a bounded program', () => {
  expect(readUrl('?lab=gosched')).toMatchObject({ route: 'gosched', source: goschedPresets[0].code });
  for (const preset of goschedPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'gosched', goschedPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'gosched', source: goschedPresets[2].code, step: 3 });
  expect(readUrl('?lab=gosched&code=' + 'a'.repeat(2001)).source).toBe(goschedPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { gosched: 'goroutine 怎样排队：通道、调度器和线程' }, completed: ['gosched'] }))
    .toEqual({ version: 1, notes: { gosched: 'goroutine 怎样排队：通道、调度器和线程' }, completed: ['gosched'] });
});
it('opens the lab on ownership, moves and drops with its preset and a bounded program', () => {
  expect(readUrl('?lab=ownership')).toMatchObject({ route: 'ownership', source: ownershipPresets[0].code });
  for (const preset of ownershipPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'ownership', ownershipPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'ownership', source: ownershipPresets[2].code, step: 3 });
  expect(readUrl('?lab=ownership&code=' + 'a'.repeat(2001)).source).toBe(ownershipPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { ownership: '谁来丢弃：Rust 和 Rattle 的所有权' }, completed: ['ownership'] }))
    .toEqual({ version: 1, notes: { ownership: '谁来丢弃：Rust 和 Rattle 的所有权' }, completed: ['ownership'] });
});
it('opens the lab on borrow checking with its preset and a bounded program', () => {
  expect(readUrl('?lab=borrowck')).toMatchObject({ route: 'borrowck', source: borrowckPresets[0].code });
  for (const preset of borrowckPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'borrowck', borrowckPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'borrowck', source: borrowckPresets[2].code, step: 3 });
  expect(readUrl('?lab=borrowck&code=' + 'a'.repeat(2001)).source).toBe(borrowckPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { borrowck: '借出去多久：Rust 和 Rattle 的借用检查' }, completed: ['borrowck'] }))
    .toEqual({ version: 1, notes: { borrowck: '借出去多久：Rust 和 Rattle 的借用检查' }, completed: ['borrowck'] });
});
it('opens the lab on pattern matching with its preset and a bounded program', () => {
  expect(readUrl('?lab=matching')).toMatchObject({ route: 'matching', source: matchingPresets[0].code });
  for (const preset of matchingPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'matching', matchingPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'matching', source: matchingPresets[2].code, step: 3 });
  expect(readUrl('?lab=matching&code=' + 'a'.repeat(2001)).source).toBe(matchingPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { matching: '一种情况也不漏：模式匹配的检查与编译' }, completed: ['matching'] }))
    .toEqual({ version: 1, notes: { matching: '一种情况也不漏：模式匹配的检查与编译' }, completed: ['matching'] });
});
it('opens the lab on contracts with its preset and a bounded program', () => {
  expect(readUrl('?lab=contracts')).toMatchObject({ route: 'contracts', source: contractsPresets[0].code });
  for (const preset of contractsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'contracts', contractsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'contracts', source: contractsPresets[2].code, step: 3 });
  expect(readUrl('?lab=contracts&code=' + 'a'.repeat(2001)).source).toBe(contractsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { contracts: '先证明，再编译：契约与证明义务' }, completed: ['contracts'] }))
    .toEqual({ version: 1, notes: { contracts: '先证明，再编译：契约与证明义务' }, completed: ['contracts'] });
});
it('opens the lab on proving a compiler with its preset and a bounded program', () => {
  expect(readUrl('?lab=proven')).toMatchObject({ route: 'proven', source: provenPresets[0].code });
  for (const preset of provenPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'proven', provenPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'proven', source: provenPresets[2].code, step: 3 });
  expect(readUrl('?lab=proven&code=' + 'a'.repeat(2001)).source).toBe(provenPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { proven: '编译器自己对不对：逐条证明编译规则' }, completed: ['proven'] }))
    .toEqual({ version: 1, notes: { proven: '编译器自己对不对：逐条证明编译规则' }, completed: ['proven'] });
});
it('opens the lab on trait solving with its preset and a bounded program', () => {
  expect(readUrl('?lab=traits')).toMatchObject({ route: 'traits', source: traitsPresets[0].code });
  for (const preset of traitsPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'traits', traitsPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'traits', source: traitsPresets[2].code, step: 3 });
  expect(readUrl('?lab=traits&code=' + 'a'.repeat(2001)).source).toBe(traitsPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { traits: 'trait 求解：编译器怎样找到该用的 impl' }, completed: ['traits'] }))
    .toEqual({ version: 1, notes: { traits: 'trait 求解：编译器怎样找到该用的 impl' }, completed: ['traits'] });
});
it('opens the lab on lowering in TurboFan with its preset and a bounded program', () => {
  expect(readUrl('?lab=turbofan')).toMatchObject({ route: 'turbofan', source: turbofanPresets[0].code });
  for (const preset of turbofanPresets) expect(preset.code.length).toBeLessThanOrEqual(2000);
  const shared = shareUrl('http://localhost:5173', 'turbofan', turbofanPresets[2].code, 3, defaultOptions);
  expect(readUrl(new URL(shared).search)).toMatchObject({ route: 'turbofan', source: turbofanPresets[2].code, step: 3 });
  expect(readUrl('?lab=turbofan&code=' + 'a'.repeat(2001)).source).toBe(turbofanPresets[0].code);
  expect(validateNotebook({ version: 1, notes: { turbofan: '逐级降低：a + b 怎样变成机器操作' }, completed: ['turbofan'] }))
    .toEqual({ version: 1, notes: { turbofan: '逐级降低：a + b 怎样变成机器操作' }, completed: ['turbofan'] });
});
