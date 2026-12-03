"""Fixes the 'stuck on next_moves_core.exe' loading screen in native/desktop_app/MainWindow.xaml.cs.

Run from the repo root:   python apply_loading_fix.py
(or pass the path to MainWindow.xaml.cs as the first argument)

Every edit must match exactly once, otherwise NOTHING is written. A .bak copy is kept.
"""
import pathlib
import shutil
import sys

path = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "native/desktop_app/MainWindow.xaml.cs")
if not path.exists():
    sys.exit(f"Can't find {path}. Run this from the repo root or pass the file path.")

raw = path.read_bytes()
has_bom = raw.startswith(b"\xef\xbb\xbf")
text = raw.decode("utf-8-sig")
uses_crlf = "\r\n" in text
text = text.replace("\r\n", "\n")

if "TimedOutExitCode" in text:
    sys.exit("Already applied - nothing to do.")

EDITS = []

# 1. Honest status text for the step that used to hang.
EDITS.append((
    r'''"Running next_moves_core.exe pretrain (zero online LLMs)");''',
    r'''"Health-checking next_moves_core.exe (zero online LLMs)");''',
))

# 2. forge_core.exe: bounded wait; a timeout is a skipped check, not a fatal error.
EDITS.append((
    r'''            var forgeRes = await RunProcessCaptureAsync(forgeExe, $"analyze \"{_workspaceRoot}\"", _workspaceRoot);
            if (forgeRes.ExitCode != 0)''',
    r'''            var forgeRes = await RunProcessCaptureAsync(forgeExe, $"analyze \"{_workspaceRoot}\"", _workspaceRoot, 8);
            if (forgeRes.ExitCode != 0 && forgeRes.ExitCode != TimedOutExitCode)''',
))

# 3. fuse_runtime.exe: same.
EDITS.append((
    r'''            var fuseRes = await RunProcessCaptureAsync(fuseExe, $"\"{_workspaceRoot}\"", _workspaceRoot);
            if (fuseRes.ExitCode != 0)''',
    r'''            var fuseRes = await RunProcessCaptureAsync(fuseExe, $"\"{_workspaceRoot}\"", _workspaceRoot, 8);
            if (fuseRes.ExitCode != 0 && fuseRes.ExitCode != TimedOutExitCode)''',
))

# 4. The actual hang: `pretrain` reads stdin to EOF and needs market bars. Health-check instead.
EDITS.append((
    r'''        var res = await RunProcessCaptureAsync(coreExe, "pretrain", _workspaceRoot);
        if (res.ExitCode != 0)
            throw new InvalidOperationException($"next_moves_core.exe pretrain failed ({res.ExitCode}): {res.StdErr}");''',
    r'''        // `pretrain` needs real market bars on stdin (none exist yet at this stage) and the binary
        // reads stdin to EOF, which blocked startup forever. Only health-check it here; real
        // pretraining runs later through the local API / SQLite store.
        var res = await RunProcessCaptureAsync(coreExe, "--help", _workspaceRoot, 10);
        if (res.ExitCode != 0)
            throw new InvalidOperationException($"next_moves_core.exe health check failed: {res.StdErr}");''',
))

# 5. Process helper: close stdin, enforce a timeout, clear error if the program isn't installed.
EDITS.append((
    r'''    private static async Task<(int ExitCode, string StdOut, string StdErr)> RunProcessCaptureAsync(
        string fileName, string arguments, string workingDir)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            WorkingDirectory = workingDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {fileName}");
        var stdoutTask = proc.StandardOutput.ReadToEndAsync();
        var stderrTask = proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync();
        return (proc.ExitCode, await stdoutTask, await stderrTask);
    }''',
    r'''    private const int TimedOutExitCode = int.MinValue;

    private static Process StartProcessOrThrow(ProcessStartInfo psi)
    {
        try
        {
            return Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {psi.FileName}");
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            throw new InvalidOperationException(
                $"Could not start '{psi.FileName}'. Is it installed and on PATH? ({ex.Message})", ex);
        }
    }

    private static async Task<(int ExitCode, string StdOut, string StdErr)> RunProcessCaptureAsync(
        string fileName, string arguments, string workingDir, int timeoutSeconds = 15)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            WorkingDirectory = workingDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using var proc = StartProcessOrThrow(psi);

        // Close stdin immediately so tools that read stdin to EOF get empty input instead of
        // blocking forever.
        try { proc.StandardInput.Close(); } catch { }

        var stdoutTask = proc.StandardOutput.ReadToEndAsync();
        var stderrTask = proc.StandardError.ReadToEndAsync();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(timeoutSeconds));
        try
        {
            await proc.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
            return (TimedOutExitCode, "", $"{System.IO.Path.GetFileName(fileName)} timed out after {timeoutSeconds}s");
        }
        return (proc.ExitCode, await stdoutTask, await stderrTask);
    }''',
))

# 6. Same safety for the stdin-writing helper (python save): drain output, bounded wait.
EDITS.append((
    r'''        using var proc = Process.Start(psi);
        if (proc == null) return;
        await proc.StandardInput.WriteAsync(stdinPayload);
        proc.StandardInput.Close();
        await proc.WaitForExitAsync();
    }''',
    r'''        using var proc = Process.Start(psi);
        if (proc == null) return;
        // Drain output so a chatty child can't fill the pipe and deadlock.
        _ = proc.StandardOutput.ReadToEndAsync();
        _ = proc.StandardError.ReadToEndAsync();
        await proc.StandardInput.WriteAsync(stdinPayload);
        proc.StandardInput.Close();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            await proc.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
        }
    }''',
))

patched = text
for i, (old, new) in enumerate(EDITS, 1):
    n = patched.count(old)
    if n != 1:
        sys.exit(f"Edit {i}: expected exactly 1 match, found {n}. "
                 "Your MainWindow.xaml.cs differs from what this script expects - nothing was written.")
    patched = patched.replace(old, new)

if uses_crlf:
    patched = patched.replace("\n", "\r\n")
out = patched.encode("utf-8")
if has_bom:
    out = b"\xef\xbb\xbf" + out

shutil.copyfile(path, str(path) + ".bak")
path.write_bytes(out)
print(f"Patched {path} ({len(EDITS)} edits). Backup: {path}.bak")
