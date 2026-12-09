//go:build windows

package sidecar

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"syscall"
	"unsafe"
)

const swRestore = 9

var (
	user32DLL                = syscall.NewLazyDLL("user32.dll")
	procEnumWindows          = user32DLL.NewProc("EnumWindows")
	procIsWindowVisible      = user32DLL.NewProc("IsWindowVisible")
	procGetWindowTextW       = user32DLL.NewProc("GetWindowTextW")
	procGetWindowTextLengthW = user32DLL.NewProc("GetWindowTextLengthW")
	procIsIconic             = user32DLL.NewProc("IsIconic")
	procShowWindow           = user32DLL.NewProc("ShowWindow")
	procSetForegroundWindow  = user32DLL.NewProc("SetForegroundWindow")

	enumWindowsMu    sync.Mutex
	activeEnumState  *enumWindowState
	enumWindowsCbPtr = syscall.NewCallback(enumWindowsCallback)
)

type enumWindowState struct {
	needleLower string
	hwnd        uintptr
}

func enumWindowsCallback(hwnd, _ uintptr) uintptr {
	st := activeEnumState
	if st == nil {
		return 0
	}
	vis, _, _ := procIsWindowVisible.Call(hwnd)
	if vis == 0 {
		return 1
	}
	length, _, _ := procGetWindowTextLengthW.Call(hwnd)
	if length == 0 {
		return 1
	}
	bufLen := int(length) + 1
	if bufLen > 1024 {
		bufLen = 1024
	}
	buf := make([]uint16, bufLen)
	n, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n == 0 {
		return 1
	}
	title := syscall.UTF16ToString(buf[:n])
	if strings.Contains(strings.ToLower(title), st.needleLower) {
		st.hwnd = hwnd
		return 0
	}
	return 1
}

func focusWindow(ctx context.Context, titleHint string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	hint := strings.TrimSpace(titleHint)
	if hint == "" {
		hint = "Antigravity"
	}

	enumWindowsMu.Lock()
	st := &enumWindowState{needleLower: strings.ToLower(hint)}
	activeEnumState = st
	_, _, _ = procEnumWindows.Call(enumWindowsCbPtr, 0)
	activeEnumState = nil
	enumWindowsMu.Unlock()

	if st.hwnd == 0 {
		return fmt.Errorf("no matching window found for %q", hint)
	}
	if iconic, _, _ := procIsIconic.Call(st.hwnd); iconic != 0 {
		_, _, _ = procShowWindow.Call(st.hwnd, swRestore)
	}
	_, _, _ = procSetForegroundWindow.Call(st.hwnd)
	return nil
}
