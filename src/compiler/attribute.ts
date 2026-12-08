// Attribute grammars (原书第 04 讲“属性计算”): rules written next to the productions compute
// synthesized and inherited attributes on the parse tree. The tree comes from lab 12's SLR(1)
// parser. Three evaluation orders run on the same rules and are compared: the attribute dependency
// graph (topological order), one left-to-right depth-first pass, and evaluation while the LR parser
// reduces (syntax-directed translation). Pure functions only; AttributeView renders the result.

import { T } from '../i18n';
import {
  EPSILON,
  GrammarError,
  computeFirst,
  computeFollow,
  parseGrammarSpec,
  type GrammarIssue,
  type GrammarSpec,
  type SetMap,
} from './grammar';
import { buildItemSets, buildLrTable, parseLr, type LrParse } from './lr';
import { arithmetic } from './operations';

export const ATTRIBUTE_LIMITS = {
  rules: 60,
  rulesPerProduction: 8,
  attributesPerSymbol: 6,
  ruleLength: 160,
  depth: 24,
  instances: 600,
  text: 120,
  names: 24,
} as const;

export type AttributeOrder = 'graph' | 'dfs' | 'reduce';
export const ATTRIBUTE_ORDERS: readonly AttributeOrder[] = ['graph', 'dfs', 'reduce'];
export const DEFAULT_ATTRIBUTE_ORDER: AttributeOrder = 'graph';
export const normalizeAttributeOrder = (value?: string | null): AttributeOrder =>
  ATTRIBUTE_ORDERS.includes(value as AttributeOrder) ? (value as AttributeOrder) : DEFAULT_ATTRIBUTE_ORDER;

/** The lexeme every terminal carries; the book writes integer.str. */
export const LEXEME = 'str';
export const FUNCTIONS = { strToInt: 1, bind: 3, lookup: 2, has: 2 } as const;
type FunctionName = keyof typeof FUNCTIONS;

// ---------- values ----------

/** An environment maps names to values; bind returns a new one, so attributes never change. */
export interface AttrEnv {
  env: [string, AttrValue][];
}
export type AttrValue = number | boolean | string | AttrEnv;
const isEnv = (value: AttrValue): value is AttrEnv => typeof value === 'object';
export function valueText(value: AttrValue): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return `'${value}'`;
  return `{${value.env.map(([name, item]) => `${name}: ${valueText(item)}`).join(', ')}}`;
}
const sameValue = (a: AttrValue | undefined, b: AttrValue | undefined) =>
  a === undefined || b === undefined ? a === b : valueText(a) === valueText(b);

// ---------- rules ----------

export interface AttrRef {
  /** 0 is the left-hand side, 1… the symbols on the right, left to right. */
  occ: number;
  attr: string;
}
export type Expr =
  | { kind: 'int'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'env' }
  | { kind: 'ref'; ref: AttrRef }
  | { kind: 'unary'; op: '-' | '!'; operand: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'cond'; test: Expr; then: Expr; otherwise: Expr }
  | { kind: 'call'; name: FunctionName; args: Expr[] };

export interface AttrRule {
  id: number;
  production: number;
  target: AttrRef;
  /** syn: the left-hand side gets the value (synthesized); inh: a symbol on the right (inherited). */
  kind: 'syn' | 'inh';
  expr: Expr;
  /** Attributes the rule reads, each once, in reading order. */
  refs: AttrRef[];
  text: string;
  start: number;
  end: number;
}
export interface AttrProduction {
  id: number;
  lhs: string;
  rhs: string[];
  /** How rules name each occurrence: the book numbers a symbol that occurs twice, add1 → add2 + mul. */
  names: string[];
  rules: AttrRule[];
}
export const productionLabel = (p: { lhs: string; rhs: string[] }) =>
  `${p.lhs} → ${p.rhs.length ? p.rhs.join(' ') : EPSILON}`;

export function occurrenceNames(lhs: string, rhs: string[]) {
  const symbols = [lhs, ...rhs];
  const total = new Map<string, number>();
  for (const s of symbols) total.set(s, (total.get(s) ?? 0) + 1);
  const seen = new Map<string, number>();
  return symbols.map((s) => {
    const n = (seen.get(s) ?? 0) + 1;
    seen.set(s, n);
    return total.get(s)! > 1 ? `${s}${n}` : s;
  });
}

const fail = (message: string, start: number, end: number): never => {
  throw new GrammarError({ message, start, end });
};

interface RuleBlock {
  line: number;
  /** A line that holds only rules belongs to the production above it. */
  continuation: boolean;
  inner: string;
  innerStart: number;
}

/** Finds the [ … ] rule blocks above %% and blanks them out, so the grammar parser keeps every offset. */
function extractBlocks(source: string) {
  const chars = source.split('');
  const blocks: RuleBlock[] = [];
  let offset = 0;
  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineStart = offset;
    offset += line.length + 1;
    const trimmed = line.trim();
    if (trimmed === '%%') break;
    if (!trimmed || trimmed.startsWith('#')) continue;
    const open = line.indexOf('[');
    const close = line.lastIndexOf(']');
    if (open < 0) {
      if (close >= 0) fail(T('这一行有 ] 却没有 [：规则写在一对 [ ] 里。'), lineStart + close, lineStart + close + 1);
      continue;
    }
    if (close < open) fail(T('这一行有 [ 却没有配对的 ]：规则写在一对 [ ] 里。'), lineStart + open, lineStart + line.length);
    if (line.slice(close + 1).trim())
      fail(T('] 后面不能再写东西；一行只放一组规则。'), lineStart + close + 1, lineStart + line.length);
    const inner = line.slice(open + 1, close);
    if (/[[\]]/.test(inner))
      fail(T('一组规则里不能再出现 [ 或 ]；[ ] 只用来包住规则，不能当作终结符。'), lineStart + open, lineStart + close + 1);
    for (let i = lineStart + open; i <= lineStart + close; i++) chars[i] = ' ';
    blocks.push({ line: index, continuation: !line.slice(0, open).trim(), inner, innerStart: lineStart + open + 1 });
  }
  return { blanked: chars.join(''), blocks };
}

/** Production ids per line, numbered exactly as parseGrammarSpec numbers them. */
function productionsByLine(blanked: string) {
  const byLine = new Map<number, number[]>();
  let next = 0;
  const lines = blanked.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (trimmed === '%%') break;
    if (!trimmed || trimmed.startsWith('#')) continue;
    const body = trimmed.startsWith('|') ? trimmed.slice(1) : lines[index].slice(lines[index].indexOf('->') + 2);
    const ids = body.split('|').map(() => next++);
    byLine.set(index, ids);
  }
  return byLine;
}

