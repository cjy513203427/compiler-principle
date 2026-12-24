import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JULIA_METHODS_REFERENCE = 'https://docs.julialang.org/en/v1/manual/methods/';
export const JULIA_FUNCTIONS_REFERENCE = 'https://docs.julialang.org/en/v1/devdocs/functions/';
export const JULIA_DISPATCH_SOURCE = 'https://github.com/JuliaLang/julia/blob/v1.13.5/src/gf.c';
export const JULIA_SUBTYPE_SOURCE = 'https://github.com/JuliaLang/julia/blob/v1.13.5/src/subtype.c';

export const dispatchLesson: Lesson = {
  id: 'dispatch', number: '66', title: T('多重分派'), english: 'Multiple dispatch',
  question: T('同一个函数写了好几份，参数类型各不相同。一次调用到底执行哪一份，由谁决定，什么时候决定？'),
  intro: T('Julia 的 + 有一百多份实现，整数、浮点数、矩阵各走各的。选哪一份，要看所有实参的实际类型。这一页让同一段 Julia 程序按五种规则执行：编译时就定下来、只看第一个实参、看全部实参但取第一个合适的、取最具体的、再加上记住结果。每次调用都逐个检查方法，结果和真正的 Julia 一致。'),
  chapter: '22', minutes: 30, icon: '⇉', color: 'blue',
  walkthrough: [
    { title: T('一个函数，几个方法'),
      body: T('在 Julia 里，同一个名字可以定义好几次，每次写的参数类型不同。这些定义合起来是一个函数，每一份都叫这个函数的方法（Method）。参数不写类型，就什么都接受。每次调用执行哪一个方法，要当场选。选的过程叫分派，第 32 个实验里解释器按操作码挑代码，也叫这个名字，意思相近：都是看一眼手上的东西，再决定跳到哪里。'),
      example: T('foo(x::Int64, y::Int64) = x + y    # 方法 (1)\nfoo(x, y) = x - y                  # 方法 (2)\n\nfoo(2, 3)      # 执行 (1)，得到 5\nfoo(2.0, 3)    # 执行 (2)，得到 -1.0'), exampleLanguage: 'text' },
    { title: T('类型排成一棵树'),
      body: T('要说清“合适”，先看类型之间的关系。Julia 的类型排成一棵树，最上面是 Any。中间的叫抽象类型（Abstract type），只用来归类，例如 Real 下面有整数和浮点数；没有哪个值直接属于它。最下面的是具体类型，每个值都恰好属于一个，例如 3 属于 Int64。具体类型不能再有下级，这和 Java 不同：在 Java 里，普通的类也可以被继承。'),
      example: T('Any\n└─ Number\n   └─ Real\n      ├─ Integer\n      │  └─ Signed\n      │     └─ Int64        3\n      └─ AbstractFloat\n         └─ Float64         2.5'), exampleLanguage: 'text' },
    { title: T('编译时就选好：重载'),
      body: T('Java 和 C++ 里也可以给几个函数起同一个名字，只要参数类型不同，这叫重载（Overloading）。可是选哪一个，编译时就定了，编译器只能看变量声明的类型。声明成 Shape 的变量，里面实际放的是圆，编译器不知道，它只会去找能接受 Shape 的那一个。执行得快，因为运行时什么都不用查；选得粗，因为不知道实际放的是什么。'),
      example: T('function report(x::Shape, y::Shape)\n  println(meet(x, y))    # 编译时只知道 (Shape, Shape)\nend\n\nreport(Circle(1), Circle(2))    # 实际是 (Circle, Circle)'), exampleLanguage: 'text' },
    { title: T('运行时看一个：单一分派'),
      body: T('面向对象的语言在运行时还会再选一次。a.add(b) 会找 a 实际所属的类，执行那个类里的 add，这就是第 46 个实验里的虚分派。原书指出，它其实相当于 add(a, b)，只是选的时候只看第一个参数，所以叫单一分派（Single dispatch）。b 实际是什么，照样不看：b 这一边仍然按声明的类型，在编译时用重载选好。'),
      example: T('x.meet(y)\n\nx 的实际类型    运行时才看\ny 的实际类型    不看，只看声明的类型'), exampleLanguage: 'text' },
    { title: T('运行时全都看：多重分派'),
      body: T('Julia 对所有参数一视同仁：取出每个实参的实际类型，逐个方法检查，每个参数都接受得了，这个方法就合适。这叫多重分派（Multiple dispatch）。两个图形相交、两个数相加，本来就不属于其中哪一个，写成几个并列的方法很自然。变量写的是什么类型不影响选择，写在参数上的类型只是用来挑方法的条件。'),
      example: T('调用 meet(Circle(1), Square(2))\n\n(1) meet(x::Shape,  y::Shape)     ✓ ✓   合适\n(2) meet(x::Circle, y::Shape)     ✓ ✓   合适\n(3) meet(x::Circle, y::Circle)    ✓ ✗   不合适'), exampleLanguage: 'text' },
    { title: T('几个都合适，取最具体的'),
      body: T('合适的常常不止一个，这时取最具体的方法（Most specific method）：和另一个方法逐个参数比，每个都不更宽，并且至少有一个更窄。所以方法写在前面还是后面没有关系。有时比不出来：一个的第一个参数更窄，另一个的第二个更窄。Julia 不会随便挑一个，而是报错，说这次调用有歧义。补上一个两边都窄的方法，就分得清了。'),
      example: T('(1) meet(x::Circle, y::Shape)\n(2) meet(x::Shape,  y::Circle)\n\nmeet(Circle(1), Circle(2))    # (1) 和 (2) 分不出，报错\n\n补上 meet(x::Circle, y::Circle) 就好了'), exampleLanguage: 'text' },
    { title: T('加新类型，也加新函数'),
      body: T('程序写好以后，想加一种新的数据，又想加一种新的运算，而且都不改旧代码，这个难题叫表达式问题（Expression problem）。面向对象的写法加新类很方便，要加新运算就得改每个类；原书举的例子是，新加了矩阵，却没有办法给整数类补上“整数乘矩阵”。多重分派里，方法不属于哪个类型，两样都可以在外面加：给 * 补一个方法就行。'),
      example: T('struct Vec\n  x::Float64\n  y::Float64\nend\n\nBase.:*(k::Real, v::Vec) = Vec(k * v.x, k * v.y)\n\n2 * Vec(1, 2)    # Vec(2.0, 4.0)，没有改动 Int64'), exampleLanguage: 'text' },
    { title: T('查过一次就记下来'),
      body: T('每次调用都把所有方法检查一遍，太慢了：Julia 1.13 的 + 有 155 个方法。同样的实参类型，结果总是一样，所以 Julia 把结果记在分派缓存（Dispatch cache）里，下次先查这里。第 63 个实验的内联缓存也是这个想法，记在每个调用处；Julia 则用一张大家共用的小表，按调用处算出四个位置，都没有再去查完整的记录。加了新方法，受影响的记录要作废。'),
      example: T('第 1 次 area(::Circle)    检查 2 个方法，记下 (1)\n第 2 次 area(::Square)    检查 2 个方法，记下 (2)\n第 3 次 area(::Circle)    直接用 (1)\n第 4 次 area(::Square)    直接用 (2)'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('原书在 Python 那一讲留下的问题'), body: T('a + b 如果归第一个操作数管，两边类型不同时怎么办？Python 的办法是给对方留一次机会：左边的 __add__ 说做不了，就去问右边的 __radd__。这仍然是一次看一个，两种新类型相加时，常常两边都不认识对方。用多重分派，(Matrix, Int64) 和 (Int64, Matrix) 是两个平等的方法，各写各的。') },
    { title: T('没有多重分派时怎样办'), body: T('可以连着做两次单一分派：先按 x 选，在选中的方法里再以 y 为第一个参数调用一次，这时 x 是什么已经写在方法名里了。这就是访问者模式的做法。“分两次选”这个预设就是这样写的，只看第一个实参的规则也能得到正确的结果，代价是每种组合都要多写一个函数。') },
    { title: T('方法选好了，还能更快'), body: T('如果编译器事先就知道实参的类型，连查缓存也不用，可以直接调用，甚至内联。Julia 会先推断类型，能定下来的调用在编译时就选好方法，这一页说的运行时分派只用在定不下来的地方。') },
    { title: T('怎样知道结果是对的'), body: T('写这一页时随机生成了 {#0} 段程序，类型的树、方法和调用都是随机的，交给 Julia 1.13.5 执行，输出和报错的种类都和本页的“取最具体的”相同；哪几对方法会有歧义，也和 Julia 自己的 Base.isambiguous 相同。整数、浮点数的运算和输出格式另用 {#1} 段随机算式对照过。', 3600, 3000) },
  ],
  misconception: T('“多重分派就是函数重载”不对。写法很像，差别在什么时候选、看什么类型选：重载在编译时看声明的类型，多重分派看实参的实际类型。另一个误解是“写在前面的方法优先”：在 Julia 里，先后顺序不影响选择，只有签名完全相同时，后写的会替换先写的。'),
  limit: T('方言是 Julia 的一小部分：有抽象类型、不可变的结构体、函数、if 和 while，没有数组、Union、带参数的类型、可变个数的参数和关键字参数；它们会让“更具体”的规则复杂得多。运算符只能给 + - * / 加方法，而且至少有一个参数是自己定义的类型。前两种规则只模仿选方法这一件事，不检查字段。最多 {#0} 个方法、{#1} 个类型，一次执行最多 {#2} 步。', 20, 12, 20_000),
  challenge: T('选“分不出更具体的”。最后一次调用会报错。补上一个什么样的方法，三次调用就都能执行？新方法写在最前面和写在最后面，结果有没有区别？'),
  answer: T('补上 meet(x::Circle, y::Circle) = "two circles"。它的两个参数都不比原来的两个方法宽，而且各有一个更窄，所以最具体。写在前面还是后面都一样，只要在调用之前；只有“取第一个合适的”那种规则会受顺序影响，写在最后面时，它仍然选 (1)。'),
  quiz: { question: T('有两个方法 f(x::Real, y::Int64) 和 f(x::Int64, y::Real)。在 Julia 里调用 f(1, 2) 会怎样？'),
    options: [T('报错：两个方法都合适，分不出哪个更具体'), T('执行先写的那一个'), T('执行第一个参数更窄的那一个')], correct: 0,
    explain: T('1 和 2 都是 Int64，两个方法都合适。第一个方法的第二个参数更窄，第二个方法的第一个参数更窄，谁也不比谁更具体。Julia 对所有参数一视同仁，也不看书写的顺序，所以报错。再写一个 f(x::Int64, y::Int64) 就能解决。') },
};

const shapes = 'abstract type Shape end\n\nstruct Circle <: Shape\n  r\nend\n\nstruct Square <: Shape\n  a\nend\n';
export const dispatchPresets = [
  { id: 'jd-foo', label: T('原书的 foo'),
    code: 'foo(x::Int64, y::Int64) = x + y\nfoo(x, y) = x - y\n\nprintln(foo(2, 3))\nprintln(foo(2.0, 3))',
    prediction: T('第二次调用为什么得到 -1.0？第一次调用时，第二个方法合适吗？') },
  { id: 'jd-meet', label: T('声明的类型不够用'),
    code: `${shapes}\nmeet(x::Shape, y::Shape) = "any two shapes"\nmeet(x::Circle, y::Shape) = "a circle and a shape"\nmeet(x::Circle, y::Circle) = "two circles"\n\nfunction report(x::Shape, y::Shape)\n  println(meet(x, y))\nend\n\nreport(Circle(1), Circle(2))\nreport(Circle(1), Square(2))\nreport(Square(1), Circle(2))`,
    prediction: T('report 里只知道 x 和 y 是 Shape。五种规则各输出什么？') },
  { id: 'jd-tie', label: T('分不出更具体的'),
    code: `${shapes}\nmeet(x::Circle, y::Shape) = "circle first"\nmeet(x::Shape, y::Circle) = "circle second"\n\nprintln(meet(Circle(1), Square(2)))\nprintln(meet(Square(1), Circle(2)))\nprintln(meet(Circle(1), Circle(2)))`,
    prediction: T('前两次调用都没有问题，第三次呢？') },
  { id: 'jd-vec', label: T('给运算符加方法'),
    code: 'struct Vec\n  x::Float64\n  y::Float64\nend\n\nBase.:+(a::Vec, b::Vec) = Vec(a.x + b.x, a.y + b.y)\nBase.:*(k::Real, v::Vec) = Vec(k * v.x, k * v.y)\nBase.:*(v::Vec, k::Real) = k * v\n\nprintln(Vec(1, 2) + Vec(3, 4))\nprintln(2 * Vec(1.5, 2))\nprintln(Vec(1, 2) * 10)',
    prediction: T('2 * Vec(1.5, 2) 的第一个操作数是内置的整数。没有改动整数类型，它怎么也能算？') },
  { id: 'jd-order', label: T('方法的先后顺序'),
    code: 'kind(x) = "anything"\nkind(x::Real) = "a real number"\nkind(x::Integer) = "a whole number"\n\nprintln(kind(3))\nprintln(kind(2.5))\nprintln(kind("three"))',
    prediction: T('最宽的方法写在最前面。哪一种规则会因此出错？') },
  { id: 'jd-later', label: T('程序执行中加方法'),
    code: 'width(x) = "unknown"\nprintln(width(3))\n\nwidth(x::Int64) = "8 bytes"\nprintln(width(3))\n\nwidth(x::Int64) = "64 bits"\nprintln(width(3))',
    prediction: T('同一个调用写了三次，三次的结果一样吗？记住的结果什么时候要作废？') },
  { id: 'jd-twice', label: T('分两次选'),
    code: `${shapes}\nmeet(x::Shape, y::Shape) = "?"\nmeet(x::Circle, y::Shape) = with_circle(y)\nmeet(x::Square, y::Shape) = with_square(y)\n\nwith_circle(y::Shape) = "?"\nwith_circle(y::Circle) = "circle, circle"\nwith_circle(y::Square) = "circle, square"\n\nwith_square(y::Shape) = "?"\nwith_square(y::Circle) = "square, circle"\nwith_square(y::Square) = "square, square"\n\nfunction report(x::Shape, y::Shape)\n  println(meet(x, y))\nend\n\nreport(Circle(1), Square(2))\nreport(Square(1), Circle(2))`,
    prediction: T('只看第一个实参的规则，这一次为什么也对了？') },
  { id: 'jd-loop', label: T('循环里反复调用'),
    code: `${shapes}\narea(s::Circle) = 3 * s.r * s.r\narea(s::Square) = s.a * s.a\n\nfunction total(n)\n  sum = 0\n  i = 1\n  while i <= n\n    sum = sum + area(i % 2 == 0 ? Circle(i) : Square(i))\n    i = i + 1\n  end\n  sum\nend\n\nprintln(total(30))`,
    prediction: T('area 调用了 30 次，记住结果的一种要逐个检查几次方法？') },
];
