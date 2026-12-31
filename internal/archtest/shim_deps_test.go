package archtest

import (
	"debug/elf"
	"debug/macho"
	"debug/pe"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const maxShimWritableDataBytes = 1024 * 1024 // 1 MB hard ceiling (vs 32 MB Go 1.27 drbg.memory)

func TestShimZeroCryptoAndHTTPDependencies(t *testing.T) {
	cmd := exec.Command("go", "list", "-deps", "agy-dart/cmd/agy-dart-shim")
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("go list -deps agy-dart/cmd/agy-dart-shim failed: %v\n%s", err, string(out))
	}

	var violations []string
	for _, line := range strings.Split(string(out), "\n") {
		pkg := strings.TrimSpace(line)
		if pkg == "" {
			continue
		}
		if pkg == "crypto" ||
			strings.HasPrefix(pkg, "crypto/") ||
			pkg == "net/http" ||
			strings.HasPrefix(pkg, "net/http/") ||
			strings.Contains(pkg, "fips140") ||
			strings.Contains(pkg, "drbg") {
			violations = append(violations, pkg)
		}
	}
	if len(violations) > 0 {
		t.Fatalf("cmd/agy-dart-shim must NEVER transitively import crypto/fips140/drbg/net/http (triggers 32 MB Windows Private Commit); found: %s", strings.Join(violations, ", "))
	}
}

func TestShimBinaryWritableDataUnder1MB(t *testing.T) {
	binName := "agy-dart-shim"
	if runtime.GOOS == "windows" {
		binName = "agy-dart-shim.exe"
	}
	outPath := filepath.Join(t.TempDir(), binName)
	cmd := exec.Command("go", "build", "-ldflags=-s -w", "-o", outPath, "agy-dart/cmd/agy-dart-shim")
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build agy-dart-shim failed: %v\n%s", err, string(out))
	}

	switch runtime.GOOS {
	case "windows":
		f, err := pe.Open(outPath)
		if err != nil {
			t.Fatalf("pe.Open(%s): %v", outPath, err)
		}
		defer f.Close()
		var dataSize uint64
		var bssSize uint64
		foundData := false
		for _, s := range f.Sections {
			switch s.Name {
			case ".data":
				foundData = true
				dataSize = uint64(s.VirtualSize)
			case ".bss":
				bssSize = uint64(s.VirtualSize)
			}
		}
		if !foundData {
			t.Fatalf("PE binary %s missing .data section", outPath)
		}
		total := dataSize + bssSize
		t.Logf("agy-dart-shim PE writable sections: .data=%d B (%.2f MB), .bss=%d B, total=%d B (%.2f MB)",
			dataSize, float64(dataSize)/(1024*1024), bssSize, total, float64(total)/(1024*1024))
		if dataSize >= maxShimWritableDataBytes {
			t.Fatalf("PE .data VirtualSize %d B exceeds 1 MB cap (%d B) — drbg.memory regression?", dataSize, maxShimWritableDataBytes)
		}
		if total >= maxShimWritableDataBytes {
			t.Fatalf("PE .data+.bss VirtualSize %d B exceeds 1 MB cap (%d B)", total, maxShimWritableDataBytes)
		}
	case "linux":
		f, err := elf.Open(outPath)
		if err != nil {
			t.Fatalf("elf.Open(%s): %v", outPath, err)
		}
		defer f.Close()
		var total uint64
		for _, s := range f.Sections {
			if s.Name == ".data" || s.Name == ".bss" || s.Name == ".noptrbss" || s.Name == ".noptrdata" {
				total += s.Size
			}
		}
		t.Logf("agy-dart-shim ELF writable sections total=%d B (%.2f MB)", total, float64(total)/(1024*1024))
		if total >= maxShimWritableDataBytes {
			t.Fatalf("ELF writable sections %d B exceed 1 MB cap", total)
		}
	case "darwin":
		f, err := macho.Open(outPath)
		if err != nil {
			t.Fatalf("macho.Open(%s): %v", outPath, err)
		}
		defer f.Close()
		var total uint64
		for _, s := range f.Sections {
			if s.Seg == "__DATA" && (s.Name == "__data" || s.Name == "__bss" || s.Name == "__noptrbss" || s.Name == "__noptrdata") {
				total += s.Size
			}
		}
		t.Logf("agy-dart-shim Mach-O __DATA writable sections total=%d B (%.2f MB)", total, float64(total)/(1024*1024))
		if total >= maxShimWritableDataBytes {
			t.Fatalf("Mach-O writable sections %d B exceed 1 MB cap", total)
		}
	}
}