/** Splits a rule block at ; outside quotes. */
function splitRules(inner: string, base: number) {
  const parts: { text: string; start: number; end: number }[] = [];
  let from = 0;
  let quoted = false;
  const push = (to: number) => {
    const raw = inner.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text) parts.push({ text, start: base + from + lead, end: base + from + lead + text.length });
  };
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "'" && (quoted || !/[A-Za-z0-9_']/.test(inner[i - 1] ?? ''))) quoted = !quoted;
    else if (inner[i] === ';' && !quoted) {
      push(i);
      from = i + 1;
    }
  }
  push(inner.length);
  return parts;
}

interface Tok {
  kind: 'num' | 'str' | 'name' | 'op' | 'end';
  text: string;
  start: number;
  end: number;
}
const OPERATORS = ['==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '<', '>', '!', '=', '?', ':', '.', '(', ')', ',', '{', '}'];

function tokenizeRule(text: string, base: number): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    const rest = text.slice(i);
    const name = /^[A-Za-z_][A-Za-z0-9_]*(?:'+[0-9]*)?/.exec(rest)?.[0];
    const digits = /^[0-9]+/.exec(rest)?.[0];
    let token: Tok | undefined;
    if (name) token = { kind: 'name', text: name, start: base + i, end: base + i + name.length };
    else if (digits) token = { kind: 'num', text: digits, start: base + i, end: base + i + digits.length };
    else if (text[i] === "'") {
      const close = text.indexOf("'", i + 1);
      if (close < 0) fail(T('字符串少了结尾的单引号。'), base + i, base + text.length);
      token = { kind: 'str', text: text.slice(i + 1, close), start: base + i, end: base + close + 1 };
    } else {
      const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
      if (!op) fail(T('规则里不认识「{#0}」。', text[i]), base + i, base + i + 1);
      token = { kind: 'op', text: op!, start: base + i, end: base + i + op!.length };
    }
    tokens.push(token!);
    i = token!.end - base;
  }
  tokens.push({ kind: 'end', text: '', start: base + text.length, end: base + text.length });
  return tokens;
}

function parseRule(
  production: AttrProduction,
  part: { text: string; start: number; end: number },
  id: number,
): AttrRule {
  if (part.text.length > ATTRIBUTE_LIMITS.ruleLength)
    fail(T('一条规则最多 {#0} 个字符。', ATTRIBUTE_LIMITS.ruleLength), part.start, part.end);
  const tokens = tokenizeRule(part.text, part.start);
  let at = 0;
  const peek = () => tokens[at];
  const next = () => tokens[at++];
  const shown = (tok: Tok) => (tok.kind === 'end' ? T('规则结尾') : T('「{#0}」', tok.kind === 'str' ? `'${tok.text}'` : tok.text));
  const expect = (text: string) => {
    const tok = next();
    if (tok.text !== text || tok.kind === 'str') fail(T('这里应该是 {#0}，却遇到{#1}。', text, shown(tok)), tok.start, tok.end);
  };
  const resolve = (tok: Tok): number => {
    const { names } = production;
    const exact = names.flatMap((n, k) => (n === tok.text ? [k] : []));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) fail(T('名字 {#0} 在这条产生式里有歧义。', tok.text), tok.start, tok.end);
    const symbols = [production.lhs, ...production.rhs];
    const count = symbols.filter((s) => s === tok.text).length;
    if (count > 1)
      fail(
        T('{#0} 在这条产生式里出现了 {#1} 次，要写成 {#2}（从左往右数，左边算第 1 个）。', tok.text, count,
          names.filter((_, k) => symbols[k] === tok.text).join(T('、'))),
        tok.start,
        tok.end,
      );
    const base = /^(.*?)\d+$/.exec(tok.text)?.[1];
    if (base && symbols.filter((s) => s === base).length === 1)
      fail(T('{#0} 在这条产生式里只出现一次，直接写 {#0}。', base), tok.start, tok.end);
    return fail(
      T('{#0} 不在这条产生式里。这里能用的名字：{#1}。', tok.text, [...new Set(names)].join(T('、'))),
      tok.start,
      tok.end,
    );
  };
  const reference = (nameTok: Tok): AttrRef => {
    const occ = resolve(nameTok);
    expect('.');
    const attr = next();
    if (attr.kind !== 'name' || /'/.test(attr.text))
      fail(T('{#0}. 后面要写属性名，比如 {#0}.value。', nameTok.text), attr.start, attr.end);
    return { occ, attr: attr.text };
  };
  let depth = 0;
  const enter = (tok: Tok) => {
    if (++depth > ATTRIBUTE_LIMITS.depth) fail(T('规则嵌套超过 {#0} 层。', ATTRIBUTE_LIMITS.depth), tok.start, tok.end);
  };
  const binary = (ops: string[], operand: () => Expr) => (): Expr => {
    let left = operand();
    while (peek().kind === 'op' && ops.includes(peek().text)) {
      const op = next().text;
      left = { kind: 'binary', op, left, right: operand() };
    }
    return left;
  };
  const primary = (): Expr => {
    const tok = next();
    if (tok.kind === 'num') {
      const value = Number(tok.text);
      if (!Number.isSafeInteger(value)) fail(T('整数超出安全整数范围。'), tok.start, tok.end);
      return { kind: 'int', value };
    }
    if (tok.kind === 'str') {
      if (tok.text.length > ATTRIBUTE_LIMITS.text)
        fail(T('字符串最多 {#0} 个字符。', ATTRIBUTE_LIMITS.text), tok.start, tok.end);
      return { kind: 'str', value: tok.text };
    }
    if (tok.kind === 'op' && tok.text === '(') {
      enter(tok);
      const inner = expression();
      depth--;
      expect(')');
      return inner;
    }
    if (tok.kind === 'op' && tok.text === '{') {
      expect('}');
      return { kind: 'env' };
    }
    if (tok.kind === 'name') {
      if (peek().text === '.' && peek().kind === 'op') return { kind: 'ref', ref: reference(tok) };
      if (peek().text === '(' && peek().kind === 'op') {
        if (!(tok.text in FUNCTIONS))
          fail(T('没有函数 {#0}。可以用 {#1}。', tok.text, Object.keys(FUNCTIONS).join(T('、'))), tok.start, tok.end);
        const name = tok.text as FunctionName;
        enter(next());
        const args: Expr[] = [];
        if (peek().text !== ')') {
          args.push(expression());
          while (peek().text === ',' && peek().kind === 'op') {
            next();
            args.push(expression());
          }
        }
        depth--;
        expect(')');
        if (args.length !== FUNCTIONS[name])
          fail(T('{#0} 需要 {#1} 个参数，这里给了 {#2} 个。', name, FUNCTIONS[name], args.length), tok.start, tokens[at - 1].end);
        return { kind: 'call', name, args };
      }
      if (tok.text === 'true' || tok.text === 'false') return { kind: 'bool', value: tok.text === 'true' };
      return fail(T('{#0} 后面要接 .属性名，比如 {#0}.value。', tok.text), tok.start, tok.end);
    }
    return fail(T('这里应该是一个值，却遇到{#0}。', shown(tok)), tok.start, tok.end);
  };
  const unary = (): Expr => {
    const tok = peek();
    if (tok.kind === 'op' && (tok.text === '-' || tok.text === '!')) {
      next();
      enter(tok);
      const operand = unary();
      depth--;
      return { kind: 'unary', op: tok.text as '-' | '!', operand };
    }
    return primary();
  };
  const product = binary(['*', '/'], unary);
  const sum = binary(['+', '-'], product);
  const relation = binary(['<', '<=', '>', '>='], sum);
  const equality = binary(['==', '!='], relation);
  const conjunction = binary(['&&'], equality);
  const disjunction = binary(['||'], conjunction);
  function expression(): Expr {
    const test = disjunction();
    if (peek().kind === 'op' && peek().text === '?') {
      enter(next());
      const then = expression();
      expect(':');
      const otherwise = expression();
      depth--;
      return { kind: 'cond', test, then, otherwise };
    }
    return test;
  }
  const first = next();
  if (first.kind !== 'name' || peek().text !== '.')
    fail(T('每条规则写成“符号.属性 = 表达式”，比如 add.value = mul.value。'), first.start, first.end);
  const target = reference(first);
  expect('=');
  const expr = expression();
  const last = next();
  if (last.kind !== 'end') fail(T('这里应该是规则结尾，却遇到{#0}。多条规则之间用 ; 分开。', shown(last)), last.start, last.end);
  const refs: AttrRef[] = [];
  const collect = (e: Expr) => {
    if (e.kind === 'ref') {
      if (!refs.some((r) => r.occ === e.ref.occ && r.attr === e.ref.attr)) refs.push(e.ref);
    } else if (e.kind === 'unary') collect(e.operand);
    else if (e.kind === 'binary') {
      collect(e.left);
      collect(e.right);
    } else if (e.kind === 'cond') {
      collect(e.test);
      collect(e.then);
      collect(e.otherwise);
    } else if (e.kind === 'call') e.args.forEach(collect);
  };
  collect(expr);
  return {
    id,
    production: production.id,
    target,
    kind: target.occ === 0 ? 'syn' : 'inh',
    expr,
    refs,
    text: part.text.replace(/\s+/g, ' '),
    start: part.start,
    end: part.end,
  };
}

