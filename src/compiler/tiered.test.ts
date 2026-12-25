import { describe, expect, it } from 'vitest';
import { tieredPresets } from '../content/tiered';
import { compileFunctions } from './functions';
import { runSpeculation, type FunctionInfo } from './speculate';
import { analyzeTiered, codeText, RUN_KINDS, TIER_LIMITS, type RunKind, type TierAnalysis } from './tiered';
import { runTiered, versionsOf } from './tiermachine';
import { compilerThreads, HOTSPOT_THRESHOLDS, tuningFor } from './tierpolicy';

const analysis = (source: string): TierAnalysis => { const result = analyzeTiered(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeTiered(source); if (result.ok) throw new Error('no issue'); return result.issue; };
const preset = (id: string) => tieredPresets.find((item) => item.id === id)!.code;
const tasks = (source: string, kind: RunKind = 'tiered') => analysis(source).runs[kind].tasks.map(({ fn, level, osr }) => `${fn === '@main' ? 'main' : fn}${osr === undefined ? '' : `@${osr}`}:${level}`).join(' ');
const hash = (text: string) => { let sum = 0xcbf29ce484222325n; for (const char of text) sum = ((sum ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n) & 0xffffffffffffffffn; return sum.toString(16).padStart(16, '0'); };

/**
 * Random programs, translated to Java and run by JDK 21.0.13 with -Xbatch, -XX:+PrintTieredEvents,
 * -XX:CompileThresholdScaling and, for 'c2', -XX:-TieredCompilation; no inlining, no uncommon traps.
 * The first hash stands for all its notifications and compilations, one per line, the second for its output.
 */
const REAL: [source: string, scale: number, kind: 'tiered' | 'c2', lines: number, events: string, output: string][] = [
  ["int f0(int p0) {\n  int v0 = (0 + p0);\n  if ((p0 + p0) < (v0 - 2)) {\n    int v1 = ((p0 * 5) * v0);\n    v0 = 8;\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n    v1 = 8;\n    if (v1 > 90000) { v1 = 0; }\n    if (v1 < 0 - 90000) { v1 = 1; }\n  } else {\n    int v2 = ((p0 / 3) + 5);\n    int v3 = p0;\n  }\n  v0 = ((p0 * 3) + v0);\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint f1(int p0) {\n  return 9;\n}\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 397) {\n  int v6 = v4;\n  int v7 = v5;\n  v5 = f0(v5);\n  v4 = v4 + 1;\n}\nprint(v5);\nint v9 = 0;\nint v8 = 0;\nwhile (v8 < 546) {\n  v9 = f0(v9);\n  int v10 = v8;\n  v10 = ((v8 + 1) - v10);\n  if (v10 > 90000) { v10 = 0; }\n  if (v10 < 0 - 90000) { v10 = 1; }\n  v9 = f1(v9);\n  v8 = v8 + 1;\n}\nprint(v9);\n", 0.05, 'tiered', 44, '5c017b1c1823e937', '4e1fe1181d1045e0'],
  ["int f0(int p0, int p1, int p2) {\n  int v0 = (p1 + p1);\n  v0 = (7 - v0);\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint v2 = 0;\nint v1 = 0;\nwhile (v1 < 487) {\n  int v3 = 0;\n  while (v3 < 2) {\n    v2 = f0(v3, v3, 12);\n    v2 = f0(v3, v2, v1);\n    v3 = v3 + 1;\n  }\n  v2 = (v2 * 4);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  v2 = ((v2 - v2) - 2);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  v2 = f0(v1, 8, v1);\n  v1 = v1 + 1;\n}\nprint(v2);\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 403) {\n  int v6 = 0;\n  while (v6 < 3) {\n    v5 = f0(2, v4, 1);\n    v6 = v6 + 1;\n  }\n  v5 = f0(v4, v5, v5);\n  v5 = f0(1, v4, 4);\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.05, 'tiered', 109, '17050dce541b16a7', '9e7f771f92c68c29'],
  ["int f0() {\n  int v0 = 9;\n  v0 = 2;\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint v2 = 0;\nint v1 = 0;\nwhile (v1 < 202) {\n  v2 = ((2 - v2) / 7);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  if ((v1 + v2) >= (v2 * 5)) {\n    v2 = f0();\n  }\n  v2 = f0();\n  v1 = v1 + 1;\n}\nprint(v2);\n", 0.05, 'tiered', 19, '179bd02a0cee234a', 'af63af4c8601a015'],
  ["int f0(int p0, int p1) {\n  return ((p0 * 1) - p0);\n}\nint f1(int p0, int p1) {\n  int v0 = (p0 + p0);\n  v0 = f0(p1, 16);\n  v0 = f0(8, p0);\n  v0 = p1;\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint v2 = 0;\nint v1 = 0;\nwhile (v1 < 155) {\n  int v3 = 1;\n  v2 = f1(v2, v1);\n  v1 = v1 + 1;\n}\nprint(v2);\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 52) {\n  v5 = v4;\n  if (v5 > 90000) { v5 = 0; }\n  if (v5 < 0 - 90000) { v5 = 1; }\n  v5 = ((v4 - 5) - v5);\n  if (v5 > 90000) { v5 = 0; }\n  if (v5 < 0 - 90000) { v5 = 1; }\n  int v6 = 0;\n  while (v6 < 5) {\n    v5 = v6;\n    if (v5 > 90000) { v5 = 0; }\n    if (v5 < 0 - 90000) { v5 = 1; }\n    v5 = f1(20, 12);\n    v6 = v6 + 1;\n  }\n  v5 = f0(9, v4);\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.05, 'tiered', 33, '993c9980afd2a1d2', 'f0dff85ea58adcf9'],
  ["int f0(int p0) {\n  return 6;\n}\nint f1(int p0, int p1, int p2) {\n  int v0 = (p1 * 4);\n  int v1 = 0;\n  while (v1 < 36) {\n    v0 = (3 - v1);\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n    v1 = v1 + 1;\n  }\n  v0 = p2;\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  int v2 = 0;\n  while (v2 < 44) {\n    int v3 = 5;\n    v2 = v2 + 1;\n  }\n  return v0;\n}\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 239) {\n  v5 = f1(15, v4, 13);\n  v5 = f0(v5);\n  v4 = v4 + 1;\n}\nprint(v5);\nint v7 = 0;\nint v6 = 0;\nwhile (v6 < 367) {\n  v7 = 8;\n  if (v7 > 90000) { v7 = 0; }\n  if (v7 < 0 - 90000) { v7 = 1; }\n  v7 = f0(v6);\n  v7 = ((9 - v7) + 1);\n  if (v7 > 90000) { v7 = 0; }\n  if (v7 < 0 - 90000) { v7 = 1; }\n  v7 = f0(v6);\n  v6 = v6 + 1;\n}\nprint(v7);\n", 0.02, 'tiered', 62, 'c046fbe480e6c0be', '3dc19e181410312b'],
  ["int f0() {\n  return 6;\n}\nint f1(int p0, int p1) {\n  return ((p1 - p1) - p1);\n}\nint f2(int p0, int p1) {\n  int v0 = (p0 + p0);\n  int v1 = 0;\n  while (v1 < 5) {\n    v0 = p1;\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n    v1 = v1 + 1;\n  }\n  return v0;\n}\nint f3(int p0) {\n  int v2 = (p0 + 2);\n  v2 = v2;\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  return v2;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 484) {\n  int v5 = 0;\n  while (v5 < 5) {\n    v4 = f1(4, v5);\n    v4 = 6;\n    if (v4 > 90000) { v4 = 0; }\n    if (v4 < 0 - 90000) { v4 = 1; }\n    v5 = v5 + 1;\n  }\n  v4 = f3(0);\n  v3 = v3 + 1;\n}\nprint(v4);\nint v7 = 0;\nint v6 = 0;\nwhile (v6 < 496) {\n  int v8 = ((v6 + v6) * 3);\n  v7 = f1(4, v6);\n  v6 = v6 + 1;\n}\nprint(v7);\n", 0.02, 'tiered', 103, 'b03dc098bb6ea83d', '32e27e0cdcff18dc'],
  ["int f0() {\n  return 0;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 515) {\n  int v2 = ((v1 * 2) * v1);\n  int v3 = 0;\n  while (v3 < 5) {\n    v1 = f0();\n    int v4 = (0 + v2);\n    v3 = v3 + 1;\n  }\n  v1 = f0();\n  v0 = v0 + 1;\n}\nprint(v1);\n", 0.02, 'tiered', 89, 'bb0cd1e116f89c5f', 'af63ad4c86019caf'],
  ["int f0(int p0) {\n  int v0 = p0;\n  int v1 = (p0 - 2);\n  if (p0 > (p0 * 1)) {\n    v1 = ((p0 - p0) - v0);\n    if (v1 > 90000) { v1 = 0; }\n    if (v1 < 0 - 90000) { v1 = 1; }\n  } else {\n  }\n  int v2 = v0;\n  return v0;\n}\nint f1() {\n  int v3 = 2;\n  v3 = f0(2);\n  v3 = ((2 - v3) + v3);\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  v3 = 2;\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  return v3;\n}\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 354) {\n  v5 = f0(v5);\n  int v6 = 0;\n  while (v6 < 5) {\n    int v7 = 8;\n    if ((v7 - 3) != (2 + v6)) {\n      v5 = ((0 - v5) + v6);\n      if (v5 > 90000) { v5 = 0; }\n      if (v5 < 0 - 90000) { v5 = 1; }\n    }\n    v6 = v6 + 1;\n  }\n  v5 = f1();\n  v5 = f0(v5);\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.02, 'tiered', 109, 'e27fa318dfd113ab', 'af63af4c8601a015'],
  ["int f0(int p0) {\n  return ((p0 - p0) + 5);\n}\nint f1(int p0, int p1, int p2) {\n  int v0 = 8;\n  int v1 = (2 + p2);\n  v1 = f0(5);\n  int v2 = ((p1 - p0) + p1);\n  return v0;\n}\nint f2(int p0, int p1) {\n  return 5;\n}\nint f3() {\n  return 9;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 189) {\n  v4 = 4;\n  if (v4 > 90000) { v4 = 0; }\n  if (v4 < 0 - 90000) { v4 = 1; }\n  v4 = f3();\n  v3 = v3 + 1;\n}\nprint(v4);\nint v6 = 0;\nint v5 = 0;\nwhile (v5 < 370) {\n  int v7 = 0;\n  while (v7 < 5) {\n    int v8 = v6;\n    int v9 = v5;\n    v7 = v7 + 1;\n  }\n  v6 = (3 + v6);\n  if (v6 > 90000) { v6 = 0; }\n  if (v6 < 0 - 90000) { v6 = 1; }\n  v6 = f3();\n  v6 = f2(3, 3);\n  v5 = v5 + 1;\n}\nprint(v6);\n", 0.02, 'tiered', 91, '03613fe5f1ca297a', '8bd20c18404f1ac7'],
  ["int f0(int p0, int p1) {\n  int v0 = (p0 / 6);\n  int v1 = 0;\n  while (v1 < 2) {\n    if (v0 == (p1 + 3)) {\n      v0 = ((p0 / 4) - 4);\n      if (v0 > 90000) { v0 = 0; }\n      if (v0 < 0 - 90000) { v0 = 1; }\n    } else {\n      if ((p1 - 4) != v0) {\n        v0 = ((p0 / 7) / 4);\n        if (v0 > 90000) { v0 = 0; }\n        if (v0 < 0 - 90000) { v0 = 1; }\n      }\n      int v2 = ((p1 - p1) - 2);\n    }\n    v1 = v1 + 1;\n  }\n  return v0;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 212) {\n  int v5 = 0;\n  while (v5 < 5) {\n    v4 = f0(16, v4);\n    v5 = v5 + 1;\n  }\n  int v6 = 0;\n  while (v6 < 5) {\n    int v7 = v6;\n    v7 = f0(v6, v4);\n    int v8 = (1 - v4);\n    v6 = v6 + 1;\n  }\n  v4 = f0(v4, v3);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.02, 'tiered', 99, 'bb80c1062bfa171f', 'af63ad4c86019caf'],
  ["int f0(int p0, int p1) {\n  return 4;\n}\nint f1(int p0) {\n  int v0 = (p0 / 1);\n  int v1 = (p0 + v0);\n  if (v0 != (p0 + p0)) {\n    int v2 = 1;\n    int v3 = ((p0 - v0) / 3);\n    int v4 = ((v0 + p0) + 4);\n  } else {\n    v1 = (p0 + 1);\n    if (v1 > 90000) { v1 = 0; }\n    if (v1 < 0 - 90000) { v1 = 1; }\n  }\n  return v0;\n}\nint v6 = 0;\nint v5 = 0;\nwhile (v5 < 374) {\n  v6 = ((v6 / 1) * 1);\n  if (v6 > 90000) { v6 = 0; }\n  if (v6 < 0 - 90000) { v6 = 1; }\n  v6 = f1(7);\n  v5 = v5 + 1;\n}\nprint(v6);\nint v8 = 0;\nint v7 = 0;\nwhile (v7 < 226) {\n  int v9 = ((v7 / 3) - v8);\n  v8 = f1(8);\n  v7 = v7 + 1;\n}\nprint(v8);\n", 0.02, 'tiered', 48, 'f8232d42bad70545', '353371180f3f7ec2'],
  ["int f0(int p0) {\n  return ((p0 + 2) + p0);\n}\nint f1() {\n  int v0 = 8;\n  v0 = v0;\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint f2() {\n  int v1 = 6;\n  int v2 = 9;\n  return v1;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 527) {\n  int v5 = ((v3 + 3) - v3);\n  v4 = (v5 + v5);\n  if (v4 > 90000) { v4 = 0; }\n  if (v4 < 0 - 90000) { v4 = 1; }\n  v4 = f2();\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.02, 'tiered', 37, '363594e625d272d2', 'af63ab4c86019949'],
  ["int f0(int p0) {\n  return ((p0 + 4) - p0);\n}\nint f1(int p0) {\n  return 5;\n}\nint f2(int p0, int p1) {\n  int v0 = (p0 * 3);\n  if ((p1 + 3) > 9) {\n    v0 = ((2 - p1) / 1);\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n  } else {\n    int v1 = 0;\n    while (v1 < 8) {\n      v0 = (9 + p1);\n      if (v0 > 90000) { v0 = 0; }\n      if (v0 < 0 - 90000) { v0 = 1; }\n      v0 = f1(v0);\n      v1 = v1 + 1;\n    }\n    v0 = f1(2);\n  }\n  v0 = (p0 + 2);\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 366) {\n  v3 = 5;\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  v3 = f0(v2);\n  v3 = f1(v2);\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.02, 'tiered', 29, '3290d22aac66b70c', 'af63a84c86019430'],
  ["int f0() {\n  int v0 = 3;\n  int v1 = v0;\n  return v0;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 107) {\n  int v4 = 0;\n  while (v4 < 3) {\n    if ((v2 / 6) >= 5) {\n      v3 = (v2 + v4);\n      if (v3 > 90000) { v3 = 0; }\n      if (v3 < 0 - 90000) { v3 = 1; }\n      if ((v4 / 1) >= (v3 - 3)) {\n        v3 = f0();\n        v3 = v2;\n        if (v3 > 90000) { v3 = 0; }\n        if (v3 < 0 - 90000) { v3 = 1; }\n      }\n    } else {\n      v3 = f0();\n    }\n    v3 = f0();\n    v4 = v4 + 1;\n  }\n  v3 = f0();\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.02, 'tiered', 31, '3cfd2b723421be2a', 'af63ae4c86019e62'],
  ["int f0(int p0, int p1, int p2) {\n  return 6;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 435) {\n  int v2 = ((v0 - v1) - v1);\n  int v3 = ((v1 / 6) - v2);\n  v2 = (v1 / 5);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  v1 = f0(v1, 7, v1);\n  v0 = v0 + 1;\n}\nprint(v1);\n", 0.01, 'tiered', 58, '84cfa063d6f0f40f', 'af63ab4c86019949'],
  ["int f0(int p0) {\n  return 0;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 476) {\n  int v2 = (9 + v1);\n  int v3 = ((v1 - v2) * 3);\n  v1 = f0(v1);\n  v0 = v0 + 1;\n}\nprint(v1);\n", 0.01, 'tiered', 58, '84cfa063d6f0f40f', 'af63ad4c86019caf'],
  ["int f0() {\n  int v0 = 5;\n  int v1 = v0;\n  v0 = ((v0 + v0) + v0);\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint f1() {\n  int v2 = 9;\n  v2 = f0();\n  v2 = v2;\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  return v2;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 388) {\n  int v5 = ((v4 + 4) + 2);\n  v5 = f1();\n  int v6 = 3;\n  v4 = f1();\n  v3 = v3 + 1;\n}\nprint(v4);\nint v8 = 0;\nint v7 = 0;\nwhile (v7 < 311) {\n  v8 = f1();\n  int v9 = 0;\n  while (v9 < 6) {\n    v8 = f1();\n    if (v8 < 3) {\n      v8 = v7;\n      if (v8 > 90000) { v8 = 0; }\n      if (v8 < 0 - 90000) { v8 = 1; }\n      v8 = f1();\n      int v10 = 9;\n    }\n    v9 = v9 + 1;\n  }\n  int v11 = (5 + v8);\n  v8 = f1();\n  v7 = v7 + 1;\n}\nprint(v8);\n", 0.01, 'tiered', 78, '7e334d9e1238ed39', '21582f5e3018ed2b'],
  ["int f0(int p0, int p1) {\n  return 3;\n}\nint f1(int p0, int p1) {\n  int v0 = (p1 + 4);\n  v0 = v0;\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  int v1 = 3;\n  return v0;\n}\nint f2(int p0) {\n  int v2 = 2;\n  int v3 = 1;\n  int v4 = 9;\n  return v2;\n}\nint f3(int p0, int p1, int p2) {\n  return 3;\n}\nint v6 = 0;\nint v5 = 0;\nwhile (v5 < 57) {\n  int v7 = 2;\n  if (v7 < (v6 + 3)) {\n    v7 = f1(v5, v6);\n  }\n  v6 = f3(10, 15, 4);\n  v6 = f1(v5, 6);\n  v5 = v5 + 1;\n}\nprint(v6);\nint v9 = 0;\nint v8 = 0;\nwhile (v8 < 244) {\n  v9 = 9;\n  if (v9 > 90000) { v9 = 0; }\n  if (v9 < 0 - 90000) { v9 = 1; }\n  int v10 = 0;\n  while (v10 < 4) {\n    int v11 = 1;\n    v11 = ((v8 / 6) * 5);\n    if (v11 > 90000) { v11 = 0; }\n    if (v11 < 0 - 90000) { v11 = 1; }\n    v10 = v10 + 1;\n  }\n  v9 = f1(v8, 1);\n  v8 = v8 + 1;\n}\nprint(v9);\n", 0.01, 'tiered', 69, '7e018455fc9dd14f', '0d59e6f0f86c1977'],
  ["int f0(int p0, int p1) {\n  int v0 = (p1 + p0);\n  if ((p0 / 1) == (v0 - p1)) {\n    v0 = 7;\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n    if ((p1 - p1) > (7 - v0)) {\n    } else {\n      int v1 = (4 - p1);\n      if (v0 > (0 - v1)) {\n      } else {\n        v0 = ((p1 / 3) - v0);\n        if (v0 > 90000) { v0 = 0; }\n        if (v0 < 0 - 90000) { v0 = 1; }\n      }\n    }\n  }\n  return v0;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 302) {\n  if ((v3 + 1) != 2) {\n    int v4 = ((v2 / 5) - v2);\n    v3 = f0(v4, v2);\n    if ((v2 - v2) == (9 + v3)) {\n      v4 = f0(v3, v3);\n      v3 = ((v3 + 5) - v2);\n      if (v3 > 90000) { v3 = 0; }\n      if (v3 < 0 - 90000) { v3 = 1; }\n    }\n  }\n  v3 = f0(6, v3);\n  v2 = v2 + 1;\n}\nprint(v3);\nint v6 = 0;\nint v5 = 0;\nwhile (v5 < 165) {\n  v6 = f0(9, 5);\n  v6 = f0(v6, v5);\n  v6 = f0(v6, v5);\n  v5 = v5 + 1;\n}\nprint(v6);\n", 0.01, 'tiered', 67, 'c8a2edb9766b2b82', '30a2b0eb2db7dc04'],
  ["int f0() {\n  return 6;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 293) {\n  v1 = f0();\n  v1 = f0();\n  v0 = v0 + 1;\n}\nprint(v1);\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 536) {\n  v3 = (2 + v3);\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  v3 = f0();\n  v3 = f0();\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.01, 'tiered', 58, '9ffd2bbe5dc2574b', '3dc19e181410312b'],
  ["int f0(int p0) {\n  int v0 = 8;\n  int v1 = ((v0 + v0) + v0);\n  int v2 = 2;\n  return v0;\n}\nint f1() {\n  int v3 = 0;\n  v3 = ((v3 + v3) + v3);\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  int v4 = 0;\n  while (v4 < 13) {\n    if (v3 >= (v4 + 4)) {\n      v3 = f0(v3);\n      v3 = (v4 - v3);\n      if (v3 > 90000) { v3 = 0; }\n      if (v3 < 0 - 90000) { v3 = 1; }\n      v3 = f0(v4);\n    } else {\n      v3 = (v3 - v4);\n      if (v3 > 90000) { v3 = 0; }\n      if (v3 < 0 - 90000) { v3 = 1; }\n      int v5 = ((8 + v4) - 5);\n      v3 = 7;\n      if (v3 > 90000) { v3 = 0; }\n      if (v3 < 0 - 90000) { v3 = 1; }\n    }\n    v4 = v4 + 1;\n  }\n  return v3;\n}\nint f2() {\n  return 4;\n}\nint f3() {\n  int v6 = 0;\n  v6 = f1();\n  return v6;\n}\nint v8 = 0;\nint v7 = 0;\nwhile (v7 < 90) {\n  v8 = f2();\n  v8 = f3();\n  v8 = f1();\n  v7 = v7 + 1;\n}\nprint(v8);\n", 0.01, 'tiered', 41, 'f9e8d9360b6ba86f', 'af63aa4c86019796'],
  ["int f0(int p0, int p1) {\n  int v0 = 4;\n  if (v0 == p1) {\n    int v1 = p1;\n  }\n  int v2 = ((v0 / 7) + 1);\n  return v0;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 112) {\n  int v5 = (v4 + 3);\n  v4 = f0(v5, 18);\n  v4 = f0(v4, v3);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.01, 'tiered', 27, '1d519467c8ef3dc8', 'af63a94c860195e3'],
  ["int f0(int p0, int p1, int p2) {\n  return (3 - p2);\n}\nint f1() {\n  int v0 = 6;\n  int v1 = v0;\n  return v0;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 26) {\n  v3 = ((v3 - v2) + v3);\n  if (v3 > 90000) { v3 = 0; }\n  if (v3 < 0 - 90000) { v3 = 1; }\n  if ((v2 / 2) != 2) {\n    v3 = 5;\n    if (v3 > 90000) { v3 = 0; }\n    if (v3 < 0 - 90000) { v3 = 1; }\n    int v4 = 0;\n    while (v4 < 6) {\n      v3 = f0(v2, v2, v3);\n      v4 = v4 + 1;\n    }\n  } else {\n    v3 = f0(1, v2, v2);\n    int v5 = (5 - v3);\n  }\n  v3 = f1();\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.01, 'tiered', 33, '95059fa228f9dc39', 'af63ab4c86019949'],
  ["int f0(int p0, int p1) {\n  int v0 = (3 - p1);\n  int v1 = 0;\n  while (v1 < 17) {\n    int v2 = ((v1 + p0) + 5);\n    v1 = v1 + 1;\n  }\n  return v0;\n}\nint f1() {\n  return 5;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 413) {\n  v4 = ((v3 + 3) / 2);\n  if (v4 > 90000) { v4 = 0; }\n  if (v4 < 0 - 90000) { v4 = 1; }\n  int v5 = 6;\n  v4 = f0(3, v4);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.01, 'tiered', 65, '8d6a56117ac3ff83', 'c9e0f38e3235bdba'],
  ["int f0() {\n  return 1;\n}\nint f1(int p0) {\n  int v0 = (p0 * 4);\n  int v1 = 2;\n  v0 = (v0 / 4);\n  if (v0 > 90000) { v0 = 0; }\n  if (v0 < 0 - 90000) { v0 = 1; }\n  return v0;\n}\nint f2(int p0, int p1, int p2) {\n  return 6;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 585) {\n  int v4 = ((v2 - v3) - 1);\n  v3 = f1(16);\n  v3 = f0();\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.02, 'c2', 98, 'e54070becedbaf20', 'af63ac4c86019afc'],
  ["int f0(int p0, int p1, int p2) {\n  return p1;\n}\nint f1() {\n  return 1;\n}\nint f2() {\n  return 0;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 337) {\n  v1 = v0;\n  if (v1 > 90000) { v1 = 0; }\n  if (v1 < 0 - 90000) { v1 = 1; }\n  int v2 = 0;\n  while (v2 < 3) {\n    if (v0 < 3) {\n      v1 = ((v2 + 5) + v1);\n      if (v1 > 90000) { v1 = 0; }\n      if (v1 < 0 - 90000) { v1 = 1; }\n      int v3 = ((v0 - 2) + 3);\n    }\n    v2 = v2 + 1;\n  }\n  v1 = f0(v1, v1, 1);\n  v0 = v0 + 1;\n}\nprint(v1);\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 428) {\n  int v6 = ((v4 + v5) * 2);\n  v5 = f2();\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.02, 'c2', 98, 'b5e12eb83e30a314', '0cfd61cdcec44aab'],
  ["int f0(int p0, int p1, int p2) {\n  return ((p1 - p1) / 1);\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 425) {\n  v1 = ((v1 - v1) + v1);\n  if (v1 > 90000) { v1 = 0; }\n  if (v1 < 0 - 90000) { v1 = 1; }\n  v1 = (1 + v1);\n  if (v1 > 90000) { v1 = 0; }\n  if (v1 < 0 - 90000) { v1 = 1; }\n  int v2 = 0;\n  while (v2 < 3) {\n    v1 = f0(14, v2, v2);\n    v2 = v2 + 1;\n  }\n  v1 = f0(v1, 7, v0);\n  v0 = v0 + 1;\n}\nprint(v1);\n", 0.02, 'c2', 96, 'a4814eb9ebf22b2e', 'af63ad4c86019caf'],
  ["int f0(int p0, int p1) {\n  int v0 = (7 + p1);\n  int v1 = p1;\n  return v0;\n}\nint f1(int p0, int p1) {\n  return 5;\n}\nint f2(int p0, int p1, int p2) {\n  int v2 = 7;\n  v2 = ((6 - p2) - p2);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  v2 = f0(p2, p1);\n  v2 = ((p2 - p1) + 1);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  return v2;\n}\nint f3(int p0, int p1) {\n  return (p1 * 1);\n}\nint f4(int p0, int p1, int p2) {\n  return 7;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 314) {\n  if (v4 != (v4 / 5)) {\n    v4 = f1(v3, 14);\n    int v5 = 0;\n    while (v5 < 3) {\n      v4 = f0(7, v5);\n      v5 = v5 + 1;\n    }\n    int v6 = (v4 + 1);\n  }\n  v4 = f1(v4, 1);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.02, 'c2', 98, '4864c28f2bbfb309', 'af63a84c86019430'],
  ["int f0(int p0, int p1) {\n  int v0 = 3;\n  if ((4 + p1) == (p0 + p1)) {\n  }\n  int v1 = 0;\n  while (v1 < 2) {\n    v0 = ((p0 - p0) / 5);\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n    v1 = v1 + 1;\n  }\n  return v0;\n}\nint f1(int p0) {\n  int v2 = (p0 + 1);\n  v2 = ((v2 - 2) * 1);\n  if (v2 > 90000) { v2 = 0; }\n  if (v2 < 0 - 90000) { v2 = 1; }\n  int v3 = ((p0 - v2) - p0);\n  return v2;\n}\nint f2() {\n  return 1;\n}\nint f3(int p0, int p1, int p2) {\n  return ((p0 - 3) + p0);\n}\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 371) {\n  v5 = v5;\n  if (v5 > 90000) { v5 = 0; }\n  if (v5 < 0 - 90000) { v5 = 1; }\n  int v6 = 0;\n  while (v6 < 3) {\n    int v7 = ((v4 / 2) / 7);\n    v5 = (v7 - v4);\n    if (v5 > 90000) { v5 = 0; }\n    if (v5 < 0 - 90000) { v5 = 1; }\n    v6 = v6 + 1;\n  }\n  v5 = f3(v5, v5, v5);\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.02, 'c2', 96, 'a174a3a120d8bfba', 'ec02908e45658168'],
  ["int f0() {\n  int v0 = 6;\n  int v1 = 9;\n  return v0;\n}\nint f1(int p0) {\n  return 5;\n}\nint f2(int p0, int p1, int p2) {\n  return 3;\n}\nint f3(int p0, int p1, int p2) {\n  return ((p0 * 2) / 3);\n}\nint f4(int p0, int p1, int p2) {\n  int v2 = 1;\n  int v3 = p2;\n  v3 = f3(p1, p1, v2);\n  return v2;\n}\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 417) {\n  v5 = f0();\n  v5 = f0();\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.02, 'c2', 96, '3714774983883f66', 'af63ab4c86019949'],
  ["int f0(int p0, int p1, int p2) {\n  return ((p2 / 6) - p0);\n}\nint f1(int p0, int p1) {\n  int v0 = (p0 / 6);\n  v0 = f0(p0, 12, 0);\n  return v0;\n}\nint f2(int p0, int p1, int p2) {\n  int v1 = (p0 + 4);\n  int v2 = ((v1 + 2) - p1);\n  return v1;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 57) {\n  int v5 = 0;\n  while (v5 < 6) {\n    v4 = f1(2, v3);\n    v5 = v5 + 1;\n  }\n  if ((v4 + 4) <= 5) {\n    v4 = 6;\n    if (v4 > 90000) { v4 = 0; }\n    if (v4 < 0 - 90000) { v4 = 1; }\n  }\n  v4 = ((v3 - v3) + 3);\n  if (v4 > 90000) { v4 = 0; }\n  if (v4 < 0 - 90000) { v4 = 1; }\n  v4 = f1(v3, v3);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.02, 'c2', 160, 'ae691a906ddf44ec', 'de614b17de039cf3'],
  ["int f0(int p0) {\n  return p0;\n}\nint f1(int p0) {\n  int v0 = (p0 - p0);\n  if ((v0 / 1) == 8) {\n    v0 = f0(1);\n    v0 = ((4 - v0) + 1);\n    if (v0 > 90000) { v0 = 0; }\n    if (v0 < 0 - 90000) { v0 = 1; }\n  } else {\n    int v1 = 0;\n    while (v1 < 22) {\n      int v2 = p0;\n      v0 = p0;\n      if (v0 > 90000) { v0 = 0; }\n      if (v0 < 0 - 90000) { v0 = 1; }\n      v0 = f0(v2);\n      v1 = v1 + 1;\n    }\n  }\n  return v0;\n}\nint v4 = 0;\nint v3 = 0;\nwhile (v3 < 181) {\n  v4 = f1(v4);\n  v4 = ((v4 + v4) / 5);\n  if (v4 > 90000) { v4 = 0; }\n  if (v4 < 0 - 90000) { v4 = 1; }\n  v4 = f0(3);\n  v3 = v3 + 1;\n}\nprint(v4);\n", 0.02, 'c2', 109, '0dfefaa294c29379', 'af63ae4c86019e62'],
  ["int f0(int p0) {\n  return 1;\n}\nint v1 = 0;\nint v0 = 0;\nwhile (v0 < 266) {\n  if ((v1 * 3) <= (v0 + v1)) {\n    int v2 = 6;\n    int v3 = (v1 - v0);\n  } else {\n    v1 = 4;\n    if (v1 > 90000) { v1 = 0; }\n    if (v1 < 0 - 90000) { v1 = 1; }\n    v1 = v0;\n    if (v1 > 90000) { v1 = 0; }\n    if (v1 < 0 - 90000) { v1 = 1; }\n  }\n  v1 = f0(v1);\n  v0 = v0 + 1;\n}\nprint(v1);\nint v5 = 0;\nint v4 = 0;\nwhile (v4 < 99) {\n  int v6 = v4;\n  if (v6 <= (9 + v5)) {\n    v5 = ((v6 - v4) + 5);\n    if (v5 > 90000) { v5 = 0; }\n    if (v5 < 0 - 90000) { v5 = 1; }\n  }\n  v5 = f0(6);\n  v4 = v4 + 1;\n}\nprint(v5);\n", 0.02, 'c2', 24, '28e9f63c58e063fd', '457630181827eb73'],
  ["int f0(int p0, int p1, int p2) {\n  int v0 = (p1 + 2);\n  int v1 = 5;\n  return v0;\n}\nint v3 = 0;\nint v2 = 0;\nwhile (v2 < 260) {\n  int v4 = v2;\n  int v5 = ((v3 + 2) + v4);\n  int v6 = v5;\n  v3 = f0(v2, v3, v2);\n  v2 = v2 + 1;\n}\nprint(v3);\n", 0.02, 'c2', 84, 'ca291fbe6ba1e770', '22c9971804825f22'],
];

describe('lab 78: tiered compilation and on-stack replacement', () => {
  it('decides like HotSpot of JDK 21, notification by notification', () => {
    for (const [source, scale, kind, count, events, output] of REAL) {
      const program = compileFunctions(source);
      const lines: string[] = [];
      const heads = (name: string) => [...new Set(program.functions.get(name)!.code.flatMap((item, pc) => (item.op === 'JUMP' && item.target <= pc ? [item.target] : [])))].sort((a, b) => a - b);
      const run = runTiered(program, versionsOf(program, false), kind, { scale, cpus: 4, c1: 1, c2: 1, inline: false, batch: true }, {
        notice: (n) => lines.push(`${n.kind} level=${n.level} ${n.fn === '@main' ? 'main0' : n.fn} @${n.at < 0 ? -1 : `L${heads(n.fn).indexOf(n.at)}`}${n.kind === 'compile' ? '' : ` total=${n.calls},${n.loops} mdo=${n.profile.calls},${n.profile.loops} max=${n.highest},${n.highestOsr}`}`),
      });
      expect([lines.length, hash(lines.join('\n')), hash(run.output.join())], source).toEqual([count, events, output]);
    }
  });

  it('gives the same output and errors as the plain interpreter in every way of running', () => {
    const failing = 'int f(int x) { return 100 / (x - 700); }\nint i = 0;\nint s = 0;\nwhile (i < 900) { s = s + f(i); i = i + 1; }\nprint(s);';
    for (const source of [...tieredPresets.map(({ code }) => code), ...REAL.slice(0, 12).map(([code]) => code), failing]) {
      const program = compileFunctions(source);
      const plain = runSpeculation(program, new Map([...program.functions].map(([name, fn]) => [name, { name, fn, names: new Map(), sites: [] } as unknown as FunctionInfo])), 'interp', { hot: 100, rare: 0 });
      const { runs, same } = analysis(source);
      for (const kind of RUN_KINDS) {
        const run = runs[kind];
        if (!plain.limited) expect([run.output, run.error?.message, run.error?.start], `${kind} ${source}`).toEqual([plain.output, plain.error?.message, plain.error?.start]);
        expect(same[kind]).toBe(true);
        expect(run.spent.reduce((a, b) => a + b, 0) + run.waited).toBe(run.time);
        expect(run.slices.parts.flat().reduce((a, b) => a + b, 0)).toBe(run.time);
      }
    }
    expect(analysis(failing).runs.tiered.error?.message).toContain('除数');
    expect(analysis(failing).runs.tiered.tasks.some(({ level }) => level === 4)).toBe(true);
  });

  it('scales the thresholds and counts the threads like HotSpot', () => {
    expect(tuningFor(1).thresholds).toBe(HOTSPOT_THRESHOLDS);
    expect(tuningFor(0.02).thresholds).toEqual({ tier3Calls: 4, tier3MinCalls: 2, tier3Sum: 40, tier3Loops: 1200, tier4Calls: 100, tier4MinCalls: 12, tier4Sum: 300, tier4Loops: 800 });
    expect(tuningFor(0.02).notify).toMatchObject({ call0: 1, loop0: 4 });
    expect([1, 4, 8, 16, 64].map((cpus) => compilerThreads(cpus, 'normal'))).toEqual([{ c1: 1, c2: 1 }, { c1: 1, c2: 2 }, { c1: 1, c2: 3 }, { c1: 4, c2: 8 }, { c1: 6, c2: 12 }]);
  });

  it('compiles add, then the loop of the main program, which can only be entered in the middle', () => {
    expect(tasks(preset('ti-add'))).toBe('add:3 add:4 main@4:3 main:3 main@4:4');
    expect(tasks(preset('ti-add'), 'noosr')).toBe('add:3 add:4');
    expect(tasks(preset('ti-add'), 'c1')).toBe('add:1 main@4:1 main:1');
    const { frames, runs } = analysis(preset('ti-add'));
    expect(frames).toHaveLength(15);
    const kinds = runs.tiered.events.map(({ kind }) => kind).join(' ');
    expect(kinds).toContain('ready back osr');
    expect(runs.tiered.time).toBeLessThan(runs.noosr.time / 5);
  });

  it('takes only the locals that are still needed, and knows no constants from before the loop', () => {
    const { runs, versions } = analysis(preset('ti-loop'));
    const entry = runs.tiered.events.find((event) => event.kind === 'osr')!;
    expect(entry.kind === 'osr' && entry.locals).toEqual([
      { name: 'n', value: 60000, loaded: true }, { name: 'step', value: 3, loaded: true }, { name: 'limit', value: 30, loaded: true },
      { name: 's', value: 6, loaded: true }, { name: 'i', value: 1472, loaded: true },
    ]);
    const text = (osr?: number) => { const version = versions('sum', 4, osr); return version.code.map((item) => codeText(item, version.names)); };
    expect(text()).toContain('s = s + 3');
    expect(text(10)).toContain('s = s + step');
    const unused = analysis('int f(int n) { int a = n * 2; int s = a; int i = 0; while (i < n) { s = s + i; i = i + 1; if (s > 9000) { s = 0; } } return s; }\nprint(f(9000));');
    const first = unused.runs.tiered.events.find((event) => event.kind === 'osr')!;
    expect(first.kind === 'osr' && first.locals.filter(({ loaded }) => !loaded).map(({ name }) => name)).toEqual(['a']);
  });

  it('makes exceptions for constants, for code with nothing to profile and for a long queue', () => {
    expect(tasks(preset('ti-trivial'))).toMatch(/^size:1 clamp:3 twice:3 twice:4 clamp:4 /);
    expect(tasks(preset('ti-queue'))).toContain('late:2 late:3 late:4');
    const { frames } = analysis(preset('ti-queue'));
    expect(frames.some(({ message }) => message.includes('C2 的队列里有 7 个在等') && message.includes('按 2 级编译它'))).toBe(true);
    expect(frames.some(({ message }) => message.includes('门槛提高到了平常的 3.0 倍'))).toBe(true);
  });

  it('keeps what the lesson says about the times', () => {
    const times = (source: string) => { const { runs } = analysis(source); return RUN_KINDS.map((kind) => runs[kind].time); };
    const work = preset('ti-work');
    const { runs, levels } = analysis(work);
    expect([levels[0].time, levels[4].time]).toEqual([10260055, 928003]);
    expect((levels[0].time / levels[4].time).toFixed(0)).toBe('11');
    expect((runs.interp.time / runs.tiered.time).toFixed(1)).toBe('8.8');
    expect(Math.min(...times(work))).toBe(runs.tiered.time);
    // The challenge.
    const fastest = (source: string) => { const all = times(source); return RUN_KINDS[all.indexOf(Math.min(...all))]; };
    expect(fastest(work.replace('c2=6500', 'c2=20000'))).toBe('tiered');
    expect(fastest(work.replace('c2=6500', 'c2=40000'))).toBe('c1');
    expect(new Set(times(work.replace('i < 4000', 'i < 12'))).size).toBe(1);
    expect(new Set(times(work.replace('i < 4000', 'i < 13'))).size).toBeGreaterThan(1);
    // Interpreting add in the loop: 95 a round; compiled: 5.
    const add = analysis(preset('ti-add'));
    expect(add.levels.map(({ time }) => Math.round(time / 30000))).toEqual([95, 11, 15, 19, 5]);
    expect(add.runs.tiered.tasks.filter(({ level }) => level === 4).reduce((sum, { started, finished }) => sum + finished! - started!, 0)).toBe(195000);
  });

  it('waits for the compiler with batch', () => {
    const waiting = analysis(preset('ti-add').replace('c2=6500', 'c2=6500 batch'));
    expect(waiting.runs.tiered.waited).toBeGreaterThan(0);
    expect(waiting.runs.interp.waited).toBe(0);
    expect(waiting.frames.filter(({ message }) => message.includes('程序停下来，等它编译完')).length).toBeGreaterThan(3);
  });

  it('checks the settings and the program, and stops programs that do not end', () => {
    expect(analysis('print(1);').config).toEqual({ scale: 0.02, cpus: 4, c1: 700, c2: 6500, inline: true, batch: false });
    expect(analysis('// jvm noinline cpus=8\nprint(1);')).toMatchObject({ configLine: 1, config: { inline: false, cpus: 8 } });
    expect(issue('// jvm scale=2\nprint(1);')).toMatchObject({ stage: 'tiered', message: 'scale 需要在 0.001–1 之间。', start: 0, end: 14 });
    expect(issue('// jvm cpus=1.5\nprint(1);').message).toBe('cpus 需要是整数。');
    expect(issue('// jvm c1=5 c1=6\nprint(1);').message).toBe('c1 写了两次。');
    expect(issue('// jvm turbo\nprint(1);').message).toContain('看不懂「turbo」');
    expect(issue('// jvm batch\n// jvm batch\nprint(1);')).toMatchObject({ start: 13, end: 25 });
    expect(issue('print(x);').start).toBe(6);
    const endless = analysis('// jvm scale=0.001 c1=0 c2=0\nint f(int x) { return x + 1; }\nint i = 0;\nwhile (true) { i = f(0); }');
    expect(endless.runs.tiered.limited).toBe(true);
    expect(endless.runs.tiered.steps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(TIER_LIMITS.steps + 1);
    expect(endless.runs.tiered.slices.parts.length).toBeLessThanOrEqual(TIER_LIMITS.slices);
    expect(endless.frames.length).toBeLessThanOrEqual(TIER_LIMITS.events + 2);
  });
});
