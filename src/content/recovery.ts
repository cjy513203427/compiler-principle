import type { Lesson } from './lessons';
import { T } from '../i18n';

export const BISON_ERROR_RECOVERY_REFERENCE = 'https://github.com/akimd/bison/blob/master/doc/bison.texi';
export const BISON_YACC_SKELETON_REFERENCE = 'https://github.com/akimd/bison/blob/master/data/skeletons/yacc.c';
export const ANTLR_ERROR_STRATEGY_REFERENCE =
  'https://github.com/antlr/antlr4/blob/dev/runtime/Java/src/org/antlr/v4/runtime/DefaultErrorStrategy.java';

export const recoveryLesson: Lesson = {
  id: 'recovery', number: '54', title: T('语法错误恢复'), english: 'Syntax error recovery',
  question: T('解析器碰到第一个错误以后，怎样接着检查后面的输入？'),
  intro: T('实验 11 和 12 的解析器碰到第一个错误就停下，后面的输入一眼都不看。编译器要一次报出尽量多的真错误，就得在报错以后想办法接着解析。这一页用同一套文法和同一段输入比较五种做法：首错即停；LL(1) 的恐慌模式，按 FOLLOW 集合跳过 Token；先试着删掉或补上一个 Token、再按栈里还要认的东西同步；LR 里 yacc 和 Bison 用的 error 记号；还有一个故意做错、把恢复时碰到的错误也全报出来的版本。每种做法都真的解析一遍，对照报了几条错、跳过和补上了哪些 Token。'),
  chapter: '03', minutes: 30, icon: '⚠', color: 'purple',
  walkthrough: [
    { title: T('只报第一处错误不够用'),
      body: T('实验 11 的表驱动解析碰到查不到的格子就停下。“首错即停 · 两处错误”里，a = 1 + ; 少了一个运算数，print ( a * 2 ; 少了右括号；解析在第 5 个 Token ; 停下，后面 10 个 Token 都没有检查，第二处错误要改完第一处、重新编译才看得到。Bison 的手册说，碰到语法错误就结束程序通常不能接受，编译器应当恢复到足以把后面的输入也解析一遍、检查其中的错误。报错以后想办法接着解析，叫错误恢复（Error recovery）。'),
      example: T('a = 1 + ; print ( a * 2 ; b = 3 ;\n        ↑ 首错即停：term 不能以 ; 开始，停下\n                        ↑ 第二处错误：没检查到'), exampleLanguage: 'text' },
    { title: T('恐慌模式：跳过 Token，直到能同步'),
      body: T('最简单的办法是恐慌模式（Panic mode）：栈顶的非终结符 A 在表里查不到下一个 Token a 时，如果 a 属于 FOLLOW(A)，就把 A 弹掉，当作它什么也没认出，让后面的规则接着用 a；否则把 a 跳过去，再看下一个。用来判断“可以停下来接着解析了”的这组 Token 叫同步集合（Synchronizing set），这里取 FOLLOW(A)。输入结束的 $ 不能跳过，碰到它就一直弹。“两处错误”里，term 碰到 ;，; 在 FOLLOW(term) 里，弹掉 term，; 正好让 stmt 认完这一句。'),
      example: T('栈顶 term，下一个 ;   表里没有 → ; ∈ FOLLOW(term)：弹出 term\n栈顶 expr\'，下一个 ;  查表：expr\' → ε\n栈顶 ;，下一个 ;     匹配成功，恢复结束'), exampleLanguage: 'text' },
    { title: T('栈顶是终结符：当作补上了它'),
      body: T('栈顶是终结符 t、下一个 Token 却不是 t 时，恐慌模式直接把 t 弹掉，相当于假设输入里漏了一个 t。“两处错误”的第二处，栈顶是 )，读到的是 ;：弹掉 )，; 接着和栈里的 ; 匹配。这样不跳过任何 Token，后面的 b = 3 ; 照常检查。恐慌模式的动作永远是“跳过一个 Token”或“弹出一个栈符号”，每一步都离结束更近，所以一定能走到输入结束。'),
      example: T('栈顶 )，下一个 ;   这里应该是 )：弹出 )，当作补上了它\n栈顶 ;，下一个 ;   匹配成功'), exampleLanguage: 'text' },
    { title: T('压住连锁报错'),
      body: T('恢复的过程本身也会碰到“查不到”的格子：弹掉一个符号以后，新的栈顶可能还是接不上当前的 Token。这些错误是恢复时自己弄出来的，不是输入里新的错误，叫连锁错误（Cascading errors）。“全局 FOLLOW 引出连锁错误”里，) 属于 FOLLOW(term)，是因为别处有 ( expr )；这一句根本没有左括号，弹掉 term 以后谁也用不上 )，于是又碰到 3 处错误。ANTLR 的默认策略进入恢复以后不再报错，等到有 Token 成功匹配才重新报；Bison 要等连着移进 3 个 Token。恐慌模式只报 1 条；故意做错的那一版动作完全一样，却把这 4 条全报了出来。'),
      example: T('a = 1 + ) ; b = 2 ;\n恐慌模式：弹出 term；弹出 ;，当作补上了它；跳过 )；跳过 ;\n          报 1 条，恢复中又碰到 3 处，不报\n不压连锁报错：同样的动作，报 4 条'), exampleLanguage: 'text' },
    { title: T('只删或只补一个 Token'),
      body: T('很多错误只是多了或少了一个 Token。ANTLR 的默认策略先试两种小修补：下一个 Token 不对、再下一个却正是要的，就删掉多余的这个；当前的 Token 正好能接在要的终结符后面，就当作补上了它。两样都不行，才跳过 Token，直到碰到栈里还要认的某个符号能开头的 Token，再把栈弹到那里。这组 Token 比 FOLLOW(A) 更贴近当前的上下文。“漏了分号”里，恐慌模式把 b = 2 整句跳过；先试修补的一版补上分号，b = 2 照常检查。“全局 FOLLOW 引出连锁错误”里，栈里没有等着的 )，这一版直接跳过它。'),
      example: T('a = 1 b = 2 ; print a ;\n恐慌模式：跳过 b、=、2（这一句没检查）\n增删一个 Token：弹出 term\'、expr\'，补上 ;，从 b 接着解析'), exampleLanguage: 'text' },
    { title: T('LR 的 error 记号'),
      body: T('LR 解析的栈里是状态，不好说“弹掉哪个非终结符”。yacc 和 Bison 让写文法的人决定在哪里恢复：写一条带 error 的产生式，比如 stmt -> error ;。出错以后，解析器一个个弹出状态，直到某个状态能移进 error；移进 error 以后，当前 Token 还接不上就丢掉，再读下一个，直到能接上为止。“两处错误”里，状态 18、9、7、3 一个个弹掉，回到状态 0，它能移进 error；读到的 ; 正好能接在 error 后面，按 stmt -> error ; 规约成一个 stmt。出错以后要连着移进 3 个 Token，新的错误才会再报。'),
      example: T('stmt -> Id = expr ; | print expr ; | error ;\n出错：弹出状态 18（+）、9（term）、7（=）、3（Id）\n回到状态 0：移进 error，转到状态 5\n; 能接在 error 后面：移进，规约 stmt -> error ;'), exampleLanguage: 'text' },
    { title: T('第一处错误在哪里，各版本都一样'),
      body: T('五个版本报出的第一条错误总在同一个 Token 上。LL(1) 和 LR 都是一读到“前面这些 Token 已经不可能是任何合法输入的开头”的那个 Token 就发现错误，不会多读，这叫可行前缀性质（Viable-prefix property）。SLR(1) 和 LALR(1) 的表在发现错误以前可能多做几次规约，但不会移进出错的那个 Token。各种恢复办法的差别都在第一处错误之后：跳过了哪些 Token、补上了什么、后面还报了几条。Bison 的手册说，错误恢复的策略都是猜，猜错了，一处错误往往引出另一处。'),
      example: T('首错即停、恐慌模式、增删一个 Token、error 记号、不压连锁报错\n第一条报错：都在第 5 个 Token ;'), exampleLanguage: 'text' },
  ],
  note: [
    { title: T('error 产生式写在哪里'), body: T('Bison 的手册举了两种常见的写法：stmt -> error ; 出错时一直丢到下一个分号；primary -> ( error ) 恢复到和已经读过的左括号配对的右括号，否则那个右括号会显得多余，又引出一条假错误。“括号里出错”里加了 factor -> ( error )，error 记号那一版只丢掉括号里的 2 和 3，括号后面的 * 4 照常解析；只有 stmt -> error ; 时，要一直丢到分号。') },
    { title: T('ANTLR 怎样决定同步到哪里'), body: T('ANTLR 的 DefaultErrorStrategy 在每次调用规则时记下“这次调用之后能跟什么”，出错时把调用链上每一层的这组 Token 合起来，跳到其中任何一个为止，再一层层退出规则。它的注释用文法 a : [ b ] | ( b ) 和 b : c ^ INT 举例：输入 [ ] 时，如果只看最里面的 c 后面能跟的 ^，会一直跳到输入结束；三层合起来是 { ], ^ }，] 就在里面，一个 Token 也不用跳。为了不在同一个位置反复出错，它还有一条保底：同一个 Token、同一个状态第二次出错，至少吃掉一个 Token。本页用栈里每个符号能开头的 Token 合起来，近似这组 Token。') },
    { title: T('Bison 还有 yyerrok 和 yyclearin'), body: T('Bison 让 error 产生式的动作代码调整恢复：yyerrok 让报错立刻恢复，不再等 3 个 Token；yyclearin 丢掉出错时的那个向前看 Token。yacc.c 的骨架里，yyerrstatus 出错时设成 3，每移进一个真的 Token 减 1，减到 0 才重新报错；刚移进 error 又碰到错误时，丢掉当前 Token，输入已经结束就放弃。本页的文法没有动作代码，只照默认的规则做。') },
    { title: T('报的错少，不一定更好'), body: T('“漏了分号”里，恐慌模式和增删一个 Token 都只报 1 条；把 b = 2 改成 b = = 2，恐慌模式仍报 1 条，因为它把 b = = 2 整句跳过了，第二处错误藏在跳过的 Token 里；增删一个 Token 补上分号以后接着检查，报出 2 条，正好是两处真错误。修补也会猜错：“没有 error 产生式”里，增删一个 Token 那一版看到 ; 后面的 b 能当 term，就把 ; 删了，结果 b = 2 的 = 又接不上，多报一条；恐慌模式弹掉 term，只报 1 条。') },
  ],
  misconception: T('“错误恢复能把程序改对”不对：恢复只是为了接着检查后面的输入，补上和跳过的 Token 都是猜的，恢复以后的结果不能当作正确的程序。另一个误解是“报的错越少越好”：恐慌模式跳过的 Token 里可能藏着另一处真错误，少报不等于更准。还有人以为换一种恢复办法，第一条报错的位置也会变：LL(1) 和 LR 都在读到第一个接不上的 Token 时发现错误，各版本的第一条报错一定相同。'),
  limit: T('文法写法同实验 11：纯 BNF 产生式，最多 16 个非终结符、40 个候选，输入最多 60 个 Token。error 是保留的终结符，只能写在产生式右边，输入里不能出现。LL(1) 的四个版本用去掉 error 产生式以后的文法，必须是 LL(1)；error 记号那一版用实验 12 的 SLR(1) 表，必须没有冲突。Bison 用 LALR(1) 表和默认规约，发现错误时所在的状态可能不同，但出错的 Token 相同。没有动作代码，也就没有 yyerrok 和 yyclearin，也不做 Bison 的 LAC。删掉一个 Token 只在刚发现错误时试。按栈同步时用栈里每个符号能开头的 Token 合起来；补上一个终结符的条件也一样，读到的 Token 能被它下面的某个符号用上就行，不只看紧跟着的那一个。ANTLR 按调用链一层层算，还有“同一位置出错两次至少吃掉一个 Token”的保底；本页每一步不是跳过一个 Token 就是弹出一个栈符号，用不着它。恢复时不建语法树。每个版本最多走 2000 步。'),
  challenge: T('选“漏了分号”，比较恐慌模式和增删一个 Token：哪一版检查了 b = 2？再把 b = 2 改成 b = = 2，两版各报几条？'),
  answer: T('恐慌模式在 term\' 上碰到 b，b 不在 FOLLOW(term\') 里，于是跳过 b、=、2，直到 ; 才同步，b = 2 这一句没有检查。增删一个 Token 那一版发现 b 能开头下一句（它在栈里 stmts 能开头的 Token 里），于是弹出 term\'、expr\'，补上 ;，从 b 接着解析。改成 b = = 2 以后，恐慌模式还是把整句跳过，只报 1 条；另一版补上分号后又发现多了一个 =，删掉它，报 2 条，正好是两处真错误。'),
  quiz: { question: T('恐慌模式里，栈顶 term 碰到 ; 时把 term 弹掉，而不是跳过 ;。为什么？'),
    options: [T('; 在 FOLLOW(term) 里，弹掉 term 以后后面的规则还要用它'), T('; 是终结符，终结符不能跳过'), T('跳过 ; 会让解析停下')], correct: 0,
    explain: T('同步集合取 FOLLOW(term)：; 能跟在 term 后面，说明 term 该结束了，弹掉它，让 expr\' 和 stmt 接着用 ;。如果跳过 ;，这一句的结尾也丢了，下一句开头还会接着出错。') },
};

