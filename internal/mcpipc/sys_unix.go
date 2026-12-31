//go:build !windows

package mcpipc

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
)

func ProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	if err != nil && !errors.Is(err, syscall.EPERM) {
		return false
	}
	return !isZombieProcess(pid)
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
	// Reap the detached daemon if it exits while this launcher (e.g. agy-dart-shim)
	// is still alive, preventing Unix zombie processes that make kill(pid, 0) return alive.
	// If this launcher exits first, PID 1 adopts and reaps the daemon cleanly.
	go func() {
		_ = cmd.Wait()
	}()
	return pid, nil
}

func replaceFile(src, dst string) error {
	return os.Rename(src, dst)
}
