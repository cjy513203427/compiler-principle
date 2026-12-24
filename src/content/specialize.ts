import type { Lesson } from './lessons';
import { T } from '../i18n';

export const JULIA_INFERENCE_REFERENCE = 'https://docs.julialang.org/en/v1/devdocs/inference/';
export const JULIA_PERFORMANCE_REFERENCE = 'https://docs.julialang.org/en/v1/manual/performance-tips/';
export const JULIA_INFERENCE_SOURCE = 'https://github.com/JuliaLang/julia/blob/v1.13.5/Compiler/src/abstractinterpretation.jl';
export const JULIA_INLINING_SOURCE = 'https://github.com/JuliaLang/julia/blob/v1.13.5/Compiler/src/ssair/inlining.jl';

export const specializeLesson: Lesson = {
  id: 'specialize', number: '67', title: T('方法特化'), english: 'Method specialization',
  question: T('函数里一个类型也没写，Julia 照样能生成只算整数或者只算浮点数的机器码。这些类型是从哪里来的？'),
  intro: T('原书说，Julia 真正的突破，是给每一组参数类型各编译一份代码。这一页把同一段程序用五种做法执行：逐句解释、每个函数只留一份代码、每组类型一份但推断得太草率、推断到不再变化、再加上内联。每一步都能看到变量的类型怎样算出来，每一行最后编译成什么。推断的结果和真正的 Julia 一致。'),
  chapter: '23', minutes: 35, icon: '∷', color: 'purple',
  walkthrough: [
    { title: T('一份源代码，几份机器码'),
      body: T('CPU 里没有“加法”这一条指令，只有整数加法和浮点数加法，用的寄存器也不同。foo(x, y) 没有写类型，可是每次调用时，实参是什么类型一看便知。Julia 就等到这时才编译：第一次用两个整数调用，编译一份专门算整数的；第一次用两个浮点数调用，再编译一份。以后同样的类型直接用现成的。这叫方法特化（Method specialization）。第 59 个实验的单态化也是一种类型一份代码，不过那里的类型在编译时就写明了。'),
      example: T('function foo(x, y)\n  x + y\nend\n\nfoo(2, 3)        # 编译 foo(::Int64, ::Int64)\nfoo(2.1, 3.2)    # 编译 foo(::Float64, ::Float64)\nfoo(2, 3.2)      # 编译 foo(::Int64, ::Float64)\nfoo(4, 5)        # 第一份就能用'), exampleLanguage: 'text' },
    { title: T('先拆成跳转'),
      body: T('只知道参数的类型还不够，函数里的每个变量、每个中间结果都要知道。为了一步一步地算，先做一次代码降低：复杂的式子拆成一行一个操作，每行的结果编上号，if 和 while 变成在基本块之间跳转。在 Julia 里写 @code_lowered foo(2, 3) 就能看到这个样子。它和实参的类型无关，所以一个方法只要降低一次。'),
      example: 's = 0                #1  %1  s = 0\ni = 1                    %2  i = 1\n                         goto #2\nwhile i <= n         #2  %3  i <= n\n                         %3 ? goto #3 : goto #4\n  s = s + x          #3  %4  s = s + x\n  i = i + 1              %5  i = i + 1\nend                      goto #2\ns                    #4  return s', exampleLanguage: 'text' },
    { title: T('拿类型当作值来执行'),
      body: T('类型推断就是把函数“执行”一遍，只是手里拿的不是值，而是类型：Int64 加 Int64 得到 Int64，Int64 加 Float64 得到 Float64。这样的执行叫抽象解释（Abstract interpretation）。碰到 if，不知道条件是真是假，就两边都看。要是条件本身由类型决定，例如 x isa Int64，在这一份代码里答案是固定的，只看一边就行，另一边连代码也不用生成。'),
      example: T('half(::Int64)\n\n#1  %1  x isa Int64      一定是 true，只去 #2\n#2  %2  div(x, 2)        Int64\n#3  %3  x / 2.0          走不到'), exampleLanguage: 'text' },
    { title: T('两条路会合，循环再看一遍'),
      body: T('两条路走到同一块时，变量可能有两种类型，这时记成联合类型（Union type），例如 Union{Float64, Int64}。循环尤其要当心：第一次看到循环开头，s 是 Int64；看完循环体，s 变成了 Float64，又回到开头。所以开头要按两种都可能再看一遍，直到什么都不再变化，也就是到了不动点。偷懒只看一遍，就会以为 s 一直是整数，把浮点数的 64 个二进制位当整数读，得到一个很大的错数。'),
      example: T('total(2.5, 3) 里 s 在 #2 开头的类型\n\n第 1 次    Int64\n第 2 次    Union{Float64, Int64}    #3 里 s 变成了 Float64\n第 3 次    不用看了，没有变化'), exampleLanguage: 'text' },
    { title: T('类型定了，就剩内建函数'),
      body: T('+ 在 Julia 里是一个普通的函数，有一百多个方法。类型一旦定下来，选哪个方法也就定了，可以一直展开到最底层的内建函数（Intrinsic function）。原书把它和内置函数分得很清楚：内置函数可以有很多方法，按类型分派；内建函数只认一种类型，几乎就是一条机器指令，由它生成 LLVM 的代码。整数加浮点数时，先用 sitofp 把整数变成浮点数，再用 add_float 相加。'),
      example: 'foo(::Int64, ::Int64)        add_int\nfoo(::Float64, ::Float64)    add_float\nfoo(::Int64, ::Float64)      sitofp → add_float', exampleLanguage: 'text' },
    { title: T('定不下来的，留到运行时'),
      body: T('有时推断不出唯一的类型。只有几种可能时，编译器给每种可能各写一段代码，运行时看一眼类型，跳到对应的那段，这叫联合拆分（Union splitting）。如果只知道是 Any，就没有办法了：值通常要连同它的类型一起放在堆里，每次运算都要在运行时查方法，也就是做一次多重分派。最常见的原因是结构体的字段没有写类型。'),
      example: T('struct Loose         struct Tight\n  value                value::Float64\nend                  end\n\nb.value + b.value    b.value + b.value\nAny，运行时查方法    Float64，add_float'), exampleLanguage: 'text' },
    { title: T('写出类型稳定的函数'),
      body: T('只看实参的类型，就能说出返回值是哪一种具体类型，这样的函数是类型稳定的（Type stability）。它的好处会传下去：调用它的函数也知道自己拿到的是什么。x < 0 ? 0 : sqrt(x) 就不稳定，返回整数还是浮点数，要看 x 的值；把 0 改成 0.0，两边都是浮点数，问题就没有了。Julia 的手册把这一条列在提高性能的办法里，@code_warntype 会把不稳定的地方标成红色。'),
      example: T('root(x) = x < 0 ? 0 : sqrt(x)      Union{Float64, Int64}\nsafe(x) = x < 0 ? 0.0 : sqrt(x)    Float64\n\nroot(x) * 2.0    看一眼类型，两段代码\nsafe(x) * 2.0    mul_float'), exampleLanguage: 'text' },
    { title: T('知道调用谁，就能内联'),
      body: T('原书说，Julia 的中间代码有两个用处，一个是类型推断，另一个是内联。两件事是连着的：先知道实参的类型，才知道调用的是哪个方法，才能把它的函数体抄过来。小函数因此没有代价，尽管放心地写。每组类型一份代码也有代价：份数多了，编译的时间和占的内存都会增加，第一次调用总要等一等。这就引出原书的思考题：为什么 JavaScript 引擎一般只留一份？'),
      example: T('square(x) = x * x\nnorm2(x, y) = square(x) + square(y)\n\nsum_norms(5) 执行的调用\n不内联    16 次\n内联      1 次'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('为什么 JavaScript 引擎一般只留一份'), body: T('网页要尽快打开，代码大多只执行几次，多编译一份就多等一会儿、多占一份内存。JavaScript 对象的“类型”是隐藏类，种类没有上限，按每种组合各编译一份会越来越多。所以引擎先解释执行，用类型反馈记下见过的情况，只编译一份照顾这些情况的代码，猜错了再退回去。Julia 的程序往往是算很久的科学计算，多花一点编译时间换来更快的循环，很划算。') },
    { title: T('先选方法，再选哪一份'), body: T('第 66 个实验选的是方法，也就是哪一份源代码；这一页选的是同一个方法编译出来的哪一份机器码。两件事都只看实参的类型，所以 Julia 一次查完：分派缓存里记的就是编译好的那一份。') },
    { title: T('要是推断停不下来'), body: T('类型的组合有限，变量的类型只会越来越宽，所以循环总会稳定。递归也用同样的办法：第一遍先当作没有结果，得到一个返回类型后再来一遍，直到不变。真正的 Julia 还有嵌套的类型，可以无限地套下去，它的办法是超过一定的深度就放宽成更一般的类型，宁可粗一点，也要停下来。') },
    { title: T('怎样知道结果是对的'), body: T('写这一页时随机生成了 {#0} 段程序，对每个真的执行到的函数和实参类型，都让 Julia 1.13.5 用 code_typed 推断一遍，一共 {#1} 次。返回值的类型和每个变量的类型都和本页相同。程序的输出也相同，只有 {#2} 段超过了本页的步数上限，没有比完。', 1200, 5394, 3) },
  ],
  misconception: T('“给参数写上类型，Julia 就会跑得更快”不对。参数的类型只用来选方法；不写类型，Julia 一样会按实参的类型编译出专门的代码。真正有用的是给结构体的字段写上具体的类型，还有让变量从头到尾只有一种类型。'),
  limit: T('方言和第 66 个实验相同，是 Julia 的一小部分。推断只做到变量的类型和常量：不把常量实参单独推断，不记住刚建好的结构体里各个字段是什么，真正的 Julia 会。Julia 优化时会把变量换成 SSA 的编号和 φ，这里保留变量名，方便对照源程序。编译成的代码只写到内建函数，没有接着做 LLVM 的优化，所以指令条数只用来互相比较，不代表时间。“只留一份代码”仅仅模仿 JavaScript 引擎的这一条策略，不相信调用的返回值，也没有解释和编译之间的切换。“推断太草率”是故意做错的。最多 {#0} 个方法，一次执行最多 {#1} 步。', 20, 20_000),
  challenge: T('选“字段写不写类型”，把 Loose 的字段改成 value::Real。twice(Loose(1.5)) 还要在运行时查方法吗？再改成 value::Float64 呢？'),
  answer: T('改成 Real 没有用。Real 是抽象类型，里面还是既可能是整数，也可能是浮点数，结果仍然是 Any，照样要在运行时查。改成 Float64 就好了：类型只有一种，两次读字段和一次相加都定了下来，和 Tight 编译出的代码一样。要写具体的类型，写抽象的没有帮助。'),
  quiz: { question: T('foo(x, y) = x + y 没有写类型。依次调用 foo(2, 3)、foo(2.1, 3.2)、foo(2, 3.2) 和 foo(4, 5)，Julia 一共编译几份 foo？'),
    options: [T('3 份，foo(4, 5) 用第一份'), T('4 份，每次调用一份'), T('1 份，运行时再看类型')], correct: 0,
    explain: T('一种实参类型的组合编译一份：两个整数、两个浮点数、一个整数和一个浮点数，一共 3 份。foo(4, 5) 和 foo(2, 3) 的类型相同，直接用编译好的那份，值不同没有关系。') },
};

const total = (start: string) => `function total(x, n)\n  s = ${start}\n  i = 1\n  while i <= n\n    s = s + x\n    i = i + 1\n  end\n  s\nend\n\nprintln(total(2, 3))\nprintln(total(2.5, 3))`;
export const specializePresets = [
  { id: 'sp-foo', label: T('原书的 foo'),
    code: 'function foo(x, y)\n  x + y\nend\n\nprintln(foo(2, 3))\nprintln(foo(2.1, 3.2))\nprintln(foo(2, 3.2))\nprintln(foo(4, 5))',
    prediction: T('四次调用，要编译几份代码？每一份里的加法是同一条指令吗？') },
  { id: 'sp-total', label: T('变量换了类型'), code: total('0'),
    prediction: T('s 从整数 0 开始，后来加上 2.5。编译时能说出 s 的类型吗？') },
  { id: 'sp-stable', label: T('从头到尾一种类型'), code: total('0 * x'),
    prediction: T('只改了 s 的初值，运行时看类型的次数会变成多少？') },
  { id: 'sp-isa', label: T('先问类型再算'),
    code: 'function half(x)\n  if x isa Int64\n    div(x, 2)\n  else\n    x / 2.0\n  end\nend\n\nfunction report(a, b)\n  println(half(a), " ", half(b))\nend\n\nreport(7, 7.0)',
    prediction: T('half 有两个分支，返回的类型不同。编译出来的每一份还有两个分支吗？') },
  { id: 'sp-field', label: T('字段写不写类型'),
    code: 'struct Loose\n  value\nend\n\nstruct Tight\n  value::Float64\nend\n\ntwice(b) = b.value + b.value\n\nprintln(twice(Loose(1.5)))\nprintln(twice(Tight(1.5)))',
    prediction: T('两个结构体里存的都是 1.5。哪一次相加要在运行时查方法？') },
  { id: 'sp-root', label: T('两个分支类型不同'),
    code: 'root(x) = x < 0 ? 0 : sqrt(x)\nsafe(x) = x < 0 ? 0.0 : sqrt(x)\n\nuse(x) = root(x) * 2.0\nbetter(x) = safe(x) * 2.0\n\nprintln(use(9.0))\nprintln(better(9.0))',
    prediction: T('0 和 0.0 只差一个小数点。对调用它们的函数有什么影响？') },
  { id: 'sp-countdown', label: T('原书的 countdown'),
    code: 'function countdown(n)\n  if n <= 0\n    println("end")\n  else\n    println(n)\n    countdown(n - 1)\n  end\nend\n\ncountdown(3)',
    prediction: T('推断到 countdown(n - 1) 时，它自己的返回类型还不知道。怎么办？（原书用 print 印在一行里，这里一行一个数。）') },
  { id: 'sp-inline', label: T('小函数套小函数'),
    code: 'square(x) = x * x\nnorm2(x, y) = square(x) + square(y)\n\nfunction sum_norms(n)\n  s = 0\n  i = 1\n  while i <= n\n    s = s + norm2(i, i + 1)\n    i = i + 1\n  end\n  s\nend\n\nprintln(sum_norms(5))',
    prediction: T('一共要执行多少次调用？内联以后还剩几次？') },
];
