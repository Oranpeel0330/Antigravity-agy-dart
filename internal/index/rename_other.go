//go:build !windows

package index

func isTransientSnapshotRenameErr(_ error) bool {
	return false
}
