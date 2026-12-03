cmake_minimum_required(VERSION 3.20)
project(fuse_runtime LANGUAGES CXX ASM)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_executable(fuse_runtime
    fuse_runtime.cpp
    ../asm/fast_hash.s
)
target_compile_options(fuse_runtime PRIVATE -O2 -Wall -Wextra)
