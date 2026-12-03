# Real x86-64 Windows ABI Assembly hot-path: FNV-1a 64-bit hash
# uint64_t nm_asm_fnv1a64(const uint8_t *buf [rcx], size_t len [rdx]);
.text
.globl nm_asm_fnv1a64
nm_asm_fnv1a64:
    movabsq $0xcbf29ce484222325, %rax
    movabsq $0x100000001b3, %r8
    testq %rdx, %rdx
    jz .done
.loop:
    movzbl (%rcx), %r9d
    xorq %r9, %rax
    imulq %r8, %rax
    incq %rcx
    decq %rdx
    jnz .loop
.done:
    ret
