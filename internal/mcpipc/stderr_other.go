//go:build !windows && !linux && !darwin && !freebsd && !openbsd && !netbsd

package mcpipc

import (
	"os"
	"sync"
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
		os.Stderr = f
	})
}

func isZombieProcess(int) bool { return false }