export const recoveryPresets = [
  { id: 'rec-intro', label: T('首错即停 · 两处错误'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ; | error ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | Id | Num\n%%\na = 1 + ; print ( a * 2 ; b = 3 ;",
    prediction: T('首错即停报几条？恢复以后，能不能接着找到少了的右括号？') },
  { id: 'rec-follow', label: T('全局 FOLLOW 引出连锁错误'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ; | error ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | Id | Num\n%%\na = 1 + ) ; b = 2 ;",
    prediction: T(') 在 FOLLOW(term) 里，恐慌模式会弹掉 term 接着用 )。这样能接上吗？恢复期间还会碰到几处错误？') },
  { id: 'rec-semicolon', label: T('漏了分号 · 补上还是跳过'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ; | error ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | Id | Num\n%%\na = 1 b = 2 ; print a ;",
    prediction: T('a = 1 后面少了分号。哪一版会检查 b = 2，哪一版会把它跳过？') },
  { id: 'rec-paren', label: T('括号里出错 · ( error ) 接住'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ; | error ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | ( error ) | Id | Num\n%%\nprint ( 1 2 3 ) * 4 ; a = 5 ;",
    prediction: T('文法里多了 factor -> ( error )。error 记号那一版会丢到哪里为止？括号后面的 * 4 还解析吗？') },
  { id: 'rec-cascade', label: T('三个 Token 的规则 · 紧跟着的错误'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ; | error ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | Id | Num\n%%\na = = 1 ; + 2 ; b = 3 ;",
    prediction: T('本来想写 a = 1 + 2 ;，多了一个 =，又多了一个 ;。error 记号那一版恢复以后，+ 2 ; 的错误还报不报？') },
  { id: 'rec-noerror', label: T('没有 error 产生式 · LR 只能放弃'),
    code: "stmts -> stmt stmts | ε\nstmt -> Id = expr ; | print expr ;\nexpr -> term expr'\nexpr' -> + term expr' | ε\nterm -> factor term'\nterm' -> * factor term' | ε\nfactor -> ( expr ) | Id | Num\n%%\na = 1 + ; b = 2 ;",
    prediction: T('文法里没有 error 产生式。LR 弹出状态时找不到能移进 error 的状态，会怎样？LL(1) 的几个版本呢？') },
];
