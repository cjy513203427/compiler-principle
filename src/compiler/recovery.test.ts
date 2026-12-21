import { describe, expect, it } from 'vitest';
import { parseGrammarSpec } from './grammar';
import {
  RECOVERY_LIMITS,
  RECOVERY_VERSIONS,
  analyzeRecovery,
  analyzeRecoverySpec,
  episodeOf,
  type RecoveryAnalysis,
  type RecoveryRun,
  type RecoveryVersionId,
} from './recovery';
import { randomRecoveryInput } from './recovery.random';
import { recoveryPresets } from '../content/recovery';

const preset = (id: string) => recoveryPresets.find((item) => item.id === `rec-${id}`)!.code;
const grammarOf = (id: string) => preset(id).split('%%')[0];
const analyze = (source: string) => {
  const outcome = analyzeRecovery(source);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
};
const run = (analysis: RecoveryAnalysis, id: RecoveryVersionId) => analysis.versions.find((item) => item.id === id)!;
const reported = (analysis: RecoveryAnalysis) => RECOVERY_VERSIONS.map((id) => run(analysis, id).reported);
const actions = (item: RecoveryRun, index: number) =>
  item.errors[index].actions.map((action) => `${action.kind}:${action.symbol ?? ''}${action.state ?? ''}`);

/** Properties every analysis keeps, whatever the input. */
function verify(analysis: RecoveryAnalysis) {
  const input = analysis.spec.input;
  expect(analysis.versions.map((item) => item.id)).toEqual(RECOVERY_VERSIONS);
  for (const item of analysis.versions) {
    if (!item.available) continue;
    expect(item.end).not.toBe('limited');
    expect(item.steps).toBeLessThanOrEqual(RECOVERY_LIMITS.steps);
    expect(item.reported + item.suppressed).toBe(item.errors.length);
    // A token is thrown away at most once, in input order.
    expect(item.skipped).toEqual([...new Set(item.skipped)].sort((a, b) => a - b));
    for (const position of item.skipped) expect(position).toBeLessThan(input.length);
    if (item.errors.length) expect(item.errors[0].reported).toBe(true);
    for (const error of item.errors) expect(error.position).toBeLessThanOrEqual(input.length);
    if (item.end === 'accept') expect(item.errors).toEqual([]);
    if (item.end === 'recovered') expect(item.errors.length).toBeGreaterThan(0);
  }
  const stop = run(analysis, 'stop');
  if (stop.available) {
    expect(stop.errors.length).toBeLessThanOrEqual(1);
    expect(stop.end).toBe(stop.errors.length ? 'stopped' : 'accept');
    const panic = run(analysis, 'panic');
    const noisy = run(analysis, 'noisy');
    // The noisy version takes the same actions as panic mode and only reports more.
    expect(noisy.skipped).toEqual(panic.skipped);
    expect(noisy.inserted).toEqual(panic.inserted);
    expect(noisy.popped).toBe(panic.popped);
    expect(noisy.errors.length).toBe(panic.errors.length);
    expect(noisy.reported).toBe(noisy.errors.length);
    for (const id of ['panic', 'repair', 'noisy'] as const) expect(run(analysis, id).end).toBe(stop.errors.length ? 'recovered' : 'accept');
    expect(run(analysis, 'yacc').inserted).toEqual([]);
  }
  // The viable-prefix property: every parser reports its first error at the same token.
  expect(analysis.firstAgrees).toBe(true);
  const kinds = analysis.frames.map((frame) => frame.kind);
  expect(kinds[0]).toBe('input');
  expect(kinds[1]).toBe('stop');
  expect(kinds.at(-2)).toBe('noisy');
  expect(kinds.at(-1)).toBe('complete');
  for (const id of ['panic', 'repair', 'yacc'] as const) {
    const frames = analysis.frames.filter((frame) => frame.kind === 'episode' && frame.version === id);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.length).toBeLessThanOrEqual(RECOVERY_LIMITS.episodes);
    for (const frame of frames) if (frame.error !== undefined) expect(run(analysis, id).errors[frame.error].reported).toBe(true);
  }
  for (const frame of analysis.frames) expect(frame.message.trim()).not.toBe('');
  return analysis;
}

