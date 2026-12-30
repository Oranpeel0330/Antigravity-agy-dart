//go:build !windows

package mcpipc

import (
	"errors"
	"os"
	"os/exec"
	"sync"
	"syscall"
)

var (
	silenceOnce sync.Once
	silencedErr *os.File
)

func SilenceStderr() {
	silenceOnce.Do(func() {
		f, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
		if err != nil {
			return
		}
		silencedErr = f
		_ = syscall.Dup2(int(f.Fd()), int(os.Stderr.Fd()))
		os.Stderr = f
	})
}

func ProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func StartDetached(binPath string, args []string, env []string) (int, error) {
	cmd := exec.Command(binPath, args...)
	if len(env) > 0 {
		cmd.Env = env
	}
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Setsid: true,
	}
	if err := cmd.Start(); err != nil {
		return 0, err
	}
	pid := cmd.Process.Pid
	_ = cmd.Process.Release()
	return pid, nil
}

func replaceFile(src, dst string) error {
	return os.Rename(src, dst)
}
