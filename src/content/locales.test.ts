/**
 * Page and compiler modules translate when they are imported, so each language reloads them after
 * switching the locale. These tests run every preset in English and German, check that the results
 * match the Chinese run (translated presets differ only in comments), and scan every exported text
 * and every analysis result for leftover Chinese, sentences run together or missing-translation
 * warnings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CJK = /[　-〿一-鿿＀-￯]/;
/** The Chinese book's URLs and chapter file names stay Chinese in every language. */
const SOURCE_KEY = /^(https?:\/\/|\d\d [^/]*\.md$)/;
/** Source positions shift when a preset's translated comment changes length. */
const POSITION_KEY = /^(start|end|pos|position|offset|inputOffset|line|column|cursor|location)$/i;

/** Every string reachable from a value, with its path; functions are skipped. */
function strings(value: unknown, path = '', seen = new Set<unknown>()): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'function' ? [] : strings(child, `${path}.${key}`, seen),
  );
}
const chinese = (pairs: [string, string][]) =>
  pairs.filter(([, text]) => CJK.test(text) && !SOURCE_KEY.test(text)).map(([p, t]) => `${p}: ${t}`);

/**
 * Sentences translated one by one and then run together (“…LR(0) state 1.Every item…”):
 * Chinese needs no space between sentences, English and German do, so join them with
 * sentences() from src/i18n. Words that start with a quote, a single letter and a dot, or contain
 * @ are names such as „Symbol.Attribut“, p.Feld or f@1.Parameter; links are skipped too, and so are
 * the wide forms of V8's bytecode, LdaSmi.Wide and LdaSmi.ExtraWide, the classes java.lang.X and Outer.X of lab 79,
 * and names of Go code in lab 81, such as v_0.Op and typ.UInt64.
 */
