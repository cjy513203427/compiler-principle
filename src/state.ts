import { lessons, presets, flowPresets, dataflowPresets, defaultOptions } from './content/lessons';
import { T } from './i18n';
import type { Stage, OptimizationOptions } from './compiler/model';
import { assemblyTopics } from './content/assembly';
import type { AssemblyNoteId } from './compiler/assembly/model';
import { dominancePresets } from './content/dominance';
import { automataPresets } from './content/automata';
import { grammarPresets } from './content/grammar';
import { lrPresets } from './content/lr';
import { ssaPresets } from './content/ssa';
import { minimizationPresets } from './content/minimize';
import { outSsaPresets } from './content/outssa';
import { functionPresets } from './content/functions';
import { regallocPresets } from './content/regalloc';
import { schedulePresets } from './content/schedule';
import { redundancyPresets } from './content/redundancy';
import { loopOptPresets } from './content/loopopt';
import { prePresets } from './content/pre';
import { lcmPresets } from './content/lcm';
import { ivelimPresets } from './content/ivelim';
import { reassocPresets } from './content/reassoc';
import { irFormsPresets } from './content/irforms';
import { pdgPresets } from './content/pdg';
import { flowOptPresets } from './content/flowopt';
import { machinePresets } from './content/machines';
import { gcPresets } from './content/gc';
import { ssaOptPresets } from './content/ssaopt';
import { normalizeRegisterSettings, type RegisterSettings } from './compiler/regalloc';
import { codegenPresets } from './content/codegen';
import { interprocPresets } from './content/interproc';
import { tailCallPresets } from './content/tailcall';
import { attributePresets } from './content/attribute';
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
import { normalizeCodegenSettings, type CodegenSettings } from './compiler/codegen';
import { normalizeAttributeOrder, type AttributeOrder } from './compiler/attribute';

