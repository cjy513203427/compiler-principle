import { describe, expect, it } from 'vitest';
import { pycompilePresets } from '../content/pycompile';
import {
  PY_FLAGS, PY_LIMITS, PY_OPCODES, analyzePycompile, pyArcs, pyBlockRows, pyFloatText, pyFoldBinary, pyHex, pyLines, pyMarksOf, pyMoves, pyParse, pyProgram, pyRepr, pyRewritten, pyUnitRows, pyValueText,
  type PyAnalysis, type PyBlock, type PyCode, type PyConst, type PyUnit, type PyValue,
} from './pycompile';

const analysis = (source: string): PyAnalysis => { const result = analyzePycompile(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const refused = (source: string) => { const result = analyzePycompile(source); return result.ok ? undefined : result.issue; };
const codeOf = (source: string, name: string): PyCode => { const found = pyProgram(source).codes.find((code) => code.qualname === name); if (!found) throw new Error(name); return found; };
const ops = (units: PyUnit[]) => units.map(({ op, arg }) => (PY_OPCODES[op] >= 90 ? `${op} ${arg}` : op));

/** The same shape as the results that were taken from CPython 3.8.1. */
const hex = (units: PyUnit[]) => pyHex(units).replace(/ /g, '');
const value = (item: PyValue): unknown => (item.t === 'code' ? dump(item.code) : item.t === 'tuple' ? ['tuple', item.items.map(value)] : [{ none: 'NoneType', bool: 'bool', int: 'int', float: 'float', str: 'str' }[item.t], pyRepr(item)]);
const dump = (code: PyCode): unknown => ({
  argc: code.argcount, cell: code.cellvars, code: hex(code.code), consts: code.consts.map(value), first: code.firstLine, flags: code.flags, free: code.freevars,
  lnotab: code.lines.map((byte) => (byte & 255).toString(16).padStart(2, '0')).join(''), name: code.name, names: code.names, stack: code.stackSize, varnames: code.varnames,
});
const table = (block: PyBlock): unknown => ({ children: block.children.map(table), name: block.name, symbols: Object.fromEntries([...block.final].sort(([a], [b]) => (a < b ? -1 : 1))), type: { function: 0, class: 1, module: 2 }[block.type] });
const result = (source: string) => {
  const { symbols, top, problem } = pyProgram(source);
  if (!problem) return { code: dump(top!), table: table(symbols.blocks[0]) };
  return { error: problem.text, line: problem.line, ...(problem.phase === 'code' ? { table: table(symbols.blocks[0]) } : {}) };
};
const hash = (text: string) => { let sum = 0xcbf29ce484222325n; for (const char of text) sum = ((sum ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n) & 0xffffffffffffffffn; return sum.toString(16).padStart(16, '0'); };

/** What CPython 3.8.1 gives for the presets. */
const PRESETS: Record<string, unknown> = {
  'py-class': {"code":{"argc":0,"cell":[],"code":"64005a004700640164028400640283025a0164035300","consts":[["int","2"],{"argc":0,"cell":[],"code":"65005a0164005a026401640284005a036403640484005a0464055300","consts":[["str","'myclass'"],{"argc":2,"cell":[],"code":"7c017c005f0064005300","consts":[["NoneType","None"]],"first":3,"flags":67,"free":[],"lnotab":"0001","name":"__init__","names":["x"],"stack":2,"varnames":["self","x"]},["str","'myclass.__init__'"],{"argc":2,"cell":[],"code":"74007c006a0117007c0117007d027c025300","consts":[["NoneType","None"]],"first":5,"flags":67,"free":[],"lnotab":"00010e01","name":"foo","names":["a","x"],"stack":2,"varnames":["self","b","c"]},["str","'myclass.foo'"],["NoneType","None"]],"first":2,"flags":64,"free":[],"lnotab":"08010802","name":"myclass","names":["__name__","__module__","__qualname__","__init__","foo"],"stack":2,"varnames":[]},["str","'myclass'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"0401","name":"<module>","names":["a","myclass"],"stack":3,"varnames":[]},"table":{"children":[{"children":[{"children":[],"name":"__init__","symbols":{"self":2068,"x":2068},"type":0},{"children":[],"name":"foo","symbols":{"a":6160,"b":2068,"c":2066,"self":2068},"type":0}],"name":"myclass","symbols":{"__init__":2050,"foo":2050},"type":1}],"name":"top","symbols":{"a":2050,"myclass":2050},"type":2}},
  'py-if': {"code":{"argc":0,"cell":[],"code":"6400640184005a0064025300","consts":[{"argc":1,"cell":[],"code":"7c0064016b04720e7c007d016e0464017d017c015300","consts":[["NoneType","None"],["int","10"]],"first":1,"flags":67,"free":[],"lnotab":"0001080106020401","name":"foo","names":[],"stack":2,"varnames":["a","b"]},["str","'foo'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["foo"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"foo","symbols":{"a":2068,"b":2066},"type":0}],"name":"top","symbols":{"foo":2050},"type":2}},
  'py-late': {"code":{"argc":0,"cell":[],"code":"64005a006401640284005a0165018300010064035300","consts":[["int","1"],{"argc":0,"cell":[],"code":"74007c008301010064017d0064005300","consts":[["NoneType","None"],["int","2"]],"first":2,"flags":67,"free":[],"lnotab":"00010801","name":"show","names":["print"],"stack":2,"varnames":["x"]},["str","'show'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"04010803","name":"<module>","names":["x","show"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"show","symbols":{"print":6160,"x":2066},"type":0}],"name":"top","symbols":{"show":2066,"x":2050},"type":2}},
  'py-closure': {"code":{"argc":0,"cell":[],"code":"6400640184005a0064025300","consts":[{"argc":1,"cell":["count"],"code":"7c008900870066016401640284087d017c015300","consts":[["NoneType","None"],{"argc":1,"cell":[],"code":"88007c001700890088005300","consts":[["NoneType","None"]],"first":3,"flags":19,"free":["count"],"lnotab":"00020801","name":"step","names":[],"stack":2,"varnames":["by"]},["str","'counter.<locals>.step'"]],"first":1,"flags":3,"free":[],"lnotab":"000104010c04","name":"counter","names":[],"stack":3,"varnames":["start","step"]},["str","'counter'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["counter"],"stack":2,"varnames":[]},"table":{"children":[{"children":[{"children":[],"name":"step","symbols":{"by":2068,"count":8218},"type":0}],"name":"counter","symbols":{"count":10242,"start":2068,"step":2066},"type":0}],"name":"top","symbols":{"counter":2050},"type":2}},
  'py-through': {"code":{"argc":0,"cell":[],"code":"64005a006401640284005a016502650183008301010064035300","consts":[["str","'module'"],{"argc":0,"cell":["x"],"code":"64018900470087006601640264038408640383027d007c008300a000a1005300","consts":[["NoneType","None"],["str","'outer'"],{"argc":0,"cell":[],"code":"65005a0164005a0264015a03870066016402640384085a0464045300","consts":[["str","'outer.<locals>.Box'"],["str","'class'"],{"argc":1,"cell":[],"code":"88005300","consts":[["NoneType","None"]],"first":6,"flags":19,"free":["x"],"lnotab":"0001","name":"get","names":[],"stack":1,"varnames":["self"]},["str","'outer.<locals>.Box.get'"],["NoneType","None"]],"first":4,"flags":0,"free":["x"],"lnotab":"08010401","name":"Box","names":["__name__","__module__","__qualname__","x","get"],"stack":3,"varnames":[]},["str","'Box'"]],"first":2,"flags":3,"free":[],"lnotab":"000104011204","name":"outer","names":["get"],"stack":4,"varnames":["Box"]},["str","'outer'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"04010807","name":"<module>","names":["x","outer","print"],"stack":2,"varnames":[]},"table":{"children":[{"children":[{"children":[{"children":[],"name":"get","symbols":{"self":2052,"x":8208},"type":0}],"name":"Box","symbols":{"get":2050,"x":2114},"type":1}],"name":"outer","symbols":{"Box":2066,"x":10242},"type":0}],"name":"top","symbols":{"outer":2066,"print":6160,"x":2050},"type":2}},
  'py-jumps': {"code":{"argc":0,"cell":[],"code":"6400640184005a0064025300","consts":[{"argc":1,"cell":[],"code":"7c0064016b0472287c0064021600721e64037c001400640117007d0071007c0064021a007d0071007c007230640453006405530064005300","consts":[["NoneType","None"],["int","1"],["int","2"],["int","3"],["str","'one'"],["str","'zero'"]],"first":1,"flags":67,"free":[],"lnotab":"0001080108010e020a0104010402","name":"steps","names":[],"stack":2,"varnames":["n"]},["str","'steps'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["steps"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"steps","symbols":{"n":2070},"type":0}],"name":"top","symbols":{"steps":2050},"type":2}},
  'py-logic': {"code":{"argc":0,"cell":[],"code":"6400640184005a0064025300","consts":[{"argc":3,"cell":[],"code":"7c0072087c01700a7c027d037c006f167c016f167c027d047c037c0466025300","consts":[["NoneType","None"]],"first":1,"flags":67,"free":[],"lnotab":"00010c010c01","name":"pick","names":[],"stack":2,"varnames":["a","b","c","x","y"]},["str","'pick'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["pick"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"pick","symbols":{"a":2068,"b":2068,"c":2068,"x":2066,"y":2066},"type":0}],"name":"top","symbols":{"pick":2050},"type":2}},
  'py-tuple': {"code":{"argc":0,"cell":[],"code":"64056402640384015a0064045300","consts":[["int","2"],["str","'cm'"],{"argc":3,"cell":[],"code":"7c017c0002007d007d017c0164016b0672167c0053007c025300","consts":[["NoneType","None"],["tuple",[["int","1"],["int","2"],["int","3"]]]],"first":1,"flags":67,"free":[],"lnotab":"00010a0108010401","name":"box","names":[],"stack":2,"varnames":["w","h","unit"]},["str","'box'"],["NoneType","None"],["tuple",[["int","2"],["str","'cm'"]]]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["box"],"stack":3,"varnames":[]},"table":{"children":[{"children":[],"name":"box","symbols":{"h":2070,"unit":2068,"w":2070},"type":0}],"name":"top","symbols":{"box":2050},"type":2}},
  'py-constant': {"code":{"argc":0,"cell":[],"code":"64005a0064026e0264035a016404640584005a0264065300","consts":[["int","86400"],["bool","True"],["int","5"],["int","6"],{"argc":1,"cell":[],"code":"7c006a01720074025300710064005300","consts":[["NoneType","None"]],"first":3,"flags":67,"free":[],"lnotab":"000406010401","name":"run","names":["print","done","DAY"],"stack":1,"varnames":["job"]},["str","'run'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"04010801","name":"<module>","names":["DAY","LIMIT","run"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"run","symbols":{"DAY":6160,"job":2070,"print":6160},"type":0}],"name":"top","symbols":{"DAY":2050,"LIMIT":2050,"run":2050},"type":2}},
  'py-global': {"code":{"argc":0,"cell":[],"code":"640061006401640284005a016403640484005a0264055300","consts":[["int","0"],{"argc":1,"cell":[],"code":"74007c003700610064005300","consts":[["NoneType","None"]],"first":2,"flags":67,"free":[],"lnotab":"0002","name":"add","names":["total"],"stack":2,"varnames":["n"]},["str","'add'"],{"argc":1,"cell":[],"code":"740074018301010074017c0017005300","consts":[["NoneType","None"]],"first":5,"flags":67,"free":[],"lnotab":"00010801","name":"tricky","names":["print","total"],"stack":2,"varnames":["n"]},["str","'tricky'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"04010803","name":"<module>","names":["total","add","tricky"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"add","symbols":{"n":2068,"total":4099},"type":0},{"children":[],"name":"tricky","symbols":{"n":2068,"print":6160,"total":6160},"type":0}],"name":"top","symbols":{"add":2050,"total":4099,"tricky":2050},"type":2}},
  'py-chain': {"code":{"argc":0,"cell":[],"code":"6400640184005a0064025300","consts":[{"argc":1,"cell":[],"code":"64017c00040003006b00721464026b0072246e0401006e0c7c0064036b0273246404530064055300","consts":[["NoneType","None"],["int","0"],["int","10"],["int","5"],["bool","True"],["bool","False"]],"first":1,"flags":67,"free":[],"lnotab":"000120010401","name":"middle","names":[],"stack":3,"varnames":["x"]},["str","'middle'"],["NoneType","None"]],"first":1,"flags":64,"free":[],"lnotab":"","name":"<module>","names":["middle"],"stack":2,"varnames":[]},"table":{"children":[{"children":[],"name":"middle","symbols":{"x":2068},"type":0}],"name":"top","symbols":{"middle":2050},"type":2}},
  'py-error': {"error":"no binding for nonlocal 'count' found","line":3},
};
/** Random programs, each with a hash of what CPython 3.8.1 makes of it. */
const RANDOM: [source: string, hash: string][] = [
  ["for x in \"ab\"[b.x]:\n  for __p in (y if (7 > b) else (7 is False)):\n    while 1:\n      y.x **= (self or y)\n    def c():\n      a, self = (not b), y\n      \"text\"\n    def __p():\n      global x\n      c.__p = [(not 100000), a.x]\n  b, a, c = b[True] = (y is not y)\n((lambda : y) if True else [x, c, __p])\nb = (lambda a, b=\"s\", __p=(__p | y): (__p if a else 2))\n", 'fea49a7a98022fde'],
  ["def c():\n  self[(x if y else b)] <<= b\n  for b, y, self in y:\n    self\n    y = (self.c if y else (x and self))\n  else:\n    if c:\n      x = a\n    class _B:\n      y = super((1, 2)[self], y[c], __p[b])\n      b += (y != 1)\n      c //= a.c\n    \"text\"\ny, c = a, [self, y, 0]\n", '3aae38aa64fb8044'],
  ["def a(a, x, __p):\n  for y in ((x is not x) % (y and \"s\")):\n    pass\n    global self\n    for x.c in (not (self and a and False)):\n      self = (print(c, a, b) is not (c < __p))\n      (__p > None)\n      (None + (y < b))\n    else:\n      a = (y < (\"doc\" <= y))\n", '655978b80b6c92f3'],
  ["b, __p = (y >= __p.y(__p))\nfor self, __p in (self, x,):\n  pass\nself, self, a = (c * self), (None is __p), (__p is not a)\nwhile True:\n  self.b = [x.self]\nelse:\n  class _B:\n    for b in ((\"doc\" and 2 and b) if (c ^ self) else b.c):\n      c\n      __p, b = a = 7\n      b, __p, self = y, (c not in y), c\n    pass\n  a, self, self = [], y, __p.c()\n", 'db0d481176ed4cf7'],
  ["x\nc = c = (lambda c, y: a)\nfor __p in __p:\n  class a:\n    while (print(x) <= (a, y,)):\n      continue\n    def y(c, x=10):\n      y = b\n      __p, y = [2, 10, 7], (b not in a)\n  x = (print(c) == (False and c and \"\"))\n", '1f8e0fb44fa50c27'],
  ["for b in print():\n  def self(y=2):\n    x, __p = (b * (1, 2)), y\n    x, x, __p = (a <= (1, 2)), (True is not \"doc\"), (not a)\n  while 0:\n    while 0:\n      print()\n      x = ((\"\" ^ a) in (self == __p < c) >= (not x))\nfor __p in c:\n  self, y, self = 0, (1, 2)[(1, 2)], 10\nclass A:\n  if __p:\n    pass\n", 'bc8d8426113bc3aa'],
  ["a = ((False is not b) < (y if x else x) >= b.b)\nwhile ((y << 10) if x else \"ab\"[()]):\n  while True:\n    while True:\n      a = y = (not self)\n    __p = ((a if c else y) < __p not in a)\n  if [print(), (self and 1 and \"s\")]:\n    c[(__p if self else x)] <<= [y, c]\n", 'd9983f155a64500b'],
  ["for __p[(y == self >= a)] in b:\n  b, b = (c != c), (a in c)\nif c.c((x or self), y):\n  class A:\n    \"text\"\n  class _B(x):\n    self = ((0,) is [(), self, self] >= c.self(c))\n    \"text\"\n    while True:\n      1\n      a.__p = ((7 in __p >= c), b.x(0, a), (b if y else c),)\nx = a = (b | y)\n", 'bf23847c784a4604'],
  ["while x.self():\n\n\n  continue\n\n\n  self, a = (c / a), (b and 7)\n\n\n  (() // x)\n\n\nb, a, x = (__p if 1.5 else False), (\"s\" >> ()), 10\n\n\nc *= x\n\n\nclass _B(b):\n\n\n  pass\n\n\n  pass\n\n\n", '7b9583bff7d3f57f'],
  ["def a(x, a):\n  x, y, a = (b in self not in __p), a, (10 < \"doc\")\n  self = (__p << c)\nif \"doc\":\n  a, y, b = (() / False), \"ab\"[c], (100000 or c or 10)\n  pass\nelse:\n  def self(a):\n    self, c, self = (a not in b), y, (x < __p)\n  for __p in a:\n    a, __p, y = (lambda : a), x, x.b(__p)\n", '28ef2ba009715305'],
  ["class a:\n  ((300, (1, 2), 7,) is (\"\" or \"s\"))\n  def a():\n    x = 2\n    for c, __p in (super(None, __p, x) == (self / True) not in self):\n      \"ab\"[(lambda a=True: y)]\n      (lambda : None)\n      return [(y or __p or b), None, (x, 10,)]\n    c = y.__p = (a is not 0)\n  __p **= x\n", '792c28d88cae6c5e'],
  ["if self:\n  ((0 or x or 10), __p.c(), 7,)\nelse:\n  for c in x:\n    pass\n    self = b\n    continue\n  __p.c = __p.self = (\"\" < b not in a)\n  b, b, c = (super(\"doc\", (1, 2)) or (self, None, (),))\n\"text\"\n", '8637d477a05f6ab0'],
  ["self[super()]\ndef a():\n  a[(lambda : 0)] = self = (__p << c)\n  def __p():\n    __p[(y is b not in x)] = c = (() >= c)\n  if (x > (a is __p >= self)):\n    for __p[b.a()] in ((lambda a: self) != x):\n      return y.c\n      break\n      self = False\n  else:\n    __p[y] = ((1 and True and 2) if (lambda c, b, __p=True: \"\") else (b % \"doc\"))\na = ([], (x < b),)\n", '1264f249caddcef0'],
  ["for b in self:\n  for b in c:\n    def a():\n      a[c] = x = (b * 2)\n      return ((not 300) and (300 is not a) and (not ()))\n    continue\n  c\nb[b[__p]] = self\nglobal x\n", '158a31d739bdcce2'],
  ["class A(y):\n  __p = ((__p and \"\" and y) or c or a)\n  while 1:\n    b, __p, __p = (100000 ^ x), __p(), 300\n    c = 300\n    pass\nx, c, b = b = (lambda : y)\n((self if __p else x) <= (__p != 10))\n__p, a, a = self.self(), c, (y not in y)\n", 'e1ba42b001bac141'],
  ["while True:\n  c\n(y if (c is c not in c) else (y, a, c,))\nfor x in (x if b else (\"doc\" is a < b)):\n  while 1:\n    def b():\n      self, a, __p = x.__p = a[b]\n    self.c += 1.5\n  a, a, y = ((100000 in \"doc\" not in 1.5) << (0 + y))\n  break\n", 'cf550ab86899944d'],
  ["\"text\"\nfor b.self in x[7]:\n  while True:\n    if ():\n      ((1.5 | b) and self and y)\n      y = y, c = \"ab\"[self]\n      continue\n    elif b(self):\n      __p\n    else:\n      (x and (\"doc\" and False and a) and (b < ()))\n      a = []\n      y, b = a.a(), (a == y >= __p)\n    b, a, __p = __p, b, (not c)\n    a, __p = __p[(not x)] = a\n  pass\n\"text\"\n__p = x\n", 'da3808368a3c04d4'],
  ["self[(not \"\")] = super(10)\nif (c | (y or c or 7)):\n  while ((1, 2) is not y):\n    self = (b, False,)\n    a[(a == a)] = b\n  else:\n    for y in (a - (None == x < 0)):\n      y\n      a[(y or y or y)] = b\nelif (1, 2)[(c or y or a)]:\n  y, b = ((not self) and (1.5 / y))\n  def a():\n    c, c = (c + self), (lambda b, __p=300, y=2: __p)\n    self = ((1, 2)[self] > print(b))\n    return\n", 'd4ef5b4965d0c0d0'],
  ["for a, x, y in __p.self((b, x, b,)):\n  while True:\n    while 0:\n      break\n      b = self = x.__p(c, c)\n  pass\n  y[b.a(1.5, ())] = y\nelse:\n  y = super((c / x), \"\", ())\n  for __p in ((a & a) or print(y)):\n    continue\n    self = 7\n    for self in ([a, x, True] & y.c):\n      b = y\n    else:\n      continue\n      break\n", '338fae279e7975b9'],
  ["def __p():\n  def a(a, c):\n    class a:\n      x = __p.__p()\n      b = (print(c) < (self or self or y) not in y)\n  a, y, x = x\nb, self, x = c(), (not b), a\na.a *= (b or (1, 2))\n", 'eb7330c268afcedd'],
  ["while 0:\n  while True:\n    self, __p, c = (y >> \"\"), (c == __p), __p\n    pass\n  else:\n    b, self, c = y, __p.b((), c), self[x]\n    def self(y, a, x):\n      self, x, c = a, (a <= self), (c & __p)\n      \"text\"\n", 'c5a6816e9478760f'],
  ["__p = y\n\n\n\n\nif ((1, 2)[b] < y not in \"s\"):\n\n\n\n\n  def __p():\n\n\n\n\n    if ((lambda y=10, self=7: x) & __p):\n\n\n\n\n      b, self = self, (c is not y)\n\n\n\n\n    return ((b * (1, 2)) or (a != a) or 0)\n\n\n\n\n  b.__p = [10]\n\n\n\n\n  a, c = ((), c, a,), ()\n\n\n\n\n", 'ec291718c389d928'],
  ["a = __p(True, 7)\n\nif ():\n\n  b = y\n\nelse:\n\n  def b():\n\n    y = x[b]\n\n    x, y, x = (c - (1, 2)), c[c], [y]\n\n  a = (a.y if \"doc\" else (self >= __p))\n\n  if a.b:\n\n    \"text\"\n\n    \"text\"\n\n    __p, y, b = (not \"s\"), (self * __p), (False ^ a)\n\npass\n\n", '440de9e72ed88306'],
  ["pass\n__p = (super(a) / c)\ny, x, y = False, (self or None or y), self[c]\nif self.y(x.a):\n  y, y, b = (10 >> (y or a or True))\nelse:\n  b = (None < __p not in (c // 0))\n", '32cb6acd176f259d'],
  ["def b(__p=\"\"):\n  __p, c, b = self.a(False, y), (() & self), (self or a or self)\n  ((__p is b) is [(1, 2)] not in __p)\n  (self > (b % y))\nself *= (y in y)\ny = ((lambda __p, x: x) << (self if 7 else ()))\n", '4b6aeda3deb3f4a8'],
  ["class A:\n  class _B(b):\n    x.self = \"doc\"\n  x = self = (\"s\" is c)\n  if self.a((2 // 0), a):\n    for y.c in x:\n      b, y, a = __p, (self is x), \"ab\"[y]\n    def x(c=1):\n      a = a = 2\n      \"text\"\n  else:\n    for self.self in (y.__p or x):\n      self, x = [], y\n    else:\n      self = c\n      __p.__p = print()\n      y, a = (not 1.5), [\"doc\", a, b]\n    b\nc = b.y((100000 and __p and False))\n", 'f02691a19c08057b'],
  ["while 0:\n  class __C(__p):\n    pass\n    c[(not __p)] = __p(b, (2 and a))\n    ([], c, (self == \"s\"),)\n  c = c\n  while True:\n    while 0:\n      c, c = (1, 2)[(y, self, y,)]\n    else:\n      b = 100000\n      c += (y in self)\n    ((c and c) is \"ab\"[True])\n    pass\ndef __p(c=300, y=\"\", self=1):\n  b, b, __p = c.c(a), (c in a >= 0), c.x\n  y.b <<= b.self()\n  (self // (100000 if a else x))\n", '337cb871a69ee661'],
  ["c, x, a = self.__p, x, b\nif []:\n  def __p(self, x):\n    class A:\n      pass\n      pass\n    c = ((x if __p else \"\"), __p((), x, 1),)\n    x = y\n(print(__p, __p) or (__p & self) or 100000)\n", 'dc5290174555400d'],
  ["self, self, a = (a, b,), (2 if a else 300), (\"s\" < True < c)\na, a, a = (None * self), (a,), (self % \"s\")\nc[(y * b)] = __p.self\ny, __p, x = __p(a, a, y), (x and 0 and c), print(1.5, 7)\n", 'fe1c8c924c2c78ed'],
  ["while 1:\n  if ((lambda b, __p=7: y), [(1, 2), x], \"ab\"[\"s\"],):\n    def c():\n      self = print()\n  else:\n    for self in b:\n      a, x = b, (\"s\",)\n      self, c = (c,), a\n      y = []\n    def self():\n      (1,)\n  for a in (\"ab\"[True] not in a):\n    b **= (self and __p)\nelse:\n  def y():\n    a, __p = c, (not 0)\n  a, b, x = b, (x or b), (a if y else True)\n  b = a[False] = print()\n", '82ee256901d573e7'],
  ["pass\n__p.self = 100000\nif b.self((7 > y), (not c)):\n  pass\n  b\n  global self\nelif print():\n  def a(c=(\"doc\" & 0)):\n    y.b -= \"doc\"\n    def __p(a, c=0, __p=\"s\"):\n      pass\n      b[self.x] -= \"doc\"\n      y = c[\"ab\"[__p]] = (1.5 if self else __p)\n  x, a, a = (2 and \"\" and a), (x <= None), (100000 if True else 10)\nelse:\n  b = [(x is 2 < a)]\n  __p\n", '59e1d487c676fdc0'],
  ["for __p in a:\n  self = a, a, c = y.c\n  def b(a, __p):\n    __p = ((not y) or (x | self) or (self % 1.5))\n  for a.x in c:\n    self, x, __p = y, (lambda y=300: 300), b\nx = b\n__p //= (True ^ 0)\n", 'f85a55c1178692d4'],
  ["y -= 2\n\n\n\npass\n\n\n\nwhile 1:\n\n\n\n  x **= b\n\n\n\n  while True:\n\n\n\n    x, a = ((y * b) == (lambda x=10, self=10: x) >= (7, 2, c,))\n\n\n\n    for c.a in ((self < a not in self) | (b // a)):\n\n\n\n      y.self //= b\n\n\n\n    else:\n\n\n\n      pass\n\n\n\nx **= (x % c)\n\n\n\n", '0d611895d11c21a0'],
  ["y, b, __p = a.y\nx = ((2,) is self(a, x) >= (y and True))\n__p = b = __p.c()\nclass A:\n  (c == a not in 0)\n  a, c = c = (__p in b)\n  while 0:\n    def c(self=2, x=10):\n      pass\n      __p = c, a, x = (c in b)\n    continue\n    y = x = a\n", 'b32675b1b102684a'],
  ["for c in \"s\":\n  while True:\n    def c():\n      y = b = c\n      return __p.b(b, (__p >> self))\n      [(b // y)]\n  while 0:\n    continue\n    if x:\n      continue\n      __p, self, y = __p, (b and b), 1\n      (self.self == [] >= c)\n", 'a3c1ba5034e9da2f'],
  ["a = self = False\nx = ((\"s\" in \"s\" < 7) and 1.5)\nfor __p in False:\n  if ((x or 1.5) << (\"s\" > a)):\n    if b:\n      self[[a, __p, 0]] *= (a == None < y)\n      __p\n    else:\n      c, c = 100000, __p\n      x, __p, b = y.y()\n    __p = y.y = self\n    c[y] //= self\n  for self in b.__p():\n    y, a, y = __p = \"ab\"[a]\nelse:\n  while (lambda : c.__p):\n    y, a = (b is not __p), \"ab\"[c]\n    class __C(self):\n      __p\n    1\n", '6eb14eebe15ec031'],
  ["for a in ((1, 2) and a):\n  for x in ():\n    self.__p = a.self = (y <= y)\n  continue\n(x if __p else [b])\ny.__p\nself, __p = (0 is not self), (self or __p or a)\n", '1ff34e60d0152ff7'],
  ["b\na = (1, 2)[(self + a)]\nwhile 0:\n  if a:\n    if a:\n      self.y <<= (__p and c)\n      break\n    elif (lambda : \"ab\"[\"\"]):\n      __p[(0 ^ b)] = ((a and 1 and __p) << self)\n      pass\n    super()\n    a[(1, 2)[a]] = 300\n  c = ((c is (1, 2)) >= (y & c))\n__p += (self is None)\n", '1fcf108e7fc20bd9'],
  ["for c.y in (x.self and (1, 2)[c] and (self is a >= a)):\n  y.y = (not (x >> 100000))\n  while ((1.5 | __p), (not __p), (c and __p),):\n    for a in (self or (b and \"\")):\n      (c.x() or (lambda y=True, b=(1, 2): (1, 2)) or c.a)\n      y -= True\n    b.x = b\n  y, __p, c = y, c, b\n__p[c.a] *= b\nfor __p[(a or 0)] in c:\n  pass\nelse:\n  \"text\"\n", 'd082b2dcc6ed03b7'],
  ["class _B:\n  b, y = (False == 100000 < b), (() == a >= x)\n  y = b = b\n__p, x, __p = \"ab\"[b], (__p or self or x), (1.5 in b not in (1, 2))\nclass A:\n  if (x == (x is not __p) < (None % 0)):\n    __p = ((y is x) % 1)\n  __p, b, __p = c, [x], self\n", 'f29592da2447cef6'],
  ["for c.a in c:\n  (False or (False or __p))\n  if self:\n    class A(y):\n      x[__p] = x.x = (self >= b)\ndef a():\n  for __p in ((x,) | c):\n    y, b = c.y(), (x in a)\n  else:\n    b[a] *= (c < x >= x)\n    self = [[__p, y, ()]]\n", '39b7dc4b10c5e930'],
  ["global y\nfor y in __p:\n  for self, y in (((1, 2) if self else b) is (lambda a=self: 7) >= c.a(x, c)):\n    for self.self in []:\n      y = x = 100000\n    while ((x if a else b) if y else [self]):\n      continue\n      b = ([1, x, a] & (None and y))\n", '96af5c4c46038abe'],
  ["class __C:\n\n\n\n\n  if (print(y, __p) == (self if c else a)):\n\n\n\n\n    if \"ab\"[((1, 2) - None)]:\n\n\n\n\n      a = a = __p.__p(\"s\", b)\n\n\n\n\n    else:\n\n\n\n\n      y.self = ((x or __p or c) * (b in 2))\n\n\n\n\n    b.x\n\n\n\n\n    def __p(x, __p, c):\n\n\n\n\n      c, __p, a = (c or self or y), b.a(a), a\n\n\n\n\n      a\n\n\n\n\n      c.y = c = (b - a)\n\n\n\n\npass\n\n\n\n\nself = self.a = super()\n\n\n\n\nb, a = (y == self), (lambda __p=10: self)\n\n\n\n\n", '3c203a53acf86722'],
  ["while ((b != 300) and (\"s\", self, y,) and (__p in c)):\n  for __p.b in ((y // self) - (not y)):\n    if ((lambda y=(1, 2), self=False: __p), x, x,):\n      c, __p, c = __p\n    self -= b\nb, x = y.b, x\n", '489953ff1ffa4a78'],
  ["if c:\n  def x():\n    class a:\n      x, __p, x = ((lambda y, c=False, a=100000: __p) ^ y)\n      y, c, a = (__p or c or a), (1 % self), (self <= x)\n    return a.x\n    self = (\"doc\",)\n  pass\n  if ((y ^ 1),):\n    c = (not (y << self))\n    if ((y ^ b) > c):\n      b = y.b()\n    elif c:\n      x = __p = __p.c(__p)\n    else:\n      pass\n      x = ((0 / y) in a)\n    b = (((1, 2) is not c) and False)\n", 'c4dee197c8fe927d'],
  ["while ((a in self not in 10) == x):\n\n  ((1, \"\", b,) // (a if a else y))\n\nelse:\n\n  class A(a):\n\n    self = a = (x << b)\n\n    class _B:\n\n      self, y, self = (2 * y), x.self(2, x), (x if a else a)\n\n      y, c = a\n\n  __p = a.y = (y, 100000,)\n\n  class __C:\n\n    __p, y = (y | print(self))\n\n    while 0:\n\n      __p.a = __p = a(c, x)\n\n      x[(c % a)] //= self\n\nc.x = c = False\n\n", '013c80f5f0c8e397'],
  ["x.b()\nif ((100000 if b else y) - __p):\n  x.c = ((a if y else c) > (\"s\" if b else self))\nelif __p:\n  def __p():\n    global self\n    \"text\"\n    ((a in c) | (10 << a))\n    \"text\"\n  if b:\n    def c(a, self, __p):\n      return\n    while True:\n      __p, b = (c | c), (1.5 and 0 and x)\n      a //= b\n    y.x = a\n  elif ((y if 1 else b) and a and b):\n    __p *= [300, y]\n    y\n    (lambda a, b: [])\nelse:\n  \"text\"\n", '8d34ddda68f0ff13'],
  ["x = x[print(a, b)]\nwhile 1:\n  __p.x **= (y * 0)\n  self.b = print()\nelse:\n  __p, self, b = (x + a), (__p + 100000), print(\"\", y, \"doc\")\n  c[(lambda : x)] = 300\nclass _B(y):\n  __p.c = [c.self(b, c), (2 // __p), self]\n(((1, 2) if c else x) and (100000 >> y) and y)\n", '9419d3ebdb9935a3'],
  ["if print(__p):\n  def self(x, __p=300):\n    global __p\n    self = (lambda x, __p, self: (self, self,))\n    \"text\"\n  while 7:\n    for c in (b * (() & (1, 2))):\n      x = True\n      break\nx[a] = (lambda c, __p, self=2: (__p == x))\n", 'c3872c2f00cdb036'],
  ["self = ((self == x < self) < (() if a else x))\ndef a(x, y, a=100000):\n  nonlocal __p\n  for b in ((not 10) + y):\n    class A:\n      a, a = (not __p), self\n      a[self] **= (1.5 % 10)\nx.b\n", '63ccb3a6bea1f727'],
  ["def a():\n  def __p():\n    nonlocal c\n    class _B:\n      x[(__p if self else 0)] **= (300 <= x)\n      b, a, self = a, (not __p), (None | self)\n  def x(x=(1.5 <= None), a=2):\n    global b\n    x, y = 1, b\n  self.y <<= a.y(c, None)\nglobal __p\ny, b = self.c(), a\n", '6a6b58d79b01fd70'],
  ["def b(c=\"s\"):\n  global b\n  x\n  def a(x, c=10):\n    while True:\n      c = ((__p - \"\") % (c or b))\n      pass\n      ((7 and ()), y,)\n    (1, 2)[((1, 2) ^ a)]\n    while a:\n      pass\n    else:\n      self, a = b.__p, b.a\n      self = (c & (1 or b))\n      c, y, y = ((__p < y) if (1.5 is x) else (None & 2))\n  class __C:\n    \"text\"\n    def x(a, self=10):\n      nonlocal __p\n      c[\"doc\"] *= b\n", '014271292473ab2e'],
  ["c.x = ((c % \"\") % (True / y))\nif 7:\n  b, c, x = (self == __p)\n  def self(c, b):\n    a = None\n  class A(self):\n    if 2:\n      self, a = y = b.__p\n      c, x, a = y\n      y, x, __p = ((b % 1.5) & 0)\n    elif b:\n      ((self & 1.5) if __p.y else (__p <= None))\n      \"text\"\n      global b\n    else:\n      x = y\n      __p, a = (c + \"doc\"), (2 or c)\n    \"text\"\nelse:\n  self.a = a[0]\n  \"text\"\n  x\npass\ny = b = 0\n", '173ee34ea6c7e542'],
  ["if ((10 or 1) if c.__p else (c < self)):\n  \"text\"\n  x\nelif a:\n  self = a.a(x)\nelse:\n  \"text\"\n  return (not a)\nself[(x is a >= c)] **= None\npass\nglobal __p\n", '05f87555f18673a1'],
  ["self = 0\nif self:\n  ((a | a) if __p else [self])\nelse:\n  def y(y, __p):\n    def self(__p=(lambda b, c, y: self), self=False):\n      nonlocal a\n      self.b //= (\"\" == __p)\n    x <<= (x,)\n  for c in ((b != y) is a):\n    x.self += a\n  for y, a, c in (y.y > (a and y)):\n    __p = ((1.5 | __p) & super(7, None, c))\n  else:\n    while 1:\n      c, x = (c if __p else self), self(1.5, a, x)\nb, y, a = [b, c], (2 & y), (1 >> x)\n", 'd0c9d57bc465764e'],
  ["class A:\n  __p.b = c, x, y = y.self\n  while True:\n    self.c = self\n    nonlocal a\n(self and (y ^ self) and __p.self)\nif self:\n  global c\nelse:\n  pass\n  a\n\"text\"\n", 'd0cfd17bc469db30'],
];

describe('lab 76: symbol table and bytecode of Python', () => {
  it('gives the same tables and code objects as CPython 3.8 for every preset', () => {
    for (const { id, code } of pycompilePresets) expect(result(code), id).toEqual(PRESETS[id]);
    expect(pycompilePresets).toHaveLength(Object.keys(PRESETS).length);
  });
  it('gives the same results as CPython 3.8 for random programs', () => {
    for (const [source, expected] of RANDOM) expect(hash(JSON.stringify(result(source))), source).toBe(expected);
  });
  it('shows the numbers of the book for its example', () => {
    const { symbols } = pyProgram(pycompilePresets[0].code);
    const [, , , foo] = symbols.blocks;
    expect(foo.name).toBe('foo');
    expect(Object.fromEntries(foo.symbols)).toEqual({ self: 20, b: 20, c: 18, a: 16 });
    expect(Object.fromEntries(foo.final)).toEqual({ self: 2068, b: 2068, c: 2066, a: 6160 });
    expect(pyMarksOf(symbols, foo.id).map(({ name, flag }) => `${name} ${flag}`)).toEqual(['self param', 'b param', 'c local', 'a use', 'self use', 'b use', 'c use']);
  });
  it('splits the second example of the book into the same three blocks', () => {
    const code = codeOf(pycompilePresets[1].code, 'foo');
    expect(code.order.map(({ instrs }) => instrs.length)).toEqual([7, 2, 2]);
    expect(ops(code.code)).toEqual(['LOAD_FAST 0', 'LOAD_CONST 1', 'COMPARE_OP 4', 'POP_JUMP_IF_FALSE 14', 'LOAD_FAST 0', 'STORE_FAST 1', 'JUMP_FORWARD 4', 'LOAD_CONST 1', 'STORE_FAST 1', 'LOAD_FAST 1', 'RETURN_VALUE']);
    expect(code.rewrites).toHaveLength(0);
  });
  it('makes a name local for the whole function when it is assigned later', () => {
    const source = 'x = 1\ndef show():\n    print(x)\n    x = 2\n';
    expect(ops(codeOf(source, 'show').code)).toContain('LOAD_FAST 0');
    expect(ops(codeOf(source.replace('    x = 2\n', '    y = 2\n'), 'show').code)).toContain('LOAD_GLOBAL 1');
    for (const line of ['        a = 0\n        c = a + self.x + b\n        return c\n', '        c = a + self.x + b\n        return c\n        a = 0\n']) {
      const { symbols } = pyProgram(`a = 2\nclass myclass:\n    def foo(self, b):\n${line}`);
      expect(symbols.blocks[2].final.get('a')).toBe(2066);
    }
  });
  it('turns variables of inner functions into cells and passes them through classes', () => {
    const { symbols, codes } = pyProgram(pycompilePresets.find(({ id }) => id === 'py-through')!.code);
    const [, outer, box, get] = symbols.blocks;
    expect([outer.scopes.get('x'), box.scopes.get('x'), get.scopes.get('x')]).toEqual([5, 1, 4]);
    expect(box.final.get('x')! & PY_FLAGS.freeClass).toBe(64);
    expect(codes.find((code) => code.name === 'Box')!.freevars).toEqual(['x']);
    expect(codes.find((code) => code.name === 'get')!.code[0].op).toBe('LOAD_DEREF');
    // Without the assignment in outer, the method finds the one of the module.
    expect(codeOf("x = 'module'\ndef outer():\n    class Box:\n        x = 'class'\n        def get(self): return x\n", 'outer.<locals>.Box.get').code[0].op).toBe('LOAD_GLOBAL');
  });
  it('reports errors in the step in which CPython finds them', () => {
    const phase = (source: string) => { const { problem } = pyProgram(source); return problem && [problem.phase, problem.text]; };
    expect(phase('def f(a, a): pass')).toEqual(['mark', "duplicate argument 'a' in function definition"]);
    expect(phase('def f():\n  print(x)\n  global x\n')).toEqual(['mark', "name 'x' is used prior to global declaration"]);
    expect(phase('nonlocal x')).toEqual(['scope', 'nonlocal declaration not allowed at module level']);
    expect(phase('def f():\n  nonlocal x\n')).toEqual(['scope', "no binding for nonlocal 'x' found"]);
    expect(phase('return 1')).toEqual(['code', "'return' outside function"]);
    expect(phase('while 1:\n  def f(): break\n')).toEqual(['code', "'break' outside loop"]);
    expect(phase('print(not_there)')).toBeUndefined();
    const { frames } = analysis('x = 1\nnonlocal x\n');
    expect(frames.map(({ kind }) => kind)).toEqual(['mark', 'problem']);
    expect(frames[1].message).toContain("name 'x' is assigned to before nonlocal declaration");
  });
  it('rewrites jumps one after the other and keeps every position until the end', () => {
    for (const { code: source } of pycompilePresets) for (const code of pyProgram(source).codes) {
      for (const { after } of code.rewrites) expect(after).toHaveLength(code.plain.length);
      const kept = pyRewritten(code).filter(({ op }) => op !== 'NOP');
      expect(kept.map(({ op }) => op)).toEqual(code.code.map(({ op }) => op));
      expect(pyMoves(pyRewritten(code)).filter((place) => place !== undefined)).toEqual(code.code.map((_, at) => at));
    }
    const kinds = (source: string) => pyProgram(source).codes[0].rewrites.map(({ kind }) => kind);
    expect(kinds('def f(a, b, c): return (a and b) or c')).toEqual(['opposite']);
    expect(kinds('def f(a, b, c): return (a and b) and c')).toEqual(['same']);
    expect(kinds('def f(a, b):\n  a, b = b, a\n')).toEqual(['swap']);
    expect(kinds('def f(a):\n  return 1\n  a = 2\n')).toEqual(['dead']);
    expect(kinds('def f(a):\n  while a:\n    if a: a = 1\n    else: a = 2\n')).toEqual(['jump']);
    expect(kinds('def f(a): return 1 if 2 else a')).toEqual(['always', 'return']);
    expect(pyProgram('def f(a=1, b=2): pass').codes[1].rewrites.map(({ kind }) => kind)).toEqual(['tuple']);
  });
  it('writes arguments above 255 with EXTENDED_ARG', () => {
    const body = Array.from({ length: 90 }, (_, index) => `y${index}`).join('+');
    const code = codeOf(`def f(x):\n  if x: return ${body}\n  return 0\n`, 'f');
    expect(ops(code.code).slice(0, 3)).toEqual(['LOAD_FAST 0', 'EXTENDED_ARG 1', 'POP_JUMP_IF_FALSE 110']);
    expect(pyUnitRows(code, code.code)[2].target).toBe((256 + 110) / 2);
  });
  it('folds constants within the limits of CPython', () => {
    const int = (v: bigint | number): PyConst => ({ t: 'int', v: BigInt(v) });
    const float = (v: number): PyConst => ({ t: 'float', v });
    const show = (op: Parameters<typeof pyFoldBinary>[0], a: PyConst, b: PyConst) => { const folded = pyFoldBinary(op, a, b); return folded && pyRepr(folded); };
    expect([show('//', int(-7), int(2)), show('%', int(-7), int(2)), show('/', int(7), int(2)), show('/', int(1), int(0))]).toEqual(['-4', '1', '3.5', undefined]);
    expect([show('**', int(2), int(64)), show('**', int(2), int(65)), show('<<', int(1), int(200))]).toEqual(['18446744073709551616', undefined, undefined]);
    expect([show('*', { t: 'str', v: 'ab' }, int(3)), show('*', { t: 'str', v: 'ab' }, int(5000)), show('+', { t: 'str', v: 'a' }, int(1))]).toEqual(["'ababab'", undefined, undefined]);
    expect([show('%', float(-1), int(3)), show('+', float(0.1), float(0.2))]).toEqual(['2.0', '0.30000000000000004']);
    expect([1e16, 123456789012345680, 1e-5, 0.0001, 100, -0].map(pyFloatText)).toEqual(['1e+16', '1.2345678901234568e+17', '1e-05', '0.0001', '100.0', '-0.0']);
  });
  it('gives the listings targets, lines and arcs that do not cross in one lane', () => {
    for (const { code: source } of pycompilePresets) for (const code of pyProgram(source).codes) for (const rows of [pyBlockRows(code), pyUnitRows(code, code.plain, code.plainLines), pyUnitRows(code, code.code, code.lines)]) {
      const arcs = pyArcs(rows);
      expect(arcs).toHaveLength(rows.filter(({ target }) => target !== undefined).length);
      for (const { to } of arcs) expect(rows[to].reached).toBe(true);
      for (const a of arcs) for (const b of arcs) if (a !== b && a.lane === b.lane) expect(Math.max(a.from, a.to) < Math.min(b.from, b.to) || Math.max(b.from, b.to) < Math.min(a.from, a.to)).toBe(true);
    }
    const show = codeOf('x = 1\ndef show():\n    print(x)\n    x = 2\nshow()\n', 'show');
    expect(pyUnitRows(show, show.code, show.lines).filter(({ line }) => line).map(({ offset, line }) => [offset, line])).toEqual([[0, 3], [8, 4]]);
  });
  it('makes frames whose texts name what is shown', () => {
    for (const { code } of pycompilePresets) {
      const { frames, codes, focus, module, symbols } = analysis(code);
      for (const frame of frames) { expect(frame.message.length).toBeGreaterThan(5); expect(frame.message).not.toMatch(/\{#|undefined|NaN/); }
      expect(['complete', 'problem']).toContain(frames[frames.length - 1].kind);
      if (codes.length) expect(codes[focus]).toBeDefined();
      for (const block of symbols.blocks) { const [from, to] = pyLines({ module } as PyAnalysis, block); expect(from <= to && to <= module.lines).toBe(true); }
    }
    expect(pyValueText({ t: 'code', code: codeOf('def f(): pass', 'f') })).toBe('<code f>');
  });
  it('refuses what the page does not have and says where', () => {
    expect(refused('')?.message).toBeDefined();
    const at = (source: string) => { const issue = refused(source); return issue && source.slice(issue.start, issue.end); };
    expect(at('import os')).toBe('import');
    expect(at('x = {1: 2}')).toBe('{');
    expect(at('f(a=1)')).toBe('a');
    expect(at('1 = x')).toBe('1');
    expect(at('a + b = x')).toBe('a + b');
    expect(at('x = [i for i in y]')).toBe('for');
    expect(at('x = 0.5 ** 2')).toBe('0.5 ** 2');
    expect(at('print(__debug__)')).toBe('__debug__');
    expect(refused(`x = ${'('.repeat(80)}1${')'.repeat(80)}`)).toBeDefined();
    expect(refused('x\n'.repeat(PY_LIMITS.lines + 1))).toBeDefined();
    expect(refused(`x = '${'a'.repeat(PY_LIMITS.source)}'`)).toBeDefined();
    expect(refused('if x:\npass')).toBeDefined();
    expect(pyParse('x = 1;y = 2 ; ').body).toHaveLength(2);
  });
});