export interface AttributeSpec {
  spec: GrammarSpec;
  productions: AttrProduction[];
  rules: AttrRule[];
  inputOffset: number;
}

/** Productions with [ rules ] above %%, the input below, in the grammar format of labs 11 and 12. */
export function parseAttributeSpec(source: string): AttributeSpec {
  const { blanked, blocks } = extractBlocks(source);
  const spec = parseGrammarSpec(blanked);
  const productions: AttrProduction[] = spec.grammar.productions.map((p) => ({
    id: p.id,
    lhs: p.lhs,
    rhs: p.rhs,
    names: occurrenceNames(p.lhs, p.rhs),
    rules: [],
  }));
  const byLine = productionsByLine(blanked);
  const rules: AttrRule[] = [];
  let last: number | undefined;
  const lines = [...byLine.keys(), ...blocks.map((b) => b.line)].sort((a, b) => a - b);
  for (const line of [...new Set(lines)]) {
    const ids = byLine.get(line);
    const block = blocks.find((b) => b.line === line);
    if (block) {
      const owner = block.continuation ? last : ids?.length === 1 ? ids[0] : undefined;
      if (block.continuation && owner === undefined)
        fail(T('只写规则的行要接在某条产生式下面。'), block.innerStart - 1, block.innerStart + block.inner.length + 1);
      if (!block.continuation && (ids?.length ?? 0) > 1)
        fail(
          T('带规则的产生式一行只写一个候选；其余候选另起一行，用 | 开头。'),
          block.innerStart - 1,
          block.innerStart + block.inner.length + 1,
        );
      const production = productions[owner!];
      for (const part of splitRules(block.inner, block.innerStart)) {
        if (production.rules.length >= ATTRIBUTE_LIMITS.rulesPerProduction)
          fail(T('一条产生式最多 {#0} 条规则。', ATTRIBUTE_LIMITS.rulesPerProduction), part.start, part.end);
        if (rules.length >= ATTRIBUTE_LIMITS.rules)
          fail(T('规则最多 {#0} 条。', ATTRIBUTE_LIMITS.rules), part.start, part.end);
        const rule = parseRule(production, part, rules.length);
        if (production.rules.some((r) => r.target.occ === rule.target.occ && r.target.attr === rule.target.attr))
          fail(T('这条产生式给 {#0}.{#1} 赋值了两次。', production.names[rule.target.occ], rule.target.attr), part.start, part.end);
        production.rules.push(rule);
        rules.push(rule);
      }
    }
    if (ids?.length) last = ids.at(-1);
  }
  return { spec, productions, rules, inputOffset: source.length - spec.inputText.length };
}

// ---------- static checks ----------

export type AttrKind = 'syn' | 'inh' | 'lex';
export interface AttrDeclaration {
  symbol: string;
  attr: string;
  kind: AttrKind;
}
export interface MissingRule {
  /** undefined: an inherited attribute of the start symbol, which has no parent to give it. */
  production?: number;
  occ: number;
  symbol: string;
  attr: string;
}
export type Relation = 'self' | 'child' | 'parent' | 'left' | 'right';
export interface Violation {
  rule: number;
  ref: AttrRef;
  relation: Relation;
}
export interface Classification {
  kind: 'S' | 'L' | 'general';
  violations: Violation[];
}

/** Where a value read by a rule comes from, seen from the attribute the rule computes. */
export function relationOf(rule: AttrRule, ref: AttrRef): Relation {
  if (rule.kind === 'syn') return ref.occ === 0 ? 'self' : 'child';
  if (ref.occ === 0) return 'parent';
  return ref.occ < rule.target.occ ? 'left' : ref.occ > rule.target.occ ? 'right' : 'self';
}

