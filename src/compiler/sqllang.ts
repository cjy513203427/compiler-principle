import { T } from '../i18n';
import { CompileError } from './model';

// The language of lab 73: tables with a few rows, indexes, and one select. MySQL, PostgreSQL and SQLite accept the same scripts.

export const SQ_LIMITS = { source: 4_000, tables: 6, columns: 8, rows: 60, from: 5, blocks: 5, items: 12, nesting: 30, text: 30, steps: 400_000, events: 34, output: 100 } as const;
export interface SqSpan { start: number; end: number }
export const sqFail = (at: SqSpan, message: string): never => { throw new CompileError({ stage: 'sqlquery', message, start: at.start, end: at.end }); };

export type SqType = 'int' | 'text';
export type SqValue = number | string | null;
export interface SqColumn { name: string; type: SqType; nullable: boolean; indexed?: 'primary' | 'index'; at: SqSpan }
export interface SqTable { name: string; columns: SqColumn[]; rows: SqValue[][]; at: SqSpan }
export type SqCompare = '=' | '<>' | '<' | '<=' | '>' | '>=';
export type SqFunction = 'count' | 'sum' | 'min' | 'max';
export const SQ_FUNCTIONS: readonly SqFunction[] = ['count', 'sum', 'min', 'max'];

export type SqExpr = SqSpan & (
  | { kind: 'name'; table?: string; name: string }
  | { kind: 'value'; value: SqValue }
  | { kind: 'binary'; op: '+' | '-' | '*'; left: SqExpr; right: SqExpr }
  | { kind: 'negate'; value: SqExpr }
  | { kind: 'compare'; op: SqCompare; left: SqExpr; right: SqExpr }
  | { kind: 'and' | 'or'; parts: SqExpr[] }
  | { kind: 'not'; value: SqExpr }
  | { kind: 'null'; value: SqExpr; not: boolean }
  | { kind: 'list'; value: SqExpr; items: SqExpr[]; not: boolean }
  | { kind: 'between'; value: SqExpr; low: SqExpr; high: SqExpr; not: boolean }
  | { kind: 'in'; value: SqExpr; query: SqSelect; not: boolean }
  | { kind: 'exists'; query: SqSelect }
  | { kind: 'query'; query: SqSelect }
  /** Without an argument: count(*). */
  | { kind: 'call'; name: SqFunction; value?: SqExpr }
);
export type SqItem = SqSpan & ({ kind: 'all'; table?: string } | { kind: 'one'; value: SqExpr; alias?: string });
export interface SqSource extends SqSpan { table: string; alias: string; at: SqSpan }
export interface SqSelect extends SqSpan {
  distinct: boolean; items: SqItem[]; from: SqSource[];
  /** What stands after `on`, in the order of the joins, and then the condition of `where`. */
  on: SqExpr[]; where?: SqExpr; group: SqExpr[]; having?: SqExpr;
  order: { value: SqExpr; down: boolean }[]; limit?: number;
}
export interface SqScript { source: string; tables: SqTable[]; query: SqSelect }

interface Token extends SqSpan { kind: 'name' | 'word' | 'number' | 'text' | 'mark' | 'eof'; text: string; value?: string | number }
const WORDS = new Set(('select distinct from where group by having order limit as and or not in is null between exists create table index on insert into values primary key asc desc join inner ' +
  'union all left right outer cross full natural using with case when then else end like offset true false any some unique foreign references default check constraint update delete set drop alter').split(' '));

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const add = (kind: Token['kind'], length: number, value?: string | number) => {
    const text = source.slice(at, at + length);
    tokens.push({ kind, text: kind === 'name' || kind === 'word' ? text.toLowerCase() : text, value, start: at, end: at + length });
    at += length;
  };
  while (at < source.length) {
    const rest = source.slice(at);
    const skip = /^(\s+|--[^\n]*|\/\*[^]*?\*\/)/.exec(rest);
    if (skip) { at += skip[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
    if (name) { add(WORDS.has(name.toLowerCase()) ? 'word' : 'name', name.length); continue; }
    const number = /^\d+(\.\d+)?/.exec(rest);
    if (number) {
      if (number[1]) sqFail({ start: at, end: at + number[0].length }, T('这里只有整数。'));
      if (number[0].length > 10 || Number(number[0]) > 2147483647) sqFail({ start: at, end: at + number[0].length }, T('整数最大是 2147483647。'));
      add('number', number[0].length, Number(number[0]));
      continue;
    }
    if (rest[0] === "'") {
      const text = /^'((?:[^'\n\\]|'')*)'/.exec(rest);
      if (!text) sqFail({ start: at, end: at + 1 }, T('这段文字没有结束；文字写在单引号里，中间不能换行，也不能有反斜杠。'));
      const value = text![1].replace(/''/g, "'");
      if (value.length > SQ_LIMITS.text) sqFail({ start: at, end: at + text![0].length }, T('这段文字最多 {#0} 个字符。', SQ_LIMITS.text));
      add('text', text![0].length, value);
      continue;
    }
    if (rest[0] === '"' || rest[0] === '`') sqFail({ start: at, end: at + 1 }, T('文字用单引号，名字不用引号。'));
    const mark = /^(<>|!=|<=|>=|[(),;.*+<>=-])/.exec(rest)?.[0];
    if (!mark) sqFail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', String.fromCodePoint(source.codePointAt(at)!)));
    add('mark', mark!.length);
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length });
  return tokens;
}

