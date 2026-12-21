package update

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestSemVerParseAndCompare(t *testing.T) {
	v1, err := ParseSemVer("v1.21.12")
	if err != nil {
		t.Fatalf("ParseSemVer: %v", err)
	}
	v2, err := ParseSemVer("1.21.13")
	if err != nil {
		t.Fatal(err)
	}
	if v1.Compare(v2) >= 0 {
		t.Fatalf("expected %s < %s", v1, v2)
	}

	pre1, _ := ParseSemVer("2.0.0-alpha.1")
	pre2, _ := ParseSemVer("2.0.0-alpha.2")
	preBeta, _ := ParseSemVer("2.0.0-beta")
	rel, _ := ParseSemVer("2.0.0+build.9")
	if pre1.Compare(pre2) >= 0 || pre2.Compare(preBeta) >= 0 || preBeta.Compare(rel) >= 0 {
		t.Fatalf("prerelease ordering failed")
	}

	for _, bad := range []string{"", "1.2", "01.2.3", "1.2.3-", "1.2.3-bad!"} {
		if _, err := ParseSemVer(bad); err == nil {
			t.Fatalf("expected error for invalid SemVer %q", bad)
		}
	}
}

type tarEntrySpec struct {
	name     string
	typeflag byte
	body     []byte
	linkname string
}

func buildTestTarGz(t *testing.T, entries []tarEntrySpec) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		tf := e.typeflag
		if tf == 0 {
			tf = tar.TypeReg
		}
		hdr := &tar.Header{
			Name:     e.name,
			Mode:     0o644,
			Size:     int64(len(e.body)),
			Typeflag: tf,
			Linkname: e.linkname,
		}
		if tf == tar.TypeDir {
			hdr.Mode = 0o755
			hdr.Size = 0
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if len(e.body) > 0 {
			if _, err := tw.Write(e.body); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestExtractTarGzSecurityGuards(t *testing.T) {
	t.Run("reject_traversal", func(t *testing.T) {
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "pkg/../evil.txt", body: []byte("x")},
		})
		if _, err := ExtractTarGz(tgz, 1024*1024); !errors.Is(err, ErrUnsafeArchive) {
			t.Fatalf("expected ErrUnsafeArchive, got %v", err)
		}
	})

	t.Run("reject_absolute_path", func(t *testing.T) {
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "/etc/passwd", body: []byte("x")},
		})
		if _, err := ExtractTarGz(tgz, 1024*1024); !errors.Is(err, ErrUnsafeArchive) {
			t.Fatalf("expected ErrUnsafeArchive, got %v", err)
		}
	})

	t.Run("reject_symlink", func(t *testing.T) {
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "pkg/link", typeflag: tar.TypeSymlink, linkname: "/etc/passwd"},
		})
		if _, err := ExtractTarGz(tgz, 1024*1024); !errors.Is(err, ErrUnsafeArchive) {
			t.Fatalf("expected ErrUnsafeArchive, got %v", err)
		}
	})

	t.Run("reject_duplicate", func(t *testing.T) {
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "pkg/a.txt", body: []byte("1")},
			{name: "pkg/A.txt", body: []byte("2")},
		})
		if _, err := ExtractTarGz(tgz, 1024*1024); !errors.Is(err, ErrUnsafeArchive) {
			t.Fatalf("expected ErrUnsafeArchive on case-insensitive duplicate, got %v", err)
		}
	})

	t.Run("reject_zip_bomb", func(t *testing.T) {
		big := bytes.Repeat([]byte("A"), 2048)
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "pkg/big.bin", body: big},
		})
		if _, err := ExtractTarGz(tgz, 1024); !errors.Is(err, ErrArchiveTooLarge) {
			t.Fatalf("expected ErrArchiveTooLarge, got %v", err)
		}
	})

	t.Run("valid_strip_root", func(t *testing.T) {
		tgz := buildTestTarGz(t, []tarEntrySpec{
			{name: "agy-dart-1.22.0/", typeflag: tar.TypeDir},
			{name: "agy-dart-1.22.0/plugin.json", body: []byte(`{"name":"agy-dart"}`)},
		})
		files, err := ExtractTarGz(tgz, 1024*1024)
		if err != nil {
			t.Fatalf("ExtractTarGz: %v", err)
		}
		if string(files["plugin.json"]) != `{"name":"agy-dart"}` {
			t.Fatalf("unexpected extracted files: %+v", files)
		}
	})
}

