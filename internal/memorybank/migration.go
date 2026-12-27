package memorybank

import (
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"strings"
)

const migratedMarker = ".migrated-from-js"

// PendingMigration is read-only. Do not create either directory or take a
// writer lock while polling the dashboard.
func (b *Bank) PendingMigration() (source string, blocked bool) {
	src := b.legacyDir
	if src == "" {
		return "", false
	}
	if _, err := os.Lstat(src); errors.Is(err, fs.ErrNotExist) {
		return "", false
	}
	if hasSymlinkComponent(src) || hasSymlinkComponent(string(b.root)) {
		return src, true
	}
	marker := filepath.Join(string(b.root), migratedMarker)
	if fi, err := os.Lstat(marker); err == nil {
		want := filepath.Base(src) + "\n"
		if fi.Mode().IsRegular() && fi.Size() == int64(len(want)) {
			if data, err := os.ReadFile(marker); err == nil && string(data) == want {
				return "", false
			}
		}
		return src, true
	} else if !errors.Is(err, fs.ErrNotExist) {
		return src, true
	}
	found := false
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
			return ErrUnsafePath
		}
		if !d.IsDir() && strings.EqualFold(filepath.Ext(path), ".md") {
			info, err := d.Info()
			if err != nil {
				return err
			}
			if info.Mode().IsRegular() && info.Size() > 0 {
				found = true
				return fs.SkipAll
			}
		}
		return nil
	})
	if err != nil {
		return src, true
	}
	if !found {
		return "", false
	}
	entries, err := os.ReadDir(string(b.root))
	return src, len(entries) > 0 || (err != nil && !errors.Is(err, fs.ErrNotExist))
}

// MigrateLegacy copies a consistent snapshot while holding the JS writer lock.
// The source stays in place. Only a verified, marked tree becomes visible.
func (b *Bank) MigrateLegacy(ctx context.Context) error {
	source, blocked := b.PendingMigration()
	if source == "" || blocked {
		return ErrUnsafePath
	}
	old, err := New(source, WithLockTimeout(b.lockTimeout))
	if err != nil {
		return err
	}
	return old.withLock(func() error {
		src, err := os.OpenRoot(source)
		if err != nil {
			return err
		}
		defer src.Close()
		dest := string(b.root)
		parent := filepath.Dir(dest)
		if err := os.MkdirAll(parent, 0700); err != nil {
			return err
		}
		if hasSymlinkComponent(parent) {
			return ErrUnsafePath
		}
		stage, err := os.MkdirTemp(parent, ".memory-migrate-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(stage)
		if err := stageSnapshot(ctx, src, stage); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(stage, migratedMarker), []byte(filepath.Base(source)+"\n"), 0600); err != nil {
			return err
		}
		if cur, blocked := b.PendingMigration(); cur != source || blocked {
			return ErrUnsafePath
		}
		if info, err := os.Lstat(dest); err == nil {
			// Only remove an empty directory. Concurrent user data must win.
			if !info.IsDir() {
				return ErrUnsafePath
			}
			if err := os.Remove(dest); err != nil {
				return err
			}
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return os.Rename(stage, dest)
	})
}

func stageSnapshot(ctx context.Context, src *os.Root, stage string) error {
	dst, err := os.OpenRoot(stage)
	if err != nil {
		return err
	}
	defer dst.Close()
	before, err := memoryFiles(ctx, src, dst)
	if err != nil {
		return err
	}
	for _, root := range []*os.Root{dst, src} {
		actual, err := memoryFiles(ctx, root, nil)
		if err != nil {
			return err
		}
		if !maps.Equal(before, actual) {
			return errors.New("memorybank: migration verification failed")
		}
	}
	return ctx.Err()
}

// Walk only regular files and directories. A second walk detects additions,
// removals and changed contents, including files not indexed by FTS.
func memoryFiles(ctx context.Context, root, dst *os.Root) (map[string]string, error) {
	files := map[string]string{}
	err := fs.WalkDir(root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if name == "." {
			return nil
		}
		if d.Type()&(fs.ModeSymlink|fs.ModeIrregular) != 0 || name == migratedMarker {
			return ErrUnsafePath
		}
		path, err := filepath.Localize(name)
		if err != nil {
			return err
		}
		if d.IsDir() {
			files[name] = "dir"
			if dst != nil {
				return dst.Mkdir(path, 0700)
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return ErrUnsafePath
		}
		if name == LockFilename || name == reclaimLockFile {
			return nil
		}
		in, err := root.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		hash := sha256.New()
		var writer io.Writer = hash
		var out *os.File
		if dst != nil {
			out, err = dst.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				return err
			}
			writer = io.MultiWriter(hash, out)
		}
		_, err = io.Copy(writer, in)
		if out != nil {
			err = errors.Join(err, out.Close())
		}
		if err != nil {
			return err
		}
		files[name] = string(hash.Sum(nil))
		return nil
	})
	return files, err
}
