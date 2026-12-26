import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { fail, LK_LIMITS, parseAssembly, registerName, SECTIONS, type AsmInput, type SectionName, type Span } from './asmlang';
import { assemble, type AsmObject, type AsmPiece, type AsmReloc, type AsmSymbol } from './asmencode';
import { link, START, type Linked, type LinkError, type LinkPatch, type LinkPick } from './asmlink';
import { PROGRAM, runLinked, type AsmEnd, type AsmRun, type AsmStep, type Region, type StackRow } from './asmrun';

// Lab 83: from assembly to a running process (chapters 1 and 31). The steps of the page are made here from the real
// results of the assembler, the linker and the small machine.

export { LK_LIMITS, PROGRAM, registerName, SECTIONS, START };
export type { AsmEnd, AsmObject, AsmPiece, AsmReloc, AsmRun, AsmStep, AsmSymbol, Linked, LinkError, LinkPatch, LinkPick, Region, SectionName, Span, StackRow };

export type LkPhase = 'assemble' | 'resolve' | 'layout' | 'patch' | 'load' | 'run' | 'sum';
export interface LkFrame {
  message: string;
  phase: LkPhase;
  /** What to mark in the source. */
  spans: readonly Span[];
  failed?: boolean;
  /** The file that is looked at, and how many of its pieces are assembled; `from` is the first of this step. */
  object?: AsmObject;
  from?: number;
  pieces?: number;
  /** So much of the linker's and the machine's work is done. */
  picks: number;
  sections: number;
  patches: number;
  /** The first instruction of this step and the one behind the last. */
  run?: { from: number; to: number };
  /** The arguments are on the stack. */
  stack?: boolean;
}
/** One line of the last table. */
export interface LkSum { object: AsmObject; taken: boolean; because?: string; bytes: number; executed: number }
export interface LkAnalysis {
  source: string;
  input: AsmInput;
  objects: readonly AsmObject[];
  linked: Linked;
  /** Missing when the linker had to give up. */
  run?: AsmRun;
  sums: LkSum[];
  frames: LkFrame[];
}
export type LkResult = { ok: true; analysis: LkAnalysis } | { ok: false; issue: Diagnostic };

/* ------------------------------------------------------------------ words */

export const objectName = (object: AsmObject) => (object.archive ? `${object.archive}(${object.name}.o)` : `${object.name}.o`);
export const hex = (value: number | bigint) => `0x${value.toString(16)}`;
export const bytesText = (bytes: ArrayLike<number>) => Array.from(bytes, (one) => one.toString(16).padStart(2, '0')).join(' ');
export const cut = (source: string, at: Span) => source.slice(at.start, at.end).replace(/\s+/g, ' ');
/** The value of a relocation as it stands in the table, `puts - 4`. */
export const relocText = (reloc: AsmReloc) => (reloc.addend ? `${reloc.symbol} ${reloc.addend < 0n ? '-' : '+'} ${reloc.addend < 0n ? -reloc.addend : reloc.addend}` : reloc.symbol);
const isRelative = (reloc: AsmReloc) => /PC|PLT/.test(reloc.type);
/** Names that begin with .L do not get into the symbol table of the file. */
export const isListed = (symbol: AsmSymbol) => !symbol.name.startsWith('.L');
export const given = (object: AsmObject) => [...object.symbols.values()].filter((one) => one.global && one.section).map((one) => one.name);
export const wanted = (object: AsmObject) => [...object.symbols.values()].filter((one) => !one.section).map((one) => one.name);

const DATA = new Set(['data', 'text', 'zero', 'align']);

/* --------------------------------------------------------------- assembler */

