const std = @import("std");

extern "kernel32" fn GetFileAttributesA(lpFileName: [*:0]const u8) callconv(.winapi) u32;
extern "kernel32" fn GetStdHandle(nStdHandle: i32) callconv(.winapi) ?*anyopaque;
extern "kernel32" fn WriteFile(
    hFile: ?*anyopaque,
    lpBuffer: [*]const u8,
    nNumberOfBytesToWrite: u32,
    lpNumberOfBytesWritten: *u32,
    lpOverlapped: ?*anyopaque,
) callconv(.winapi) i32;

pub fn main() !void {
    const required = [_][*:0]const u8{
        "native\\bin\\next_moves_core.exe",
        "native\\bin\\forge_core.exe",
        "native\\bin\\fuse_runtime.exe",
        "native\\bin\\forge.permissions.json",
    };

    var missing: usize = 0;
    for (required) |path| {
        if (GetFileAttributesA(path) == 0xFFFFFFFF) {
            missing += 1;
        }
    }

    var out_buf: [256]u8 = undefined;
    const msg = try std.fmt.bufPrint(
        &out_buf,
        "{{\"packager\":\"zig\",\"portableZeroInstall\":true,\"tradeExecutionEnabled\":false,\"checked\":{d},\"missing\":{d}}}\n",
        .{ required.len, missing },
    );
    const stdout = GetStdHandle(-11);
    var written: u32 = 0;
    _ = WriteFile(stdout, msg.ptr, @intCast(msg.len), &written, null);
}