func generateTestEd25519Keypair(t *testing.T) (string, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})
	return string(pemBytes), priv
}

func TestSHA256AndEd25519Verification(t *testing.T) {
	data := []byte("release-payload-bytes")
	sum := sha256.Sum256(data)
	hexSum := hex.EncodeToString(sum[:])

	if err := VerifySHA256(data, hexSum); err != nil {
		t.Fatalf("VerifySHA256 valid: %v", err)
	}
	if err := VerifySHA256([]byte("tampered"), hexSum); !errors.Is(err, ErrIntegrity) {
		t.Fatalf("expected ErrIntegrity, got %v", err)
	}

	pubPEM, priv := generateTestEd25519Keypair(t)
	rel := Release{
		Version:        "1.22.0",
		Tag:            "v1.22.0",
		AssetName:      "agy-dart-1.22.0.tar.gz",
		AssetURL:       "https://github.com/zou172866/Antigravity-agy-dart/releases/download/v1.22.0/agy-dart-1.22.0.tar.gz",
		AssetSHA256:    hexSum,
		SignatureAlg:   ManifestSignatureAlg,
		SignatureKeyID: ManifestKeyID,
	}
	payload, err := BuildManifestSigningPayload(rel)
	if err != nil {
		t.Fatal(err)
	}
	rel.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(payload)))

	if err := VerifyManifestSignature(rel, pubPEM, ManifestKeyID); err != nil {
		t.Fatalf("VerifyManifestSignature valid: %v", err)
	}

	tampered := rel
	tampered.AssetSHA256 = hex.EncodeToString(bytes.Repeat([]byte{0xab}, 32))
	if err := VerifyManifestSignature(tampered, pubPEM, ManifestKeyID); !errors.Is(err, ErrSignature) {
		t.Fatalf("expected ErrSignature on tampered manifest, got %v", err)
	}
}