function namedText(piece: AsmPiece, object: AsmObject, source: string): string {
  const { statement, jump, relocs, names } = piece;
  const code = cut(source, statement);
  const says: string[] = [];
  if (jump && names.length) {
    const distance = String(names[0]!.value);
    says.push(jump.long
      ? T('“{#0}”的目标就在这个文件里，从指令末尾算起相隔 {#1} 个字节。一个字节只能表示 −128 到 127，放不下，所以用长的写法，距离占 4 个字节。', code, distance)
      : T('“{#0}”的目标就在这个文件里，从指令末尾算起相隔 {#1} 个字节，放得进一个字节，所以用短的写法，整条指令只有 2 个字节。', code, distance));
    says.push(T('两边会一起移动，距离不会变，现在就能填好。'));
    return sentences(says);
  }
  for (const name of names) {
    const isPlace = object.symbols.get(name.name)?.section !== 'number' && !name.name.includes(' - ');
    says.push(isPlace
      ? T('“{#0}”用到的 {#1} 在同一个文件的同一个段里，从指令末尾算起相隔 {#2} 个字节。两边会一起移动，距离不会变，现在就能填好。', code, name.name, String(name.value))
      : T('{#0} 是汇编的时候就能算出来的数，等于 {#1}，直接写进指令或数据里。', name.name, String(name.value)));
  }
  for (const reloc of relocs) {
    const target = object.symbols.get(reloc.symbol);
    const inside = SECTIONS.includes(reloc.symbol as SectionName);
    says.push(!inside && !target?.section
      ? T('“{#0}”用到 {#1}，这个文件里没有定义，不知道它在哪里。', code, reloc.symbol)
      : inside
        ? T('“{#0}”用到的东西在这个文件的 {#1} 段里，但是这个段以后放在什么地址，现在还不知道。', code, reloc.symbol)
        : T('“{#0}”用到 {#1}。它虽然就在这个文件里，但是对外公开，最后用哪一个要等链接器决定。', code, reloc.symbol));
    says.push(isRelative(reloc)
      ? T('先填 0，在重定位表里记一条：{#0} 段第 {#1} 个字节，要填 {#2} 到这里的距离。', piece.section, reloc.offset, relocText(reloc))
      : T('先填 0，在重定位表里记一条：{#0} 段第 {#1} 个字节，要填 {#2} 的地址。', piece.section, reloc.offset, relocText(reloc)));
  }
  return sentences(says);
}

function plainText(pieces: readonly AsmPiece[]): string {
  const code = pieces.filter((one) => one.statement.kind === 'instr');
  const data = pieces.filter((one) => DATA.has(one.statement.kind));
  const size = (list: readonly AsmPiece[]) => list.reduce((sum, one) => sum + one.bytes.length, 0);
  const says: string[] = [];
  if (code.length) says.push(T('标出来的指令不用等别的文件，汇编器查表就能翻译。指令条数：{#0}，得到的字节数：{#1}。', code.length, size(code)));
  if (code.some((one) => one.jump)) says.push(T('其中的跳转都到这个文件里的标号，距离现在就能算出来。'));
  const names = [...new Set(data.map((one) => one.section))];
  for (const name of names) {
    const own = data.filter((one) => one.section === name);
    says.push(name === '.bss' ? T('.bss 段的内容全是 0，文件里只记大小：{#0} 个字节。', size(own)) : T('数据照原样放进 {#0} 段，字节数：{#1}。', name, size(own)));
  }
  if (!says.length) says.push(T('这里只有标号：给一个位置起名字，不产生字节。'));
  return sentences(says);
}

/** Short jumps inside the file are explained once; `told` remembers that, and what an archive is. */
function assembleFrames(object: AsmObject, source: string, told: Set<string>): LkFrame[] {
  const base = { phase: 'assemble' as const, object, picks: 0, sections: 0, patches: 0 };
  const frames: LkFrame[] = [{ ...base, from: 0, pieces: 0, spans: [object.file.head], message: object.archive
    ? sentences([T('汇编 {#0}.s，得到的 {#1}.o 放进库 {#2}。', object.name, object.name, object.archive), ...(told.has('archive') ? [] : [T('库就是把很多目标文件收在一起的一个文件。')])])
    : T('汇编 {#0}.s，结果写进目标文件 {#1}.o。每个文件单独汇编，看不到别的文件。', object.name, object.name) }];
  if (object.archive) told.add('archive');
  const jumps = object.pieces.filter((one) => one.jump?.local);
  const long = jumps.filter((one) => one.jump!.long);
  if (long.length) frames.push({ ...base, from: 0, pieces: 0, spans: long.map((one) => one.statement), message: T('文件里的跳转先都当作短的，算出每个标号的位置，再看哪些跳转够不到。够不到的改成长的，后面的标号跟着往后移，所以要再看一遍，直到不再变化。这里看了 {#0} 遍，标出来的跳转改成了长的。', object.rounds) });
  let start = 0;
  const flush = (end: number) => {
    const group = object.pieces.slice(start, end);
    if (group.some((one) => one.statement.kind !== 'label')) frames.push({ ...base, from: start, pieces: end, spans: group.map((one) => one.statement), message: plainText(group) });
    start = group.some((one) => one.statement.kind !== 'label') ? end : start;
  };
  object.pieces.forEach((piece, index) => {
    if (!piece.relocs.length && !piece.names.length) return;
    if (piece.jump?.local && !piece.jump.long) { if (told.has('jump')) return; told.add('jump'); }
    flush(index);
    frames.push({ ...base, from: index, pieces: index + 1, spans: [piece.statement], message: namedText(piece, object, source) });
    start = index + 1;
  });
  flush(object.pieces.length);
  const [gives, wants] = [given(object), wanted(object)];
  frames.push({ ...base, from: object.pieces.length, pieces: object.pieces.length, spans: [object.file.head], message: sentences([
    T('{#0}.o 完成了。', object.name),
    gives.length ? T('它对外给出：{#0}。', gives.join(', ')) : T('它没有对外给出任何名字。'),
    wants.length ? T('它还缺：{#0}，要别的文件给出。', wants.join(', ')) : T('它不缺别的文件里的名字。'),
  ]) });
  return frames;
}

