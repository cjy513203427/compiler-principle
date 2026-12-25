import { describe, expect, it } from 'vitest';
import { exceptionsPresets } from '../content/exceptions';
import { parseExceptions } from './exceptlang';
import { analyzeExceptions, copiesOf, countCopies, EX_LIMITS, lineOf, type ExAnalysis, type ExCode, type ExError } from './exceptions';
import { randomExceptions } from './exceptions.random';
import { instrText } from './javacode';

const analysis = (source: string): ExAnalysis => { const result = analyzeExceptions(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeExceptions(source); if (result.ok) throw new Error('no issue'); return result.issue; };
const preset = (id: string) => exceptionsPresets.find((item) => item.id === id)!.code;
const hash = (text: string) => { let sum = 0xcbf29ce484222325n; for (const char of text) sum = ((sum ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n) & 0xffffffffffffffffn; return sum.toString(16).padStart(16, '0'); };
const keys = (source: string) => analysis(source).flow.errors.map((error) => error.key);
const program = (body: string, rest = '') => `class E extends Exception { }\nclass F extends E { }\nclass Main {\n${rest}\n  public static void main(String[] args) throws Throwable {\n${body}\n  }\n}`;
const output = (source: string) => analysis(source).run!.output;
const table = (code: ExCode) => code.table.map((row) => [row.from, row.to, row.handler, row.type]);

/** What the page works out, written like the log of the real compiler and the real machine. */
function log(source: string): { messages: string; code: string[]; run: string } {
  const { flow, program: { classes }, codes, run } = analysis(source);
  const line = (one: ExError) => `${one.warning ? 'W' : 'E'} ${one.key} ${one.at} ${one.types.join(',')}`.trim();
  const code = [...(codes?.values() ?? [])].flatMap((body) => [
    `M ${body.name} ${body.locals} ${body.bytes}`,
    ...body.code.map((instr) => `I ${instr.pc} ${instrText(instr).replace(/^([ia](?:load|store)|bipush|sipush) /, '$1 ')}`),
    ...body.table.map((row) => `T ${row.from} ${row.to} ${row.handler} ${!row.type ? 'any' : classes.get(row.type)!.at ? row.type : `java/lang/${row.type}`}`),
  ]);
  const ran = run ? [...run.output.map((text) => `O ${text}`), ...(run.uncaught ? [`X ${run.uncaught.type}`, ...run.uncaught.trace.map((at) => `S ${at.method}:${at.line}`)] : [])] : [];
  return { messages: [...flow.errors, ...flow.warnings].map(line).join('; '), code, run: ran.join('; ') };
}

/**
 * The presets and random programs, compiled by javac and executed by the JVM of JDK 21.0.13: errors and warnings with
 * their positions, the number of lines and a hash of the bytecode and the exception tables, then the output, the
 * exception nobody caught and the lines of its stack trace.
 */
const REAL: [source: string, messages: string, lines: number, code: string, run: string][] = [
  ["class NotFound extends Exception { }\n\nclass Main {\n  static int read(int n) throws NotFound {\n    if (n < 0) throw new NotFound();\n    return 100 / n;\n  }\n  static int safe(int n) {\n    try {\n      return read(n);\n    } catch (NotFound e) {\n      return -1;\n    } finally {\n      System.out.println(\"close\");\n    }\n  }\n  public static void main(String[] args) {\n    System.out.println(safe(5));\n    System.out.println(safe(-5));\n    System.out.println(safe(0));\n  }\n}",
    "", 51, '8e0b4a90ad830032', "O close; O 20; O close; O -1; O close; X ArithmeticException; S read:6; S safe:10; S main:20"],
  ["class NotFound extends Exception { }\nclass Locked extends NotFound { }\nclass Broken extends Exception { }\n\nclass Main {\n  static void open(int n) throws NotFound, Broken {\n    if (n == 0) throw new NotFound();\n    if (n == 1) throw new Locked();\n    if (n == 2) throw new Broken();\n  }\n  static void use(int n) {\n    try {\n      open(n);\n    } catch (NotFound e) {\n      System.out.println(\"not found\");\n    } catch (Locked e) {\n      System.out.println(\"locked\");\n    }\n  }\n  public static void main(String[] args) {\n    try {\n      System.out.println(\"start\");\n    } catch (Broken e) {\n      System.out.println(\"broken\");\n    }\n    use(1);\n  }\n}",
    "E already-caught 410 Locked; E unreported 333 Broken; E never-thrown 569 Broken", 0, '', ""],
  ["class Main {\n  static int count() {\n    int x = 1;\n    try {\n      return x;\n    } finally {\n      x = 2;\n      System.out.println(x);\n    }\n  }\n  public static void main(String[] args) {\n    System.out.println(count());\n  }\n}",
    "", 26, '51738cd17fd88572', "O 2; O 1"],
  ["class Broken extends Exception { }\n\nclass Main {\n  static int read(int n) throws Broken {\n    if (n > 1) throw new Broken();\n    return n;\n  }\n  static int use(int n) {\n    try {\n      return read(n);\n    } finally {\n      return -1;\n    }\n  }\n  public static void main(String[] args) {\n    System.out.println(use(1));\n    System.out.println(use(2));\n  }\n}",
    "W finally-ends 238", 30, 'f4cdbb7a194afbd2', "O -1; O -1"],
  ["class Broken extends Exception { }\n\nclass Main {\n  static void step(int n) throws Broken {\n    if (n == 2) throw new Broken();\n  }\n  static void run(int n) throws Broken {\n    try {\n      step(n);\n      System.out.println(10 / n);\n    } catch (Exception e) {\n      System.out.println(\"log\");\n      throw e;\n    }\n  }\n  public static void main(String[] args) {\n    try {\n      run(1);\n      run(2);\n    } catch (Broken e) {\n      System.out.println(\"broken\");\n    }\n  }\n}",
    "", 38, '8431170b973440b7', "O 10; O log; O broken"],
  ["class Main {\n  static int find(int limit) {\n    int n = 0;\n    while (true) {\n      n++;\n      try {\n        if (n == 1) continue;\n        if (n * n > limit) break;\n        if (n == 7) return -1;\n      } finally {\n        System.out.println(n);\n      }\n    }\n    return n;\n  }\n  public static void main(String[] args) {\n    System.out.println(find(10));\n  }\n}",
    "", 52, '5cda8d2f01c669b2', "O 1; O 2; O 3; O 4; O 4"],
  ["class Main {\n  static void work() {\n    try {\n      System.out.println(\"a\");\n    } finally {\n      try {\n        System.out.println(\"b\");\n      } finally {\n        try {\n          System.out.println(\"c\");\n        } finally {\n          System.out.println(\"d\");\n        }\n      }\n    }\n  }\n  public static void main(String[] args) {\n    work();\n  }\n}",
    "", 88, 'cfcfa61fcaf8bd0c', "O a; O b; O c; O d"],
  ["class Main {\n  static void deep(int n) {\n    IllegalStateException e = new IllegalStateException();\n    if (n > 0) deep(n - 1);\n    System.out.println(\"throw\");\n    throw e;\n  }\n  static void middle() {\n    try {\n      deep(1);\n    } catch (ArithmeticException e) {\n      System.out.println(\"never here\");\n    }\n  }\n  public static void main(String[] args) {\n    middle();\n  }\n}",
    "", 29, '80447c897a395d9a', "O throw; X IllegalStateException; S deep:3; S deep:4; S middle:10; S main:16"],
  ["class Bad extends Exception { }\n\nclass Main {\n  static int check(int n) throws Bad {\n    if (n % 10 == 0) throw new Bad();\n    return n;\n  }\n  public static void main(String[] args) {\n    int sum = 0;\n    int n = 1;\n    while (n <= 20) {\n      try {\n        sum += check(n);\n      } catch (Bad e) {\n        sum -= 100;\n      }\n      n++;\n    }\n    System.out.println(sum);\n  }\n}",
    "", 34, 'dbaf4ec76f533a29', "O -20"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static boolean f0(int a, boolean b) throws B {\n    if ((a % 5) > a) {\n    } else {\n      System.out.println(a++);\n    }\n    a *= 5;\n    try {\n      if ((a / 200) >= 1) {\n        System.out.println(\"c\");\n      } else {\n        try {\n          throw new D();\n        } catch (Error e0) {\n          throw e0;\n        } finally {\n          System.out.println(((100 - 5) >= a || b));\n        }\n      }\n      System.out.println(a != 0);\n    } finally {\n      System.out.println(a);\n    }\n    System.out.println(\"c\");\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    f0(3, true);\n  }\n}",
    "", 76, 'c45f63a9ebe86035', "O 3; O true; O 20; X D; S f0:17; S main:32"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) throws ArithmeticException {\n    System.out.println((a / a) >= a);\n    System.out.println(7 != a++);\n    try {\n      System.out.println(\"a\");\n      int v0 = 40000;\n      if ((a != a-- && f1(a--, true))) {\n      }\n    } finally {\n      int i1 = 0;\n      while (true) {\n        i1++;\n        if (i1 > 2) break;\n        if ((3 - a) > -(a)) {\n        } else {\n          int v2 = a;\n          System.out.println(127 == v2--);\n        }\n      }\n    }\n    return 1;\n  }\n  static boolean f1(int a, boolean b) {\n    System.out.println(a);\n    return b;\n  }\n  public static void main(String[] args) {\n    if ((-(40000) * f0(40000, f1(127, true))) <= 0) {\n      if (f0(127, 100000 == 100000) >= f0(f0(2, 3 < 3), !(127 == 7))) {\n      }\n      f0(f0(f0(f0(1, 7 <= 200), 0 <= 100000), (0 + 0) > f0(0, 5 == 40000)), f1(-((0 / 0)), true));\n    }\n  }\n}",
    "", 141, '6f036717b9e9d424', "O 127; O false; O true; O a; O false; O true; O a; O false; O true; O a; O true; O true; O a; O true; O true; O a; O true; O true; O a; X ArithmeticException; S f0:7; S main:36"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends C { }\nclass Main {\n  static int f0(int a, boolean b) {\n    int v0 = a;\n    a++;\n    return a;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      int i1 = 0;\n      while (true) {\n        i1++;\n        if (i1 > 2) break;\n        int v2 = 3;\n        throw new B();\n      }\n    } finally {\n      System.out.println(\"b\");\n      try {\n        int i3 = 0;\n        while (i3 < 1) {\n          i3++;\n          System.out.println(200);\n          System.out.println(\"c\");\n          System.out.println(f0(f0(-(40000), 3 != 100000), f0(7, 100 <= 0) == f0(5, 0 == 5)));\n        }\n        System.out.println(f0(-(f0(7, 0 <= 1)), (127 / 100000) == f0(40000, 5 == 5)));\n      } catch (ArithmeticException e4) {\n        throw e4;\n      }\n    }\n    System.out.println(100);\n  }\n}",
    "", 132, '00b0e3efba5d15d1', "O b; O 200; O c; O -39998; O -7; X B; S main:18"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    int v0 = a;\n    int v1 = (7 * (v0 / a));\n    int v2 = 100;\n    return a;\n  }\n  static boolean f1(int a, boolean b) throws C, ArithmeticException {\n    return b;\n  }\n  static void f2(int a, boolean b) throws ArithmeticException {\n  }\n  public static void main(String[] args) throws Throwable {\n    f1(f0(0, f0(5, f1(127, true)) == 100000), (!(200 > 200) && 100000 != (200 * 100000)));\n    int i3 = 0;\n    while (i3 < 2) {\n      i3++;\n      try {\n        if (f0(-(7), f1(40000, true)) != 5) {\n          try {\n            f2(f0(f0(-(2), 5 == 40000), f0(127, 7 < 7) > 0), 127 <= f0(f0(40000, 127 < 7), 100 < 2));\n          } catch (IllegalStateException e4) {\n            throw e4;\n          }\n        }\n      } finally {\n        System.out.println(f0(f0(100, 200 != 0), 3 < 40000) >= f0(7, !(100 > 1)));\n      }\n      System.out.println(f0(3, f1(f0(40000, 100000 < 7), true)));\n      System.out.println(\"c\");\n    }\n  }\n}",
    "", 121, '0655a3597c223cf1', "X ArithmeticException; S f0:8; S main:18"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static void f0(int a, boolean b) {\n    if ((7 == 1 || -(100) != a)) {\n      try {\n        if ((40000 / 0) <= a) {\n          a += a;\n        }\n      } finally {\n        try {\n          System.out.println(a);\n          if ((a + a) < a--) {\n            a += a;\n          }\n        } finally {\n          return;\n        }\n      }\n    } else {\n      System.out.println(a++ == a);\n    }\n    System.out.println((200 <= a && 100 >= a--));\n  }\n  public static void main(String[] args) throws Throwable {\n    int v0 = -(-(-(0)));\n    int v1 = 7;\n    int i2 = 0;\n    while (true) {\n      i2++;\n      if (i2 > 2) break;\n      try {\n        f0((v1 - 3), (v0-- / v0) != v0);\n        System.out.println(\"b\");\n      } finally {\n        System.out.println(!((5 < 5 && !(100000 <= 127))));\n      }\n    }\n    if (3 == v0) {\n      System.out.println((v1 >= v0 || (100 <= 3 && 2 >= 100)));\n      System.out.println(\"c\");\n    }\n    System.out.println(1 < 127);\n  }\n}",
    "W finally-ends 450; W finally-ends 458", 132, '545ec34af729c87a', "O 4; O b; O true; O 4; O b; O true; O true"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    return a;\n  }\n  static boolean f1(int a, boolean b) {\n    System.out.println(2 > a--);\n    return b;\n  }\n  public static void main(String[] args) {\n    if (f0(f0(40000, !(f1(1, true))), 100 != 40000) == f0(0, f1(1, true))) {\n    } else {\n      if (f0(100, !(!(f1(2, true)))) > 100) {\n        f1(f0(f0(f0(5, 127 <= 100), f1(100000, true)), (2 <= 0 || f1(1, true))), 100000 >= f0(f0(7, 3 <= 100), true));\n        int v0 = 3;\n      } else {\n        boolean v1 = f0((2 - 5), 3 < 100000) < (f0(40000, 2 > 2) * f0(3, f1(2, true)));\n        throw new RuntimeException();\n      }\n    }\n    System.out.println(f0(f0(f0(5, f1(200, true)), 100 >= 5), false));\n    try {\n      System.out.println(f0(-((5 % 3)), f0(0, 2 != 3) >= 5));\n    } finally {\n      System.out.println(f0(f0(3, false), true) <= f0(f0(127, 5 != 3), 2 < 40000));\n      System.out.println(1 == 200);\n    }\n  }\n}",
    "", 159, 'e47f8cd855787c56', "O true; O true; O false; O false; X RuntimeException; S main:21"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    try {\n      System.out.println(b);\n      if (2 > a) {\n        System.out.println(\"a\");\n        a++;\n      }\n    } catch (RuntimeException e0) {\n      return 40000;\n    }\n    if (a < 5) {\n      a *= a;\n      return a++;\n    }\n    System.out.println((a + a++));\n    return 1;\n  }\n  public static void main(String[] args) {\n    if (1 != f0(0, 100 != 100000)) {\n      f0(0, 2 >= f0(1, 0 != 200));\n    }\n    f0(f0(7, (7 > 200 && !(0 == 127))), f0((2 + 0), 100 >= 200) <= 3);\n    int v1 = (2 % f0(f0(100, !(!(100 > 40000))), 100000 > 200));\n    try {\n      int v2 = v1;\n      boolean v3 = (v1 - v2) != 5;\n    } finally {\n      if (v1-- != 1) {\n        System.out.println(f0(100, !(!(40000 > 40000))) != v1);\n        System.out.println(v1);\n      }\n      System.out.println(1);\n    }\n    System.out.println(\"c\");\n  }\n}",
    "", 133, 'acf50d64e2d02d91', "O true; O a; O false; O 14; O false; O false; O a; O false; O 200; O true; O a; O false; O 200; O false; O 1; O 1; O c"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends C { }\nclass Main {\n  static int f0(int a, boolean b) throws D {\n    int i0 = 0;\n    while (i0 < 3) {\n      i0++;\n      a -= a;\n      if ((a > 200 || a < a)) {\n        if (a < a) {\n        } else {\n          if (true) {\n            System.out.println(a);\n          }\n        }\n        int i1 = 0;\n        while (true) {\n          i1++;\n          if (i1 > 2) break;\n          if (100 <= a) {\n          }\n          if (b) {\n            System.out.println(\"c\");\n            System.out.println(a);\n          }\n        }\n      } else {\n        System.out.println(a--);\n      }\n      System.out.println(b);\n    }\n    System.out.println(\"c\");\n    System.out.println(\"c\");\n    System.out.println(200);\n    return a;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      f0(f0(100000, !(7 == 0)), !((127 != 3 && 40000 != 7)));\n    } finally {\n      throw new Exception();\n    }\n  }\n}",
    "W finally-ends 990", 80, '234c549c0641a602', "O 0; O true; O 0; O true; O 0; O true; O c; O c; O 200; O 0; O false; O 0; O false; O 0; O false; O c; O c; O 200; X Exception; S main:43"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) throws B {\n    if (a > 5) {\n      a = a--;\n    }\n    int v0 = 0;\n    return 1;\n  }\n  public static void main(String[] args) throws Throwable {\n    if (100000 < f0(f0(100000, 40000 > 100000), 40000 != 2)) {\n      System.out.println(((!(!(1 > 5)) || 127 > 7) && 100000 == f0(127, 100 >= 40000)));\n    }\n    try {\n      f0(f0(f0(-(7), !(true)), (true && 7 > 100000)), 1 > 100);\n      f0(f0(5, 127 > (0 + 200)), f0(200, 3 < 0) >= 3);\n      throw new RuntimeException();\n    } catch (ArithmeticException e1) {\n      System.out.println(f0(f0(100000, 0 > 2), 1 <= 127) == (f0(2, 100000 == 100000) + f0(200, 1 != 1)));\n      f0(f0(f0(5, !(127 >= 200)), false), 0 >= 2);\n    } finally {\n      System.out.println(\"a\");\n    }\n    System.out.println(\"b\");\n    System.out.println(f0((f0(1, 2 == 5) % f0(5, 5 <= 100000)), -(2) > 3));\n  }\n}",
    "", 108, 'ecad0d2425f85241', "O a; X RuntimeException; S main:20"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    System.out.println(\"c\");\n    f1(40000, 3 <= 127);\n    return 1;\n  }\n  static boolean f1(int a, boolean b) {\n    try {\n      a++;\n      try {\n        try {\n          System.out.println(a == a);\n          a = 127;\n          if (false) {\n          }\n        } catch (Throwable e0) {\n          throw e0;\n        } finally {\n          int v1 = (a - a);\n          System.out.println(v1);\n        }\n      } catch (RuntimeException e2) {\n        System.out.println(127 > (a * a));\n      }\n      System.out.println(\"a\");\n    } catch (D e3) {\n      System.out.println(((1 % 127) > (2 - 100000) && (100000 < 2 && 3 != 5)));\n      System.out.println(\"c\");\n    }\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    boolean v4 = f1(7, true);\n    f0((f0(f0(3, f1(100, true)), 127 == 7) + f0(f0(100000, 3 <= 200), false)), f0(5, 7 <= 1) > f0(f0(2, !(5 > 127)), 5 < 127));\n  }\n}",
    "", 106, '2b5dae8e257aee54', "O true; O 0; O a; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a; O c; O true; O 0; O a"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends C { }\nclass Main {\n  static void f0(int a, boolean b) throws Exception, ArithmeticException {\n    if (a > 40000) {\n      System.out.println(a);\n      throw new D();\n    }\n    a *= (a + 2);\n    int v0 = 100000;\n    System.out.println(v0);\n  }\n  public static void main(String[] args) throws Throwable {\n    f0(-(100), !((!(!(200 > 200)) || !(!(!(!(!(200 < 7))))))));\n    int v1 = -(-((100 % 0)));\n    if (!(v1++ > v1)) {\n      try {\n        if ((v1-- < v1 || v1 < v1--)) {\n          int i2 = 0;\n          while (true) {\n            i2++;\n            if (i2 > 2) break;\n          }\n          f0(((-(40000) * 1) * v1--), v1-- > v1++);\n        }\n      } catch (RuntimeException e3) {\n      }\n      int i4 = 0;\n      while (i4 < 1) {\n        i4++;\n        System.out.println(((100 / 100) < v1 || (false && true)));\n        System.out.println(((200 * 2) < v1 && (40000 == 3 && 127 == 200)));\n      }\n    }\n    System.out.println(\"a\");\n  }\n}",
    "", 94, '7449c6b65c358f44', "O 100000; X ArithmeticException; S main:17"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static void f0(int a, boolean b) {\n    System.out.println(((b || 2 <= 3) || 100 > (200 % 2)));\n    int v0 = 100000;\n  }\n  static int f1(int a, boolean b) throws Throwable {\n    System.out.println(2 != a);\n    return a;\n  }\n  static int f2(int a, boolean b) throws C {\n    return a;\n  }\n  public static void main(String[] args) throws Throwable {\n    int i1 = 0;\n    while (i1 < 3) {\n      i1++;\n      if ((7 < 7 || true)) {\n        System.out.println(\"b\");\n        if (100 >= (f2(5, 1 < 100) + f2(127, 5 < 200))) {\n          System.out.println(f2(f2(-(0), 200 < 127), f1(0, 40000 != 100) > f2(0, 1 >= 7)));\n        }\n      }\n    }\n    System.out.println(f1(1, f2(200, !(!(7 < 100000))) != 1));\n    f2(0, -(f1(2, 3 == 0)) <= f2(f2(40000, true), 2 > 3));\n    throw new A();\n  }\n}",
    "", 91, '847df81e31ac6234', "O b; O b; O b; O true; O 1; O false; X A; S main:30"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) throws RuntimeException {\n    if (((b || 0 >= 7) && a++ > (1 % 7))) {\n      a++;\n    }\n    return 1;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      int v0 = f0(f0(f0(5, !(100000 < 7)), 2 < 100000), true);\n    } finally {\n      System.out.println(f0(100, f0(7, !(127 > 100)) > -(5)));\n    }\n    System.out.println(f0(-(7), 0 <= 40000) > 7);\n    try {\n      System.out.println(200);\n      try {\n        f0(f0(0, f0(127, 100000 == 100000) > f0(127, !(5 <= 100000))), f0(40000, 7 <= 5) < f0(0, 100 >= 200));\n      } catch (ArithmeticException e1) {\n        throw e1;\n      } finally {\n        System.out.println(\"b\");\n      }\n    } finally {\n      System.out.println(f0(f0(127, 5 > 200), false) != (f0(2, 7 < 40000) - 1));\n    }\n    System.out.println(1 != f0(127, 100 == 40000));\n    System.out.println(100000);\n  }\n}",
    "", 154, 'a3e6f3c9859a55a6', "O 1; O false; O 200; O b; O true; O false; O 100000"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends C { }\nclass Main {\n  static int f0(int a, boolean b) throws A {\n    try {\n      System.out.println(a);\n      System.out.println(\"a\");\n      System.out.println((a % (a - a)));\n    } finally {\n      if (a-- < (200 + a)) {\n        System.out.println(\"a\");\n        a *= a++;\n      }\n    }\n    System.out.println(a);\n    if ((a % 127) >= a++) {\n      System.out.println(((5 * 1) + a--) != 0);\n    }\n    return 1;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      f0(f0(f0(f0(5, !(2 != 3)), !(!(!(100 != 2)))), f0(7, 100 == 5) >= f0(100000, !(0 >= 200))), true);\n    } catch (A | Error | IllegalStateException e0) {\n      throw e0;\n    } finally {\n      System.out.println((false || !(40000 < 7)));\n      System.out.println(((!(!(!(!(!(!(100 <= 127)))))) || 7 <= 100000) || 5 >= 40000));\n    }\n    System.out.println(\"c\");\n    System.out.println(((!(2 == 200) || 100 < 0) || true));\n    System.out.println(f0(f0(1, !(100 != 127)), f0(200, !(!(2 != 2))) != (3 - 40000)));\n  }\n}",
    "", 133, 'ad05325a6f0a4bd8', "O 5; O a; O a; O true; O true; X ArithmeticException; S f0:10; S main:25"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends C { }\nclass Main {\n  static void f0(int a, boolean b) throws Error {\n    try {\n    } catch (IllegalStateException e0) {\n      throw e0;\n    } finally {\n      if (b) {\n        System.out.println(\"b\");\n      }\n      if (((100 % 7) + 2) != (a-- % 127)) {\n        a = 7;\n      }\n    }\n    System.out.println(a);\n    int v1 = a++;\n  }\n  public static void main(String[] args) throws Throwable {\n    int i2 = 0;\n    while (true) {\n      i2++;\n      if (i2 > 2) break;\n      int v3 = -(100);\n      int i4 = 0;\n      while (true) {\n        i4++;\n        if (i4 > 2) break;\n        int v5 = (v3++ + 7);\n        int i6 = 0;\n        while (i6 < 3) {\n          i6++;\n          v5 = v3++;\n          int v7 = 100;\n        }\n        f0((100 * v5), v3 == (127 * (7 + 5)));\n      }\n    }\n  }\n}",
    "", 68, '8f3879f9471a5790', "O 7; O 7; O 7; O 7"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) throws B, ArithmeticException {\n    System.out.println(a);\n    System.out.println(a++ <= 200);\n    System.out.println(a);\n    if ((40000 - a) < a) {\n      System.out.println(a--);\n      try {\n        int v0 = a++;\n      } finally {\n        System.out.println(\"c\");\n        throw new Error();\n      }\n    } else {\n      System.out.println(a >= a++);\n    }\n    return a;\n  }\n  public static void main(String[] args) throws Throwable {\n    f0(-((f0(5, 2 == 40000) - f0(200, !(1 == 1)))), true);\n    f0((f0(f0(5, !(100000 != 0)), 1 == 40000) - -(7)), f0(f0(100000, !(3 >= 1)), !(!(!(!(true))))) >= 200);\n  }\n}",
    "W finally-ends 469", 87, '0a33b2c1ce27c8b9', "O 5; O true; O 6; O true; O 200; O true; O 201; O true; O 195; O true; O 196; O true; O 5; O true; O 6; O true; O 7; O true; O 8; O true; O 100000; O false; O 100001; O 100001; O c; X Error; S f0:16; S main:25"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) throws IllegalStateException {\n    if (a-- < a) {\n      if (1 == a) {\n        System.out.println(a < a++);\n      } else {\n        boolean v0 = a++ != a;\n      }\n    }\n    return a;\n  }\n  static boolean f1(int a, boolean b) {\n    System.out.println((a - -(a--)));\n    if (a <= 200) {\n      a++;\n    }\n    try {\n      int i1 = 0;\n      while (true) {\n        i1++;\n        if (i1 > 2) break;\n        System.out.println(a < (a * a));\n      }\n      return b;\n    } catch (ArithmeticException e2) {\n      a++;\n    }\n    return b;\n  }\n  public static void main(String[] args) {\n    f1(f0(f0(f0(1, false), 1 >= 3), f0(40000, f1(5, true)) < (40000 % 5)), f0(200, 7 != 100) == 127);\n  }\n}",
    "", 92, '985f45d1ace97c4c', "O 10; O true; O true; O -4; O true; O true"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static boolean f0(int a, boolean b) throws C {\n    int v0 = a--;\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      throw new B();\n    } catch (C e1) {\n      f0(3, false);\n    }\n    if (f0(5, true)) {\n      f0(-((127 / 100)), ((40000 <= 0 || !(2 < 100)) && f0(127, true)));\n      throw new A();\n    }\n    try {\n      if (f0(100000, true)) {\n        System.out.println(-((-(5) / -(7))));\n        System.out.println(-(-((100000 * 200))));\n      }\n      System.out.println(1);\n      System.out.println(f0(-(2), true));\n    } catch (C e2) {\n      throw e2;\n    } finally {\n      System.out.println(-(-(-(100000))));\n    }\n    System.out.println(\"b\");\n    System.out.println(-((-(5) - -(100000))));\n  }\n}",
    "", 70, 'c0fe97b4591e30b1', "X B; S main:12"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    a *= (-(1) % a);\n    f1(a, 1 >= (-(40000) / (40000 % 3)));\n    System.out.println(b);\n    return 1;\n  }\n  static boolean f1(int a, boolean b) throws IllegalStateException {\n    System.out.println(a);\n    a = a;\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    if (f1(f0(f0(200, 3 == 1), !(127 >= 127)), true)) {\n      int i0 = 0;\n      while (i0 < 2) {\n        i0++;\n        continue;\n      }\n    } else {\n    }\n    if (f1(f0(5, 2 < 40000), true)) {\n      boolean v1 = f0(40000, false) > f0(-(100000), 0 <= 5);\n    }\n    if ((f0(100000, 127 < 100000) % (5 % 100)) <= 0) {\n      return;\n    }\n    f1(-(40000), f0((1 / 40000), !(40000 == 7)) != 3);\n  }\n}",
    "", 76, '16222b5f8a475aa1', "O -200; O false; O 0; O false; O 1; O -5; O true; O 1; O -40000; O false; O 100000; O true; O -100000; O true; X ArithmeticException; S f0:7; S main:32"],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Exception { }\nclass D extends RuntimeException { }\nclass Main {\n  static void f0(int a, boolean b) throws RuntimeException {\n    if ((a - 3) != (a / a)) {\n      try {\n        if (b) {\n          System.out.println(!(-(1) <= a--));\n          System.out.println(a);\n        }\n        int v0 = a++;\n        System.out.println(v0);\n      } finally {\n        int i1 = 0;\n        while (true) {\n          i1++;\n          if (i1 > 2) break;\n          System.out.println(1);\n          System.out.println(((127 > 3 || true) || a <= 200));\n        }\n        System.out.println(false);\n      }\n    } else {\n      System.out.println(b);\n    }\n    System.out.println(a <= 127);\n    System.out.println(\"b\");\n    System.out.println(\"c\");\n  }\n  public static void main(String[] args) throws Throwable {\n    f0(100, (-(3) == 127 || (2 < 2 && 7 == 100000)));\n  }\n}",
    "", 91, '972b303f0d5ec3bf', "O 100; O 1; O true; O 1; O true; O false; O true; O b; O c"],
  ["class A extends Exception { }\nclass Main {\n  static void g() {\n    try {\n    } catch (A e) {\n      throw e;\n      try {\n        return;\n      } finally {\n        e = new A();\n      }\n    }\n  }\n  static boolean f(int n) { return n > 1; }\n  public static void main(String[] args) { g(); }\n}",
    "E unreachable 114; E never-thrown 79 A", 0, '', ""],
  ["class A extends Exception { }\nclass Main {\n  static void g() {\n    try {\n    } catch (A e) {\n      throw e;\n      e = new A();\n      e = new A();\n    }\n  }\n  static boolean f(int n) { return n > 1; }\n  public static void main(String[] args) { g(); }\n}",
    "E unreachable 114; E never-thrown 79 A; E unreported 99 A", 0, '', ""],
  ["class A extends Exception { }\nclass Main {\n  static void g() {\n    try {\n    } catch (A e) {\n      if (false && f(1)) e = new A();\n      throw e;\n    }\n  }\n  static boolean f(int n) { return n > 1; }\n  public static void main(String[] args) { g(); }\n}",
    "E never-thrown 79 A", 0, '', ""],
  ["class A extends Exception { }\nclass Main {\n  static void g() {\n    try {\n    } catch (A e) {\n      while (true) {\n        if (f(2)) break;\n        e = new A();\n      }\n      throw e;\n    }\n  }\n  static boolean f(int n) { return n > 1; }\n  public static void main(String[] args) { g(); }\n}",
    "E never-thrown 79 A; E unreported 174 A", 0, '', ""],
  ["class A extends Exception { }\nclass Main {\n  static void g() {\n    try {\n    } catch (A e) {\n      try {\n        e = new A();\n      } finally {\n        throw e;\n      }\n    }\n  }\n  static boolean f(int n) { return n > 1; }\n  public static void main(String[] args) { g(); }\n}",
    "E never-thrown 79 A; E unreported 152 A; W finally-ends 167", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends C { }\nclass Main {\n  static void f0(int a, boolean b) throws RuntimeException, B {\n    try {\n      f1(-(a), false);\n    } catch (Exception e0) {\n      System.out.println((f1(127, 40000 < 7) > a && f1(127, !(!(2 == 200))) <= (5 / 7)));\n      return;\n    } finally {\n      try {\n      } catch (A | RuntimeException e1) {\n      } catch (C e2) {\n        throw e2;\n      } catch (C e3) {\n        throw e3;\n      }\n    }\n    if (b) {\n      System.out.println(a);\n      System.out.println(\"b\");\n    } else {\n      System.out.println(\"c\");\n    }\n  }\n  static int f1(int a, boolean b) throws B, IllegalStateException {\n    return 5;\n    return 1;\n  }\n  public static void main(String[] args) {\n    System.out.println(f1(0, f1(127, !(1 >= 0)) > f1(1, !(40000 == 1))));\n    System.out.println(2);\n  }\n}",
    "E unreachable 718; E never-thrown 382 A; E already-caught 417 C; E already-caught 458 C; E unreported 806 B; E unreported 827 B; E unreported 800 B", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) throws B {\n    System.out.println((a-- / (a % a++)));\n    return 1;\n  }\n  static boolean f1(int a, boolean b) {\n    int v0 = a--;\n    try {\n      v0 = (40000 % a);\n    } catch (A | RuntimeException e1) {\n      if ((a * a) < (v0-- % 200)) {\n        System.out.println(v0);\n      }\n    } catch (C e2) {\n      throw e2;\n    }\n    return b;\n  }\n  static boolean f2(int a, boolean b) throws C {\n    try {\n      int v3 = a--;\n      System.out.println(v3 <= v3);\n    } catch (Error e4) {\n      return 100000 == a;\n      int v5 = a++;\n    } finally {\n      return a <= -(a);\n    }\n    return 40000 < -(127);\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    System.out.println(\"b\");\n  }\n}",
    "E unreachable 675; E unreachable 735; E unreachable 762; E never-thrown 335 A; E already-caught 444 C; W finally-ends 729", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends C { }\nclass Main {\n  static void f0(int a, boolean b) {\n    throw new A();\n    return;\n    throw new B();\n  }\n  public static void main(String[] args) throws Throwable {\n    f0((-(0) % -(127)), (40000 != 7 || (100000 != 200 && false)));\n    System.out.println(-(-(-(200))));\n    int i0 = 0;\n    while (i0 < 3) {\n      i0++;\n      if (!((127 + 1) == 0)) {\n        throw new B();\n      }\n      break;\n      f0(100, 7 > 7);\n    }\n    try {\n      System.out.println((40000 <= -(2) && -(40000) < -(5)));\n      System.out.println((-(7) != 1 || -(3) >= (7 - 3)));\n      System.out.println(200);\n    } catch (B e1) {\n      throw e1;\n    } catch (B e2) {\n      System.out.println(-(-(7)) < 127);\n      System.out.println(-(-(-(200))));\n    }\n  }\n}",
    "E unreachable 177; E unreachable 189; E unreachable 503; E unreported 158 A; E never-thrown 692 B; E already-caught 729 B", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) throws D, IllegalStateException {\n  }\n  public static void main(String[] args) {\n    System.out.println((f0(0, 40000 >= 7) + (1 + 2)) != f0(f0(200, 100000 > 3), !(40000 > 127)));\n    throw new D();\n    System.out.println(-(7));\n    try {\n      try {\n        if ((5 < 3 && true)) {\n          f0(f0(f0(1, 7 == 5), (7 != 0 && !(40000 < 0))), f0(3, 1 == 7) == f0(7, 100 > 1));\n        }\n        return;\n      } catch (A e0) {\n        System.out.println(200 < (f0(1, !(!(100000 == 3))) - f0(1, !(1 >= 5))));\n      } catch (B e1) {\n      } finally {\n        System.out.println(\"b\");\n      }\n    } catch (Exception e2) {\n    } catch (A e3) {\n      System.out.println(f0(-(1), 100 < 3) == f0(f0(200, 1 <= 3), 200 < 200));\n    }\n  }\n}",
    "E no-return 207; E unreachable 373; E never-thrown 578 A; E already-caught 682 B; E already-caught 791 A", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends C { }\nclass Main {\n  static boolean f0(int a, boolean b) throws A {\n    try {\n      System.out.println(\"c\");\n      a /= a++;\n    } catch (A | RuntimeException e0) {\n      throw e0;\n    } catch (B | Error e1) {\n      System.out.println(a++);\n      throw new Throwable();\n    } catch (C e2) {\n      throw e2;\n    }\n    System.out.println(\"b\");\n    System.out.println(200 <= 3);\n    System.out.println(100 > a);\n    return b;\n  }\n  public static void main(String[] args) throws Throwable {\n    try {\n      int v3 = 100000;\n    } finally {\n      throw new B();\n      f0(-(-(-(100000))), -(-(1)) <= -(-(127)));\n    }\n    System.out.println(f0(40000, true));\n    if (f0(-(-(100)), true)) {\n      throw new A();\n    }\n    f0(-(100), f0(-((200 - 2)), true));\n    System.out.println(f0(-(5), true));\n  }\n}",
    "E unreachable 661; E never-thrown 236 A; E already-caught 292 B; E never-thrown 374 C; E unreported 345 Throwable", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends RuntimeException { }\nclass Main {\n  static int f0(int a, boolean b) {\n    boolean v0 = true;\n    try {\n      try {\n        a++;\n      } catch (D e1) {\n        return a--;\n      } catch (IllegalStateException e2) {\n        return a;\n      } catch (ArithmeticException e3) {\n        boolean v4 = ((40000 / 40000) - 200) > 5;\n      } finally {\n        throw new A();\n      }\n      System.out.println(a++);\n    } catch (Throwable e5) {\n      throw e5;\n    } catch (A e6) {\n      System.out.println(a-- >= a);\n    } finally {\n      System.out.println(a++);\n      System.out.println(((3 < 5 || 100 <= 127) && a <= a));\n    }\n    return a;\n  }\n  public static void main(String[] args) {\n    return;\n    f0(2, (!(1 < 200) && f0(5, 2 >= 0) > f0(100000, !(5 >= 40000))));\n  }\n}",
    "E unreachable 468; E unreachable 786; E already-caught 544 A; E unreported 528 A; W finally-ends 460", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends Throwable { }\nclass D extends IllegalStateException { }\nclass Main {\n  static int f0(int a, boolean b) throws RuntimeException, A {\n    throw new Error();\n    try {\n      if (1 > (a / a++)) {\n        boolean v0 = (b || 1 >= a++);\n      }\n      a++;\n    } catch (Error e1) {\n      a++;\n    } catch (A | Error | IllegalStateException e2) {\n      throw e2;\n    }\n    int v3 = a;\n    return a;\n  }\n  public static void main(String[] args) {\n    throw new Throwable();\n  }\n}",
    "E unreachable 227; E never-thrown 366 A; E already-caught 370 Error; E unreported 509 Throwable", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends C { }\nclass Main {\n  static boolean f0(int a, boolean b) throws IllegalStateException, Throwable {\n    try {\n      return b;\n      boolean v0 = a < a;\n    } catch (RuntimeException e1) {\n      System.out.println(a);\n      try {\n        int v2 = a--;\n      } catch (A e3) {\n        System.out.println(5);\n      } catch (ArithmeticException e4) {\n        throw new RuntimeException();\n      } catch (B e5) {\n        if (b) {\n          System.out.println(a);\n          System.out.println(a != a++);\n        }\n      }\n    }\n    System.out.println(\"b\");\n    return b;\n  }\n  public static void main(String[] args) {\n    f0(100, (7 + 2) < -(-(200)));\n    return;\n  }\n}",
    "E unreachable 229; E never-thrown 348 A; E already-caught 481 B; E unreported 706 Throwable", 0, '', ""],
  ["class A extends Exception { }\nclass B extends A { }\nclass C extends B { }\nclass D extends IllegalStateException { }\nclass Main {\n  static void f0(int a, boolean b) {\n    a = f2(a, b);\n  }\n  static boolean f1(int a, boolean b) {\n    a++;\n  }\n  static int f2(int a, boolean b) throws Exception {\n    throw new Error();\n    int v0 = a;\n    return a;\n  }\n  public static void main(String[] args) {\n    return;\n    try {\n      System.out.println(\"a\");\n    } finally {\n      int v1 = (f2(f2(100, 40000 < 7), f1(3, true)) % f2(-(40000), 2 == 100));\n      System.out.println(\"a\");\n    }\n    f2(f2(f2(f2(100000, 200 <= 100000), 7 <= 2), f2(100, f1(40000, true)) > f2(40000, false)), (f1(f2(200, true), true) && (2 / 5) == -(5)));\n    throw new IllegalStateException();\n  }\n}",
    "E no-return 239; E unreachable 325; E unreachable 410; E unreported 176 Exception; E unreported 484 Exception; E unreported 481 Exception; E unreported 519 Exception; E unreported 594 Exception; E unreported 591 Exception; E unreported 630 Exception; E unreported 657 Exception; E unreported 588 Exception; E unreported 680 Exception; E unreported 585 Exception", 0, '', ""],
];

describe('lab 80: exceptions from the check to the machine', () => {
  it('gives the same messages, bytecode, exception tables, output and stack traces as JDK 21', () => {
    for (const [source, messages, lines, code, run] of REAL) {
      const mine = log(source);
      expect(mine.messages, source).toBe(messages);
      expect([mine.code.length, mine.code.length ? hash(mine.code.join('\n')) : ''], source).toEqual([lines, code]);
      expect(mine.run, source).toBe(run);
    }
  });

  it('writes one copy of finally for each way out', () => {
    const { source, codes } = analysis(preset('xt-finally'));
    const safe = codes!.get('safe')!;
    expect(safe.copies.map((copy) => copy.way)).toEqual(['return', 'return', 'any']);
    expect(countCopies(source, codes!)).toEqual([{ method: 'safe', line: 13, count: 3, bytes: 24, single: 8 }]);
    expect(analysis(preset('xt-loop')).codes!.get('find')!.copies.map((copy) => copy.way)).toEqual(['continue', 'break', 'return', 'end', 'any']);
    expect(countCopies(preset('xt-nested'), analysis(preset('xt-nested')).codes!).map((one) => one.count)).toEqual([2, 4, 8]);
  });

  it('confirms the answers to the challenge and to the quiz', () => {
    const changed = `class Main {
  static int find(int limit) {
    int i = 0;
    while (i < 10) {
      int next = 0;
      int result = 0;
      try {
        i++;
        if (i == 1) next = 1;
        else if (i > limit) next = 2;
        else if (i == 7) { result = i * 100; next = 3; }
      } finally {
        System.out.println(i);
      }
      if (next == 1) continue;
      if (next == 2) break;
      if (next == 3) return result;
    }
    return i;
  }
  public static void main(String[] args) {
    System.out.println(find(3));
  }
}`;
    expect(countCopies(changed, analysis(changed).codes!).map((one) => one.count)).toEqual([2]);
    expect(output(changed)).toEqual(output(preset('xt-loop')));
    const quiz = program('System.out.println(f(1));', '  static int f(int n) { try { if (n > 0) throw new E(); return n; } catch (E e) { n = 7; } finally { System.out.println(0); } return n; }');
    expect(analysis(quiz).codes!.get('f')!.copies.map((copy) => copy.way)).toEqual(['return', 'catch', 'any']);
  });

  it('keeps the finally before a return out of the range of its own try', () => {
    const { codes } = analysis(preset('xt-finally'));
    const safe = codes!.get('safe')!;
    expect(table(safe)).toEqual([[0, 5, 15, 'NotFound'], [0, 5, 28, undefined], [15, 18, 28, undefined]].map((row) => row.map((cell) => cell ?? '')));
    for (const { code } of exceptionsPresets) for (const body of analysis(code).codes?.values() ?? []) for (const copy of body.copies) {
      for (const row of body.table) if (row.of === copy.of && row.from < row.to) expect(row.from >= copy.to || row.to <= copy.from, `${body.name} ${copy.from}`).toBe(true);
      expect(copiesOf(body, copy)).toContain(copy);
    }
  });

  it('checks the exceptions like the book describes a dataflow analysis: calls add, catch takes away', () => {
    const { flow, frames } = analysis(preset('xt-check'));
    expect(flow.errors.map((error) => [lineOf(preset('xt-check'), error.start), error.key, ...error.types])).toEqual([[16, 'already-caught', 'Locked'], [13, 'unreported', 'Broken'], [23, 'never-thrown', 'Broken']]);
    expect(frames.at(-1)!.message).toContain('一共 3 处');
    expect(analysis(preset('xt-check')).codes).toBeUndefined();
    const steps = flow.events.filter((event) => event.method === 'use');
    expect(steps.find((event) => event.kind === 'try')!.caught).toEqual(['NotFound']); // Locked is a subclass, so NotFound stands for both.
    expect(steps.at(-1)!.open).toEqual(['Broken']);
  });

  it('knows what a rethrown exception can be, unless the variable has been assigned', () => {
    expect(keys(preset('xt-rethrow'))).toEqual([]);
    const body = (more: string) => program('', `  static void a() throws F { throw new F(); }\n  static void b() throws F { try { a(); } catch (Exception e) { ${more}throw e; } }`);
    expect(keys(body(''))).toEqual([]);
    expect(keys(body('e = new F(); '))).toEqual(['unreported']);
  });

  it('loses an exception in a finally that returns, and says so only with a warning', () => {
    const { flow, run } = analysis(preset('xt-swallow'));
    expect(flow.errors).toEqual([]);
    expect(flow.warnings.map((warning) => warning.key)).toEqual(['finally-ends']);
    expect(run!.output).toEqual(['-1', '-1']);
    expect(run!.uncaught).toBeUndefined();
    expect(output(preset('xt-value'))).toEqual(['2', '1']);
  });

  it('records the stack trace where the object is made, not where it is thrown', () => {
    const { run } = analysis(preset('xt-trace'));
    expect(run!.uncaught!.trace[0]).toEqual({ method: 'deep', line: 3 });
    const thrown = run!.events.find((event) => event.kind === 'throw')!;
    const top = thrown.calls.at(-1)!;
    expect(analysis(preset('xt-trace')).codes!.get(top.method)!.code.find((instr) => instr.pc === top.pc)!.line).toBe(6);
  });

  it('counts the three ways from the same run', () => {
    expect(analysis(preset('xt-cost')).costs).toEqual([{ way: 'table', normal: 0, thrown: 4 }, { way: 'register', normal: 40, thrown: 2 }, { way: 'result', normal: 20, thrown: 0 }]);
    const quiet = analysis(program('try { System.out.println(1); } catch (RuntimeException e) { }'));
    expect(quiet.costs![0]).toEqual({ way: 'table', normal: 0, thrown: 0 });
  });

  it('never passes a checked exception out of a method that does not declare it', () => {
    let seed = 80;
    const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let ran = 0;
    for (let round = 0; round < 1500; round++) {
      const source = randomExceptions(random);
      if (source.length > EX_LIMITS.source) continue;
      const { run, codes, program: { classes, methods }, frames } = analysis(source);
      expect(frames.length).toBeLessThanOrEqual(EX_LIMITS.frames + 1);
      if (!run) continue;
      ran++;
      const up = (type: string): string[] => [type, ...(classes.get(type)?.parent ? up(classes.get(type)!.parent!) : [])];
      const left = run.events.flatMap((event) => (event.kind === 'lookup' && event.lookup.found === undefined ? [{ method: event.lookup.method, type: event.thrown.type }] : []));
      for (const { method, type } of left) {
        const chain = up(type);
        const head = [...methods.values()].find((one) => one.name === method)!;
        expect(chain.includes('RuntimeException') || chain.includes('Error') || head.throws.some((one) => chain.includes(one.text)), `${method} ${type}\n${source}`).toBe(true);
      }
      // Every handler starts at an instruction, and every row covers something.
      for (const code of codes!.values()) for (const row of code.table) { expect(code.code.some((instr) => instr.pc === row.handler)).toBe(true); expect(row.from).toBeLessThan(row.to); }
    }
    expect(ran).toBeGreaterThan(60);
  });

  it('explains what the subset of Java leaves out', () => {
    for (const [source, text] of [
      ['', 'class Main'], ['class E extends Exception { }', 'class Main'], ['class Main { }', 'public static void main'], ['class E { }\nclass Main { }', 'extends Exception'],
      ['public class Main { }', 'public'], ['class E extends Exception { int x; }\nclass Main { }', '没有成员'], ['class Error extends Exception { }\nclass Main { }', 'Java 自带'], ['class A extends B { }\nclass B extends A { }\nclass Main { public static void main(String[] args) { } }', '绕了一圈'],
      [program('int x;'), '初值'], [program('try { }'), 'catch 或 finally'], [program('break;'), '循环'], [program('throw 1;'), '异常对象'], [program('String s = "a";'), ''],
      [program('try { f(); } catch (E | F e) { }', 'static void f() { }'), '子类'], [program('if (true) int x = 1;'), '大括号'], [program('1 + 2;'), '单独成句'], [program('int x = 1; int x = 2;'), 'x 已经声明过了'],
      [program('f(1);', 'static void f() { }'), '应有 0 个'], [program('main(null);'), ''], [program('System.out.println("a\\n");'), '反斜杠'], [program('int x = 99999999999;'), '2147483647'], [program('int x = true;'), 'boolean'],
      [program('', 'void f() { }'), 'static'], [program('', 'static int f() { return 1; }\nstatic int f() { return 2; }'), 'f 已经声明过了'],
    ]) expect(issue(source).message, source).toContain(text);
    expect(issue(program(`int ${'x'.repeat(EX_LIMITS.source)} = 1;`)).message).toContain('2000');
    expect(analysis(program('f(1);', '  static void f(int n) { f(n + 1); }')).run!.limit).toContain(String(EX_LIMITS.calls));
    expect(analysis(program('int i = 0; while (true) { i++; }')).run!.limit).toBeDefined();
    expect(parseExceptions(preset('xt-finally')).methods).toHaveLength(3);
  });
});