function declare(parsed: AttributeSpec) {
  const { productions, rules, spec } = parsed;
  const { nonterminals } = spec.grammar;
  const isTerminal = (s: string) => !nonterminals.includes(s);
  const declarations: AttrDeclaration[] = [];
  const find = (symbol: string, attr: string) => declarations.find((d) => d.symbol === symbol && d.attr === attr);
  for (const rule of rules) {
    const p = productions[rule.production];
    const symbol = [p.lhs, ...p.rhs][rule.target.occ];
    const name = p.names[rule.target.occ];
    if (isTerminal(symbol) && rule.target.attr === LEXEME)
      fail(T('{#0}.str 是词法分析给出的原文，不能再赋值。', name), rule.start, rule.end);
    const known = find(symbol, rule.target.attr);
    if (known && known.kind !== rule.kind)
      fail(
        T('{#0}.{#1} 既在产生式左边被赋值（综合属性），又在右边被赋值（继承属性）。同一个属性只能是其中一种。', symbol, rule.target.attr),
        rule.start,
        rule.end,
      );
    if (!known) {
      if (declarations.filter((d) => d.symbol === symbol).length >= ATTRIBUTE_LIMITS.attributesPerSymbol)
        fail(T('{#0} 的属性最多 {#1} 个。', symbol, ATTRIBUTE_LIMITS.attributesPerSymbol), rule.start, rule.end);
      declarations.push({ symbol, attr: rule.target.attr, kind: rule.kind });
    }
  }
  for (const rule of rules) {
    const p = productions[rule.production];
    for (const ref of rule.refs) {
      const symbol = [p.lhs, ...p.rhs][ref.occ];
      if (ref.attr === LEXEME && isTerminal(symbol)) continue;
      if (ref.attr === LEXEME)
        fail(T('只有终结符有 str（词法分析给出的原文）；{#0} 是非终结符。', p.names[ref.occ]), rule.start, rule.end);
      if (!find(symbol, ref.attr))
        fail(T('{#0} 没有属性 {#1}：没有哪条规则给它赋值。', p.names[ref.occ], ref.attr), rule.start, rule.end);
    }
  }
  const missing: MissingRule[] = [];
  const of = (symbol: string, kind: AttrKind) => declarations.filter((d) => d.symbol === symbol && d.kind === kind);
  for (const p of productions) {
    const has = (occ: number, attr: string) => p.rules.some((r) => r.target.occ === occ && r.target.attr === attr);
    for (const d of of(p.lhs, 'syn')) if (!has(0, d.attr)) missing.push({ production: p.id, occ: 0, symbol: p.lhs, attr: d.attr });
    p.rhs.forEach((symbol, k) => {
      for (const d of of(symbol, 'inh'))
        if (!has(k + 1, d.attr)) missing.push({ production: p.id, occ: k + 1, symbol, attr: d.attr });
    });
  }
  for (const d of of(spec.grammar.start, 'inh')) missing.push({ occ: 0, symbol: spec.grammar.start, attr: d.attr });
  // S-attributed: no inherited attributes. L-attributed (原书与龙书的定义): an inherited attribute of the
  // i-th symbol reads only inherited attributes of the left-hand side, anything of the symbols to its
  // left, and the inherited attributes and lexeme of the symbol itself.
  const violations: Violation[] = [];
  for (const rule of rules) {
    if (rule.kind !== 'inh') continue;
    const p = productions[rule.production];
    for (const ref of rule.refs) {
      const symbol = [p.lhs, ...p.rhs][ref.occ];
      const kind = find(symbol, ref.attr)?.kind ?? 'lex';
      const fine =
        (ref.occ === 0 && kind === 'inh') ||
        (ref.occ > 0 && ref.occ < rule.target.occ) ||
        (ref.occ === rule.target.occ && kind !== 'syn');
      if (!fine) violations.push({ rule: rule.id, ref, relation: relationOf(rule, ref) });
    }
  }
  const classification: Classification = {
    kind: declarations.every((d) => d.kind === 'syn') ? 'S' : violations.length ? 'general' : 'L',
    violations,
  };
  return { declarations, missing, classification };
}

// ---------- evaluating one rule ----------

class AttrError extends Error {}
const failEval = (message: string): never => {
  throw new AttrError(message);
};

function evaluate(expr: Expr, read: (ref: AttrRef) => AttrValue): AttrValue {
  switch (expr.kind) {
    case 'int':
    case 'str':
    case 'bool':
      return expr.value;
    case 'env':
      return { env: [] };
    case 'ref':
      return read(expr.ref);
    case 'unary': {
      const value = evaluate(expr.operand, read);
      if (expr.op === '!') {
        if (typeof value !== 'boolean') failEval(T('! 只能用在 true / false 上，收到的是 {#0}。', valueText(value)));
        return !value;
      }
      if (typeof value !== 'number') failEval(T('负号只能用在整数上，收到的是 {#0}。', valueText(value)));
      return arithmeticOrFail('-', 0, value as number);
    }
    case 'cond': {
      const test = evaluate(expr.test, read);
      if (typeof test !== 'boolean') failEval(T('? 前面的条件要是 true 或 false，收到的是 {#0}。', valueText(test)));
      return evaluate(test ? expr.then : expr.otherwise, read);
    }
    case 'binary': {
      const { op } = expr;
      if (op === '&&' || op === '||') {
        const left = evaluate(expr.left, read);
        if (typeof left !== 'boolean') failEval(T('{#0} 只能用在 true / false 上，收到的是 {#1}。', op, valueText(left)));
        if (op === '&&' ? !left : left) return left;
        const right = evaluate(expr.right, read);
        if (typeof right !== 'boolean') failEval(T('{#0} 只能用在 true / false 上，收到的是 {#1}。', op, valueText(right)));
        return right;
      }
      const left = evaluate(expr.left, read);
      const right = evaluate(expr.right, read);
      if (op === '==' || op === '!=') {
        if (isEnv(left) || isEnv(right)) failEval(T('== 和 != 不能比较符号表。'));
        return op === '==' ? left === right : left !== right;
      }
      if (op === '+' && typeof left === 'string' && typeof right === 'string') {
        const joined = left + right;
        if (joined.length > ATTRIBUTE_LIMITS.text) failEval(T('字符串超过 {#0} 个字符。', ATTRIBUTE_LIMITS.text));
        return joined;
      }
      if (typeof left !== 'number' || typeof right !== 'number')
        failEval(
          op === '+'
            ? T('+ 两边要么都是整数，要么都是字符串；收到的是 {#0} 和 {#1}。', valueText(left), valueText(right))
            : T('{#0} 两边都要是整数；收到的是 {#1} 和 {#2}。', op, valueText(left), valueText(right)),
        );
      const a = left as number;
      const b = right as number;
      if (op === '<') return a < b;
      if (op === '<=') return a <= b;
      if (op === '>') return a > b;
      if (op === '>=') return a >= b;
      return arithmeticOrFail(op, a, b);
    }
    case 'call': {
      const args = expr.args.map((arg) => evaluate(arg, read));
      if (expr.name === 'strToInt') {
        const [text] = args;
        if (typeof text !== 'string' || !/^-?[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text)))
          failEval(T('strToInt 只能把一串数字变成整数，收到的是 {#0}。', valueText(text)));
        return Number(text) === 0 ? 0 : Number(text);
      }
      const [env, name] = args;
      if (!isEnv(env)) failEval(T('{#0} 的第一个参数要是符号表，收到的是 {#1}。', expr.name, valueText(env)));
      if (typeof name !== 'string') failEval(T('{#0} 的第二个参数要是名字（字符串），收到的是 {#1}。', expr.name, valueText(name)));
      const table = (env as AttrEnv).env;
      const found = table.find(([key]) => key === name);
      if (expr.name === 'has') return !!found;
      if (expr.name === 'lookup') {
        if (!found) failEval(T('符号表里没有 {#0}：用到它之前没有声明。', name as string));
        return found![1];
      }
      const entry: [string, AttrValue] = [name as string, args[2]];
      const bound = found ? table.map((item) => (item[0] === name ? entry : item)) : [...table, entry];
      if (bound.length > ATTRIBUTE_LIMITS.names) failEval(T('符号表最多 {#0} 个名字。', ATTRIBUTE_LIMITS.names));
      return { env: bound };
    }
  }
}
function arithmeticOrFail(op: string, a: number, b: number) {
  try {
    return arithmetic(op, a, b);
  } catch (error) {
    return failEval((error as Error).message);
  }
}

