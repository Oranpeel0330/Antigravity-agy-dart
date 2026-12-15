#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/*
 * agy-dart-hook: ultra-light standalone Windows C fast-path front-end for
 * `agy-dart hook pre-tool-use`.
 *
 * Parity contract with internal/hooks/{call,pre_tool_use,verdict}.go:
 * - Intercepts ONLY `pre-tool-use` when the payload is valid JSON <= 64 KiB
 *   and the normalized tool name is outside the 6 guarded tools
 *   (read, read_file, view_file, bash, pwsh, run_command).
 * - Emits exact dialect-matched Allow JSON (`{}` for Claude Code,
 *   `{"decision":"allow"}` for Antigravity) with 0 bytes on stderr.
 * - For all guarded tools, other hook events, large/malformed payloads, or
 *   when AGY_DART_HOOK_FAST_C=0, transparently forwards raw stdin bytes and
 *   command-line arguments to the sibling Go binary (`agy-dart-go.exe` or
 *   `agy-dart.exe`) and relays its exact stdout, stderr, and exit code.
 */

#define FAST_BUF_CAP 65536
#define NAME_CAP 256

static int ascii_eq_ci(const char *a, const char *b) {
    while (*a && *b) {
        if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) {
            return 0;
        }
        a++;
        b++;
    }
    return *a == '\0' && *b == '\0';
}

static void skip_ws(const char *s, size_t n, size_t *pos) {
    while (*pos < n) {
        unsigned char c = (unsigned char)s[*pos];
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
            (*pos)++;
        } else {
            break;
        }
    }
}

/* Parse a JSON string starting at s[*pos] == '"'. Writes decoded bytes into out
 * (if out != NULL). Returns 1 on valid string, 0 on malformed/unterminated. */
static int parse_json_string(const char *s, size_t n, size_t *pos, char *out, size_t out_cap) {
    if (*pos >= n || s[*pos] != '"') {
        return 0;
    }
    (*pos)++;
    size_t o = 0;
    while (*pos < n) {
        char c = s[(*pos)++];
        if (c == '"') {
            if (out && out_cap > 0) {
                out[o] = '\0';
            }
            return 1;
        }
        if (c == '\\') {
            if (*pos >= n) {
                return 0;
            }
            char esc = s[(*pos)++];
            char decoded = esc;
            switch (esc) {
                case '"':  decoded = '"';  break;
                case '\\': decoded = '\\'; break;
                case '/':  decoded = '/';  break;
                case 'b':  decoded = '\b'; break;
                case 'f':  decoded = '\f'; break;
                case 'n':  decoded = '\n'; break;
                case 'r':  decoded = '\r'; break;
                case 't':  decoded = '\t'; break;
                case 'u':
                    /* Conservatively fall back to Go if \uXXXX appears in a captured key/name. */
                    if (*pos + 4 > n) {
                        return 0;
                    }
                    if (out != NULL) {
                        return 0;
                    }
                    *pos += 4;
                    continue;
                default:
                    return 0;
            }
            if (out && o + 1 < out_cap) {
                out[o++] = decoded;
            }
            continue;
        }
        if ((unsigned char)c < 0x20) {
            return 0;
        }
        if (out && o + 1 < out_cap) {
            out[o++] = c;
        }
    }
    return 0;
}