class Parser {
  private cursor = 0;
  private nesting = 0;
  private blocks = 0;
  private readonly tables = new Map<string, SqTable>();
  constructor(private readonly source: string, private readonly tokens: Token[]) {}

  private get token() { return this.tokens[this.cursor]; }
  private is(text: string, ahead = 0) { const token = this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; return (token.kind === 'word' || token.kind === 'mark') && token.text === text; }
  private accept(text: string) { if (!this.is(text)) return false; this.cursor++; return true; }
  private take(text: string): Token { const { token } = this; if (!this.is(text)) sqFail(token, T('期望「{#0}」，实际读到「{#1}」。', text, token.text)); this.cursor++; return token; }
  private span(from: SqSpan): SqSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private name(): Token {
    const { token } = this;
    if (token.kind !== 'name') sqFail(token, token.kind === 'word' ? T('{#0} 是关键字，不能当名字。', token.text) : T('这里需要一个名字。'));
    this.cursor++;
    return token;
  }
  private nest<R>(read: () => R): R {
    if (++this.nesting > SQ_LIMITS.nesting) sqFail(this.token, T('语法嵌套超过 {#0} 层，请缩小示例。', SQ_LIMITS.nesting));
    const result = read();
    this.nesting--;
    return result;
  }

  script(): SqScript {
    while (!this.is('select')) {
      const { token } = this;
      if (this.accept(';')) continue;
      if (this.accept('create')) { if (this.accept('table')) this.table(); else if (this.accept('index')) this.index(); else sqFail(this.token, T('这里只有 create table 和 create index。')); }
      else if (this.accept('insert')) this.insert();
      else if (token.kind === 'eof') sqFail(token, T('最后要有一条 select。'));
      else sqFail(token, T('这里只有 create table、create index、insert into 和 select。'));
      if (!this.is(';')) sqFail(this.token, T('每条语句的后面要写分号。'));
    }
    const query = this.select();
    this.accept(';');
    if (this.token.kind !== 'eof') sqFail(this.token, this.is('select') ? T('只能有一条 select，写在最后。') : T('这里不该有「{#0}」。', this.token.text));
    return { source: this.source, tables: [...this.tables.values()], query };
  }

