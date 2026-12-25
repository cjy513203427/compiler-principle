import { describe, expect, it } from 'vitest';
import { symtabPresets } from '../content/symtab';
import { analyzeSymtab, classPath, lineOf, MODES, type ClassSym, type Mode, type Sym, type SymtabAnalysis } from './symtab';
import { SY_LIMITS } from './symtablang';

const analysis = (source: string): SymtabAnalysis => { const result = analyzeSymtab(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeSymtab(source); if (result.ok) throw new Error('no issue'); return result.issue; };
const preset = (id: string) => symtabPresets.find((item) => item.id === id)!.code;
const hash = (text: string) => { let sum = 0xcbf29ce484222325n; for (const char of text) sum = ((sum ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n) & 0xffffffffffffffffn; return sum.toString(16).padStart(16, '0'); };
const flat = (of: ClassSym): string => classPath(of).replaceAll('.', '$');
/** A declaration written like the log of the changed javac. */
const written = (sym?: Sym, builtin?: string) => (builtin ? `class java.lang.${builtin}` : !sym ? 'ERR' : sym.kind === 'class' ? `class ${flat(sym)}` : `${sym.kind} ${sym.name} in ${flat(sym.owner!)}${sym.kind === 'local' || sym.kind === 'param' ? ` @${sym.at.start}` : ''}`);
const errors = (source: string) => analysis(source).errors.map((error) => `${error.at.start} ${error.key}`).join(', ');
/** What a name is bound to in the given line. */
const bound = (source: string, name: string, line: number, mode: Mode = 'javac') => analysis(source).rows.filter((row) => row.name === name && lineOf(source, row.at.start) === line).map((row) => row.results[mode]).join(' / ');
const summary = (source: string) => Object.fromEntries(analysis(source).summary.map((row) => [row.mode, [row.errors, row.missing, row.other]]));

/**
 * The presets and random programs, checked by javac of JDK 21.0.13, which was changed to print every lookup:
 * the errors with their positions, the number of names, and a hash of "name position declaration" for each of them.
 */
const REAL: [source: string, errors: string, names: number, bindings: string][] = [
  ["public class MyClass1 {\n  MyClass2 a;\n}\n\nclass MyClass2 {\n  MyClass1 back;\n  int size = 3;\n}",
    '', 2, '91a307a7ed2a3cff'],
  ["public class RefResolve extends RefResolveParent {\n  int a = 2;\n  void foo(int d) {\n    int b = a + f;\n    int a = 3;\n    int c = a + 10;\n  }\n}\n\nclass RefResolveParent {\n  int f = 4;\n}",
    '', 4, '601ccb521834308c'],
  ["public class RefResolve extends RefResolveParent {\n  // int a = 2;\n  void foo(int d) {\n    int b = a + f;\n    int a = 3;\n    int c = a + 10;\n  }\n}\n\nclass RefResolveParent {\n  int f = 4;\n}",
    '99 cant.resolve', 4, '9925dcd9a70f0c26'],
  ["public class ScopeTest {\n  public int foo(int a) {\n    if (a > 0) {\n      int x = a;\n      return x;\n    } else {\n      int x = -a;\n      return x;\n    }\n  }\n}",
    '', 5, 'a17544ecb74a994c'],
  ["public class TypeCheck {\n  int a = \"Hello\";\n  String s = \"Hello \" + 2;\n  boolean same = a == s;\n\n  int twice(int n) {\n    if (n) {\n      return n + n;\n    }\n    return twice(s);\n  }\n}",
    '35 prob.found.req, 90 operator.cant.be.applied.1, 126 prob.found.req, 174 prob.found.req', 8, '69d487d51e0a9a9c'],
  ["class MyClass3 {\n  int n;\n  MyClass3(int a) {\n    n = a;\n  }\n}\n\nclass MyClass4 extends MyClass3 {\n  MyClass4(int a) {\n    super(a);\n  }\n}\n\nclass MyClass5 extends MyClass3 {\n  int twice = n + n;\n}",
    '139 cant.apply.symbol', 7, 'ca4aafeabc171870'],
  ["class Outer {\n  int x = 1;\n  static int count = 0;\n\n  void show(int n) {\n    count = count + n;\n  }\n\n  class Inner {\n    int y = x;\n    void show(String s) {\n      show(3);\n    }\n  }\n\n  static class Nested {\n    int y = x + count;\n    Inner i = new Inner();\n  }\n}",
    '169 prob.found.req, 220 non-static.cant.be.ref, 245 non-static.cant.be.ref', 10, 'a3188759ff80db5c'],
  ["class Order {\n  int first = second + 1;\n  int third = this.second;\n  int second = 2;\n\n  int sum() {\n    return first + last;\n  }\n  int last = sum();\n}",
    '28 illegal.forward.ref', 5, '33874df832bb205a'],
  ["class B { static class N extends B { A c = y; }\n  int b;\n  B c = !6;\n  N a = a + this.b.b; }\nclass A extends B { static class N { static int n() { int x = (b.p()); return c; String y = b; }\n  static int b = a; }\n  B p() { while (7 - y) { n(); { B x = 7; int x; int x = 8 + 4; } } return \"s\" * \"s\"; }\n  int m(B a, int b) { { int x = 1 == 3; while (c) { B c = b; boolean a = this.a + A.c; int x = false == 2; } } } }",
    '43 cant.resolve, 65 operator.cant.be.applied, 77 illegal.self.ref, 87 cant.deref, 157 cant.deref, 171 non-static.cant.be.ref, 185 prob.found.req, 207 non-static.cant.be.ref, 233 cant.resolve, 238 cant.resolve, 251 prob.found.req, 258 already.defined, 265 already.defined, 291 operator.cant.be.applied.1, 334 prob.found.req, 347 prob.found.req, 358 prob.found.req, 369 already.defined, 383 non-static.cant.be.ref, 380 operator.cant.be.applied.1, 391 already.defined, 401 incomparable.types', 24, '2fd98eaee00a1e6e'],
  ["class A { int p() { N a; c = (c - 5); } }\nclass B extends N { static int c = -\"s\";\n  int p() { int x = y.m() != x; } }\nclass C extends N { static int b = 1 == 1;\n  M c;\n  M a = x;\n  int x;\n  static A q(int b) { q(); M y = a; } }",
    '58 cant.resolve, 135 cant.resolve, 164 cant.resolve, 171 cant.resolve, 20 cant.resolve, 25 cant.resolve, 30 cant.resolve, 77 operator.cant.be.applied, 103 cant.resolve, 156 prob.found.req, 177 illegal.forward.ref, 211 cant.apply.symbol, 216 cant.resolve, 222 non-static.cant.be.ref', 14, '0ff66541bf8330a0'],
  ["class A { class M { int c; }\n  M p(String y, int c) { int x = y; }\n  static int m(int a, int y) { int a = 7; }\n  static int n(B x) { x = 5 + 7; } }\nclass B { B(A b) { super(); this.a = D.q() + (a); }\n  int c;\n  static int n(B a) { System.out.println(); a = 4 < 8; while (a * c) { String y = c; boolean b = b.n(true); } }\n  int x = y + new N(x); }\nclass C { int a = b && zz.b.a;\n  M p(String a, int x) { if (!b) { x = new B(); } int a; } }\nclass D extends Zed { static int a; }",
    '380 cant.resolve, 455 cant.resolve, 62 prob.found.req, 102 already.defined, 139 prob.found.req, 180 cant.resolve, 186 cant.resolve, 194 cant.resolve, 259 prob.found.req, 275 non-static.cant.be.ref, 273 operator.cant.be.applied.1, 291 non-static.cant.be.ref, 307 cant.deref, 331 cant.resolve, 339 cant.resolve, 341 illegal.self.ref, 365 cant.resolve, 372 doesnt.exist, 408 cant.resolve, 417 cant.apply.symbol, 432 already.defined', 29, '0a7a27f051f809a5'],
  ["class B extends Zed { static String p() { int zz = b; int b; }\n  void m() { int c; int a = new A(b); }\n  int b = false && 4; }\nclass A extends B { int a = 2 || 8;\n  String x = 0;\n  static int b = \"s\";\n  void m() { System.out.println(); y = b + m(); } }",
    '16 cant.resolve, 51 non-static.cant.be.ref, 91 cant.apply.symbol, 119 operator.cant.be.applied.1, 157 operator.cant.be.applied.1, 176 prob.found.req, 196 prob.found.req, 236 cant.resolve, 245 void.not.allowed.here', 11, '9177bf2e51ea1c0a'],
  ["class C { int m() { System.out.println(this); int y; }\n  static boolean c = \"s\";\n  int n(boolean a, int b) { this.b = this; boolean b = y; }\n  class M { int p() { this.b = this; }\n  int q(int x) { b = a + c; if (this) { M y = a || 0; x = q(1); } System.out.println((y)); } }\n  B a = this; }\nclass B extends C { B() { super(a == 6, new N());  } }\nclass A extends C { B a;\n  int a = true != m(); }",
    '377 already.defined, 76 prob.found.req, 113 cant.resolve, 132 already.defined, 136 cant.resolve, 167 cant.resolve, 197 cant.resolve, 203 operator.cant.be.applied.1, 212 prob.found.req, 228 operator.cant.be.applied.1, 266 cant.resolve, 283 prob.found.req, 323 cant.ref.before.ctor.called, 325 operator.cant.be.applied.1, 335 cant.resolve, 386 incomparable.types', 20, '6ccebda956b3bf0e'],
  ["class A { static N n() { return a < x; System.out.println(!x); }\n  A c = x;\n  int x; }\nclass B extends Zed { static N b = b;\n  int p(int x) { boolean c; this.a = (b); } }",
    '17 cant.resolve, 103 cant.resolve, 116 cant.resolve, 32 cant.resolve, 36 non-static.cant.be.ref, 59 non-static.cant.be.ref, 58 operator.cant.be.applied, 73 illegal.forward.ref, 122 illegal.self.ref, 157 cant.resolve', 12, '97c67a314ef04ad9'],
  ["class A { int a = B.m();\n  static int p(M b) { if (b) { String b = \"s\"; } int b = new N(); int c = false + c; }\n  int c = \"s\" + 5; }\nclass B { int b = \"s\"; }\nclass C { static int p(M b) { while (b) { M a = b.m() == new C(); } int a = p(\"s\" - c); }\n  String c;\n  int n(int x, B y) { System.out.println(1 + y); } }\nclass A extends B { int b; }",
    '313 duplicate.class, 40 cant.resolve, 181 cant.resolve, 19 cant.resolve, 86 cant.resolve, 105 operator.cant.be.applied.1, 126 prob.found.req, 151 prob.found.req, 200 cant.resolve, 242 non-static.cant.be.ref, 240 operator.cant.be.applied.1, 303 operator.cant.be.applied.1', 18, 'a7aa1c42183651ed'],
  ["class A { static int a;\n  A() { super(); return; int y = 7; y.y = N.a.c != c; }\n  int b; }\nclass B extends A { static class N { int n() { System.out.println(); }\n  static M q(boolean a, M c) { return b; a.c = new N() + b; } } }",
    '186 cant.resolve, 171 cant.resolve, 61 cant.deref, 67 doesnt.exist, 75 cant.resolve, 200 non-static.cant.be.ref, 204 cant.deref, 219 non-static.cant.be.ref, 217 operator.cant.be.applied.1', 11, '4dc986fd4676de06'],
  ["class E extends Zed { class N { int a = new D(x);\n  static void q(int b, int x) { System.out.println(this); while (3) { M a; } B x = zz + true; }\n  int m() { a = x.b; int y = false; p(); }\n  int x = q(b, b, N.q(c, a)); }\n  int c = a.m() < 2;\n  M n(C y, int c) { y = this; while (b) { int x = y; } int x = 7; } }\nclass D { static int a = y;\n  static String b = m(); }\nclass C extends D { static int p() { M b; m(); boolean y; }\n  static Zed c = 4 < p(4); }\nclass B { int c = b;\n  static int p() { return 3; String a; { int a; } } }\nclass A { C b = b;\n  static int p() { while (b < y) { M x; m(); C x; } } }",
    '16 cant.resolve, 244 cant.resolve, 436 cant.resolve, 46 illegal.forward.ref, 40 cant.apply.symbol, 101 non-static.cant.be.ref, 115 prob.found.req, 120 cant.resolve, 129 already.defined, 133 cant.resolve, 163 cant.deref, 175 prob.found.req, 182 cant.resolve, 201 cant.resolve, 204 cant.resolve, 210 void.not.allowed.here, 231 cant.resolve, 266 prob.found.req, 279 cant.resolve, 292 prob.found.req, 337 cant.resolve, 360 cant.resolve, 404 cant.resolve, 409 cant.resolve, 448 cant.apply.symbol, 474 cant.resolve, 522 already.defined, 547 illegal.self.ref, 576 non-static.cant.be.ref, 580 cant.resolve, 585 cant.resolve, 590 cant.resolve', 40, '74c06888a73f32fd'],
  ["class A extends M { boolean b; }\nclass B extends N { static int n() { B y = \"s\"; int c = !y; String c = 5 + c; }\n  static class M { void p(boolean c) { this.y = new A(); { this.c = p(true != 6); while (x) { n(); int y = 8; } } }\n  static int c = 3;\n  static N q(N c, int x) { int b = new M(); a = 0 < (5); } }\n  int b; }\nclass A { A() { return this; { int c; N x = 0 && q(\"s\", x); } }\n  void p(boolean b) { y = this; { { int x = (5) && 4; int y = 2 && 2; n(); } } }\n  static Zed c; }",
    '321 duplicate.class, 16 cant.resolve, 49 cant.resolve, 262 cant.resolve, 258 cant.resolve, 76 prob.found.req, 89 operator.cant.be.applied, 100 already.defined, 156 cant.resolve, 188 incomparable.types, 182 prob.found.req, 202 cant.resolve, 284 prob.found.req, 293 cant.resolve', 16, '4ca9dab43dc3a0a7'],
  ["class B { static int a = 7;\n  static void n(int b) { p(); } }\nclass A { M a = b;\n  A() { super(this); String b; }\n  int q(B c, M b) { int a = new B() + (b); System.out.println(x - x); B x; }\n  static class N extends B { int c = a;\n  A b = new M() * y.y;\n  static void n(int x) { b = 5 || B.q(6, x); }\n  static class M { int c = x + 2;\n  int p() { A a = 1 + q(c, x); } } } }",
    '72 cant.resolve, 127 cant.resolve, 53 cant.resolve, 78 cant.resolve, 95 cant.ref.before.ctor.called, 89 cant.apply.symbol, 176 cant.resolve, 180 cant.resolve, 249 cant.resolve, 279 non-static.cant.be.ref, 289 cant.resolve, 328 cant.resolve, 362 cant.resolve', 26, 'a719773e13f23a40'],
  ["class A extends N { N c = c; }\nclass B { N a = a;\n  A a;\n  static class N extends B { static int a = this.x;\n  int a;\n  N(M x) { p(); y = n(this, 5); this.c = 8 == a; }\n  static boolean c = M.M.y < 6;\n  static int p() { int x; } } }",
    '16 cant.resolve, 20 cant.resolve, 54 already.defined, 115 already.defined, 122 cant.resolve, 26 illegal.self.ref, 47 illegal.self.ref, 101 non-static.cant.be.ref, 105 cant.resolve, 134 cant.resolve, 138 cant.resolve, 191 doesnt.exist', 15, 'b4304a5b03b92eb8'],
  ["class C { void q() { c = b; }\n  static class N extends A { static int b = (b) - q();\n  static int x = new N(); } }\nclass B extends N { B() { int y = !zz; }\n  N c; }\nclass A { void q() { if (false) { while (y - a) { M b = 7 < false; } n(7, a); } String a = new C(); if (q()) { B x = this; { A b = 0 == b.a.y; } } }\n  static boolean c; }",
    '131 cant.resolve, 158 cant.resolve, 21 cant.resolve, 25 cant.resolve, 206 cant.resolve, 210 cant.resolve, 215 cant.resolve, 223 operator.cant.be.applied.1, 239 cant.resolve, 256 prob.found.req, 270 prob.found.req, 282 prob.found.req, 302 cant.resolve, 75 illegal.self.ref, 80 non-static.cant.be.ref, 81 void.not.allowed.here, 102 prob.found.req, 150 cant.resolve', 21, '7d609a02b1d2348d'],
  ["class A { static void p(C x) { a = (1) < m(a, 6); a = y * y; }\n  N a;\n  static N x = y; }\nclass B { static void q(int a, int a) { int y = m(c, \"s\") * c; n(8); c = 1; } }\nclass C { static D a = c;\n  static int c;\n  static M y = m(b, x + 3);\n  static int b = -x;\n  C(int c) { super(); c = y == new M(); M y = b; N a = a; } }\nclass D { int b = 5;\n  static int a;\n  D(int c) { super(new A(y.M.b)); String a = 1 || new N(); }\n  B y;\n  static void q(int b, int c) { int b; { c = c; } y.zz = new M(); } }",
    '65 cant.resolve, 79 cant.resolve, 221 cant.resolve, 125 already.defined, 31 non-static.cant.be.ref, 43 non-static.cant.be.ref, 50 non-static.cant.be.ref, 54 cant.resolve, 58 cant.resolve, 85 cant.resolve, 193 illegal.forward.ref, 229 illegal.forward.ref, 232 cant.resolve, 258 cant.resolve, 296 cant.resolve, 301 cant.resolve, 310 cant.resolve, 385 cant.ref.before.ctor.called, 386 cant.resolve, 414 cant.resolve, 464 already.defined, 478 non-static.cant.be.ref, 479 cant.resolve, 489 cant.resolve, 140 cant.resolve, 150 cant.resolve, 153 cant.resolve, 159 cant.resolve', 40, 'd4e94c324b4e96ee'],
  ["class C extends Zed { int b = (b);\n  static void n(int y) { int c = a - 3; System.out.println(y); return; }\n  int a;\n  int y = x; }\nclass B extends C { B(int y) { y.x = M.q(); x = c; } }\nclass A { M a = -a;\n  C x = new C() != true;\n  C c;\n  void m(int b, N c) { A a = 0 != (false); b = new M(2); }\n  static int q() { boolean x; } }",
    '16 cant.resolve, 197 cant.resolve, 255 cant.resolve, 31 illegal.self.ref, 68 non-static.cant.be.ref, 127 cant.resolve, 164 cant.deref, 169 cant.resolve, 176 cant.resolve, 180 cant.resolve, 204 illegal.self.ref, 223 operator.cant.be.applied.1, 270 incomparable.types, 290 cant.resolve', 20, '5afef1d6ffceaec9'],
  ["class A { int m() { B a; a = N.n(); b = 8; }\n  A(int b) {  }\n  N a = a;\n  static int p(int a, boolean x) { y = 4; System.out.println(c); int x = N.M.x || \"s\"; } }\nclass B { B(int x) { super(); N y = !new B(); n(); c = 0; }\n  M q() { System.out.println((\"s\")); }\n  int m() { while (this) { int y = b; } y = 4; b = q() && a; } }",
    '63 cant.resolve, 225 cant.resolve, 29 cant.resolve, 36 cant.resolve, 69 illegal.self.ref, 107 cant.resolve, 133 cant.resolve, 141 already.defined, 146 doesnt.exist, 193 cant.resolve, 200 cant.apply.symbol, 209 cant.resolve, 214 cant.resolve, 281 prob.found.req, 297 cant.resolve, 302 cant.resolve, 309 cant.resolve, 320 cant.resolve', 21, '77fe9771f3b60e5f'],
  ["class B { static A n(int y) { if (4) { System.out.println(y); } else { if (c) { this.b = \"s\"; int a = x; } } q(); q(); }\n  static int c;\n  int m(int a, int b) { { y = a == b; boolean c = b + a.n(a); c = 8 != (x); } }\n  static M b = 0;\n  int x; }\nclass A { String b = M.c; }\nclass A { static int q() { A zz; return new N(5); }\n  static class M { static class N { N() { { zz = 1; System.out.println(n(a)); } m(x, y); }\n  B a = b;\n  static int q() { b = true == m(y, c); boolean b = 6 + 7; } }\n  static String c;\n  String x = c - (c);\n  void p(boolean a) { M x = p(x - y); } } }",
    '274 duplicate.class, 226 cant.resolve, 34 prob.found.req, 75 prob.found.req, 80 non-static.cant.be.ref, 102 non-static.cant.be.ref, 109 cant.resolve, 114 cant.resolve, 163 cant.resolve, 192 cant.deref, 267 cant.resolve', 19, '687252ae3549caf5'],
  ["class A extends D { static String b;\n  String x = -b; }\nclass B { B() { super(); String c = 2; p(c, 5 == false); }\n  static int a;\n  int p(int a, int y) { int x; } }\nclass C extends M { N b = this; }\nclass D extends Zed { int a; }",
    '216 cant.resolve, 182 cant.resolve, 186 cant.resolve, 50 operator.cant.be.applied, 92 prob.found.req, 102 incomparable.types, 97 prob.found.req', 10, 'dfc780d185a46be7'],
  ["class A extends B { M b = 0 && a;\n  A(M y) { super(y || M.n(b, c)); return; { y = 7; } } }\nclass B extends N { class M extends B { int n(M b, A x) { n(a == 6, 4 + x); { int c = (7) || this.m(6); } } }\n  int c = x && p(a);\n  boolean b;\n  class N { M m(int x) { System.out.println(\"s\" == 5); }\n  int q() { if (2 + 3) { int a = \"s\" && new A(); } zz = q() || new A(); }\n  B a = p(x * b);\n  boolean c; } }",
    '107 cant.resolve, 151 cant.resolve, 161 operator.cant.be.applied.1, 188 cant.resolve, 211 cant.resolve, 218 cant.resolve, 283 operator.cant.be.applied.1, 310 prob.found.req, 332 cant.apply.symbol, 343 cant.resolve, 355 cant.apply.symbol, 376 cant.resolve, 31 cant.resolve, 60 cant.ref.before.ctor.called, 63 cant.ref.before.ctor.called, 82 prob.found.req', 31, 'c5760601aacc1509'],
  ["class A { class M extends N { void q() { p(); this.b = c || 4; }\n  static A c = !new M();\n  M() { String y = new M(); B y = 1; if (a || y) { c = y.a.y; boolean y = x; } }\n  static class N { N() { this.b = this; { String y; } A x = y + q(); }\n  int n() { b = (b) || 3; }\n  int m(N y) { return 7 + 3; }\n  void q() { int x = this.b.b; p(); System.out.println(3); } } }\n  int c = (a) + m(3); }\nclass B { static boolean c;\n  int n() { if (new A()) { if (4) { y = 3; } this.c = a == M.m(\"s\"); { n(); String y = false; p(); } } if (y) { String b = 3 || 2; int a = this; } else { int b = m(4, 6); } } }",
    '26 cant.resolve, 41 cant.resolve, 50 cant.resolve, 57 operator.cant.be.applied.1, 81 non-static.cant.be.ref, 80 operator.cant.be.applied, 109 prob.found.req, 120 already.defined, 124 prob.found.req, 131 cant.resolve, 146 cant.resolve, 160 already.defined, 164 cant.resolve, 200 cant.resolve, 231 cant.resolve, 236 void.not.allowed.here, 254 cant.resolve, 259 cant.resolve, 326 cant.resolve, 332 cant.resolve, 377 cant.resolve, 382 cant.resolve, 434 prob.found.req, 449 prob.found.req, 454 cant.resolve, 472 cant.resolve, 477 cant.resolve, 505 prob.found.req, 512 cant.resolve, 525 cant.resolve, 543 operator.cant.be.applied.1, 557 prob.found.req, 580 cant.resolve', 39, '6a8b9c5d17a46dbc'],
  ["class C { B a;\n  boolean b = y && 5;\n  static int m(C x) { boolean a; y = c.p(); n(); }\n  boolean y = b.a;\n  N n() { { return q(c); return this.c; c = 8; } while (1 || 4) { { boolean y = b; } } } }\nclass B extends C { static int c = a + a;\n  B x = c; }\nclass A { static String b = q(x) + this;\n  static int p() { a = (p()); C y; }\n  int q(int a) { { int c; } int b = -\"s\"; }\n  N n() { return b; x = new A() + this; }\n  static int m(C c) { System.out.println(b + x); } }",
    '109 cant.resolve, 377 cant.resolve, 29 illegal.forward.ref, 31 operator.cant.be.applied.1, 70 non-static.cant.be.ref, 74 cant.resolve, 81 non-static.cant.be.ref, 103 cant.deref, 128 cant.resolve, 143 cant.resolve, 147 cant.resolve, 165 operator.cant.be.applied.1, 233 non-static.cant.be.ref, 237 non-static.cant.be.ref, 235 operator.cant.be.applied.1, 248 prob.found.req, 283 cant.resolve, 288 non-static.cant.be.ref, 313 cant.resolve, 367 operator.cant.be.applied, 395 cant.resolve, 407 operator.cant.be.applied.1, 462 cant.resolve', 32, '753002dd591d5a95'],
  ["class C extends Zed { static A p() { q(this, b < b); }\n  C() { super();  }\n  static class M extends A { int a;\n  A c;\n  B a = p() + 3; }\n  N c = c; }\nclass B { int n(int a) { if (m(3, y)) { this.x = b; int a = 6; return zz.a; } else { int y = 0; a.a = (\"s\"); } } }\nclass A { static int m(int y, String a) { while (a) { m(c.a, x != zz); int b = 0; if (a) { boolean c = 7; } } }\n  N a = new C() + this;\n  int c = true != 4; }",
    '16 cant.resolve, 139 cant.resolve, 379 cant.resolve, 122 already.defined, 39 non-static.cant.be.ref, 45 cant.resolve, 49 cant.resolve, 314 prob.found.req, 321 non-static.cant.be.ref, 322 cant.deref, 326 cant.resolve, 331 cant.resolve, 351 prob.found.req, 368 prob.found.req, 393 operator.cant.be.applied.1, 416 incomparable.types, 130 operator.cant.be.applied.1, 145 illegal.self.ref, 184 cant.resolve, 194 cant.resolve, 199 cant.resolve, 206 already.defined, 220 cant.resolve, 247 cant.deref', 26, '906105b6f4bad288'],
  ["class A { boolean b = x != 6;\n  static int a = b;\n  static class N { class M extends N { M p(int a, boolean x) { { m(); q(); int b = c.n() + a; } String b = N.c; } }\n  int c = !this; } }\nclass B extends C { class N { static M c = y + 7;\n  int a;\n  D b;\n  E y = !2;\n  static String a = b; }\n  static E c;\n  int b;\n  static int m() { p(0 == x, c + 0); }\n  String y = new M(); }\nclass C { C() { super(); Zed b = y.c; { c = x; } a = \"s\"; } }\nclass D { static int c = b.b.zz;\n  M p(int c, boolean a) { { C zz; N x = c || b; } x = 3; } }\nclass E { int n() { int x; boolean b = this.N.x; y = 1; }\n  String a; }",
    '224 cant.resolve, 281 already.defined, 473 cant.resolve, 22 cant.resolve, 47 non-static.cant.be.ref, 115 cant.resolve, 120 cant.resolve, 134 cant.deref, 158 non-static.cant.be.ref, 176 operator.cant.be.applied, 401 cant.resolve, 409 cant.resolve, 416 cant.resolve, 420 cant.resolve, 425 cant.resolve, 230 non-static.cant.be.ref, 232 operator.cant.be.applied.1, 261 operator.cant.be.applied, 285 non-static.cant.be.ref, 339 cant.resolve, 344 operator.cant.be.applied.1, 369 cant.resolve, 575 cant.resolve, 581 cant.resolve, 464 doesnt.exist, 505 cant.resolve, 516 cant.resolve, 521 cant.resolve', 39, 'caed4a8669253258'],
  ["class A { int m(int x, String a) { this.c = new B() || b; M c; }\n  A() { super(); while (b) { boolean c = new B(); C c; } while (this) { a = 1; } if (a) { int x; this.a = p(x) < p(y, a); String a; } else { q(y < 1, y != y); int a = 0; } }\n  B q(int x) { N x = (x + x); String x = false && a; }\n  static class N extends B { N(C y) {  } } }\nclass B { static int b;\n  static C c;\n  void p(int c, int x) { A zz; p((a), 3); this.x = new C() * zz.x; }\n  String x; }\nclass C extends D { C(N b) { super(this < (y));  }\n  int a;\n  int n() { int zz; b = new B(); int x; } }\nclass D extends A { int a = a; }",
    '39 cant.resolve, 55 cant.resolve, 58 cant.resolve, 89 cant.resolve, 106 prob.found.req, 117 already.defined, 129 prob.found.req, 137 cant.resolve, 150 cant.resolve, 166 cant.resolve, 171 cant.resolve, 180 cant.resolve, 183 cant.resolve, 208 cant.resolve, 215 cant.resolve, 220 cant.resolve, 256 already.defined, 263 operator.cant.be.applied.1, 276 already.defined, 289 cant.resolve, 411 cant.resolve, 428 cant.apply.symbol, 440 cant.resolve, 592 illegal.self.ref, 495 cant.ref.before.ctor.called, 503 cant.resolve, 540 cant.resolve', 45, '9e0e7136b23c922b'],
  ["class C extends Zed { int c;\n  int b = (x) + this;\n  A x = y.n(a && 3, 4, \"s\");\n  static int a; }\nclass B { C b;\n  static C q(C a) { q(this); } }\nclass A extends N { A(boolean x) { super(); boolean a = !y.a; } }",
    '16 cant.resolve, 162 cant.resolve, 40 illegal.forward.ref, 43 operator.cant.be.applied.1, 65 operator.cant.be.applied.1, 59 cant.resolve, 203 cant.resolve, 135 non-static.cant.be.ref', 11, '5a50b30fc980110a'],
  ["class B extends M { static int b = b;\n  B(int b) { super(); B y = new A(c == c); if (a) { c = 1; a = 1; } while (y) { B b; y = 1; } }\n  int c;\n  int y = c; }\nclass A extends M { static boolean c = false;\n  boolean b = c;\n  static int m() { A x = !\"s\"; boolean x = a; int c = 4; } }",
    '16 cant.resolve, 174 cant.resolve, 35 illegal.self.ref, 66 cant.apply.symbol, 85 cant.resolve, 97 cant.resolve, 113 prob.found.req, 120 already.defined, 127 prob.found.req, 246 operator.cant.be.applied, 260 already.defined, 264 cant.resolve', 17, '50327ce35dff70d8'],
];

describe('lab 79: building the symbol table in passes', () => {
  it('reports the same errors at the same places as javac and binds every name to the same declaration', () => {
    for (const [source, wrong, names, bindings] of REAL) {
      const { uses } = analysis(source);
      const lines = [...new Map(uses.map((use) => [`${use.name} ${use.at.start}`, written(use.sym, use.builtin)]))].sort(([a], [b]) => (a < b ? -1 : 1)).map(([at, sym]) => `${at} ${sym}`);
      expect(errors(source).split(', ').sort(), source).toEqual(wrong.split(', ').sort());
      expect([lines.length, hash(lines.join('\n'))], source).toEqual([names, bindings]);
    }
  });

  it('enters all classes before any member, and superclasses before their subclasses', () => {
    for (const { code } of symtabPresets) {
      const { frames, rounds } = analysis(code);
      for (let round = 1; round <= rounds; round++) {
        const stages = frames.filter((frame) => frame.round === round).map((frame) => frame.stage);
        expect(stages.lastIndexOf('enter')).toBeLessThan(stages.indexOf('members'));
        if (stages.includes('attr')) expect(stages.lastIndexOf('members')).toBeLessThan(stages.indexOf('attr'));
      }
    }
    expect(analysis('class A extends B { } class B extends C { } class C { }').order).toEqual(['C', 'B', 'A']);
  });

  it('follows the example of the book: two names a, one in the class and one in the method', () => {
    const source = preset('sy-resolve');
    const { frames, symbols } = analysis(source);
    expect(errors(source)).toBe('');
    expect(bound(source, 'a', 4)).toBe('字段 a（在 RefResolve 里）');
    expect(bound(source, 'f', 4)).toBe('字段 f（在 RefResolveParent 里）');
    expect(bound(source, 'a', 6)).toBe('局部变量 a');
    const path = frames.flatMap((frame) => frame.lookups).find((lookup) => lookup.name === 'f')!;
    expect(path.stops.map(({ kind, found }) => `${kind}${found ? '!' : ''}`)).toEqual(['block', 'method', 'class', 'parent!']);
    // The local a appears after the names of the line before it have been looked up.
    const local = symbols.find((sym) => sym.kind === 'local' && sym.name === 'a')!;
    const before = frames.findIndex((frame) => frame.lookups.some((lookup) => lookup.name === 'f'));
    expect(local.born).toBeGreaterThan(before);
  });

  it('shows what goes wrong when locals are entered early', () => {
    const source = preset('sy-nofield');
    expect(errors(source)).toBe('99 cant.resolve');
    expect(bound(source, 'a', 4, 'early')).toBe('局部变量 a');
    expect(summary(source)).toEqual({ javac: [1, 1, 0], once: [3, 3, 0], early: [0, 0, 1] });
    expect(summary(preset('sy-resolve')).early).toEqual([0, 0, 1]);
  });

  it('needs more than one pass for a forward reference, whichever class comes first', () => {
    const [first, second] = preset('sy-forward').trim().split('\n\n');
    expect(summary(`${first}\n${second}`)).toEqual({ javac: [0, 0, 0], once: [1, 1, 0], early: [0, 0, 0] });
    expect(summary(`${second}\n${first}`).once).toEqual([1, 1, 0]);
  });

  it('confirms the answer to the challenge: moving the superclass up is enough', () => {
    const [child, parent] = preset('sy-resolve').trim().split('\n\n');
    const moved = `${parent}\n${child}`;
    expect(summary(moved)).toEqual({ javac: [0, 0, 0], once: [0, 0, 0], early: [0, 0, 1] });
    expect(analysis(moved).rows.filter((row) => row.differs.includes('once'))).toEqual([]);
  });

  it('starts over after a processor has generated a file, and reports a missing class only at the end', () => {
    const source = preset('sy-annotation');
    const { frames, generated, rounds, errors: wrong } = analysis(source);
    expect([rounds, wrong.length]).toEqual([2, 0]);
    expect(generated).toMatchObject([{ name: 'HelloFoo', from: 'HelloWorld', source: 'class HelloFoo { String sayHello() { return "Hello Foo"; } }' }]);
    expect(frames.filter((frame) => frame.error).map((frame) => [frame.round, frame.error!.key])).toEqual([[1, 'cant.resolve']]);
    expect(frames.findIndex((frame) => frame.round === 2)).toBe(generated[0].born + 2);
    // The answer to the quiz: without the annotation the same name is an error.
    const plain = analysis(source.replace('@HelloWorld\n', ''));
    expect([plain.rounds, plain.errors.map((error) => error.key)]).toEqual([1, ['cant.resolve', 'cant.resolve']]);
  });

  it('goes on for several rounds when a generated class carries an annotation itself', () => {
    const chain = analysis('//@ One: @Two class $1 { }\n//@ Two: class $2 { }\n@One class A { A12 last; }');
    expect([chain.rounds, chain.generated.map((file) => file.name), chain.errors]).toEqual([3, ['A1', 'A12'], []]);
    expect(issue('//@ Loop: @Loop class $x { }\n@Loop class A { }').message).toContain(`注解处理超过 ${SY_LIMITS.rounds} 轮`);
    expect(issue('@Loop class A { }').message).toContain('没有处理规则');
    expect(issue('//@ Same: class A { }\n@Same class A { }').message).toContain('已经有了');
  });

  it('adds super() without arguments, whatever the parameters of the constructor are', () => {
    expect(errors(preset('sy-super'))).toBe('139 cant.apply.symbol');
    expect(errors('class P { P() { } }\nclass C extends P { C(int a, String s) { } }')).toBe('');
    expect(errors('class P { P() { super(); } }\nclass C extends P { C(int a) { super(a); } }')).toContain('cant.apply.symbol');
    const added = analysis('class MyClass5 { }').symbols.filter((sym) => sym.kind === 'constructor');
    expect(added).toMatchObject([{ name: 'MyClass5', params: [], added: true }]);
  });

  it('counts six scopes in the question of the book', () => {
    const { scopes } = analysis(preset('sy-scopes'));
    expect(scopes.map((scope) => scope.kind)).toEqual(['package', 'class', 'method', 'block', 'block', 'block']);
    expect(scopes.map((scope) => scope.parent)).toEqual([undefined, 0, 1, 2, 3, 3].map((id) => (id === undefined ? id : scopes[id].id)));
  });

  it('chooses the class by the name of the method, and only then looks at the arguments', () => {
    const source = preset('sy-nested');
    expect(errors(source)).toBe('169 prob.found.req, 220 non-static.cant.be.ref, 245 non-static.cant.be.ref');
    expect(errors(source.replace('void show(String s)', 'void other(String s)'))).not.toContain('prob.found.req');
  });

  it('allows a field further down in a method and after this, but not in a first value', () => {
    expect(errors(preset('sy-order'))).toBe('28 illegal.forward.ref');
    expect(errors('class A { int x = x + 1; }')).toBe('18 illegal.self.ref');
    expect(errors('class A { int x = 1; void f() { int x = x; } }')).toBe('');
  });

  it('reports a mistake once: what follows from it stays silent', () => {
    expect(errors('class A { int b = zz + 1; int c = -zz; boolean d = f(zz); boolean f(int n) { return n == 1; } }')).toBe('18 cant.resolve, 35 cant.resolve, 53 cant.resolve');
    expect(errors(preset('sy-types')).split(', ')).toHaveLength(4);
  });

  it('finds a circle in the inheritance and goes on with the other classes', () => {
    const { errors: wrong, order } = analysis(preset('sy-cycle'));
    expect(wrong.map((error) => error.key)).toEqual(['cyclic.inheritance', 'cant.resolve']);
    expect(wrong[0].message).toContain('A → B → C → A');
    expect(order).toContain('D');
    expect(errors('class A extends A { }')).toContain('cyclic.inheritance');
  });

  it('keeps the tables consistent: an entry appears once, inside a scope that is there already', () => {
    for (const { code } of symtabPresets) {
      const { frames, scopes, symbols } = analysis(code);
      const byId = new Map(scopes.map((scope) => [scope.id, scope]));
      for (const sym of symbols) { expect(sym.born).toBeLessThan(frames.length); expect(byId.get(sym.scope)!.born).toBeLessThanOrEqual(sym.born); }
      for (const scope of scopes) if (scope.closed !== undefined) expect(scope.closed).toBeGreaterThanOrEqual(scope.born);
      expect(new Set(symbols.map((sym) => sym.id)).size).toBe(symbols.length);
      expect(MODES.map((mode) => analysis(code).summary.find((row) => row.mode === mode)!.errors >= 0)).toEqual([true, true, true]);
    }
  });

  it('explains what the subset of Java leaves out', () => {
    for (const [source, text] of [
      ['', '请至少写一个类'], ['int x;', '最外层只能写类'], ['import a.b;', 'package 和 import'], ['class A { Integer x; }', 'java.lang 里的 Integer'],
      ['class String { }', '不允许再声明'], ['class A { void f() { } void f(int n) { } }', '重载见实验 66'], ['class A { A() { } A(int n) { } }', '只写一个构造函数'],
      ['class A { void f() { super.g(); } }', '没有 super.名字'], ['class A { void f() { int[] a; } }', '没有 ['], ['class A { int x = 1;', '「}」'],
      ['class A { void f() { if (true) int x = 1; } }', '要用花括号'], ['class A { @X int x; }', '最外层的类上'], ['static class A { }', '不能写 static'], ['class A { int f() { return "a\n"; } }', '同一行'],
      ['class A { class B { } class C extends B { } }', '没写 static 的嵌套类'], ['class A { int x = 99999999999; }', '2147483647'], ['class A { void f(void x) { } }', 'void 只能'], ['class A { boolean f() { return this.equals(this); } }', 'Object 继承'],
    ]) expect(issue(source).message, source).toContain(text);
    expect(issue(`class A { int ${'x'.repeat(SY_LIMITS.source)}; }`).message).toContain('2000');
    expect(issue(`class A { int x = ${'('.repeat(60)}1${')'.repeat(60)}; }`).message).toContain('40 层');
    expect(issue('int x;')).toMatchObject({ stage: 'symtab', start: 0 });
  });
});
