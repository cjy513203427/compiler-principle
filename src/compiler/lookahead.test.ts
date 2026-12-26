import { describe, expect, it } from 'vitest';
import { lookaheadPresets } from '../content/lookahead';
import { analyzeLookahead, LA_LIMITS, type LaDecision, type LaNode } from './lookahead';

const analyze = (source: string) => { const result = analyzeLookahead(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const refused = (source: string) => { const result = analyzeLookahead(source); if (result.ok) throw new Error('accepted'); return result.issue; };
const literal = (text: string) => (/^["']/.test(text) ? text.slice(1, -1) : text);
/** The same notation in which the trees of javac were written down. */
const show = (one: LaNode): string => (one.kind === 'Variables' ? one.children.map(show).join('\n') : `${one.kind}:${one.kind === 'Literal' ? literal(one.text) : one.text}${one.children.length ? `(${one.children.map(show).join(',')})` : ''}`);
/** What was decided at the last question of this kind: the reading and the number of Tokens looked at. */
const last = (source: string, kind: LaDecision['kind']) => { const one = analyze(source).decisions.filter((decision) => decision.kind === kind).at(-1); return one && [one.answer, one.ahead]; };

/** Statements with the tree that the parser of javac 21 builds, or null where it reports an error. */
const REAL: [string, string | null][] = [
  ['a = (x) + 1;\nb = (x) y;\nc = (x) -> y;\nd = (String x) -> y;', 'ExpressionStatement:;(Assignment:=(Identifier:a,Binary:+(Parenthesized:( )(Identifier:x),Literal:1)))\nExpressionStatement:;(Assignment:=(Identifier:b,TypeCast:( )(Identifier:x,Identifier:y)))\nExpressionStatement:;(Assignment:=(Identifier:c,LambdaExpression:->(Variable:x,Identifier:y)))\nExpressionStatement:;(Assignment:=(Identifier:d,LambdaExpression:->(Variable:x(Identifier:String),Identifier:y)))'],
  ['int b = a + 10;\nreturn b;', 'Variable:b(PrimitiveType:int,Binary:+(Identifier:a,Literal:10))\nReturn:return(Identifier:b)'],
  ['user = 1;\nUser user;\nuser: users[0] = user;\nUser[] more;\nList<User> list = users.copy(user);', 'ExpressionStatement:;(Assignment:=(Identifier:user,Literal:1))\nVariable:user(Identifier:User)\nLabeledStatement:user:(ExpressionStatement:;(Assignment:=(ArrayAccess:[](Identifier:users,Literal:0),Identifier:user)))\nVariable:more(ArrayType:[](Identifier:User))\nVariable:list(ParameterizedType:<>(Identifier:List,Identifier:User),MethodInvocation:()(MemberSelect:copy(Identifier:users),Identifier:user))'],
  ['a = (int) -1;\nb = (x) -1;\nc = (Integer) (-1);\nd = (A & B) x;\ne = (A & b) - x;', 'ExpressionStatement:;(Assignment:=(Identifier:a,TypeCast:( )(PrimitiveType:int,Literal:-1)))\nExpressionStatement:;(Assignment:=(Identifier:b,Binary:-(Parenthesized:( )(Identifier:x),Literal:1)))\nExpressionStatement:;(Assignment:=(Identifier:c,TypeCast:( )(Identifier:Integer,Parenthesized:( )(Literal:-1))))\nExpressionStatement:;(Assignment:=(Identifier:d,TypeCast:( )(IntersectionType:&(Identifier:A,Identifier:B),Identifier:x)))\nExpressionStatement:;(Assignment:=(Identifier:e,Binary:-(Parenthesized:( )(Binary:&(Identifier:A,Identifier:b)),Identifier:x)))'],
  ['less = i < n;\nf(a < b, c > (d));\nf(a < b, c > ::d);\nsize = Map<String, Integer>::size;', 'ExpressionStatement:;(Assignment:=(Identifier:less,Binary:<(Identifier:i,Identifier:n)))\nExpressionStatement:;(MethodInvocation:()(Identifier:f,Binary:<(Identifier:a,Identifier:b),Binary:>(Identifier:c,Parenthesized:( )(Identifier:d))))\nExpressionStatement:;(MethodInvocation:()(Identifier:f,MemberReference:d(ParameterizedType:<>(Identifier:a,Identifier:b,Identifier:c))))\nExpressionStatement:;(Assignment:=(Identifier:size,MemberReference:size(ParameterizedType:<>(Identifier:Map,Identifier:String,Identifier:Integer))))'],
  ['Map<String, List<List<String>>> m = null;\nn = n >>> 1;', 'Variable:m(ParameterizedType:<>(Identifier:Map,Identifier:String,ParameterizedType:<>(Identifier:List,ParameterizedType:<>(Identifier:List,Identifier:String))),Literal:null)\nExpressionStatement:;(Assignment:=(Identifier:n,Binary:>>>(Identifier:n,Literal:1)))'],
  ['yield = 1;\nyield yield;\nyield (x) + 1;\nyield - 1;\nthis.yield(x);\nyield++;\nyield ++x;', 'ExpressionStatement:;(Assignment:=(Identifier:yield,Literal:1))\nYield:yield(Identifier:yield)\nYield:yield(Binary:+(Parenthesized:( )(Identifier:x),Literal:1))\nYield:yield(Literal:-1)\nExpressionStatement:;(MethodInvocation:()(MemberSelect:yield(Identifier:this),Identifier:x))\nExpressionStatement:;(Postfix:++(Identifier:yield))\nYield:yield(Unary:++(Identifier:x))'],
  ['for (int i = 0; i < n; i++) sum += a[i];\nfor (int x : a) sum += x;\nfor (i = n; i > 0; ) i--;', 'ForLoop:for ; ;(Start:(Variable:i(PrimitiveType:int,Literal:0)),Binary:<(Identifier:i,Identifier:n),Step:(ExpressionStatement:;(Postfix:++(Identifier:i))),ExpressionStatement:;(CompoundAssignment:+=(Identifier:sum,ArrayAccess:[](Identifier:a,Identifier:i))))\nEnhancedForLoop:for :(Variable:x(PrimitiveType:int),Identifier:a,ExpressionStatement:;(CompoundAssignment:+=(Identifier:sum,Identifier:x)))\nForLoop:for ; ;(Start:(ExpressionStatement:;(Assignment:=(Identifier:i,Identifier:n))),Binary:>(Identifier:i,Literal:0),Step:,ExpressionStatement:;(Postfix:--(Identifier:i)))'],
  ['Object o = (Map<String, List<? extends Number>>) x;\nf = (Map<String, List<Integer>> m, int... rest) -> m.size();', 'Variable:o(Identifier:Object,TypeCast:( )(ParameterizedType:<>(Identifier:Map,Identifier:String,ParameterizedType:<>(Identifier:List,ExtendsWildcard:? extends(Identifier:Number))),Identifier:x))\nExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:m(ParameterizedType:<>(Identifier:Map,Identifier:String,ParameterizedType:<>(Identifier:List,Identifier:Integer))),Variable:rest(ArrayType:[](PrimitiveType:int)),MethodInvocation:()(MemberSelect:size(Identifier:m)))))'],
  ['max = (a, b) -> a > b ? a : b;\nsum = (a, b) + 1;', null],
  ['x = (A[]) y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(ArrayType:[](Identifier:A),Identifier:y)))'],
  ['x = (A[]) -y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(ArrayType:[](Identifier:A),Unary:-(Identifier:y))))'],
  ['x = (List<A>) -y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(ParameterizedType:<>(Identifier:List,Identifier:A),Unary:-(Identifier:y))))'],
  ['x = (int[]) (y);', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(ArrayType:[](PrimitiveType:int),Parenthesized:( )(Identifier:y))))'],
  ['x = (A.B) y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(MemberSelect:B(Identifier:A),Identifier:y)))'],
  ['x = (A.B) ~y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(MemberSelect:B(Identifier:A),Unary:~(Identifier:y))))'],
  ['x = (a.b) + y;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:+(Parenthesized:( )(MemberSelect:b(Identifier:a)),Identifier:y)))'],
  ['x = (y) (z);', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(Identifier:y,Parenthesized:( )(Identifier:z))))'],
  ['x = (y)(z).f;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(Identifier:y,MemberSelect:f(Parenthesized:( )(Identifier:z)))))'],
  ['x = ((y)) z;', null],
  ['x = (char) + 1;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(PrimitiveType:char,Unary:+(Literal:1))))'],
  ['x = (int[]) + 1;', 'ExpressionStatement:;(Assignment:=(Identifier:x,TypeCast:( )(ArrayType:[](PrimitiveType:int),Unary:+(Literal:1))))'],
  ['f = () -> 1;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Literal:1)))'],
  ['f = () -> { return; };', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Block:{ }(Return:return))))'],
  ['f = (final A a) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:final a(Identifier:A),Identifier:a)))'],
  ['f = (int... a) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:a(ArrayType:[](PrimitiveType:int)),Identifier:a)))'],
  ['f = (var a, var b) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:a(Identifier:var),Variable:b(Identifier:var),Identifier:a)))'],
  ['f = (A.B<C>[] a, int b) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:a(ArrayType:[](ParameterizedType:<>(MemberSelect:B(Identifier:A),Identifier:C))),Variable:b(PrimitiveType:int),Identifier:a)))'],
  ['f = (a, b) -> (c, d) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:a,Variable:b,LambdaExpression:->(Variable:c,Variable:d,Identifier:a))))'],
  ['f = a -> b -> a < b;', 'ExpressionStatement:;(Assignment:=(Identifier:f,LambdaExpression:->(Variable:a,LambdaExpression:->(Variable:b,Binary:<(Identifier:a,Identifier:b)))))'],
  ['x = (int[]::new);', 'ExpressionStatement:;(Assignment:=(Identifier:x,Parenthesized:( )(MemberReference:new(ArrayType:[](PrimitiveType:int)))))'],
  ['x = (List<A>::new);', 'ExpressionStatement:;(Assignment:=(Identifier:x,Parenthesized:( )(MemberReference:new(ParameterizedType:<>(Identifier:List,Identifier:A)))))'],
  ['x = (A[]::new).b;', 'ExpressionStatement:;(Assignment:=(Identifier:x,MemberSelect:b(Parenthesized:( )(MemberReference:new(ArrayType:[](Identifier:A))))))'],
  ['x = (a < b & c > d);', 'ExpressionStatement:;(Assignment:=(Identifier:x,Parenthesized:( )(Binary:&(Binary:<(Identifier:a,Identifier:b),Binary:>(Identifier:c,Identifier:d)))))'],
  ['x = (a < b & c > (d));', 'ExpressionStatement:;(Assignment:=(Identifier:x,Parenthesized:( )(Binary:&(Binary:<(Identifier:a,Identifier:b),Binary:>(Identifier:c,Parenthesized:( )(Identifier:d))))))'],
  ['x = (a[1]) + (a.b);', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:+(Parenthesized:( )(ArrayAccess:[](Identifier:a,Literal:1)),Parenthesized:( )(MemberSelect:b(Identifier:a)))))'],
  ['b = a < c || c > d;', 'ExpressionStatement:;(Assignment:=(Identifier:b,ConditionalOr:||(Binary:<(Identifier:a,Identifier:c),Binary:>(Identifier:c,Identifier:d))))'],
  ['b = a < b >> c;', 'ExpressionStatement:;(Assignment:=(Identifier:b,Binary:<(Identifier:a,Binary:>>(Identifier:b,Identifier:c))))'],
  ['x = a.b.List<C, ? super D[]>::m;', 'ExpressionStatement:;(Assignment:=(Identifier:x,MemberReference:m(ParameterizedType:<>(MemberSelect:List(MemberSelect:b(Identifier:a)),Identifier:C,SuperWildcard:? super(ArrayType:[](Identifier:D))))))'],
  ['x = List<A>.B<C>[]::new;', 'ExpressionStatement:;(Assignment:=(Identifier:x,MemberReference:new(ArrayType:[](ParameterizedType:<>(MemberSelect:B(ParameterizedType:<>(Identifier:List,Identifier:A)),Identifier:C)))))'],
  ['x = a < 3;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:<(Identifier:a,Literal:3)))'],
  ['x = a < b.c.d;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:<(Identifier:a,MemberSelect:d(MemberSelect:c(Identifier:b)))))'],
  ['x = q[i < n] + List<A[]>::m;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:+(ArrayAccess:[](Identifier:q,Binary:<(Identifier:i,Identifier:n)),MemberReference:m(ParameterizedType:<>(Identifier:List,ArrayType:[](Identifier:A))))))'],
  ['A<B<C>> x;', 'Variable:x(ParameterizedType:<>(Identifier:A,ParameterizedType:<>(Identifier:B,Identifier:C)))'],
  ['A<B<C<D>>>[] x = y;', 'Variable:x(ArrayType:[](ParameterizedType:<>(Identifier:A,ParameterizedType:<>(Identifier:B,ParameterizedType:<>(Identifier:C,Identifier:D)))),Identifier:y)'],
  ['x >>= 2; y >>>= 3;', 'ExpressionStatement:;(CompoundAssignment:>>=(Identifier:x,Literal:2))\nExpressionStatement:;(CompoundAssignment:>>>=(Identifier:y,Literal:3))'],
  ['final A<B> a = b, c = d;', 'Variable:final a(ParameterizedType:<>(Identifier:A,Identifier:B),Identifier:b)\nVariable:final c(ParameterizedType:<>(Identifier:A,Identifier:B),Identifier:d)'],
  ['yield 1;', 'Yield:yield(Literal:1)'],
  ['yield (a);', 'Yield:yield(Parenthesized:( )(Identifier:a))'],
  ['yield (a, b) -> a;', 'Yield:yield(LambdaExpression:->(Variable:a,Variable:b,Identifier:a))'],
  ['yield () -> a;', 'Yield:yield(LambdaExpression:->(Identifier:a))'],
  ['yield.x = 1;', 'ExpressionStatement:;(Assignment:=(MemberSelect:x(Identifier:yield),Literal:1))'],
  ['yield[0] = 1;', 'ExpressionStatement:;(Assignment:=(ArrayAccess:[](Identifier:yield,Literal:0),Literal:1))'],
  ['yield: x();', 'LabeledStatement:yield:(ExpressionStatement:;(MethodInvocation:()(Identifier:x)))'],
  ['yield !a;', 'Yield:yield(Unary:!(Identifier:a))'],
  ['yield--;', 'ExpressionStatement:;(Postfix:--(Identifier:yield))'],
  ['yield --a;', 'Yield:yield(Unary:--(Identifier:a))'],
  ['yield();', null],
  ['yield(a, b);', null],
  ['yield List<A>::new;', 'Yield:yield(MemberReference:new(ParameterizedType:<>(Identifier:List,Identifier:A)))'],
  ['yield x;', 'Yield:yield(Identifier:x)'],
  ['for (;;) ;', 'ForLoop:for ; ;(Start:,Empty:,Step:,EmptyStatement:;)'],
  ['for (final A<B> a : b) f(a);', 'EnhancedForLoop:for :(Variable:final a(ParameterizedType:<>(Identifier:A,Identifier:B)),Identifier:b,ExpressionStatement:;(MethodInvocation:()(Identifier:f,Identifier:a)))'],
  ['for (a.b = 1, c(); ; ++d, e--) break;', 'ForLoop:for ; ;(Start:(ExpressionStatement:;(Assignment:=(MemberSelect:b(Identifier:a),Literal:1)),ExpressionStatement:;(MethodInvocation:()(Identifier:c))),Empty:,Step:(ExpressionStatement:;(Unary:++(Identifier:d)),ExpressionStatement:;(Postfix:--(Identifier:e))),Break:break)'],
  ['for (A[] a = b, c = d; ; ) continue x;', 'ForLoop:for ; ;(Start:(Variable:a(ArrayType:[](Identifier:A),Identifier:b),Variable:c(ArrayType:[](Identifier:A),Identifier:d)),Empty:,Step:,Continue:continue x)'],
  ['for (a[0] = 1; a < b; ) { }', 'ForLoop:for ; ;(Start:(ExpressionStatement:;(Assignment:=(ArrayAccess:[](Identifier:a,Literal:0),Literal:1))),Binary:<(Identifier:a,Identifier:b),Step:,Block:{ })'],
  ['if (a) b(); else if (c) d(); else { }', 'If:if(Identifier:a,ExpressionStatement:;(MethodInvocation:()(Identifier:b)),If:if(Identifier:c,ExpressionStatement:;(MethodInvocation:()(Identifier:d)),Block:{ }))'],
  ['while (a) b: while (c) break b;', 'WhileLoop:while(Identifier:a,LabeledStatement:b:(WhileLoop:while(Identifier:c,Break:break b)))'],
  ['new A(1).b();', 'ExpressionStatement:;(MethodInvocation:()(MemberSelect:b(NewClass:new(Identifier:A,Literal:1))))'],
  ['(a).b();', 'ExpressionStatement:;(MethodInvocation:()(MemberSelect:b(Parenthesized:( )(Identifier:a))))'],
  ['((A) a).b();', 'ExpressionStatement:;(MethodInvocation:()(MemberSelect:b(Parenthesized:( )(TypeCast:( )(Identifier:A,Identifier:a)))))'],
  ['"a".b();', 'ExpressionStatement:;(MethodInvocation:()(MemberSelect:b(Literal:a)))'],
  ['a + b;', null],
  ['a < b;', null],
  ['a.b;', null],
  ['a[1];', null],
  ['int a', null],
  ['x = ;', null],
  ['if (a) int b;', null],
  ['x = (a b) -> a;', 'ExpressionStatement:;(Assignment:=(Identifier:x,LambdaExpression:->(Variable:b(Identifier:a),Identifier:a)))'],
  ['x = (var a, int b) -> a;', null],
  ['x = (A) - ;', null],
  ['var a = 1, b = 2;', null],
  ['x = a instanceof A<B> c && c.d;', 'ExpressionStatement:;(Assignment:=(Identifier:x,ConditionalAnd:&&(InstanceOf:instanceof(Identifier:a,BindingPattern:c(ParameterizedType:<>(Identifier:A,Identifier:B))),MemberSelect:d(Identifier:c))))'],
  ['x = a ? b -> c : (d) -> e;', 'ExpressionStatement:;(Assignment:=(Identifier:x,ConditionalExpression:? :(Identifier:a,LambdaExpression:->(Variable:b,Identifier:c),LambdaExpression:->(Variable:d,Identifier:e))))'],
  ['x = a ? (b) : (c);', 'ExpressionStatement:;(Assignment:=(Identifier:x,ConditionalExpression:? :(Identifier:a,Parenthesized:( )(Identifier:b),Parenthesized:( )(Identifier:c))))'],
  ['x = a ? (b) -> c : d;', 'ExpressionStatement:;(Assignment:=(Identifier:x,ConditionalExpression:? :(Identifier:a,LambdaExpression:->(Variable:b,Identifier:c),Identifier:d)))'],
  ['x = -1 - -1;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:-(Literal:-1,Literal:-1)))'],
  ['x = !(a) & ~(b);', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:&(Unary:!(Parenthesized:( )(Identifier:a)),Unary:~(Parenthesized:( )(Identifier:b)))))'],
  ['x = new A<>(b)[1];', 'ExpressionStatement:;(Assignment:=(Identifier:x,ArrayAccess:[](NewClass:new(ParameterizedType:<>(Identifier:A),Identifier:b),Literal:1)))'],
  ['x = new int[a][b][];', 'ExpressionStatement:;(Assignment:=(Identifier:x,NewArray:new [](ArrayType:[](PrimitiveType:int),Identifier:a,Identifier:b)))'],
  ['x = new A<B>.C();', 'ExpressionStatement:;(Assignment:=(Identifier:x,NewClass:new(MemberSelect:C(ParameterizedType:<>(Identifier:A,Identifier:B)))))'],
  ['x += y = z -= 1;', 'ExpressionStatement:;(CompoundAssignment:+=(Identifier:x,Assignment:=(Identifier:y,CompoundAssignment:-=(Identifier:z,Literal:1))))'],
  ['x = a - b - c * d % e + f << 1;', 'ExpressionStatement:;(Assignment:=(Identifier:x,Binary:<<(Binary:+(Binary:-(Binary:-(Identifier:a,Identifier:b),Binary:%(Binary:*(Identifier:c,Identifier:d),Identifier:e)),Identifier:f),Literal:1)))'],
];

