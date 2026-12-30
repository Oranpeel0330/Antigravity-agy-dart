//go:build windows

package index

import (
	"io/fs"
	"syscall"
	"unsafe"
)

const (
	winFileReadAttributes = 0x0080
	winFileBasicInfoClass = 0
)

var (
	winKernel32                      = syscall.NewLazyDLL("kernel32.dll")
	procGetFileInformationByHandleEx = winKernel32.NewProc("GetFileInformationByHandleEx")
)

type winFileBasicInfo struct {
	CreationTime   int64
	LastAccessTime int64
	LastWriteTime  int64
	ChangeTime     int64
	FileAttributes uint32
	_              uint32
}

func openFileAttributes(path string) (syscall.Handle, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return syscall.InvalidHandle, err
	}
	share := uint32(syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE)
	return syscall.CreateFile(p, winFileReadAttributes, share, nil, syscall.OPEN_EXISTING, syscall.FILE_FLAG_BACKUP_SEMANTICS, 0)
}

func fileChangeTime(absPath string, _ fs.FileInfo) int64 {
	h, err := openFileAttributes(absPath)
	if err != nil {
		return 0
	}
	defer syscall.CloseHandle(h)
	return handleChangeTime(h)
}

// ReadStamp uses one handle for size, modification time and change time.
func ReadStamp(path string) (FileStamp, error) {
	h, err := openFileAttributes(path)
	if err != nil {
		return FileStamp{}, err
	}
	defer syscall.CloseHandle(h)
	var info syscall.ByHandleFileInformation
	if err := syscall.GetFileInformationByHandle(h, &info); err != nil {
		return FileStamp{}, err
	}
	return FileStamp{
		ModTime:    info.LastWriteTime.Nanoseconds(),
		Size:       int64(info.FileSizeHigh)<<32 | int64(info.FileSizeLow),
		ChangeTime: handleChangeTime(h),
	}, nil
}

func handleChangeTime(h syscall.Handle) int64 {
	var info winFileBasicInfo
	r1, _, _ := procGetFileInformationByHandleEx.Call(
		uintptr(h),
		winFileBasicInfoClass,
		uintptr(unsafe.Pointer(&info)),
		uintptr(unsafe.Sizeof(info)),
	)
	if r1 == 0 {
		return 0
	}
	return info.ChangeTime
}