// ---------- the parse tree and its attribute instances ----------

export interface AttrNode {
  id: number;
  symbol: string;
  children: number[];
  /** Terminals: the matched text. */
  text?: string;
  production?: number;
  parent?: number;
  /** Position among the parent's right-hand side, counted from 1. */
  occ?: number;
  terminal: boolean;
  eps: boolean;
  /** The input the node covers, e.g. mul「3 * 5」. */
  label: string;
  /** The LR step that shifted or reduced it into existence. */
  createdAt: number;
}
export interface AttrInstance {
  id: number;
  node: number;
  attr: string;
  kind: AttrKind;
  /** The rule that computes it here, if the grammar has one. */
  rule?: number;
  /** The node whose production holds that rule: the node itself (syn) or its parent (inh). */
  context?: number;
  deps: number[];
  label: string;
}

function buildTree(parsed: AttributeSpec, parse: LrParse) {
  const { spec } = parsed;
  const { nonterminals } = spec.grammar;
  const accept = parse.steps.at(-1)!;
  const root = accept.stack[1].node!;
  const nodes: AttrNode[] = parse.nodes.map((n) => ({
    id: n.id,
    symbol: n.symbol,
    children: [...n.children],
    text: n.text,
    terminal: n.symbol !== EPSILON && !nonterminals.includes(n.symbol),
    eps: n.symbol === EPSILON,
    label: '',
    createdAt: n.createdAt,
  }));
  // LR production k is the user's production k − 1 (0 is the augmented S′ → start).
  for (const step of parse.steps)
    if (step.kind === 'reduce') nodes[step.stack.at(-1)!.node!].production = step.production! - 1;
  const spans = new Map<number, string[]>();
  const order: number[] = [];
  const visit = (id: number): string[] => {
    const node = nodes[id];
    order.push(id);
    if (node.terminal) {
      spans.set(id, [node.text!]);
      return [node.text!];
    }
    if (node.eps) {
      spans.set(id, []);
      return [];
    }
    const words: string[] = [];
    node.children.forEach((child, k) => {
      nodes[child].parent = id;
      if (!nodes[child].eps) nodes[child].occ = k + 1;
      words.push(...visit(child));
    });
    spans.set(id, words);
    return words;
  };
  visit(root);
  for (const node of nodes) {
    const words = spans.get(node.id) ?? [];
    const span = words.join(' ');
    node.label = node.terminal
      ? node.text !== node.symbol
        ? T('{#0}「{#1}」', node.symbol, node.text!)
        : node.symbol
      : T('{#0}「{#1}」', node.symbol, words.length ? (span.length > 18 ? `${span.slice(0, 17)}…` : span) : EPSILON);
  }
  return { nodes, root, order };
}

function instantiate(parsed: AttributeSpec, declarations: AttrDeclaration[], nodes: AttrNode[], order: number[], end: number) {
  const { productions, rules, inputOffset } = parsed;
  const instances: AttrInstance[] = [];
  const index = new Map<string, number>();
  const add = (node: AttrNode, attr: string, kind: AttrKind) => {
    if (instances.length >= ATTRIBUTE_LIMITS.instances)
      throw new GrammarError({
        message: T('树上的属性超过 {#0} 个，请缩短输入或减少属性。', ATTRIBUTE_LIMITS.instances),
        start: inputOffset,
        end,
      });
    const instance: AttrInstance = { id: instances.length, node: node.id, attr, kind, deps: [], label: `${node.label}.${attr}` };
    if (kind === 'inh' && node.parent !== undefined) {
      const rule = productions[nodes[node.parent].production!].rules.find(
        (r) => r.target.occ === node.occ && r.target.attr === attr,
      );
      if (rule) {
        instance.rule = rule.id;
        instance.context = node.parent;
      }
    }
    if (kind === 'syn') {
      const rule = productions[node.production!].rules.find((r) => r.target.occ === 0 && r.target.attr === attr);
      if (rule) {
        instance.rule = rule.id;
        instance.context = node.id;
      }
    }
    index.set(`${node.id}.${attr}`, instance.id);
    instances.push(instance);
  };
  for (const id of order) {
    const node = nodes[id];
    if (node.eps) continue;
    if (node.terminal) add(node, LEXEME, 'lex');
    for (const kind of ['inh', 'syn'] as const)
      for (const d of declarations) if (d.symbol === node.symbol && d.kind === kind) add(node, d.attr, kind);
  }
  for (const instance of instances) {
    if (instance.rule === undefined) continue;
    const context = nodes[instance.context!];
    instance.deps = rules[instance.rule].refs.map((ref) => {
      const node = ref.occ === 0 ? context.id : context.children[ref.occ - 1];
      return index.get(`${node}.${ref.attr}`)!;
    });
  }
  return instances;
}

// ---------- three evaluation orders ----------

/** Sentences one after another: Chinese runs them together, English and German put a space between. */
function sentences(parts: string[]) {
  const kept = parts.filter(Boolean);
  return kept.length ? kept.reduce((all, part) => T('{#0}{#1}', all, part)) : '';
}

export type RecordOutcome = 'value' | 'error' | 'waiting' | 'norule';
export interface AttrRecord {
  instance: number;
  outcome: RecordOutcome;
  value?: AttrValue;
  error?: string;
  /** For waiting: the inputs that had no value yet. */
  waiting?: number[];
  /** dfs: computed on the way into a child (inherited) or on the way out of a node (synthesized). */
  phase?: 'enter' | 'exit';
  /** reduce: how many rules had already given up waiting for this value. */
  late?: number;
  message: string;
}
export interface AttrFrame {
  kind: 'overview' | 'record' | 'shift' | 'reduce' | 'accept' | 'missing' | 'cycle' | 'blocked' | 'done';
  records: number[];
  /** reduce: the LR step this frame replays. */
  parseStep?: number;
  message: string;
}
export interface AttrRun {
  order: AttributeOrder;
  records: AttrRecord[];
  frames: AttrFrame[];
  values: (AttrValue | undefined)[];
  errors: (string | undefined)[];
  /** The frame at which each instance got its value; lexemes are known from the start (reduce: when shifted). */
  valueFrame: (number | undefined)[];
  /** Instances (not lexemes) without a value at the end. */
  failed: number[];
  cycle?: number[];
  /** Instances whose final value differs from the dependency-graph run. */
  differs: number[];
}

