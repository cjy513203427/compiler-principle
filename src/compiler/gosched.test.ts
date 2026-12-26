import { describe, expect, it } from 'vitest';
import { goschedPresets } from '../content/gosched';
import { seededRandom } from '../testing/random';
import { readGo } from './golang';
import { analyzeGo, runGo, type GoAnalysis } from './gosched';

function analyze(source: string): GoAnalysis {
  const result = analyzeGo(source);
  if (!result.ok) throw new Error(`${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`);
  return result.analysis;
}
const preset = (id: string) => goschedPresets.find((one) => one.id === `gr-${id}`)!.code;
/** time, threads and what was printed, for Go, threads and the library */
const three = (source: string) => { const { run, others } = analyze(source); return [run, ...others].map(({ time, threads, output }) => [time, threads, output.join(' ')]); };
const issue = (source: string) => { const result = readGo(source); return result.ok ? '' : `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
const main = (body: string) => `func main() {\n${body}\n}\n`;

// Random programs with what Go 1.24.7 printed on one processor, and how they ended.
const GOLD: [source: string, output: string, reason: string][] = [
  ['func w0(id int, a chan int) {\nfor i0 := 0; i0 < 2; i0++ {\na <- id*10+8\na <- id*10+7\nprintln(id, 965)\n}\na <- id*10+8\n<-a\na <- id*10+7\nv1 := <-a\nprintln(id, v1)\n}\nfunc w1(id int, a chan int) {\nfor x2 := range a {\nprintln(id, x2)\n}\nfor i3 := 0; i3 < 4; i3++ {\nprintln(id)\n}\nclose(a)\na <- id*10+5\n}\nfunc w2(id int, a chan int) {\ngo w1(id+1, a)\na <- id*10+7\n}\nfunc main() {\na := make(chan int, 2)\ngo w2(1, a)\ngo w0(2, a)\ngo w1(3, a)\ngo w0(4, a)\ngo w0(5, a)\na <- 0*10+1\na <- 0*10+8\na <- 0*10+5\na <- 0*10+3\na <- 0*10+5\na <- 0*10+3\nGosched()\n}\n',
    '2 1|2 8|2 5|2 58|2 17|2 965|2 28|2 27|2 28|2 27|2 965|2 28|4 965|4 965|4 48|3 48|3 47|3 3|3 5|3 3|5 965|5 965|3 57|3 58|3 57|3 58|3 27|2 47',
    ''],
  ['func w0(id int, a chan int) {\na <- id*10+4\nv0 := <-a\nprintln(id, v0)\nprintln(id)\nprintln(id, 195)\n}\nfunc main() {\na := make(chan int)\ngo w0(1, a)\ngo w0(2, a)\ngo w0(3, a)\ngo w0(4, a)\ngo w0(5, a)\nv1, okv1 := <-a\nprintln(0, v1, okv1)\nfor i2 := 0; i2 < 1; i2++ {\nGosched()\na <- 0*10+5\na <- 0*10+6\n}\n<-a\nprintln(0, 175)\nfor x3 := range a {\nprintln(0, x3)\nclose(a)\n}\nv4 := <-a\nprintln(0, v4)\ngo w0(0+2, a)\n}\n',
    '0 54 true|5 14|5|5 195|1 24|1|1 195|2 34|2|2 195|3 44|3|3 195|4 5|4|4 195',
    'fatal error: all goroutines are asleep - deadlock!'],
  ['func w0(id int, a, b, c chan int) {\na <- id*10+3\nb <- id*10+8\nv0 := <-a\nprintln(id, v0)\n<-c\n}\nfunc w1(id int, a, b, c chan int) {\nprintln(id)\nprintln(id, 527)\nprintln(id)\nprintln(id)\nprintln(id, 594)\n}\nfunc main() {\na := make(chan int, 1)\nb := make(chan int, 3)\nc := make(chan int)\ngo w1(1, a, b, c)\ngo w0(2, a, b, c)\ngo w1(3, a, b, c)\ngo w1(4, a, b, c)\ngo w1(5, a, b, c)\na <- 0*10+0\nb <- 0*10+0\nGosched()\nprintln(0, 850)\nif 0%2 == 0 {\nc <- 0*10+1\n}\nGosched()\nfor x1 := range b {\nprintln(0, x1)\nb <- 0*10+7\n}\n}\n',
    '5|5 527|5|5|5 594|1|1 527|1|1|1 594|3|3 527|3|3|3 594|4|4 527|4|4|4 594|0 850',
    'fatal error: all goroutines are asleep - deadlock!'],
  ['func w0(id int, a chan int) {\na <- id*10+8\nprintln(id)\na <- id*10+0\nprintln(id)\n}\nfunc w1(id int, a chan int) {\na <- id*10+1\nprintln(id, 892)\nv0 := <-a\nprintln(id, v0)\nv1, okv1 := <-a\nprintln(id, v1, okv1)\na <- id*10+6\n}\nfunc main() {\na := make(chan int)\ngo w0(1, a)\ngo w0(2, a)\ngo w1(3, a)\ngo w0(4, a)\nfor x2 := range a {\nprintln(0, x2)\n}\na <- 0*10+2\ngo w1(0+3, a)\nfor i3 := 0; i3 < 4; i3++ {\nif 0%2 == 1 {\na <- 0*10+7\nv4 := <-a\nprintln(0, v4)\n}\nGosched()\nif 0%2 == 0 {\nv5, okv5 := <-a\nprintln(0, v5, okv5)\nGosched()\n}\n}\na <- 0*10+6\nGosched()\n}\n',
    '4|0 48|0 40|4|1|0 18|0 10|1|2|0 28|0 20|2|3 892|0 31',
    'fatal error: all goroutines are asleep - deadlock!'],
  ['func w0(id int, a chan int) {\nGosched()\na <- id*10+3\na <- id*10+2\nGosched()\na <- id*10+6\n}\nfunc w1(id int, a chan int) {\ngo w0(id+3, a)\nprintln(id, 792)\nfor x0 := range a {\nprintln(id, x0)\ngo w0(id+1, a)\n}\n<-a\nfor x1 := range a {\nprintln(id, x1)\n}\n}\nfunc w2(id int, a chan int) {\na <- id*10+3\nv2 := <-a\nprintln(id, v2)\na <- id*10+7\n}\nfunc main() {\na := make(chan int)\ngo w2(1, a)\ngo w1(2, a)\ngo w1(3, a)\ngo w0(4, a)\n<-a\nv3, okv3 := <-a\nprintln(0, v3, okv3)\nprintln(0, 859)\nv4 := <-a\nprintln(0, v4)\nv5 := <-a\nprintln(0, v5)\n}\n',
    '2 792|3 792|0 42 true|0 859|3 52|3 62|1 43|3 17|2 53|0 63|3 46|2 56|3 42|2 66|2 42|2 43|2 42|2 33|2 32|0 43',
    ''],
  ['func w0(id int, a chan int) {\nprintln(id)\nprintln(id, 997)\nfor x0 := range a {\nprintln(id, x0)\n}\nprintln(id)\nclose(a)\n}\nfunc w1(id int, a chan int) {\nprintln(id)\n}\nfunc main() {\na := make(chan int, 3)\ngo w0(1, a)\ngo w0(2, a)\ngo w1(3, a)\ngo w0(4, a)\ngo w0(5, a)\nfor i1 := 0; i1 < 4; i1++ {\na <- 0*10+6\ngo w1(0+1, a)\nprintln(0, 102)\n}\nGosched()\na <- 0*10+8\n<-a\nprintln(0, 522)\n}\n',
    '0 102|0 102|0 102|1|1|1 997|1 6|1 6|1 6|1 6|0 102|1|2|2 997|3|4|4 997|5|5 997|1|1|1 8',
    'fatal error: all goroutines are asleep - deadlock!'],
  ['func w0(id int, a, b chan int) {\nv0 := <-b\nprintln(id, v0)\n<-a\nGosched()\nclose(b)\nv1 := <-b\nprintln(id, v1)\n}\nfunc w1(id int, a, b chan int) {\nfor i2 := 0; i2 < 2; i2++ {\nprintln(id)\nb <- id*10+2\nfor i3 := 0; i3 < 3; i3++ {\nprintln(id, 657)\nGosched()\nprintln(id, 743)\n}\n}\nif id%2 == 0 {\na <- id*10+7\n}\na <- id*10+3\nGosched()\nprintln(id, 928)\n}\nfunc main() {\na := make(chan int)\nb := make(chan int, 1)\ngo w0(1, a, b)\ngo w0(2, a, b)\ngo w1(3, a, b)\ngo w0(4, a, b)\nfor x4 := range b {\nprintln(0, x4)\nv5 := <-b\nprintln(0, v5)\n}\nprintln(0, 904)\nfor i6 := 0; i6 < 1; i6++ {\nprintln(0, 746)\nGosched()\n}\n}\n',
    '3|3 657|0 32|3 743|3 657|3 743|3 657|3 743|3|3 657|4 32|3 743|3 657|3 743|3 657|3 743|3 928|4 0|1 0|0 0|0 904|0 746|2 0',
    ''],
  ['func w0(id int, a, b, c chan int) {\nprintln(id, 212)\n}\nfunc w1(id int, a, b, c chan int) {\nprintln(id)\nGosched()\nc <- id*10+8\n}\nfunc main() {\na := make(chan int, 3)\nb := make(chan int)\nc := make(chan int, 2)\ngo w0(1, a, b, c)\ngo w1(2, a, b, c)\ngo w0(3, a, b, c)\ngo w0(4, a, b, c)\ngo w1(5, a, b, c)\nclose(a)\nprintln(0, 107)\nprintln(0, 797)\nprintln(0, 781)\nprintln(0, 902)\nfor i0 := 0; i0 < 3; i0++ {\nprintln(0, 750)\nGosched()\nprintln(0, 772)\n}\n}\n',
    '0 107|0 797|0 781|0 902|0 750|5|1 212|2|3 212|4 212|0 772|0 750|0 772|0 750|0 772',
    ''],
  ['func w0(id int, a chan int) {\nprintln(id)\n}\nfunc w1(id int, a chan int) {\nprintln(id, 504)\nprintln(id, 526)\nv0 := <-a\nprintln(id, v0)\nclose(a)\n}\nfunc w2(id int, a chan int) {\nfor i1 := 0; i1 < 4; i1++ {\nprintln(id)\nfor i2 := 0; i2 < 3; i2++ {\nprintln(id, 752)\nprintln(id)\nGosched()\n}\n}\nclose(a)\nGosched()\nv3, okv3 := <-a\nprintln(id, v3, okv3)\n}\nfunc main() {\na := make(chan int, 2)\ngo w2(1, a)\nfor x4 := range a {\nprintln(0, x4)\na <- 0*10+5\n}\nv5 := <-a\nprintln(0, v5)\na <- 0*10+1\nprintln(0, 925)\nprintln(0, 485)\nv6 := <-a\nprintln(0, v6)\n}\n',
    '1|1 752|1|1 752|1|1 752|1|1|1 752|1|1 752|1|1 752|1|1|1 752|1|1 752|1|1 752|1|1|1 752|1|1 752|1|1 752|1|0 0',
    'panic: send on closed channel'],
  ['func w0(id int, a, b chan int) {\nif id%2 == 1 {\nv0, okv0 := <-a\nprintln(id, v0, okv0)\nfor i1 := 0; i1 < 3; i1++ {\nprintln(id, 409)\n}\n}\nfor x2 := range b {\nprintln(id, x2)\n}\nGosched()\nif id%2 == 0 {\n<-a\n}\n}\nfunc w1(id int, a, b chan int) {\nGosched()\nprintln(id)\n}\nfunc w2(id int, a, b chan int) {\nclose(a)\nprintln(id, 839)\nfor x3 := range a {\nprintln(id, x3)\nprintln(id, 288)\n}\nb <- id*10+1\nGosched()\n}\nfunc main() {\na := make(chan int)\nb := make(chan int, 3)\ngo w0(1, a, b)\ngo w0(2, a, b)\ngo w0(3, a, b)\ngo w2(4, a, b)\ngo w0(5, a, b)\n<-a\na <- 0*10+2\n}\n',
    '4 839|2 41|3 0 false|3 409|3 409|3 409|1 0 false|1 409|1 409|1 409|5 0 false|5 409|5 409|5 409',
    'panic: send on closed channel'],
];

describe('goroutines and their scheduler', () => {
  it('prints in the order of Go 1.24.7 on one processor', () => {
    for (const [source, output, reason] of GOLD) {
      const { run } = analyze(`// GOMAXPROCS=1\n${source}`);
      expect([run.output.join('|'), run.reason ?? '']).toEqual([output, reason]);
    }
  });
  it('looks at the global queue every 61st time, as real Go does', () => {
    const read = readGo(`// GOMAXPROCS=1
func lead(a, b, back chan int, n int) {
	for i := 0; i < n; i++ {
		a <- i
		b <- i
		<-back
		<-back
	}
}
func follow(a, back chan int, n int) {
	for i := 0; i < n; i++ {
		println(<-a)
		back <- i
	}
}
func other() {
	for i := 0; i < 5; i++ {
		println(1000 + i)
		Gosched()
	}
}
func main() {
	a := make(chan int, 1)
	b := make(chan int, 1)
	back := make(chan int, 2)
	go other()
	go lead(a, b, back, 300)
	go follow(a, back, 300)
	go follow(b, back, 300)
	c := make(chan int)
	<-c
}
`);
    if (!read.ok) throw new Error(read.issue.message);
    const { run } = runGo(read.program, 'go', { quiet: true });
    // The line numbers of 1000 to 1004 in the output of the compiled program.
    expect(run.output.flatMap((text, index) => (text.length === 4 ? [index + 1] : []))).toEqual([1, 112, 233, 354, 475]);
    expect(run.outcome).toBe('deadlock');
  });

  it('gives the times and threads the lesson speaks of', () => {
    expect(three(preset('fetch'))).toEqual([[13, 1, '5 1 2 3 4'], [13, 6, '1 2 3 4 5'], [13, 1, '1 2 3 4 5']]);
    expect(three(preset('fetch').replace('fetch(8)', 'syscall(8)')).map((row) => row.slice(0, 2))).toEqual([[13, 5], [13, 6], [45, 1]]);
    expect(three(preset('syscall'))).toEqual([[14, 3, '100 3 1 2'], [14, 5, '100 1 2 3'], [30, 1, '100 1 2 3']]);
    expect(three(preset('steal')).map((row) => row.slice(0, 2))).toEqual([[22, 3], [24, 8], [56, 1]]);
    expect(three(preset('pool'))).toEqual([[15, 1, '385'], [15, 5, '385'], [15, 1, '385']]);
    expect(three(preset('cut')).map(([time, , output]) => [time, output])).toEqual([[2, '0'], [2, '0'], [2, '0']]);
  });
  it('hands over more often without a buffer', () => {
    expect(analyze(preset('tokens')).run.switches).toBe(10);
    expect(analyze(preset('tokens').replace('make(chan int)', 'make(chan int, 3)')).run.switches).toBe(4);
  });
  it('stops a goroutine that computes for too long', () => {
    const { run, others, preemptions } = analyze(preset('long'));
    expect(preemptions).toBe(1);
    // The small ones wait for one time slice, not for the 18 ticks of the greedy one.
    expect(run.tasks.map(({ died }) => died)).toEqual([22, 7, 9, 22]);
    expect(others[1]!.tasks.find(({ label }) => label.startsWith('greedy'))!.segments.filter(({ state }) => state === 'run')).toEqual([{ state: 'run', from: 4, to: 22, proc: 0 }]);
  });
  it('steals half of a queue', () => {
    const { frames, steals } = analyze(preset('steal'));
    expect(steals).toBe(2);
    const first = frames.findIndex(({ event }) => event === 'steal');
    expect(frames[first - 1]!.procs[0]!.queue).toEqual([2, 3, 4, 5, 6, 7]);
    expect(frames[first]!.procs.map(({ running, queue }) => [running, queue])).toEqual([[8, [5, 6, 7]], [4, [2, 3]], [undefined, []]]);
  });
  it('ends as Go ends', () => {
    expect(analyze(preset('asleep')).run.reason).toBe('fatal error: all goroutines are asleep - deadlock!');
    expect(analyze(preset('closed')).run.reason).toBe('panic: send on closed channel');
    expect(analyze(preset('cut')).run.cut).toEqual([2, 3, 4]);
    expect(analyze(preset('primes')).run).toMatchObject({ outcome: 'done', cut: [2, 3, 4, 5, 6, 7], output: ['2', '3', '5', '7', '11'] });
    expect(analyze(main('a := 0\nprintln(1/a)')).run.reason).toBe('panic: runtime error: integer divide by zero');
    expect(analyze(main('c := make(chan int)\nclose(c)\nclose(c)')).run.reason).toBe('panic: close of closed channel');
    expect(analyze(main('n := 2\nc := make(chan int, 1-n)\nclose(c)')).run.reason).toBe('panic: makechan: size out of range');
  });
  it('calculates like an int of 64 bits', () => {
    const big = '1000000*1000000*1000000';
    expect(analyze(main(`a := ${big}\nprintln(a*9, a*10, -a*10, -7/2, -7%3, 7/-2)\nb := -a*9 - 223372036854*1000000`.replace('223372036854*1000000', '1') + '\nprintln(b < 0, !(b > 0) && true, b == b || a == 1)')).run.output)
      .toEqual(['9000000000000000000 -8446744073709551616 8446744073709551616 -3 -1 -3', 'true true true']);
  });

  it('keeps its books in every step', () => {
    for (const { id, code } of goschedPresets) {
      const { program, run, others, frames } = analyze(code);
      frames.forEach((frame, index) => {
        const { procs, global, waiting, channels, idleThreads, threads } = frame;
        const runnable = [...procs.flatMap(({ running, next, queue }) => [running, next, ...queue]), ...global].filter((one) => one !== undefined);
        const alive = frame.lines.map(({ task }) => task);
        // Every goroutine is in exactly one place.
        const places = [...runnable, ...waiting.map(({ task }) => task)].sort((a, b) => a - b);
        const leaving = frame.event === 'end' || frame.event === 'panic' ? 1 : 0;
        expect(places.length >= alive.length - leaving, `${id} step ${index}`).toBe(true);
        expect(new Set(places).size).toBe(places.length);
        // So is every thread: with a P, in a system call or resting.
        const used = [...procs.flatMap(({ thread }) => (thread === undefined ? [] : [thread])), ...waiting.flatMap(({ thread }) => (thread === undefined ? [] : [thread])), ...idleThreads].sort((a, b) => a - b);
        expect(used, `${id} step ${index}`).toEqual(Array.from({ length: threads }, (_, thread) => thread));
        expect(procs.every(({ thread, running, slice }) => (running === undefined || thread !== undefined) && slice >= 0 && slice <= program.slice)).toBe(true);
        for (const { size, items, receivers, senders } of channels) {
          expect(items.length <= size && !(receivers.length && senders.length) && !(items.length && receivers.length) && !(senders.length && items.length < size)).toBe(true);
        }
        if (index) expect(frame.time).toBeGreaterThanOrEqual(frames[index - 1]!.time);
        expect(frame.message).not.toMatch(/undefined|NaN|\{#/);
      });
      expect(frames.at(-1)!.event).toBe(run.outcome === 'done' ? 'end' : run.outcome);
      for (const one of [run, ...others]) {
        const busy = one.tasks.flatMap(({ segments }) => segments).filter(({ state, proc }) => state === 'run' || (one.way === 'library' && state === 'syscall' && proc !== undefined));
        // At no time does a processor run two goroutines.
        for (const a of busy) for (const b of busy) if (a !== b && a.proc === b.proc) expect(a.to <= b.from || b.to <= a.from).toBe(true);
        for (const { segments, born } of one.tasks) segments.forEach((segment, at) => { expect(segment.from).toBe(at ? segments[at - 1]!.to : born); expect(segment.to).toBeGreaterThan(segment.from); });
      }
    }
  });
  it('does the same work in all three ways', () => {
    const random = seededRandom(87);
    for (let count = 0; count < 150; count++) {
      const jobs = Array.from({ length: 1 + random(6) }, () => Array.from({ length: 1 + random(4) }, () => `${['work', 'fetch', 'syscall'][random(3)]}(${1 + random(12)})`));
      const source = `// GOMAXPROCS=${1 + random(4)} slice=${1 + random(12)}\n${jobs.map((job, index) => `func f${index}(c chan int) {\n${job.join('\n')}\nc <- ${index + 1}\n}`).join('\n')}\n${main(`c := make(chan int${random(2) ? ', 2' : ''})\n${jobs.map((_, index) => `go f${index}(c)`).join('\n')}\nsum := 0\nfor i := 0; i < ${jobs.length}; i++ {\nsum += <-c\n}\nprintln(sum)`)}`;
      const { program, run, others } = analyze(source);
      const need = (kind: string) => jobs.flat().filter((job) => job.startsWith(kind)).reduce((sum, job) => sum + Number(/\d+/.exec(job)![0]), 0);
      const alone = Math.max(...jobs.map((job) => job.reduce((sum, one) => sum + Number(/\d+/.exec(one)![0]), 0)));
      for (const one of [run, ...others]) {
        expect([one.outcome, one.output]).toEqual(['done', [String((jobs.length * (jobs.length + 1)) / 2)]]);
        expect(one.tasks.flatMap(({ segments }) => segments).filter(({ state }) => state === 'run').reduce((sum, { from, to }) => sum + to - from, 0)).toBe(need('work'));
        expect(one.time).toBeGreaterThanOrEqual(alone);
        // A processor is never idle while a goroutine is ready.
        const procs = one.way === 'library' ? 1 : program.procs;
        const all = one.tasks.flatMap(({ segments }) => segments);
        for (const wait of all.filter(({ state }) => state === 'ready')) for (let time = wait.from; time < wait.to; time++) {
          expect(all.filter(({ state, from, to, proc }) => proc !== undefined && state !== 'ready' && from <= time && time < to).length).toBe(procs);
        }
      }
      expect(others[1]!.time).toBeGreaterThanOrEqual(need('work') + need('syscall'));
      expect(run.threads).toBeLessThanOrEqual(program.procs + jobs.length);
    }
  });

  it('refuses what Go refuses, and what this page does not have', () => {
    const cases: [string, string][] = [
      ['', '程序要有一个 main 函数。'],
      [main('x := 1'), '变量 x 声明了却没有用到'],
      [main('x := 1\nx = 2'), '变量 x 声明了却没有用到'],
      [main('println(x)'), '没有声明过变量 x。 [x]'],
      [main('x := 1\nx := 2\nprintln(x)'), ':= 左边没有新的变量'],
      [main('go f()'), '没有叫 f 的函数。 [f]'],
      [main('go println(1)'), 'go 后面只能写自己定义的函数。'],
      [main('c := make(chan int)\nprintln(c)'), '通道不能打印。 [c]'],
      [main('c := make(chan int)\nc <- true'), '这里要写一个整数。 [true]'],
      [main('c := make(chan int, -1)\nclose(c)'), '缓冲的格数不能是负数。'],
      [main('println(1/0)'), '除数是常数 0'],
      [main('println(1000000*1000000*1000000*10)'), '超出了 64 位整数的范围'],
      [main('println(010)'), '前面不加 0。 [010]'],
      [main('1 + 2'), '这个值没有用到。 [1 + 2]'],
      [main('break'), 'break 只能写在循环里。'],
      [main('if 1 {\n}'), '这里要写一个条件。 [1]'],
      [main('x := work(1)\nprintln(x)'), 'work 没有结果，不能当值用。'],
      ['func f() int {\nprintln(1)\n}\nfunc main() {\nprintln(f())\n}\n', '最后一条语句要写 return。'],
      ['func f() {\nreturn 1\n}\nfunc main() {\nf()\n}\n', '这个函数没有写返回类型'],
      ['func f(a int) {\n}\nfunc main() {\nf()\n}\n', '调用 f 时，参数的个数或类型不对。'],
      ['func main() {\n} func f() {\n}\n', '一条语句到这里应该结束了'],
      ['func main()\n{\n}\n', '这里要写 {，现在是 行尾。'],
      ['func main() {\nfor i := 0; i < 3; i++\n{\n}\n}\n', '现在是 行尾。'],
      ['x := 1\n', '函数外面只能写函数'],
      ['// GOMAXPROCS=9\nfunc main() {\n}\n', '第一行只能写 GOMAXPROCS=1 到 4'],
      ['func main() {\n for ', ''],
      [main('println("a")'), '这里不认得 "。'],
      [`${main('println(1)')}//${'x'.repeat(2000)}`, '程序太长'],
    ];
    for (const [source, message] of cases) { expect(issue(source), source.slice(0, 80)).not.toBe(''); expect(issue(source)).toContain(message); }
  });
  it('stops programs that never end', () => {
    expect(analyze(main('for {\n}')).run).toMatchObject({ outcome: 'limit' });
    expect(analyze(main('for {\nwork(60)\n}')).run.reason).toBe('这一页最多模拟到时刻 600。');
    expect(analyze(`func f(n int) int {\nreturn f(n + 1)\n}\n${main('println(f(0))')}`).run.reason).toContain('函数调用套得太深');
    expect(analyze(`func f() {\ngo f()\ngo f()\n}\n${main('go f()\nfetch(5)')}`).run.reason).toContain('个 goroutine。');
    expect(analyze(main('for i := 0; i < 300; i++ {\nprintln(i)\n}')).run.reason).toBe('输出最多 200 行。');
    expect(analyze(main('work(61)')).run.reason).toContain('一次最多花 60 个时刻');
    expect(analyze(main('c := make(chan int, 17)\nclose(c)')).run.reason).toContain('16 格缓冲');
  });
});