/* ------------------------------------------------------------------ linker */

function pickText(pick: LinkPick): string {
  const now = pick.missing.length ? T('现在还缺：{#0}。', pick.missing.join(', ')) : T('现在什么也不缺了。');
  if (pick.kind === 'skip') return sentences([T('库 {#0} 里剩下的 {#1} 没有人要，不放进可执行文件。', pick.archive, pick.objects.map((one) => `${one.name}.o`).join(', ')), now, T('链接器往下看，不再回头看这个库。')]);
  return pick.because
    ? sentences([T('库 {#0} 里的 {#1}.o 给出了正缺的 {#2}，把它取出来。', pick.object.archive!, pick.object.name, pick.because), now])
    : sentences([T('{#0}.o 是单独的目标文件，不管用不用得上都放进来。', pick.object.name), now]);
}
function errorText(error: LinkError, linked: Linked): string {
  if (error.kind === 'multiple') return T('{#0} 已经由 {#1} 给出，{#2} 又给出一个。用哪个？链接器不猜，报错 multiple definition。', error.name, objectName(error.first), objectName(error.object));
  if (error.kind === 'overflow') return T('{#0} 的值放不进 4 个字节，链接器报错 relocation truncated to fit。', error.name);
  const skipped = linked.picks.flatMap((pick) => (pick.kind === 'skip' ? pick.objects : [])).find((one) => given(one).includes(error.name));
  return sentences([
    T('所有文件都看完了，{#0} 还是没有人给出，{#1} 里用到它的地方没法填。链接器报错 undefined reference。', error.name, objectName(error.object)),
    ...(skipped ? [T('其实 {#0} 里有 {#1}，但是链接器看那个库的时候还没有人要它，已经跳过了。把库写在用它的文件后面就好。', objectName(skipped), error.name)] : []),
  ]);
}
const sectionText = (name: SectionName) => ({
  '.text': T('.text 放代码，可以执行，不能写。'),
  '.rodata': T('.rodata 放常数，只能读。'),
  '.data': T('.data 放有初值的变量，可以读写。'),
  '.bss': T('.bss 放初值为 0 的变量，可以读写，在文件里不占地方。'),
})[name];

function patchText(patch: LinkPatch, bytes: string, first: boolean): string {
  const { reloc } = patch;
  const add = reloc.addend ? ` ${reloc.addend < 0n ? '-' : '+'} ${reloc.addend < 0n ? -reloc.addend : reloc.addend}` : '';
  return patch.relative
    ? sentences([
      T('{#0} 在 {#1} 留了 {#2} 个字节，等着填 {#3} 到这里的距离。', objectName(patch.object), hex(patch.place), patch.size, relocText(reloc)),
      T('{#0} 在 {#1}，所以算 {#2} = {#3}，写进去是 {#4}。', reloc.symbol, hex(patch.symbol), `${hex(patch.symbol)}${add} - ${hex(patch.place)}`, String(patch.value), bytes),
      ...(first ? [T('减去 4，是因为执行的时候 %rip 已经指到这 4 个字节后面。')] : []),
    ])
    : sentences([
      T('{#0} 在 {#1} 留了 {#2} 个字节，等着填 {#3} 的地址。', objectName(patch.object), hex(patch.place), patch.size, relocText(reloc)),
      T('{#0} 在 {#1}，算出 {#2}，写进去是 {#3}，低位在前。', reloc.symbol, hex(patch.symbol), hex(BigInt.asUintN(64, patch.value)), bytes),
    ]);
}

