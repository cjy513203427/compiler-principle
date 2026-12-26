/**
 * Replays how a hand-written parser chooses between several readings of the same Tokens:
 * what each choice looked at, which Token settled it, and what trying the readings in turn would have cost.
 */
import { T, sentences } from '../i18n';
import { parseJava, readTokens, type LaDecision, type LaIssue, type LaNode, type LaReading, type LaToken, type LaWanted } from './lookjava';

export { LA_LIMITS } from './lookjava';
export type { LaDecision, LaIssue, LaLook, LaNode, LaReading, LaToken, LaWanted } from './lookjava';

export type LaKind = LaDecision['kind'];
export type LaFrame = {
  phase: 'tokens' | 'decision' | 'tree' | 'error' | 'sum';
  title: string;
  message: string;
  decision?: LaDecision;
  /** What the decision led to. */
  result?: LaNode;
  /** The statement that was just finished, and its place in the source. */
  statement?: LaNode;
  span?: { start: number; end: number };
  /** The Token at which the parser gave up. */
  stop?: number;
};
/** One row per kind of question: how often it was asked, how far it looked, what trying in turn would have read in vain. */
export type LaSum = { kind: LaKind; count: number; ahead: number; wasted: number };
export type LaAnalysis = {
  source: string;
  /** As the scanner delivers them, before any >> is cut in two. */
  tokens: LaToken[];
  decisions: LaDecision[];
  statements: LaNode[];
  frames: LaFrame[];
  sums: LaSum[];
  /** How many decisions looked at n Tokens behind the present one. */
  spread: { ahead: number; count: number }[];
  error?: { message: string; token: number };
};

export const readingName = (kind: LaKind, reading: LaReading): string => {
  switch (reading) {
    case 'cast': return T('强制转换');
    case 'typed': return T('写明类型的 lambda 参数');
    case 'untyped': return T('不写类型的 lambda 参数');
    case 'parens': return T('加括号的表达式');
    case 'label': return T('标签');
    case 'declaration': return T('变量声明');
    case 'expression': return T('表达式语句');
    case 'less': return T('小于号');
    case 'generic': return T('类型参数的开头');
    case 'statement': return kind === 'yield' ? T('yield 语句') : T('关键字开头的语句');
    case 'word': return kind === 'yield' ? T('名叫 yield 的变量') : T('变量');
    case 'each': return T('for-each 循环');
    case 'steps': return T('三段式的 for 循环');
    case 'one': return T('一个移位运算符');
    case 'two': return T('几个连在一起的 >');
  }
};

export const wantedText = (wanted: LaWanted): string => {
  switch (wanted) {
    case 'type': return T('一个类型');
    case 'typeEnd': return T('类型的后续，或者 )');
    case 'typeOrClose': return T('一个类型，或者 )');
    case 'value': return T('一个值');
    case 'operand': return T('要转换的值');
    case 'operator': return T('运算符，或者表达式到此结束');
    case 'name': return T('一个名字');
    case 'commaClose': return T('逗号，或者 )');
    case 'arrow': return T('箭头 ->');
    case 'colon': case 'colonAfter': return T('冒号');
    case 'separator': return T('分号、逗号或等号');
    case 'reference': return T('只能跟在类型后面的符号，例如 ::');
    case 'action': return T('赋值、调用或者加减 1');
    case 'yieldValue': return T('yield 后面的值');
    case 'yieldWord': return T('只能跟在变量后面的符号，例如等号');
    case 'yieldRule': return T('两种读法都说得通，Java 规定算 yield 语句');
    case 'callComma': return T('一个值；空的括号和带逗号的括号不是值');
  }
};

export const kindName = (kind: LaKind): string => {
  switch (kind) {
    case 'keyword': return T('是哪种语句（看关键字或符号）');
    case 'start': return T('以名字开头的是什么语句');
    case 'paren': return T('左括号是什么意思');
    case 'angle': return T('小于号还是类型参数');
    case 'arrow': return T('变量还是 lambda 的参数');
    case 'yield': return T('yield 是不是关键字');
    case 'split': return T('要不要把 >> 拆开');
    case 'for': return T('是哪种 for 循环');
  }
};

const ORDER: LaKind[] = ['keyword', 'start', 'paren', 'angle', 'arrow', 'yield', 'split', 'for'];