describe('syntax error recovery', () => {
  it('stops at the first error, while every recovering version also finds the missing parenthesis', () => {
    const analysis = verify(analyze(preset('intro')));
    expect(analysis.firstError).toBe(4);
    expect(reported(analysis)).toEqual([1, 2, 2, 2, 2]);
    expect(run(analysis, 'stop').errors[0].message).toContain('term');
    // term meets ;, which is in FOLLOW(term): pop it and let the statement use the ;.
    expect(actions(run(analysis, 'panic'), 0)).toEqual(['pop:term']);
    expect(analysis.follow.term).toContain(';');
    expect(run(analysis, 'panic').inserted).toEqual([{ position: 10, symbol: ')' }]);
    expect(run(analysis, 'repair').errors[1].repair).toBe('insert');
    expect(run(analysis, 'repair').errors[1].message).toContain(')');
    const yacc = run(analysis, 'yacc');
    expect(actions(yacc, 0)).toEqual(['pop-state:+18', 'pop-state:term9', 'pop-state:=7', 'pop-state:Id3', 'shift-error:5']);
    // Reports resume once three real tokens (; print () have been shifted after the error.
    expect(yacc.errors[0].resumed).toBe(6);
    expect(analysis.errorStates.map((item) => item.state)).toEqual([0, 2]);
  });

  it('shows that a global FOLLOW set leads panic mode into errors it then keeps quiet', () => {
    const analysis = verify(analyze(preset('follow')));
    const panic = run(analysis, 'panic');
    expect([panic.reported, panic.suppressed]).toEqual([1, 3]);
    expect(actions(panic, 0)).toEqual(['pop:term']);
    expect(panic.inserted).toEqual([{ position: 4, symbol: ';' }]);
    expect(panic.skipped).toEqual([4, 5]);
    // Nothing on the stack waits for ), so synchronizing on the stack skips it instead.
    const repair = run(analysis, 'repair');
    expect([repair.reported, repair.suppressed]).toEqual([1, 1]);
    expect(repair.skipped).toEqual([4]);
    expect(run(analysis, 'noisy').reported).toBe(4);
    expect(analysis.frames.find((frame) => frame.kind === 'noisy')!.message).toContain('4');
  });

  it('inserts the missing semicolon instead of skipping the next statement', () => {
    const analysis = verify(analyze(preset('semicolon')));
    expect(run(analysis, 'panic').skipped).toEqual([3, 4, 5]);
    const repair = run(analysis, 'repair');
    expect(repair.skipped).toEqual([]);
    expect(repair.inserted).toEqual([{ position: 3, symbol: ';' }]);
    expect(episodeOf(repair, 0).actions.map((action) => action.kind)).toEqual(['pop', 'pop', 'insert']);
    expect(run(analysis, 'yacc').skipped).toEqual([3, 4, 5]);
    expect(reported(analysis)).toEqual([1, 1, 1, 1, 3]);
  });

  it('answers the challenge: a second error hidden in the skipped statement', () => {
    const analysis = verify(analyze(preset('semicolon').replace('b = 2', 'b = = 2')));
    expect(run(analysis, 'panic').reported).toBe(1);
    expect(run(analysis, 'panic').skipped).toEqual([3, 4, 5, 6]);
    const repair = run(analysis, 'repair');
    expect(repair.reported).toBe(2);
    expect(repair.errors.filter((error) => error.reported).map((error) => error.repair)).toEqual([undefined, 'delete']);
    expect(repair.skipped).toEqual([5]);
  });

  it('lets ( error ) catch an error inside parentheses and keeps parsing after them', () => {
    const analysis = verify(analyze(preset('paren')));
    expect(analysis.errorProductions).toEqual(['stmt -> error ;', 'factor -> ( error )']);
    expect(analysis.errorStates.find((item) => item.state === 11)!.items).toEqual(['factor → ( · error )']);
    const yacc = run(analysis, 'yacc');
    expect(actions(yacc, 0)).toEqual(['pop-state:Num13', 'shift-error:22']);
    expect(yacc.skipped).toEqual([3, 4]);
    expect(yacc.end).toBe('recovered');
    expect(reported(analysis)).toEqual([1, 1, 1, 1, 2]);
  });

  it('keeps errors right after a recovery quiet until three tokens are shifted', () => {
    const analysis = verify(analyze(preset('cascade')));
    expect(reported(analysis)).toEqual([1, 2, 2, 1, 4]);
    expect(run(analysis, 'repair').errors[0].repair).toBe('delete');
    const yacc = run(analysis, 'yacc');
    expect([yacc.reported, yacc.suppressed]).toEqual([1, 5]);
    // The error at + is found while still recovering, so it is not reported.
    expect(yacc.errors.some((error) => error.position === 5 && !error.reported)).toBe(true);
  });

  it('gives up in LR without error productions, while the LL(1) versions still recover', () => {
    const analysis = verify(analyze(preset('noerror')));
    expect(analysis.errorProductions).toEqual([]);
    expect(analysis.errorStates).toEqual([]);
    const yacc = run(analysis, 'yacc');
    expect(yacc.end).toBe('aborted');
    expect(yacc.popped).toBe(4);
    expect(run(analysis, 'panic').reported).toBe(1);
    // Deleting the ; looks right for one token, then b = 2 does not fit: a repair that guessed wrong.
    const repair = run(analysis, 'repair');
    expect(repair.errors[0].repair).toBe('delete');
    expect(repair.reported).toBe(2);
  });

  it('accepts a valid input in every version', () => {
    const analysis = verify(analyze(`${grammarOf('intro')}%%\na = 1 + 2 ; print ( a * 2 ) ;`));
    expect(analysis.firstError).toBeUndefined();
    for (const item of analysis.versions) expect([item.end, item.errors.length]).toEqual(['accept', 0]);
  });

  it('runs the LL(1) versions only on an LL(1) grammar and the error token only on an SLR(1) table', () => {
    const left = verify(analyze('e -> e + t | t\nt -> Id\n%%\nx + + x'));
    for (const id of ['stop', 'panic', 'repair', 'noisy'] as const) expect(run(left, id).available).toBe(false);
    expect(run(left, 'yacc').available).toBe(true);
    expect(run(left, 'yacc').end).toBe('aborted');
    const only = verify(analyze('s -> a ;\na -> error\n%%\n; ;'));
    expect(only.llReason).toContain('a');
    expect(run(only, 'yacc').available).toBe(true);
    const ambiguous = analyze('e -> e + e | Id\n%%\nx + x');
    expect(run(ambiguous, 'yacc').available).toBe(false);
    expect(ambiguous.lrReason).toBeDefined();
  });

  it('reserves error for the parser', () => {
    const asName = analyzeRecovery('error -> Id\n%%\nx');
    expect(asName.ok).toBe(false);
    const inInput = analyzeRecovery('s -> Id ; | error ;\n%%\nx ; error ;');
    expect(inInput.ok).toBe(false);
    if (!inInput.ok) expect(inInput.issue.start).toBe('s -> Id ; | error ;\n%%\nx ; '.length);
  });

  it('runs every preset', () => {
    for (const item of recoveryPresets) verify(analyze(item.code));
  });

  it('holds on seeded random inputs with zero to three edits', { timeout: 60_000 }, () => {
    const base = grammarOf('intro');
    const grammars = [base, grammarOf('paren'), grammarOf('noerror')].map((text) => parseGrammarSpec(`${text}%%\n`));
    const totals: Record<string, number> = {};
    const add = (key: string, n = 1) => (totals[key] = (totals[key] ?? 0) + n);
    grammars.forEach((spec, g) => {
      for (let seed = 1; seed <= 200; seed++) {
        const input = randomRecoveryInput(spec.grammar, seed * 7 + g, seed % 4);
        const analysis = verify(analyzeRecoverySpec({ ...spec, input }));
        const stop = run(analysis, 'stop');
        add('inputs');
        if (stop.end === 'accept') {
          add('valid');
          continue;
        }
        add('invalid');
        add(`invalid g${g}`);
        for (const id of RECOVERY_VERSIONS) add(`reported-${id}`, run(analysis, id).reported);
        const panic = run(analysis, 'panic');
        const repair = run(analysis, 'repair');
        const yacc = run(analysis, 'yacc');
        if (repair.skipped.length < panic.skipped.length) add('repair skips fewer');
        if (repair.skipped.length > panic.skipped.length) add('repair skips more');
        if (yacc.reported < panic.reported) add('yacc reports fewer');
        if (yacc.end === 'aborted') {
          add(`yacc aborted g${g}`);
          // State 0 shifts error in the first two grammars, so they only give up at the end of the input.
          if (g < 2) expect(yacc.errors.at(-1)!.position).toBe(input.length);
        }
      }
    });
    // The README quotes these totals; the generator is seeded, so they are fixed.
    expect(totals).toMatchObject({ inputs: 600, valid: 196, invalid: 404 });
    expect(RECOVERY_VERSIONS.map((id) => totals[`reported-${id}`])).toEqual([404, 646, 661, 433, 1296]);
    expect([totals['yacc aborted g0'], totals['yacc aborted g1'], totals['yacc aborted g2']]).toEqual([65, 74, 137]);
    // Without error productions the error token version gives up on every invalid input.
    expect(totals['yacc aborted g2']).toBe(totals['invalid g2']);
    expect([totals['repair skips fewer'], totals['repair skips more']]).toEqual([66, 17]);
    expect(totals['yacc reports fewer']).toBe(135);
  });
});