/* Skip any valid JSON value at s[*pos]. Returns 1 on success, 0 on syntax error. */
static int skip_json_value(const char *s, size_t n, size_t *pos, int depth) {
    if (depth > 64) {
        return 0;
    }
    skip_ws(s, n, pos);
    if (*pos >= n) {
        return 0;
    }
    char c = s[*pos];
    if (c == '"') {
        return parse_json_string(s, n, pos, NULL, 0);
    }
    if (c == '{') {
        (*pos)++;
        skip_ws(s, n, pos);
        if (*pos < n && s[*pos] == '}') {
            (*pos)++;
            return 1;
        }
        for (;;) {
            skip_ws(s, n, pos);
            if (!parse_json_string(s, n, pos, NULL, 0)) {
                return 0;
            }
            skip_ws(s, n, pos);
            if (*pos >= n || s[*pos] != ':') {
                return 0;
            }
            (*pos)++;
            if (!skip_json_value(s, n, pos, depth + 1)) {
                return 0;
            }
            skip_ws(s, n, pos);
            if (*pos >= n) {
                return 0;
            }
            if (s[*pos] == ',') {
                (*pos)++;
                continue;
            }
            if (s[*pos] == '}') {
                (*pos)++;
                return 1;
            }
            return 0;
        }
    }
    if (c == '[') {
        (*pos)++;
        skip_ws(s, n, pos);
        if (*pos < n && s[*pos] == ']') {
            (*pos)++;
            return 1;
        }
        for (;;) {
            if (!skip_json_value(s, n, pos, depth + 1)) {
                return 0;
            }
            skip_ws(s, n, pos);
            if (*pos >= n) {
                return 0;
            }
            if (s[*pos] == ',') {
                (*pos)++;
                continue;
            }
            if (s[*pos] == ']') {
                (*pos)++;
                return 1;
            }
            return 0;
        }
    }
    if (c == 't' && *pos + 4 <= n && memcmp(s + *pos, "true", 4) == 0) {
        *pos += 4;
        return 1;
    }
    if (c == 'f' && *pos + 5 <= n && memcmp(s + *pos, "false", 5) == 0) {
        *pos += 5;
        return 1;
    }
    if (c == 'n' && *pos + 4 <= n && memcmp(s + *pos, "null", 4) == 0) {
        *pos += 4;
        return 1;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
        if (c == '-') {
            (*pos)++;
        }
        if (*pos >= n || s[*pos] < '0' || s[*pos] > '9') {
            return 0;
        }
        while (*pos < n && s[*pos] >= '0' && s[*pos] <= '9') {
            (*pos)++;
        }
        if (*pos < n && s[*pos] == '.') {
            (*pos)++;
            if (*pos >= n || s[*pos] < '0' || s[*pos] > '9') {
                return 0;
            }
            while (*pos < n && s[*pos] >= '0' && s[*pos] <= '9') {
                (*pos)++;
            }
        }
        if (*pos < n && (s[*pos] == 'e' || s[*pos] == 'E')) {
            (*pos)++;
            if (*pos < n && (s[*pos] == '+' || s[*pos] == '-')) {
                (*pos)++;
            }
            if (*pos >= n || s[*pos] < '0' || s[*pos] > '9') {
                return 0;
            }
            while (*pos < n && s[*pos] >= '0' && s[*pos] <= '9') {
                (*pos)++;
            }
        }
        return 1;
    }
    return 0;
}

typedef struct {
    int has_hook_event_name;
    int has_tool_call_obj;
    int has_tool_name;
    char tool_call_name[NAME_CAP];
    char tool_name[NAME_CAP];
} HookMeta;

/* Parse top-level JSON object and extract exact fields needed for PreToolUse fast-path.
 * Returns 1 if the entire payload is a valid JSON object, 0 otherwise. */