  private table() {
    const at = this.name();
    if (this.tables.has(at.text)) sqFail(at, T('{#0} 已经声明过了。', at.text));
    if (this.tables.size >= SQ_LIMITS.tables) sqFail(at, T('最多 {#0} 张表。', SQ_LIMITS.tables));
    const columns: SqColumn[] = [];
    let key: Token | undefined;
    const primary = (token: Token) => { if (key) sqFail(token, T('一张表只有一个主键。')); key = token; };
    this.take('(');
    do {
      if (this.is('primary')) {
        const word = this.take('primary');
        this.take('key');
        this.take('(');
        const names = [this.name()];
        while (this.accept(',')) names.push(this.name());
        this.take(')');
        primary(word);
        for (const name of names) {
          const column = columns.find((item) => item.name === name.text) ?? sqFail(name, T('{#0} 里没有列 {#1}。', at.text, name.text));
          column.nullable = false;
        }
        // Only the first column of a key with several can be looked up by itself; it is not unique, so it counts as an index.
        columns.find((item) => item.name === names[0].text)!.indexed ??= names.length === 1 ? 'primary' : 'index';
        continue;
      }
      const name = this.name();
      if (columns.some((item) => item.name === name.text)) sqFail(name, T('{#0} 已经声明过了。', name.text));
      if (columns.length >= SQ_LIMITS.columns) sqFail(name, T('一张表最多 {#0} 列。', SQ_LIMITS.columns));
      const type = this.token;
      if (type.kind !== 'name' || !['int', 'integer', 'text', 'varchar', 'char'].includes(type.text)) sqFail(type, T('这里的类型只有 int、varchar(n) 和 text。'));
      this.cursor++;
      if (type.text !== 'int' && type.text !== 'integer' && this.accept('(')) { if (this.token.kind !== 'number') sqFail(this.token, T('这里需要一个整数。')); this.cursor++; this.take(')'); }
      const column: SqColumn = { name: name.text, type: type.text.startsWith('int') ? 'int' : 'text', nullable: true, at: name };
      for (;;) {
        if (this.is('primary')) { const word = this.take('primary'); this.take('key'); primary(word); column.nullable = false; column.indexed = 'primary'; }
        else if (this.is('not')) { this.take('not'); this.take('null'); column.nullable = false; }
        else break;
      }
      if (!this.is(',') && !this.is(')')) sqFail(this.token, T('列的后面只能写 not null 和 primary key。'));
      columns.push(column);
    } while (this.accept(','));
    this.take(')');
    if (!columns.length) sqFail(at, T('一张表至少要有一列。'));
    this.tables.set(at.text, { name: at.text, columns, rows: [], at });
  }

  private known(): SqTable {
    const at = this.name();
    return this.tables.get(at.text) ?? sqFail(at, T('没有叫 {#0} 的表。', at.text));
  }

  private index() {
    this.name();
    this.take('on');
    const table = this.known();
    this.take('(');
    const name = this.name();
    const column = table.columns.find((item) => item.name === name.text) ?? sqFail(name, T('{#0} 里没有列 {#1}。', table.name, name.text));
    if (this.is(',')) sqFail(this.token, T('这里的索引只有一列。'));
    this.take(')');
    column.indexed ??= 'index';
  }

  private insert() {
    this.take('into');
    const table = this.known();
    if (this.is('(')) sqFail(this.token, T('请按顺序给出全部的列，不写列名。'));
    this.take('values');
    do {
      const start = this.take('(');
      const row: SqValue[] = [];
      do {
        const { token } = this;
        const minus = this.accept('-');
        const value = this.token;
        const column = table.columns[row.length] ?? sqFail(token, T('{#0} 只有 {#1} 列，这一行多了。', table.name, table.columns.length));
        this.cursor++;
        if (!minus && value.kind === 'word' && value.text === 'null') {
          if (!column.nullable) sqFail(value, T('{#0} 不能是 null。', column.name));
          row.push(null);
          continue;
        }
        if (value.kind !== 'number' && (value.kind !== 'text' || minus)) sqFail(value, T('这里只能写整数、文字和 null。'));
        if ((column.type === 'int') !== (value.kind === 'number')) sqFail(value, T('{#0} 这一列是 {#1}。', column.name, column.type));
        row.push(minus ? -(value.value as number) : value.value!);
      } while (this.accept(','));
      this.take(')');
      if (row.length < table.columns.length) sqFail(this.span(start), T('{#0} 有 {#1} 列，这一行少了。', table.name, table.columns.length));
      if (table.rows.length >= SQ_LIMITS.rows) sqFail(this.span(start), T('一张表最多 {#0} 行。', SQ_LIMITS.rows));
      const key = table.columns.findIndex((column) => column.indexed === 'primary');
      if (key >= 0 && table.rows.some((other) => other[key] === row[key])) sqFail(this.span(start), T('主键 {#0} 已经有一行是 {#1} 了。', table.columns[key].name, row[key]!));
      table.rows.push(row);
    } while (this.accept(','));
  }

