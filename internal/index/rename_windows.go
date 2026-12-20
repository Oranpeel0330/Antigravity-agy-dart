//go:build windows

package index

import (
	"errors"
	"syscall"
)

func isTransientSnapshotRenameErr(err error) bool {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		return isTransientWinErrno(uintptr(errno))
	}
	return false
}
