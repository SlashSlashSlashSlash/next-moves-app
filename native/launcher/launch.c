#define _WIN32_WINNT 0x0601
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Next Moves — Native Windows App Launcher & Loading Splash
 * Strictly Non-Trading (TRADE_EXECUTION_ENABLED = false).
 * Boots local Next Moves server if in workspace, warms up ML/history endpoint,
 * surfaces explicit errors if anything fails, and opens a standalone app window (--app=URL).
 */

static HWND g_splash = NULL;
static int g_progress = 10;
static char g_status[256] = "Initializing Next Moves AI & local runtime...";
static char g_error[512] = "";

static void set_cwd_to_exe_dir(void) {
    char exe_path[MAX_PATH];
    DWORD len = GetModuleFileNameA(NULL, exe_path, MAX_PATH);
    if (len == 0 || len >= MAX_PATH) return;
    char *last_slash = strrchr(exe_path, '\\');
    if (last_slash) {
        *last_slash = '\0';
        SetCurrentDirectoryA(exe_path);
    }
}

static int file_exists(const char *path) {
    DWORD attrs = GetFileAttributesA(path);
    return (attrs != INVALID_FILE_ATTRIBUTES) && !(attrs & FILE_ATTRIBUTE_DIRECTORY);
}

static int dir_exists(const char *path) {
    DWORD attrs = GetFileAttributesA(path);
    return (attrs != INVALID_FILE_ATTRIBUTES) && (attrs & FILE_ATTRIBUTE_DIRECTORY);
}

static void show_error_and_exit(const char *msg) {
    snprintf(g_error, sizeof(g_error), "%s", msg);
    snprintf(g_status, sizeof(g_status), "Launch failed — see error details");
    g_progress = 100;
    if (g_splash) InvalidateRect(g_splash, NULL, FALSE);
    MessageBoxA(g_splash, msg, "Next Moves Launcher Error", MB_OK | MB_ICONERROR | MB_TOPMOST);
    if (g_splash) PostMessageA(g_splash, WM_CLOSE, 0, 0);
}

static int extract_desk_url(char *out_url, size_t out_cap) {
    const char *files[] = { "desk-config.json", "main.js" };
    for (int fi = 0; fi < 2; fi++) {
        FILE *f = fopen(files[fi], "rb");
        if (!f) continue;
        char buf[4096];
        size_t n = fread(buf, 1, sizeof(buf) - 1, f);
        fclose(f);
        buf[n] = '\0';
        const char *p = strstr(buf, "http://");
        if (!p) p = strstr(buf, "https://");
        if (p) {
            size_t i = 0;
            while (p[i] && p[i] != '"' && p[i] != '\'' && p[i] != '\n' && p[i] != '\r' && i + 1 < out_cap) {
                out_url[i] = p[i];
                i++;
            }
            out_url[i] = '\0';
            if (i > 8) return 1;
        }
    }
    return 0;
}

static int is_port_open(const char *host, int port) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 0;
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        WSACleanup();
        return 0;
    }
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((u_short)port);
    addr.sin_addr.s_addr = inet_addr(host);
    int ok = (connect(s, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    closesocket(s);
    WSACleanup();
    return ok;
}

static int http_get_ok(const char *host, int port, const char *path) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 0;
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        WSACleanup();
        return 0;
    }
    DWORD tv = 3000;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&tv, sizeof(tv));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&tv, sizeof(tv));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((u_short)port);
    addr.sin_addr.s_addr = inet_addr(host);
    if (connect(s, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
        closesocket(s);
        WSACleanup();
        return 0;
    }

    char req[512];
    snprintf(req, sizeof(req), "GET %s HTTP/1.1\r\nHost: %s:%d\r\nConnection: close\r\n\r\n", path, host, port);
    send(s, req, (int)strlen(req), 0);

    char resp[256];
    int n = recv(s, resp, sizeof(resp) - 1, 0);
    closesocket(s);
    WSACleanup();
    if (n <= 0) return 0;
    resp[n] = '\0';
    return (strstr(resp, "200") != NULL);
}

