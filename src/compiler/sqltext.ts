import type { SqValue } from './sqllang';
import { sqBlockOf, type SqBlock, type SqColumnRef, type SqCondition, type SqCore } from './sqlcheck';

// Writes conditions and values as SQL again.

export const sqValueText = (value: SqValue) => (value === null ? 'null' : typeof value === 'number' ? String(value) : `'${value.replace(/'/g, "''")}'`);

/** The name of a column; the name of its table only where more than one table could be meant. */
export function sqColumnText(from: SqBlock, ref: SqColumnRef): string {
  const { alias, table } = sqBlockOf(from, ref.block).tables[ref.table];
  const name = table.columns[ref.column].name;
  return from.outer || from.tables.length > 1 ? `${alias}.${name}` : name;
}

export function sqText(core: SqCore, from: SqBlock, inner = 0): string {
  switch (core.kind) {
    case 'column': return sqColumnText(from, core);
    case 'value': return typeof core.value === 'number' && core.value < 0 && inner > 0 ? `(${core.value})` : sqValueText(core.value);
    case 'negate': return `-${sqText(core.value, from, 3)}`;
    case 'binary': {
      const level = core.op === '*' ? 2 : 1;
      const text = `${sqText(core.left, from, level)} ${core.op} ${sqText(core.right, from, level + 1)}`;
      return inner > level ? `(${text})` : text;
    }
    case 'query': return `(${sqBlockText(core.block)})`;
    case 'key': return sqColumnText(from, from.keys[core.index]);
    case 'call': return sqCallText(from, core.index);
  }
}
export const sqCallText = (block: SqBlock, index: number) => { const { name, value } = block.calls[index]; return `${name}(${value ? sqText(value, block) : '*'})`; };

export function sqConditionText(core: SqCondition, from: SqBlock, inner = 0): string {
  const value = (item: SqCore) => sqText(item, from);
  const wrap = (text: string, level: number) => (inner > level ? `(${text})` : text);
  switch (core.kind) {
    case 'compare': return `${value(core.left)} ${core.op} ${value(core.right)}`;
    case 'or': return wrap(core.parts.map((part) => sqConditionText(part, from, 1)).join(' or '), 0);
    case 'and': return wrap(core.parts.map((part) => sqConditionText(part, from, 2)).join(' and '), 1);
    case 'not': return `not ${sqConditionText(core.value, from, 3)}`;
    case 'null': return `${value(core.value)} is ${core.not ? 'not ' : ''}null`;
    case 'list': return `${value(core.value)} ${core.not ? 'not ' : ''}in (${core.items.map(value).join(', ')})`;
    case 'between': return wrap(`${value(core.value)} ${core.not ? 'not ' : ''}between ${value(core.low)} and ${value(core.high)}`, 2);
    case 'in': return `${value(core.value)} ${core.not ? 'not ' : ''}in (${sqBlockText(core.block)})`;
    case 'exists': return `${core.not ? 'not ' : ''}exists (${sqBlockText(core.block)})`;
    case 'truth': return core.value;
  }
}

/** The same with subqueries named by their number only: `select #2`. */
export function sqBriefText(core: SqCondition, from: SqBlock): string {
  brief = true;
  try { return sqConditionText(core, from); } finally { brief = false; }
}
let brief = false;

export function sqBlockText(block: SqBlock): string {
  if (brief) return `select #${block.id + 1}`;
  const where = block.where.map((item) => sqConditionText(item, block, block.where.length > 1 ? 2 : 0)).join(' and ');
  return [
    `select ${block.distinct ? 'distinct ' : ''}${block.items.map((item) => sqText(item.value, block)).join(', ')}`,
    block.tables.length && `from ${block.tables.map(({ alias, table }) => (alias === table.name ? alias : `${table.name} ${alias}`)).join(', ')}`,
    where && `where ${where}`,
    block.keys.length > 0 && `group by ${block.keys.map((key) => sqColumnText(block, key)).join(', ')}`,
    block.having && `having ${sqConditionText(block.having, block)}`,
  ].filter(Boolean).join(' ');
}
