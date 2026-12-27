// Package lockfile handles publication and identity checks for the v1 JSON
// locks. The caller must prove the owner is dead before attempting reclamation.
package lockfile

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type Snapshot struct {
	Info os.FileInfo
	Data []byte
}

var ErrNotRegular = errors.New("refusing non-regular lock path")

func Read(path string) (Snapshot, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return Snapshot{}, err
	}
	if !st.Mode().IsRegular() {
		return Snapshot{}, fmt.Errorf("%w: %s", ErrNotRegular, path)
	}
	f, err := os.Open(path)
	if err != nil {
		return Snapshot{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return Snapshot{}, err
	}
	if !os.SameFile(st, info) {
		return Snapshot{}, fmt.Errorf("lock path changed while opening %s", path)
	}
	data, err := io.ReadAll(f)
	return Snapshot{Info: info, Data: data}, err
}

func (s Snapshot) Matches(other Snapshot) bool {
	return os.SameFile(s.Info, other.Info) && bytes.Equal(s.Data, other.Data)
}

// Publish makes fully written metadata visible in a single exclusive link.
// On filesystems without hard links, O_EXCL still serializes writers. Empty
// or incomplete files are never evidence of a dead owner.
func Publish(path string, data []byte) (os.FileInfo, error) {
	f, err := os.CreateTemp(filepath.Dir(path), ".agy-lock-*")
	if err != nil {
		return nil, err
	}
	defer os.Remove(f.Name())
	info, err := writeAndClose(f, data)
	if err != nil {
		return nil, err
	}
	if err := os.Link(f.Name(), path); err == nil || errors.Is(err, os.ErrExist) {
		return info, err
	}
	return publishExclusive(path, data)
}

func publishExclusive(path string, data []byte) (os.FileInfo, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	return writeAndClose(f, data)
}

func writeAndClose(f *os.File, data []byte) (os.FileInfo, error) {
	_, werr := f.Write(data)
	info, serr := f.Stat()
	return info, errors.Join(werr, serr, f.Close())
}

// Reclaim rechecks identity after the PID probe and again after the rename.
// Restore a displaced replacement only if no newer lock occupies its path.
func (s Snapshot) Reclaim(path, nonce string) (bool, error) {
	current, err := Read(path)
	if err != nil || !s.Matches(current) {
		return false, err
	}
	moved := path + ".stale-" + nonce
	if err := os.Rename(path, moved); err != nil {
		return false, err
	}
	actual, err := Read(moved)
	if err != nil || !s.Matches(actual) {
		if linkErr := os.Link(moved, path); linkErr != nil {
			return false, linkErr
		}
		_ = os.Remove(moved)
		return false, err
	}
	return true, os.Remove(moved)
}