  private select(): SqSelect {
    const start = this.take('select');
    if (++this.blocks > SQ_LIMITS.blocks) sqFail(start, T('最多 {#0} 个 select。', SQ_LIMITS.blocks));
    const distinct = this.accept('distinct');
    const items: SqItem[] = [];
    do {
      const { token } = this;
      if (items.length >= SQ_LIMITS.items) sqFail(token, T('select 后面最多 {#0} 项。', SQ_LIMITS.items));
      if (this.accept('*')) { items.push({ kind: 'all', ...this.span(token) }); continue; }
      if (token.kind === 'name' && this.is('.', 1) && this.is('*', 2)) { this.cursor += 3; items.push({ kind: 'all', table: token.text, ...this.span(token) }); continue; }
      const value = this.sum();
      const alias = this.accept('as') || this.token.kind === 'name' ? this.name().text : undefined;
      items.push({ kind: 'one', value, alias, ...this.span(token) });
    } while (this.accept(','));
    const from: SqSource[] = [];
    const on: SqExpr[] = [];
    if (this.accept('from')) {
      this.sourceTable(from);
      for (;;) {
        if (this.accept(',')) { this.sourceTable(from); continue; }
        if (this.is('left') || this.is('right') || this.is('full') || this.is('cross') || this.is('natural')) sqFail(this.token, T('这里只有内连接：用逗号，或者 join … on。'));
        const inner = this.accept('inner');
        if (!inner && !this.is('join')) break;
        this.take('join');
        this.sourceTable(from);
        this.take('on');
        on.push(this.condition());
      }
    }
    const where = this.accept('where') ? this.condition() : undefined;
    const group: SqExpr[] = [];
    if (this.accept('group')) { this.take('by'); do group.push(this.column()); while (this.accept(',')); }
    const having = this.accept('having') ? this.condition() : undefined;
    const order: SqSelect['order'] = [];
    if (this.accept('order')) {
      this.take('by');
      do {
        const value = this.sum();
        if (value.kind === 'value') sqFail(value, T('order by 后面请写列名或算式，不写第几列。'));
        const down = this.accept('desc');
        if (!down) this.accept('asc');
        order.push({ value, down });
      } while (this.accept(','));
    }
    let limit: number | undefined;
    if (this.accept('limit')) { if (this.token.kind !== 'number') sqFail(this.token, T('这里需要一个整数。')); limit = this.token.value as number; this.cursor++; }
    if (this.is('union')) sqFail(this.token, T('这里没有 union。'));
    if (!from.length && (where || group.length || having || order.length)) sqFail(this.span(start), T('没有 from 时，只能写 select 和要算的式子。'));
    return { distinct, items, from, on, where, group, having, order, limit, ...this.span(start) };
  }

  private sourceTable(from: SqSource[]) {
    if (this.is('(')) sqFail(this.token, T('from 后面只能写表，子查询请写在 where 里。'));
    const at = this.token;
    const { name } = this.known();
    if (this.accept('as') || this.token.kind === 'name') { const alias = this.name(); from.push({ table: name, alias: alias.text, at: alias, ...this.span(at) }); }
    else from.push({ table: name, alias: name, at, ...this.span(at) });
    const { alias, at: where } = from.at(-1)!;
    if (from.slice(0, -1).some((item) => item.alias === alias)) sqFail(where, T('{#0} 出现了两次，请用 as 给其中一个换个名字。', alias));
    if (from.length > SQ_LIMITS.from) sqFail(where, T('一个 select 最多连接 {#0} 张表。', SQ_LIMITS.from));
  }

  private column(): SqExpr {
    const token = this.name();
    if (!this.accept('.')) return { kind: 'name', name: token.text, start: token.start, end: token.end };
    const column = this.name();
    return { kind: 'name', table: token.text, name: column.text, ...this.span(token) };
  }

