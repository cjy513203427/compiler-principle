import { PV_REGS } from './exprules';

/** Random rules for the tests of lab 92: mostly right code, with a slip here and there. */
export function dice(seed: number) { let state = seed >>> 0; return (count: number) => { state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; const mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0; return ((mixed ^ (mixed >>> 15)) >>> 0) % count; }; }
type Roll = (count: number) => number;
const OPS: Record<string, string[]> = {
  '+': ['add rax, rcx', 'lea rax, [rax + rcx]'], '-': ['sub rax, rcx', 'neg rcx\nadd rax, rcx', 'sub rcx, rax\nmov rax, rcx\nneg rax'], '*': ['imul rax, rcx'],
  '/': ['cqo\nidiv rcx', 'cmp rcx, -1\nje minus\ncqo\nidiv rcx\njmp end\nminus: neg rax\nend:', 'xor rdx, rdx\nidiv rcx', 'cqo\nidiv rcx\nmov rdx, 0'],
  '&': ['and rax, rcx', 'mov rdx, rax\nor rax, rcx\nxor rdx, rcx\nxor rax, rdx', 'not rax\nnot rcx\nor rax, rcx\nnot rax'],
  '|': ['or rax, rcx', 'mov rdx, rax\nxor rax, rcx\nand rdx, rcx\nor rax, rdx', 'not rax\nnot rcx\nand rax, rcx\nnot rax'],
  '^': ['xor rax, rcx', 'mov rdx, rax\nor rax, rcx\nand rdx, rcx\nsub rax, rdx'],
  '<': ['cmp rax, rcx\nsetl al\nmovzx rax, al', 'cmp rax, rcx\nmov rax, 0\nsetl al', 'cmp rcx, rax\nmov rax, 0\nmov rdx, 1\ncmovg rax, rdx', 'cmp rax, rcx\njl yes\nxor eax, eax\njmp end\nyes: mov rax, 1\nend:', 'sub rax, rcx\nshr rax, 63'],
  '==': ['cmp rax, rcx\nsete al\nmovzx rax, al', 'xor rax, rcx\nsete al\nmovzx rax, al', 'sub rax, rcx\nmov rax, 0\nsete al', 'cmp rax, rcx\nmov rax, 1\nmov rdx, 0\ncmovne rax, rdx'],
};
const PEEP: [string, string][] = [
  ['a + n', 'a\nadd rax, n'], ['a - n', 'a\nsub rax, n'], ['a * n', 'a\nimul rax, rax, n'], ['a & n', 'a\nand rax, n'], ['n + a', 'a\nmov rcx, n\nadd rax, rcx'], ['a * 2', 'a\nadd rax, rax'], ['a * 9', 'a\nlea rax, [rax + rax*8]'],
  ['a * 16', 'a\nshl rax, 4'], ['a * 0', 'a\nmov rax, 0'], ['a / 2', 'a\nmov rcx, rax\nshr rcx, 63\nadd rax, rcx\nsar rax, 1'], ['a / 4', 'a\nmov rcx, rax\nsar rcx, 63\nand rcx, 3\nadd rax, rcx\nsar rax, 2'], ['a / 1', 'a'],
  ['a - a', 'xor eax, eax'], ['a + a', 'a\nshl rax, 1'], ['a ^ a', 'a\nxor rax, rax'], ['-(-a)', 'a'], ['~-a', 'a\ndec rax'], ['-~a', 'a\ninc rax'], ['a + n + m', 'a\nadd rax, {n + m}'], ['(a + n) * m', 'a\nimul rax, m\nadd rax, {n * m}'], ['n - m', 'mov rax, {n - m}'], ['n + m', 'mov rax, {n + m}'],
  ['-n', 'mov rax, {-n}'], ['a == 0', 'a\ntest rax, rax\nsete al\nmovzx rax, al'], ['a < 0', 'a\nshr rax, 63'], ['a == n', 'a\ncmp rax, n\nmov rax, 0\nsete al'], ['a * b + a * c', 'b\npush rax\nc\npop rcx\nadd rax, rcx\npush rax\na\npop rcx\nimul rax, rcx'], ['0 ? a : b', 'b'], ['a ? b : b', 'b'], ['1 ? a : b', 'a'],
];
const EXTRA = ['mov rdx, rax', 'push rax', 'pop rcx', 'xchg rax, rcx', 'mov rcx, rax', 'inc rax', 'add rax, rdx', 'mov eax, eax', 'neg rax', 'push 7', 'pop rdx', 'mov rbx, rax', 'add rsp', 'not rcx', 'sar rax, 1', 'and rax, 255', 'cqo'];

