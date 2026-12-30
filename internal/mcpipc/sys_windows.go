//go:build windows

package mcpipc

import (
	"os"
	"os/exec"
	"sync"
	"syscall"
	"unsafe"
)

const (
	stdErrorHandle          = ^uintptr(12 - 1)
	stillActive             = 259
	processQueryLimitedInfo = 0x1000
	errorAccessDenied       = syscall.Errno(5)
	createNewProcessGroup   = 0x00000200
	createNoWindow          = 0x08000000
	createBreakawayFromJob  = 0x01000000
	movefileReplaceExisting = 0x00000001
	movefileWriteThrough    = 0x00000008
)

var (
	kernel32               = syscall.NewLazyDLL("kernel32.dll")
	procSetStdHandle       = kernel32.NewProc("SetStdHandle")
	procOpenProcess        = kernel32.NewProc("OpenProcess")
	procGetExitCodeProcess = kernel32.NewProc("GetExitCodeProcess")
	procMoveFileExW        = kernel32.NewProc("MoveFileExW")

	silenceOnce sync.Once
	silencedErr *os.File
)

func SilenceStderr() {
	silenceOnce.Do(func() {
		f, err := os.OpenFile("NUL", os.O_WRONLY, 0)
		if err != nil {
			return
		}
		silencedErr = f
		_, _, _ = procSetStdHandle.Call(stdErrorHandle, f.Fd())
		os.Stderr = f
		syscall.Stderr = syscall.Handle(f.Fd())
	})
}

func ProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, _, errno := procOpenProcess.Call(processQueryLimitedInfo, 0, uintptr(pid))
	if h == 0 {
		return errno == errorAccessDenied
	}
	defer syscall.CloseHandle(syscall.Handle(h))

	var exitCode uint32
	r, _, _ := procGetExitCodeProcess.Call(h, uintptr(unsafe.Pointer(&exitCode)))
	if r == 0 {
		return false
	}
	return exitCode == stillActive
}

func StartDetached(binPath string, args []string, env []string) (int, error) {
	launch := func(flags uint32) (int, error) {
		cmd := exec.Command(binPath, args...)
		if len(env) > 0 {
			cmd.Env = env
		}
		cmd.Stdin = nil
		cmd.Stdout = nil
		cmd.Stderr = nil
		cmd.SysProcAttr = &syscall.SysProcAttr{
			HideWindow:    true,
			CreationFlags: flags,
		}
		if err := cmd.Start(); err != nil {
			return 0, err
		}
		pid := cmd.Process.Pid
		_ = cmd.Process.Release()
		return pid, nil
	}

	pid, err := launch(createNewProcessGroup | createNoWindow | createBreakawayFromJob)
	if err == nil {
		return pid, nil
	}
	// Fallback if parent Job Object forbids breakaway.
	return launch(createNewProcessGroup | createNoWindow)
}

func replaceFile(src, dst string) error {
	srcPtr, err := syscall.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	dstPtr, err := syscall.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	r, _, callErr := procMoveFileExW.Call(
		uintptr(unsafe.Pointer(srcPtr)),
		uintptr(unsafe.Pointer(dstPtr)),
		uintptr(movefileReplaceExisting|movefileWriteThrough),
	)
	if r == 0 {
		return callErr
	}
	return nil
}