interface Context {
  parsed: AttributeSpec;
  nodes: AttrNode[];
  instances: AttrInstance[];
}

export function relationText(relation: Relation) {
  return {
    self: T('它自己'),
    child: T('孩子'),
    parent: T('父节点'),
    left: T('左边的兄弟'),
    right: T('右边的兄弟'),
  }[relation];
}

function newRun(order: AttributeOrder, ctx: Context): AttrRun {
  const values = ctx.instances.map((i) => (i.kind === 'lex' ? (ctx.nodes[i.node].text as AttrValue) : undefined));
  return {
    order,
    records: [],
    frames: [],
    values,
    errors: ctx.instances.map(() => undefined),
    valueFrame: ctx.instances.map((i) => (i.kind === 'lex' && order !== 'reduce' ? 0 : undefined)),
    failed: [],
    differs: [],
  };
}

/** Evaluates an instance whose inputs all have values, and records the outcome. */
function compute(ctx: Context, run: AttrRun, id: number, phase?: 'enter' | 'exit', late = 0) {
  const instance = ctx.instances[id];
  const rule = ctx.parsed.rules[instance.rule!];
  const read = (ref: AttrRef) => run.values[instance.deps[rule.refs.findIndex((r) => r.occ === ref.occ && r.attr === ref.attr)]]!;
  const inputs = instance.deps.map((dep, k) =>
    T('{#0} = {#1}（{#2}）', ctx.instances[dep].label, valueText(run.values[dep]!), relationText(relationOf(rule, rule.refs[k]))),
  );
  const lead =
    phase === 'enter'
      ? T('走进 {#0} 之前，先算它的继承属性。', ctx.nodes[instance.node].label)
      : phase === 'exit'
        ? T('{#0} 的孩子都走完了，算它的综合属性。', ctx.nodes[instance.node].label)
        : '';
  try {
    const value = evaluate(rule.expr, read);
    run.values[id] = value;
    const body = inputs.length
      ? T('按 {#0}，用 {#1}，算出 {#2} = {#3}。', rule.text, inputs.join(T('，')), instance.label, valueText(value))
      : T('按 {#0}，不用读别的属性，算出 {#1} = {#2}。', rule.text, instance.label, valueText(value));
    const kind =
      instance.kind === 'syn'
        ? T('这是综合属性：值从下面算上来。')
        : T('这是继承属性：值从父节点或兄弟那里传过来。');
    const tail = late ? T('可惜来晚了：之前已有 {#0} 条规则等不到它，规约过去了就不会回头再算。', late) : '';
    run.records.push({ instance: id, outcome: 'value', value, phase, late: late || undefined, message: sentences([lead, body, kind, tail]) });
  } catch (error) {
    if (!(error instanceof AttrError)) throw error;
    run.errors[id] = error.message;
    run.records.push({
      instance: id,
      outcome: 'error',
      error: error.message,
      phase,
      message: sentences([lead, T('按 {#0} 算 {#1} 时出错：{#2}用到它的属性都算不出来了。', rule.text, instance.label, error.message)]),
    });
  }
  return run.records.length - 1;
}

function noRule(ctx: Context, run: AttrRun, id: number) {
  const instance = ctx.instances[id];
  const node = ctx.nodes[instance.node];
  const owner = instance.kind === 'inh' ? node.parent : node.id;
  const message =
    owner === undefined
      ? T('{#0} 是开始符号的继承属性，可树根上面没有父节点，没有规则能给它值。', instance.label)
      : T('{#0} 没有规则：产生式 {#1} 没有给 {#2}.{#3} 赋值。', instance.label,
          productionLabel(ctx.parsed.productions[ctx.nodes[owner].production!]),
          ctx.parsed.productions[ctx.nodes[owner].production!].names[instance.kind === 'inh' ? node.occ! : 0], instance.attr);
  run.records.push({ instance: id, outcome: 'norule', message });
  return run.records.length - 1;
}

/** An instance that waits for good. final: nothing will run after this, so every missing input is lost. */
function waiting(ctx: Context, run: AttrRun, id: number, reason: string, phase?: 'enter' | 'exit', final = false) {
  const instance = ctx.instances[id];
  const rule = ctx.parsed.rules[instance.rule!];
  const missing = instance.deps.filter((dep) => run.values[dep] === undefined);
  const list = missing
    .map((dep) => {
      const k = instance.deps.indexOf(dep);
      return run.errors[dep] !== undefined
        ? T('{#0}（{#1}，出错了）', ctx.instances[dep].label, relationText(relationOf(rule, rule.refs[k])))
        : T('{#0}（{#1}）', ctx.instances[dep].label, relationText(relationOf(rule, rule.refs[k])));
    })
    .join(T('、'));
  // An input is lost once this run has recorded that it failed, has no rule or gave up waiting.
  const lost = final || missing.every((dep) => run.records.some((r) => r.instance === dep && r.outcome !== 'value'));
  run.records.push({
    instance: id,
    outcome: 'waiting',
    waiting: missing,
    phase,
    message: lost
      ? T('{#0} 算不出来：按 {#1} 要用的 {#2} 已经没法有值了。', instance.label, rule.text, list)
      : T('{#0} 现在还算不出来：按 {#1} 要用的 {#2} 还没有值。{#3}', instance.label, rule.text, list, reason),
  });
  return run.records.length - 1;
}

/** Computes whatever in the group is ready, repeatedly; the rest waits for good. */
function settle(ctx: Context, run: AttrRun, group: number[], reason: string, phase?: 'enter' | 'exit', late?: Map<number, number>) {
  const records: number[] = [];
  let pending = group.filter((id) => {
    if (ctx.instances[id].rule !== undefined) return true;
    records.push(noRule(ctx, run, id));
    return false;
  });
  let progress = true;
  while (progress) {
    progress = false;
    for (const id of pending) {
      if (ctx.instances[id].deps.some((dep) => run.values[dep] === undefined)) continue;
      records.push(compute(ctx, run, id, phase, late?.get(id)));
      pending = pending.filter((other) => other !== id);
      progress = true;
      break;
    }
  }
  for (const id of pending) {
    records.push(waiting(ctx, run, id, reason, phase));
    for (const dep of run.records.at(-1)!.waiting!) late?.set(dep, (late.get(dep) ?? 0) + 1);
  }
  return records;
}

