import type { Lesson } from './lessons';
import { T } from '../i18n';

export { HOTSPOT_ESCAPE_REFERENCE } from './escape';
export const HOTSPOT_LOCK_ELIMINATION_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/hotspot/share/opto/escape.cpp';
export const HOTSPOT_LOCK_NODES_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/hotspot/share/opto/callnode.cpp';
export const HOTSPOT_LOCK_FLAGS_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/hotspot/share/opto/c2_globals.hpp';
export const HOTSPOT_MONITOR_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/hotspot/share/runtime/objectMonitor.hpp';

export const locksLesson: Lesson = {
  id: 'locks', number: '50', title: T('锁消除与锁粗化'), english: 'Lock elimination and lock coarsening',
  question: T('一个对象只有一个线程拿得到，给它加锁还有用吗？哪些锁可以放心去掉？'),
  intro: T('原书第 15 讲在逃逸分析之后说，Java 里线程安全的类每次操作都要加锁，可对象不会被别的线程拿到时，加锁就是白费，可以去掉；参数逃逸的对象也可以。实验 34 的语言没有锁，只标出了逃逸状态。这里给对象方言加上实验 49 的 spawn 和 synchronized 块，同一段程序交给六个版本：照写加锁、只看本函数的逃逸分析、带函数摘要的逃逸分析、再看形参从哪里来、再合并相邻与嵌套的锁，以及故意做错、把 spawn 当成普通调用的一版。每个版本都真的运行，数一数原子操作，再核对有没有两个线程同时进了临界区。'),
  chapter: '15', minutes: 30, icon: '⊠', color: 'purple',
  walkthrough: [
    { title: T('线程安全的类，一个线程也在加锁'),
      body: T('Java 的 synchronized 块进去时拿到一个对象的锁，出来时放开；同一时刻只有一个线程能待在锁同一个对象的块里，这样的代码叫临界区（Critical section）。每个 Java 对象都能当锁用，虚拟机里管这把锁的叫监视器（Monitor）。拿锁、放锁至少各要一次原子操作（实验 44），锁在别的线程手里时还得等。StringBuffer、Vector 这类线程安全的类，每个方法都加锁，可它们常常只在一个线程里用，锁白加了。原书第 15 讲说，对象不会被别的线程拿到，加锁就是白费，可以去掉，这叫锁消除（Lock elimination）。本页给实验 34 的对象方言加上 synchronized (x) { … }，再加上实验 49 的 spawn。'),
      example: T('Buffer b = new Buffer(0, 0);  // 只在 main 里用\nsynchronized (b) {            // 照写：加锁，一次原子操作\n  b.count = b.count + 1;\n}                             // 解锁，又是一次原子操作'), exampleLanguage: 'c' },
    { title: T('逃逸分析：谁拿得到这个对象'),
      body: T('锁防的是别的线程，所以先问：这个对象会被别的线程拿到吗？实验 34 的逃逸分析正好回答这个问题。不逃逸（NoEscape）的对象只在创建它的函数里用；参数逃逸（ArgEscape）的对象传给了别的函数，可那个函数只是用一下，没有存起来，别的线程照样拿不到，原书说这样的对象也能做锁消除。全局逃逸（GlobalEscape）的对象存进了全局变量、作为返回值交了出去，或者交给了 spawn 启动的线程，锁就得留着。HotSpot 的 C2 也是这样：锁住的对象不是全局逃逸、加锁和解锁又成对出现，就把它们去掉。“只看本函数”这一版不看被调函数里面做了什么，对象传给哪个函数都算逃逸。'),
      example: T('“一个线程也在加锁”         原子操作\n  照写加锁                      24\n  只看本函数（a 不逃逸）        18\n  逃逸分析（d 只是传给 peek）   12\n  b 存进了全局变量，c 来自调用结果：留着'), exampleLanguage: 'text' },
    { title: T('形参上的锁：要看调用者'),
      body: T('锁住的常常是形参，StringBuffer.append 锁的就是调用它的那个对象。只看 append 自己，不知道调用者传进来的是什么，只好留着。“看形参从哪里来”这一版去看调用这个函数的每个地方：处处传进来的都是线程私有的对象，这把锁也能去掉；有一处传进来的会被别的线程拿到，就得留着，因为函数只编译了一份。HotSpot 的 C2 是先把 append 内联进调用者，再在调用者里做逃逸分析，每个调用点分别决定；本页不内联，所以要求每个调用者都满足。“缓冲区与共享计数器”预设里，add 锁住的 b 只来自 work 自己的 mine，这把锁能去掉；work 锁住的 c 来自 spawn，只好留着。'),
      example: T('“缓冲区与共享计数器”         原子操作\n  照写加锁                     36\n  只看本函数                   36\n  逃逸分析（work 里的 mine）   32\n  看形参从哪里来（add 的 b）   16'), exampleLanguage: 'text' },
    { title: T('重入的锁：嵌套的块'),
      body: T('Java 的锁可以重入（Reentrant）：一个线程拿着某个对象的锁，再进一个锁同一个对象的块，不用等，只把计数加一；HotSpot 的 ObjectMonitor 用 _recursions 字段记这个次数。synchronized 方法调用同一个对象的另一个 synchronized 方法，内联以后就成了这样的嵌套。外面已经拿着锁，里面这一对加锁、解锁就是多余的，C2 用 EliminateNestedLocks 开关把它们去掉。本页只看同一个函数里、锁同一个变量、而且这个变量在外层块里没被重新赋值的嵌套块。“嵌套的锁”预设里，照写加锁的 16 次加锁里有 8 次是重入。'),
      example: T('synchronized (a) {        // 加锁，计数 1\n  a.balance = a.balance + x;\n  synchronized (a) {      // 重入，计数 2：可以去掉\n    a.ops = a.ops + 1;\n  }                       // 计数回到 1：可以去掉\n}                         // 解锁'), exampleLanguage: 'c' },
    { title: T('紧挨着的锁：粗化'),
      body: T('两个块紧挨着、锁同一个对象：前一个块刚解锁，后一个块马上又加锁，中间什么也没做。HotSpot 的源码注释说，先放开锁又马上拿回来，中间没有别人看得到的操作，就可以不放也不拿，不会破坏公平性；可在循环里这样做，锁可能被拿着很久，所以只处理不成环的控制流。这叫锁粗化（Lock coarsening）。本页把同一个语句列表里紧挨着、锁同一个变量、前面的块里没给它重新赋值的块连成一段：第一个块加锁，最后一个块解锁，中间不放。在本页的调度里，放开锁和拿回来之间别的线程插不进来，所以合并前后每条指令执行的先后顺序完全相同，只少了原子操作；被叫醒却又抢不到锁的次数也少了。'),
      example: T('“紧挨着的两个块”          原子操作   线程等锁\n  照写加锁                  32         5\n  再合并相邻与嵌套的锁      16         4'), exampleLanguage: 'text' },
    { title: T('去错了会怎样'),
      body: T('“把 spawn 当成普通调用”这一版故意做错：逃逸分析忘了 spawn 会把实参交给另一个线程。两个线程都以为对象是自己的，同时进了临界区：一个线程读了 n、还没写回去，另一个线程已经把 n 改了；它再写回去，就把别人的更新盖掉了，这叫丢失更新（Lost update）。“缓冲区与共享计数器”预设里，计数器只加到 7，输出里少了 8。“转账与核对”预设更隐蔽：quantum=3 时输出碰巧全是 100，因为两个账户每次各丢一次更新，正好抵消，六次转账只算了三次；核对抓到了两个线程同时在临界区里。改成 quantum=4，核对总额时看到了只转了一半的账户，输出 90。'),
      example: T('main 读 Counter@1.n，得到 2\nT1   写 Counter@1.n = 3\nmain 写 Counter@1.n = 3   // T1 的这次更新被覆盖了'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('原子操作怎么数'), body: T('每次真正加锁、解锁各算一次原子操作，重入的加锁也算；去掉的不算。线程拿不到锁时停下来等，轮到它时再试，只记一次等锁。真实的 HotSpot 先用一次比较并交换（CAS）试着拿锁，有竞争时才膨胀成 ObjectMonitor，代价差别很大；本页只数次数。运行时的对象按创建的先后叫 Counter@1、Buffer@2；分析时按 new 出现的位置叫 Buffer#1，和实验 34 一样。') },
    { title: T('怎么知道去对了'), body: T('加锁、解锁不占指令，锁没人争时去掉它，不会改变任何线程执行到哪里，所以正确的版本每条指令执行的先后顺序都和照写加锁完全相同；本页比较整个执行顺序的指纹。另有两项核对：同一时刻不能有两个线程待在锁同一个对象的块里；因为线程私有而去掉锁的对象，不能被别的线程拿到过。正确的版本从不触发这两项核对，测试还用随机生成的多线程程序检查这一点。') },
    { title: T('调度是确定的'), body: T('线程按 main、T1、T2 的顺序轮流，每个连续执行 quantum 条指令。加锁、解锁不算指令，走到就做；锁在别人手里，这个线程就停下，轮到它也跳过。解锁时把等这把锁的线程都叫醒，它们下次轮到时再去抢，锁不直接交给谁。所有线程都在等锁就是死锁，报错停下。') },
  ],
  misconception: T('“锁消除会改变程序的结果”不对：它只去掉不可能有人争的锁，程序的行为一点不变。另一个误解是“参数逃逸的对象什么也做不了”：它不能放进栈帧，却可以去掉锁，因为别的线程拿不到它。还有人以为锁粗化越粗越好：把循环里的锁提到循环外面，锁会被一个线程拿着很久，别的线程一直等，所以 HotSpot 只在不成环的代码里合并。'),
  limit: T('输入是实验 34 的对象方言，加上实验 49 的 spawn f(…); 和 synchronized (表达式) { … }：括号里要写一个对象，主体必须是语句块。第一行可以写 // threads quantum=4，quantum 是每个线程连续执行几条指令（1–50）。同时最多 4 个线程（含 main），一次运行最多 spawn 32 次；main 返回以后等其他线程都结束。没有 wait/notify、volatile、synchronized 方法和内存模型，调度是确定的轮转，不模拟多核同时执行。锁可以重入，加锁、解锁不占指令；不模拟偏向锁、轻量级锁和锁膨胀，也不讲公平。逃逸分析沿用实验 34：连接图按函数画，不看语句先后；存进全局变量、作为返回值交出去、交给 spawn 都算全局逃逸。“看形参从哪里来”要求所有调用者都传线程私有的对象，不像 C2 那样先内联、再按调用点分别决定。只合并同一个函数里锁同一个局部变量或形参的块：嵌套的里层块要求变量在外层块里没被重新赋值；相邻的块要在同一个语句列表里紧挨着，前面的块里也不给它重新赋值；不跨过循环合并，也不跨过函数调用找嵌套。每个版本最多执行 100000 条指令、创建 5000 个对象、调用 64 层；每个版本的回放最多显示 4 个事件。'),
  challenge: T('选“形参上的锁”，说说“看形参从哪里来”为什么也留着 append 的锁；删掉 spawn worker(both); 这一行再看，哪几个版本去掉了它？再选“转账与核对”，说说 quantum=3 时把 spawn 当成普通调用的版本输出全是 100，为什么还算错；改成 quantum=4 又看到了什么。'),
  answer: T('append 锁住形参 b，它只被 fill 调用，fill 的形参 b 又来自三处：main 的 mine、main 的 both，以及 worker 的形参 shared。both 交给了 spawn 启动的 worker，是全局逃逸；worker 本身也是 spawn 启动的，形参的对象来自另一个线程。所以 fill 的 b、append 的 b 都不是线程私有的，append 只编译了一份，只好留着锁，照写加锁一共 20 次原子操作。删掉 spawn 那一行，worker 再没人调用，both 只传给了 fill，是参数逃逸；“看形参从哪里来”和它后面的两个版本都去掉了这把锁，原子操作从 14 次降到 0 次，只看本函数和逃逸分析仍然留着，因为锁住的是形参。“转账与核对”在 quantum=3 时，把 spawn 当成普通调用的版本去掉了两把锁，两个线程同时进了第 10 行的块：第 11 行 main 写 Account@1.balance = 90 时，T1 在它读过以后已经把这个字段改成 90，T1 的更新被盖掉了；第 12 行的 Account@2 也一样。两个账户每次都各丢一次更新，正好抵消，总额一直是 100，可六次转账只算了三次。改成 quantum=4，核对总额的线程在转账做了一半时读到了 90，输出变成 90, 90, 100, 100, 90, 90。'),
  quiz: { question: T('哪些对象上的锁，可以用逃逸分析去掉？'),
    options: [T('只有不逃逸（NoEscape）的对象'), T('不是全局逃逸的对象：不逃逸或参数逃逸'), T('只要当前函数没把它存进全局变量就行')], correct: 1,
    explain: T('锁防的是别的线程。参数逃逸的对象虽然传给了别的函数，但那个函数没有把它存起来，别的线程拿不到它；HotSpot 的 C2 也只要求不是全局逃逸。只看当前函数不够：对象可能被被调函数存进全局变量，或者交给 spawn 启动的线程。') },
};

export const locksPresets = [
  { id: 'locks-intro', label: T('缓冲区与共享计数器 · 各版本对照'),
    code: '// threads quantum=3\nclass Buffer {\n  int count;\n  int sum;\n}\nclass Counter {\n  int n;\n}\nint add(Buffer b, int x) {\n  synchronized (b) {\n    b.count = b.count + 1;\n    b.sum = b.sum + x;\n  }\n  return b.count;\n}\nint work(Counter c, int base) {\n  Buffer mine = new Buffer(0, 0);\n  int i = 0;\n  while (i < 4) {\n    add(mine, base + i);\n    synchronized (c) {\n      c.n = c.n + 1;\n      if (c.n == 8) {\n        print(c.n);\n      }\n    }\n    i = i + 1;\n  }\n  synchronized (mine) {\n    print(mine.sum);\n  }\n  return 0;\n}\nint main() {\n  Counter shared = new Counter(0);\n  spawn work(shared, 100);\n  work(shared, 0);\n  return 0;\n}',
    prediction: T('每个线程有自己的 Buffer，又共用一个 Counter。哪些锁能去掉？把 spawn 当成普通调用会怎样？') },
  { id: 'locks-single', label: T('一个线程也在加锁 · 哪些对象逃逸了'),
    code: '// threads quantum=4\nclass Log {\n  int count;\n}\nLog last = null;\nLog make() {\n  Log made = new Log(10);\n  return made;\n}\nint save(Log k) {\n  last = k;\n  return 0;\n}\nint peek(Log k) {\n  return k.count;\n}\nint main() {\n  Log a = new Log(0);\n  Log b = new Log(0);\n  save(b);\n  Log c = make();\n  Log d = new Log(0);\n  int i = 0;\n  while (i < 3) {\n    synchronized (a) {\n      a.count = a.count + 1;\n    }\n    synchronized (b) {\n      b.count = b.count + 1;\n    }\n    synchronized (c) {\n      c.count = c.count + 1;\n    }\n    synchronized (d) {\n      d.count = d.count + peek(d);\n    }\n    i = i + 1;\n  }\n  print(a.count + b.count + c.count + d.count);\n  return 0;\n}',
    prediction: T('只有 main 一个线程，四个对象各加 3 次锁。哪几个对象的锁去不掉，为什么？') },
  { id: 'locks-params', label: T('形参上的锁 · 看每个调用者'),
    code: '// threads quantum=4\nclass Buffer {\n  int count;\n  int sum;\n}\nint append(Buffer b, int x) {\n  synchronized (b) {\n    b.count = b.count + 1;\n    b.sum = b.sum + x;\n  }\n  return 0;\n}\nint fill(Buffer b, int n) {\n  int i = 0;\n  while (i < n) {\n    append(b, i);\n    i = i + 1;\n  }\n  return 0;\n}\nint worker(Buffer shared) {\n  fill(shared, 3);\n  print(shared.count);\n  return 0;\n}\nint main() {\n  Buffer mine = new Buffer(0, 0);\n  fill(mine, 4);\n  print(mine.sum);\n  Buffer both = new Buffer(0, 0);\n  spawn worker(both);\n  fill(both, 3);\n  print(both.count);\n  return 0;\n}',
    prediction: T('append 锁住形参 b。main 传进来的 mine 只有 main 用，为什么各版本都留着这把锁？删掉 spawn 那一行再看。') },
  { id: 'locks-nested', label: T('嵌套的锁 · 重入'),
    code: '// threads quantum=3\nclass Account {\n  int balance;\n  int ops;\n}\nint deposit(Account a, int x) {\n  synchronized (a) {\n    a.balance = a.balance + x;\n    synchronized (a) {\n      a.ops = a.ops + 1;\n      if (a.ops == 8) {\n        print(a.balance);\n      }\n    }\n  }\n  return 0;\n}\nint worker(Account a, int x) {\n  int i = 0;\n  while (i < 4) {\n    deposit(a, x);\n    i = i + 1;\n  }\n  return 0;\n}\nint main() {\n  Account acc = new Account(0, 0);\n  spawn worker(acc, 10);\n  worker(acc, 1);\n  return 0;\n}',
    prediction: T('deposit 拿着 a 的锁时又锁了一次 a。里面那一对加锁、解锁有必要吗？') },
  { id: 'locks-coarsen', label: T('紧挨着的两个块 · 锁粗化'),
    code: '// threads quantum=4\nclass Stats {\n  int hits;\n  int total;\n}\nint record(Stats s, int x) {\n  synchronized (s) {\n    s.hits = s.hits + 1;\n  }\n  synchronized (s) {\n    s.total = s.total + x;\n    if (s.hits == 8) {\n      print(s.total);\n    }\n  }\n  return 0;\n}\nint worker(Stats s, int base) {\n  int i = 0;\n  while (i < 4) {\n    record(s, base + i);\n    i = i + 1;\n  }\n  return 0;\n}\nint main() {\n  Stats s = new Stats(0, 0);\n  spawn worker(s, 10);\n  worker(s, 20);\n  return 0;\n}',
    prediction: T('record 连着两个块都锁 s。合并以后少了几次原子操作？线程等锁的次数会变吗？') },
  { id: 'locks-bank', label: T('转账与核对 · 输出一样也可能错'),
    code: '// threads quantum=3\nclass Account {\n  int balance;\n}\nclass Bank {\n  Account a;\n  Account b;\n}\nint transfer(Bank bank, int x) {\n  synchronized (bank) {\n    bank.a.balance = bank.a.balance - x;\n    bank.b.balance = bank.b.balance + x;\n  }\n  return 0;\n}\nint audit(Bank bank) {\n  synchronized (bank) {\n    print(bank.a.balance + bank.b.balance);\n  }\n  return 0;\n}\nint clerk(Bank bank) {\n  int i = 0;\n  while (i < 3) {\n    transfer(bank, 10);\n    audit(bank);\n    i = i + 1;\n  }\n  return 0;\n}\nint main() {\n  Bank bank = new Bank(new Account(100), new Account(0));\n  spawn clerk(bank);\n  clerk(bank);\n  return 0;\n}',
    prediction: T('两个线程转账、核对总额，总额应该一直是 100。把 spawn 当成普通调用的版本输出也是 100，它对吗？把 quantum 改成 4 再看。') },
];