/* ----------------------------------------------------------------- machine */

/** The names in the code, sorted by address. */
function placesOf(linked: Linked): { address: number; name: string; object: AsmObject }[] {
  const text = linked.sections.find((one) => one.name === '.text');
  return (text?.parts ?? []).flatMap(({ object, address }) => {
    // A name counts as a function when an instruction stands behind it.
    const code = (at: number) => object.pieces.find((one) => one.section === '.text' && one.offset === at && one.bytes.length)?.statement.kind === 'instr';
    const own = [...object.symbols.values()].filter((one) => one.section === '.text' && isListed(one) && code(Number(one.value))).map((one) => ({ address: address + Number(one.value), name: one.name, object }));
    return own.some((one) => one.address === address) ? own : [{ address, name: objectName(object), object }, ...own];
  }).sort((a, b) => a.address - b.address);
}
export function endText(end: AsmEnd, run: AsmRun): string {
  switch (end.kind) {
    case 'exit': return T('程序请系统结束自己，退出码是 {#0}。', end.code);
    case 'syscall': return T('程序请系统做 {#0} 号服务。这台小机器只会 write、exit 和 exit_group，在这里停下。', String(end.number));
    case 'byte': return T('这台小机器不认识 {#0} 处的字节 {#1}，在这里停下。真的处理器认识更多指令。', hex(end.address), hex(end.byte));
    case 'steps': return T('执行超过 {#0} 条指令，本站在这里停下。', LK_LIMITS.steps);
    case 'output': return T('输出超过 {#0} 个字节，本站在这里停下。', LK_LIMITS.output);
    case 'signal': {
      const region = run.regions.find((one) => end.address >= BigInt(one.start) && end.address < BigInt(one.end));
      const last = run.steps.at(-1);
      const lost = end.why === 'execute' && last?.flow === 'return' && last.registers[4] === BigInt(run.start.pointer + 8);
      const why = {
        read: T('要读的地址 {#0} 没有分给这个程序。', hex(end.address)),
        write: region ? T('要写的地址 {#0} 在只读的页里。', hex(end.address)) : T('要写的地址 {#0} 没有分给这个程序。', hex(end.address)),
        execute: region ? T('要执行的地址 {#0} 在不许执行的页里。', hex(end.address)) : T('要执行的地址 {#0} 没有分给这个程序。', hex(end.address)),
        privileged: T('{#0} 处的指令只有系统自己能用。', hex(end.address)),
        illegal: T('{#0} 处的字节专门用来表示非法指令。', hex(end.address)),
        divide: T('{#0} 处的除法除以 0，或者商放不下。', hex(end.address)),
      }[end.why];
      return sentences([
        why,
        ...(lost ? [T('没有人调用过入口处的代码，栈顶是参数个数，不是返回地址，ret 却把它当作地址跳了过去。')] : []),
        T('处理器停下来通知系统，系统发出 {#0}，程序被终止。', end.signal),
      ]);
    }
  }
}