function decisionText(decision: LaDecision, word: boolean): { title: string; message: string } {
  const { kind, text, readings, looks, answer, ahead } = decision;
  const reading = readingName(kind, answer);
  const last = looks.at(-1);
  const end = last ? last.text || T('程序的结尾') : '';
  const lost = Boolean(last && !last.left.length);
  if (lost) return {
    title: T('{#0}：几种读法都走不通', text),
    message: sentences([T('看到 {#0}，剩下的读法也走不通了。', end), T('分析器总要选一种才能往下读，这里按“{#0}”处理，马上就会报错。', reading)]),
  };
  switch (kind) {
    case 'keyword': return {
      title: T('{#0}：看一个 Token 就够', text),
      message: word
        ? sentences([T('{#0} 是关键字，不能当名字用。', text), T('看到它就知道后面是哪种语句，不用往后看。')])
        : sentences([T('没有哪个名字以 {#0} 开头。', text), T('看到它就知道后面是哪种语句，不用往后看。')]),
    };
    case 'start': return looks.length === 1 ? {
      title: T('{#0}：{#1}', text, reading),
      message: sentences([T('{#0} 只能是类型的名字，所以这是一条{#1}。', text, reading), T('看一个 Token 就够。')]),
    } : {
      title: T('{#0}：{#1}', text, reading),
      message: sentences([
        readings.includes('label') ? T('{#0} 是一个名字。它可能是标签，可能是变量的类型，也可能是表达式的开头。', text) : T('{#0} 是一个名字。它可能是变量的类型，也可能是表达式的开头。', text),
        T('分析器先不下结论，接着读，读到 {#0} 只剩下一种：{#1}。', end, reading),
        T('读过的部分在几种读法里是一样的，所以不用退回去。'),
      ]),
    };
    case 'paren': return {
      title: T('( ：{#0}', reading),
      message: sentences([
        T('左括号有四种可能：强制转换、两种 lambda 的参数、加括号的表达式。'),
        T('分析器停在左括号上往后看。第 {#0} 个 Token 是 {#1}，这时只剩下一种：{#2}。', ahead, end, reading),
        T('看过的 Token 都还没有用掉，选好了再从左括号开始正式地读。'),
      ]),
    };
    case 'angle': return answer === 'generic' ? {
      title: T('< ：{#0}', reading),
      message: sentences([T('名字后面的 < 可能是小于号，也可能是类型参数的开头。'), T('一直看到配对的 >，后面又是 {#0}，说明这一段是一个类型。', end), T('要看到第 {#0} 个 Token 才知道。', ahead)]),
    } : {
      title: T('< ：{#0}', reading),
      message: sentences([T('名字后面的 < 可能是小于号，也可能是类型参数的开头。'), T('往后第 {#0} 个 Token 是 {#1}，类型参数里不会有它，所以是小于号。', ahead, end)]),
    };
    case 'arrow': return {
      title: T('{#0} ->：{#1}', text, reading),
      message: sentences([T('{#0} 看起来是一个变量。', text), T('多看一个 Token，后面是 ->，所以它是 lambda 的参数，要当成一个新变量。')]),
    };
    case 'yield': return {
      title: T('yield：{#0}', reading),
      message: sentences([
        T('yield 不是关键字，老程序里可能有变量叫这个名字，所以要看后面。'),
        answer === 'statement' ? T('往后第 {#0} 个 Token 是 {#1}，定为 yield 语句。', ahead, end) : T('往后第 {#0} 个 Token 是 {#1}，定为普通的名字。', ahead, end),
      ]),
    };
    case 'split': return {
      title: T('{#0}：拆开', text),
      message: sentences([T('词法分析总是取最长的符号，所以这里得到的是一个移位运算符。'), T('可是语法分析器正在读类型参数，只要一个 >。它把这个 Token 拆成两个，用掉前一个，后一个留给外层。'), T('不用往后看，因为当前读到哪里已经说明了要什么。')]),
    };
    case 'for': return {
      title: T('for：{#0}', reading),
      message: sentences([T('两种 for 循环的括号里，开头都可以是一条声明。'), answer === 'each' ? T('先把第一部分读完，后面是冒号，所以是 for-each 循环。') : T('先把第一部分读完，后面不是冒号，所以是三段式的 for 循环。'), T('读过的部分照样用得上，不用退回去。')]),
    };
  }
}

