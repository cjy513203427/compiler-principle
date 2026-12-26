import { describe, expect, it } from 'vitest';
import { linkingPresets } from '../content/linking';
import { assemble } from './asmencode';
import { parseAssembly } from './asmlang';
import { link } from './asmlink';
import { runLinked, type AsmRun } from './asmrun';
import { analyzeLinking, codeOf, functionAt, given, hex, LK_LIMITS, objectAt, objectName, stackAt, type LkAnalysis } from './linking';

const analysis = (source: string): LkAnalysis => { const result = analyzeLinking(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeLinking(source); if (result.ok) throw new Error('no issue'); return result.issue; };
const preset = (id: string) => linkingPresets.find((item) => item.id === id)!.code;
const plain = (bytes: ArrayLike<number>) => Array.from(bytes, (one) => one.toString(16).padStart(2, '0')).join('');
const text = (run: AsmRun) => new TextDecoder().decode(run.output);
const how = ({ end }: AsmRun) => (end.kind === 'exit' ? `exit ${end.code}` : end.kind === 'signal' ? end.signal : end.kind);
const linkAll = (source: string) => link(parseAssembly(source).files.map(assemble));
const bytesOf = (source: string) => plain(assemble(parseAssembly(source).files[0]!).sections.get('.text')!.bytes);
const start = (code: string, rest = '') => `.globl _start\n_start:\n${code}\nmov %eax, %edi\nmov $60, %eax\nsyscall\n${rest}`;

/** Instructions with the bytes that GNU as 2.42 gives. */
const INSTRUCTIONS: [source: string, bytes: string][] = [
  ['addb $-128, (%rsi)', '800680'],
  ['addb $-128, 4096(,%r13,2)', '4280046d0010000080'],
  ['addb $1, -0x80000000(%rax,%rsi,4)', '8084b00000008001'],
  ['addl (%r9,%r12,1), %ebp', '43032c21'],
  ['addl 128(%r10), %ebx', '41039a80000000'],
  ['addq $-129, -128(%rdx)', '488142807fffffff'],
  ['addq $0, -0x80000000(%rax)', '4883800000008000'],
  ['addq $0x7fffffff, -129(%r12,%r10,8)', '4b8184d47fffffffffffff7f'],
  ['addq $5, (%rax)', '48830005'],
  ['addq (%r11), %rdx', '490313'],
  ['andb $-1, %dl', '80e2ff'],
  ['andb $-128, 127(%r9)', '4180617f80'],
  ['andl $0, 128(%rdx,%rdx,2)', '83a4528000000000'],
  ['andl %ebp, -128(%rcx)', '216980'],
  ['andl (%r8), %r10d', '452310'],
  ['andq $1000, 128(%rdx)', '4881a280000000e8030000'],
  ['andq $5, 0(%r12)', '4983242405'],
  ['call *%r13', '41ffd5'],
  ['cltd', '99'],
  ['cltq', '4898'],
  ['cmpb $127, %r9b', '4180f97f'],
  ['cmpb $255, 0(%rsi)', '803eff'],
  ['cmpb %bpl, -128(%r11,%r11,8)', '43386cdb80'],
  ['cmpb %r14b, 4096(%r8)', '4538b000100000'],
  ['cmpb (%rsi), %r15b', '443a3e'],
  ['cmpl $0x12345678, 0(%rbp)', '817d0078563412'],
  ['cmpl %eax, (%r15,%rax,2)', '41390447'],
  ['cmpl %r12d, 16(,%r15,8)', '463924fd10000000'],
  ['cmpl -8(%r11), %ecx', '413b4bf8'],
  ['cmpq $-0x80000000, (%r10)', '49813a00000080'],
  ['cmpq $-128, (%r9,%r13,2)', '4b833c6980'],
  ['cmpq %rsi, 0(%r14,%rdx,2)', '49393456'],
  ['cmpq (%rdx), %rdx', '483b12'],
  ['decl 4096(%rbp)', 'ff8d00100000'],
  ['divb %al', 'f6f0'],
  ['divb (%rbx)', 'f633'],
  ['divb (%rdi,%r8,4)', '42f63487'],
  ['idivb 127(%r12,%r8,4)', '43f67c847f'],
  ['idivl -128(%rbx)', 'f77b80'],
  ['idivq %rax', '48f7f8'],
  ['idivq (%r15,%rbx,1)', '49f73c1f'],
  ['imulb %r15b', '41f6ef'],
  ['imull $-128, 128(%r13), %ebx', '416b9d8000000080'],
  ['imull $128, (%rax,%rsi,1), %r10d', '4469143080000000'],
  ['imull %r9d, %r12d', '450fafe1'],
  ['imull (%r8,%r9,4)', '43f72c88'],
  ['imull -8(%r8,%r15,4), %edx', '430faf54b8f8'],
  ['imulq $0x12345678, -0x80000000(%rbx,%r8,2), %rdi', '4a69bc430000008078563412'],
  ['imulq $1000, (%rcx,%r11,1), %rdi', '4a693c19e8030000'],
  ['imulq $127, -128(%r9,%r10,2), %r15', '4f6b7c51807f'],
  ['imulq $127, 0(%r8), %r13', '4d6b287f'],
  ['imulq $5, (%r13,%rcx,1), %r11', '4d6b5c0d0005'],
  ['imulq $5, (%rbp), %r15', '4c6b7d0005'],
  ['imulq -0x80000000(%r11,%r11,4), %rsp', '4b0fafa49b00000080'],
  ['imulq 0(%r11,%r15,4)', '4bf72cbb'],
  ['incq 128(%r13,%rax,2)', '49ff844580000000'],
  ['leal -128(%r14), %r8d', '458d4680'],
  ['leaq (%rbp,%r10,4), %rdi', '4a8d7c9500'],
  ['leave', 'c9'],
  ['movabsq $-1, %r13', '49bdffffffffffffffff'],
  ['movb $0, 16(,%rbp,2)', 'c6046d1000000000'],
  ['movb $127, 127(%r14)', '41c6467f7f'],
  ['movb %bpl, (%rsp,%r10,2)', '42882c54'],
  ['movb %cl, 8(%rbx)', '884b08'],
  ['movb %r10b, %r9b', '4588d1'],
  ['movl $127, 128(%rsi)', 'c786800000007f000000'],
  ['movl %edx, %r8d', '4189d0'],
  ['movl %r10d, (%rsi,%rbx,2)', '4489145e'],
  ['movl (%r8), %r11d', '458b18'],
  ['movl (%rbx,%r13,8), %r13d', '468b2ceb'],
  ['movq $-1, -8(%rdi)', '48c747f8ffffffff'],
  ['movq $0x7fffffff, -8(,%rax,1)', '48c70405f8ffffffffffff7f'],
  ['movq %rdx, (%r10)', '498912'],
  ['movq %rdx, (%r8,%rdx,4)', '49891490'],
  ['movsbl %r9b, %r9d', '450fbec9'],
  ['movsbl (%rcx), %edi', '0fbe39'],
  ['movsbl -0x80000000(%rdi), %eax', '0fbe8700000080'],
  ['movsbq -8(,%r15,1), %rsi', '4a0fbe343df8ffffff'],
  ['movzbq 127(%rdx,%r13,2), %r8', '4e0fb6446a7f'],
  ['mulb %r13b', '41f6e5'],
  ['mulb 128(%rbp)', 'f6a580000000'],
  ['mull 127(%r14,%r8,2)', '43f764467f'],
  ['mulq (%rbx,%rbx,1)', '48f7241b'],
  ['mulq 127(,%rdx,8)', '48f724d57f000000'],
  ['negl (%rbx)', 'f71b'],
  ['negl -129(%r8)', '41f7987fffffff'],
  ['negq -128(,%rbp,4)', '48f71cad80ffffff'],
  ['notb -128(%r14)', '41f65680'],
  ['orb $-128, 128(%r11)', '41808b8000000080'],
  ['orb $127, 128(%r13)', '41808d800000007f'],
  ['orb %r11b, %r13b', '4508dd'],
  ['orb (%r9,%rax,1), %sil', '410a3401'],
  ['orl $-129, %esi', '81ce7fffffff'],
  ['orl $5, 127(%r15,%rsi,1)', '41834c377f05'],
  ['orl $5, 128(%rdi)', '838f8000000005'],
  ['orl %r8d, -0x80000000(%rdx)', '44098200000080'],
  ['orl (%rdx), %r12d', '440b22'],
  ['orl -128(%rsi,%r10,2), %esp', '420b645680'],
  ['orl 0(%rsi), %r8d', '440b06'],
  ['popq %rsi', '5e'],
  ['pushq %rdi', '57'],
  ['pushq (%rbx,%r10,4)', '42ff3493'],
  ['sarb $3, (%r15)', '41c03f03'],
  ['sarl %cl, 4096(,%rdx,8)', 'd33cd500100000'],
  ['sarl (%r14)', '41d13e'],
  ['sarl (%rax,%rcx,4)', 'd13c88'],
  ['sarl -129(%rbx,%r15,8)', '42d1bcfb7fffffff'],
  ['sarq $63, (%r9,%r13,8)', '4bc13ce93f'],
  ['sarq %cl, (%r15,%r13,1)', '4bd33c2f'],
  ['setl (%rbp,%r15,1)', '420f9c443d00'],
  ['setle -128(%r11)', '410f9e4380'],
  ['shlb $1, (%r9,%r11,1)', '43d02419'],
  ['shlb $63, 0(,%r15,8)', '42c024fd000000003f'],
  ['shll $3, -8(%r13)', '41c165f803'],
  ['shll $63, %r15d', '41c1e73f'],
  ['shll %cl, (%rax,%r12,8)', '42d324e0'],
  ['shll %cl, -128(,%r12,2)', '42d3246580ffffff'],
  ['shlq $3, %rsp', '48c1e403'],
  ['shlq $3, -128(%rsp)', '48c164248003'],
  ['shlq $3, 4096(,%rdi,8)', '48c124fd0010000003'],
  ['shlq 127(%rdi)', '48d1677f'],
  ['shrb %cl, -128(,%rdi,2)', 'd22c7d80ffffff'],
  ['shrb (%rsp,%r14,4)', '42d02cb4'],
  ['shrb 128(%r14)', '41d0ae80000000'],
  ['shrl %cl, %r13d', '41d3ed'],
  ['shrq $63, -0x80000000(%rbp,%rbp,2)', '48c1ac6d000000803f'],
  ['shrq %cl, %rsi', '48d3ee'],
  ['shrq %cl, 127(,%rbp,2)', '48d32c6d7f000000'],
  ['shrq %rsp', '48d1ec'],
  ['shrq (%r9)', '49d129'],
  ['shrq -129(%r9,%r15,4)', '4bd1acb97fffffff'],
  ['subb $-1, 16(,%r10,4)', '42802c9510000000ff'],
  ['subb $0, (%r9)', '41802900'],
  ['subb $1, 4096(%r8)', '4180a80010000001'],
  ['subl $128, -8(,%r14,1)', '42812c35f8ffffff80000000'],
  ['subl $5, 0(%rbp)', '836d0005'],
  ['subl $5, 16(,%r15,8)', '42832cfd1000000005'],
  ['subl (%rbx), %eax', '2b03'],
  ['subl (%rsi,%rbp,4), %r11d', '442b1cae'],
  ['subl 127(,%r13,2), %esp', '422b246d7f000000'],
  ['subq $0x12345678, %rdi', '4881ef78563412'],
  ['subq $128, -0x80000000(%rdx)', '4881aa0000008080000000'],
  ['syscall', '0f05'],
  ['testb $0, 4096(,%r14,8)', '42f604f50010000000'],
  ['testb $1, (%r14)', '41f60601'],
  ['testb $127, -0x80000000(%r12)', '41f68424000000807f'],
  ['testb %bpl, %r10b', '4184ea'],
  ['testb %r12b, (%rbx)', '448423'],
  ['testb 16(,%rcx,1), %spl', '4084240d10000000'],
  ['testl $128, %ebx', 'f7c380000000'],
  ['testl %esp, %r9d', '4185e1'],
  ['testl %r10d, (%rsp,%r15,8)', '468514fc'],
  ['testl (%rdx), %r9d', '44850a'],
  ['testl 0(,%rcx,1), %r15d', '44853c0d00000000'],
  ['testq $-128, %r14', '49f7c680ffffff'],
  ['testq $-128, (%rsi,%rbx,4)', '48f7049e80ffffff'],
  ['testq %r11, (%rbx)', '4c851b'],
  ['xorb $-128, (%r13)', '4180750080'],
  ['xorb $-128, 8(,%rcx,4)', '80348d0800000080'],
  ['xorb $0, -8(%r15,%rbx,2)', '4180745ff800'],
  ['xorb $0, 8(%rcx)', '80710800'],
  ['xorb -129(%rsp,%r8,4), %spl', '4232a4847fffffff'],
  ['xorl $0, 128(%rbp,%r12,1)', '4283b4258000000000'],
  ['xorl $127, -0x80000000(%rdi)', '83b7000000807f'],
  ['xorl %edx, %edx', '31d2'],
  ['xorl %r10d, 128(%r15,%r11,8)', '473194df80000000'],
  ['xorl (%r15), %r14d', '453337'],
  ['xorl 128(%rbx), %r14d', '4433b380000000'],
  ['xorq $0, 127(%rbx,%r11,2)', '4a83745b7f00'],
  ['xorq %rcx, (%rsp,%r12,8)', '4a310ce4'],
];
/** Random programs of several files with the entry and the sections of the file that GNU ld 2.42 writes. */
const LINKED: [source: string, ...result: string[]][] = [
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad . - v0\n.Lv:\n.long 2\n.section .rodata\n.globl c0\nc0: .string "c0"\n.bss\n.globl b0\nb0: .zero 8\n%% lib0.a: m1.s\n.globl f1\n.text\nf1:\njne f2\njne f6\nmov $c6, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v1\n.align 16\nv1:\n.quad 1\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c1\nc1: .string "c1"\n%% lib0.a: m2.s\n.globl f2\n.text\nf2:\nmovabs $f3, %rax\nlea f2(%rip), %rsi\nret\nret\nmov $c4, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad 1\n.Lv:\n.long 2\n.section .rodata\n.globl c2\nc2: .string "c2"\n.align 8\n.quad c5\n.bss\n.align 32\n.globl b2\nb2: .zero 8\n%% lib3.a: m3.s\n.globl size3\nsize3 = 300\n.globl f3\n.text\nf3:\nmov v4(,%rcx,8), %rax\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v3\nv3:\n.section .rodata\n.globl c3\nc3: .string "c3"\n.bss\n.globl b3\nb3: .zero 8\n%% lib3.a: m4.s\n.globl f4\n.text\nf4:\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad . - v4\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% lib3.a: m5.s\n.globl f5\n.text\nf5:\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v5\nv5:\n.section .rodata\n.globl c5\nc5: .string "c5"\n.align 8\n.quad v5\n.bss\n.align 32\n.globl b5\nb5: .zero 8\n%% lib3.a: m6.s\n.globl size6\nsize6 = 7\n.globl f6\n.text\nf6:\nmovq .Lv(%rip), %rax\nmov $f4, %eax\nlea f0+4(%rip), %r8\nl0:\n.Lx:\nret\n.data\n.globl v6\n.align 16\nv6:\n.quad . - v6\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c6\nc6: .string "c6"\n.align 8\n.quad f3', 'entry 401000', '.text 401000 c3', '.rodata 402000 633000', '.data 403003 000000000000000002000000', '.bss 40300f 9'],
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\nmov v3(,%rcx,8), %rax\nmovq .Lv(%rip), %rax\nnop\nmovl $3, v1(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v0\n.align 8\nv0:\n.quad 1\n.Lv:\n.long 2\n.section .rodata\n.globl c0\nc0: .string "c0"\n%% lib0.a: m1.s\n.globl size1\nsize1 = -5\n.globl f1\n.text\nf1:\nadd $1, %rax\nmov $c2, %rsi\njne f2\nnop\nmovq .Lv(%rip), %rax\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v1\nv1:\n.section .rodata\n.globl c1\nc1: .string "c1"\n.align 8\n.quad f3\n%% lib0.a: m2.s\n.globl f2\n.text\nf2:\njmp l0\nlea c5+4(%rip), %rax\nnop\nmov $v4, %edi\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v2\nv2:\n.section .rodata\n.globl c2\nc2: .string "c2"\n.align 8\n.quad v6\n.bss\n.align 8\n.globl b2\nb2: .zero 8\n%% lib3.a: m3.s\n.globl f3\n.globl f3\n.text\nf3:\nret\nmovabs $f5, %rax\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad v0+16\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c3\nc3: .string "c3"\n.bss\n.align 32\n.globl b3\nb3: .zero 8\n%% lib3.a: m4.s\n.globl size4\nsize4 = 300\n.globl f4\n.text\nf4:\nadd $1, %rax\njne f2\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad f2+16\n.Lv:\n.long c2 - .\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% lib5.a: m5.s\n.globl f5\n.text\nf5:\nmov $c4, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v5\nv5:\n.quad f6\n.Lv:\n.long v0 - .\n.section .rodata\n.globl c5\nc5: .string "c5"\n%% lib6.a: m6.s\n.globl f3\n.globl f6\n.text\nf6:\nmovl $3, v5(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v6\nv6:\n.quad f2+16\n.Lv:\n.long 2\n.section .rodata\n.globl c6\nc6: .string "c6"', 'entry 401000', '.text 401000 488b04cd46304000488b053120000090c7052b20000003000000c34883c00148c7c6182040000f850900000090488b0510200000c3eb0d488d05f40f000090bf52304000c3c348b85c10400000000000c34883c0010f85daffffffc348c7c62b204000c3c705f01f000003000000c3', '.rodata 402000 63300000000000006331000000000000451040000000000063320000000000006a30400000000000633300633400633500633600', '.data 403038 01000000000000000200000001014830400000000000000000004510400000000000beefffff6410400000000000d2ffffff451040000000000002000000', '.bss 403080 40'],
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\nmov $c1, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad f1+16\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c0\nc0: .string "c0"\n.align 8\n.quad f1\n%% lib0.a: m1.s\n.globl size1\nsize1 = 7\n.globl f1\n.text\nf1:\nnop\nlea v0+4(%rip), %rax\nmov $v1, %eax\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad v2+16\n.Lv:\n.long 2\n.section .rodata\n.globl c1\nc1: .string "c1"\n.bss\n.align 8\n.globl b1\nb1: .zero 8\n%% lib2.a: m2.s\n.globl f2\n.text\nf2:\nadd $1, %rax\nmovl $3, v6(%rip)\nlea f1(%rip), %r8\nnop\nmovl $3, v1(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v2\n.align 4\nv2:\n.quad . - v2\n.Lv:\n.long f0 - .\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% lib2.a: m3.s\n.globl f3\n.text\nf3:\n.globl dup0\ndup0:\nnop\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad f6\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c3\nc3: .string "c3"\n.bss\n.align 32\n.globl b3\nb3: .zero 8\n%% lib2.a: m4.s\n.globl f4\n.text\nf4:\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad v5\n.Lv:\n.long 2\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% lib2.a: m5.s\n.globl size5\nsize5 = -5\n.globl f5\n.text\nf5:\njne f4\nl0:\n.Lx:\nret\n.data\n.globl v5\n.align 8\nv5:\n.quad f1+16\n.Lv:\n.long 2\n.section .rodata\n.globl c5\nc5: .string "c5"\n.align 8\n.quad f3\n%% lib2.a: m6.s\n.globl f6\n.text\nf6:\nmovabs $v6, %rax\njmp f6\njne f4\nmovabs $f2, %rax\njne f4\nl0:\n.Lx:\nret\n.data\n.globl v6\n.align 8\nv6:\n.quad 1\n.Lv:\n.long 2\n.section .rodata\n.globl c6\nc6: .string "c6"\n.bss\n.globl b6\nb6: .zero 8', 'entry 401000', '.text 401000 48c7c610204000c390488d052c200000b844304000c34883c001c7053c200000030000004c8d05ddffffff90c7050e20000003000000c348b86030400000000000ebf40f851100000048b816104000000000000f8501000000c3c30f85f9ffffffc390c3', '.rodata 402000 633000000000000008104000000000006331006332006336006334000000000063350000000000006210400000000000633300', '.data 403038 1810400000000000000000006030400000000000020000000000000000000000a8dfffff00000000010000000000000002000000783040000000000002000000181040000000000002000000371040000000000000000000', '.bss 4030a0 40'],
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.text\nf0:\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad 1\n.Lv:\n.long 2\n%% lib1.a: m1.s\n.text\nf1:\nmovabs $f3, %rax\nmovabs $v2, %rax\njmp f4\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad f5\n.Lv:\n.long 2\n.section .rodata\n.globl c1\nc1: .string "c1"\n%% lib1.a: m2.s\n.globl size2\nsize2 = -5\n.globl f2\n.text\nf2:\nlea f2+4(%rip), %rax\njne f3\nmovq .Lv(%rip), %rax\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad c4+16\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% lib1.a: m3.s\n.globl f3\n.text\nf3:\nlea f2+4(%rip), %rax\nmov $size4, %ecx\njne f5\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad f0+16\n.Lv:\n.long 2\n%% lib1.a: m4.s\n.text\nf4:\nmov $c0, %rsi\ncall f0\nmovq .Lv(%rip), %rax\nlea c3+4(%rip), %rsi\njne l0\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad 1\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% lib5.a: m5.s\n.globl f5\n.text\nf5:\nmov $c1, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v5\n.align 8\nv5:\n.quad c5\n.Lv:\n.long c5 - .\n.section .rodata\n.globl c5\nc5: .string "c5"', 'entry 401000', '.text 401000 c3', '.data 402000 010000000000000002000000'],
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\nlea v5(%rip), %r8\njmp f4\nl0:\n.Lx:\nret\n.data\n.globl v0\n.align 16\nv0:\n.quad . - v0\n.Lv:\n.long 2\n.section .rodata\n.globl c0\nc0: .string "c0"\n%% lib0.a: m1.s\n.globl f1\n.text\nf1:\nadd $1, %rax\nmov $size3, %ecx\ncall .Lx\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad v0\n.Lv:\n.long .Lv - .\n%% lib0.a: m2.s\n.globl f2\n.text\nf2:\nmov $size2, %ecx\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad f3+16\n.Lv:\n.long v3 - .\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% lib3.a: m3.s\n.globl f3\n.text\nf3:\nlea f4(%rip), %r8\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad 1\n.Lv:\n.long 2\n.section .rodata\n.globl c3\nc3: .string "c3"\n%% lib3.a: m4.s\n.globl f4\n.text\nf4:\nl0:\n.Lx:\nret\n.data\n.globl v4\n.align 4\nv4:\n.quad f4\n.Lv:\n.long 2\n.bss\n.globl b4\nb4: .zero 8\n%% lib3.a: m5.s\n.globl f5\n.globl size5\nsize5 = 7\n.globl f5\n.text\nf5:\nmovq .Lv(%rip), %rax\nmov $f4, %edi\njmp f0\nmovl $3, v3(%rip)\nmovq .Lv(%rip), %rax\nmov v4(,%rcx,8), %rax\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v5\nv5:\n.section .rodata\n.globl c5\nc5: .string "c5"', 'entry 401000', '.text 401000 4c8d0522200000e901000000c3c3488b0513200000bf0d104000e9e1ffffffc7050020000003000000488b05f81f0000488b04cd1c304000c34c8d05cdffffffc3', '.rodata 402000 633000633500633300', '.data 403010 0000000000000000020000000d104000000000000200000001010000000000000002000000', '.bss 403035 11'],
  ['%% lib0.a: m0.s\n.globl _start\n_start:\n.globl size0\nsize0 = 300\n.globl f0\n.text\nf0:\nmovl $3, v2(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v0\n.align 8\nv0:\n.quad c4+16\n.Lv:\n.long 2\n.section .rodata\n.globl c0\nc0: .string "c0"\n.bss\n.align 32\n.globl b0\nb0: .zero 8\n%% lib0.a: m1.s\n.globl f1\n.text\nf1:\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad . - v1\n.Lv:\n.long c0 - .\n.section .rodata\n.globl c1\nc1: .string "c1"\n%% lib0.a: m2.s\n.globl f2\n.text\nf2:\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v2\nv2:\n.section .rodata\n.globl c2\nc2: .string "c2"\n.align 8\n.quad f1\n%% lib0.a: m3.s\n.globl size3\nsize3 = 300\n.globl f3\n.text\nf3:\nmovq .Lv(%rip), %rax\nlea v3+4(%rip), %rsi\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad 1\n.Lv:\n.long f5 - .\n.section .rodata\n.globl c3\nc3: .string "c3"\n%% lib0.a: m4.s\n.globl f4\n.text\nf4:\nadd $1, %rax\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad c0+16\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% lib5.a: m5.s\n.globl f5\n.text\nf5:\nmov $f4, %edi\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v5\nv5:\n.section .rodata\n.globl c5\nc5: .string "c5"', 'entry 401000', '.text 401000 c7052320000003000000c3c34883c001c3c3', '.rodata 402000 633000000000000063320000000000001110400000000000633400633100', '.data 403020 282040000000000002000000011020400000000000000000000000000000000000bfefffff', '.bss 403060 8'],
];
/** Random programs that GNU ld refuses, with the names that it complains about. */
const REFUSED: [source: string, ...errors: string[]][] = [
  ['%% m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\njmp f1\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v0\nv0:\n.section .rodata\n.globl c0\nc0: .string "c0"\n.align 8\n.quad f1\n%% m1.s\n.globl f1\n.text\nf1:\nmov $f6, %eax\nl0:\n.Lx:\nret\n.data\n.globl v1\n.align 64\nv1:\n.quad f5\n.Lv:\n.long f5 - .\n.bss\n.globl b1\nb1: .zero 100\n%% lib2.a: m2.s\n.globl f2\n.text\nf2:\nmovabs $f6, %rax\nmovq .Lv(%rip), %rax\nmovabs $f4, %rax\njmp f1\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v2\nv2:\n%% lib2.a: m3.s\n.globl f3\n.text\nf3:\nmov $size1, %ecx\nlea f0(%rip), %rax\njne f2\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad f2\n.Lv:\n.long f4 - .\n.section .rodata\n.globl c3\nc3: .string "c3"\n%% lib2.a: m4.s\n.globl f4\n.text\nf4:\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad . - v4\n.Lv:\n.long f5 - .\n.section .rodata\n.globl c4\nc4: .string "c4"\n%% m5.s\n.globl _start\n_start:\n.globl f5\n.text\nf5:\nmovl $3, v5(%rip)\nmov $c6, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v5\nv5:\n.quad 1\n.Lv:\n.long .Lv - .\n%% lib6.a: m6.s\n.globl f6\n.text\nf6:\nadd $1, %rax\nl0:\n.Lx:\nret\n.data\n.globl v6\nv6:\n.quad f5\n.Lv:\n.long f3 - .', 'multiple _start', 'undefined c6', 'undefined f3'],
  ['%% m0.s\n.globl _start\n_start:\n.globl size0\nsize0 = 7\n.globl f0\n.text\nf0:\nmovq .Lv(%rip), %rax\nmovabs $f4, %rax\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad f2+16\n.Lv:\n.long 2\n.bss\n.align 32\n.globl b0\nb0: .zero 8\n%% m1.s\n.globl f1\n.text\nf1:\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad 1\n.Lv:\n.long 2\n%% lib2.a: m2.s\n.globl size2\nsize2 = -5\n.globl f2\n.text\nf2:\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad v2+16\n.Lv:\n.long .Lv - .\n%% m3.s\n.globl _start\n_start:\n.globl size3\nsize3 = -5\n.globl f3\n.text\nf3:\nmov $size1, %ecx\nlea c4(%rip), %rax\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad 1\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c3\nc3: .string "c3"\n%% m4.s\n.globl f4\n.globl f4\n.text\nf4:\nmov $f0, %edi\nmov $size3, %ecx\njmp f1\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad 1\n.Lv:\n.long f0 - .', 'multiple _start', 'undefined size1', 'undefined c4', 'overflow size3'],
  ['%% m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\njmp l0\nadd $1, %rax\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad f2+16\n.Lv:\n.long 2\n.section .rodata\n.globl c0\nc0: .string "c0"\n%% m1.s\n.globl f1\n.text\nf1:\nmov $c3, %edi\nret\nmov $size1, %ecx\nmovl $3, v3(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v1\n.align 8\nv1:\n.quad f0+16\n.Lv:\n.long .Lv - .\n%% m2.s\n.text\nf2:\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v2\nv2:\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% m3.s\n.globl _start\n_start:\n.globl f3\n.text\nf3:\nmov $size0, %ecx\nlea v3(%rip), %rsi\nret\nl0:\n.Lx:\nret\n.data\n.globl v3\nv3:\n.quad f3\n.Lv:\n.long .Lv - .\n.section .rodata\n.globl c3\nc3: .string "c3"', 'multiple _start', 'undefined f2', 'undefined size1', 'undefined size0'],
  ['%% m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\njne f1\nl0:\n.Lx:\nret\n.data\n.globl v0\nv0:\n.quad v1+16\n.Lv:\n.long 2\n%% lib1.a: m1.s\n.globl f1\n.text\nf1:\nmov $size2, %ecx\nmov $c2, %rsi\njne f0\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n\nv1:\n%% lib1.a: m2.s\n.globl f2\n.text\nf2:\nmov $v0, %edi\nadd $1, %rax\njmp f1\nmov $size2, %ecx\ncall f2\nmov $c2, %rsi\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad 1\n.Lv:\n.long 2', 'undefined v1', 'undefined size2', 'undefined c2'],
  ['%% m0.s\n.globl _start\n_start:\n.globl f0\n.text\nf0:\nlea v1(%rip), %rsi\nmovq .Lv(%rip), %rax\nret\nret\nmov $size0, %ecx\nmov $c3, %rsi\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v0\nv0:\n.section .rodata\n.globl c0\nc0: .string "c0"\n.align 8\n.quad f2\n%% m1.s\n.globl size1\nsize1 = 300\n.globl f1\n.text\nf1:\nl0:\n.Lx:\nret\n.data\n.globl v1\nv1:\n.quad v1+16\n.Lv:\n.long .Lv - .\n%% lib2.a: m2.s\n.globl f2\n.text\nf2:\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n\nv2:\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% m3.s\n.globl f0\n.text\nf3:\nadd $1, %rax\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v3\nv3:', 'undefined size0', 'undefined c3'],
  ['%% m0.s\n.globl _start\n_start:\n.text\nf0:\nmovl $3, v2(%rip)\nl0:\n.Lx:\nret\n.data\n.globl v0\n.align 64\nv0:\n.quad 1\n.Lv:\n.long 2\n%% m1.s\n.globl size1\nsize1 = 300\n.globl f1\n.text\nf1:\nmovq .Lv(%rip), %rax\nmov v1(,%rcx,8), %rax\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n\nv1:\n.section .rodata\n.globl c1\nc1: .string "c1"\n%% m2.s\n.globl f2\n.text\nf2:\nmov v0(,%rcx,8), %rax\nl0:\n.Lx:\nret\n.data\n.globl v2\nv2:\n.quad 1\n.Lv:\n.long v0 - .\n.section .rodata\n.globl c2\nc2: .string "c2"\n%% lib3.a: m3.s\n.globl f3\n.text\nf3:\njmp f0\nl0:\n.Lx:\nret\n.data\n.Lv: .byte 1\n.globl v3\nv3:\n.section .rodata\n.globl c3\nc3: .string "c3"\n%% m4.s\n.globl f4\n.text\nf4:\nmovabs $v3, %rax\nlea c4+4(%rip), %rsi\nl0:\n.Lx:\nret\n.data\n.globl v4\nv4:\n.quad . - v4\n.Lv:\n.long .Lv - .', 'undefined v3', 'undefined c4'],
];
/** Random computations: how they end on an x86-64 processor and the registers that they print. */
const RUNS: [source: string, end: string, output: string][] = [
  ['_start:\nmov $-974444719, %rax\nmov $419068543, %rcx\nmov $-394124571, %rdx\nmov $357292529, %rbx\nmov $-829308065, %rbp\nmov $-160709518, %rsi\nmov $168, %rdi\nmov $435279593, %r8\nmov $-960474669, %r9\ntest %al, %al\nmovabs $0x19925244e156fb1, %rdx\ncltq\nja .L0\nmovabs $0x1fbf40f224401f46, %r8\ntest %eax, %eax\n.L0:\ncltd\nmulq %r8\ntestl %edx, %edx\nmulq %rsi\ntestl $255, %ecx\nmovl $-128, %edi\nand $0xff, %eax\nor $1, %r9b\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $143, %edi\nsyscall', 'exit 143', 'd351c0c6ffffffffe9d6f1190000000080ffffff0000000072c46bf6ffffffff5fc391cefffffffff1d94b1500000000dba5c99874181dfa7f7afa18000000006200000000000000'],
  ['_start:\nmov $-658550207, %rax\nmov $-195709149, %rcx\nmov $-210127663, %rdx\nmov $-603853531, %rbx\nmov $145553816, %rbp\nmov $-292761914, %rsi\nmov $-1008776803, %rdi\nmov $922908947, %r8\nmov $-354045179, %r9\ntest %al, %al\nmovzbl %r9b, %edx\nand $0xff, %eax\nor $1, %r9b\ndivb %r9b\nleaq -7(%rdi,%rbx,2), %rdx\nimulq %r9\nleaq (%rcx,%r9,8), %r9\npop %rbx\njo .L0\nmulq %rbx\ntest %eax, %eax\n.L0:\nmovabs $0x3ad8aa06150a5a01, %rax\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $156, %edi\nsyscall', 'exit 156', '4b4f834bffffffff13790237000000009d49dfc3ffffffffc6ce8ceeffffffff98f9ac08000000000100000000000000000000000000000023b755f4ffffffff015a0a1506aad83a'],
  ['_start:\nmov $333365863, %rax\nmov $37, %rcx\nmov $503166868, %rdx\nmov $-106281764, %rbx\nmov $-274494715, %rbp\nmov $214, %rsi\nmov $-266588700, %rdi\nmov $-314627008, %r8\nmov $393798618, %r9\ntest %al, %al\nmovabs $0x2ef68a592c22cb25, %r9\ntest %al, %al\nmov $31, %cl\nshlq %cl, %rbp\nshrq $1, %rax\ncqto\ntest %al, %al\nmov $64, %cl\nshlq %cl, %rsi\nshrl $1, %edx\nsarl $1, %r8d\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $206, %edi\nsyscall', 'exit 206', '25cb222c598af62e20969ff600000000e42d1cf0ffffffffd6000000000000000000008082c5d1f7dc44aaf9ffffffff000000000000000040000000000000003361ef0900000000'],
  ['_start:\nmov $932888528, %rax\nmov $5709818, %rcx\nmov $505921568, %rdx\nmov $-423294008, %rbx\nmov $-989705553, %rbp\nmov $1684423, %rsi\nmov $192, %rdi\nmov $69, %r8\nmov $15655203, %r9\ntest %al, %al\ncltq\ntest %al, %al\nmov $0, %cl\nshrq %cl, %rbp\nmovabs $0x29963a0a15410b60, %rax\nmovb %r9b, %bl\nsubb $-128, %bpl\nand $0xff, %eax\nmovabs $0xe068cfcfcf2e70, %rsi\ncltd\ncltd\nsete %cl\nmull %r9d\ntest %al, %al\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $35, %edi\nsyscall', 'exit 35', '23e1ee00000000004500000000000000c000000000000000702ecfcfcf68e0002f4a02c5ffffffff230bc5e6ffffffff0000000000000000001f570000000000206d945900000000'],
  ['_start:\nmov $899694967, %rax\nmov $177, %rcx\nmov $639266253, %rdx\nmov $-175728505, %rbx\nmov $99, %rbp\nmov $263, %rsi\nmov $-795839599, %rdi\nmov $-399841935, %r8\nmov $933994060, %r9\ntest %al, %al\nmovzbl %cl, %ecx\nimull $1, %r9d, %r8d\ncltd\nsetno %dl\njo .L0\nshrl $1, %eax\ncltd\ncltd\ntest %eax, %eax\n.L0:\nimulq %rax, %rax\nshrl $1, %eax\ncltd\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $42, %edi\nsyscall', 'exit 42', '4c9eab37000000004c9eab3700000000917390d0ffffffff07010000000000006300000000000000879886f5ffffffff0000000000000000b1000000000000004ca4071800000000'],
  ['_start:\nmov $-489282154, %rax\nmov $1017325965, %rcx\nmov $258, %rdx\nmov $972803366, %rbx\nmov $198, %rbp\nmov $-885916151, %rsi\nmov $247, %rdi\nmov $103034009, %r8\nmov $148, %r9\ntest %al, %al\nimull %r8d\ntest %al, %al\ncltq\ntest %al, %al\nmov $0, %cl\nmovsbl %bpl, %eax\nshrl $1, %eax\ncltd\nmovq %rax, %rbx\nimulq %rsi\nmovl %r8d, %r8d\nimulq %rbp\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $237, %edi\nsyscall', 'exit 237', '9400000000000000992c240600000000f70000000000000009fe31cbffffffffc600000000000000e3ffff7f00000000ebffffffffffffff0029a33c000000002212b0641b425594'],
  ['_start:\nmov $230, %rax\nmov $205233616, %rcx\nmov $218, %rdx\nmov $38, %rbx\nmov $595517192, %rbp\nmov $150, %rsi\nmov $149, %rdi\nmov $-620257252, %r8\nmov $204, %r9\ntest %al, %al\nmovabs $0x13a8e6142c9b2180, %rsi\ncqto\ncqto\nsetbe %cl\nxor %edx, %edx\nmovabs $0x15d819ac137b8027, %rbx\npushq $5\npop %rbp\ncltd\norl $1, %r9d\nxor %edx, %edx\ndivl %r9d\npush %rbx\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $173, %edi\nsyscall', 'exit 173', 'cd000000000000001ca007dbffffffff950000000000000080219b2c14e6a813050000000000000027807b13ac19d8151900000000000000009d3b0c000000000100000000000000'],
  ['_start:\nmov $541032903, %rax\nmov $135247192, %rcx\nmov $69, %rdx\nmov $234, %rbx\nmov $452566852, %rbp\nmov $807655674, %rsi\nmov $645035276, %rdi\nmov $187, %r8\nmov $24, %r9\ntest %al, %al\nxor %edx, %edx\nmovq %r9, %r9\naddq $-1, %rcx\nmovabs $0x27c56af92796f89c, %r9\njb .L0\ntest %eax, %eax\n.L0:\nmovsbq %r8b, %rdx\ncltq\npushq $-70000\npop %rdi\nnotb %sil\nshrl $1, %eax\ncltd\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $66, %edi\nsyscall', 'exit 66', '9cf89627f96ac527bb0000000000000090eefeffffffffff05d8233000000000449ff91a00000000ea00000000000000000000000000000057b50f0800000000e3c01f1000000000'],
  ['_start:\nmov $1005157743, %rax\nmov $1012068410, %rcx\nmov $-609642485, %rdx\nmov $1068554506, %rbx\nmov $130074866, %rbp\nmov $-265018928, %rsi\nmov $-460239599, %rdi\nmov $162, %r8\nmov $155, %r9\ntest %al, %al\npushq $-70000\npop %rbx\nshrq $1, %rax\ncqto\nmovabs $0x72690d72ca7493f, %rbp\nleal -7(%rdi,%rbp,4), %eax\nand $0xff, %eax\nor $1, %r9b\nand $0x3f, %al\nidivb %r9b\nshlq $4, %rbp\ntest %al, %al\nmov $5, %cl\nsarq %cl, %rdi\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $255, %edi\nsyscall', 'exit 255', '9b00000000000000a200000000000000688a24ffffffffffd02134f0fffffffff09374ca720d697290eefeffffffffff000000000000000005f0523c000000000006000000000000'],
  ['_start:\nmov $771724767, %rax\nmov $246, %rcx\nmov $-991868609, %rdx\nmov $-414718400, %rbx\nmov $-1673077, %rbp\nmov $15, %rsi\nmov $-921801119, %rdi\nmov $679250397, %r8\nmov $122, %r9\ntest %al, %al\npop %rsi\nshrl $7, %esi\nmovabs $0x3f780aa31ec311b4, %rdx\ntest %al, %al\nmov $31, %cl\nshlq %cl, %rbx\nand $0xff, %eax\nor $1, %r9b\ndivb %r9b\nleal 1000(%rsi,%rdx,1), %ecx\ncltq\nxorq %r9, %rdx\nshrl $1, %eax\ncltd\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $34, %edi\nsyscall', 'exit 34', '7b00000000000000dd897c2800000000616e0ec9ffffffff00000000000000008b78e6ffffffffff0000000020f3a3f300000000000000009c15c31e000000000032000000000000'],
  ['_start:\nmov $93, %rax\nmov $324720572, %rcx\nmov $287, %rdx\nmov $68, %rbx\nmov $816271542, %rbp\nmov $170, %rsi\nmov $233, %rdi\nmov $119, %r8\nmov $-842418925, %r9\ntest %al, %al\ntest %al, %al\nincl %esi\njns .L1\ntest %al, %al\nmov $1, %cl\ntestq $-128, %rdi\ntest %eax, %eax\n.L1:\ntest %al, %al\nmov $1, %cl\nsarq %cl, %rbx\nmovq $128, %r8\ntest %eax, %eax\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $142, %edi\nsyscall', 'exit 142', '13b5c9cdffffffff8000000000000000e900000000000000ab00000000000000b650a7300000000022000000000000001f0100000000000001d75a13000000005d00000000000000'],
  ['_start:\nmov $775966204, %rax\nmov $193, %rcx\nmov $-824301833, %rdx\nmov $242964312, %rbx\nmov $657236156, %rbp\nmov $115, %rsi\nmov $183, %rdi\nmov $-382160965, %r8\nmov $-76297199, %r9\ntest %al, %al\ntest %eax, %eax\n.L0:\nandb $-1, %bpl\nsetge %r8b\npushq $300\nimull %edi, %edx\nimulq %rcx, %rbx\ncqto\nmovl %edx, %ecx\nmovzbq %bl, %rbx\nshlq $1, %rax\ntest %al, %al\nmov $31, %cl\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $148, %edi\nsyscall', 'exit 148', '11cc73fbffffffff00af38e9ffffffffb7000000000000007300000000000000bca02c2700000000580000000000000000000000000000001f00000000000000f89b805c00000000'],
  ['_start:\nmov $583177070, %rax\nmov $-975455716, %rcx\nmov $282, %rdx\nmov $538138376, %rbx\nmov $-678081436, %rbp\nmov $588103701, %rsi\nmov $789859228, %rdi\nmov $188, %r8\nmov $809701480, %r9\ntest %al, %al\nleaq 100000(,%rdx,8), %rdi\nimulq %rbp\ncltd\naddb %dl, %dil\nmovl $-2147483648, %ebx\nandq $0, %rcx\ntestq %rax, %rdx\nmull %edx\ncqto\npush %r9\npop %rax\naddb $77, %r9b\nmovq $255, %rsi\nand $0xff, %eax\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $188, %edi\nsyscall', 'exit 188', 'b510433000000000bc000000000000006f8f010000000000ff00000000000000644c95d7ffffffff0000008000000000000000000000000000000000000000006800000000000000'],
  ['_start:\nmov $406976822, %rax\nmov $-967909915, %rcx\nmov $662387889, %rdx\nmov $282, %rbx\nmov $35711446, %rbp\nmov $38, %rsi\nmov $187, %rdi\nmov $229, %r8\nmov $207, %r9\ntest %al, %al\nand $0xff, %eax\nor $1, %r9b\nand $0x3f, %al\nidivb %r9b\nleal -9(,%rdx,4), %r9d\nshlq $1, %r9\nmulq %r9\ntest %al, %al\nmov $31, %cl\njae .L0\nmovsbl %bpl, %r9d\nimull %ebx\ntest %eax, %eax\n.L0:\npush %rax\npush %rcx\npush %rdx\npush %rbx\npush %rbp\npush %rsi\npush %rdi\npush %r8\npush %r9\nmov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $72, %edx\nsyscall\nmov $60, %eax\nmov $113, %edi\nsyscall', 'exit 113', '76e5d93b01000000e500000000000000bb000000000000002600000000000000d6e92002000000001a0100000000000000000000000000001fdd4ec6ffffffff8ade86df65070000'],
];

describe('assembler, linker and machine against the real ones', () => {
  it('writes the same bytes as GNU as', () => expect(INSTRUCTIONS.map(([source]) => [source, bytesOf(source)])).toEqual(INSTRUCTIONS));
  it.each(LINKED)('links the same file as GNU ld for %s', (source, ...real) => {
    const linked = linkAll(source);
    expect(linked.errors).toEqual([]);
    expect([`entry ${linked.entry.toString(16)}`, ...linked.sections.map(({ name, address, bytes }) => `${name} ${address.toString(16)} ${name === '.bss' ? bytes.length : plain(bytes)}`)]).toEqual(real);
  });
  it.each(REFUSED)('refuses the same names as GNU ld for %s', (source, ...real) => {
    expect([...new Set(linkAll(source).errors.map(({ kind, name }) => `${kind} ${name}`))].sort()).toEqual([...real].sort());
  });
  it.each(RUNS)('computes the same as the processor for %s', (source, end, output) => {
    const run = runLinked(linkAll(`.globl _start\n${source}`), []);
    expect([how(run), plain(run.output)]).toEqual([end, output]);
  });
  it('ends every preset like the real program', () => {
    // Built with GNU as, ar and ld and started in a shell; the last three have no program or are killed.
    expect(linkingPresets.map(({ id, code }) => { const { run, linked } = analysis(code); return [id, ...(run ? [how(run), text(run)] : linked.errors.map(({ kind, name }) => `${kind} ${name}`))]; })).toEqual([
      ['lk-hello', 'exit 2', 'hello world'],
      ['lk-foo', 'exit 13', ''],
      ['lk-data', 'exit 0', 'two \n'],
      ['lk-jump', 'exit 10', ''],
      ['lk-order', 'undefined square'],
      ['lk-twice', 'multiple half'],
      ['lk-runtime', 'exit 16', ''],
      ['lk-readonly', 'SIGSEGV', ''],
      ['lk-bare', 'SIGSEGV', ''],
    ]);
  });
});

describe('assembler', () => {
  it('leaves room for the names of other files and of other sections', () => {
    const [object] = parseAssembly('call print\nmov count(%rip), %eax\nmov $text, %edi\njmp here\nhere: ret\n.bss\ncount: .zero 4\n.data\n.long 1\ntext: .string "hi"').files.map(assemble);
    expect(object!.relocs.get('.text')!.map(({ offset, type, symbol, addend }) => `${offset} ${type} ${symbol} ${addend}`)).toEqual(['1 R_X86_64_PLT32 print -4', '7 R_X86_64_PC32 .bss -4', '12 R_X86_64_32 .data 4']);
    expect(plain(object!.sections.get('.text')!.bytes)).toBe('e8000000008b0500000000bf00000000eb00c3');
  });
  it('takes the long jump only where it is needed, and looks again after that', () => {
    const jump = (gap: number) => assemble(parseAssembly(`je out\n.zero ${gap}\nout: ret`).files[0]!);
    expect([127, 128].map((gap) => jump(gap).sections.get('.text')!.size - gap)).toEqual([3, 7]);
    const [object] = analysis(preset('lk-jump')).objects;
    expect(object!.rounds).toBe(3);
    expect(object!.pieces.flatMap(({ jump: one }) => (one ? [`${one.target} ${one.long}`] : []))).toEqual(['.Lout true', '.Lskip false', '.Lagain true']);
  });
  it('knows a distance as a number, and uses the short form only if it was known before', () => {
    expect(bytesOf('n = 5\nmov $n, %al\nadd $n, %ebx')).toBe('b00583c305');
    expect(bytesOf('add $n, %ebx\nn = 5')).toBe('81c305000000');
    expect(bytesOf('a: nop\nnop\nb: mov $n, %al\nn = b - a')).toBe('9090b002');
  });
});

describe('linker', () => {
  it('takes only the members of a library that fill a gap, and explains the order', () => {
    const { sums, linked, frames } = analysis(preset('lk-hello'));
    expect(sums.map(({ object, taken, because, executed }) => [objectName(object), taken, because, executed])).toEqual([
      ['crt0.o', true, undefined, 9], ['main.o', true, undefined, 17], ['libmini.a(abs.o)', false, undefined, 0], ['libmini.a(strlen.o)', true, 'strlen', 52],
      ['libmini.a(print.o)', true, 'print', 12], ['libmini.a(write.o)', true, 'write', 6], ['libmini.a(exit.o)', true, '_exit', 1],
    ]);
    expect(linked.picks.at(-1)).toMatchObject({ kind: 'skip', missing: [] });
    expect(frames.find((frame) => frame.phase === 'patch' && frame.message.includes('等着填 print - 4'))!.message).toContain('0x401048 - 4 - 0x401030 = 20，写进去是 14 00 00 00');
    const last = analysis(preset('lk-order')).frames.at(-2)!;
    expect(last).toMatchObject({ failed: true, phase: 'resolve' });
    expect(last.message).toContain('已经跳过了');
    // Behind its user the library is found.
    const [library, main] = preset('lk-order').split('%% main.s');
    expect(how(analysis(`%% main.s${main}\n${library}`).run!)).toBe('exit 36');
  });
  it('solves the exercise: a name that is not public belongs to its file alone', () => {
    const fixed = preset('lk-twice').replace('.globl area, half', '.globl area');
    expect(fixed).not.toBe(preset('lk-twice'));
    const { run, objects } = analysis(fixed);
    expect(how(run!)).toBe('exit 200');
    expect(objects.map(given)).toEqual([['_start'], ['area'], ['half']]);
  });
  it('starts at the first byte when nobody gives _start', () => {
    const { linked, run, frames } = analysis(preset('lk-bare'));
    expect([linked.started, linked.entry]).toEqual([false, 0x401000]);
    expect(run!.end).toMatchObject({ why: 'execute', address: 1n });
    expect(frames.at(-1)!.message).toContain('栈顶是参数个数');
  });
  it('fills the bytes one after the other', () => {
    const result = analysis(preset('lk-foo'));
    const main = result.objects.find(({ name }) => name === 'main')!;
    const bytes = (index: number) => codeOf(result, main, result.frames[index]!)[0]!.rows.flatMap((row) => row.bytes.map((one) => (one.open ? '??' : one.value.toString(16).padStart(2, '0')))).join(' ');
    const patches = result.frames.flatMap(({ phase }, index) => (phase === 'patch' ? [index] : []));
    expect(patches.map(bytes)).toEqual(['8b 3d e5 0f 00 00 e8 ?? ?? ?? ?? c3', '8b 3d e5 0f 00 00 e8 e0 ff ff ff c3', '8b 3d e5 0f 00 00 e8 e0 ff ff ff c3']);
  });
});

describe('machine', () => {
  it('puts the arguments and the environment on the stack', () => {
    const { run } = analysis(`${start('mov (%rsp), %eax')}\n%% run one two`);
    expect(run!.start.rows.map(({ what, text: words }) => words ?? what)).toEqual(['argc', './a.out', 'one', 'two', 'end', 'LANG=C', 'end']);
    expect(run!.start.pointer % 16).toBe(0);
    expect(how(run!)).toBe('exit 3');
  });
  it('shows return addresses and what is written below %rsp', () => {
    const result = analysis(preset('lk-foo'));
    const frame = result.frames.find((one) => one.phase === 'run' && one.message.startsWith('执行 foo'))!;
    const { pointer, slots } = stackAt(result, frame.run!);
    expect(slots.filter(({ below }) => below).map(({ value }) => value)).toEqual([0xa0000000dn, 0n]);
    expect(functionAt(result, Number(slots.find(({ address }) => address === pointer)!.value))).toBe('_start');
    expect(objectAt(result, result.linked.entry)!.name).toBe('crt0');
    expect(functionAt(result, 1)).toBeUndefined();
  });
  it('stops at wrong instructions, at endless loops and at things it does not know', () => {
    const end = (code: string) => analysis(start(code)).run!.end;
    expect(end('xor %ecx, %ecx\ndiv %ecx')).toMatchObject({ signal: 'SIGFPE' });
    expect(end('ud2')).toMatchObject({ signal: 'SIGILL' });
    expect(end('hlt')).toMatchObject({ signal: 'SIGSEGV', why: 'privileged' });
    expect(end('mov 0, %eax')).toMatchObject({ signal: 'SIGSEGV', why: 'read', address: 0n });
    expect(end('movb $1, _start(%rip)')).toMatchObject({ why: 'write', address: 0x401000n });
    expect(end('mov %rsp, %rax\njmp *%rax')).toMatchObject({ why: 'execute' });
    expect(end('again: jmp again')).toEqual({ kind: 'steps' });
    expect(end('mov $39, %eax\nsyscall')).toEqual({ kind: 'syscall', number: 39n });
    expect(end('.byte 0xf3')).toMatchObject({ kind: 'byte', byte: 0xf3 });
    expect(end('again: mov $1, %eax\nmov $1, %edi\nmov %rsp, %rsi\nmov $4096, %edx\nsyscall\njmp again')).toEqual({ kind: 'output' });
  });
  it('gives the errors of write back in %rax', () => {
    const write = (file: number, address: string) => how(analysis(start(`mov $1, %eax\nmov $${file}, %edi\nmov ${address}, %rsi\nmov $1, %edx\nsyscall\nneg %eax`)).run!);
    expect([write(1, '%rsp'), write(7, '%rsp'), write(1, '$5')]).toEqual(['exit 255', 'exit 9', 'exit 14']);
  });
});

describe('input', () => {
  it.each([
    ['', '至少要写一个文件。'],
    ['mov %eax', 'mov 不能这样写，操作数的种类或个数不对。'],
    ['mov %eax, %rbx', 'mov 的两个操作数大小不一样。'],
    ['mov $1, (%rax)', '看不出 mov 要处理几个字节，请写成 movb、movl 或 movq。'],
    ['add $0x100000000, %rax', 'add 只能带 32 位的常数，更大的数先用 movabs 放进寄存器。'],
    ['mov $300, %al', '常数 300 放不进 8 位。'],
    ['shl %bl, %eax', '移位的位数只能写成常数，或者放在 %cl 里。'],
    ['fld1', '这里没有 fld1 这条指令。'],
    ['mov %ax, %bx', '不认识寄存器 %ax。这里有 64 位、32 位和 8 位的通用寄存器。'],
    ['mov (%rax,%rsp), %eax', '%rsp 不能当下标，指令里没有这种写法的编码。'],
    ['mov (%eax), %eax', '地址要用 64 位的寄存器来算。'],
    ['jmp 5', '跳转和调用后面写标号，或者写 *%rax。'],
    ['a: nop\na: nop', '名字 a 在这个文件里定义了两次。'],
    ['.data\nnop', '指令要写在 .text 段里，现在是 .data。'],
    ['.bss\n.long 1', '.bss 只记大小，不存内容，里面只能写标号、.zero 和 .align。'],
    ['.align 8', '这里只能对齐数据。对齐代码要填进特殊的空指令，这一页没有做。'],
    ['.section .init', '这里只有 .text、.rodata、.data 和 .bss 四个段。'],
    ['.macro x', '这里没有 .macro 这条伪指令。'],
    ['n = other', '等号右边只能是数，或者这个文件的同一个段里两个位置的距离。'],
    ['.string "abc', '字符串没有结束，要在同一行里写第二个双引号。'],
    ['.data\n.align 3', '对齐要写 2 的幂，例如 8。'],
    ['%% main.c\nnop', '文件的开头写成 %% main.s、%% libc.a: exit.s 或者 %% run。'],
    ['%% a.s\nnop\n%% a.s\nnop', '文件 a.s 写了两次。'],
    ['%% x.a: a.s\nnop\n%% b.s\nnop\n%% x.a: c.s\nnop', '同一个库 x.a 的文件要写在一起。'],
    ['nop\n%% run a\nnop', '写参数的那一行要放在最后。'],
    ['.zero 70000', '这个数太大，最多 65536。'],
    [Array.from({ length: LK_LIMITS.files + 1 }, (_, index) => `%% f${index}.s\nnop`).join('\n'), '文件太多，最多 8 个。'],
    ['nop\n'.repeat(LK_LIMITS.statements + 1), '程序太长，最多 160 条指令和伪指令。'],
    [`#${'x'.repeat(LK_LIMITS.source)}`, '输入太长，最多 2000 个字符。'],
  ])('refuses %j', (source, message) => expect(issue(source).message).toBe(message));
  it('marks the wrong instruction and keeps within the limits', () => {
    const source = '%% main.s\n  mov $1, %eax\n  bad %eax\n';
    const { start: from, end } = issue(source);
    expect(source.slice(from, end)).toBe('bad %eax');
    for (const { code } of linkingPresets) { expect(code.length).toBeLessThanOrEqual(LK_LIMITS.source); expect(analysis(code).frames.length).toBeLessThanOrEqual(80); }
    expect(hex(-1n & 0xffn)).toBe('0xff');
  });
});