static int parse_hook_meta(const char *s, size_t n, HookMeta *out) {
    memset(out, 0, sizeof(*out));
    size_t pos = 0;
    /* Strip UTF-8 BOM if present. */
    if (n >= 3 && (unsigned char)s[0] == 0xEF && (unsigned char)s[1] == 0xBB && (unsigned char)s[2] == 0xBF) {
        pos = 3;
    }
    skip_ws(s, n, &pos);
    if (pos >= n || s[pos] != '{') {
        return 0;
    }
    pos++;
    skip_ws(s, n, &pos);
    if (pos < n && s[pos] == '}') {
        pos++;
        skip_ws(s, n, &pos);
        return pos == n;
    }

    for (;;) {
        char key[NAME_CAP];
        skip_ws(s, n, &pos);
        if (!parse_json_string(s, n, &pos, key, sizeof(key))) {
            return 0;
        }
        skip_ws(s, n, &pos);
        if (pos >= n || s[pos] != ':') {
            return 0;
        }
        pos++;
        skip_ws(s, n, &pos);
        if (pos >= n) {
            return 0;
        }

        if (strcmp(key, "hook_event_name") == 0) {
            out->has_hook_event_name = 1;
            if (!skip_json_value(s, n, &pos, 1)) {
                return 0;
            }
        } else if (strcmp(key, "tool_name") == 0) {
            if (s[pos] == '"') {
                if (!parse_json_string(s, n, &pos, out->tool_name, sizeof(out->tool_name))) {
                    return 0;
                }
                out->has_tool_name = 1;
            } else {
                if (!skip_json_value(s, n, &pos, 1)) {
                    return 0;
                }
            }
        } else if (strcmp(key, "toolCall") == 0 && s[pos] == '{') {
            out->has_tool_call_obj = 1;
            pos++;
            skip_ws(s, n, &pos);
            if (pos < n && s[pos] == '}') {
                pos++;
            } else {
                for (;;) {
                    char subkey[NAME_CAP];
                    skip_ws(s, n, &pos);
                    if (!parse_json_string(s, n, &pos, subkey, sizeof(subkey))) {
                        return 0;
                    }
                    skip_ws(s, n, &pos);
                    if (pos >= n || s[pos] != ':') {
                        return 0;
                    }
                    pos++;
                    skip_ws(s, n, &pos);
                    if (strcmp(subkey, "name") == 0 && pos < n && s[pos] == '"') {
                        if (!parse_json_string(s, n, &pos, out->tool_call_name, sizeof(out->tool_call_name))) {
                            return 0;
                        }
                    } else {
                        if (!skip_json_value(s, n, &pos, 2)) {
                            return 0;
                        }
                    }
                    skip_ws(s, n, &pos);
                    if (pos >= n) {
                        return 0;
                    }
                    if (s[pos] == ',') {
                        pos++;
                        continue;
                    }
                    if (s[pos] == '}') {
                        pos++;
                        break;
                    }
                    return 0;
                }
            }
        } else {
            if (!skip_json_value(s, n, &pos, 1)) {
                return 0;
            }
        }

        skip_ws(s, n, &pos);
        if (pos >= n) {
            return 0;
        }
        if (s[pos] == ',') {
            pos++;
            continue;
        }
        if (s[pos] == '}') {
            pos++;
            break;
        }
        return 0;
    }

    skip_ws(s, n, &pos);
    return pos == n;
}

static int is_guarded_pre_tool(const char *name) {
    if (!name || name[0] == '\0') {
        return 0;
    }
    return ascii_eq_ci(name, "read") ||
           ascii_eq_ci(name, "read_file") ||
           ascii_eq_ci(name, "view_file") ||
           ascii_eq_ci(name, "bash") ||
           ascii_eq_ci(name, "pwsh") ||
           ascii_eq_ci(name, "run_command");
}

static int file_exists_w(const wchar_t *path) {
    DWORD attr = GetFileAttributesW(path);
    return attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY) == 0;
}

static int resolve_go_binary(wchar_t *out, DWORD out_cap) {
    DWORD env_len = GetEnvironmentVariableW(L"AGY_DART_GO_BIN", out, out_cap);
    if (env_len > 0 && env_len < out_cap && file_exists_w(out)) {
        return 1;
    }
    wchar_t self_path[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, self_path, (DWORD)(sizeof(self_path) / sizeof(self_path[0])));
    if (n == 0 || n >= sizeof(self_path) / sizeof(self_path[0])) {
        return 0;
    }
    wchar_t *slash = wcsrchr(self_path, L'\\');
    if (!slash) {
        return 0;
    }
    *(slash + 1) = L'\0';

    const wchar_t *candidates[] = { L"agy-dart-go.exe", L"agy-dart.exe" };
    for (size_t i = 0; i < sizeof(candidates) / sizeof(candidates[0]); i++) {
        if (wcslen(self_path) + wcslen(candidates[i]) + 1 < out_cap) {
            wcscpy_s(out, out_cap, self_path);
            wcscat_s(out, out_cap, candidates[i]);
            if (file_exists_w(out)) {
                return 1;
            }
        }
    }
    return 0;
}

