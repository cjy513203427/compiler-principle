/** Exact reasoning about 64-bit words for lab 92: sums of products modulo 2^64, and bits as binary decision diagrams. */
export const WIDTH = 64;
export const SIZE = 1n << 64n;
export const wrap = (value: bigint) => BigInt.asUintN(64, value);
export const signed = (value: bigint) => BigInt.asIntN(64, value);
export const BITS_LIMITS = { nodes: 250_000, all: 600_000, words: 60 };

/** The question needs more nodes than this page wants to spend. */
export class TooLarge extends Error {}

/** A yes-or-no function of single bits. 0 is never, 1 is always. The same function is always the same number. */
export type Bit = number;
export type Word = Bit[];

const STRIDE = 1 << 20;
export class Diagrams {
  private level = [Infinity, Infinity];
  private low = [0, 1];
  private high = [0, 1];
  private unique: Map<number, number>[] = [];
  private ands = new Map<number, number>();
  private xors = new Map<number, number>();
  constructor(private limit = BITS_LIMITS.nodes) {}
  get size() { return this.level.length - 2; }
  private node(level: number, low: Bit, high: Bit): Bit {
    if (low === high) return low;
    const table = (this.unique[level] ??= new Map<number, number>());
    const key = low * STRIDE + high;
    const old = table.get(key);
    if (old !== undefined) return old;
    if (this.level.length > this.limit) throw new TooLarge();
    this.level.push(level); this.low.push(low); this.high.push(high);
    table.set(key, this.level.length - 1);
    return this.level.length - 1;
  }
  variable(level: number): Bit { return this.node(level, 0, 1); }
  and(left: Bit, right: Bit): Bit {
    if (left > right) return this.and(right, left);
    if (left === 0) return 0;
    if (left === 1 || left === right) return right;
    const key = left * STRIDE + right;
    const old = this.ands.get(key);
    if (old !== undefined) return old;
    const level = Math.min(this.level[left]!, this.level[right]!);
    const [l0, l1] = this.level[left] === level ? [this.low[left]!, this.high[left]!] : [left, left];
    const [r0, r1] = this.level[right] === level ? [this.low[right]!, this.high[right]!] : [right, right];
    const result = this.node(level, this.and(l0, r0), this.and(l1, r1));
    this.ands.set(key, result);
    return result;
  }
  xor(left: Bit, right: Bit): Bit {
    if (left > right) return this.xor(right, left);
    if (left === right) return 0;
    if (left === 0) return right;
    const key = left * STRIDE + right;
    const old = this.xors.get(key);
    if (old !== undefined) return old;
    const level = Math.min(this.level[left]!, this.level[right]!);
    const [l0, l1] = this.level[left] === level ? [this.low[left]!, this.high[left]!] : [left, left];
    const [r0, r1] = this.level[right] === level ? [this.low[right]!, this.high[right]!] : [right, right];
    const result = this.node(level, this.xor(l0, r0), this.xor(l1, r1));
    this.xors.set(key, result);
    return result;
  }
  not(one: Bit): Bit { return this.xor(one, 1); }
  or(left: Bit, right: Bit): Bit { return this.not(this.and(this.not(left), this.not(right))); }
  choose(when: Bit, yes: Bit, no: Bit): Bit { return this.xor(no, this.and(when, this.xor(yes, no))); }
  /** Bits that make it true. Levels that are left out don't matter. */
  model(one: Bit): Map<number, boolean> | undefined {
    if (one === 0) return undefined;
    const found = new Map<number, boolean>();
    for (let at = one; at !== 1;) { const up = this.low[at] === 0; found.set(this.level[at]!, up); at = up ? this.high[at]! : this.low[at]!; }
    return found;
  }

  levels(one: Bit): Set<number> {
    const found = new Set<number>();
    const seen = new Set<Bit>([0, 1]);
    const open = [one];
    while (open.length) { const at = open.pop()!; if (seen.has(at)) continue; seen.add(at); found.add(this.level[at]!); open.push(this.low[at]!, this.high[at]!); }
    return found;
  }
  /** Its value where bits that the model leaves out are 0. */
  under(one: Bit, model: Map<number, boolean>): boolean {
    let at = one;
    while (at > 1) at = model.get(this.level[at]!) ? this.high[at]! : this.low[at]!;
    return at === 1;
  }

