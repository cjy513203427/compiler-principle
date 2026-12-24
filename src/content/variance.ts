import type { Lesson } from './lessons';
import { T } from '../i18n';

export const RUSTC_VARIANCE_REFERENCE = 'https://github.com/rust-lang/rustc-dev-guide/blob/main/src/variance.md';
export const JAVAC_SUBTYPE_REFERENCE =
  'https://github.com/openjdk/jdk/blob/master/src/jdk.compiler/share/classes/com/sun/tools/javac/code/Types.java';
export const JVM_AASTORE_REFERENCE = 'https://github.com/openjdk/jdk/blob/master/src/hotspot/share/interpreter/zero/bytecodeInterpreter.cpp';
export const KOTLIN_GENERICS_REFERENCE = 'https://github.com/JetBrains/kotlin-web-site/blob/master/docs/topics/generics.md';
export const DOTNET_VARIANCE_REFERENCE = 'https://github.com/dotnet/docs/blob/main/docs/standard/generics/covariance-and-contravariance.md';
export const DART_SPEC_REFERENCE = 'https://github.com/dart-lang/language/blob/main/specification/dartLangSpec.tex';
export const TYPESCRIPT_COMPAT_REFERENCE =
  'https://github.com/microsoft/TypeScript-Website/blob/v2/packages/documentation/copy/en/reference/Type%20Compatibility.md';
export const JULIA_TYPES_REFERENCE = 'https://github.com/JuliaLang/julia/blob/master/doc/src/manual/types.md';