static void append_quoted_w(wchar_t *dst, size_t cap, const wchar_t *arg) {
    size_t len = wcslen(dst);
    if (len > 0 && len + 1 < cap) {
        dst[len++] = L' ';
        dst[len] = L'\0';
    }
    int need_quotes = (arg[0] == L'\0');
    for (const wchar_t *p = arg; *p; p++) {
        if (*p == L' ' || *p == L'\t' || *p == L'"') {
            need_quotes = 1;
            break;
        }
    }
    if (!need_quotes) {
        wcscat_s(dst, cap, arg);
        return;
    }
    if (len + 1 < cap) {
        dst[len++] = L'"';
    }
    for (const wchar_t *p = arg; *p && len + 2 < cap; p++) {
        if (*p == L'"') {
            dst[len++] = L'\\';
            dst[len++] = L'"';
        } else {
            dst[len++] = *p;
        }
    }
    if (len + 1 < cap) {
        dst[len++] = L'"';
    }
    dst[len] = L'\0';
}

static int forward_to_go(int argc, wchar_t **argv, int inject_hook_verb, const char *buf, size_t buf_len, int stdin_eof) {
    wchar_t go_bin[MAX_PATH * 2];
    if (!resolve_go_binary(go_bin, (DWORD)(sizeof(go_bin) / sizeof(go_bin[0])))) {
        /* Fail-open with empty JSON object and 0-byte stderr. */
        DWORD nw = 0;
        WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "{}\n", 3, &nw, NULL);
        return 0;
    }

    wchar_t cmdline[8192];
    cmdline[0] = L'\0';
    append_quoted_w(cmdline, sizeof(cmdline) / sizeof(cmdline[0]), go_bin);
    if (inject_hook_verb) {
        append_quoted_w(cmdline, sizeof(cmdline) / sizeof(cmdline[0]), L"hook");
    }
    for (int i = 1; i < argc; i++) {
        append_quoted_w(cmdline, sizeof(cmdline) / sizeof(cmdline[0]), argv[i]);
    }

    SECURITY_ATTRIBUTES sa;
    memset(&sa, 0, sizeof(sa));
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE pipe_r = NULL, pipe_w = NULL;
    if (!CreatePipe(&pipe_r, &pipe_w, &sa, 0)) {
        DWORD nw = 0;
        WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "{}\n", 3, &nw, NULL);
        return 0;
    }
    SetHandleInformation(pipe_w, HANDLE_FLAG_INHERIT, 0);

    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    memset(&pi, 0, sizeof(pi));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = pipe_r;
    si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);

    if (!CreateProcessW(go_bin, cmdline, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) {
        CloseHandle(pipe_r);
        CloseHandle(pipe_w);
        DWORD nw = 0;
        WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "{}\n", 3, &nw, NULL);
        return 0;
    }
    CloseHandle(pipe_r);

    size_t sent = 0;
    while (sent < buf_len) {
        DWORD nw = 0;
        if (!WriteFile(pipe_w, buf + sent, (DWORD)(buf_len - sent), &nw, NULL) || nw == 0) {
            break;
        }
        sent += nw;
    }
    if (!stdin_eof) {
        HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
        char chunk[16384];
        DWORD nr = 0;
        while (ReadFile(hIn, chunk, sizeof(chunk), &nr, NULL) && nr > 0) {
            DWORD off = 0;
            while (off < nr) {
                DWORD nw = 0;
                if (!WriteFile(pipe_w, chunk + off, nr - off, &nw, NULL) || nw == 0) {
                    break;
                }
                off += nw;
            }
        }
    }
    CloseHandle(pipe_w);

    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD exit_code = 0;
    GetExitCodeProcess(pi.hProcess, &exit_code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return (int)exit_code;
}

