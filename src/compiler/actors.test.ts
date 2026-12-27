import { describe, expect, it } from 'vitest';
import { actorsLesson, actorsPresets } from '../content/actors';
import { acAssembly } from './actorcode';
import { AC_LIMITS } from './actorlang';
import { AC_WAYS, acBytes, acInstructionText, acShown, acWired, analyzeActors, type AcRun, type AcTerm, type AcWayId } from './actors';
import { acEncode } from './actorwire';
import { randomActorProgram, randomLinkedProgram } from './actors.random';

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
  // On three real nodes. The two sellers run at the same time there, so the order between them changes from run to run.
  'ac-nodes': '{ann,3,ok} {cid,3,sold} {eve,5,ok} {bob,12,ok} {dan,18,ok} {fay,12,sold}',
  'ac-trips': '{3,cid} {2,bob} {1,ann} {3,cid} {2,bob} {1,ann}',
  // With 300 ms on the connection from a to c, added by a proxy.
  'ac-order': 'third first second',
  'ac-down': '{3,9,b@pc2} {4,b@pc2,noconnection} {4,16,c@pc3} {5,25,c@pc3}',
  'ac-late': '{300,late} {5,90000} {260,late} {6,36}',
  // With 80 ms on the connection, added by a proxy.
  'ac-twice': '{again,{add,5}} {done,{add,5}} {total,10} {again,{once,r1,5}} {done,{once,r1,5}} {total,15}',
  'ac-link': '{3,20} {line,badarith} still_here',
  'ac-super': '{ann,3,16} {again,front} {bob,gold,no_answer} {cid,3,16} {dan,3,sold}',
  'ac-strategy': 'one_for_one {start,db} {start,cache} {start,web} {start,cache} rest_for_one {start,db} {start,cache} {start,web} {start,cache} {start,web} one_for_all {start,db} {start,cache} {start,web} {start,db} {start,cache} {start,web}',
  'ac-tree': '{start,top} {start,shop} {again,printer} {gives_up,shop} {again,{shop,[seller,printer]}} {start,shop} {again,printer} {gives_up,shop} {gives_up,top} {top,shutdown} undefined',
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

/** Random programs on four machines, some of which are switched off: what four real Erlang nodes printed. */
const REAL_NODES: [number, string][] = [
[1, '{d@pc4,noconnection} noconnection'],
[2, '{k1,{6,5}}'],
[3, '{b@pc2,noconnection} normal {k3,{0,8}} {k1,{0,0}} {k2,{-24,32}}'],
[5, 'b@pc2 {d@pc4,noconnection} gone normal {k1,13} {k4,12} {k3,12}'],
[6, 'c@pc3 c@pc3 {k3,21} {c@pc3,noconnection} gone'],
[7, 'd@pc4 {k3,7} {k2,7} {k1,7} {d@pc4,noconnection}'],
[8, 'normal {k2,{4,4}}'],
[9, 'a@pc1 c@pc3 normal normal normal {k4,{4,4}} {k2,{0,0}}'],
[10, '{k4,4} {k1,5} {k2,5} {k5,4}'],
[11, '{d@pc4,noconnection} {k3,{3,1}} {k2,{6,3}}'],
[12, 'a@pc1 {k4,{5,5}} {k3,{25,25}} {c@pc3,noconnection} noconnection'],
[14, '{b@pc2,noconnection} {c@pc3,noconnection} normal {k5,[3]} {k4,[1,2]} {k2,[3]} {k3,[5]} {k1,[3]}'],
[15, '{c@pc3,noconnection} {d@pc4,noconnection}'],
[16, 'normal normal {k2,[3]}'],
[17, 'b@pc2 {k2,[-5,3,1,2]} {k1,[2,7,3]} {b@pc2,noconnection}'],
[18, 'b@pc2 normal {k2,{4,4}} {k1,{6,6}}'],
[19, 'normal {k2,-4} {k1,0} {k3,0}'],
[21, '{k2,5} {k1,5} {c@pc3,noconnection} {d@pc4,noconnection}'],
[22, '{k3,8} {k2,8} {k1,8} {b@pc2,noconnection}'],
[23, ''],
[24, '{d@pc4,noconnection} normal {k1,[2,8,3]}'],
[25, 'normal {k2,4} {k1,4}'],
[26, 'a@pc1 normal {k2,0} {k1,3}'],
[27, 'b@pc2 {d@pc4,noconnection}'],
];

