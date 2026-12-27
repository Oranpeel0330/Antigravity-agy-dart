package checkid

import "testing"

func TestColonCheckNames(t *testing.T) {
	specs := []RunCheckCommandSpec{{Name: "test", Command: "npm test"}, {Name: "test:unit", Command: "npm run test:unit"}, {Name: "verify:pkg", Command: "node -e 'console.log(\"x: y\")'"}}
	output := "- [PASS 5ms] test:unit: package: ok\n- [PASS 2ms] verify:pkg (`node -e 'console.log(\"x: y\")'`): package: ok\n- [SKIPPED] test: no time"
	blocks := ParseRunCheckBlocks(output, specs)
	if len(blocks) != 3 || blocks[0].Name != "test:unit" || blocks[0].Body != "package: ok" || blocks[1].Name != "verify:pkg" || blocks[1].Command != specs[2].Command || blocks[1].Body != "package: ok" || blocks[2].Name != "test" {
		t.Fatalf("wrong check identity: %+v", blocks)
	}
	for _, line := range []string{"- [PASS] test:unit (`npm test`): ok", "- [PASS] unknown: ok"} {
		got := BindCheckResults(specs, ParseRunCheckBlocks(line, specs), false)
		if len(got) != 1 || got[0].CwdBound {
			t.Errorf("unrelated command credited for %q: %+v", line, got)
		}
	}
}

func TestReceiptBindingConsumesOnlyMatchingRequestedChecks(t *testing.T) {
	specs := []RunCheckCommandSpec{{Name: "A", Command: "node a.js"}, {Name: "B", Command: "node b.js"}}
	out := BindCheckResults(specs, ParseRunCheckBlocks("- [PASS] A: ok\n- [PASS] A: ok", specs), false)
	if len(out) != 2 || !out[0].CwdBound || out[1].CwdBound {
		t.Fatalf("duplicate receipt: %+v", out)
	}
}

func TestVerificationNeedsCommandExitStatus(t *testing.T) {
	for _, cmd := range []string{"npm test | tee tests.log", "npm test | cat", "go test ./... | tail -2", "npm test || echo success", "echo ok"} {
		if PassIsEvidence(cmd) {
			t.Errorf("unverified success for %s", cmd)
		}
	}
	for _, cmd := range []string{"cd pkg && npm run test:unit", "go test -run 'A|B' ./...", "node verify.js"} {
		if !PassIsEvidence(cmd) {
			t.Errorf("lost check %s", cmd)
		}
	}
	spec := []RunCheckCommandSpec{{Name: "test:unit", Command: "npm test"}}
	blocks := BindCheckResults(spec, ParseRunCheckBlocks("## [PASS (exit 1)] test:unit\n$ npm test", spec), false)
	if len(blocks) != 1 || (blocks[0].Kind == "pass" && blocks[0].CwdBound) {
		t.Errorf("nonzero exit credited as a pass: %+v", blocks)
	}
}