export const varianceLesson: Lesson = {
  id: 'variance', number: '60', title: T('子类型与型变'), english: 'Subtyping and variance',
  question: T('猫是动物，装着猫的列表能不能当成装着动物的列表用？'),
  intro: T('要动物的地方可以给一只猫，这没有问题。换成列表就不一定了：有人往“动物列表”里放进一只狗，而那其实是猫的列表。这一页用五种规则检查同一段程序，再真实执行：只认相同的类型，按每个位置能不能顶替来算，还有三种把什么都放过，区别只在运行时什么时候核对，或者根本不核对。'),
  chapter: '37', minutes: 35, icon: '⊑', color: 'rose',
  walkthrough: [
    { title: T('能顶替，才是子类型'),
      body: T('Cat 继承 Animal，凡是要 Animal 的地方，都可以给一个 Cat。这样的类型叫子类型（Subtype），写作 Cat <: Animal。它能行得通，靠的是对象的排法：父类的字段总在最前面，weight 不管在哪个类里都是第 0 格，按 Animal 编译的代码拿到一只猫，读到的还是体重。反过来就不行：把 Animal 当 Cat 用，去读 lives，那一格可能根本不存在。'),
      example: T('class Animal { int weight; }              // 第 0 格 weight\nclass Cat extends Animal { int lives; }    // 第 0 格 weight，第 1 格 lives\nclass Dog extends Animal { int tricks; }   // 第 0 格 weight，第 1 格 tricks\n\nAnimal a = Cat(4, 9);   // 可以\na.weight                // 还是第 0 格'), exampleLanguage: 'c' },
    { title: T('猫的列表不是动物的列表'),
      body: T('adopt 要一个 List<Animal>，往里面放一只狗，单看这个函数一点错都没有。可是如果递进去的是 List<Cat>，外面的猫列表里就混进了狗，cats[1].lives 读到的是狗会的把戏。所以只要列表既能读又能放，List<Cat> 就不能顶替 List<Animal>，反过来也不能。类型参数一换，两个类型就没有关系了，这叫不变（Invariance）。'),
      example: T('void adopt(List<Animal> all) {\n  push(all, Dog(20, 3));\n}\nList<Cat> cats = [Cat(4, 9)];\nadopt(cats);           // 放过它，就会出事\nprint(cats[1].lives);  // 第 1 格是 tricks，得到 3'), exampleLanguage: 'c' },
    { title: T('只读，就可以跟着变'),
      body: T('错误出在“放”这一步。total 只从列表里读，把猫当动物读出来，永远不会错。所以可以在类型上写明只读：List<out Animal>，于是 List<Cat> 和 List<Dog> 都是它的子类型。元素的类型往下走，列表的类型也往下走，方向相同，这叫协变（Covariance）。代价是不能再往里放东西，编译器会拦住。Java 把它写成 List<? extends Animal>，原书说的“给类型参数指定上界”就是这个。'),
      example: T('int total(List<out Animal> all) {   // 只读\n  … all[i].weight …                // 可以读，得到 Animal\n}                                  // push(all, …) 编译不过\ntotal(cats);   // List<Cat> <: List<out Animal>\ntotal(dogs);   // List<Dog> <: List<out Animal>'), exampleLanguage: 'c' },
    { title: T('只放，方向就反过来'),
      body: T('fill 只往列表里放猫，不读。什么样的列表可以给它？猫的列表当然行，动物的列表也行，因为动物列表里放一只猫没有错。写明只放的类型是 List<in Cat>，List<Animal> 是它的子类型：元素的类型往上走，列表的类型却往下走，方向相反，这叫逆变（Contravariance）。从这样的列表里读，只知道读到的是个东西，类型是 Any，也就是所有类和列表共同的父类型。Java 写成 List<? super Cat>。类型实参换了，整个类型往哪个方向变，这件事合起来叫型变（Variance）。'),
      example: T('void fill(List<in Cat> to) {   // 只放\n  push(to, Cat(3, 9));         // 可以放 Cat\n}\nfill(all);   // Cat <: Animal，所以 List<Animal> <: List<in Cat>'), exampleLanguage: 'c' },
    { title: T('函数也有类型'),
      body: T('要算一群猫的总重量，可以递一个量体重的函数进去。需要的是“收下一只猫，给出一个整数”，递一个能量任何动物的函数也行，因为它当然也能量猫。所以 fn(Animal): int 是 fn(Cat): int 的子类型，形参是逆变的。返回类型正好相反：要的是一只动物，给一只猫也行，所以返回类型是协变的。原书举的就是这个例子，覆盖方法时返回类型可以改成子类，也是同样的道理。'),
      example: T('int total(List<out Cat> cats, fn(Cat): int measure) { … }\nint weigh(Animal a) { return a.weight; }\n\ntotal(cats, weigh);   // Cat <: Animal\n                      // 所以 fn(Animal): int <: fn(Cat): int'), exampleLanguage: 'c' },
    { title: T('编译器自己算出能怎样换'),
      body: T('自己写的 Box<T>、Judge<T> 又该算哪一种？看 T 出现在什么位置就知道。只读的字段只会交出 T，是协变；函数的形参只会收进 T，是逆变；写了 var 的字段能读又能改，是不变。一层套一层时，经过一次逆变就反过来，经过两次又正回来。几处的结论不一样，就取不变。类里用到别的类，就要等别的类先算好，所以从“没有用到”开始，一轮一轮算到不再变化，和实验 08 的数据流分析是同一个办法。这叫型变推断（Variance inference），Rust 的编译器就是这样做的。'),
      example: T('class Box<T>   { T item; }              // 只交出：协变\nclass Slot<T>  { var T item; }          // 又读又改：不变\nclass Judge<T> { fn(T): int score; }    // 只收进：逆变\nclass Panel<T> { Judge<Judge<T>> all; } // 反过来两次：协变'), exampleLanguage: 'c' },
    { title: T('全都放过，就要在运行时补'),
      body: T('也有语言选择放宽：Java 的数组、Dart 的泛型，都把元素类型当成协变，adopt(cats) 能通过编译。代价是每次往里放东西，都要看一眼这个数组真正装的是什么，不对就报错，这叫写入核对（Store check）。如果写入时不核对，也可以等到读出来再核对，只是报错的地方离真正放错的地方远了。两样都不做，字段在第几格又已经写死在代码里，就会一声不响地给出错的结果。'),
      example: T('写入时核对   第 6 行：这个列表其实是 List<Cat>，不能放 Dog(20, 3)\n读出时核对   第 11 行：要的是 Cat，取出来的却是 Dog(20, 3)\n不核对       输出 3，没有任何报错'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('写在用的地方，还是写在声明的地方'), body: T('Java 每次用到列表时写 ? extends 或 ? super，叫使用处型变（Use-site variance），本页的 out 和 in 也是这样写。Kotlin、C# 和 Scala 可以在声明类型参数时就写好，以后用到时不用再写，叫声明处型变（Declaration-site variance）；C# 只让接口和委托这样写。本页的类走第三条路：什么都不写，由编译器从字段算出来，和 Rust 一样。算出来的好处是省事，坏处是给类加一个 var 字段，别处原来能通过的代码可能就通不过了。') },
    { title: T('原书的例子，错误究竟在哪一行'), body: T('原书第 37 讲用 Java 数组说明协变：把猫的数组交给 Animal[]，改成一只狗，再从猫的数组里读出来，注释把“运行时错误”写在读出的那一行。用现在的 Java 试过，改成狗的那一行就抛出 ArrayStoreException，走不到读出那一行。这正是写入时核对和读出时核对的差别。读出时才报错的情形 Java 也有：把 List<Cat> 当成不带类型实参的 List 用，放进狗不会报错，读出来当猫用时才抛出 ClassCastException，因为类型实参已经擦除（实验 59），放的时候没有东西可以核对。') },
    { title: T('故意放过的语言'), body: T('TypeScript 的数组也是协变的，而且运行时不核对：同样的程序能通过编译，cats[1].lives 得到 undefined。它的说明书把这类地方叫做不健全（Unsound），是权衡以后留下的，因为严格了会拦住许多常见的写法。对象的方法也比函数类型的字段宽松，形参往哪个方向变都放过。C++ 和 Go 是另一头：vector<Cat*> 不能当 vector<Animal*> 用，Go 的 []Cat 也不能当 []Animal 用，连函数的形参都要求完全相同，要转换就自己写循环。') },
    { title: T('子类型关系还能决定调用哪个方法'), body: T('原书第 37 讲后面用 Julia 说明同一件事。Julia 按实参的类型挑选最具体的方法，挑的依据就是子类型关系。Float64 是 Real 的子类型，可是 Point{Float64} 不是 Point{Real} 的子类型，它的类型参数是不变的；所以给 Point{Float32} 找方法时，写着 Point{Real} 的不算，会选中写着 Point 的。想让它算，要写成 Point{<:Real}，相当于本页的 out。这部分来自原书和 Julia 的文档，没有在这里运行。') },
    { title: T('怎样知道结果是对的'), body: T('本页另有一个不看类型的解释器，按名字找字段，每次运行都拿来核对。写这一页时还和真的编译器对照过：随机生成 48000 对类型，问 javac 能不能赋值，把本页的 out、in 和算出来的型变写成 Java 的通配符，答案全部相同；随机生成的 1049 个类，rustc 推出来的型变也全部相同。另有 16000 个随机程序，凡是按型变检查放过的，运行时没有一次放错或读错。写入时抛异常的 Java 数组、读出时抛异常的 List、强制转换以后不报错却输出 3 的 C++，都实际运行过。') },
  ],
  misconception: T('“Cat 是 Animal 的子类型，List<Cat> 当然也是 List<Animal> 的子类型”只在列表不能改的时候才对。另一个误解是“协变好，逆变怪，能协变就协变”：方向不是谁挑的，是由位置决定的，交出去的位置只能协变，收进来的位置只能逆变，弄反了就会读错。还有人以为检查不通过就说明程序会出错：total(List<Animal>) 只读不放，给它猫的列表其实没有问题，但是类型上没有写明只读，检查器只看类型，只好不放过。'),
  limit: T('类只有字段，没有方法，所以看不到覆盖方法，也没有接口和抽象类；没有泛型函数，List 的 out 和 in 只能写在使用的地方，自己写的类不能标注，只能由编译器推出。子类型不会自动转换大小，int 不是 Any 的子类型，要装箱才行（实验 59）。新建对象不能写类型实参，由变量的类型或字段的值推出，推不出就报错。最多 8 个类、8 个函数，每个类最多 2 个类型参数、4 个字段，每个函数最多 4 个形参、16 个变量；一次运行的调用和循环合计最多 3000 次，调用最深 40 层。“读出时核对”只看对象是哪个类，不看类型实参，和擦除以后的 Java 一样；真实的 Java 数组只在写入时核对，也只核对元素的类。不核对的一版把对象当成一格一格的内存，引用当成一个编号，只为了看出读错了格子。'),
  challenge: T('选“只读的列表 · 猫和狗都能用”，在 total 的 return 前面加一行 push(all, Dog(20, 3));。按型变检查会在哪一行报错？写入时核对的一版能不能通过编译，运行时又会怎样？'),
  answer: T('按型变检查在 push 那一行报错：all 只能读，不能放。写入时核对的一版不认识 out，能通过编译；运行时第一次调用递进来的是猫的列表，刚要放狗就停下，一个数也没有输出。'),
  quiz: { question: T('需要 fn(Cat): Animal 的地方，下面哪个函数可以顶上？'),
    options: [T('fn(Animal): Cat'), T('fn(Cat): Any'), T('fn(Dog): Cat')], correct: 0,
    explain: T('形参逆变：能收任何动物，当然收得下猫。返回类型协变：说好给一只动物，给猫也行。返回 Any 不够，拿到的人会去读 weight；只收 Dog 的函数收不了猫。') },
};

const ANIMALS = 'class Animal { int weight; }\nclass Cat extends Animal { int lives; }\nclass Dog extends Animal { int tricks; }\n\n';
export const variancePresets = [
  { id: 'va-adopt', label: T('猫的列表里放进一只狗'),
    code: `${ANIMALS}void adopt(List<Animal> all) {\n  push(all, Dog(20, 3));\n}\n\nList<Cat> cats = [Cat(4, 9)];\nadopt(cats);\nprint(cats[1].lives);`,
    prediction: T('如果编译器放过 adopt(cats)，最后一行会输出几？') },
  { id: 'va-total', label: T('只读的列表 · 猫和狗都能用'),
    code: `${ANIMALS}int total(List<out Animal> all) {\n  int sum = 0;\n  int i = 0;\n  while (i < len(all)) {\n    sum = sum + all[i].weight;\n    i = i + 1;\n  }\n  return sum;\n}\n\nList<Cat> cats = [Cat(4, 9), Cat(5, 7)];\nList<Dog> dogs = [Dog(20, 3)];\nprint(total(cats));\nprint(total(dogs));`,
    prediction: T('total 的形参写了 out。哪几种规则能让 total(cats) 通过？') },
  { id: 'va-fill', label: T('只放的列表 · 动物列表也能收猫'),
    code: `${ANIMALS}void fill(List<in Cat> to) {\n  push(to, Cat(3, 9));\n}\n\nList<Animal> all = [Dog(20, 3)];\nList<Cat> cats = [];\nfill(all);\nfill(cats);\nprint(all[1].weight);\nprint(cats[0].lives);`,
    prediction: T('fill 要 List<in Cat>，给它 List<Animal>。把什么都当成协变的规则会不会放过？') },
  { id: 'va-weigh', label: T('递一个函数进去 · 形参反过来'),
    code: `${ANIMALS}int weigh(Animal a) { return a.weight; }\nint lives(Cat c) { return c.lives; }\nCat grow(Animal a) { return Cat(a.weight + 1, 9); }\n\nint total(List<out Cat> cats, fn(Cat): int measure) {\n  int sum = 0;\n  int i = 0;\n  while (i < len(cats)) {\n    sum = sum + measure(cats[i]);\n    i = i + 1;\n  }\n  return sum;\n}\n\nList<Cat> cats = [Cat(4, 9), Cat(5, 7)];\nprint(total(cats, lives));\nprint(total(cats, weigh));\nfn(Cat): Animal change = grow;\nprint(change(cats[0]).weight);`,
    prediction: T('total 要一个量猫的函数。给它一个能量任何动物的 weigh，行不行？') },
  { id: 'va-classes', label: T('自己写的类 · 从字段算出来'),
    code: `${ANIMALS}class Box<T> { T item; }\nclass Slot<T> { var T item; }\nclass Judge<T> { fn(T): int score; }\n\nint weigh(Animal a) { return a.weight; }\n\nBox<Cat> small = Box(Cat(4, 9));\nBox<Animal> box = small;\nprint(box.item.weight);\n\nJudge<Animal> any = Judge(weigh);\nJudge<Cat> judge = any;\nprint(judge.score(Cat(5, 7)));\n\nSlot<Cat> slot = Slot(Cat(6, 8));\nslot.item = Cat(7, 1);\nprint(slot.item.lives);`,
    prediction: T('三个类只差字段的写法。哪一个是协变，哪一个是逆变，哪一个不变？') },
  { id: 'va-twice', label: T('反过来两次 · 一轮一轮算'),
    code: `${ANIMALS}class Panel<T> { Judge<Judge<T>> all; }\nclass Judge<T> { fn(T): int score; }\nclass Chain<T> { T first; List<out Chain<T>> rest; }\n\nint weigh(Animal a) { return a.weight; }\nint ask(Judge<Cat> judge) { return judge.score(Cat(4, 9)); }\n\nPanel<Cat> cats = Panel(Judge(ask));\nPanel<Animal> panel = cats;\nprint(panel.all.score(Judge(weigh)));\n\nChain<Cat> end = Chain(Cat(5, 7), []);\nChain<Animal> chain = Chain(Dog(20, 3), [end]);\nprint(chain.rest[0].first.weight);`,
    prediction: T('Panel 里的 T 套在两层 Judge 里面。Panel<Cat> 能不能当 Panel<Animal> 用？') },
  { id: 'va-safe', label: T('没有写明只读 · 检查器只好不放过'),
    code: `${ANIMALS}int heaviest(List<Animal> all) {\n  int best = 0;\n  int i = 0;\n  while (i < len(all)) {\n    if (all[i].weight > best) { best = all[i].weight; }\n    i = i + 1;\n  }\n  return best;\n}\n\nList<Cat> cats = [Cat(4, 9), Cat(6, 7)];\nprint(heaviest(cats));`,
    prediction: T('heaviest 只读不放，给它猫的列表不会出错。按型变检查会放过吗？') },
  { id: 'va-cage', label: T('能改的字段 · 读到对象外面'),
    code: 'class Animal { int weight; }\nclass Cat extends Animal { int lives; }\nclass Fish extends Animal { }\nclass Cage<T> { var T inside; }\n\nCage<Cat> cage = Cage(Cat(4, 9));\nCage<Animal> any = cage;\nany.inside = Fish(1);\nprint(any.inside.weight);\nprint(cage.inside.lives);',
    prediction: T('Fish 只有一格。不核对的一版去读第 1 格，会读到什么？') },
];
