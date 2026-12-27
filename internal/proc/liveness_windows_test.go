package proc

import (
	"os"
	"testing"
)

func TestFailedExitCodeQueryDoesNotProveDeath(t *testing.T) {
	// Same ABI, but the thread query fails for a process handle.
	original := procGetExitCodeProcess
	procGetExitCodeProcess = kernel32.NewProc("GetExitCodeThread")
	t.Cleanup(func() { procGetExitCodeProcess = original })
	if processStatus(os.Getpid()) != processUnknown || !Alive(os.Getpid()) {
		t.Fatal("failed exit code query reported this process dead")
	}
}
