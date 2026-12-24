import { describe, expect, it } from 'vitest';
import { actorsLesson, actorsPresets } from '../content/actors';
import { acAssembly } from './actorcode';
import { AC_LIMITS } from './actorlang';
import { AC_WAYS, acInstructionText, acShown, analyzeActors, type AcRun, type AcWayId } from './actors';
import { randomActorProgram } from './actors.random';

const analyze = (source: string) => { const result = analyzeActors(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const preset = (id: string) => actorsPresets.find((item) => item.id === id)!.code;
const prints = (run: AcRun) => run.prints.map((line) => line.text).join(' ');
const each = <X>(source: string, look: (run: AcRun) => X) => Object.fromEntries(analyze(source).runs.map((run) => [run.id, look(run)])) as Record<AcWayId, X>;
const all = <X>(value: X) => Object.fromEntries(AC_WAYS.map(({ id }) => [id, value])) as Record<AcWayId, X>;

/** What Erlang/OTP 25 printed for the presets, on one scheduler and with room for every message: its count of 4000 is never reached. */
const REAL: Record<string, string> = {
  'ac-tickets': '{ann,3,ok} {cid,3,sold} {eve,5,ok} {bob,12,ok} {dan,18,ok} {fay,12,sold}',
  'ac-seats': '{dan,8,ok} {bob,6,ok} {ann,3,ok} {cid,3,sold}',
  'ac-busy': '{sum,20100} {echo,hello}',
  'ac-select': '{last,1} 4 3 2',
  'ac-copy': '{sum,55} {most,10} {count,10}',
  'ac-heap': '{a,462} {b,462} {c,462} {d,short}',
  'ac-crash': '{12,4,3} {7,0,badarith} {9,3,3}',
  'ac-lost': '1',
};
/** The same for some random programs, by their number. */
const REAL_RANDOM: [number, string][] = [
  [1, 'normal {k1,5} {k3,0}'],
  [2, '{k2,{0,5}} {k3,{0,5}}'],
  [6, 'normal normal {k2,-10}'],
  [7, 'normal {k4,18} {k2,19}'],
  [8, 'normal {k3,{6,6}} {k4,{6,6}} {k1,{6,6}} {k2,{4,4}}'],
  [9, '{k4,{1,1}} {k1,{1,1}}'],
  [10, '{k4,0} {k2,0} {k1,0} {k5,0} {k3,0}'],
  [12, 'normal normal normal {k3,{-3,-3}} {k5,{0,0}}'],
  [13, 'normal normal {k4,{16,8}} {k2,{32,16}} {k1,{0,0}}'],
  [14, 'normal {k2,[3]} {k1,[2]}'],
  [15, 'normal {k2,[3,3]} {k1,[1,2]} {k4,[3]}'],
  [16, 'normal normal {k4,[3]} {k3,[3]} {k2,[3]}'],
  [17, '{k2,[2,7,3]} {k3,[-5,3,1,2]}'],
  [19, 'normal {k1,1} {k2,8}'],
  [20, 'normal {k3,{6,6}} {k2,{7,7}} {k1,{6,6}}'],
  [21, 'normal {k1,5} {k2,5} {k3,5} {k5,5}'],
];

describe('actors and mailboxes', () => {
  it('prints what the real Erlang prints', () => {
    for (const { id, code } of actorsPresets) expect(prints(analyze(code).runs[0]), id).toBe(REAL[id]);
    for (const [seed, text] of REAL_RANDOM) expect(each(randomActorProgram(seed), prints), `${seed}`).toEqual(all(text));
  });

  it('gives the numbers the lesson speaks of', () => {
    const tickets = preset('ac-tickets');
    expect(each(tickets, (run) => run.time)).toEqual({ wait: 817, message: 811, count: 805, two: 437, shared: 713 });
    expect(each(tickets, (run) => run.longest.steps)).toEqual({ wait: 449, message: 321, count: 389, two: 92, shared: 331 });
    expect(each(tickets, (run) => run.copied)).toEqual({ ...all(64), shared: 0 });
    // Nobody gets a seat twice, whoever goes first.
    for (const run of analyze(tickets).runs) {
      const sold = run.prints.flatMap(({ text }) => { const [, seat, answer] = text.slice(1, -1).split(','); return answer === 'ok' ? [seat] : []; });
      expect(sold.sort()).toEqual(['12', '18', '3', '5']);
    }

    // Seats nobody asks for run once, until they wait for a message.
    const seats = analyze(preset('ac-seats')).runs[2];
    expect(seats.actors.map((actor) => actor.name)).toEqual(['main', ...Array.from({ length: 8 }, (_, index) => `free${index + 1}`)]);
    expect(seats.actors.map((_, index) => seats.slices.filter((slice) => slice.actor === index).length).slice(1)).toEqual([2, 1, 2, 1, 1, 2, 1, 1]);
    expect(seats.actors.every((actor, index) => actor.state === (index ? 'waiting' : 'done'))).toBe(true);

    const busy = preset('ac-busy');
    expect(each(busy, (run) => run.longest.steps)).toEqual({ wait: 1030, message: 1030, count: 114, two: 13, shared: 111 });
    expect(each(busy, prints)).toEqual({ ...all('{echo,hello} {sum,20100}'), wait: '{sum,20100} {echo,hello}', message: '{sum,20100} {echo,hello}' });
    expect(each(preset('ac-select'), prints)).toEqual(all('{last,1} 4 3 2'));
    expect(each(preset('ac-copy'), (run) => run.copied)).toEqual({ ...all(90), shared: 0 });
    const heap = preset('ac-heap');
    expect(each(heap, (run) => [run.collections, run.pause, run.stopped, run.spared])).toEqual({ ...all([6, 40, 1, 2]), shared: [2, 123, 4, 3] });
    expect(each(preset('ac-crash'), (run) => [prints(run), run.actors.map((actor) => actor.state).join()])).toEqual(all(['{12,4,3} {7,0,badarith} {9,3,3}', 'done,done,crashed,done']));
    expect(each(preset('ac-lost'), prints)).toEqual(all('1'));
  });

  it('keeps what the challenge, the quiz and the misconception say', () => {
    const one = preset('ac-tickets').replace('false -> Back !', 'false -> Front !');
    expect(one).not.toBe(preset('ac-tickets'));
    const times = [...[preset('ac-tickets'), one].map((source) => each(source, (run) => run.time)), each(one, (run) => run.longest.steps)];
    expect([times[0].count, times[1].count, times[0].two, times[1].two]).toEqual([805, 921, 437, 613]);
    for (const number of ['805', '921', '437', '613']) expect(actorsLesson.answer).toContain(number);
    expect(actorsLesson.quiz.correct).toBe(0);

    // Adding in one message loses nothing.
    const add = `main() ->
  Value = spawn(fun() -> value(0) end), Me = self(),
  spawn(fun() -> Value ! {add, 1}, Me ! done end), spawn(fun() -> Value ! {add, 1}, Me ! done end),
  receive done -> ok end, receive done -> ok end,
  Value ! {get, Me}, receive X -> print(X) end.
value(N) -> receive {add, K} -> value(N + K); {get, From} -> From ! N, value(N) end.`;
    expect(each(add, prints)).toEqual(all('2'));
    // Two actors that wait for each other never get anywhere, and use no processor.
    const stuck = analyze('main() -> Me = self(), B = spawn(fun() -> receive go -> Me ! go end end), receive go -> B ! go end.').runs;
    expect(stuck.every((run) => !run.limited && run.actors.every((actor) => actor.state === 'waiting'))).toBe(true);
  });

  it('writes the instructions of the Erlang virtual machine', () => {
    const { module } = analyze(preset('ac-tickets'));
    const seller = module.codes.find((code) => code.name === 'seller')!;
    const texts = acShown(seller).map((i) => (i.op === 'label' ? `${i.label}:` : acInstructionText(module, i)));
    // Take the next message, compare, take it out or leave it there, wait.
    const order = ['loop_rec', 'is_tagged_tuple', 'remove_message', 'loop_rec_end', 'wait'].map((name) => texts.findIndex((text) => text.startsWith(name)));
    expect(order.every((at, index) => at > (order[index - 1] ?? -1))).toBe(true);
    // The stack frame is given back before the actor starts over.
    expect(texts.filter((text) => text.startsWith('call_last seller/1'))).toHaveLength(2);
    expect(texts.some((text) => text.startsWith('test_heap'))).toBe(true);

    const small = acAssembly(analyze('main() -> print(add(2, 3)). add(A, B) -> A + B.').module, 'small');
    expect(small).toContain('{module, small}');
    expect(small).toContain("{function, 'add', 2, 4}.");
    expect(small).toContain("{gc_bif,'+',{f,0},2,[{x,0},{x,1}],{x,2}}");
  });

  it('counts calls, returns, sends and messages that are left behind', () => {
    const counted = (source: string) => analyze(source).runs[0].counted[0];
    const loop = (rounds: number) => counted(`main() -> f(${rounds}). f(0) -> 0; f(N) -> f(N - 1).`);
    expect(loop(100) - loop(10)).toBe(90);
    const deep = (rounds: number) => counted(`main() -> f(${rounds}). f(0) -> 0; f(N) -> 1 + f(N - 1).`);
    expect(deep(100) - deep(10)).toBe(180);
    const send = (letters: number) => counted(`main() -> Me = self(), ${'Me ! x, '.repeat(letters)}ok.`);
    expect(send(9) - send(4)).toBe(5);
    const skip = (letters: number) => counted(`main() -> Me = self(), ${'Me ! x, '.repeat(letters)}Me ! last, receive last -> ok end.`);
    expect(skip(9) - skip(4)).toBe(10);

    // With two actors that never wait, each loop gives way after exactly the count.
    const loops = analyze('% budget=20\nmain() -> spawn(fun() -> f(200) end), f(200). f(0) -> 0; f(N) -> f(N - 1).').runs[2].slices.filter((slice) => slice.reason === 'count');
    expect(loops.length).toBeGreaterThan(15);
    expect(new Set(loops.map((slice) => slice.counted))).toEqual(new Set([20]));
    // Returns count as well, but only entering a function gives way.
    expect(Math.max(...analyze(preset('ac-heap')).runs[2].slices.filter((slice) => slice.reason === 'count').map((slice) => slice.counted))).toBe(21);
  });

  it('prints the same for random programs, whoever goes first and wherever the heap is', () => {
    let programs = 0; let crashed = 0; let collected = 0; let taken = 0;
    for (let seed = 100; seed < 420; seed++) {
      const source = randomActorProgram(seed);
      const result = analyzeActors(source);
      if (!result.ok || result.analysis.runs.some((run) => run.limited)) continue;
      const { runs } = result.analysis;
      expect(runs.map(prints), source).toEqual(Array(5).fill(prints(runs[0])));
      for (const run of runs) {
        // Slices of one thread never overlap, and no actor is in two places.
        for (const key of ['thread', 'actor'] as const) {
          const until = new Map<number, number>();
          for (const slice of run.slices) { expect(slice.start, source).toBeGreaterThanOrEqual(until.get(slice[key]) ?? 0); until.set(slice[key], slice.end); }
        }
        expect(Math.max(...run.slices.map((slice) => slice.end)), source).toBe(run.time);
        expect(run.copied === 0 || run.id !== 'shared', source).toBe(true);
      }
      programs++;
      if (runs[0].actors.some((actor) => actor.state === 'crashed')) crashed++;
      if (runs[2].collections > 0) collected++;
      if (runs[2].slices.some((slice) => slice.reason === 'count')) taken++;
    }
    expect(programs).toBeGreaterThan(200);
    expect(crashed).toBeGreaterThan(10);
    expect(collected).toBeGreaterThan(20);
    expect(taken).toBeGreaterThan(20);
  });

  it('points at the mistake', () => {
    const wrong: [string, string, string][] = [
      ['', '要有一个没有参数的函数 main，第一个 Actor 从它开始，例如“main() -> print(hello).”。', ''],
      ['main() -> X.', '变量 X 还没有值。', 'X'],
      ['main() -> f().', '没有函数 f/0。', 'f()'],
      ['main() -> f(1). f() -> 1.', '函数 f 有 0 个参数，这里写了 1 个。', 'f(1)'],
      ['main() -> 1/2.', '这里只有整数，除法写 div，取余数写 rem。', '/'],
      ['main() -> receive X -> X after 5 -> 1 end.', '这里的 receive 没有 after：没有等到信就一直等下去。', 'after'],
      ['main() -> lists:sum(1).', '这里不能调用别的模块。可以用的自带函数有 self、spawn、spawn_monitor 和 print。', ':'],
      ['main() -> F = fun() -> 1 end.', 'fun 只能写在 spawn 或 spawn_monitor 的括号里，例如 spawn(fun() -> work(3) end)。', 'fun'],
      ['main() -> case 1 of 1 -> X = 2 end, X.', 'X 只在前面某个分支里有值，出了 case 或 receive 就不能再用这个名字。请让分支返回这个值。', 'X'],
      ['main() -> 9999999.', '整数要在 −1000000 到 1000000 之间。', '9999999'],
      ['% budget=1\nmain() -> 1.', 'budget 要在 2 到 4000 之间。', '% budget=1'],
      ['% heap=5\nmain() -> 1.', 'heap 要在 20 到 2000 之间。', '% heap=5'],
      ['main() -> f(). f() when 1 -> 1.', 'when 后面只能写比较，例如 when N > 0；几个条件用逗号隔开。', '1'],
      ['main() -> self() ! 1 ! 2.', '一步只写一个 !，请分成两步。', '!'],
      ['main() -> 1', '期望「.」，实际读到「文件结尾」。', ''],
    ];
    for (const [source, message, place] of wrong) {
      const result = analyzeActors(source);
      expect(result.ok ? 'ok' : [result.issue.message, source.slice(result.issue.start, result.issue.end)], source).toEqual([message, place]);
    }
  });

  it('stays within its limits', () => {
    const issue = (source: string) => { const result = analyzeActors(source); return result.ok ? 'ok' : result.issue.message; };
    expect(issue(`main() -> 1. %${'x'.repeat(AC_LIMITS.source)}`)).toContain(`${AC_LIMITS.source}`);
    expect(issue(`main() -> 1.${Array.from({ length: AC_LIMITS.functions }, (_, index) => `\nf${index}() -> 1.`).join('')}`)).toBe(`最多 ${AC_LIMITS.functions} 个函数。`);
    expect(issue(`main() -> ${'(1 + '.repeat(600)}1${')'.repeat(600)}.`)).not.toBe('ok');
    const endless = analyze('main() -> main().').runs;
    expect(endless.every((run) => run.limited && run.time <= AC_LIMITS.steps + 100)).toBe(true);
    expect(analyze('main() -> main().').frames.length).toBeLessThanOrEqual(AC_LIMITS.slices + 3);
    const many = analyze('main() -> spawn(fun() -> main() end), main().').runs;
    expect(many.every((run) => run.limited && run.actors.length <= AC_LIMITS.actors)).toBe(true);
    const large = analyze('main() -> grow([]). grow(L) -> grow([1 | L]).').runs;
    expect(large.every((run) => run.limited)).toBe(true);
  });
});
