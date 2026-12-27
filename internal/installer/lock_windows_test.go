package installer

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"agy-dart/internal/pathutil"
)

func TestUnreadableGuardDoesNotAuthorizeRemoval(t *testing.T) {
	p := filepath.Join(t.TempDir(), "targets.lock.reclaim")
	owner, err := AcquireTargetsLock(pathutil.Abs(p), LockOptions{})
	if err != nil {
		t.Fatal(err)
	}
	name, err := syscall.UTF16PtrFromString(p)
	if err != nil {
		t.Fatal(err)
	}
	// Deny reads while permitting deletion. Release must positively identify
	// the owner even when the filesystem would let it remove the file.
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_DELETE, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, readErr := os.ReadFile(p)
	owner.Release()
	_ = syscall.CloseHandle(handle)
	if readErr == nil || !owner.owns() {
		t.Fatalf("expected an unreadable guard to survive, read=%v", readErr)
	}
	owner.Release()
}
