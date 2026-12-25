// Tokens of Python source (原书第 17 讲): names, numbers, strings, operators, line ends and indentation.
// Keywords are names here, exactly as in CPython: only the parser tells them apart. Pure functions only.
import { T } from '../i18n';
import { AutomataError } from './automata';

export type PgTokenType = 'NAME' | 'NUMBER' | 'STRING' | 'OP' | 'NEWLINE' | 'INDENT' | 'DEDENT' | 'ENDMARKER';
export const PG_TOKEN_TYPES: readonly PgTokenType[] = ['NAME', 'NUMBER', 'STRING', 'OP', 'NEWLINE', 'INDENT', 'DEDENT', 'ENDMARKER'];
export interface PgToken {
  type: PgTokenType;
  text: string;
  start: number;
  end: number;
}

/** Longest first, so that == is not read as two =. */
export const PG_OPERATORS = [
  '**=', '//=', '>>=', '<<=', '...', '**', '//', '>>', '<<', '<=', '>=', '==', '!=', '->', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '@=', ':=',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '<', '>', '=', '(', ')', '[', ']', '{', '}', ',', ':', ';', '.', '@',
] as const;
const NAME = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER = /(?:0[xX](?:_?[\da-fA-F])+|0[bB](?:_?[01])+|0[oO](?:_?[0-7])+|(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*|\d(?:_?\d)*\.?)(?:[eE][-+]?\d(?:_?\d)*)?[jJ]?)/y;
const STRING = /(?:[uUrRbBfF]|[rR][fFbB]|[fFbB][rR])?(?:'''(?:[^\\]|\\[^])*?'''|"""(?:[^\\]|\\[^])*?"""|'(?!'')(?:[^\\'\n]|\\[^])*'|"(?!"")(?:[^\\"\n]|\\[^])*")/y;
const at = (pattern: RegExp, text: string, index: number) => { pattern.lastIndex = index; return pattern.exec(text)?.[0]; };
const TAB = 8;

/** `base` is where the text starts in the whole input, for error positions. */
export function pgTokenize(text: string, base = 0): PgToken[] {
  const tokens: PgToken[] = [];
  const fail = (message: string, start: number, end: number): never => { throw new AutomataError({ message, start: base + start, end: base + end }); };
  const add = (type: PgTokenType, start: number, end: number) => tokens.push({ type, text: type === 'NEWLINE' ? '\n' : text.slice(start, end), start: base + start, end: base + end });
  const indents = [0];
  const open: number[] = [];
  let index = 0;
  let fresh = true;
  while (index < text.length) {
    if (fresh) {
      let column = 0;
      const start = index;
      for (; ' \t\f'.includes(text[index] ?? '-'); index++) column = text[index] === '\f' ? 0 : text[index] === '\t' ? (Math.floor(column / TAB) + 1) * TAB : column + 1;
      if (index >= text.length) break;
      // Empty lines and lines with only a comment do not count.
      if (text[index] === '#') while (index < text.length && text[index] !== '\n') index++;
      if (index >= text.length) break;
      if (text[index] === '\n') { index++; continue; }
      fresh = false;
      if (column > indents[indents.length - 1]) { indents.push(column); add('INDENT', start, index); }
      while (column < indents[indents.length - 1]) { indents.pop(); add('DEDENT', index, index); }
      if (column !== indents[indents.length - 1]) fail(T('这一行的缩进和外面哪一层都对不上。'), start, index);
    }
    const char = text[index];
    if (' \t\f'.includes(char)) { index++; continue; }
    if (char === '#') { while (index < text.length && text[index] !== '\n') index++; continue; }
    if (char === '\\' && text[index + 1] === '\n') { index += 2; continue; }
    if (char === '\n') {
      // Inside brackets a line end is only a space.
      if (!open.length) { add('NEWLINE', index, index + 1); fresh = true; }
      index++;
      continue;
    }
    const string = at(STRING, text, index);
    if (string) { add('STRING', index, index + string.length); index += string.length; continue; }
    if (char === '"' || char === "'") fail(T('这个字符串没有写完。'), index, index + 1);
    const number = at(NUMBER, text, index);
    if (number && /[\d.]/.test(char) && number !== '.') { add('NUMBER', index, index + number.length); index += number.length; continue; }
    const name = at(NAME, text, index);
    if (name) { add('NAME', index, index + name.length); index += name.length; continue; }
    const operator = PG_OPERATORS.find((item) => text.startsWith(item, index)) ?? fail(T('词法分析器不认得 {#0}。', char), index, index + 1);
    if ('([{'.includes(operator)) open.push(index);
    if (')]}'.includes(operator)) open.pop();
    add('OP', index, index + operator.length);
    index += operator.length;
  }
  if (open.length && !fresh) fail(T('这个括号没有配对的另一半。'), open[open.length - 1], open[open.length - 1] + 1);
  if (tokens.length && !fresh) tokens.push({ type: 'NEWLINE', text: '\n', start: base + text.length, end: base + text.length });
  for (; indents.length > 1; indents.pop()) add('DEDENT', text.length, text.length);
  add('ENDMARKER', text.length, text.length);
  return tokens;
}