static void launch_app_window(const char *url) {
    char args[1024];
    snprintf(args, sizeof(args), "--app=%s --window-size=1360,880", url);

    const char *edge_paths[] = {
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    };
    for (int i = 0; i < 2; i++) {
        if (file_exists(edge_paths[i])) {
            ShellExecuteA(NULL, "open", edge_paths[i], args, NULL, SW_SHOWNORMAL);
            return;
        }
    }

    const char *chrome_paths[] = {
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    };
    for (int i = 0; i < 2; i++) {
        if (file_exists(chrome_paths[i])) {
            ShellExecuteA(NULL, "open", chrome_paths[i], args, NULL, SW_SHOWNORMAL);
            return;
        }
    }

    ShellExecuteA(NULL, "open", url, NULL, NULL, SW_SHOWNORMAL);
}

static DWORD WINAPI worker_thread(LPVOID lpParam) {
    (void)lpParam;
    char target_url[512] = "http://127.0.0.1:3000";

    if (file_exists("..\\..\\package.json")) {
        SetCurrentDirectoryA("..\\..");

        if (!dir_exists("node_modules")) {
            show_error_and_exit("Missing node_modules in Next-moves-main. Run 'npm install' once before launching.");
            return 1;
        }

        if (!is_port_open("127.0.0.1", 3000)) {
            snprintf(g_status, sizeof(g_status), "Starting local Next Moves server...");
            g_progress = 25;
            if (g_splash) InvalidateRect(g_splash, NULL, FALSE);

            STARTUPINFOA si;
            PROCESS_INFORMATION pi;
            memset(&si, 0, sizeof(si));
            memset(&pi, 0, sizeof(pi));
            si.cb = sizeof(si);
            si.dwFlags = STARTF_USESHOWWINDOW;
            si.wShowWindow = SW_HIDE;

            char cmd[512];
            if (dir_exists(".next")) {
                snprintf(cmd, sizeof(cmd), "cmd.exe /c node node_modules\\next\\dist\\bin\\next start -p 3000");
            } else {
                snprintf(cmd, sizeof(cmd), "cmd.exe /c npm.cmd run dev");
            }
            if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) {
                show_error_and_exit("Failed to start Node.js / Next.js process. Verify Node.js is installed on PATH.");
                return 1;
            }
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);

            int bound = 0;
            for (int step = 0; step < 50; step++) {
                if (is_port_open("127.0.0.1", 3000)) {
                    bound = 1;
                    break;
                }
                g_progress = 25 + (step < 40 ? step : 40);
                snprintf(g_status, sizeof(g_status), "Booting local Next Moves server (%ds)...", (step + 1) / 2);
                if (g_splash) InvalidateRect(g_splash, NULL, FALSE);
                Sleep(500);
            }
            if (!bound) {
                show_error_and_exit("Timed out waiting for local server on 127.0.0.1:3000.");
                return 1;
            }
        }

        snprintf(g_status, sizeof(g_status), "Preloading 9-node AI swarm & historical bars...");
        g_progress = 78;
        if (g_splash) InvalidateRect(g_splash, NULL, FALSE);
        http_get_ok("127.0.0.1", 3000, "/api/history?symbol=BTCUSDT&country=United%20States");
    } else {
        if (!extract_desk_url(target_url, sizeof(target_url))) {
            show_error_and_exit("Could not locate desk-config.json or local Next Moves workspace.");
            return 1;
        }
        snprintf(g_status, sizeof(g_status), "Connecting to Next Moves Desk...");
        g_progress = 75;
        if (g_splash) InvalidateRect(g_splash, NULL, FALSE);
        Sleep(350);
    }

    g_progress = 100;
    snprintf(g_status, sizeof(g_status), "Opening Next Moves App Window...");
    if (g_splash) InvalidateRect(g_splash, NULL, FALSE);
    Sleep(200);

    launch_app_window(target_url);
    if (g_splash) PostMessageA(g_splash, WM_CLOSE, 0, 0);
    return 0;
}

