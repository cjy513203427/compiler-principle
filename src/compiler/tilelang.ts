import { T } from '../i18n';

/**
 * The input of lab 86: a table of instructions, each with a cost and the small tree it covers, and one statement to
 * translate. A pattern is written like an expression whose holes are called `reg`:
 *
 *   Lea 4: reg <- reg + 4 * reg
 *   Store 4: *reg = reg
 *   %%
 *   a[i] = b
 */

export type TiOp = '+' | '-' | '*' | 'load' | 'store' | 'set' | 'const' | 'mem' | 'reg';
/** A node of the statement or of a pattern. In a pattern `const` without a value stands for any constant. */
export type TiNode = { id: number; op: TiOp; children: TiNode[]; value?: number; name?: string };
export type TiRule = {
  index: number;
  name: string;
  cost: number;
  pattern: TiNode;
  /** `reg` if the result is in a register, otherwise the pattern is a whole statement. */
  result: 'reg' | 'statement';
  /** Number of nodes covered; the holes do not count. */
  size: number;
};
export type TiIssue = { message: string; start: number; end: number };
export type TiProgram = { rules: TiRule[]; root: TiNode; nodes: TiNode[] };

export const TI_LIMITS = { source: 2000, rules: 24, nodes: 40, cost: 99, constant: 65535 };

class Refusal extends Error {
  constructor(public issue: TiIssue) { super(issue.message); }
}
type Token = { text: string; start: number; end: number; kind: 'name' | 'number' | 'sign' | 'end' };

function tokenize(text: string, offset: number): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) { at += space[0].length; continue; }
    const found = /^(?:[A-Za-z_]\w*|\d+|<-|[-+*()[\]=:;])/.exec(rest);
    const start = offset + at;
    if (!found) throw new Refusal({ message: T('这里不认得 {#0}。', String.fromCodePoint(rest.codePointAt(0)!)), start, end: start + 1 });
    const [word] = found;
    tokens.push({ text: word, start, end: start + word.length, kind: /^\d/.test(word) ? 'number' : /^\w/.test(word) ? 'name' : 'sign' });
    at += word.length;
  }
  tokens.push({ text: '', start: offset + text.length, end: offset + text.length, kind: 'end' });
  return tokens;
}

/** Reads one line: a row of the table or the statement. */
class Reader {
  private at = 0;
  private ids = 0;
  constructor(private tokens: Token[], private pattern: boolean) {}
  get next() { return this.tokens[this.at]!; }
  is(text: string) { return this.next.kind !== 'end' && this.next.text === text; }
  take() { return this.tokens[this.at++]!; }
  fail(message: string, token = this.next): never { throw new Refusal({ message, start: token.start, end: Math.max(token.end, token.start + 1) }); }
  expect(text: string) {
    if (!this.is(text)) this.fail(this.next.kind === 'end' ? T('这一行没有写完，还缺 {#0}。', text) : T('这里要写 {#0}，现在是 {#1}。', text, this.next.text));
    return this.take();
  }
  node(op: TiOp, children: TiNode[] = [], more: Partial<TiNode> = {}): TiNode { return { id: this.ids++, op, children, ...more }; }
  number(limit: number, message: string) {
    const token = this.take();
    if (!/^(?:0|[1-9]\d*)$/.test(token.text) || Number(token.text) > limit) this.fail(message, token);
    return Number(token.text);
  }

  sum(): TiNode {
    let left = this.product();
    while (this.is('+') || this.is('-')) { const op = this.take().text as '+' | '-'; left = this.node(op, [left, this.product()]); }
    return left;
  }
  private product(): TiNode {
    let left = this.unary();
    while (this.is('*')) { this.take(); left = this.node('*', [left, this.unary()]); }
    return left;
  }
  private unary(): TiNode {
    if (!this.is('*')) return this.atom();
    this.take();
    return this.node('load', [this.unary()]);
  }
  private atom(): TiNode {
    const token = this.next;
    if (token.kind === 'number') return this.node('const', [], { value: this.number(TI_LIMITS.constant, T('常数要写成 0 到 {#0} 的整数。', TI_LIMITS.constant)) });
    if (this.is('(')) { this.take(); const inner = this.sum(); this.expect(')'); return inner; }
    if (token.kind !== 'name') this.fail(token.kind === 'end' ? T('这一行没有写完。') : T('这里要写一个数、一个名字或左括号，现在是 {#0}。', token.text));
    this.take();
    if (this.pattern) {
      if (token.text !== 'reg' && token.text !== 'mem' && token.text !== 'const') this.fail(T('模式里的名字只能是 reg、mem 和 const，这里是 {#0}。', token.text), token);
      return this.node(token.text);
    }
    if (['reg', 'mem', 'const'].includes(token.text)) this.fail(T('{#0} 只用在指令表里，不能当变量的名字。', token.text), token);
    const variable = this.node('mem', [], { name: token.text });
    if (!this.is('[')) return variable;
    // a[i] is *(a + 4 * i): an int takes four bytes.
    this.take();
    const address = this.node('+', [variable, this.node('*', [this.node('const', [], { value: 4 }), this.sum()])]);
    this.expect(']');
    return this.node('load', [address]);
  }
  /** `*address = value` or `variable = value`. */
  statement(): TiNode {
    const first = this.next;
    const target = this.unary();
    if (target.op !== 'load' && target.op !== 'mem') this.fail(T('等号左边要写一个变量，或者用 * 指明一个地址。'), first);
    this.expect('=');
    const value = this.sum();
    return target.op === 'load' ? this.node('store', [target.children[0]!, value]) : this.node('set', [value], { name: target.name });
  }
  finish() { if (this.next.kind !== 'end') this.fail(T('这里多写了 {#0}。', this.next.text)); }
}

