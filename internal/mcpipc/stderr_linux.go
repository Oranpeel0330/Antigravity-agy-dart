//go:build linux

package mcpipc

import (
	"bytes"
	"os"
	"strconv"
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
		_ = syscall.Dup3(int(f.Fd()), 2, 0)
		os.Stderr = f
	})
}

func isZombieProcess(pid int) bool {
	data, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return false
	}
	rp := bytes.LastIndexByte(data, ')')
	if rp < 0 || rp+2 >= len(data) {
		return false
	}
	rest := bytes.TrimLeft(data[rp+1:], " \t")
	return len(rest) > 0 && (rest[0] == 'Z' || rest[0] == 'X')
}