func TestCoordinatorSingleFlightCheckAndBusyApply(t *testing.T) {
	pubPEM, priv := generateTestEd25519Keypair(t)
	tgz := buildTestTarGz(t, []tarEntrySpec{
		{name: "pkg/plugin.json", body: []byte(`{"version":"1.22.0"}`)},
	})
	sum := sha256.Sum256(tgz)
	hexSum := hex.EncodeToString(sum[:])

	rel := Release{
		Version:        "1.22.0",
		Tag:            "v1.22.0",
		AssetName:      "agy-dart-1.22.0.tar.gz",
		AssetURL:       "https://github.com/zou172866/Antigravity-agy-dart/releases/download/v1.22.0/agy-dart-1.22.0.tar.gz",
		AssetSHA256:    hexSum,
		SignatureAlg:   ManifestSignatureAlg,
		SignatureKeyID: ManifestKeyID,
	}
	payload, _ := BuildManifestSigningPayload(rel)
	rel.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(payload)))
	manifestBytes, _ := json.Marshal(rel)

	var manifestCalls atomic.Int32
	gate := make(chan struct{})
	installDir := filepath.Join(t.TempDir(), "install")

	coord := NewCoordinator(
		WithCurrentVersion("1.21.12"),
		WithPublicKeyPEM(pubPEM),
		WithRequireSignature(true),
		WithInstallDir(installDir),
		WithFetcher(func(ctx context.Context, rawURL string, maxBytes int64) ([]byte, error) {
			if rawURL == LatestManifestRawURL || rawURL == LatestManifestJsdelivr || bytes.Contains([]byte(rawURL), []byte("latest.json")) {
				manifestCalls.Add(1)
				<-gate
				return manifestBytes, nil
			}
			return tgz, nil
		}),
	)

	var wg sync.WaitGroup
	results := make([]Release, 4)
	errs := make([]error, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			results[idx], errs[idx] = coord.Check(context.Background(), SourceOfficial)
		}(i)
	}
	time.Sleep(25 * time.Millisecond)
	close(gate)
	wg.Wait()

	if manifestCalls.Load() != 1 {
		t.Fatalf("expected single-flight Check to issue 1 fetch, got %d", manifestCalls.Load())
	}
	for i := 0; i < 4; i++ {
		if errs[i] != nil || !results[i].HasUpdate || !results[i].SignatureVerified {
			t.Fatalf("worker %d unexpected result: rel=%+v err=%v", i, results[i], errs[i])
		}
	}

	if err := coord.Apply(context.Background(), results[0]); err != nil {
		t.Fatalf("Apply: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(installDir, "plugin.json"))
	if err != nil || string(got) != `{"version":"1.22.0"}` {
		t.Fatalf("unexpected installed file: %q err=%v", string(got), err)
	}
	if !coord.State().RestartRequired || coord.Busy() {
		t.Fatalf("unexpected coordinator state after apply: %+v", coord.State())
	}
}

func TestWindowsRenameAsideSwapBinary(t *testing.T) {
	dir := t.TempDir()
	exePath := filepath.Join(dir, "agy-dart.exe")
	if err := os.WriteFile(exePath, []byte("old-binary-v1"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := SwapBinary(exePath, []byte("new-binary-v2"), true); err != nil {
		t.Fatalf("SwapBinary: %v", err)
	}

	cur, err := os.ReadFile(exePath)
	if err != nil || string(cur) != "new-binary-v2" {
		t.Fatalf("expected new binary at %s, got %q err=%v", exePath, string(cur), err)
	}
	old, err := os.ReadFile(exePath + ".old")
	if err != nil || string(old) != "old-binary-v1" {
		t.Fatalf("expected old binary renamed aside to %s.old, got %q err=%v", exePath, string(old), err)
	}
}

func TestApplyRefusesNonSingleBinaryForGoExecutable(t *testing.T) {
	dir := t.TempDir()
	exePath := filepath.Join(dir, "agy-dart.exe")
	if err := os.WriteFile(exePath, []byte("go-binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	payload := []byte("legacy-node-tarball")
	sum := sha256.Sum256(payload)
	coord := NewCoordinator(
		WithExecutablePath(exePath),
		WithInstallDir(dir),
		WithRequireSignature(false),
		WithFetcher(func(context.Context, string, int64) ([]byte, error) {
			return payload, nil
		}),
	)
	err := coord.Apply(context.Background(), Release{
		Version:      "2.0.0",
		AssetURL:     "https://github.com/" + Repo + "/releases/download/v2.0.0/node.tar.gz",
		AssetSHA256:  hex.EncodeToString(sum[:]),
		SingleBinary: false,
	})
	if !errors.Is(err, ErrNonSingleBinaryRelease) {
		t.Fatalf("expected ErrNonSingleBinaryRelease, got %v", err)
	}
}

func TestDefaultCoordinatorRequiresSignatureAndCanonicalURLs(t *testing.T) {
	priv, pubPEM := genTestEd25519Keypair(t)
	payload := []byte("evil-binary")
	sum := sha256.Sum256(payload)
	shaHex := hex.EncodeToString(sum[:])

	unsignedManifest, _ := json.Marshal(Release{
		Version:      "99.0.0",
		Tag:          "v99.0.0",
		AssetName:    "agy-dart.exe",
		AssetURL:     "https://github.com/" + Repo + "/releases/download/v99.0.0/agy-dart.exe",
		AssetSHA256:  shaHex,
		SingleBinary: true,
	})
	coord := NewCoordinator(
		WithCurrentVersion("1.22.2"),
		WithPublicKeyPEM(pubPEM),
		WithFetcher(func(context.Context, string, int64) ([]byte, error) {
			return unsignedManifest, nil
		}),
	)
	if _, err := coord.Check(context.Background(), SourceOfficial); !errors.Is(err, ErrSignature) {
		t.Fatalf("expected default coordinator to reject unsigned manifest with ErrSignature, got %v", err)
	}

	rel := Release{
		Version:        "1.22.2",
		Tag:            "v1.22.2",
		AssetName:      "agy-dart-1.22.2.tgz",
		AssetURL:       "https://github.com/" + Repo + "/releases/download/v1.22.2/agy-dart-1.22.2.tgz",
		AssetSHA256:    shaHex,
		SignatureAlg:   ManifestSignatureAlg,
		SignatureKeyID: ManifestKeyID,
		ReleaseURL:     "https://github.com/" + Repo + "/releases/tag/v1.22.2",
	}
	sigPayload, err := BuildManifestSigningPayload(rel)
	if err != nil {
		t.Fatal(err)
	}
	rel.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(sigPayload)))
	if err := VerifyManifestSignature(rel, pubPEM, ManifestKeyID); err != nil {
		t.Fatalf("expected valid canonical manifest signature, got %v", err)
	}

	badReleaseURL := rel
	badReleaseURL.ReleaseURL = "javascript:alert(1)"
	if err := VerifyManifestSignature(badReleaseURL, pubPEM, ManifestKeyID); !errors.Is(err, ErrDisallowedURL) {
		t.Fatalf("expected ErrDisallowedURL for javascript: releaseUrl, got %v", err)
	}

	attackerAsset := rel
	attackerAsset.AssetURL = "https://github.com/attacker/evil/releases/download/v1.22.2/agy-dart.exe"
	ap, _ := BuildManifestSigningPayload(attackerAsset)
	attackerAsset.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(ap)))
	if err := VerifyManifestSignature(attackerAsset, pubPEM, ManifestKeyID); !errors.Is(err, ErrDisallowedURL) {
		t.Fatalf("expected ErrDisallowedURL for non-canonical assetUrl, got %v", err)
	}

	for _, badRel := range []string{
		"https://github.com/" + Repo + `/releases/tag/v1\evil`,
		"https://github.com/" + Repo + "/releases/tag/v1%5cevil",
		"https://github.com/" + Repo + "/releases/tag/v1%5Cevil",
		"https://github.com/" + Repo + "/releases/tag/v1?x=%5c",
		"https://github.com/" + Repo + "/releases/tag/v1?x=%5C",
		"https://github.com/" + Repo + "/releases/tag/v1#%5c",
		"https://github.com/" + Repo + "/releases/tag/v1#%5C",
		"https://github.com/" + Repo + "/releases/tag/v1?x=1",
		"https://github.com/" + Repo + "/releases/tag/v1#top",
		"https://github.com/" + Repo + "/releases/tag/v1?",
		"https://github.com/" + Repo + "/releases/tag/v1#",
		"https://github.com/" + Repo + "/releases/tag/v1%255cevil",
		"https://github.com/" + Repo + "/releases/tag/v1%252e%252e%252fevil",
		"https://github.com/" + Repo + "/releases/tag/v1%2e%2e%2fevil",
	} {
		if err := ValidateCanonicalReleaseURL(badRel); !errors.Is(err, ErrDisallowedURL) {
			t.Fatalf("ValidateCanonicalReleaseURL(%q) = %v, want ErrDisallowedURL", badRel, err)
		}
	}
	for _, badAsset := range []string{
		"https://github.com/" + Repo + `/releases/download/v1/a\b.exe`,
		"https://github.com/" + Repo + "/releases/download/v1/a%5cb.exe",
		"https://github.com/" + Repo + "/releases/download/v1/a%5Cb.exe",
		"https://github.com/" + Repo + "/releases/download/v1/a%255cb.exe",
		"https://github.com/" + Repo + "/releases/download/v1/a%252eb.exe",
		"https://github.com/" + Repo + "/releases/download/v1/a%252fb.exe",
		"https://github.com/" + Repo + "/releases/download/v1/a.exe?",
		"https://github.com/" + Repo + "/releases/download/v1/a.exe#",
	} {
		if _, err := ValidateCanonicalAssetURL(badAsset); !errors.Is(err, ErrDisallowedURL) {
			t.Fatalf("ValidateCanonicalAssetURL(%q) = %v, want ErrDisallowedURL", badAsset, err)
		}
	}
}

func TestBuildDownloadCandidatesCaseInsensitiveGitHubPrefix(t *testing.T) {
	tail := Repo + "/releases/download/v1.22.2/Agy-Dart-1.22.2.tgz"
	wantCanonical := "https://github.com/" + tail
	wantMirror := CNMirrorPrefixes[0] + wantCanonical
	for _, raw := range []string{
		"HTTPS://github.com/" + tail,
		"https://GitHub.com/" + tail,
		"HTTPS://GITHUB.COM/" + tail,
		CNMirrorPrefixes[0] + "https://github.com/" + tail,
		CNMirrorPrefixes[1] + "https://github.com/" + tail,
		"HTTPS://GHFAST.TOP/HTTPS://GITHUB.COM/" + tail,
	} {
		cn := BuildDownloadCandidates(raw, SourceCN, "zh")
		if len(cn) != len(CNMirrorPrefixes)+1 || cn[0] != wantMirror || cn[len(cn)-1] != wantCanonical {
			t.Fatalf("BuildDownloadCandidates(%q, SourceCN) = %v, want first=%q last=%q", raw, cn, wantMirror, wantCanonical)
		}
		official := BuildDownloadCandidates(raw, SourceOfficial, "en")
		if len(official) != len(CNMirrorPrefixes)+1 || official[0] != wantCanonical || official[1] != wantMirror {
			t.Fatalf("BuildDownloadCandidates(%q, SourceOfficial) = %v, want first=%q second=%q", raw, official, wantCanonical, wantMirror)
		}
	}
	for _, bad := range []string{
		"https://github.com/evil/repo/releases/download/v1.22.2/Agy-Dart-1.22.2.tgz",
		"https://GITHUB.COM/evil/repo/releases/download/v1.22.2/Agy-Dart-1.22.2.tgz",
		"https://github.com/" + tail + "?x=1",
		"https://github.com/" + tail + "#frag",
		"https://github.com/" + tail + "%5cx",
		"https://github.com/" + tail + "/../evil",
		"http://github.com/" + tail,
		"javascript:alert(1)",
		CNMirrorPrefixes[0] + CNMirrorPrefixes[0] + wantCanonical,
		CNMirrorPrefixes[0] + CNMirrorPrefixes[1] + wantCanonical,
		CNMirrorPrefixes[0] + "https://github.com/evil/repo/releases/download/v1.22.2/Agy-Dart-1.22.2.tgz",
		CNMirrorPrefixes[0] + wantCanonical + "?x=1",
		CNMirrorPrefixes[0] + wantCanonical + "#frag",
		CNMirrorPrefixes[0] + wantCanonical + "%5cx",
		CNMirrorPrefixes[0] + wantCanonical + "/../evil",
		CNMirrorPrefixes[0] + " " + wantCanonical,
	} {
		for _, tc := range []struct {
			src  Source
			lang string
		}{
			{SourceCN, "zh"},
			{SourceOfficial, "en"},
		} {
			got := BuildDownloadCandidates(bad, tc.src, tc.lang)
			if len(got) != 0 {
				t.Fatalf("BuildDownloadCandidates(%q, %v) = %v, want nil", bad, tc.src, got)
			}
		}
	}
}
