import { T } from '../i18n';
import { acAtom, type AcModule } from './actorcode';
import type { AcTerm } from './actors';

// How a letter of lab 70 travels to another machine: Erlang's external term format, byte by byte, as
// `term_to_binary(Term, [{minor_version, 2}])` writes it. The numbers inside an address (which process, which start of
// the machine) are made up here; everything else is what the real Erlang writes for a module called `lab`.

/** Some bytes and what they stand for. */
export interface AcPart { bytes: number[]; means: string }
export interface AcWire { size: number; parts: AcPart[] }

const MODULE = 'lab';
const four = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const two = (value: number) => [(value >>> 8) & 255, value & 255];
const letters = (name: string) => [...new TextEncoder().encode(name)];
const small = (term: AcTerm) => term.t === 'int' && term.v >= 0 && term.v < 256;

/** `home` says which machine an actor or a reference belongs to. */
export function acEncode(term: AcTerm, module: AcModule, home: (term: AcTerm) => string, name: (id: number) => string): AcWire {
  const parts: AcPart[] = [];
  const add = (means: string, ...bytes: number[]) => { parts.push({ bytes, means }); };
  const atom = (text: string) => { const bytes = letters(text); return [119, bytes.length, ...bytes]; };
  const integer = (value: number): number[] => {
    if (value >= 0 && value < 256) return [97, value];
    if (value >= -(2 ** 31) && value < 2 ** 31) return [98, ...four(value)];
    const digits: number[] = [];
    for (let rest = Math.abs(value); rest > 0; rest = Math.floor(rest / 256)) digits.push(rest % 256);
    return [110, digits.length, value < 0 ? 1 : 0, ...digits];
  };
  const pid = (id: number, node: string) => [88, ...atom(node), ...four(80 + id), ...four(0), ...four(1)];
  const write = (item: AcTerm) => {
    switch (item.t) {
      case 'int': add(T('整数 {#0}', item.v), ...integer(item.v)); return;
      case 'atom': add(T('原子 {#0}', acAtom(item.v)), ...atom(item.v)); return;
      case 'nil': add(T('空列表'), 106); return;
      case 'pid': add(T('{#0} 的地址：在哪台机器上、是第几个', name(item.id)), ...pid(item.id, home(item))); return;
      case 'ref': add(T('一个引用：在哪台机器上造的、是第几个'), 90, ...two(3), ...atom(home(item)), ...four(1), ...four(item.id), ...four(0), ...four(0)); return;
      case 'tuple': add(T('有 {#0} 项的元组', item.items.length), 104, item.items.length); item.items.forEach(write); return;
      case 'cons': {
        const items: AcTerm[] = [];
        let rest: AcTerm = item;
        for (; rest.t === 'cons'; rest = rest.tail) items.push(rest.head);
        if (rest.t === 'nil' && items.every(small)) { add(T('列表，{#0} 项都不超过 255，每项一个字节', items.length), 107, ...two(items.length), ...items.map((each) => (each as { v: number }).v)); return; }
        add(T('有 {#0} 项的列表', items.length), 108, ...four(items.length));
        items.forEach(write);
        write(rest);
        return;
      }
      case 'fun': {
        const lambdas = module.codes.filter((code) => code.parent);
        const index = lambdas.indexOf(module.codes[item.lambda]);
        // Tag, size, arity, 16 bytes to check the module, the number of the fun, how many values follow, and the module.
        const head = [0, ...Array.from({ length: 16 }, () => 0), ...four(index), ...four(item.free.length), ...atom(MODULE), ...integer(index), ...integer(2 ** 26), ...pid(0, home(item))];
        const before = parts.length;
        add(T('一个 fun：哪个模块的第几个，没有代码，后面是它带着的 {#0} 个值', item.free.length));
        item.free.forEach(write);
        const inside = parts.slice(before + 1).reduce((sum, part) => sum + part.bytes.length, 0);
        parts[before].bytes = [112, ...four(4 + head.length + inside), ...head];
      }
    }
  };
  add(T('版本号'), 131);
  write(term);
  return { size: parts.reduce((sum, part) => sum + part.bytes.length, 0), parts };
}