/** All nodes, children first. */
export const postorder = (node: TiNode): TiNode[] => [...node.children.flatMap(postorder), node];

function readRule(line: string, offset: number, index: number): TiRule {
  const reader = new Reader(tokenize(line, offset), true);
  if (reader.next.kind !== 'name') reader.fail(T('这一行先写指令的名字，再写代价，例如 {#0}。', 'Add_Reg 1: reg <- reg + reg'));
  const { text: name } = reader.take();
  if (reader.next.kind !== 'number') reader.fail(T('指令的名字后面要写代价，一个 0 到 {#0} 的整数。', TI_LIMITS.cost));
  const cost = reader.number(TI_LIMITS.cost, T('代价要写成 0 到 {#0} 的整数。', TI_LIMITS.cost));
  reader.expect(':');
  const start = reader.next;
  const text = line.slice(start.start - offset);
  const result = /^reg\s*<-/.test(text) ? 'reg' as const : 'statement' as const;
  if (result === 'reg') { reader.take(); reader.take(); }
  const pattern = result === 'reg' ? reader.sum() : reader.statement();
  reader.finish();
  if (pattern.op === 'reg') reader.fail(T('箭头右边只有一个 reg，这条指令什么也没有做。'), start);
  const nodes = postorder(pattern);
  if (nodes.length > TI_LIMITS.nodes) reader.fail(T('这个模式太大，最多 {#0} 个节点。', TI_LIMITS.nodes), start);
  return { index, name, cost, pattern, result, size: nodes.filter(({ op }) => op !== 'reg').length };
}

export function readTiles(source: string): { ok: true; program: TiProgram } | { ok: false; issue: TiIssue } {
  const fail = (message: string, start: number, end = start + 1) => ({ ok: false as const, issue: { message, start, end } });
  if (source.length > TI_LIMITS.source) return fail(T('输入太长，最多 {#0} 个字符。', TI_LIMITS.source), TI_LIMITS.source, source.length);
  const rules: TiRule[] = [];
  let root: TiNode | undefined;
  let below = false;
  let offset = 0;
  try {
    for (const row of source.split('\n')) {
      const start = offset;
      offset += row.length + 1;
      const line = row.replace(/#.*$/, '').trimEnd();
      if (!line.trim()) continue;
      const from = start + line.length - line.trimStart().length;
      if (line.trim() === '%%') {
        if (below) return fail(T('只能有一行 %%：上面是指令表，下面是要翻译的语句。'), from, from + 2);
        if (!rules.length) return fail(T('指令表是空的，至少要写一条指令。'), from, from + 2);
        below = true;
        continue;
      }
      if (!below) {
        if (rules.length === TI_LIMITS.rules) return fail(T('指令太多，最多 {#0} 条。', TI_LIMITS.rules), from, start + line.length);
        rules.push(readRule(line, start, rules.length));
        continue;
      }
      if (root) return fail(T('这里只翻译一条语句，下面不能再写。'), from, start + line.length);
      const reader = new Reader(tokenize(line, start), false);
      root = reader.statement();
      if (reader.is(';')) reader.take();
      reader.finish();
      if (postorder(root).length > TI_LIMITS.nodes) return fail(T('语句的树太大，最多 {#0} 个节点。', TI_LIMITS.nodes), from, start + line.length);
    }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
  if (!below) return fail(T('指令表下面要有一行 %%，再写要翻译的语句。'), source.length);
  if (!root) return fail(T('%% 下面要写一条语句，例如 {#0}。', 'a[i] = b'), source.length);
  return { ok: true, program: { rules, root, nodes: postorder(root) } };
}

/** The text of a tree with as few parentheses as possible. */
export function nodeText(node: TiNode, level = 0): string {
  const wrap = (text: string, own: number) => (own < level ? `(${text})` : text);
  const [left, right] = node.children;
  switch (node.op) {
    case 'reg': return 'reg';
    case 'mem': return node.name ?? 'mem';
    case 'const': return node.value === undefined ? 'const' : String(node.value);
    case 'load': return `*${nodeText(left!, 3)}`;
    case '*': return wrap(`${nodeText(left!, 2)} * ${nodeText(right!, 3)}`, 2);
    case '+': case '-': return wrap(`${nodeText(left!, 1)} ${node.op} ${nodeText(right!, 2)}`, 1);
    case 'store': return `*${nodeText(left!, 3)} = ${nodeText(right!)}`;
    case 'set': return `${node.name ?? 'mem'} = ${nodeText(left!)}`;
  }
}
export const patternText = ({ result, pattern }: TiRule) => (result === 'reg' ? `reg <- ${nodeText(pattern)}` : nodeText(pattern));