/** The node that a decision led to, wherever it ended up in the tree. */
function find(nodes: LaNode[], index: number): LaNode | undefined {
  for (const node of nodes) { if (node.decision === index) return node; const inner = find(node.children, index); if (inner) return inner; }
  return undefined;
}

export const isAsked = (decision: LaDecision) => decision.kind !== 'keyword';

export function analyzeLookahead(source: string): { ok: true; analysis: LaAnalysis } | { ok: false; issue: LaIssue } {
  const read = readTokens(source);
  if (!read.ok) return read;
  const { tokens } = read;
  const { statements, spans, decisions, ...parsed } = parseJava(tokens);
  const error = parsed.error && { message: parsed.error.message, token: Math.max(0, tokens.findIndex(({ end }) => end > parsed.tokens[parsed.error!.token]!.start)) };
  const words = tokens.filter(({ kind }) => kind === 'keyword').length;
  const special = [...new Set(tokens.filter(({ kind, text }) => kind === 'name' && ['yield', 'var', 'record', 'sealed', 'permits', 'when', 'module'].includes(text)).map(({ text }) => text))];
  const frames: LaFrame[] = [{
    phase: 'tokens', title: T('先切成 Token'),
    message: sentences([
      T('词法分析器把输入切成 {#0} 个 Token，其中 {#1} 个是关键字。', tokens.length - 1, words),
      T('它不看上下文：单词先都当作名字读出来，再查一查是不是关键字；符号总是取最长的。'),
      ...(special.length ? [T('{#0} 在这里只是名字，有没有特别的意思，留给语法分析器决定。', special.join(' / '))] : []),
    ]),
  }];
  const count = Math.max(statements.length, ...decisions.map(({ statement }) => statement + 1), 0);
  for (let index = 0; index < count; index++) {
    decisions.forEach((decision, number) => {
      if (decision.statement !== index) return;
      const result = find(statements.slice(index, index + 1), number);
      frames.push({ phase: 'decision', ...decisionText(decision, tokens.some(({ kind, start }) => kind === 'keyword' && start === decision.start)), decision, ...(result ? { result } : {}) });
    });
    const statement = statements[index];
    if (!statement) continue;
    const mine = decisions.filter((decision) => decision.statement === index);
    const far = Math.max(...mine.map(({ ahead }) => ahead));
    frames.push({
      phase: 'tree', title: T('第 {#0} 条语句读完了', index + 1), statement, span: spans[index],
      message: sentences([
        T('这条语句里要做的决定：{#0} 个。', mine.length),
        far ? T('往后看得最远的一次，看了 {#0} 个 Token。', far) : T('从头到尾都不用往后看。'),
      ]),
    });
  }
  const sums = ORDER.map((kind): LaSum => {
    const mine = decisions.filter((decision) => decision.kind === kind);
    return { kind, count: mine.length, ahead: Math.max(0, ...mine.map(({ ahead }) => ahead)), wasted: mine.reduce((sum, { wasted }) => sum + wasted, 0) };
  }).filter((sum) => sum.count);
  const spread = [...new Set(decisions.map(({ ahead }) => ahead))].sort((a, b) => a - b).map((ahead) => ({ ahead, count: decisions.filter((decision) => decision.ahead === ahead).length }));
  if (error) {
    frames.push({ phase: 'error', title: T('语法错误'), stop: error.token, message: sentences([
      error.message,
      ...(parsed.error?.wanted === '->' ? [T('这是因为分析器在左括号那里已经断定它是 lambda 的参数。')] : []),
      T('分析到这里停下。'),
    ]) });
  } else {
    const wasted = sums.reduce((sum, one) => sum + one.wasted, 0);
    const near = spread.find(({ ahead }) => !ahead)?.count ?? 0;
    frames.push({
      phase: 'sum', title: T('一共往后看了多少'),
      message: sentences([
        T('一共要做 {#0} 个决定，其中 {#1} 个不用往后看，看得最远的一次看了 {#2} 个。', decisions.length, near, spread.at(-1)?.ahead ?? 0),
        T('算上当前的 Token，一次最多用到 {#0} 个。', (spread.at(-1)?.ahead ?? 0) + 1),
        wasted ? T('要是把几种读法挨个试一遍，失败了再退回来，至少要白读 {#0} 个 Token。', wasted) : T('这些语句挨个试也不会白读。'),
      ]),
    });
  }
  return { ok: true, analysis: { source, tokens, decisions, statements, frames, sums, spread, ...(error ? { error } : {}) } };
}