  /** or, and, not, then comparisons, then sums. */
  private condition(): SqExpr {
    return this.nest(() => this.chain('or', () => this.chain('and', () => this.negation())));
  }
  private chain(word: 'and' | 'or', read: () => SqExpr): SqExpr {
    const { token } = this;
    const parts = [read()];
    while (this.accept(word)) parts.push(read());
    return parts.length === 1 ? parts[0] : { kind: word, parts, ...this.span(token) };
  }
  private negation(): SqExpr {
    const { token } = this;
    if (!this.accept('not')) return this.comparison();
    return this.nest(() => ({ kind: 'not', value: this.negation(), ...this.span(token) }));
  }
  private comparison(): SqExpr {
    const { token } = this;
    if (this.accept('exists')) { this.take('('); const query = this.select(); this.take(')'); return { kind: 'exists', query, ...this.span(token) }; }
    const left = this.sum();
    const mark = this.token;
    if (mark.kind === 'mark' && ['=', '<>', '!=', '<', '<=', '>', '>='].includes(mark.text)) {
      this.cursor++;
      if (this.is('any') || this.is('some') || this.is('all')) sqFail(this.token, T('这里没有「{#0}」，请改用 in 或 exists。', this.token.text));
      return { kind: 'compare', op: (mark.text === '!=' ? '<>' : mark.text) as SqCompare, left, right: this.sum(), ...this.span(token) };
    }
    if (this.accept('is')) { const not = this.accept('not'); this.take('null'); return { kind: 'null', value: left, not, ...this.span(token) }; }
    const not = this.accept('not');
    if (this.accept('between')) { const low = this.sum(); this.take('and'); return { kind: 'between', value: left, low, high: this.sum(), not, ...this.span(token) }; }
    if (this.accept('in')) {
      this.take('(');
      if (this.is('select')) { const query = this.select(); this.take(')'); return { kind: 'in', value: left, query, not, ...this.span(token) }; }
      const items = [this.sum()];
      while (this.accept(',')) items.push(this.sum());
      this.take(')');
      return { kind: 'list', value: left, items, not, ...this.span(token) };
    }
    if (this.is('like')) sqFail(this.token, T('这里没有 like。'));
    return left;
  }
  private sum(): SqExpr {
    return this.nest(() => {
      const { token } = this;
      let left = this.product();
      while (this.is('+') || this.is('-')) { const op = this.token.text as '+' | '-'; this.cursor++; left = { kind: 'binary', op, left, right: this.product(), ...this.span(token) }; }
      return left;
    });
  }
  private product(): SqExpr {
    const { token } = this;
    let left = this.factor();
    while (this.accept('*')) left = { kind: 'binary', op: '*', left, right: this.factor(), ...this.span(token) };
    return left;
  }
  private factor(): SqExpr {
    const { token } = this;
    if (this.accept('-')) return this.nest(() => { const value = this.factor(); return value.kind === 'value' && typeof value.value === 'number' ? { kind: 'value', value: -value.value, ...this.span(token) } : { kind: 'negate', value, ...this.span(token) }; });
    if (this.accept('(')) {
      if (this.is('select')) { const query = this.select(); this.take(')'); return { kind: 'query', query, ...this.span(token) }; }
      // Whether a value or a condition stands in parentheses is for the checker to say.
      const inside = this.condition();
      this.take(')');
      return { ...inside, ...this.span(token) };
    }
    if (token.kind === 'number' || token.kind === 'text') { this.cursor++; return { kind: 'value', value: token.value!, start: token.start, end: token.end }; }
    if (this.accept('null')) return { kind: 'value', value: null, start: token.start, end: token.end };
    if (token.kind === 'name' && this.is('(', 1)) {
      const name = SQ_FUNCTIONS.find((item) => item === token.text) ?? sqFail(token, T('这里的函数只有 count、sum、min 和 max。'));
      this.cursor += 2;
      if (name === 'count' && this.accept('*')) { this.take(')'); return { kind: 'call', name, ...this.span(token) }; }
      if (this.is('distinct')) sqFail(this.token, T('函数里不能写 distinct。'));
      const value = this.sum();
      this.take(')');
      return { kind: 'call', name, value, ...this.span(token) };
    }
    if (token.kind === 'name') return this.column();
    if (this.is('case')) sqFail(token, T('这里没有「{#0}」。', token.text));
    return sqFail(token, T('这里需要一个值，实际读到「{#0}」。', token.text));
  }
}

export function parseSql(source: string): SqScript {
  if (source.length > SQ_LIMITS.source) sqFail({ start: SQ_LIMITS.source, end: source.length }, T('代码最多 {#0} 个字符。', SQ_LIMITS.source));
  return new Parser(source, scan(source)).script();
}