const GROUPS = 60;
function runFrames(run: AsmRun, linked: Linked, base: Omit<LkFrame, 'message' | 'phase' | 'spans'>): LkFrame[] {
  const places = placesOf(linked);
  const placeAt = (address: number) => places.filter((one) => one.address <= address).at(-1);
  const text = linked.sections.find((one) => one.name === '.text');
  const pieces = new Map((text?.parts ?? []).flatMap(({ object, address }) => object.pieces.filter((one) => one.section === '.text').map((piece) => [address + piece.offset, piece] as const)));
  const nameAt = (address: number) => placeAt(address)?.name ?? hex(address);
  const spansOf = (from: number, to: number) => [...new Set(run.steps.slice(from, to).map((step) => pieces.get(step.address)?.statement).filter((one) => one !== undefined))];
  const frames: LkFrame[] = [];
  let from = 0;
  for (let index = 0; index < run.steps.length && frames.length < GROUPS; index++) {
    const step = run.steps[index]!;
    const [here, there] = [placeAt(step.address), placeAt(step.next)];
    const last = index === run.steps.length - 1;
    if (!last && step.flow !== 'call' && step.flow !== 'return' && step.flow !== 'syscall' && !(step.flow === 'jump' && here !== there)) continue;
    const begin = run.steps[from]!.address;
    const count = index + 1 - from;
    // A return address may lie right behind the last instruction of a function, so the call in front of it counts.
    const back = from > 0 && run.steps[from - 1]!.flow === 'return';
    const says = [!back && placeAt(begin)?.address === begin ? T('执行 {#0}，指令条数：{#1}。', nameAt(begin), count) : T('回到 {#0} 里接着执行，指令条数：{#1}。', nameAt(back ? begin - 1 : begin), count)];
    const outside = !text || step.next < text.address || step.next >= text.address + text.size;
    if (step.flow === 'call') says.push(T('call 把返回地址 {#0} 放到栈上，跳到 {#1}。', hex(step.address + step.length), nameAt(step.next)));
    else if (step.flow === 'return') says.push(outside ? T('ret 从栈上取出 {#0}，跳过去。', hex(step.next)) : T('ret 从栈上取出返回地址 {#0}，回到 {#1}。', hex(step.next), nameAt(step.next - 1)));
    else if (step.flow === 'jump' && here !== there) says.push(T('jmp 跳到 {#0}，栈上的返回地址不变，它返回的时候直接回到更上一层。', nameAt(step.next)));
    else if (step.flow === 'syscall') {
      const before = index ? run.steps[index - 1]!.output : 0;
      says.push(step.registers[0]! >> 63n
        ? T('syscall 请系统写数据，系统不同意，%rax 里是错误码 {#0}。', String(BigInt.asIntN(64, step.registers[0]!)))
        : T('syscall 请系统写数据，写出 {#0} 个字节，个数放在 %rax 里。', step.output - before));
    }
    if (last && run.end.kind === 'exit') says.push(T('接着的 syscall 请系统结束这个进程。'));
    frames.push({ ...base, phase: 'run', spans: spansOf(from, index + 1), run: { from, to: index + 1 }, message: sentences(says) });
    from = index + 1;
  }
  if (from < run.steps.length) frames.push({ ...base, phase: 'run', spans: [], run: { from, to: run.steps.length }, message: T('后面还有 {#0} 条指令，不再一步步演示，直接执行到结束。', run.steps.length - from) });
  return frames;
}

/* ---------------------------------------------------------------- analysis */

