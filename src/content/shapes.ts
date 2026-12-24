import type { Lesson } from './lessons';
import { T } from '../i18n';

export const V8_IC_REFERENCE = 'https://github.com/v8/v8/blob/main/src/ic/ic.cc';
export const V8_MAP_REFERENCE = 'https://github.com/v8/v8/blob/main/src/objects/map.h';
export const V8_PROPERTIES_REFERENCE = 'https://v8.dev/blog/fast-properties';
export const V8_POINTER_REFERENCE = 'https://v8.dev/blog/pointer-compression';
export const PYTHON_ADAPTIVE_REFERENCE = 'https://peps.python.org/pep-0659/';

export const shapesLesson: Lesson = {
  id: 'shapes', number: '63', title: T('隐藏类与内联缓存'), english: 'Hidden classes and inline caches',
  question: T('JavaScript 的对象随时能添属性，o.x 怎么能和 Java 差不多快？'),
  intro: T('写 JavaScript 不用先说明对象里有什么，编译器就不知道 x 放在第几格。V8 给同样造出来的对象配同一个隐藏类，再让程序里每一处 o.x 记住上一次的结果。这一页用五种做法真实执行同一段程序，数清每种做法读了多少次内存；其中照 V8 的一种，隐藏类怎样变、每一处记住了几种，都和真正的 V8 核对过。'),
  chapter: '21', minutes: 35, icon: '◫', color: 'orange',
  walkthrough: [
    { title: T('属性放在第几格'),
      body: T('Java 的类写明了有哪些字段，编译时就能定下 x 在对象里的第几格，o.x 只要读一次内存。JavaScript 的对象不用先声明：同一个函数里的 o，这一次有 x 和 y，下一次可能先有 y 再有 x，再下一次根本没有 x。只看 o.x 这几个字，编译器不知道该读哪一格。'),
      example: T('function getX(o) { return o.x; }\n\ngetX({x: 2, y: 3});     // x 在第 0 格\ngetX({y: 7, x: 6});     // x 在第 1 格\ngetX({y: 1});           // 没有 x，得到 undefined'), exampleLanguage: 'c' },
    { title: T('最直接的办法：每个对象带一张表'),
      body: T('让每个对象带一张表，左边是名字，右边是值，要用时按名字去查。Python 起初就是这样做的。它什么情况都能应付，可是有两份代价：每次读属性都要查一遍表，读好几次内存；一万个点就把 x 和 y 这两个名字存了一万遍，表里还得留出空位。'),
      example: T('对象 → [ x | 2 ]\n       [ 空    ]\n       [ y | 3 ]\n       [ 空    ]'), exampleLanguage: 'text' },
    { title: T('把名字搬出去，大家合用'),
      body: T('程序里的对象大多是同一行代码造出来的，名字和次序都一样，变的只是值。所以可以把“x 在第 0 格，y 在第 1 格”单独写成一份，对象里只留值，再加一个指向这份说明的指针。这份说明就叫隐藏类（Hidden class）。名字和次序都相同的对象，指向同一个隐藏类。'),
      example: T('S2：x → 第 0 格，y → 第 1 格\n\npoint1 = [ S2 | 2 | 3 ]\npoint2 = [ S2 | 4 | 5 ]'), exampleLanguage: 'text' },
    { title: T('添一个属性，就换一个隐藏类'),
      body: T('隐藏类做好以后不再改动。给对象添上 z，它就改指向另一个隐藏类，那里多写了一行 z。编译器把“从哪里、添了什么、到哪里”连成一棵转换树（Transition tree），下一个对象走同样的路，就用上现成的隐藏类。次序也算在内：先 x 后 y 和先 y 后 x 走的是两条路。删除属性没有路可走，V8 就让这个对象退回每个对象一张表的办法，叫字典模式（Dictionary mode）。'),
      example: T('S0 —添 x→ S1 —添 y→ S2 —添 z→ S5\n   —添 y→ S3 —添 x→ S4'), exampleLanguage: 'text' },
    { title: T('让每一处记住上一次'),
      body: T('有了隐藏类，o.x 还是要先查“x 在第几格”。可是程序里同一处碰到的对象，多半一直是同一种。于是让这一处记下两样东西：上次的隐藏类，和查到的位置。下次先比较隐藏类，一样就直接去读那一格，不用再查名字。这叫内联缓存（Inline cache）。比较这一步不能省：省掉它，碰到先 y 后 x 的对象，读到的就是 y。'),
      example: T('第 1 行的 o.x 记着：S2 → 第 0 格\n\n来了 S2：核对，相同，读第 0 格\n来了 S4：核对，不同，去查隐藏类，再记下 S4 → 第 1 格'), exampleLanguage: 'text' },
    { title: T('一种、几种、太多'),
      body: T('有的地方只碰到一种隐藏类，核对一次就行，这样最快。有的地方碰到几种，就把几种都记下，一个一个核对。种类再多，逐个核对反而比查表还慢，V8 的界线是 4 种：第 5 种一来，这一处就不再自己记，改用所有地方合用的一张大表，叫超多态（Megamorphic）。'),
      example: T('第 1 种隐藏类    空的 → 一种\n第 2 到第 4 种    → 几种\n第 5 种            → 太多，以后都查合用的表'), exampleLanguage: 'text' },
    { title: T('优化编译器照着记下的写代码'),
      body: T('每一处记下的隐藏类还有第二个用处。函数跑热以后，优化编译器就翻开这些记录。它们叫类型反馈（Type feedback），和第 46 个实验里的类型统计是一回事。记录里说 o 一直是 S2，编译器就写出专门对付 S2 的机器代码：先守卫一下隐藏类，再读那一格。万一来了别的对象，守卫不过，就逆优化，回到解释器。下面是 Node 22 真的为 getX 写出来的几条。'),
      example: T('testb rdx, 1              ; 最低位是 0，说明是整数，不是对象\njz    逆优化\nmovq  rcx, <隐藏类>\ncmpq  [rdx-1], rcx        ; 对象的第一格就是隐藏类\njnz   逆优化\nmovq  rax, [rdx+0x17]     ; 直接读 x'), exampleLanguage: 'asm' },
    { title: T('一格里放的是整数还是地址'),
      body: T('上面第一条为什么要看最低位？对象的一格既可能放整数，也可能放别的对象的地址，垃圾收集时要分得清。V8 用标记值（Tagged value）：地址加 1，最低位就是 1；小整数左移一位，最低位就是 0。这样整数不用另外占一块内存，看一眼最低位就知道是哪一种。做加法之前要把它移回来，原书里那两条移位指令就是干这个的。Node 的一格有 64 位，整数放在高 32 位，最低位同样是 0。'),
      example: T('整数 3      0000 0110    最低位 0，右移一位得到 3\n地址 0x40   0100 0001    最低位 1，减 1 得到地址'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('同一样东西，几个名字'), body: T('V8 的源码管隐藏类叫 Map，和 JavaScript 自己的 Map 没有关系；Firefox 的引擎叫 Shape，Safari 的叫 Structure。一处代码见过一种、几种、太多种，英文资料里分别写作 monomorphic、polymorphic、megamorphic。这个想法来自 1989 年前后的 Self 语言，内联缓存还要更早，1984 年就用在 Smalltalk 上了。原书把 V8 的做法讲成先查一次、以后都用缓存，本页补上了一处碰到好几种隐藏类时会怎样。') },
    { title: T('起点不止一个'), body: T('V8 看字面量里写了几个属性，就给对象留几格，不同的格数从不同的根出发；空的 {} 按 4 个算。所以 {x: 1} 再添上 y，和直接写 {x: 1, y: 2}，名字和次序都一样，隐藏类却不同。预设“名字一样，隐藏类却不一样”就是这种情况，用 Node 22 的 %HaveSameMap 试过，确实如此。留好的格子用完以后，新添的属性放进另外一个数组，要多读一次内存。') },
    { title: T('在这里量到的快慢'), body: T('用 Node 22 反复读一千个对象的 x：只有一种隐藏类时，每次约 0.8 纳秒；四种约 1.7 纳秒；八种约 3.3 纳秒；全部删过一个属性的对象约 4.4 纳秒。差别有好几倍，不过每次只有几纳秒，只有跑得很多的代码才值得在意。') },
    { title: T('怎样写，对象才合用隐藏类'), body: T('同一类的对象用同一段代码造，属性的次序固定；有时没有的属性也先写上，值给 undefined，不要等到要用时才添；想清空一个属性，就给它赋 undefined，不用 delete。写成 class 并在构造函数里把字段一次写齐，也是同样的效果。') },
    { title: T('Python 也学会了'), body: T('原书最后问：给 Python 加速，能从 JavaScript 借鉴什么？从 3.11 版起，Python 的解释器自己就会这一招。o.x 编译成 LOAD_ATTR，跑过几次以后，解释器把它原地换成 LOAD_ATTR_INSTANCE_VALUE，旁边记着类的版本号和位置，版本对得上就直接读。这里用 Python 3.13 反汇编看过，确实换了。') },
    { title: T('怎样知道结果是对的'), body: T('这个方言的每段程序也是 JavaScript 程序。写这一页时随机生成了 1500 段，原样交给 Node 22 运行，输出全部相同；再打开 V8 的 --log-ic 记录，一万四千多处读写属性的地方，每一处依次碰到的隐藏类和状态变化都和本页一致。比较时关掉了 V8 的两个选项：让函数跑过几次才开始记录，以及让同一个变量的同一个属性在一个函数里合用一份记录。') },
  ],
  misconception: T('“属性名和值都一样，隐藏类就一样”不对，次序和造法也算在内：{x: 1, y: 2} 和 {y: 2, x: 1} 是两种。另一个误解是“赋 undefined 和 delete 差不多”。赋 undefined 只是改了一格的值，隐藏类不变；delete 会让这个对象退回自己带一张表，以后每次读写都慢。'),
  limit: T('方言是 JavaScript 的一小部分：只有 32 位以内的整数、真假、undefined、对象和数组，没有字符串、小数、class、原型和方法，数组只能用 for of 逐个取出。V8 还会区分每一格放的是整数、小数还是地址，小数会让隐藏类作废重做，这里没有做。隐藏类里的名字超过 8 个时，V8 改用二分查找，合用的表也分成两级，这里都简化成一步。读内存的次数是按本页的存法数出来的，不是机器上的时间；“编译以后”的次数是照写出的代码算的，没有真的生成机器代码。一段程序最多 {#0} 处读写属性，一个对象最多 {#1} 个属性。', 24, 16),
  challenge: T('选“原书的四个点”。只改 point3 和 point4 的写法，输出不变，让 getX 只碰到一种隐藏类，不核对的一版也算对。最后一共剩几个隐藏类？'),
  answer: T('point3 改成 {x: 6, y: 7}，point4 改成 {x: 8, y: 9}，四个点就都一样了，剩下 3 个隐藏类：起点，添上 x，再添上 y。如果 z 还要用，就给四个点都写上 z，没有的写 undefined，这时剩下 4 个。'),
  quiz: { question: T('一处 o.x 先后碰到 5 种隐藏类，接着又来了第一种的对象。V8 这时怎么找 x？'),
    options: [T('用这一处最先记下的那一条'), T('到所有地方合用的表里找'), T('从头查一遍隐藏类里的名字')], correct: 1,
    explain: T('第 5 种来的时候，这一处已经不再自己记了，记过的几条都搬进了合用的表。第一种的对象在表里找得到，不用从头查。') },
};

export const shapesPresets = [
  { id: 'sh-points', label: T('原书的四个点'),
    code: 'function getX(o) {\n  return o.x;\n}\n\nconst point1 = {x: 2, y: 3};\nconst point2 = {x: 4, y: 5};\nconst point3 = {y: 7, x: 6};\nconst point4 = {x: 8, y: 9, z: 10};\n\nprint(getX(point1));\nprint(getX(point2));\nprint(getX(point3));\nprint(getX(point4));',
    prediction: T('四个点一共有几种隐藏类？不核对隐藏类的一版会在哪一行读错？') },
  { id: 'sh-loop', label: T('同一行代码造出来的对象'),
    code: 'function makePoint(x, y) {\n  return {x: x, y: y};\n}\n\nlet sum = 0;\nlet i = 0;\nwhile (i < 30) {\n  const p = makePoint(i, i + 1);\n  sum = sum + p.x * p.y;\n  i = i + 1;\n}\nprint(sum);',
    prediction: T('循环走 30 轮，p.x 要查几次名字？') },
  { id: 'sh-grow', label: T('有时才添的属性'),
    code: 'function user(id, vip) {\n  const u = {};\n  u.id = id;\n  if (vip) {\n    u.level = 3;\n  }\n  u.visits = 0;\n  return u;\n}\n\nconst users = [user(1, true), user(2, false), user(3, true), user(4, false)];\nfor (const u of users) {\n  u.visits = u.visits + u.id;\n  print(u.visits);\n}',
    prediction: T('最后一段的 u.visits 会碰到几种隐藏类？怎样改 user，才只剩一种？') },
  { id: 'sh-many', label: T('超过四种'),
    code: 'function area(s) {\n  return s.w * s.h;\n}\n\nconst list = [\n  {w: 2, h: 3},\n  {h: 4, w: 5},\n  {id: 1, w: 2, h: 2},\n  {color: 7, w: 3, h: 3},\n  {w: 4, h: 4, depth: 1},\n  {w: 6, h: 1}\n];\nlet total = 0;\nfor (const s of list) { total = total + area(s); }\nfor (const s of list) { total = total + area(s); }\nprint(total);',
    prediction: T('第几个对象会让 s.w 不再自己记？第二遍还要查名字吗？') },
  { id: 'sh-literal', label: T('名字一样，隐藏类却不一样'),
    code: 'const a = {x: 1, y: 2};\nconst b = {x: 1};\nb.y = 2;\nconst c = {};\nc.x = 1;\nc.y = 2;\n\nfor (const p of [a, b, c]) {\n  print(p.x + p.y);\n}',
    prediction: T('a、b、c 都是先 x 后 y。它们的隐藏类是同一个吗？') },
  { id: 'sh-delete', label: T('delete 和赋 undefined'),
    code: 'function readX(p) {\n  return p.x;\n}\n\nconst a = {x: 1, y: 2, z: 3};\nconst b = {x: 4, y: 5, z: 6};\nconst c = {x: 7, y: 8, z: 9};\ndelete a.y;\nb.y = undefined;\n\nlet i = 0;\nwhile (i < 3) {\n  print(readX(a) + readX(b) + readX(c));\n  i = i + 1;\n}\nprint(a.y === b.y);',
    prediction: T('a 和 b 读 y 都得到 undefined。它们的隐藏类还一样吗？') },
  { id: 'sh-missing', label: T('没有这个属性，也能记住'),
    code: 'function color(o) {\n  if (o.color === undefined) {\n    return 0;\n  }\n  return o.color;\n}\n\nconst plain = [{x: 1}, {x: 2}, {x: 3}, {x: 4}];\nfor (const o of plain) { print(color(o)); }\nprint(color({x: 5, color: 6}));',
    prediction: T('要确定一个对象没有 color，得把名字全看一遍。每个对象都要看一遍吗？') },
  { id: 'sh-extra', label: T('留好的格子用完了'),
    code: 'const p = {x: 1, y: 2};\np.z = 3;\np.w = 4;\nconst q = {x: 5, y: 6, z: 7, w: 8};\n\nprint(p.x + p.y + p.z + p.w);\nprint(q.x + q.y + q.z + q.w);',
    prediction: T('p 和 q 都有四个属性。读 p.z 和读 q.z，哪一个要多读一次内存？') },
];