function code(roll: Roll, op: string): string {
  const tail = OPS[op]![roll(OPS[op]!.length)]!;
  const head = [`b\npush rax\na\npop rcx`, `b\npush rax\na\npop rcx`, `a\npush rax\nb\nmov rcx, rax\npop rax`, `a\npush rax\nb\npop rcx\nxchg rax, rcx`, `a\nmov rbx, rax\nb\nmov rcx, rax\nmov rax, rbx`, `push rbx\na\nmov rbx, rax\nb\nmov rcx, rax\nmov rax, rbx\npop rbx`][roll(6)]!;
  return `${head}\n${tail}`;
}
function slip(roll: Roll, text: string): string {
  const lines = text.split('\n');
  const at = roll(lines.length);
  const line = lines[at]!;
  switch (roll(6)) {
    case 0: if (!line.includes(':') && lines.length > 1) lines.splice(at, 1); break;
    case 1: lines.splice(at, 0, EXTRA.filter((one) => one !== 'add rsp')[roll(EXTRA.length - 1)]!); break;
    case 2: lines[at] = line.replace(/\b(rax|rcx|rdx)\b/, () => PV_REGS[[0, 2, 3, 1][roll(4)]!]!); break;
    case 3: lines[at] = line.replace(/^(\w+) (\w+), (\w+)$/, (all, op: string, left: string, right: string) => (/^\d/.test(right) || !PV_REGS.includes(right as 'rax') ? all : `${op} ${right}, ${left}`)); break;
    case 4: lines[at] = line.replace(/^(add|sub|and|or|xor)\b/, () => ['add', 'sub', 'and', 'or', 'xor'][roll(5)]!).replace(/^(set|cmov|j)(l|e|g|ne)\b/, (_, op: string) => `${op}${['e', 'ne', 'l', 'le', 'g', 'ge'][roll(6)]}`); break;
    case 5: if (at + 1 < lines.length && !line.includes(':')) [lines[at], lines[at + 1]] = [lines[at + 1]!, line]; break;
  }
  return lines.join('\n');
}
export function randomRules(seed: number): string {
  const roll = dice(seed);
  const rules: [string, string][] = [];
  const wrong = () => !roll(4);
  for (let count = roll(3); count > 0; count--) { const [left, right] = PEEP[roll(PEEP.length)]!; rules.push([!roll(6) && /\bn\b/.test(left) ? `${left} if ${['n < 100', 'n >= 0', 'n == 8', 'n != 0', '-2147483648 <= n && n <= 2147483647'][roll(5)]}` : left, wrong() ? slip(roll, right) : right]); }
  rules.push(['n', roll(8) ? 'mov rax, n' : ['mov eax, n', 'push n\npop rax'][roll(2)]!]);
  const names = Object.keys(OPS);
  for (let count = 2 + roll(3); count > 0; count--) { const [op] = names.splice(roll(names.length), 1); const right = code(roll, op!); rules.push([`a ${op} b`, wrong() ? slip(roll, right) : right]); }
  if (!roll(2)) rules.push(['-a', wrong() ? slip(roll, 'a\nneg rax') : 'a\nneg rax']);
  if (!roll(3)) { const right = ['a\ntest rax, rax\nje else\nb\njmp end\nelse: c\nend:', 'a\ncmp rax, 0\njne then\nc\njmp end\nthen: b\nend:', 'b\npush rax\nc\npush rax\na\npop rcx\npop rdx\ntest rax, rax\nmov rax, rdx\ncmove rax, rcx'][roll(3)]!; rules.push(['a ? b : c', wrong() ? slip(roll, right) : right]); }
  const keeps = ['stack', 'stack', 'stack', 'stack, rbx', 'stack, rbx', 'stack, rcx'][roll(6)]!;
  return `${roll(12) ? `keep ${keeps}\n\n` : ''}${rules.map(([left, right]) => `${left}\n  => ${right.replace(/\n/g, '\n     ')}`).join('\n')}\n\nrun 1\n`;
}