function finish(ctx: Context, run: AttrRun, graph?: AttrRun) {
  const { instances } = ctx;
  run.failed = instances.filter((i) => i.kind !== 'lex' && run.values[i.id] === undefined).map((i) => i.id);
  if (graph) run.differs = instances.filter((i) => !sameValue(run.values[i.id], graph.values[i.id])).map((i) => i.id);
  const total = instances.filter((i) => i.kind !== 'lex').length;
  const root = ctx.nodes.find((n) => n.parent === undefined && !n.eps && !n.terminal)!;
  const rootValues = instances
    .filter((i) => i.node === root.id && i.kind === 'syn' && run.values[i.id] !== undefined)
    .map((i) => `${i.label} = ${valueText(run.values[i.id]!)}`);
  const parts = [
    run.failed.length
      ? T('算出 {#0} 个属性，{#1} 个没算出来。', total - run.failed.length, run.failed.length)
      : T('全部 {#0} 个属性都算出来了，树上每个节点都标好了属性：这就是带标注的语法树。', total),
  ];
  if (rootValues.length) parts.push(T('树根：{#0}。', rootValues.join(T('，'))));
  if (graph)
    parts.push(
      run.differs.length
        ? T('和按属性依赖图算的结果比，有 {#0} 个属性不一样：这种顺序不适合这个文法。', run.differs.length)
        : T('结果和按属性依赖图算的完全一致。'),
    );
  // On reduce the summary still shows the finished parse: the whole tree and the accepting stack.
  run.frames.push({ kind: 'done', records: [], parseStep: run.frames.at(-1)?.parseStep, message: sentences(parts) });
  run.frames.forEach((frame, k) => {
    for (const r of frame.records) {
      const record = run.records[r];
      if (record.outcome === 'value') run.valueFrame[record.instance] = k;
    }
  });
}

function runGraph(ctx: Context): AttrRun {
  const run = newRun('graph', ctx);
  const { instances, nodes } = ctx;
  run.frames.push({
    kind: 'overview',
    records: [],
    message: T(
      '解析树已经建好（用实验 12 的移进 / 规约）：{#0} 个节点，{#1} 个属性要算。每条规则从它读的属性指向它算的属性，连起来就是属性依赖图；照着它排出先后（拓扑排序），每次算一个输入都已备齐的属性。',
      nodes.filter((n) => !n.eps).length,
      instances.filter((i) => i.kind !== 'lex').length,
    ),
  });
  const dependents = instances.map(() => [] as number[]);
  for (const i of instances) for (const dep of i.deps) dependents[dep].push(i.id);
  const waitingFor = instances.map((i) => i.deps.filter((dep) => run.values[dep] === undefined).length);
  const done = new Set<number>();
  for (;;) {
    // Instances come in pre-order, so the lowest ready id is the leftmost, topmost ready attribute.
    const next = instances.find((i) => i.kind !== 'lex' && i.rule !== undefined && !done.has(i.id) && waitingFor[i.id] === 0);
    if (!next) break;
    done.add(next.id);
    const record = compute(ctx, run, next.id);
    run.frames.push({ kind: 'record', records: [record], message: run.records[record].message });
    if (run.values[next.id] !== undefined) for (const d of dependents[next.id]) waitingFor[d]--;
  }
  const left = instances.filter((i) => i.kind !== 'lex' && !done.has(i.id));
  const lacking = left.filter((i) => i.rule === undefined);
  if (lacking.length) {
    const records = lacking.map((i) => noRule(ctx, run, i.id));
    run.frames.push({
      kind: 'missing',
      records,
      message: T('有 {#0} 个属性找不到规则，依赖图里它们永远等不到值：{#1}', lacking.length, sentences(records.map((r) => run.records[r].message))),
    });
  }
  const cycle = findCycle(instances, new Set(left.filter((i) => i.rule !== undefined).map((i) => i.id)));
  if (cycle) {
    run.cycle = cycle;
    run.frames.push({
      kind: 'cycle',
      records: [],
      message: T(
        '剩下的属性互相等待，依赖图里有环：{#0}。有环就排不出先后，环上的属性和等它们的属性都算不出来。',
        [...cycle, cycle[0]].map((id) => instances[id].label).join(' → '),
      ),
    });
  }
  const blocked = left.filter((i) => i.rule !== undefined);
  if (blocked.length) {
    const records = blocked.map((i) => waiting(ctx, run, i.id, '', undefined, true));
    run.frames.push({
      kind: 'blocked',
      records,
      message: T('还有 {#0} 个属性等不到输入，也就算不出来：{#1}', blocked.length, sentences(records.map((r) => run.records[r].message))),
    });
  }
  finish(ctx, run);
  return run;
}