/** Random programs with links, exit signals, monitors, names and time limits, on one machine or on four. */
const REAL_LINKED: [number, boolean, string][] = [
  [4, true, '[] [] [] [{down,1,noproc}] [{exit,1,noproc}]'],
  [5, true, '[] [] [] [] [] [{exit,1,kill},{exit,2,kill}] [{exit,1,noproc}] [] []'],
  [7, true, '[] [{woke,2,3}] [{down,1,shutdown}] [{down,2,killed}] [] [{exit,1,noproc}] [] [] []'],
  [8, true, '[] [] [{flag,3,false}] [] [] [] [{flag,1,true}] [{down,3,noconnection},{saw,1,3,noconnection}]'],
  [11, true, '[] [{exit,4,normal}] [{down,3,noproc}] [] [] [] [] [] [{flag,1,true}] [{down,2,noconnection}]'],
  [12, true, '[] [] [] [] [{down,1,bad}]'],
  [21, true, '[] [] [] [] 1 [{down,1,noconnection},{down,2,noconnection},{down,3,noconnection}]'],
  [23, true, '[] [{woke,3,2}] [{exit,1,far}] [] [] [] [] [] [{down,3,noconnection},{exit,2,noconnection}]'],
  [24, true, '[] [] [] [] [{flag,4,false}] [] [] [{exit,2,noconnection},{saw,1,2,noconnection}]'],
  [28, true, '[] [{woke,4,3}] [] [] [] [{down,1,noconnection},{down,4,noconnection}]'],
  [42, true, '[] [] [{down,4,far},{exit,4,far}] [{lost,2,4,noproc}] [] [] [] [{lost,1,2,far}]'],
  [50, true, '[] [] [] 5 [] [{exit,1,badarith},{exit,5,badarith},{lost,4,1,badarith}] [{saw,3,0,bad}] [] [] [{exit,3,noconnection}]'],
  [61, true, '[] [] [{exit,1,shutdown},{saw,3,1,shutdown}] [{down,1,noproc}] [] [{down,2,badarith}] [] [{exit,2,noproc}]'],
  [71, true, '[] [{exit,4,normal}] [{exit,5,shutdown}] 1 [] 1 []'],
  [75, true, '[] [] [] [{woke,2,0}] [{down,1,bad}] [{down,4,shutdown}] nobody'],
  [5000, false, '[] [] [{exit,2,bad}] [] [] [] [] [] [{down,1,bad}]'],
  [5002, false, '[] [] [{exit,3,killed}] [] [{flag,1,false}] [{down,5,badarith}] []'],
  [5006, false, '[] [] [{flag,3,false}] [] 1 [{down,2,shutdown}] 4'],
  [5008, false, '[] [] [] [{woke,3,1}] [{down,2,killed}] 1 [{down,1,shutdown}] [{flag,3,true}] []'],
  [5019, false, '[] [] [] nobody [] [{exit,2,bad}] [] []'],
  [5029, false, '[] [{woke,2,1}] [] [] [{flag,1,false}] [{down,2,killed},{exit,2,killed},{lost,1,2,killed}] [] [] [{down,2,noproc}]'],
  [5046, false, '[] [] [] [] [{woke,2,3}] [] [{woke,2,1}] [{down,3,badarith},{exit,3,badarith}] []'],
  [5048, false, '[] [] [{down,2,far}] [] [{exit,3,noproc},{saw,4,3,noproc}] [] [] []'],
  [5049, false, '[] [{down,1,killed}] [] [] [] [] [{exit,1,noproc}] [{woke,4,2}]'],
  [5068, false, '[] [{down,2,killed}] [{woke,1,2}] [] [] [{flag,4,false}] [] 4'],
  [5082, false, '[] [] [] [{down,1,far},{down,3,far},{exit,2,far}] [{exit,1,noproc}]'],
  [5085, false, '[] [] [{saw,2,1,far}] [{saw,2,0,bad}] [] []'],
  [5086, false, '[] [] [] [{down,1,kill},{down,2,kill}] [{down,4,killed}] [] [] [] []'],
  [5096, false, '[] [] [{exit,1,bad}] [] [{down,2,badarith}] [{down,3,normal}] [] [] []'],
];