static int is_pre_tool_use_invocation(int argc, wchar_t **argv, int *needs_hook_verb) {
    *needs_hook_verb = 0;
    if (argc == 3 && _wcsicmp(argv[1], L"hook") == 0 && _wcsicmp(argv[2], L"pre-tool-use") == 0) {
        return 1;
    }
    if (argc == 2 && _wcsicmp(argv[1], L"pre-tool-use") == 0) {
        *needs_hook_verb = 1;
        return 1;
    }
    return 0;
}

static int env_equals_ci(const wchar_t *name, const wchar_t *expected) {
    wchar_t val[64];
    DWORD n = GetEnvironmentVariableW(name, val, (DWORD)(sizeof(val) / sizeof(val[0])));
    if (n == 0 || n >= sizeof(val) / sizeof(val[0])) {
        return 0;
    }
    return _wcsicmp(val, expected) == 0;
}

int wmain(int argc, wchar_t **argv) {
    int needs_hook_verb = 0;
    int is_pre = is_pre_tool_use_invocation(argc, argv, &needs_hook_verb);

    if (!is_pre || env_equals_ci(L"AGY_DART_HOOK_FAST_C", L"0")) {
        /* If user passed a bare hook event like `post-tool-use`, inject `hook`. */
        int inject = needs_hook_verb;
        if (!is_pre && argc >= 2 &&
            (_wcsicmp(argv[1], L"post-tool-use") == 0 ||
             _wcsicmp(argv[1], L"pre-invocation") == 0 ||
             _wcsicmp(argv[1], L"session-start") == 0 ||
             _wcsicmp(argv[1], L"stop") == 0)) {
            inject = 1;
        }
        return forward_to_go(argc, argv, inject, NULL, 0, 0);
    }

    static char buf[FAST_BUF_CAP];
    size_t total = 0;
    int stdin_eof = 0;
    HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
    while (total < sizeof(buf)) {
        DWORD nr = 0;
        BOOL ok = ReadFile(hIn, buf + total, (DWORD)(sizeof(buf) - total), &nr, NULL);
        if (!ok || nr == 0) {
            stdin_eof = 1;
            break;
        }
        total += nr;
    }

    if (!stdin_eof) {
        /* Payload exceeded 64 KiB; stream the entire payload cleanly to Go. */
        return forward_to_go(argc, argv, needs_hook_verb, buf, total, 0);
    }

    HookMeta meta;
    if (!parse_hook_meta(buf, total, &meta)) {
        return forward_to_go(argc, argv, needs_hook_verb, buf, total, 1);
    }

    const char *effective_tool = NULL;
    if (meta.has_tool_call_obj) {
        if (meta.tool_call_name[0] == '\0') {
            return forward_to_go(argc, argv, needs_hook_verb, buf, total, 1);
        }
        effective_tool = meta.tool_call_name;
    } else if (meta.has_tool_name) {
        if (meta.tool_name[0] == '\0') {
            return forward_to_go(argc, argv, needs_hook_verb, buf, total, 1);
        }
        effective_tool = meta.tool_name;
    } else {
        /* Valid JSON object with no toolCall/tool_name -> Go PreToolUse Fast returns Allow(). */
        effective_tool = NULL;
    }

    if (effective_tool != NULL && is_guarded_pre_tool(effective_tool)) {
        return forward_to_go(argc, argv, needs_hook_verb, buf, total, 1);
    }

    int is_claude = meta.has_hook_event_name ||
                    env_equals_ci(L"AGY_DART_HOOK_PROTOCOL", L"claude-code") ||
                    (!meta.has_tool_call_obj && meta.has_tool_name);

    const char *reply = is_claude ? "{}\n" : "{\"decision\":\"allow\"}\n";
    DWORD nw = 0;
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), reply, (DWORD)strlen(reply), &nw, NULL);
    return 0;
}