static LRESULT CALLBACK SplashProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
        case WM_PAINT: {
            PAINTSTRUCT ps;
            HDC hdc = BeginPaint(hwnd, &ps);
            RECT rc;
            GetClientRect(hwnd, &rc);

            HBRUSH bg = CreateSolidBrush(RGB(246, 245, 240));
            FillRect(hdc, &rc, bg);
            DeleteObject(bg);

            HPEN borderPen = CreatePen(PS_SOLID, 1, RGB(220, 218, 210));
            HGDIOBJ oldPen = SelectObject(hdc, borderPen);
            HGDIOBJ oldBrush = SelectObject(hdc, GetStockObject(NULL_BRUSH));
            RoundRect(hdc, 1, 1, rc.right - 1, rc.bottom - 1, 20, 20);
            SelectObject(hdc, oldBrush);
            SelectObject(hdc, oldPen);
            DeleteObject(borderPen);

            SetBkMode(hdc, TRANSPARENT);
            HFONT titleFont = CreateFontA(28, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, "Georgia");
            HFONT subFont = CreateFontA(14, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, "Segoe UI");

            HGDIOBJ oldFont = SelectObject(hdc, titleFont);
            SetTextColor(hdc, RGB(18, 18, 18));
            RECT titleRc = { 28, 30, rc.right - 28, 68 };
            DrawTextA(hdc, "Next Moves", -1, &titleRc, DT_LEFT | DT_SINGLELINE);

            SelectObject(hdc, subFont);
            SetTextColor(hdc, g_error[0] ? RGB(185, 28, 28) : RGB(90, 90, 90));
            RECT subRc = { 28, 72, rc.right - 28, 100 };
            DrawTextA(hdc, g_error[0] ? g_error : g_status, -1, &subRc, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);

            RECT track = { 28, 118, rc.right - 28, 128 };
            HBRUSH trackBr = CreateSolidBrush(RGB(232, 230, 224));
            FillRect(hdc, &track, trackBr);
            DeleteObject(trackBr);

            int fillW = ((track.right - track.left) * g_progress) / 100;
            RECT fillRc = { track.left, track.top, track.left + fillW, track.bottom };
            HBRUSH fillBr = CreateSolidBrush(g_error[0] ? RGB(185, 28, 28) : RGB(109, 40, 217));
            FillRect(hdc, &fillRc, fillBr);
            DeleteObject(fillBr);

            SelectObject(hdc, oldFont);
            DeleteObject(titleFont);
            DeleteObject(subFont);
            EndPaint(hwnd, &ps);
            return 0;
        }
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcA(hwnd, msg, wp, lp);
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmd, int nShow) {
    (void)hPrev;
    (void)lpCmd;
    (void)nShow;
    set_cwd_to_exe_dir();

    WNDCLASSA wc;
    memset(&wc, 0, sizeof(wc));
    wc.lpfnWndProc = SplashProc;
    wc.hInstance = hInst;
    wc.lpszClassName = "NextMovesSplash";
    wc.hIcon = LoadIconA(hInst, MAKEINTRESOURCEA(1));
    wc.hCursor = LoadCursorA(NULL, IDC_ARROW);
    RegisterClassA(&wc);

    int w = 440, h = 166;
    int sx = (GetSystemMetrics(SM_CXSCREEN) - w) / 2;
    int sy = (GetSystemMetrics(SM_CYSCREEN) - h) / 2;
    g_splash = CreateWindowExA(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, "NextMovesSplash", "Next Moves",
        WS_POPUP | WS_VISIBLE, sx, sy, w, h, NULL, NULL, hInst, NULL);

    HRGN rgn = CreateRoundRectRgn(0, 0, w, h, 20, 20);
    SetWindowRgn(g_splash, rgn, TRUE);

    HANDLE th = CreateThread(NULL, 0, worker_thread, NULL, 0, NULL);
    if (th) CloseHandle(th);

    MSG msg;
    while (GetMessageA(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageA(&msg);
    }
    return 0;
}