  /* ------------------------------------------------------------------ words, the lowest bit first */
  number(value: bigint): Word { return Array.from({ length: WIDTH }, (_, at) => Number((wrap(value) >> BigInt(at)) & 1n)); }
  each(left: Word, right: Word, by: (a: Bit, b: Bit) => Bit): Word { return left.map((one, at) => by(one, right[at]!)); }
  add(left: Word, right: Word, carry: Bit = 0): Word {
    return left.map((one, at) => {
      const other = right[at]!;
      const both = this.xor(one, other);
      const sum = this.xor(both, carry);
      carry = this.or(this.and(one, other), this.and(both, carry));
      return sum;
    });
  }
  negate(one: Word): Word { return this.add(one.map((bit) => this.not(bit)), this.number(0n), 1); }
  pick(when: Bit, yes: Word, no: Word): Word { return this.each(yes, no, (a, b) => this.choose(when, a, b)); }
  isZero(one: Word): Bit { return this.not([...one].reverse().reduce((sum, bit) => this.or(sum, bit), 0)); }
  equal(left: Word, right: Word): Bit { return this.isZero(this.each(left, right, (a, b) => this.xor(a, b))); }
  /** With signs. */
  less(left: Word, right: Word): Bit {
    let less: Bit = 0;
    left.forEach((one, at) => {
      const other = right[at]!;
      const [small, large] = at === WIDTH - 1 ? [other, one] : [one, other];
      less = this.choose(this.xor(one, other), this.and(this.not(small), large), less);
    });
    return less;
  }
  shift(one: Word, by: number, fill: Bit = 0): Word { return one.map((_, at) => (at + by < 0 ? 0 : at + by < WIDTH ? one[at + by]! : fill)); }
  /** Shifts by the lowest six bits of a word. */
  shiftBy(one: Word, count: Word, step: 1 | -1, fill: Bit = 0): Word {
    return [32, 16, 8, 4, 2, 1].reduce((word, size) => this.pick(count[Math.log2(size)]!, this.shift(word, step * size, fill), word), one);
  }
  /** Divides by a fixed number other than 0, rounding towards 0. */
  divide(one: Word, by: bigint): Word {
    const sign = one[WIDTH - 1]!;
    const size = signed(by) < 0n ? -signed(by) : signed(by);
    const divisor = this.number(size).map((bit) => this.not(bit));
    const top = this.pick(sign, this.negate(one), one);
    let rest = this.number(0n);
    const result: Word = Array<Bit>(WIDTH).fill(0);
    for (let at = WIDTH - 1; at >= 0; at--) {
      // The rest stays below the divisor, so one more bit always fits.
      const over = rest[WIDTH - 1]!;
      rest = [top[at]!, ...rest.slice(0, WIDTH - 1)];
      let carry: Bit = 1;
      const less = rest.map((bit, index) => { const other = divisor[index]!; const both = this.xor(bit, other); const sum = this.xor(both, carry); carry = this.or(this.and(bit, other), this.and(both, carry)); return sum; });
      const fits = this.or(over, carry);
      result[at] = fits;
      rest = this.pick(fits, less, rest);
    }
    return this.pick(signed(by) < 0n ? this.not(sign) : sign, this.negate(result), result);
  }
}

/** A sum of products of unknown words, modulo 2^64: from names joined with `*` to how many times. */
export type Sum = ReadonlyMap<string, bigint>;
type Unknown = {
  label: string; word?: Word;
  /** Stands for a product or a quotient, so its bits say less than there is to know. */
  loose: boolean;
  /** Any number at all, not something worked out from others. */
  free?: boolean;
};
const LABEL = 90;

export class Words {
  readonly bits: Diagrams;
  constructor(limit?: number) { this.bits = new Diagrams(limit); }
  /** What is known besides, for every quotient of two unknowns. */
  given: Bit = 1;
  /** Levels of bits that stand for a product or quotient of unknowns. */
  private guessed = new Set<number>();
  private unknowns = new Map<string, Unknown>();
  private words = new Map<string, Word>();
  private sums = new Map<string, Sum>();
  private count = 0;

  private level() { if (this.count >= BITS_LIMITS.words) throw new TooLarge(); return this.count++; }
  /** The bits of all words take turns, which keeps the diagrams of sums small. */
  private fresh(loose: boolean): Word { const index = this.level(); if (loose) this.guessed.add(index); return Array.from({ length: WIDTH }, (_, at) => this.bits.variable(1000 + at * BITS_LIMITS.words + index)); }
  flag(): { bit: Bit; level: number } { const level = this.level(); return { bit: this.bits.variable(level), level }; }