describe('actors and mailboxes', () => {
  it('prints what the real Erlang prints', () => {
    const lines = (text: string, id: string) => (id === 'ac-nodes' ? text.split(' ').sort().join(' ') : text);
    for (const { id, code } of actorsPresets) expect(lines(prints(analyze(code).runs[0]), id), id).toBe(lines(REAL[id], id));
    for (const [seed, text] of REAL_RANDOM) expect(each(randomActorProgram(seed), prints), `${seed}`).toEqual(all(text));
    for (const [seed, text] of REAL_NODES) expect(each(randomActorProgram(seed, true), prints), `${seed}`).toEqual(all(text));
    for (const [seed, spread, text] of REAL_LINKED) expect(each(randomLinkedProgram(seed, spread), prints), `linked ${seed}`).toEqual(all(text));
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
      ['main() -> receive X -> X after -> 1 end.', '这里需要一个表达式。', '->'],
      ['main() -> receive X -> X after 5 end.', '期望「->」，实际读到「end」。', 'end'],
      ['main() -> receive end.', '匹配的样子只能用变量、原子、整数、元组和列表来写。', 'end'],
      ['main() -> receive X -> X after 5 -> Y = 1 end, Y.', 'Y 只在前面某个分支里有值，出了 case 或 receive 就不能再用这个名字。请让分支返回这个值。', 'Y'],
      ['main() -> lists:sum(1).', '这里不能调用别的模块。可以用的自带函数有 self, spawn, spawn_monitor, spawn_link, print, node, halt, link, unlink, exit, process_flag, monitor, demonitor, register, whereis。', ':'],
      ['main() -> F = fun() -> 1 end.', 'fun 只能写在 spawn、spawn_monitor 或 spawn_link 的括号里，例如 spawn(fun() -> work(3) end)。', 'fun'],
      ['main() -> process_flag(priority, high).', '这里 process_flag 的第一个参数只能写 trap_exit。', 'priority'],
      ['main() -> monitor(port, 1).', '这里 monitor 的第一个参数只能写 process。', 'port'],
      ['main() -> exit(1, 2, 3).', 'exit 要写 1–2 个参数。', 'exit(1, 2, 3)'],
      ['main() -> link().', 'link 要写 1 个参数。', 'link()'],
      ['main() -> 1. link(X) -> X.', 'link 是自带的函数，请换一个名字。', 'link'],
      ['main() -> case 1 of 1 -> X = 2 end, X.', 'X 只在前面某个分支里有值，出了 case 或 receive 就不能再用这个名字。请让分支返回这个值。', 'X'],
      ['main() -> 9999999.', '整数要在 −1000000 到 1000000 之间。', '9999999'],
      ['% budget=1\nmain() -> 1.', 'budget 要在 2 到 4000 之间。', '% budget=1'],
      ['% heap=5\nmain() -> 1.', 'heap 要在 20 到 2000 之间。', '% heap=5'],
      ['main() -> f(). f() when 1 -> 1.', 'when 后面只能写比较，例如 when N > 0；几个条件用逗号隔开。', '1'],
      ['main() -> self() ! 1 ! 2.', '一步只写一个 !，请分成两步。', '!'],
      ['% nodes=a@pc1,B\nmain() -> 1.', '机器的名字要写成 a@pc1 这样，几台机器之间用逗号隔开，不加空格。', '% nodes=a@pc1,B'],
      ['% nodes=a@x,a@x\nmain() -> 1.', '两台机器不能叫同一个名字。', '% nodes=a@x,a@x'],
      ['% nodes=a@x,b@x,c@x,d@x,e@x\nmain() -> 1.', '最多 4 台机器。', '% nodes=a@x,b@x,c@x,d@x,e@x'],
      ['% nodes=a@x net(a@x,b@x)=5\nmain() -> 1.', 'b@x 不在 nodes 里。', '% nodes=a@x net(a@x,b@x)=5'],
      ['% net=5000\nmain() -> 1.', 'net 要在 0 到 2000 之间。', '% net=5000'],
      ['main() -> spawn(b@x, 1).', 'fun 只能写在 spawn、spawn_monitor 或 spawn_link 的括号里，例如 spawn(fun() -> work(3) end)。', '1'],
      ['main() -> halt(1).', 'halt 要写 0 个参数。', 'halt(1)'],
      ['main() -> node(1, 2).', 'node 要写 0–1 个参数。', 'node(1, 2)'],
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

  it('sends letters between machines and nothing else', () => {
    const { runs } = analyze(preset('ac-nodes'));
    const plain = preset('ac-tickets'); const spread = preset('ac-nodes');
    // Only the first line and the two places where an actor is started differ.
    const changed = spread.split('\n').flatMap((line, index) => (line === plain.split('\n')[index] ? [] : [index]));
    expect(changed).toEqual([0, 2, 3]);
    expect(spread.replaceAll('spawn(b@pc2, ', 'spawn(').replaceAll('spawn(c@pc3, ', 'spawn(').split('\n').slice(1)).toEqual(plain.split('\n').slice(1));
    expect([runs[2].time, acWired(runs[2]).length, acBytes(runs[2]), runs[2].copied]).toEqual([714, 14, 424, 0]);
    expect(runs[2].actors.map((actor) => actor.machine)).toEqual([0, 1, 2]);
    for (const { kind, sent, arrives, lost } of runs[2].letters) expect([kind, arrives - sent, lost]).toEqual([kind, 60, false]);
    // Threads stay on their machine.
    for (const run of runs) for (const slice of run.slices) expect(Math.floor(slice.thread / (run.id === 'two' ? 2 : 1))).toBe(run.actors[slice.actor].machine);

    // Three questions one at a time take three round trips, all at once hardly more than one.
    const trips = analyze(preset('ac-trips')).runs[2];
    const asked = trips.letters.filter((letter) => letter.text.startsWith('{find'));
    const answers = trips.letters.filter((letter) => /^\{\d,/.test(letter.text));
    expect([asked, answers].map((list) => list.length)).toEqual([6, 6]);
    expect([answers[2].arrives - asked[0].sent, answers[5].arrives - asked[3].sent]).toEqual([650, 305]);

    const order = analyze(preset('ac-order')).runs[2].letters.filter((letter) => letter.kind === 'letter');
    expect(order.map(({ text, sent, arrives }) => [text, arrives - sent])).toEqual([['first', 300], ['second', 300], ['third', 40], ['third', 40]]);
  });

  it('writes the bytes that Erlang writes', () => {
    const { module } = analyze('main() -> X = 5, Me = self(), spawn(fun() -> print({X, Me}) end).');
    const bytes = (term: AcTerm) => acEncode(term, module, () => 'b@pc2', () => 'p').parts.flatMap((part) => part.bytes);
    const int = (v: number): AcTerm => ({ t: 'int', v });
    const atom = (v: string): AcTerm => ({ t: 'atom', v });
    const list = (items: AcTerm[], tail: AcTerm = { t: 'nil' }) => items.reduceRight<AcTerm>((rest, head) => ({ t: 'cons', head, tail: rest }), tail);
    // binary_to_list(term_to_binary(Term, [{minor_version, 2}])) of Erlang/OTP 25
    const real: [AcTerm, number[]][] = [
      [int(3), [131, 97, 3]], [int(300), [131, 98, 0, 0, 1, 44]], [int(-1), [131, 98, 255, 255, 255, 255]], [int(5_000_000_000), [131, 110, 5, 0, 0, 242, 5, 42, 1]],
      [atom('stop'), [131, 119, 4, 115, 116, 111, 112]], [{ t: 'nil' }, [131, 106]],
      [list([1, 2, 3].map(int)), [131, 107, 0, 3, 1, 2, 3]], [list([1, 300].map(int)), [131, 108, 0, 0, 0, 2, 97, 1, 98, 0, 0, 1, 44, 106]],
      [list([int(1)], int(2)), [131, 108, 0, 0, 0, 1, 97, 1, 97, 2]], [{ t: 'tuple', items: [atom('ok'), int(7)] }, [131, 104, 2, 119, 2, 111, 107, 97, 7]],
    ];
    for (const [term, wanted] of real) expect(bytes(term)).toEqual(wanted);
    // An address, a reference and a fun have numbers inside that differ from run to run; the sizes do not.
    const lambda = module.codes.findIndex((code) => code.parent);
    const sizes = [{ t: 'pid', id: 0 }, { t: 'ref', id: 1, machine: 0 }, { t: 'fun', lambda, free: [{ t: 'pid', id: 0 }, int(3)], machine: 0 }] as AcTerm[];
    expect(sizes.map((term) => bytes(term).length)).toEqual([21, 27, 85]);
    expect(bytes(sizes[2]).slice(0, 7)).toEqual([131, 112, 0, 0, 0, 83, 0]);
  });

  it('goes on without a machine that is switched off', () => {
    const { runs } = analyze(preset('ac-down'));
    for (const run of runs) {
      expect(run.machines.map((machine) => machine.down !== undefined)).toEqual([false, true, false]);
      expect(run.actors.map((actor) => [actor.machine, actor.state])).toEqual([[0, 'done'], [1, 'done'], [1, 'gone'], [2, 'done'], [2, 'done']]);
      const cut = run.letters.find((letter) => letter.kind === 'cut')!;
      expect(cut.sent).toBe(run.machines[1].down);
    }
    const state = (source: string) => { const [, , run] = analyze(source).runs; return [prints(run), run.over, run.limited]; };
    // A machine that cannot be reached: an address without use, and the news at once.
    expect(state("% nodes=a@pc1\nmain() -> {P, R} = spawn_monitor(x@pc9, fun() -> 1 end), P ! hello, receive {'DOWN', R, process, _, Why} -> print({node(P), Why}) end.")).toEqual(['{a@pc1,noconnection}', false, false]);
    // Whoever stays away does not hear anything; the letter is lost.
    const lost = analyze('% nodes=a@pc1,b@pc2\nmain() -> P = spawn(b@pc2, fun() -> ok end), P ! hello.').runs[2];
    expect(lost.letters.map((letter) => [letter.kind, letter.lost])).toEqual([['start', false], ['answer', false], ['letter', true]]);
    // Without its first machine nothing can be printed any more.
    expect(state('% nodes=a@pc1,b@pc2\nmain() -> Me = self(), spawn(b@pc2, fun() -> Me ! 1 end), print(before), halt(), print(later).')).toEqual(['before', true, false]);
    expect(state('main() -> spawn(17, fun() -> 1 end), print(later).')).toEqual(['', false, false]);
  });

  it('prints the same for random programs on several machines', () => {
    let programs = 0; let down = 0; let lost = 0;
    for (let seed = 500; seed < 800; seed++) {
      const source = randomActorProgram(seed, true);
      const result = analyzeActors(source);
      if (!result.ok || result.analysis.runs.some((run) => run.limited)) continue;
      const { runs } = result.analysis;
      expect(runs.map(prints), source).toEqual(Array(5).fill(prints(runs[0])));
      for (const run of runs) {
        // What goes from one machine to another arrives in the order it was sent.
        const latest = new Map<string, number>();
        for (const { machines, sent, arrives } of run.letters) {
          const road = machines.join();
          expect(arrives, source).toBeGreaterThanOrEqual(Math.max(sent, latest.get(road) ?? 0));
          latest.set(road, arrives);
        }
        // Nobody works on a machine that is off.
        for (const { actor, end } of run.slices) { const off = run.machines[run.actors[actor].machine].down; expect(off === undefined || end <= off + 40, source).toBe(true); }
      }
      programs++;
      if (runs[2].machines.some((machine) => machine.down !== undefined)) down++;
      if (runs[2].letters.some((letter) => letter.lost)) lost++;
    }
    expect(programs).toBeGreaterThan(200);
    expect(down).toBeGreaterThan(80);
    expect(lost).toBeGreaterThan(20);
  });

  it('waits only as long as it says', () => {
    const run = (source: string) => analyze(source).runs[2];
    // Letters that do not fit do not start the time again: ten of them come 20 steps apart.
    const many = run(`main() -> Me = self(), spawn(fun() -> tick(10, Me) end), receive never -> ok after 100 -> print(late) end.
tick(0, _) -> ok; tick(N, To) -> receive after 20 -> ok end, To ! other, tick(N - 1, To).`);
    const waits = many.slices.filter((slice) => slice.actor === 0);
    expect(prints(many)).toBe('late');
    expect(waits.length).toBeGreaterThanOrEqual(4);
    const first = waits[0].end; const last = waits.at(-1)!;
    expect([last.start >= first + 90, last.start <= first + 110]).toEqual([true, true]);
    // Not waiting at all still takes what is there, and leaves the rest.
    expect(each('main() -> self() ! a, receive b -> print(b) after 0 -> print(none) end, receive a -> print(a) after 0 -> print(none) end.', prints)).toEqual(all('none a'));
    // Nobody but the actor itself notices: a time that is no time ends it.
    expect(each("main() -> {_, R} = spawn_monitor(fun() -> pause(soon) end), receive {'DOWN', R, process, _, {Why, _}} -> print(Why) end. pause(T) -> receive after T -> ok end.", prints)).toEqual(all('timeout_value'));

    const { module } = analyze('main() -> receive X -> X after 9 -> no end, receive Y -> Y after 0 -> no end, receive Z -> Z after infinity -> no end.');
    const ops = acShown(module.codes[0]).map((i) => i.op as string).filter((op) => op.startsWith('wait') || op === 'timeout');
    expect(ops).toEqual(['wait_timeout', 'timeout', 'timeout', 'wait']);
    expect(acAssembly(module, 'm')).toMatch(/\{wait_timeout,\{f,\d+\},\{integer,9\}\}\.\s+timeout\./);

    // The answer to the first question is taken for the answer to the second, unless the number is compared.
    const late = run(preset('ac-late'));
    expect([late.timeouts, prints(late)]).toEqual([6, REAL['ac-late']]);
    expect(300 * 300).toBe(90_000);
    // Asked twice, added twice; with a number only once.
    expect(each(preset('ac-twice'), (one) => [one.timeouts, one.prints.filter(({ text }) => text.startsWith('{total')).map(({ text }) => text)])).toEqual(all([2, ['{total,10}', '{total,15}']]));
  });

  it('takes along everybody who is linked, and starts again what has stopped', () => {
    const run = analyze(preset('ac-link')).runs[2];
    const state = Object.fromEntries(run.actors.map((actor) => [actor.name, actor.state]));
    expect(state).toEqual({ main: 'done', other1: 'waiting', reader1: 'stopped', writer1: 'stopped', divider1: 'crashed' });
    const signals = run.slices.flatMap((slice) => slice.events).flatMap((event) => (event.kind === 'exit' ? [event.effect] : []));
    expect(signals.filter((effect) => effect === 'stop')).toHaveLength(2);
    expect(signals).toContain('letter');

    // How often each one is started: once per strategy, and again as the strategy says.
    const starts = (id: string, name: string) => analyze(preset(id)).runs.map((one) => one.prints.filter(({ text }) => text === `{start,${name}}`).length);
    expect(starts('ac-strategy', 'db')).toEqual(Array(5).fill(4));
    expect(starts('ac-strategy', 'cache')).toEqual(Array(5).fill(6));
    expect(starts('ac-strategy', 'web')).toEqual(Array(5).fill(5));
    for (const tree of analyze(preset('ac-tree')).runs) {
      expect(tree.actors.filter((actor) => actor.alias === 'printer' || actor.name.startsWith('printer')).length).toBe(4);
      expect(tree.actors.every((actor) => ['done', 'crashed', 'stopped'].includes(actor.state)), tree.id).toBe(true);
    }

    const text = (source: string) => each(source, prints);
    // Nobody can resist kill, and the others hear of it as killed.
    expect(text(`main() -> process_flag(trap_exit, true), Me = self(), P = spawn_link(fun() -> process_flag(trap_exit, true), Me ! ready, stay(Me) end),
  receive ready -> ok end, exit(P, shutdown), receive {got, X} -> print(X) end, exit(P, kill), receive {'EXIT', P, Why} -> print(Why) end.
stay(Me) -> receive {'EXIT', Me, Why} -> Me ! {got, Why}, stay(Me) end.`)).toEqual(all('shutdown killed'));
    // A normal end takes nobody along.
    expect(text(`main() -> Me = self(), spawn(fun() -> spawn_link(fun() -> ok end), receive after 10 -> Me ! alive end end), receive X -> print(X) end.`)).toEqual(all('alive'));
    // A name is free again as soon as its owner has stopped; writing to a free name is an error.
    expect(text(`main() -> P = spawn(fun() -> receive stop -> ok end end), register(shop, P), R = monitor(process, P), shop ! stop,
  receive {'DOWN', R, process, P, Why} -> print(Why) end, print(whereis(shop)),
  {_, Q} = spawn_monitor(fun() -> shop ! hello end), receive {'DOWN', Q, process, _, {Error, _}} -> print(Error) end.`)).toEqual(all('normal undefined badarg'));
    // Across machines: a machine that is switched off reaches everybody who is linked to one of its actors.
    expect(text(`% nodes=a@pc1,b@pc2 net=30
main() -> process_flag(trap_exit, true), P = spawn_link(b@pc2, fun() -> receive go -> halt() end end), P ! go, receive {'EXIT', P, Why} -> print(Why) end.`)).toEqual(all('noconnection'));
  });

  it('prints the same for random linked programs, whoever goes first', () => {
    let programs = 0; let along = 0; let letters = 0; let timeouts = 0; let down = 0;
    for (let seed = 9000; seed < 9120; seed++) {
      const source = randomLinkedProgram(seed, seed % 2 === 0);
      const result = analyzeActors(source);
      if (!result.ok || result.analysis.runs.some((run) => run.limited)) continue;
      const { runs } = result.analysis;
      expect(runs.map(prints), source).toEqual(Array(5).fill(prints(runs[0])));
      for (const run of runs) {
        // Nobody does anything after the end, and links are only left between those who are still there.
        run.actors.forEach((actor, index) => { if (actor.ended !== undefined) for (const slice of run.slices) if (slice.actor === index) expect(slice.start, source).toBeLessThanOrEqual(actor.ended); });
      }
      const events = runs[2].slices.flatMap((slice) => slice.events);
      programs++; timeouts += runs[2].timeouts;
      if (events.some((event) => event.kind === 'struck')) along++;
      if (events.some((event) => event.kind === 'exit' && event.effect === 'letter')) letters++;
      if (runs[2].machines.some((machine) => machine.down !== undefined)) down++;
    }
    expect(programs).toBeGreaterThan(110);
    expect([along > 25, letters > 25, timeouts > 200, down > 15]).toEqual([true, true, true, true]);
  });
});
