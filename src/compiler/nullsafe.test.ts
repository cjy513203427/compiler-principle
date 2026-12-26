import { describe, expect, it } from 'vitest';
import { nullsafePresets } from '../content/nullsafe';
import { parseNullsafe } from './nulllang';
import { checkNullsafe } from './nullflow';
import { runNullsafe } from './nullrun';
import { analyzeNullsafe, lineOf, NS_LIMITS, typeText, type NsAnalysis } from './nullsafe';

const analysis = (source: string): NsAnalysis => { const result = analyzeNullsafe(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeNullsafe(source); if (result.ok) throw new Error('no issue'); return result.issue; };
const preset = (id: string) => nullsafePresets.find((item) => item.id === id)!.code;
/** The messages with the line and the columns that they cover. */
const messages = (source: string) => checkNullsafe(parseNullsafe(source)).messages.map(({ at, code }) => {
  const from = at.start - source.lastIndexOf('\n', at.start - 1);
  return { line: lineOf(source, at.start), from, to: from + at.end - at.start, code: code as string };
});
const codes = (source: string) => messages(source).map(({ line, code }) => `${line} ${code}`);
/** Runs a program; the numbers of the objects are given in the order in which they are printed. */
function run(source: string): string {
  const result = runNullsafe(checkNullsafe(parseNullsafe(source)))!;
  const { end } = result;
  const last = end.kind === 'null' ? `#NullPointerException ${lineOf(source, end.at.end - 1)}` : end.kind === 'end' ? '#end' : end.kind;
  return numbered([...result.output, last].join('\n'));
}
function numbered(text: string): string {
  const ids = new Map<string, number>();
  return text.replace(/\b([TS])@\w+/g, (all, name) => { if (!ids.has(all)) ids.set(all, ids.size + 1); return `${name}@${ids.get(all)}`; });
}

/** The classes and functions that stand before each of the random functions. */
const HEAD = 'class T(val a: Int?, var b: String?, val c: T?, var d: T?, val e: Boolean?)\nclass S(val t: T?, var u: T?, val f: Int, val g: String)\nfun s1(x: T?): T? = x\nfun s2(x: String?): String? = x\nfun s3(x: Int?): Int? = x\nfun s4(x: String): String = x\nfun s5(x: T): T = x\nfun s6(x: S?): S? = x\nfun s7(x: Boolean?): Boolean? = x\n';
/** Random functions that the lab accepts, with the line, the column and the kind of every message of Kotlin 2.5.0 about null. */
const REAL: [source: string, ...messages: string[]][] = [
  ['fun f(string: String?, t: T?, s: S?) {\n  if ((!(null == string!!.length) || (string != null || t == null))) {\n    var v0 = s ?: return\n    if ((t!!.e && v0!!.u?.a < s?.f)) {\n      v0 = null\n    } else {\n      println((t != null || s == null))\n    }\n  } else {\n    println(0)\n  }\n}', '2:10 SENSELESS_COMPARISON', '2:39 SENSELESS_COMPARISON', '4:10 CONDITION_TYPE_MISMATCH', '4:21 UNNECESSARY_NOT_NULL_ASSERTION', '4:29 UNSAFE_OPERATOR_CALL', '4:31 ARGUMENT_TYPE_MISMATCH', '4:32 UNNECESSARY_SAFE_CALL', '5:12 NULL_FOR_NONNULL_TYPE', '7:16 SENSELESS_COMPARISON', '7:29 SENSELESS_COMPARISON'],
  ['fun f(int: Int, t: T?, s: S?, boolean: Boolean?) {\n  t?.b = s4(s?.g)\n  if (!(t.b == null && s!!.g != null)) {\n    s.u = t\n    var v0: Boolean = boolean\n    println(s)\n  } else {\n    var v1 = s?.g!!!!\n    println(t)\n    val v2 = v1 ?: return\n  }\n  s?.u = t\n  val v3: T = t\n}', '2:13 ARGUMENT_TYPE_MISMATCH', '3:10 UNSAFE_CALL', '3:24 SENSELESS_COMPARISON', '4:6 UNSAFE_CALL', '5:23 INITIALIZER_TYPE_MISMATCH', '8:15 UNNECESSARY_SAFE_CALL', '8:20 UNNECESSARY_NOT_NULL_ASSERTION', '10:17 USELESS_ELVIS', '13:15 INITIALIZER_TYPE_MISMATCH'],
  ['fun f(int: Int?, string: String?, t: T?, s: S?) {\n  if (!(t?.c!!.a < int)) {\n    val v0 = int ?: return\n    return\n  }\n  while ((t?.e == false || t!!.e == null)) {\n    var v1: Boolean = (s.u != null || t?.d?.e == null)\n    v1 = (t!!.e ?: null)\n    println(int)\n  }\n  if (t!!.a > int) {\n    if (int == null) {\n      s?.u = null\n    } else {\n      println(0)\n    }\n  }\n}', '2:18 UNSAFE_OPERATOR_CALL', '2:20 ARGUMENT_TYPE_MISMATCH', '6:12 UNNECESSARY_SAFE_CALL', '6:29 UNNECESSARY_NOT_NULL_ASSERTION', '7:25 UNSAFE_CALL', '7:40 UNNECESSARY_SAFE_CALL', '8:8 ASSIGNMENT_TYPE_MISMATCH', '8:12 UNNECESSARY_NOT_NULL_ASSERTION', '8:17 USELESS_ELVIS_RIGHT_IS_NULL', '11:8 UNNECESSARY_NOT_NULL_ASSERTION', '11:13 UNSAFE_OPERATOR_CALL', '11:15 ARGUMENT_TYPE_MISMATCH'],
  ['fun f(int: Int?, string: String?, t: T?, s: S?) {\n  t.b = "q"\n  t.b = null\n  println(t ?: return)\n  println(t?.a != int)\n  var v0: S = (s6(s) ?: null)\n  if (((string != null && int != null) && t?.e)) {\n    v0 = S(null, null, 1, "s")\n    while ((v0 == null || !(v0 != null))) {\n      val v1 = v0\n      v0 = v0\n    }\n  }\n  while ((t.c!!.d == null) != false) {\n    println(v0 ?: return)\n  }\n}', '2:4 UNSAFE_CALL', '3:4 UNSAFE_CALL', '5:12 UNNECESSARY_SAFE_CALL', '6:13 INITIALIZER_TYPE_MISMATCH', '6:22 USELESS_ELVIS_RIGHT_IS_NULL', '7:43 CONDITION_TYPE_MISMATCH', '7:44 UNNECESSARY_SAFE_CALL', '9:13 SENSELESS_COMPARISON', '9:29 SENSELESS_COMPARISON', '15:16 USELESS_ELVIS'],
  ['fun f(int: Int?, t: T?, s: S) {\n  println(s?.f > int)\n  val v0 = (s?.f == null ?: int != null)!!\n  s?.u = s?.u\n  println(v0 ?: return)\n  var v1: Int? = int\n  println((if ((null == t || t == null)) (if (t != null) s else s) else s))\n}', '2:12 UNNECESSARY_SAFE_CALL', '2:16 UNSAFE_OPERATOR_CALL', '2:18 ARGUMENT_TYPE_MISMATCH', '3:13 SENSELESS_COMPARISON', '3:14 UNNECESSARY_SAFE_CALL', '3:21 USELESS_ELVIS_LEFT_IS_NULL', '3:41 UNNECESSARY_NOT_NULL_ASSERTION', '4:4 UNNECESSARY_SAFE_CALL', '4:11 UNNECESSARY_SAFE_CALL', '5:14 USELESS_ELVIS', '7:30 SENSELESS_COMPARISON'],
  ['fun f(int: Int, string: String?, t: T?, boolean: Boolean?) {\n  println((t ?: null))\n  if (t?.e != boolean) {\n    var v0 = (string != null && null != string)\n    println(t.c!!.d)\n  }\n  var v1 = (int ?: string.length)!!\n  var v2 = t ?: return\n  var v3 = v1\n  v3 = s3(t?.d?.a)\n  v2 = null\n  v3 = null\n}', '2:14 USELESS_ELVIS_RIGHT_IS_NULL', '4:33 SENSELESS_COMPARISON', '5:14 UNSAFE_CALL', '7:17 USELESS_ELVIS', '7:26 UNSAFE_CALL', '7:34 UNNECESSARY_NOT_NULL_ASSERTION', '10:8 ASSIGNMENT_TYPE_MISMATCH', '10:12 UNNECESSARY_SAFE_CALL', '11:8 NULL_FOR_NONNULL_TYPE', '12:8 NULL_FOR_NONNULL_TYPE'],
  ['fun f(t: T, s: S?) {\n  var v0 = ((if (s?.g == null) s!!.g else s?.g) ?: (t.b + t?.d?.b)) ?: return\n  val v1 = v0\n  val v2 = t?.d\n  t!!.b = s?.g!!\n  v0 = v1\n  s!!.u = null\n  var v3: String = s?.g\n  val v4: String? = s?.g\n  println(s.f)\n  while (!(s?.t.a < s.t?.a)) {\n    println(4!!)\n    v3 = null\n    println(s?.f)\n  }\n}', '2:44 UNNECESSARY_SAFE_CALL', '2:60 UNNECESSARY_SAFE_CALL', '2:69 USELESS_ELVIS', '4:13 UNNECESSARY_SAFE_CALL', '5:4 UNNECESSARY_NOT_NULL_ASSERTION', '5:12 UNNECESSARY_SAFE_CALL', '7:4 UNNECESSARY_NOT_NULL_ASSERTION', '8:21 UNNECESSARY_SAFE_CALL', '8:23 INITIALIZER_TYPE_MISMATCH', '9:22 UNNECESSARY_SAFE_CALL', '11:13 UNNECESSARY_SAFE_CALL', '11:16 UNSAFE_CALL', '11:19 UNSAFE_OPERATOR_CALL', '11:21 ARGUMENT_TYPE_MISMATCH', '12:14 UNNECESSARY_NOT_NULL_ASSERTION', '13:10 NULL_FOR_NONNULL_TYPE', '14:14 UNNECESSARY_SAFE_CALL'],
  ['fun f(int: Int?, t: T, s: S?, boolean: Boolean?) {\n  if (boolean) {\n    println(t)\n    t.b = s?.t!!.b\n  }\n  val v0 = t\n  println(int != null)\n  while (int == null) {\n    if ((t.a != null || (s?.u != null && s != null))) {\n      s?.u = t\n      var v1: T = (t ?: null)\n    } else {\n      s!!.u = v0\n      var v2: S = null\n    }\n  }\n}', '2:7 CONDITION_TYPE_MISMATCH', '9:42 SENSELESS_COMPARISON', '11:17 INITIALIZER_TYPE_MISMATCH', '11:22 USELESS_ELVIS', '14:19 NULL_FOR_NONNULL_TYPE'],
  ['fun f(string: String?, t: T?, s: S) {\n  println(t?.c!!)\n  println(string ?: return)\n  while (s?.u == t.d!!.c) {\n    t.b = s.g\n    t.b = string\n    println(string ?: return)\n  }\n  if (string == null) {\n    s!!.u = s?.u\n    s.u = s?.u\n  }\n  val v0: Boolean? = (t.d.e != null || t.d.e != null)\n  println((s?.u!!.a - 8)!!)\n}', '4:11 UNNECESSARY_SAFE_CALL', '7:20 USELESS_ELVIS', '9:7 SENSELESS_COMPARISON', '10:6 UNNECESSARY_NOT_NULL_ASSERTION', '10:14 UNNECESSARY_SAFE_CALL', '11:12 UNNECESSARY_SAFE_CALL', '13:23 SMARTCAST_IMPOSSIBLE', '13:40 SMARTCAST_IMPOSSIBLE', '14:13 UNNECESSARY_SAFE_CALL', '14:21 UNSAFE_OPERATOR_CALL', '14:25 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(int: Int?, t: T?, boolean: Boolean?) {\n  t.d = t?.c?.c\n  val v0 = (if (t?.b == null) s4("q") else (t?.b ?: null))\n  var v1 = "q"\n  v1 = v0\n  if (int != null) {\n    v1 = null\n  }\n  v1 = v0\n  t?.b = (v1 + t!!.c?.b)\n}', '2:4 UNSAFE_CALL', '3:46 UNNECESSARY_SAFE_CALL', '3:50 USELESS_ELVIS_RIGHT_IS_NULL', '5:8 ASSIGNMENT_TYPE_MISMATCH', '7:10 NULL_FOR_NONNULL_TYPE', '9:8 ASSIGNMENT_TYPE_MISMATCH', '10:17 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(int: Int?, string: String?, t: T?, s: S?) {\n  t!!.d = null\n  println(s)\n  println(t ?: return)\n  var v0: T = s.t\n  while ((t?.e && s?.u == v0?.c)) {\n    val v1 = ((if (s!!.u?.e != null) t else v0) ?: null)\n    s?.u = s.t\n    if ((int == t!!.a || v0?.e != null)) {\n      while ((int != null && s != s)) {\n        v0 = v1\n      }\n    }\n  }\n  v0 = s!!.u\n}', '4:13 USELESS_ELVIS', '5:16 UNSAFE_CALL', '5:17 INITIALIZER_TYPE_MISMATCH', '6:11 CONDITION_TYPE_MISMATCH', '6:12 UNNECESSARY_SAFE_CALL', '6:29 UNNECESSARY_SAFE_CALL', '7:49 USELESS_ELVIS', '8:6 UNNECESSARY_SAFE_CALL', '9:18 UNNECESSARY_NOT_NULL_ASSERTION', '9:28 UNNECESSARY_SAFE_CALL', '11:14 ASSIGNMENT_TYPE_MISMATCH', '15:12 ASSIGNMENT_TYPE_MISMATCH'],
  ['fun f(int: Int?, string: String, t: T?, s: S?) {\n  s!!.u = t\n  var v0 = (t.b ?: null)\n  if (!(int < int)) {\n    while (((null != t || string == null) && t == t)) {\n      println(null != t)\n      var v1 = s\n    }\n    while (t!!.e == true) {\n      if (t!!.e != null) {\n        val v2: String = null\n        return\n      }\n      val v3 = int\n    }\n  } else {\n    println(0)\n  }\n}', '3:14 UNSAFE_CALL', '3:17 USELESS_ELVIS_RIGHT_IS_NULL', '4:13 UNSAFE_OPERATOR_CALL', '4:15 ARGUMENT_TYPE_MISMATCH', '5:27 SENSELESS_COMPARISON', '10:11 SENSELESS_COMPARISON', '10:12 UNNECESSARY_NOT_NULL_ASSERTION', '11:26 NULL_FOR_NONNULL_TYPE'],
  ['fun f(string: String, t: T?, s: S?, boolean: Boolean?) {\n  val v0 = (s?.u!!.b!! + string!!)\n  while (boolean) {\n    if (s?.g?.length != null) {\n      println(t!!)\n    }\n    var v1 = s\n  }\n  println(t?.d!!.a)\n  println(s?.g == string)\n  val v2 = s!!.u.d ?: return\n  val v3: S? = s\n  if (((v0 != null && null != boolean) && boolean)) {\n    println(0)\n  } else {\n    println(0)\n  }\n}', '2:32 UNNECESSARY_NOT_NULL_ASSERTION', '3:10 CONDITION_TYPE_MISMATCH', '4:10 UNNECESSARY_SAFE_CALL', '10:12 UNNECESSARY_SAFE_CALL', '11:12 SMARTCAST_IMPOSSIBLE', '11:13 UNNECESSARY_NOT_NULL_ASSERTION', '13:9 SENSELESS_COMPARISON'],
  ['fun f(t: T?, s: S, boolean: Boolean?) {\n  println(s ?: return)\n  s!!.u = t\n  if (((s?.u?.d != null && t!!.b != null) || (t != null && t?.b?.length != null))) {\n    s?.u = t\n    println((s ?: s))\n  }\n  var v0 = "p"\n  println(((if (("p") == null) s!!.g?.length else s?.f) + (s3(s.f))))\n  while (boolean != null) {\n    v0 = s2(v0)\n  }\n  val v1 = t\n  if (!(s == s)) {\n    println(0)\n  }\n}', '2:13 USELESS_ELVIS', '3:4 UNNECESSARY_NOT_NULL_ASSERTION', '4:10 UNNECESSARY_SAFE_CALL', '4:61 UNNECESSARY_SAFE_CALL', '5:6 UNNECESSARY_SAFE_CALL', '6:16 USELESS_ELVIS', '9:17 SENSELESS_COMPARISON', '9:33 UNNECESSARY_NOT_NULL_ASSERTION', '9:37 UNNECESSARY_SAFE_CALL', '9:52 UNNECESSARY_SAFE_CALL', '9:57 UNSAFE_OPERATOR_CALL', '9:60 ARGUMENT_TYPE_MISMATCH', '11:10 ASSIGNMENT_TYPE_MISMATCH'],
  ['fun f(string: String?, t: T?, s: S?) {\n  println(s ?: return)\n  println(string != ("q"))\n  var v0 = (if (s == null) t else s.u?.d)\n  s?.u = null\n  println(s.u!!.e != null)\n  println(s!!.g)\n  var v1 = string\n  println(s!!.u.b)\n  println(s.f)\n}', '4:17 SENSELESS_COMPARISON', '5:4 UNNECESSARY_SAFE_CALL', '7:12 UNNECESSARY_NOT_NULL_ASSERTION', '9:11 SMARTCAST_IMPOSSIBLE', '9:12 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(string: String?, t: T?, boolean: Boolean?) {\n  t!!.b = null\n  if ((boolean == null && 6 < 3)) {\n    while (string != null) {\n      var v0: Int = s3((t?.b?.length - string?.length))\n    }\n  }\n  println(t == null)\n  println(t == null)\n  var v1 = string\n  if ((boolean || v1 == null)) {\n    println(0)\n  }\n}', '5:21 INITIALIZER_TYPE_MISMATCH', '5:26 UNNECESSARY_SAFE_CALL', '5:38 UNSAFE_OPERATOR_CALL', '5:40 ARGUMENT_TYPE_MISMATCH', '5:46 UNNECESSARY_SAFE_CALL', '8:11 SENSELESS_COMPARISON', '9:11 SENSELESS_COMPARISON', '11:8 CONDITION_TYPE_MISMATCH'],
  ['fun f(int: Int?, t: T?, boolean: Boolean?) {\n  if (t != null) {\n    var v0 = (boolean ?: (int != null ?: null))\n    println(int)\n  }\n  println((if (t != t) s3(3) else int))\n  val v1 = (S(null, null, 1, "s"))!!\n  if (boolean == false) {\n    println(t)\n  }\n}', '3:34 USELESS_ELVIS_LEFT_IS_NULL', '7:35 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(int: Int?, t: T?, s: S, boolean: Boolean?) {\n  if (!(boolean != null)) {\n    println((null != s.t?.e || s != null))\n    if (t?.d?.b != null) {\n      t.d = t!!.d.d!!\n    }\n  } else {\n    if ((s == null) == true) {\n      println(0)\n    }\n  }\n}', '3:32 SENSELESS_COMPARISON', '5:13 SMARTCAST_IMPOSSIBLE', '5:14 UNNECESSARY_NOT_NULL_ASSERTION', '8:10 SENSELESS_COMPARISON'],
  ['fun f(int: Int?, string: String?, t: T?, s: S?, boolean: Boolean?) {\n  var v0 = string!!\n  while (!(!(t == null))) {\n    return\n  }\n  if ((s != s || boolean)) {\n    v0 = string\n  } else {\n    s!!.u = t.c\n  }\n  val v1 = (s5(s?.u?.c) ?: s?.t)\n  if (t!!.b != null) {\n    var v2: Int? = (int ?: null)\n  }\n}', '6:18 CONDITION_TYPE_MISMATCH', '11:16 ARGUMENT_TYPE_MISMATCH', '11:25 USELESS_ELVIS', '12:8 UNNECESSARY_NOT_NULL_ASSERTION', '13:25 USELESS_ELVIS_RIGHT_IS_NULL'],
  ['fun f(int: Int?, t: T?, s: S?, boolean: Boolean?) {\n  var v0 = 5\n  if (s?.g == null) {\n    if ((!(null != t) || boolean != null)) {\n      if (t.e == boolean) {\n        v0 = t?.a\n      }\n      v0 = null\n      v0 = int\n    } else {\n      if (s != null) {\n        return\n      }\n      if (s == s) {\n        return\n      }\n    }\n  }\n}', '5:12 UNSAFE_CALL', '6:17 ASSIGNMENT_TYPE_MISMATCH', '8:12 NULL_FOR_NONNULL_TYPE', '9:12 ASSIGNMENT_TYPE_MISMATCH', '14:11 SENSELESS_COMPARISON'],
  ['fun f(int: Int?, t: T?, boolean: Boolean?) {\n  val v0 = t?.b!!\n  var v1 = boolean\n  println((s4(t!!.b))!!)\n  v1 = v1 != null\n  if ((t != null || (null != int || int == null))) {\n    val v2 = (if (null != int) v0 else v0)\n  }\n}', '4:15 SMARTCAST_IMPOSSIBLE', '4:16 UNNECESSARY_NOT_NULL_ASSERTION', '4:22 UNNECESSARY_NOT_NULL_ASSERTION', '6:8 SENSELESS_COMPARISON', '6:37 SENSELESS_COMPARISON'],
  ['fun f(int: Int?, t: T, s: S?, boolean: Boolean?) {\n  s!!.u = null\n  var v0: String = t?.b\n  v0 = s!!.g\n  while (boolean) {\n    if ((s == s || boolean != s!!.u?.e)) {\n      if (!(v0 == null)) {\n        v0 = null\n        println(t!!.c)\n        println(S(null, null, 1, "s"))\n      }\n    } else {\n      println(0)\n    }\n  }\n}', '3:21 UNNECESSARY_SAFE_CALL', '3:23 INITIALIZER_TYPE_MISMATCH', '4:9 UNNECESSARY_NOT_NULL_ASSERTION', '5:10 CONDITION_TYPE_MISMATCH', '6:32 UNNECESSARY_NOT_NULL_ASSERTION', '7:13 SENSELESS_COMPARISON', '8:14 NULL_FOR_NONNULL_TYPE', '9:18 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(t: T?, s: S?) {\n  if (((s.u?.b != null && s == null) && t!!.b != null)) {\n    println(s?.f)\n    val v0 = (s2(t?.b) ?: null)\n  }\n  while (s.f > s.f) {\n    val v1: Boolean? = t?.b?.length > s?.f\n    s!!.u = null\n  }\n}', '2:10 UNSAFE_CALL', '4:19 UNNECESSARY_SAFE_CALL', '4:24 USELESS_ELVIS_RIGHT_IS_NULL', '6:11 UNSAFE_CALL', '6:17 UNSAFE_CALL', '7:37 UNSAFE_OPERATOR_CALL', '7:39 ARGUMENT_TYPE_MISMATCH'],
  ['fun f(int: Int, string: String?, t: T, s: S?, boolean: Boolean?) {\n  println(int ?: return)\n  println((int != null && t == null))\n  while (boolean != null) {\n    var v0 = t.e == null\n    if (((null == t || string == null) || v0 == null)) {\n      println(t.c!!)\n      while (boolean != null) {\n        v0 = (s7(v0) ?: null)\n      }\n    } else {\n      println(0)\n    }\n  }\n}', '2:15 USELESS_ELVIS', '3:12 SENSELESS_COMPARISON', '3:27 SENSELESS_COMPARISON', '6:11 SENSELESS_COMPARISON', '6:43 SENSELESS_COMPARISON', '8:14 SENSELESS_COMPARISON', '9:12 ASSIGNMENT_TYPE_MISMATCH', '9:22 USELESS_ELVIS_RIGHT_IS_NULL'],
  ['fun f(int: Int?, string: String?, t: T?, s: S?) {\n  s!!.u = null\n  println(string ?: return)\n  s!!.u = t?.d!!.c\n  if ((t == null || int != null)) {\n    val v0 = t!!.d.a\n    println(string)\n    val v1: Int? = v0\n  }\n  println(t ?: return)\n  println(s)\n  val v2 = 5 ?: return\n  t!!.d = null\n}', '4:4 UNNECESSARY_NOT_NULL_ASSERTION', '5:8 SENSELESS_COMPARISON', '6:14 SMARTCAST_IMPOSSIBLE', '6:15 UNNECESSARY_NOT_NULL_ASSERTION', '10:13 USELESS_ELVIS', '12:14 USELESS_ELVIS', '13:4 UNNECESSARY_NOT_NULL_ASSERTION'],
  ['fun f(int: Int, t: T?, s: S?, boolean: Boolean?) {\n  var v0: Boolean = s == null\n  s!!.u = t?.d\n  println(int ?: return)\n  if (s == s) {\n    val v1: S? = s\n  } else {\n    if (t!!.d!!.e == t.d.e) {\n      val v2 = int < int\n      println(t ?: return)\n    }\n    val v3: String? = s?.g\n  }\n}', '4:15 USELESS_ELVIS', '8:22 SMARTCAST_IMPOSSIBLE', '10:17 USELESS_ELVIS', '12:24 UNNECESSARY_SAFE_CALL'],
  ['fun f(string: String?, t: T?, s: S) {\n  println(string)\n  println(s!!.f)\n  s.u = null\n  var v0 = !(s != null)\n  if ((s != null && t == null)) {\n    return\n  }\n  println(s)\n  v0 = (t.a == null) == true\n  v0 = t?.d?.e\n  v0 = null\n  while (s!!.g!!.length < string?.length) {\n    v0 = t?.e\n  }\n}', '3:12 UNNECESSARY_NOT_NULL_ASSERTION', '5:14 SENSELESS_COMPARISON', '6:8 SENSELESS_COMPARISON', '10:10 UNSAFE_CALL', '11:14 ASSIGNMENT_TYPE_MISMATCH', '12:8 NULL_FOR_NONNULL_TYPE', '13:11 UNNECESSARY_NOT_NULL_ASSERTION', '13:15 UNNECESSARY_NOT_NULL_ASSERTION', '13:27 ARGUMENT_TYPE_MISMATCH', '14:13 ASSIGNMENT_TYPE_MISMATCH'],
  ['fun f(t: T?, s: S?, boolean: Boolean?) {\n  val v0: String = s?.g\n  while (boolean) {\n    if (null != s) {\n      return\n    }\n  }\n  println(v0.length)\n  println("q")\n  if (!(v0 != null)) {\n    val v1 = t.e != s?.t?.e\n  }\n  if (t != null) {\n    s.u = t\n    return\n  }\n  println(t?.a < 3)\n  s.u = t\n}', '2:23 INITIALIZER_TYPE_MISMATCH', '3:10 CONDITION_TYPE_MISMATCH', '10:9 SENSELESS_COMPARISON', '11:15 UNSAFE_CALL', '14:6 UNSAFE_CALL', '17:16 UNSAFE_OPERATOR_CALL', '18:4 UNSAFE_CALL'],
  ['fun f(t: T?, s: S?) {\n  println((if (t?.e != null) T(1, null, null, null, true) else t?.c.d))\n  if (t!!.d!!.a != null) {\n    if (!(s != null)) {\n      t?.b = null\n      println((if (!(t!!.d.e != null)) t else t.c))\n    }\n  }\n  if (t?.e != null) {\n    println(s)\n    println(s!!.u)\n  }\n  println(s6(s6(s)))\n}', '2:68 UNSAFE_CALL', '5:8 UNNECESSARY_SAFE_CALL', '6:22 SMARTCAST_IMPOSSIBLE', '6:23 UNNECESSARY_NOT_NULL_ASSERTION', '9:8 UNNECESSARY_SAFE_CALL'],
  ['fun f(int: Int, t: T?) {\n  if (((t?.b != null && t?.e != null) && (t!!.d!!.e == null || t.d.b != null))) {\n    val v0 = t?.e\n  }\n  t!!.d = t!!.d\n  println((if ((int != null) != false) t!!.c!!.d else t))\n  val v1 = (t!!.e != null || int != null)\n}', '2:26 UNNECESSARY_SAFE_CALL', '2:44 UNNECESSARY_NOT_NULL_ASSERTION', '2:64 SMARTCAST_IMPOSSIBLE', '3:15 UNNECESSARY_SAFE_CALL', '5:12 UNNECESSARY_NOT_NULL_ASSERTION', '6:17 SENSELESS_COMPARISON', '6:41 UNNECESSARY_NOT_NULL_ASSERTION', '7:14 UNNECESSARY_NOT_NULL_ASSERTION', '7:30 SENSELESS_COMPARISON'],
  ['fun f(t: T?) {\n  while ((S(null, null, 1, "s")) != null) {\n    return\n  }\n  if (t!!.d.e == null) {\n    if (t.e != null) {\n      println((if (t == null) t else (if (t?.e != null) t else t?.d)))\n    } else {\n      while ((!(t!!.b == null)) == true) {\n        println(s4(t!!.b))\n      }\n      if (t.e == null) {\n        println(0)\n      } else {\n        println(0)\n      }\n    }\n  }\n}', '2:10 SENSELESS_COMPARISON', '5:12 UNSAFE_CALL', '7:20 SENSELESS_COMPARISON', '7:44 UNNECESSARY_SAFE_CALL', '7:65 UNNECESSARY_SAFE_CALL', '9:18 UNNECESSARY_NOT_NULL_ASSERTION', '10:20 SMARTCAST_IMPOSSIBLE', '10:21 UNNECESSARY_NOT_NULL_ASSERTION', '12:11 SENSELESS_COMPARISON'],
  ['fun f(int: Int, string: String?, t: T?, s: S?) {\n  var v0 = s5(t)\n  println((if (string == null) s else s))\n  println(s)\n  println(int)\n  var v1 = s4((if (s?.u.e != null) s!!.g else string))\n  println(s)\n  v0 = (t ?: null)\n  v0 = (if (!(t?.e == null)) v0 else v0!!)\n  while (v1?.length < int) {\n    println(0)\n  }\n}', '2:15 ARGUMENT_TYPE_MISMATCH', '6:16 ARGUMENT_TYPE_MISMATCH', '6:24 UNSAFE_CALL', '8:6 ASSIGNMENT_TYPE_MISMATCH', '8:11 USELESS_ELVIS_RIGHT_IS_NULL', '9:40 UNNECESSARY_NOT_NULL_ASSERTION', '10:12 UNNECESSARY_SAFE_CALL', '10:21 UNSAFE_OPERATOR_CALL'],
  ['fun f(t: T?) {\n  t?.d = (if (null != (S(null, null, 1, "s"))) t else t)\n  println(t?.b!!)\n  println(((if (t!!.e != null) S(null, null, 1, "s") else S(null, null, 1, "s")) ?: s6(S(null, null, 1, "s"))))\n  var v0 = ((t.b.length - 4) ?: (t!!.a - 6))\n  v0 = 2\n  v0 = v0\n  v0 = v0\n  println(t?.c!!)\n  println(t ?: return)\n}', '2:15 SENSELESS_COMPARISON', '4:18 UNNECESSARY_NOT_NULL_ASSERTION', '4:82 USELESS_ELVIS', '5:14 SMARTCAST_IMPOSSIBLE', '5:30 USELESS_ELVIS', '5:35 UNNECESSARY_NOT_NULL_ASSERTION', '5:40 UNSAFE_OPERATOR_CALL', '9:12 UNNECESSARY_SAFE_CALL', '10:13 USELESS_ELVIS'],
];
/** Random programs with the output that Kotlin 2.5.0 and the JVM give, and the line of the exception. */
const RUNS: [source: string, output: string][] = [
  ['fun f8(string: String?, t: T?, boolean: Boolean) {\n  println(string!!)\n  t?.d = s5(t)\n  var v0: T = t!!\n  println(boolean ?: return)\n  val v1: Boolean? = null != t\n}\nfun main() {\n  println("-")\n  f8("p", T(null, null, T(2, "c", null, null, false), null, null), true)\n  println("-")\n  f8("q", T(1, "ab", null, null, true), false)\n  println("-")\n  f8("p", null, false)\n  println("-")\n  f8("abc", null, true)\n}', '-\np\ntrue\n-\nq\nfalse\n-\np\n#NullPointerException 13'],
  ['fun f320(t: T?, boolean: Boolean?) {\n  if (null != t) {\n    println("p")\n    t?.d = (if (t?.b!!.length != null) t else t)\n    val v0 = (t?.a ?: s3(5)) ?: return\n  }\n  while (t?.c?.d != t) {\n    println(0)\n  }\n}\nfun main() {\n  println("-")\n  f320(null, true)\n  println("-")\n  f320(null, false)\n  println("-")\n  f320(T(null, null, T(2, "c", null, null, false), null, null), true)\n  println("-")\n  f320(null, null)\n}', '-\n-\n-\np\n#NullPointerException 13'],
  ['fun f85(t: T?) {\n  if (((t == null || t?.d!!.e != null) || (t != null || t.e != null))) {\n    println(t?.b)\n    if (t != null) {\n      return\n    }\n  } else {\n    t.b = (("p") + t?.b)\n    println((T(1, null, null, null, true)) != t)\n  }\n}\nfun main() {\n  println("-")\n  f85(T(3, "p", T(4, null, null, null, null), T(5, "q", null, null, true), false))\n  println("-")\n  f85(T(1, "ab", null, null, true))\n  println("-")\n  f85(null)\n  println("-")\n  f85(null)\n}', '-\np\n-\n#NullPointerException 11'],
  ['fun f238(int: Int?, t: T?, boolean: Boolean?) {\n  if (t.d != null) {\n    if (int != null) {\n      t.b = t?.b\n      var v0: String? = t?.b\n    }\n    println(s3(s3(t!!.a)))\n  }\n}\nfun main() {\n  println("-")\n  f238(0, T(3, "p", T(4, null, null, null, null), T(5, "q", null, null, true), false), false)\n  println("-")\n  f238(-7, null, true)\n  println("-")\n  f238(1, T(1, "ab", null, null, true), null)\n  println("-")\n  f238(5, T(1, "ab", null, null, true), true)\n}', '-\n3\n-\n#NullPointerException 11'],
  ['fun f310(t: T?) {\n  val v0 = t?.e != null\n  val v1 = T(1, null, null, null, true)\n  println(v1.d)\n  var v2 = t!!.c.b\n  if (((t != null && t!!.b == null) || v2 != null)) {\n    println(0)\n  } else {\n    println(0)\n  }\n}\nfun main() {\n  println("-")\n  f310(T(null, null, T(2, "c", null, null, false), null, null))\n  println("-")\n  f310(null)\n  println("-")\n  f310(null)\n  println("-")\n  f310(T(3, "p", T(4, null, null, null, null), T(5, "q", null, null, true), false))\n}', '-\nnull\n0\n-\nnull\n#NullPointerException 14'],
  ['fun f123(int: Int?, t: T?) {\n  println(t ?: return)\n  println(int)\n  val v0 = t\n  if ((S(null, null, 1, "s")) == (S(null, null, 1, "s"))) {\n    t?.d = null\n  } else {\n    println(0)\n  }\n}\nfun main() {\n  println("-")\n  f123(-7, null)\n  println("-")\n  f123(null, null)\n  println("-")\n  f123(1, null)\n  println("-")\n  f123(1, null)\n}', '-\n-\n-\n-\n#end'],
  ['fun f235(t: T?) {\n  val v0: Boolean? = t?.e\n  println(t ?: return)\n  println(((S(null, null, 1, "s")) != null && null != t))\n  t?.d = t\n  if (v0 == null) {\n    println(0)\n  }\n}\nfun main() {\n  println("-")\n  f235(null)\n  println("-")\n  f235(T(1, "ab", null, null, true))\n  println("-")\n  f235(null)\n  println("-")\n  f235(T(null, null, T(2, "c", null, null, false), null, null))\n}', '-\n-\nT@5910e440\ntrue\n-\n-\nT@6267c3bb\ntrue\n0\n#end'],
  ['fun f36(int: Int?, string: String, t: T?) {\n  println((string != null && t == null))\n  println(t?.a)\n  var v0 = (t?.e != null)!! ?: return\n  println(string)\n  println(int)\n  if (int != int) {\n    return\n  }\n}\nfun main() {\n  println("-")\n  f36(null, "", null)\n  println("-")\n  f36(-7, "q", null)\n  println("-")\n  f36(null, "", null)\n  println("-")\n  f36(0, "p", T(1, "ab", null, null, true))\n}', '-\ntrue\nnull\n\nnull\n-\ntrue\nnull\nq\n-7\n-\ntrue\nnull\n\nnull\n-\nfalse\n1\np\n0\n#end'],
  ['fun f151(int: Int?, string: String?, t: T?) {\n  var v0 = t?.c\n  println((v0 != null || v0 != null))\n  println(t ?: return)\n  println(v0 ?: return)\n  println(int ?: return)\n}\nfun main() {\n  println("-")\n  f151(null, "", T(1, "ab", null, null, true))\n  println("-")\n  f151(null, null, T(1, "ab", null, null, true))\n  println("-")\n  f151(null, null, null)\n  println("-")\n  f151(null, null, null)\n}', '-\nfalse\nT@70177ecd\n-\nfalse\nT@1e80bfe8\n-\nfalse\n-\nfalse\n#end'],
  ['fun f100(int: Int?, string: String?, t: T?, s: S, boolean: Boolean?) {\n  println(int)\n  println(s ?: return)\n  while (boolean != false) {\n    s.u = null\n    if (null != t) {\n      while (boolean != null) {\n        val v0 = null == boolean\n      }\n    }\n  }\n  println(int)\n  t!!.d = null\n  t.b = null\n}\nfun main() {\n  println("-")\n  f100(5, "p", T(1, "ab", null, null, true), S(null, null, 1, "s"), false)\n}', '-\n5\nS@27d6c5e0\n5\n#end'],
];

describe('null safety against the real Kotlin 2.5.0', () => {
  it('reports the same errors and warnings for the presets', () => {
    expect(Object.fromEntries(nullsafePresets.map(({ id, code }) => [id, codes(code)]))).toEqual({
      'ns-book': ['2 UNSAFE_CALL', '10 NULL_FOR_NONNULL_TYPE'],
      'ns-assign': [], 'ns-nested': [], 'ns-smart': [],
      'ns-join': ['10 UNSAFE_CALL'],
      'ns-loop': ['8 UNSAFE_CALL'],
      'ns-mutable': ['5 SMARTCAST_IMPOSSIBLE'],
      'ns-warn': ['2 SENSELESS_COMPARISON', '3 UNNECESSARY_SAFE_CALL', '4 UNNECESSARY_NOT_NULL_ASSERTION', '5 USELESS_ELVIS', '6 USELESS_ELVIS_RIGHT_IS_NULL'],
      'ns-bang': [],
    });
  });
  it.each(REAL)('reports the same as the real compiler for %s', (text, ...real) => {
    const skip = HEAD.split('\n').length - 1;
    const left = messages(HEAD + text);
    for (const one of real) {
      const [, line, column, code] = /^(\d+):(\d+) (\w+)$/.exec(one)!;
      // The two compilers point to different ends of the same expression in some places.
      const at = left.findIndex((mine) => mine.line === Number(line) + skip && mine.code === code && Number(column) >= mine.from - 6 && Number(column) <= mine.to);
      expect(at, one).toBeGreaterThanOrEqual(0);
      left.splice(at, 1);
    }
    expect(left).toEqual([]);
  });
  it.each(RUNS)('prints the same as the JVM for %s', (text, real) => expect(run(HEAD + text)).toBe(numbered(real)));
  it('prints the same as the JVM for the presets that compile', () => {
    expect(run(preset('ns-assign'))).toBe('asked\nGong\nnobody\nnobody\n#end');
    expect(run(preset('ns-nested'))).toBe('4\n4\nnull\nnull\n#end');
    expect(run(preset('ns-smart'))).toBe('4\n0\n4\ntrue\n#end');
    expect(run(preset('ns-warn'))).toBe('3\nAda\nAda\nnull\n#end');
    expect(run(preset('ns-bang'))).toBe('3\nnone\n#NullPointerException 8');
  });
});

describe('what the compiler knows', () => {
  const known = (source: string, index: number) => Object.fromEntries(analysis(source).frames[index]!.event!.known.map((one) => [one.text, typeText(one.now)]));
  it('keeps only what holds on every way that comes together', () => {
    const { frames } = analysis(preset('ns-join'));
    const joins = frames.flatMap(({ event }, index) => (event?.kind === 'join' ? [index] : []));
    expect(known(preset('ns-join'), joins[1]!)).toEqual({ a: 'String?', b: 'String?', x: 'String' });
  });
  it('forgets a variable that the loop changes, and keeps the others', () => {
    const source = 'fun f(a: String?, b: String?) {\n  var x = a\n  if (x == null || b == null) return\n  while (b.length > 3) {\n    x = null\n  }\n  println(b.length)\n  println(x.length)\n}';
    expect(codes(source)).toEqual(['8 UNSAFE_CALL']);
  });
  it.each([
    ['a != null && b != null', [], ['4', '5']],
    ['a == null || b == null', ['4', '5'], []],
    ['!(a == null || b == null)', [], ['4', '5']],
    ['a != null || b != null', ['4', '5'], ['4', '5']],
  ])('draws the right conclusions from %s', (condition, inside, otherwise) => {
    const lines = (text: string) => codes(text).filter((one) => one.endsWith('UNSAFE_CALL')).map((one) => one.split(' ')[0]);
    const text = (first: string, second: string) => `fun f(a: String?, b: String?) {\n  if (${condition}) {\n    ${first}\n    println(a.length)\n    println(b.length)\n  } else ${second}\n}`;
    expect(lines(text('println(0)', 'println(1)'))).toEqual(inside);
    expect(lines(`fun f(a: String?, b: String?) {\n  if (${condition}) return\n  println(0)\n  println(a.length)\n  println(b.length)\n}`)).toEqual(otherwise);
  });
  it('accepts the answers of the exercise and of the quiz', () => {
    const fixed = preset('ns-loop').replace('    at = at.next\n    println(at.value)', '    println(at.value)\n    at = at.next');
    expect(analysis(fixed).typed.messages).toEqual([]);
    expect(analysis(fixed).run!.output).toEqual(['1', '2', '3']);
    const room = (kind: string, body: string) => codes(`class Guest(val name: String)\nclass Room(${kind} guest: Guest?)\nfun f(room: Room) {\n${body}\n}`);
    const direct = 'if (room.guest != null) println(room.guest.name)';
    const stored = 'val ok = room.guest != null\nif (ok) println(room.guest.name)';
    const local = 'val g = room.guest\nif (g != null) println(g.name)';
    expect([direct, local, stored].map((body) => room('var', body).length)).toEqual([1, 0, 1]);
    expect([direct, local, stored].map((body) => room('val', body).length)).toEqual([0, 0, 0]);
  });
});

describe('the steps and the tables', () => {
  it('goes through the five parts and counts the places', () => {
    const { frames, sums, places, refused, run: result } = analysis(preset('ns-book'));
    expect([...new Set(frames.map((frame) => frame.phase))]).toEqual(['types', 'flow', 'places', 'run', 'sum']);
    expect(refused).toBe(true);
    expect(places.map(({ kind }) => kind)).toEqual(['unsafe', 'checked', 'safe']);
    expect(sums.map((sum) => [sum.kind, sum.places, sum.times, sum.nulls])).toEqual([['declared', 0, 0, 0], ['checked', 1, 0, 0], ['safe', 1, 1, 0], ['elvis', 0, 0, 0], ['assert', 0, 0, 0], ['unsafe', 1, 1, 1]]);
    expect(result!.end.kind).toBe('null');
  });
  it('computes the right side of an assignment only if the chain does not break', () => {
    const { run: result, sums } = analysis(preset('ns-assign'));
    expect(result!.output.filter((line) => line === 'asked')).toHaveLength(1);
    expect(sums.find((sum) => sum.kind === 'safe')).toEqual({ kind: 'safe', places: 4, times: 12, nulls: 6 });
  });
  it('works without main and stops programs that run too long or too deep', () => {
    expect(analysis('fun f(a: String?): Int = a?.length ?: 0').run).toBeUndefined();
    expect(analysis('fun main() {\n  var i = 0\n  while (i < 1) i = i * 1\n}').run!.end.kind).toBe('long');
    expect(analysis('fun f(i: Int): Int = f(i + 1)\nfun main() { println(f(0)) }').run!.end.kind).toBe('deep');
    expect(analysis('fun main() { println(1 / 0) }').run!.end.kind).toBe('zero');
  });
  it('explains wrong input with its place', () => {
    expect(issue('fun f() { println(x) }').message).toBe('没有叫 x 的变量。');
    expect(issue('fun f() { val x = null }').message).toContain('只看 null 推不出类型');
    expect(issue('fun f() {\n  return\n  println(1)\n}').message).toBe('程序走不到这一句。');
    expect(issue('/* a /* b */ fun f() { }').message).toContain('注释没有结束');
    expect(issue('fun f() { println("a$b") }').message).toContain('不能写反斜杠和 $');
    expect(issue(`fun f() { }${' '.repeat(NS_LIMITS.source)}`).message).toContain('最多');
    expect(issue('fun f(x: String?) { if (x == null) println(x!!) }').message).toBe('这里一定是 null，!! 一定会出错。');
  });
  it('stays within the number of steps for every preset', () => {
    for (const { code } of nullsafePresets) expect(analysis(code).frames.length).toBeLessThan(40);
  });
});