  constant(value: bigint): Sum { return wrap(value) ? new Map([['', wrap(value)]]) : new Map(); }
  constantOf(sum: Sum): bigint | undefined { return sum.size === 0 ? 0n : sum.size === 1 ? sum.get('') : undefined; }
  key(sum: Sum): string { return [...sum].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, times]) => `${times}.${name}`).join('+'); }
  /** Its bits are made when somebody asks for them. */
  unknown(label: string): Sum { const name = `v${this.unknowns.size}`; this.unknowns.set(name, { label, loose: false, free: true }); return new Map([[name, 1n]]); }
  plus(left: Sum, right: Sum, times = 1n): Sum {
    const sum = new Map(left);
    for (const [name, value] of right) { const total = wrap((sum.get(name) ?? 0n) + value * times); if (total) sum.set(name, total); else sum.delete(name); }
    return sum;
  }
  times(left: Sum, right: Sum): Sum {
    let sum: Sum = new Map();
    for (const [a, x] of left) for (const [b, y] of right) sum = this.plus(sum, new Map([[[...a.split('*'), ...b.split('*')].filter(Boolean).sort().join('*'), 1n]]), x * y);
    return sum;
  }
  negate(one: Sum): Sum { return this.plus(new Map(), one, -1n); }
  not(one: Sum): Sum { return this.plus(this.constant(-1n), one, -1n); }

  /** The bits of a sum, or only the lowest of them. */
  word(sum: Sum, count = WIDTH): Word {
    const key = this.key(sum);
    const old = this.words.get(key);
    if (old) return old.slice(0, count);
    let word = this.bits.number(sum.get('') ?? 0n).slice(0, count);
    for (const [name, times] of sum) {
      if (!name) continue;
      let one = this.unknowns.get(name);
      if (!one) this.unknowns.set(name, (one = { label: name.split('*').map((part) => this.unknowns.get(part)!.label).join(' * '), loose: true }));
      one.word ??= this.fresh(one.loose);
      // The shorter of the number and its negative has fewer ones to add up.
      const back = signed(times) < 0n;
      const size = back ? wrap(-times) : times;
      const lowest = one.word.slice(0, count);
      let product = this.bits.number(0n).slice(0, count);
      for (let at = 0; at < count; at++) if ((size >> BigInt(at)) & 1n) product = this.bits.add(product, this.bits.shift(lowest, -at));
      word = this.bits.add(word, back ? this.bits.negate(product) : product);
    }
    if (count < WIDTH) return word;
    this.words.set(key, word);
    const same = word.join();
    if (!this.sums.has(same)) this.sums.set(same, sum);
    return word;
  }
  /** The sum for some bits: one that has the same bits, or a new unknown. */
  sum(word: Word, label: string): Sum {
    if (word.every((bit) => bit < 2)) return this.constant(word.reduce((value, bit, at) => value + (BigInt(bit) << BigInt(at)), 0n));
    const same = word.join();
    const old = this.sums.get(same);
    if (old) return old;
    const name = `v${this.unknowns.size}`;
    this.unknowns.set(name, { label: label.length > LABEL ? `${label.slice(0, LABEL)}…` : label, word, loose: false });
    const sum: Sum = new Map([[name, 1n]]);
    this.sums.set(same, sum);
    this.words.set(this.key(sum), word);
    return sum;
  }
  combine(op: 'and' | 'or' | 'xor', left: Sum, right: Sum): Sum {
    const [a, b] = [this.word(left), this.word(right)];
    const sign = { and: '&', or: '|', xor: '^' }[op];
    return this.sum(this.bits.each(a, b, (x, y) => this.bits[op](x, y)), `(${this.show(left)} ${sign} ${this.show(right)})`);
  }
  truth(bit: Bit, label: string): Sum { return this.sum([bit, ...Array<Bit>(WIDTH - 1).fill(0)], label); }
  private quotients = new Map<string, Sum>();
  /** Rounds towards 0. The smallest number by -1 stays what it is; by 0 the result is unknown. */
  divide(left: Sum, right: Sum): Sum {
    const [x, y] = [this.constantOf(left), this.constantOf(right)];
    const label = `(${this.show(left)} / ${this.show(right)})`;
    if (y) return x !== undefined ? this.constant(signed(x) / signed(y)) : this.sum(this.bits.divide(this.word(left), y), label);
    const key = `${this.key(left)}/${this.key(right)}`;
    const old = this.quotients.get(key);
    if (old) return old;
    const name = `v${this.unknowns.size}`;
    const word = this.fresh(true);
    this.unknowns.set(name, { label, word, loose: true });
    const sum: Sum = new Map([[name, 1n]]);
    this.quotients.set(key, sum);
    this.sums.set(word.join(), sum);
    // By 1 and by -1 it is no secret.
    const by = this.word(right);
    for (const one of [1n, -1n]) this.given = this.bits.and(this.given, this.bits.or(this.bits.not(this.bits.equal(by, this.bits.number(one))), this.bits.equal(word, this.word(one === 1n ? left : this.negate(left)))));
    return sum;
  }
  /** Is there a way to make them differ while `when` holds? */
  differ(left: Sum, right: Sum, when: Bit): Bit {
    if (this.key(left) === this.key(right)) return 0;
    // Plain numbers are easier to compare after taking one side from the other. Mostly the lowest bits already tell.
    const plain = [...left.keys(), ...right.keys()].every((name) => !name || (this.unknowns.get(name)?.free ?? name.includes('*')));
    const zero = this.bits.number(0n);
    for (const count of plain ? [2, 8, WIDTH] : [WIDTH]) {
      const [a, b] = plain ? [this.word(this.plus(left, right, -1n), count), zero] : [this.word(left), this.word(right)];
      for (let at = 0; at < count; at++) { const found = this.possible(this.bits.and(when, this.bits.xor(a[at]!, b[at]!))); if (found) return found; }
    }
    return 0;
  }
  /** Leaves out what quotients can't be, where they matter. */
  possible(one: Bit): Bit { return this.guesses(one) ? this.bits.and(one, this.given) : one; }
  /** Do the bits of a product or quotient of unknowns matter here? Then a model may speak of numbers that don't exist. */
  guesses(one: Bit): boolean { return [...this.bits.levels(one)].some((level) => level >= 1000 && this.guessed.has((level - 1000) % BITS_LIMITS.words)); }
  /** Unknowns that have a say in whether this holds. */
  matter(one: Bit): { label: string; sum: Sum }[] {
    const levels = this.bits.levels(one);
    return [...this.unknowns].filter(([, { free, word }]) => free && word?.some((bit) => [...this.bits.levels(bit)].some((level) => levels.has(level)))).map(([name, { label }]) => ({ label, sum: new Map([[name, 1n]]) }));
  }
  /** The same proof that something can go wrong, with simpler numbers where they do as well. */
  simplify(found: Bit, model: Map<number, boolean>, simple: bigint[]): Map<number, boolean> {
    let best = model;
    for (const { free, word } of this.unknowns.values()) {
      if (!free || !word) continue;
      const levels = word.map((bit) => [...this.bits.levels(bit)][0]!);
      for (const value of simple) {
        const other = new Map(best);
        levels.forEach((level, at) => other.set(level, ((wrap(value) >> BigInt(at)) & 1n) === 1n));
        if (this.bits.under(found, other)) { best = other; break; }
      }
    }
    return best;
  }
  /** The number that a model gives to a sum of plain unknowns. */
  value(sum: Sum, model: Map<number, boolean>): bigint {
    const word = this.word(sum);
    return word.reduce((value, bit, at) => value + (this.holds(bit, model) ? 1n << BigInt(at) : 0n), 0n);
  }
  holds(bit: Bit, model: Map<number, boolean>): boolean { return this.bits.under(bit, model); }

  /** Like `show`, without parentheses around the whole. */
  display(sum: Sum): string {
    const text = this.show(sum);
    let depth = 0;
    const end = [...text].findIndex((letter) => { depth += Number(letter === '(') - Number(letter === ')'); return !depth; });
    return text.startsWith('(') && end === [...text].length - 1 ? text.slice(1, -1) : text;
  }
  show(sum: Sum): string {
    const parts = [...sum].filter(([name]) => name).map(([name, times]) => ({ label: this.unknowns.get(name)?.label ?? name.split('*').map((part) => this.unknowns.get(part)!.label).join(' * '), times: signed(times) }));
    const rest = signed(sum.get('') ?? 0n);
    if (!parts.length) return String(rest);
    if (parts.length === 1 && parts[0]!.times === -1n && rest === -1n) return `~${parts[0]!.label}`;
    parts.sort((a, b) => Number(a.times < 0n) - Number(b.times < 0n));
    const text = parts.map(({ label, times }, at) => { const size = times < 0n ? -times : times; const one = size === 1n ? label : `${label} * ${size}`; return at ? `${times < 0n ? '-' : '+'} ${one}` : `${times < 0n ? '-' : ''}${one}`; }).join(' ');
    return rest ? `${text} ${rest < 0n ? '-' : '+'} ${rest < 0n ? -rest : rest}` : text;
  }
}