export type Route = Stage | 'home' | 'notes' | 'sources' | 'assembly' | 'glossary';
export type NoteId = Stage | AssemblyNoteId;
export const MAX_SOURCE = 2000;
export function readUrl(search: string) {
  const params = new URLSearchParams(search);
  const requested = params.get('lab');
  const route: Route = [
    ...lessons.map((l) => l.id),
    'home',
    'notes',
    'sources',
    'assembly',
    'glossary',
  ].includes(requested || '')
    ? (requested as Route)
    : 'home';
  const raw = params.get('code');
  const source =
    raw !== null && raw.length <= MAX_SOURCE
      ? raw
      : route === 'functions'
        ? functionPresets[0].code
        : route === 'interproc'
        ? interprocPresets[0].code
        : route === 'tailcall'
        ? tailCallPresets[0].code
        : route === 'attribute'
        ? attributePresets[0].code
        : route === 'contextfree'
        ? contextFreePresets[0].code
        : route === 'activation'
        ? activationPresets[0].code
        : route === 'escape'
        ? escapePresets[0].code
        : route === 'gengc'
        ? gengcPresets[0].code
        : route === 'lalr'
        ? lalrPresets[0].code
        : route === 'speculate'
        ? speculatePresets[0].code
        : route === 'vectorize'
        ? vectorizePresets[0].code
        : route === 'bounds'
        ? boundsPresets[0].code
        : route === 'backtrack'
        ? backtrackPresets[0].code
        : route === 'closure'
        ? closurePresets[0].code
        : route === 'typeinfer'
        ? typeInferPresets[0].code
        : route === 'flowcheck'
        ? flowCheckPresets[0].code
        : route === 'refcount'
        ? refcountPresets[0].code
        : route === 'safepoint'
        ? safepointPresets[0].code
        : route === 'devirt'
        ? devirtPresets[0].code
        : route === 'alias'
        ? aliasPresets[0].code
        : route === 'burs'
        ? bursPresets[0].code
        : route === 'concurrent'
        ? concurrentPresets[0].code
        : route === 'locks'
        ? locksPresets[0].code
        : route === 'slp'
        ? slpPresets[0].code
        : route === 'recovery'
        ? recoveryPresets[0].code
        : route === 'memssa'
        ? memssaPresets[0].code
        : route === 'precedence'
        ? precedencePresets[0].code
        : route === 'coroutine'
        ? coroutinePresets[0].code
        : route === 'generics'
        ? genericsPresets[0].code
        : route === 'variance'
        ? variancePresets[0].code
        : route === 'desugar'
        ? desugarPresets[0].code
        : route === 'macro'
        ? macroPresets[0].code
        : route === 'shapes'
        ? shapesPresets[0].code
        : route === 'lazy'
        ? lazyPresets[0].code
        : route === 'ignition'
        ? ignitionPresets[0].code
        : route === 'dispatch'
        ? dispatchPresets[0].code
        : route === 'specialize'
        ? specializePresets[0].code
        : route === 'seanodes'
        ? seaNodesPresets[0].code
        : route === 'memmodel'
        ? memoryModelPresets[0].code
        : route === 'actors'
        ? actorsPresets[0].code
        : route === 'objects'
        ? objectsPresets[0].code
        : route === 'lazyeval'
        ? lazyevalPresets[0].code
        : route === 'sqlquery'
        ? sqlqueryPresets[0].code
        : route === 'levels'
        ? levelsPresets[0].code
        : route === 'pgen'
        ? pgenPresets[0].code
        : route === 'pycompile'
        ? pycompilePresets[0].code
        : route === 'pyobject'
        ? pyobjectPresets[0].code
        : route === 'tiered'
        ? tieredPresets[0].code
        : route === 'symtab'
        ? symtabPresets[0].code
        : route === 'exceptions'
        ? exceptionsPresets[0].code
        : route === 'rewrite'
        ? rewritePresets[0].code
        : route === 'nullsafe'
        ? nullsafePresets[0].code
        : route === 'linking'
        ? linkingPresets[0].code
        : route === 'lookahead'
        ? lookaheadPresets[0].code
        : route === 'lineends'
        ? lineendsPresets[0].code
        : route === 'tiles'
        ? tilesPresets[0].code
        : route === 'gosched'
        ? goschedPresets[0].code
        : route === 'ownership'
        ? ownershipPresets[0].code
        : route === 'borrowck'
        ? borrowckPresets[0].code
        : route === 'matching'
        ? matchingPresets[0].code
        : route === 'contracts'
        ? contractsPresets[0].code
        : route === 'proven'
        ? provenPresets[0].code
        : route === 'traits'
        ? traitsPresets[0].code
        : route === 'turbofan'
        ? turbofanPresets[0].code
        : route === 'regalloc'
        ? regallocPresets[0].code
        : route === 'schedule'
        ? schedulePresets[0].code
        : route === 'cse'
        ? redundancyPresets[0].code
        : route === 'loopopt'
        ? loopOptPresets[0].code
        : route === 'pre'
        ? prePresets[0].code
        : route === 'lcm'
        ? lcmPresets[0].code
        : route === 'ivelim'
        ? ivelimPresets[0].code
        : route === 'reassoc'
        ? reassocPresets[0].code
        : route === 'irforms'
        ? irFormsPresets[0].code
        : route === 'pdg'
        ? pdgPresets[0].code
        : route === 'flowopt'
        ? flowOptPresets[0].code
        : route === 'machines'
        ? machinePresets[0].code
        : route === 'ssaopt'
        ? ssaOptPresets[0].code
        : route === 'codegen'
        ? codegenPresets[0].code
        : route === 'gc'
        ? gcPresets[0].code
        : route === 'cfg'
        ? flowPresets[0].code
        : route === 'dataflow'
          ? dataflowPresets[0].code
          : route === 'outssa'
            ? outSsaPresets[0].code
            : route === 'ssa'
              ? ssaPresets[0].code
              : route === 'dominance'
                ? dominancePresets[0].code
                : route === 'minimize'
                  ? minimizationPresets[0].code
                  : route === 'automata'
                    ? automataPresets[0].code
                    : route === 'grammar'
                      ? grammarPresets[0].code
                      : route === 'lr'
                        ? lrPresets[0].code
                        : presets[0].code;
  const step = Math.max(0, Math.min(10000, Math.floor(Number(params.get('step')) || 0)));
  const flags = params.get('opt');
  const options: OptimizationOptions =
    flags && /^[01]{3,4}$/.test(flags)
      ? // Links from before the algebra switch carry three flags and keep their old result.
        { fold: flags[0] === '1', propagate: flags[1] === '1', dead: flags[2] === '1', algebra: flags[3] === '1' }
      : route === 'vm'
        ? { fold: false, propagate: false, dead: false, algebra: false }
        : defaultOptions;
  const registers = normalizeRegisterSettings(params.get('regs') ?? undefined, params.get('alloc'));
  const codegen = normalizeCodegenSettings(params.get('pool') ?? undefined, params.get('ir') ?? undefined);
  const attributeOrder = normalizeAttributeOrder(params.get('order'));
  return { route, source, step, options, registers, codegen, attributeOrder };
}
export function shareUrl(
  base: string,
  route: Route,
  source: string,
  step: number,
  options: OptimizationOptions,
  registers?: RegisterSettings,
  codegen?: CodegenSettings,
  attributeOrder?: AttributeOrder,
) {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('lab', route);
  url.searchParams.set('code', source);
  url.searchParams.set('step', String(step));
  url.searchParams.set('opt', `${+options.fold}${+options.propagate}${+options.dead}${+!!options.algebra}`);
  if ((route === 'regalloc' || route === 'schedule') && registers) {
    url.searchParams.set('regs', String(registers.count));
    url.searchParams.set('alloc', registers.algorithm);
  }
  if (route === 'codegen' && codegen) {
    url.searchParams.set('pool', codegen.pool);
    url.searchParams.set('ir', codegen.input);
  }
  if (route === 'attribute' && attributeOrder) url.searchParams.set('order', attributeOrder);
  return url.href;
}
export interface Notebook {
  version: 1;
  notes: Partial<Record<NoteId, string>>;
  completed: NoteId[];
}
export const emptyNotebook = (): Notebook => ({ version: 1, notes: {}, completed: [] });
export function validateNotebook(value: unknown): Notebook {
  if (!value || typeof value !== 'object') throw new Error(T('笔记文件格式不正确。'));
  const data = value as Partial<Notebook>;
  if (
    data.version !== 1 ||
    !data.notes ||
    typeof data.notes !== 'object' ||
    Array.isArray(data.notes) ||
    !Array.isArray(data.completed)
  )
    throw new Error(T('笔记版本或内容不正确。'));
  const notes: Notebook['notes'] = {};
  const ids: NoteId[] = [...lessons.map((l) => l.id), ...assemblyTopics.map((l) => l.noteId)];
  for (const id of ids) {
    const text = data.notes[id];
    if (text !== undefined && (typeof text !== 'string' || text.length > 20000))
      throw new Error(T('单篇笔记需要是 20,000 字以内的文本。'));
    if (text !== undefined) notes[id] = text;
  }
  return {
    version: 1,
    notes,
    completed: [...new Set(data.completed.filter((id) => ids.includes(id)))],
  };
}
export const STORAGE_KEY = 'compiler-notebook-v1';