describe('parsing with lookahead', () => {
  it.each(REAL)('gives the answer of javac: %s', (source, tree) => {
    const { statements, error } = analyze(source);
    expect(error ? null : statements.map(show).join('\n')).toBe(tree);
  });
  it('tells what a parenthesis means, and by which Token', () => {
    expect(last('a = (x) + 1;', 'paren')).toEqual(['parens', 3]);
    expect(last('b = (x) y;', 'paren')).toEqual(['cast', 3]);
    expect(last('c = (x) -> y;', 'paren')).toEqual(['untyped', 3]);
    expect(last('d = (String x) -> y;', 'paren')).toEqual(['typed', 2]);
    expect(last('a = (int) -1;', 'paren')).toEqual(['cast', 2]);
    expect(last('a = (x) -1;', 'paren')).toEqual(['parens', 3]);
    expect(last('a = (1);', 'paren')).toEqual(['parens', 1]);
  });
  it('looks as far as needed: the distance grows with the type', () => {
    for (const count of [1, 4, 50]) expect(last(`x = (${Array.from({ length: count }, (_, at) => `A${at}`).join(' & ')}) y;`, 'paren')).toEqual(['cast', 2 * count + 1]);
    expect(last('o = (Map<String, List<? extends Number>>) x;', 'paren')).toEqual(['cast', 11]);
  });
  it('tells a comparison from type arguments', () => {
    expect(last('x = i < n;', 'angle')).toEqual(['less', 2]);
    expect(last('f(a < b, c > (d));', 'angle')).toEqual(['less', 5]);
    expect(last('f(a < b, c > ::d);', 'angle')).toEqual(['generic', 5]);
  });
  it('cuts >> only where type arguments end', () => {
    const { decisions, tokens } = analyze('Map<String, List<List<A>>> m = x >>> 1;');
    expect(decisions.filter(({ kind }) => kind === 'split').map(({ text }) => text)).toEqual(['>>>', '>>']);
    // The Tokens of the scanner stay as they were.
    expect(tokens.filter(({ text }) => text === '>>>')).toHaveLength(2);
  });
  it('takes yield for a keyword only in front of a value', () => {
    expect(last('yield = 1;', 'yield')).toEqual(['word', 1]);
    expect(last('yield x;', 'yield')).toEqual(['statement', 1]);
    expect(last('yield++;', 'yield')).toEqual(['word', 2]);
    expect(last('yield ++x;', 'yield')).toEqual(['statement', 2]);
    expect(last('yield (x) + 1;', 'yield')).toEqual(['statement', 4]);
    expect(last('yield (a, b) -> a;', 'yield')).toEqual(['statement', 6]);
    expect(analyze('yield(a, b);').error?.message).toContain('this.yield');
  });
  it('never looks ahead where the names read so far fit every reading', () => {
    const { decisions } = analyze('user = 1; User user; user: x = 2; List<A> b; a[0] = 1; A[] c; for (A a : b) ; for (int i = 0; ; ) ;');
    expect(decisions.map(({ ahead }) => ahead).every((ahead) => ahead === 0)).toBe(true);
    expect(decisions.filter(({ kind }) => kind === 'start').map(({ answer }) => answer)).toEqual(['expression', 'declaration', 'label', 'expression', 'declaration', 'expression', 'declaration', 'declaration']);
    expect(decisions.filter(({ kind }) => kind === 'for').map(({ answer }) => answer)).toEqual(['each', 'steps']);
  });
  it('counts what trying the readings in turn would have read in vain', () => {
    // The cast fails at the third Token, the typed parameters at the second, the plain ones at the third.
    const { decisions } = analyze('a = (x) + 1;');
    expect(decisions.map(({ wasted }) => wasted)).toEqual([4, 8]);
  });
  it('explains a wrong guess', () => {
    const { frames, error } = analyze('sum = (a, b) + 1;');
    expect(error?.message).toBe('这里要写 ->，现在是 +。');
    expect(frames.at(-1)).toMatchObject({ phase: 'error', stop: 7 });
    expect(frames.at(-1)!.message).toContain('断定它是 lambda 的参数');
    expect(analyze('x = 1 2;').frames.at(-1)!.message).not.toContain('lambda');
  });
});