export function analyzeLinking(source: string): LkResult {
  try {
    const input = parseAssembly(source);
    const objects = input.files.filter((file) => file.statements.length).map(assemble);
    const linked = link(objects);
    const broken = linked.errors.length > 0;
    const run = broken ? undefined : runLinked(linked, input.args);

    const told = new Set<string>();
    const frames = objects.flatMap((object) => assembleFrames(object, source, told));
    const state = { picks: 0, sections: 0, patches: 0 };
    const add = (phase: LkPhase, message: string, more: Partial<LkFrame> = {}) => { frames.push({ message, phase, spans: [], ...state, ...more }); };
    add('resolve', T('链接器从左到右看命令行上的文件，手里拿着一张单子：还缺哪些名字。一开始只缺 {#0}，因为程序要从那里开始。', START));
    for (const pick of linked.picks) {
      state.picks++;
      add('resolve', pickText(pick), { spans: pick.kind === 'take' ? [pick.object.file.head] : pick.objects.map((one) => one.file.head) });
    }
    if (!linked.started) add('resolve', T('没有文件给出 {#0}。真的链接器只给一条警告，让程序从 .text 段的第一个字节开始。', START));
    const early = linked.errors.filter((one) => one.kind !== 'overflow');
    for (const error of early) {
      if (told.has(`${error.kind} ${error.name}`)) continue;
      told.add(`${error.kind} ${error.name}`);
      add('resolve', errorText(error, linked), { failed: true, spans: error.kind === 'multiple' ? [error.first.symbols.get(error.name)!.at, error.symbol.at] : linked.errors.flatMap((one) => (one.kind === 'undefined' && one.name === error.name ? [one.reloc.statement] : [])) });
    }
    if (!early.length) {
      for (const section of linked.sections) {
        state.sections++;
        add('layout', sentences([
          T('把每个文件的 {#0} 段接在一起，从 {#1} 开始，字节数：{#2}。', section.name, hex(section.address), section.size),
          sectionText(section.name),
          ...(section.size > section.parts.reduce((sum, part) => sum + part.size, 0) ? [T('为了对齐，中间或末尾补了几个字节。')] : []),
          ...(state.sections > 1 && !(section.name === '.bss' && linked.sections.some((one) => one.name === '.data')) ? [section.address % 4096
            ? T('权限和前面的不一样，所以放到下一页，一页是 4096 个字节；页里的位置接着上一段往下排，可执行文件里就不用补空白。')
            : T('权限和前面的不一样，所以从新的一页开始，一页是 4096 个字节。')] : []),
        ]), { spans: section.parts.filter((part) => part.size).map((part) => part.object.file.head) });
      }
      for (const patch of linked.patches) {
        state.patches++;
        const section = linked.sections.find((one) => one.name === patch.section)!;
        const at = patch.place - section.address;
        const first = !told.has('back') && patch.relative && patch.reloc.addend === -4n;
        if (first) told.add('back');
        add('patch', patchText(patch, bytesText(section.bytes.slice(at, at + patch.size)), first), { spans: [patch.reloc.statement] });
      }
      for (const error of linked.errors) add('patch', errorText(error, linked), { failed: true, spans: error.kind === 'overflow' ? [error.reloc.statement] : [] });
    }
    if (run) {
      add('load', T('在 shell 里输入命令，系统建立一个新的进程，按可执行文件里写的地址和权限，把每一段放进内存，再分一块空间当栈。'));
      add('load', sentences([
        T('系统把参数和环境变量的文字放到栈的最上面，下面是指向它们的两张表，最下面是参数个数。%rsp 指到这里：{#0}。', hex(run.start.pointer)),
        linked.started ? T('然后跳到入口 {#0}，地址是 {#1}。', START, hex(linked.entry)) : T('然后跳到 .text 段的第一个字节，地址是 {#0}。', hex(linked.entry)),
        T('到这里为止，main 还没有出现。'),
      ]), { stack: true });
      frames.push(...runFrames(run, linked, { ...state, stack: true }));
    }

    const text = linked.sections.find((one) => one.name === '.text');
    const picks = new Map(linked.picks.flatMap((pick) => (pick.kind === 'take' ? [[pick.object, pick] as const] : [])));
    const sums = objects.map((object): LkSum => {
      const part = text?.parts.find((one) => one.object === object);
      return {
        object, taken: picks.has(object), because: picks.get(object)?.because,
        bytes: [...object.sections.values()].reduce((sum, one) => sum + one.size, 0),
        executed: part && run ? run.steps.filter((step) => step.address >= part.address && step.address < part.address + part.size).length : 0,
      };
    });
    const dead = run?.end.kind === 'signal';
    const lastStep = run?.steps.at(-1);
    add('sum', run
      ? sentences([endText(run.end, run), T('下面的表列出每个文件占多少字节、执行了多少条指令。')])
      : T('链接没有成功，没有可执行文件，也就没有东西可以执行。'), {
      failed: !run || dead, stack: !!run,
      ...(run ? { run: { from: run.steps.length, to: run.steps.length } } : {}),
      spans: dead && lastStep ? spanAt(linked, run.end.kind === 'signal' && run.end.why !== 'execute' ? lastStep.next : lastStep.address) : [],
    });
    if (frames.length > LK_LIMITS.frames) fail({ start: 0, end: 1 }, T('要演示的步骤太多，最多 {#0} 步。请把程序写短一些。', LK_LIMITS.frames));
    return { ok: true, analysis: { source, input, objects, linked, run, sums, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}

/** The line of the program at an address. */
function spanAt(linked: Linked, address: number): Span[] {
  for (const { object, address: start } of linked.sections.find((one) => one.name === '.text')?.parts ?? []) {
    const found = object.pieces.find((piece) => piece.section === '.text' && piece.bytes.length > 0 && start + piece.offset === address);
    if (found) return [found.statement];
  }
  return [];
}

/* ------------------------------------------------------ what the page shows */

export interface CodeRow { readonly piece: AsmPiece; readonly address: number; readonly text: string; readonly bytes: readonly { readonly value: number; readonly open: boolean; readonly filled: boolean }[]; readonly done: boolean; readonly now: boolean }
/** One file as a table of bytes: offsets while it is assembled, addresses as soon as the linker has given them. */
export function codeOf(analysis: LkAnalysis, object: AsmObject, frame: LkFrame): { section: SectionName; rows: CodeRow[] }[] {
  const { linked, source } = analysis;
  const own = frame.object === object;
  const patched = new Map(linked.patches.slice(0, frame.patches).filter((one) => one.object === object).map((one) => [one.reloc, one]));
  const spans = new Set(frame.spans);
  return SECTIONS.flatMap((section) => {
    const base = frame.sections ? linked.sections.find((one) => one.name === section)?.parts.find((one) => one.object === object)?.address ?? 0 : 0;
    const rows = object.pieces.flatMap((piece, index): CodeRow[] => {
      if (piece.section !== section) return [];
      const bytes = Array.from(piece.bytes, (value) => ({ value, open: false, filled: false }));
      for (const reloc of piece.relocs) {
        const patch = patched.get(reloc);
        const at = reloc.offset - piece.offset;
        const size = reloc.type.endsWith('64') ? 8 : 4;
        for (let k = 0; k < size; k++) bytes[at + k] = { value: patch ? Number((BigInt.asUintN(64, patch.value) >> BigInt(8 * k)) & 0xffn) : 0, open: !patch, filled: !!patch };
      }
      const done = !own || frame.pieces === undefined || index < frame.pieces;
      return [{ piece, address: base + piece.offset, text: cut(source, piece.statement), bytes, done, now: spans.has(piece.statement) }];
    });
    return rows.length ? [{ section, rows }] : [];
  });
}

export interface StackSlot { readonly address: number; readonly value: bigint; readonly what: StackRow['what'] | 'return' | 'data'; readonly text?: string; readonly below: boolean }
/** The stack after a number of instructions, from %rsp upwards, and what this step has written below it. */
export function stackAt(analysis: LkAnalysis, range: { from: number; to: number }): { pointer: number; slots: StackSlot[]; hidden: number } {
  const run = analysis.run!;
  const registers = run.steps[range.to - 1]?.registers;
  const pointer = registers ? Number(registers[4]) : run.start.pointer;
  const bytes = new Map<number, number>();
  const kinds = new Map<number, 'return' | 'data'>();
  const fresh = new Set<number>();
  run.steps.slice(0, range.to).forEach((step, index) => {
    if (!step.stored || step.stored.address < run.start.pointer - 65536) return;
    const { address, size, value } = step.stored;
    for (let k = 0; k < size; k++) bytes.set(address + k, Number((value >> BigInt(8 * k)) & 0xffn));
    const slot = address - (address % 8);
    kinds.set(slot, step.flow === 'call' ? 'return' : 'data');
    if (index >= range.from) fresh.add(slot);
  });
  const slots: StackSlot[] = [...kinds].filter(([address]) => address < run.start.pointer && (address >= pointer || fresh.has(address))).map(([address, what]) => {
    let value = 0n;
    for (let k = 8; k--;) value = (value << 8n) | BigInt(bytes.get(address + k) ?? 0);
    return { address, value, what, below: address < pointer };
  });
  slots.sort((a, b) => a.address - b.address);
  const shown = slots.slice(0, 12);
  return { pointer, slots: [...shown, ...run.start.rows.map((row) => ({ ...row, below: row.address < pointer }))], hidden: slots.length - shown.length };
}
/** The name of the function an address belongs to. */
export function functionAt(analysis: LkAnalysis, address: number): string | undefined {
  const text = analysis.linked.sections.find((one) => one.name === '.text');
  if (!text || address < text.address || address >= text.address + text.size) return undefined;
  return placesOf(analysis.linked).filter((one) => one.address <= address).at(-1)?.name;
}
/** The file an executed instruction comes from. */
export function objectAt(analysis: LkAnalysis, address: number): AsmObject | undefined {
  return analysis.linked.sections.find((one) => one.name === '.text')?.parts.find((one) => address >= one.address && address < one.address + one.size)?.object;
}