const JOINED = /\S*[a-z0-9)\]”’%äöüß][.!?][A-ZÄÖÜ]\S*/g;
const joined = (pairs: [string, string][]) =>
  pairs.flatMap(([path, text]) =>
    [...text.matchAll(JOINED)].filter(([word]) => !/^[„“"‘'(`]|^[A-Za-z][.]|@|:\/\/|^\w+\.(Extra)?Wide$|^(java\.lang|Outer)\.\w+[),.;]*$|\b(types?|typ|cond|[a-z][\d_]*|Func|Config)\.(Op|Args|AuxInt|Type|TypeFlags|Types|Config|Uses|Pos|Block|AddArg\d?|U?Int\d+|Bool)\b/.test(word)).map(([word]) => `${path}: ${word}`),
  );

/** Numbers and booleans of a result in walk order: everything a translation must not change. */
function fingerprint(value: unknown, skipPositions: boolean, seen = new Set<unknown>()): unknown[] {
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return [String(value)];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return [value.length, ...value.flatMap((v) => fingerprint(v, skipPositions, seen))];
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'function' || (skipPositions && POSITION_KEY.test(key))
      ? []
      : [key, ...fingerprint(child, skipPositions, seen)],
  );
}

interface Preset {
  id: string;
  code: string;
}
type Runner = (code: string) => unknown;

/** Every preset list with the analysis the page runs on it. */
async function labs() {
  const compiler = await import('../compiler');
  const { defaultRegisterSettings } = await import('../compiler/regalloc');
  const { defaultCodegenSettings } = await import('../compiler/codegen');
  const program: Runner = (code) =>
    compiler.compile(code, { fold: true, propagate: true, dead: true }, {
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
      schedule: true,
      registers: defaultRegisterSettings,
      codegen: defaultCodegenSettings,
    });
  const own = {
    automata: (await import('../compiler/automata')).analyzeAutomata,
    grammar: (await import('../compiler/grammar')).analyzeGrammar,
    lr: (await import('../compiler/lr')).analyzeLr,
    minimize: (await import('../compiler/minimize')).analyzeMinimization,
    functions: (await import('../compiler/functions')).analyzeFunctions,
    interproc: (await import('../compiler/interproc')).analyzeInterproc,
    tailcall: (await import('../compiler/tailcall')).analyzeTailCalls,
    gc: (await import('../compiler/gc')).analyzeGc,
    copies: (await import('../compiler/outssa')).analyzeCopyExperiment,
    attribute: (await import('../compiler/attribute')).analyzeAttributes,
    contextfree: (await import('../compiler/contextfree')).analyzeContextFree,
    activation: (await import('../compiler/activation')).analyzeActivation,
    escape: (await import('../compiler/escape')).analyzeEscapeSource,
    gengc: (await import('../compiler/gengc')).analyzeGenGcSource,
    lalr: (await import('../compiler/lalr')).analyzeLalr,
    speculate: (await import('../compiler/speculate')).analyzeSpeculation,
    vectorize: (await import('../compiler/vectorize')).analyzeVectorization,
    bounds: (await import('../compiler/bounds')).analyzeBounds,
    backtrack: (await import('../compiler/backtrack')).analyzeBacktrack,
    closure: (await import('../compiler/closure')).analyzeClosures,
    typeinfer: (await import('../compiler/typeinfer')).analyzeTypeInference,
    flowcheck: (await import('../compiler/flowcheck')).analyzeFlow,
    refcount: (await import('../compiler/refcount')).analyzeRefcount,
    safepoint: (await import('../compiler/safepoint')).analyzeSafepoint,
    devirt: (await import('../compiler/devirt')).analyzeDevirt,
    alias: (await import('../compiler/alias')).analyzeAlias,
    burs: (await import('../compiler/burs')).analyzeBurs,
    concurrent: (await import('../compiler/concurrent')).analyzeConcurrent,
    locks: (await import('../compiler/locks')).analyzeLocks,
    slp: (await import('../compiler/slp')).analyzeSlp,
    recovery: (await import('../compiler/recovery')).analyzeRecovery,
    memssa: (await import('../compiler/memssa')).analyzeMemssa,
    precedence: (await import('../compiler/precedence')).analyzePrecedence,
    coroutine: (await import('../compiler/coroutine')).analyzeCoroutines,
    generics: (await import('../compiler/generics')).analyzeGenerics,
    variance: (await import('../compiler/variance')).analyzeVariance,
    desugar: (await import('../compiler/desugar')).analyzeSugar,
    macro: (await import('../compiler/macro')).analyzeMacros,
    shapes: (await import('../compiler/shapes')).analyzeShapes,
    lazy: (await import('../compiler/lazy')).analyzeLazy,
    ignition: (await import('../compiler/ignition')).analyzeIgnition,
    dispatch: (await import('../compiler/dispatch')).analyzeDispatch,
    specialize: (await import('../compiler/specialize')).analyzeSpecialize,
    seanodes: (await import('../compiler/seanodes')).analyzeSeaNodes,
    memmodel: (await import('../compiler/memmodel')).analyzeMemory,
    actors: (await import('../compiler/actors')).analyzeActors,
    objects: (await import('../compiler/cppobjects')).analyzeObjects,
    lazyeval: (await import('../compiler/lazyeval')).analyzeLazyEval,
    sqlquery: (await import('../compiler/sqlquery')).analyzeSqlQuery,
    levels: (await import('../compiler/levels')).analyzeLevels,
    pgen: (await import('../compiler/pgen')).analyzePgen,
    pycompile: (await import('../compiler/pycompile')).analyzePycompile,
    pyobject: (await import('../compiler/pyobject')).analyzePyobject,
    tiered: (await import('../compiler/tiered')).analyzeTiered,
    symtab: (await import('../compiler/symtab')).analyzeSymtab,
    exceptions: (await import('../compiler/exceptions')).analyzeExceptions,
    rewrite: (await import('../compiler/rewrite')).analyzeRewrite,
    nullsafe: (await import('../compiler/nullsafe')).analyzeNullsafe,
    linking: (await import('../compiler/linking')).analyzeLinking,
    lookahead: (await import('../compiler/lookahead')).analyzeLookahead,
    lineends: (await import('../compiler/lineends')).analyzeLineends,
    tiles: (await import('../compiler/tiles')).analyzeTiles,
    gosched: (await import('../compiler/gosched')).analyzeGo,
    ownership: (await import('../compiler/ownership')).analyzeOwnership,
    borrowck: (await import('../compiler/borrowck')).analyzeBorrows,
    matching: (await import('../compiler/matching')).analyzeMatching,
    contracts: (await import('../compiler/contracts')).analyzeContracts,
    proven: (await import('../compiler/proven')).analyzeProven,
    traits: (await import('../compiler/traits')).analyzeTraits,
    turbofan: (await import('../compiler/turbofan')).analyzeTurbofan,
  };
  const lessons = await import('./lessons');
  const lists: [string, Preset[], Runner][] = [
    ['lessons', lessons.presets, program],
    ['flow', lessons.flowPresets, program],
    ['dataflow', lessons.dataflowPresets, program],
    ['dominance', (await import('./dominance')).dominancePresets, program],
    ['ssa', (await import('./ssa')).ssaPresets, program],
    ['outssa', (await import('./outssa')).outSsaPresets, program],
    ['regalloc', (await import('./regalloc')).regallocPresets, program],
    ['schedule', (await import('./schedule')).schedulePresets, program],
    ['redundancy', (await import('./redundancy')).redundancyPresets, program],
    ['loopopt', (await import('./loopopt')).loopOptPresets, program],
    ['pre', (await import('./pre')).prePresets, program],
    ['lcm', (await import('./lcm')).lcmPresets, program],
    ['ivelim', (await import('./ivelim')).ivelimPresets, program],
    ['reassoc', (await import('./reassoc')).reassocPresets, program],
    ['irforms', (await import('./irforms')).irFormsPresets, program],
    ['pdg', (await import('./pdg')).pdgPresets, program],
    ['flowopt', (await import('./flowopt')).flowOptPresets, program],
    ['machines', (await import('./machines')).machinePresets, program],
    ['ssaopt', (await import('./ssaopt')).ssaOptPresets, program],
    ['codegen', (await import('./codegen')).codegenPresets, program],
    ['automata', (await import('./automata')).automataPresets, own.automata],
    ['minimize', (await import('./minimize')).minimizationPresets, own.minimize],
    ['grammar', (await import('./grammar')).grammarPresets, own.grammar],
    ['lr', (await import('./lr')).lrPresets, own.lr],
    ['functions', (await import('./functions')).functionPresets, own.functions],
    ['interproc', (await import('./interproc')).interprocPresets, own.interproc],
    ['tailcall', (await import('./tailcall')).tailCallPresets, own.tailcall],
    ['gc', (await import('./gc')).gcPresets, own.gc],
    ['copies', (await import('./outssa')).copyPresets, own.copies],
    ['attribute', (await import('./attribute')).attributePresets, own.attribute],
    ['contextfree', (await import('./contextfree')).contextFreePresets, own.contextfree],
    ['activation', (await import('./activation')).activationPresets, own.activation],
    ['escape', (await import('./escape')).escapePresets, own.escape],
    ['gengc', (await import('./gengc')).gengcPresets, own.gengc],
    ['lalr', (await import('./lalr')).lalrPresets, own.lalr],
    ['speculate', (await import('./speculate')).speculatePresets, own.speculate],
    ['vectorize', (await import('./vectorize')).vectorizePresets, own.vectorize],
    ['bounds', (await import('./bounds')).boundsPresets, own.bounds],
    ['backtrack', (await import('./backtrack')).backtrackPresets, own.backtrack],
    ['closure', (await import('./closure')).closurePresets, own.closure],
    ['typeinfer', (await import('./typeinfer')).typeInferPresets, own.typeinfer],
    ['flowcheck', (await import('./flowcheck')).flowCheckPresets, own.flowcheck],
    ['refcount', (await import('./refcount')).refcountPresets, own.refcount],
    ['safepoint', (await import('./safepoint')).safepointPresets, own.safepoint],
    ['devirt', (await import('./devirt')).devirtPresets, own.devirt],
    ['alias', (await import('./alias')).aliasPresets, own.alias],
    ['burs', (await import('./burs')).bursPresets, own.burs],
    ['concurrent', (await import('./concurrent')).concurrentPresets, own.concurrent],
    ['locks', (await import('./locks')).locksPresets, own.locks],
    ['slp', (await import('./slp')).slpPresets, own.slp],
    ['recovery', (await import('./recovery')).recoveryPresets, own.recovery],
    ['memssa', (await import('./memssa')).memssaPresets, own.memssa],
    ['precedence', (await import('./precedence')).precedencePresets, own.precedence],
    ['coroutine', (await import('./coroutine')).coroutinePresets, own.coroutine],
    ['generics', (await import('./generics')).genericsPresets, own.generics],
    ['variance', (await import('./variance')).variancePresets, own.variance],
    ['desugar', (await import('./desugar')).desugarPresets, own.desugar],
    ['macro', (await import('./macro')).macroPresets, own.macro],
    ['shapes', (await import('./shapes')).shapesPresets, own.shapes],
    ['lazy', (await import('./lazy')).lazyPresets, own.lazy],
    ['ignition', (await import('./ignition')).ignitionPresets, own.ignition],
    ['dispatch', (await import('./dispatch')).dispatchPresets, own.dispatch],
    ['specialize', (await import('./specialize')).specializePresets, own.specialize],
    ['seanodes', (await import('./seanodes')).seaNodesPresets, own.seanodes],
    ['memmodel', (await import('./memmodel')).memoryModelPresets, own.memmodel],
    ['actors', (await import('./actors')).actorsPresets, own.actors],
    ['objects', (await import('./objects')).objectsPresets, own.objects],
    ['lazyeval', (await import('./lazyeval')).lazyevalPresets, own.lazyeval],
    ['sqlquery', (await import('./sqlquery')).sqlqueryPresets, own.sqlquery],
    ['levels', (await import('./levels')).levelsPresets, own.levels],
    ['pgen', (await import('./pgen')).pgenPresets, own.pgen],
    ['pycompile', (await import('./pycompile')).pycompilePresets, own.pycompile],
    ['pyobject', (await import('./pyobject')).pyobjectPresets, own.pyobject],
    ['tiered', (await import('./tiered')).tieredPresets, own.tiered],
    ['symtab', (await import('./symtab')).symtabPresets, own.symtab],
    ['exceptions', (await import('./exceptions')).exceptionsPresets, own.exceptions],
    ['rewrite', (await import('./rewrite')).rewritePresets, own.rewrite],
    ['nullsafe', (await import('./nullsafe')).nullsafePresets, own.nullsafe],
    ['linking', (await import('./linking')).linkingPresets, own.linking],
    ['lookahead', (await import('./lookahead')).lookaheadPresets, own.lookahead],
    ['lineends', (await import('./lineends')).lineendsPresets, own.lineends],
    ['tiles', (await import('./tiles')).tilesPresets, own.tiles],
    ['gosched', (await import('./gosched')).goschedPresets, own.gosched],
    ['ownership', (await import('./ownership')).ownershipPresets, own.ownership],
    ['borrowck', (await import('./borrowck')).borrowckPresets, own.borrowck],
    ['matching', (await import('./matching')).matchingPresets, own.matching],
    ['contracts', (await import('./contracts')).contractsPresets, own.contracts],
    ['proven', (await import('./proven')).provenPresets, own.proven],
    ['traits', (await import('./traits')).traitsPresets, own.traits],
    ['turbofan', (await import('./turbofan')).turbofanPresets, own.turbofan],
  ];
  return lists;
}

/** Content modules whose exports are rendered as page text. */
const CONTENT = {
  lessons: () => import('./lessons'),
  learning: () => import('./learning'),
  glossary: () => import('./glossary'),
  recap: () => import('./recap'),
  assembly: () => import('./assembly'),
  attribute: () => import('./attribute'),
  contextfree: () => import('./contextfree'),
  assemblyReading: () => import('./assembly-reading'),
  automata: () => import('./automata'),
  codegen: () => import('./codegen'),
  dominance: () => import('./dominance'),
  functions: () => import('./functions'),
  gc: () => import('./gc'),
  grammar: () => import('./grammar'),
  interproc: () => import('./interproc'),
  lr: () => import('./lr'),
  loopopt: () => import('./loopopt'),
  pre: () => import('./pre'),
  lcm: () => import('./lcm'),
  ivelim: () => import('./ivelim'),
  reassoc: () => import('./reassoc'),
  irforms: () => import('./irforms'),
  pdg: () => import('./pdg'),
  flowopt: () => import('./flowopt'),
  tailcall: () => import('./tailcall'),
  machines: () => import('./machines'),
  activation: () => import('./activation'),
  escape: () => import('./escape'),
  gengc: () => import('./gengc'),
  lalr: () => import('./lalr'),
  speculate: () => import('./speculate'),
  vectorize: () => import('./vectorize'),
  bounds: () => import('./bounds'),
  backtrack: () => import('./backtrack'),
  closure: () => import('./closure'),
  typeinfer: () => import('./typeinfer'),
  flowcheck: () => import('./flowcheck'),
  refcount: () => import('./refcount'),
  safepoint: () => import('./safepoint'),
  devirt: () => import('./devirt'),
  alias: () => import('./alias'),
  burs: () => import('./burs'),
  concurrent: () => import('./concurrent'),
  locks: () => import('./locks'),
  slp: () => import('./slp'),
  recovery: () => import('./recovery'),
  memssa: () => import('./memssa'),
  precedence: () => import('./precedence'),
  coroutine: () => import('./coroutine'),
  generics: () => import('./generics'),
  variance: () => import('./variance'),
  desugar: () => import('./desugar'),
  macro: () => import('./macro'),
  shapes: () => import('./shapes'),
  lazy: () => import('./lazy'),
  ignition: () => import('./ignition'),
  dispatch: () => import('./dispatch'),
  specialize: () => import('./specialize'),
  seanodes: () => import('./seanodes'),
  memmodel: () => import('./memmodel'),
  actors: () => import('./actors'),
  objects: () => import('./objects'),
  lazyeval: () => import('./lazyeval'),
  sqlquery: () => import('./sqlquery'),
  levels: () => import('./levels'),
  pgen: () => import('./pgen'),
  pycompile: () => import('./pycompile'),
  pyobject: () => import('./pyobject'),
  tiered: () => import('./tiered'),
  symtab: () => import('./symtab'),
  exceptions: () => import('./exceptions'),
  rewrite: () => import('./rewrite'),
  nullsafe: () => import('./nullsafe'),
  linking: () => import('./linking'),
  lookahead: () => import('./lookahead'),
  lineends: () => import('./lineends'),
  tiles: () => import('./tiles'),
  gosched: () => import('./gosched'),
  ownership: () => import('./ownership'),
  borrowck: () => import('./borrowck'),
  matching: () => import('./matching'),
  contracts: () => import('./contracts'),
  proven: () => import('./proven'),
  traits: () => import('./traits'),
  turbofan: () => import('./turbofan'),
  minimize: () => import('./minimize'),
  outssa: () => import('./outssa'),
  redundancy: () => import('./redundancy'),
  regalloc: () => import('./regalloc'),
  schedule: () => import('./schedule'),
  ssa: () => import('./ssa'),
  ssaopt: () => import('./ssaopt'),
};

async function useLocale(locale: 'zh' | 'en' | 'de') {
  vi.resetModules();
  const i18n = await import('../i18n');
  const catalog = locale === 'zh' ? {} : (await import(`../i18n/catalog/${locale}.json`)).default;
  i18n.setLocale(locale, catalog);
}

/** Chinese results, keyed by lab and preset, computed once. */
let reference: Map<string, { code: string; ok: unknown; full: unknown[]; reduced: unknown[] }>;

const okOf = (result: unknown) =>
  result && typeof result === 'object'
    ? 'ok' in result
      ? (result as { ok: unknown }).ok
      : 'diagnostic' in result
        ? !(result as { diagnostic?: unknown }).diagnostic
        : undefined
    : undefined;

describe('presets in every language', () => {
  let warnings: unknown[][] = [];
  beforeEach(() => {
    warnings = [];
    vi.spyOn(console, 'warn').mockImplementation((...args) => void warnings.push(args));
  });
  afterEach(() => vi.restoreAllMocks());

  it('zh reference runs', { timeout: 180_000 }, async () => {
    await useLocale('zh');
    reference = new Map();
    for (const [lab, presets, run] of await labs())
      for (const preset of presets) {
        const result = run(preset.code);
        reference.set(`${lab}/${preset.id}`, {
          code: preset.code,
          ok: okOf(result),
          full: fingerprint(result, false),
          reduced: fingerprint(result, true),
        });
      }
    expect(reference.size).toBeGreaterThan(100);
  });

  for (const locale of ['en', 'de'] as const)
    it(`${locale}: every preset gives the Chinese results, in ${locale} only`, { timeout: 180_000 }, async () => {
      await useLocale(locale);
      const leftovers: string[] = [];
      const runTogether = new Set<string>();
      const differences: string[] = [];
      for (const [lab, presets, run] of await labs())
        for (const preset of presets) {
          const key = `${lab}/${preset.id}`;
          const zh = reference.get(key);
          expect(zh, key).toBeDefined();
          const result = run(preset.code);
          leftovers.push(...chinese(strings(result, key)));
          // Paths without numbers, so a message repeated in every step is reported once.
          for (const found of joined(strings(result, key))) runTogether.add(found.replace(/\.\d+/g, ''));
          const sameCode = zh!.code === preset.code;
          if (okOf(result) !== zh!.ok) differences.push(`${key}: ok ${okOf(result)} vs ${zh!.ok}`);
          else if (sameCode ? fingerprint(result, false).join() !== zh!.full.join()
            : fingerprint(result, true).join() !== zh!.reduced.join())
            differences.push(`${key}: results differ${sameCode ? '' : ' (translated comments)'}`);
          // A translated preset may only change comments; its code lines must stay ASCII.
          if (!sameCode) expect(CJK.test(preset.code), key).toBe(false);
        }
      expect(differences).toEqual([]);
      expect(leftovers.slice(0, 20)).toEqual([]);
      expect([...runTogether].slice(0, 20)).toEqual([]);
      expect(warnings.filter((w) => String(w[0]).includes('[i18n]'))).toEqual([]);
    });

  for (const locale of ['en', 'de'] as const)
    it(`${locale}: content modules export no Chinese`, { timeout: 180_000 }, async () => {
      await useLocale(locale);
      const leftovers: string[] = [];
      const runTogether: string[] = [];
      for (const [name, load] of Object.entries(CONTENT)) {
        const pairs = strings(await load(), name);
        leftovers.push(...chinese(pairs));
        runTogether.push(...joined(pairs));
      }
      expect(leftovers).toEqual([]);
      expect(runTogether).toEqual([]);
      expect(warnings.filter((w) => String(w[0]).includes('[i18n]'))).toEqual([]);
    });
});