describe('the steps', () => {
  it('has a step for the Tokens, every decision, every statement and the sum', () => {
    const { frames, decisions, statements } = analyze('int b = a + 10;\nreturn b;');
    expect(frames.map(({ phase }) => phase)).toEqual(['tokens', 'decision', 'tree', 'decision', 'tree', 'sum']);
    expect(decisions).toHaveLength(2);
    expect(statements.map(({ kind }) => kind)).toEqual(['Variable', 'Return']);
  });
  it('names the node that came out of a decision', () => {
    const { frames } = analyze('d = (A & B) x;');
    expect(frames.find(({ decision }) => decision?.kind === 'paren')?.result?.kind).toBe('TypeCast');
  });
  it.each(lookaheadPresets.map((preset) => [preset.id, preset.code]))('runs the example %s', (id, code) => {
    const { frames, error } = analyze(code);
    expect(Boolean(error)).toBe(id === 'la-wrong');
    expect(frames.length).toBeLessThan(40);
    for (const frame of frames) expect(`${frame.title}${frame.message}`).not.toMatch(/undefined|NaN|\{#/);
  });
  it('answers the exercise', () => {
    expect(analyze('x = (A & B & C & D) y;').spread.at(-1)?.ahead).toBe(9);
  });
});

describe('input that is not accepted', () => {
  it.each([
    ['', '至少要写一条语句'], ['/* a', '注释没有结束'], ['a = "x', '要在同一行里结束'], ['a = 07;', '只能写成十进制'], ['a = 1 # 2;', '不认识字符 #'],
    [`${'a();'.repeat(120)}`, `最多 ${LA_LIMITS.tokens} 个`], ['a'.repeat(LA_LIMITS.source + 1), `最多 ${LA_LIMITS.source} 个字符`],
  ])('refuses %j', (source, message) => { expect(refused(source).message).toContain(message); });
  it.each([
    [`x = ${'('.repeat(60)}y${')'.repeat(60)};`, '嵌套太深'], ['try { }', '没有做 try'], ['x = new A() { };', '没有做 匿名类'], ['else a();', '前面没有 if'], ['{ a();', '现在是 程序的结尾'], ['int[] a = { 1 };', '数组初值'], ['int a[];', '写在变量名后面的 []'],
  ])('stops with a message: %s', (source, message) => { expect(analyze(source).error?.message).toContain(message); });
  it('survives any mixture of Tokens', () => {
    const words = ['(', ')', '<', '>', '>>', ',', '.', '&', '->', '::', '[', ']', 'a', 'B', 'int', '+', '-', '?', ':', ';', '...', '1', '=', 'yield', 'for', 'if', 'new', 'final', 'instanceof', '{', '}'];
    let seed = 7;
    const next = (count: number) => { seed = (seed * 48271) % 2147483647; return seed % count; };
    for (let run = 0; run < 3000; run++) {
      const { frames, decisions } = analyze(Array.from({ length: 1 + next(16) }, () => words[next(words.length)]).join(' '));
      expect(['sum', 'error']).toContain(frames.at(-1)!.phase);
      for (const one of decisions) expect(one.readings).toContain(one.answer);
    }
  });
});