/** One cycle among the given instances, following dependencies, or undefined. */
function findCycle(instances: AttrInstance[], within: Set<number>): number[] | undefined {
  const state = new Map<number, 'open' | 'closed'>();
  const path: number[] = [];
  const visit = (id: number): number[] | undefined => {
    state.set(id, 'open');
    path.push(id);
    for (const dep of instances[id].deps) {
      if (!within.has(dep)) continue;
      if (state.get(dep) === 'open') return path.slice(path.indexOf(dep)).reverse();
      if (!state.has(dep)) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    path.pop();
    state.set(id, 'closed');
    return undefined;
  };
  for (const id of within) {
    if (state.has(id)) continue;
    const found = visit(id);
    if (found) return found;
  }
  return undefined;
}

function runDepthFirst(ctx: Context, graph: AttrRun): AttrRun {
  const run = newRun('dfs', ctx);
  const { instances, nodes } = ctx;
  run.frames.push({
    kind: 'overview',
    records: [],
    message: T(
      '解析树已经建好：{#0} 个节点，{#1} 个属性要算。这次不画依赖图，从树根开始按从左到右的深度优先只走一遍：走进一个孩子之前先算它的继承属性，孩子都走完再算自己的综合属性。递归下降解析时正是这个顺序。',
      nodes.filter((n) => !n.eps).length,
      instances.filter((i) => i.kind !== 'lex').length,
    ),
  });
  const reason = T('一遍深度优先只能用父节点给的、左边已经走过的；它要等的值在后面才有，走过去就不会回头。');
  const of = (node: number, kind: AttrKind) => instances.filter((i) => i.node === node && i.kind === kind).map((i) => i.id);
  const push = (records: number[]) => {
    for (const r of records) run.frames.push({ kind: 'record', records: [r], message: run.records[r].message });
  };
  const root = nodes.find((n) => n.parent === undefined && !n.eps && !n.terminal)!;
  push(settle(ctx, run, of(root.id, 'inh'), reason, 'enter'));
  const visit = (id: number) => {
    const node = nodes[id];
    if (node.terminal || node.eps) return;
    for (const child of node.children) {
      if (nodes[child].eps) continue;
      push(settle(ctx, run, of(child, 'inh'), reason, 'enter'));
      visit(child);
    }
    push(settle(ctx, run, of(id, 'syn'), reason, 'exit'));
  };
  visit(root.id);
  finish(ctx, run, graph);
  return run;
}

function runOnReduce(ctx: Context, parse: LrParse, graph: AttrRun): AttrRun {
  const run = newRun('reduce', ctx);
  const { instances, nodes, parsed } = ctx;
  run.frames.push({
    kind: 'overview',
    records: [],
    parseStep: 0,
    message: T(
      '这次不等树建好，一边移进 / 规约一边算：每规约一次，就执行这条产生式的规则。这就是语法制导翻译。规约是自底向上的：这时孩子都已经在栈里，父节点和右边的兄弟还没出现。',
    ),
  });
  const reason = T('规约是自底向上的：父节点还没出现，右边的兄弟也还没读到。');
  const late = new Map<number, number>();
  const lexOf = (node: number) => instances.find((i) => i.node === node && i.kind === 'lex')!.id;
  parse.steps.forEach((step, k) => {
    if (step.kind === 'start') return;
    const top = step.stack.at(-1)!;
    if (step.kind === 'shift') {
      const node = nodes[top.node!];
      run.frames.push({
        kind: 'shift',
        records: [],
        parseStep: k,
        message: T('移进 {#0}。终结符的 str 由词法分析给出：{#1}。', node.label, valueText(node.text!)),
      });
      run.valueFrame[lexOf(node.id)] = run.frames.length - 1;
      return;
    }
    if (step.kind === 'reduce') {
      const node = nodes[top.node!];
      const p = parsed.productions[node.production!];
      const group = instances
        .filter((i) => i.kind !== 'lex' && ((i.node === node.id && i.kind === 'syn') || (i.kind === 'inh' && nodes[i.node].parent === node.id)))
        .map((i) => i.id);
      const records = settle(ctx, run, group, reason, undefined, late);
      const summary = records.map((r) => {
        const record = run.records[r];
        const label = instances[record.instance].label;
        return record.outcome === 'value'
          ? record.late
            ? T('{#0} = {#1}（来晚了）', label, valueText(record.value!))
            : `${label} = ${valueText(record.value!)}`
          : record.outcome === 'error'
            ? T('{#0} 出错', label)
            : record.outcome === 'waiting'
              ? T('{#0} 还算不出来', label)
              : T('{#0} 没有规则', label);
      });
      run.frames.push({
        kind: 'reduce',
        records,
        parseStep: k,
        message: records.length
          ? T('规约 {#0}，同时执行这条产生式的规则：{#1}。', productionLabel(p), summary.join(T('；')))
          : T('规约 {#0}。这条产生式没有规则，没有要算的。', productionLabel(p)),
      });
      return;
    }
    if (step.kind === 'accept') {
      const root = nodes[step.stack[1].node!];
      const records = settle(ctx, run, instances.filter((i) => i.node === root.id && i.kind === 'inh').map((i) => i.id), reason);
      run.frames.push({
        kind: 'accept',
        records,
        parseStep: k,
        message: T('接受：输入读完，树根 {#0} 也规约出来了。每次规约时能算的规则都已经算过。', root.label),
      });
    }
  });
  finish(ctx, run, graph);
  return run;
}

export type InstanceStatus = 'pending' | RecordOutcome;
/** Where every instance stands once the given frame of a run has been shown. */
export function statusAt(run: AttrRun, frame: number): InstanceStatus[] {
  const status: InstanceStatus[] = run.valueFrame.map((at) => (at !== undefined && at <= frame ? 'value' : 'pending'));
  for (const shown of run.frames.slice(0, frame + 1))
    for (const r of shown.records) {
      const record = run.records[r];
      if (record.outcome !== 'value') status[record.instance] = record.outcome;
    }
  return status;
}

// ---------- whole analysis ----------

export interface AttributeAnalysis {
  spec: GrammarSpec;
  productions: AttrProduction[];
  rules: AttrRule[];
  declarations: AttrDeclaration[];
  missing: MissingRule[];
  classification: Classification;
  follow: SetMap;
  parse: LrParse;
  nodes: AttrNode[];
  root: number;
  instances: AttrInstance[];
  runs: Record<AttributeOrder, AttrRun>;
  order: AttributeOrder;
  frames: AttrFrame[];
}
export type AttributeOutcome = { ok: true; analysis: AttributeAnalysis } | { ok: false; issue: GrammarIssue };

export function analyzeAttributes(source: string, order: AttributeOrder = DEFAULT_ATTRIBUTE_ORDER): AttributeOutcome {
  try {
    const parsed = parseAttributeSpec(source);
    const { spec } = parsed;
    const { declarations, missing, classification } = declare(parsed);
    const { first } = computeFirst(spec.grammar);
    const { follow } = computeFollow(spec.grammar, first);
    const followMap: SetMap = Object.fromEntries([...follow].map(([k, v]) => [k, [...v]]));
    const { productions: lrProductions, states } = buildItemSets(spec);
    const table = buildLrTable(lrProductions, states, spec.grammar.terminals, followMap);
    if (table.conflicts.length) {
      const [conflict] = table.conflicts;
      throw new GrammarError({
        message: T(
          '这个文法在 SLR(1) 下有 {#0} 处冲突（如状态 {#1} 遇到 {#2}），建不出唯一的解析树。可以先在实验 12 里把冲突改掉。',
          table.conflicts.length,
          conflict.state,
          conflict.terminal,
        ),
        start: 0,
        end: parsed.inputOffset,
      });
    }
    const parse = parseLr(lrProductions, states, table, followMap, spec.input);
    if (!parse.accepted)
      throw new GrammarError({
        message: T('输入不符合文法，建不出解析树：{#0}', parse.error!),
        start: parsed.inputOffset,
        end: source.length,
      });
    const { nodes, root, order: preorder } = buildTree(parsed, parse);
    const instances = instantiate(parsed, declarations, nodes, preorder, source.length);
    const ctx: Context = { parsed, nodes, instances };
    const graph = runGraph(ctx);
    const runs: Record<AttributeOrder, AttrRun> = {
      graph,
      dfs: runDepthFirst(ctx, graph),
      reduce: runOnReduce(ctx, parse, graph),
    };
    return {
      ok: true,
      analysis: {
        spec,
        productions: parsed.productions,
        rules: parsed.rules,
        declarations,
        missing,
        classification,
        follow: followMap,
        parse,
        nodes,
        root,
        instances,
        runs,
        order,
        frames: runs[order].frames,
      },
    };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}
