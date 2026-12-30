//go:build !windows

package index

import "os"

// ReadStamp obtains all cache metadata from a single stat.
func ReadStamp(path string) (FileStamp, error) {
	info, err := os.Stat(path)
	if err != nil {
		return FileStamp{}, err
	}
	return Stamp(path, info), nil
}
