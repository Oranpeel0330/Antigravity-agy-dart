package checkid

import "testing"

func TestIsRealGitCommitCommand(t *testing.T) {
	pos := []string{
		`git commit -m "fix bug"`,
		`git -C /repo commit -m "ok"`,
		`git --no-pager commit -am "msg"`,
		`cd repo && git commit -m "ok"`,
		`Set-Location repo; git commit -m "ok"`,
		`GIT_AUTHOR_NAME=bot git commit -m "ok"`,
	}
	for _, cmd := range pos {
		if !IsRealGitCommitCommand(cmd) {
			t.Errorf("expected IsRealGitCommitCommand(%q) == true", cmd)
		}
	}
	neg := []string{
		``,
		`git status`,
		`git commit --dry-run -m "x"`,
		`git commit --short`,
		`git commit --porcelain`,
		`git commit --help`,
		`git commit -h`,
		`false || git commit -m "fallback"`,
		`echo "git commit -m fake"`,
	}
	for _, cmd := range neg {
		if IsRealGitCommitCommand(cmd) {
			t.Errorf("expected IsRealGitCommitCommand(%q) == false", cmd)
		}
	}
}

func TestIsSuccessfulGitCommitOutput(t *testing.T) {
	if !IsSuccessfulGitCommitOutput("[main 1234567] feat: add\n 1 file changed") {
		t.Fatal("expected clean commit output to succeed")
	}
	for _, bad := range []string{
		"nothing to commit, working tree clean",
		"nothing added to commit but untracked files present",
		"no changes added to commit",
		"Command exited with code 1",
		"exited with code: 128",
	} {
		if IsSuccessfulGitCommitOutput(bad) {
			t.Errorf("expected %q to fail commit output check", bad)
		}
	}
}

func TestExtractCheckIdentityConsumeUnknownLongFlagValues(t *testing.T) {
	id := ExtractCheckIdentity("test", "verify", "node verify.mjs --mode full")
	if !id.IsBroad {
		t.Fatalf("expected node verify.mjs --mode full to stay broad, got %+v", id)
	}
	narrow := ExtractCheckIdentity("test", "verify", "go test ./internal/hooks -run TestFoo")
	if narrow.IsBroad {
		t.Fatalf("expected targeted go test to be narrow, got %+v", narrow)
	}
	broad := ExtractCheckIdentity("test", "all", "go test ./...")
	if !broad.IsBroad {
		t.Fatalf("expected go test ./... to be broad, got %+v", broad)
	}
	if !DoesPassResolveFailure(broad, narrow) {
		t.Fatalf("expected broad go test pass to resolve narrow go test failure")
	}
}

func TestDoesPassResolveFailureDirectoryScoping(t *testing.T) {
	cwdA := CheckDirectoryKey("packages/A", "/repo")
	cwdB := CheckDirectoryKey("packages/B", "/repo")
	if cwdA == "" || cwdB == "" || cwdA == cwdB {
		t.Fatalf("expected distinct non-empty directory keys, got %q and %q", cwdA, cwdB)
	}
	failA := ExtractCheckIdentityWithCwd("test", "suite", "node --test tests/payments.test.js", cwdA)
	passB := ExtractCheckIdentityWithCwd("test", "suite", "node --test tests/payments.test.js", cwdB)
	broadB := ExtractCheckIdentityWithCwd("test", "all", "node --test", cwdB)
	passA := ExtractCheckIdentityWithCwd("test", "suite", "node --test tests/payments.test.js", cwdA)

	if DoesPassResolveFailure(passB, failA) {
		t.Fatalf("identical command in packages/B must NOT resolve failure in packages/A")
	}
	if DoesPassResolveFailure(broadB, failA) {
		t.Fatalf("broad pass in packages/B must NOT resolve failure in packages/A")
	}
	if !DoesPassResolveFailure(passA, failA) {
		t.Fatalf("identical command in packages/A must resolve failure in packages/A")
	}
}

func TestWindowsBackslashPathNormalization(t *testing.T) {
	idBack := ExtractCheckIdentity("test", "suite", `node --test tests\a.test.js`)
	idFwd := ExtractCheckIdentity("test", "suite", `node --test tests/a.test.js`)
	if idBack.CheckKey != idFwd.CheckKey {
		t.Fatalf("expected identical CheckKey for backslash vs forward-slash: %q vs %q", idBack.CheckKey, idFwd.CheckKey)
	}
	if len(idBack.PathTargets) != 1 || idBack.PathTargets[0] != "tests/a.test.js" {
		t.Fatalf("expected normalized PathTargets [tests/a.test.js], got %+v", idBack.PathTargets)
	}
}

func TestLeadingCdDirectoryScoping(t *testing.T) {
	idA := ExtractCheckIdentityWithCwd("test", "suite", `cd pkgA && node --test tests/a.test.js`, "/repo")
	idB := ExtractCheckIdentityWithCwd("test", "suite", `cd pkgB && node --test tests/a.test.js`, "/repo")
	if idA.CheckKey == idB.CheckKey {
		t.Fatalf("expected distinct CheckKey for cd pkgA vs cd pkgB, both got %q", idA.CheckKey)
	}
	if DoesPassResolveFailure(idB, idA) {
		t.Fatalf("cd pkgB pass must NOT resolve cd pkgA failure")
	}
	idPushdA := ExtractCheckIdentityWithCwd("test", "suite", `pushd pkgA && node --test tests/a.test.js`, "/repo")
	if idPushdA.CheckKey != idA.CheckKey {
		t.Fatalf("expected pushd pkgA to match cd pkgA: %q vs %q", idPushdA.CheckKey, idA.CheckKey)
	}
	idPsA := ExtractCheckIdentityWithCwd("test", "suite", `Set-Location pkgA; node --test tests/a.test.js`, "/repo")
	if idPsA.CheckKey != idA.CheckKey {
		t.Fatalf("expected Set-Location pkgA to match cd pkgA: %q vs %q", idPsA.CheckKey, idA.CheckKey)
	}
}

func TestCheckKeyNodeParity(t *testing.T) {
	ws := t.TempDir()
	cwdKey := CheckDirectoryKey(ws, "")
	if len(cwdKey) != 4+32+1 {
		t.Fatalf("expected cwd:<32hex>: prefix, got %q", cwdKey)
	}
	id := ExtractCheckIdentityWithCwd("test", "", "node --test tests/a.test.js", ws)
	want := cwdKey + "test:node-test:tests/a.test.js"
	if id.CheckKey != want {
		t.Fatalf("checkKey mismatch: got %q, want %q", id.CheckKey, want)
	}
	broad := ExtractCheckIdentityWithCwd("test", "", "node --test", ws)
	wantBroad := cwdKey + "test:node-test:*"
	if broad.CheckKey != wantBroad {
		t.Fatalf("broad checkKey mismatch: got %q, want %q", broad.CheckKey, wantBroad)
	}
}
