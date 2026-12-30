package filters

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"agy-dart/internal/utf8cap"
)

func TestGroupDiagnosticsTypeScriptSubReasonsAndFiveDigitCodes(t *testing.T) {
	var lines []string
	// 12x TS2322 missing 'name' (paren style, Windows + spaces)
	for i := 1; i <= 12; i++ {
		lines = append(lines,
			fmt.Sprintf(`C:\my project\src\file_%02d.ts(%d,5): error TS2322: Type '{ a: number; }' is not assignable to type 'User'.`, i, i*3),
			"  Property 'name' is missing in type '{ a: number; }' but required in type 'User'.",
		)
	}
	// 8x TS2322 missing 'age' (must NOT merge with missing 'name')
	for i := 1; i <= 8; i++ {
		lines = append(lines,
			fmt.Sprintf(`src/age_%02d.ts:%d:4 - error TS2322: Type '{ a: number; }' is not assignable to type 'User'.`, i, i*2),
			"  Property 'age' is missing in type '{ a: number; }' but required in type 'User'.",
		)
	}
	// 2x 5-digit TS18048 warning (distinct code + severity)
	lines = append(lines,
		"src/null_a.ts(5,2): warning TS18048: 'user' is possibly 'undefined'.",
		"src/null_b.ts(9,7): warning TS18048: 'user' is possibly 'undefined'.",
	)
	// 1 unique error
	lines = append(lines, "src/unique.ts(42,1): error TS2304: Cannot find name 'MissingSymbol'.")

	raw := strings.Join(lines, "\n")
	res := GroupDiagnostics(raw, DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !res.Grouped {
		t.Fatalf("expected TS diagnostics to group, got ungrouped")
	}
	if res.TotalMatched != 23 || res.RepeatedGroups != 3 || res.UniqueCount != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if len(res.Text) >= len(raw) || utf8cap.EscapedLen(res.Text) >= utf8cap.EscapedLen(raw) {
		t.Fatalf("expected strict shrinkage: raw=%d/%d grouped=%d/%d", len(raw), utf8cap.EscapedLen(raw), len(res.Text), utf8cap.EscapedLen(res.Text))
	}
	for _, want := range []string{
		"Diagnostics grouped (23 matched: 3 repeated, 1 unique):",
		"First error:",
		`C:\my project\src\file_01.ts(3,5): error TS2322:`,
		"12x (12 files) [TS2322]",
		"Property 'name' is missing",
		"8x (8 files) [TS2322]",
		"Property 'age' is missing",
		"2x (2 files) [warn TS18048]",
		"Cannot find name 'MissingSymbol'",
	} {
		if !strings.Contains(res.Text, want) {
			t.Fatalf("missing expected substring %q in:\n%s", want, res.Text)
		}
	}
}

func TestGroupDiagnosticsESLintStylishAndParseErrorPreserved(t *testing.T) {
	var lines []string
	for i := 1; i <= 10; i++ {
		lines = append(lines,
			fmt.Sprintf(`D:\repo with space\src\mod_%02d.tsx`, i),
			"  10:5   error    'unusedVal' is assigned a value but never used  @typescript-eslint/no-unused-vars",
			"  22:3   warning  Unexpected console statement                    no-console",
			"",
		)
	}
	lines = append(lines,
		`D:\repo with space\src\broken.ts`,
		"  3:1  error  Parsing error: Unexpected token }",
		"",
		"✖ 21 problems (11 errors, 10 warnings)",
	)
	raw := strings.Join(lines, "\n")
	res := GroupDiagnostics(raw, DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !res.Grouped {
		t.Fatalf("expected ESLint stylish to group")
	}
	if res.TotalMatched != 20 || res.RepeatedGroups != 2 || res.UniqueCount != 0 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	for _, want := range []string{
		"10x (10 files) [@typescript-eslint/no-unused-vars]",
		"10x (10 files) [warn no-console]",
		`D:\repo with space\src\broken.ts:3:1  error  Parsing error: Unexpected token }`,
		"✖ 21 problems (11 errors, 10 warnings)",
	} {
		if !strings.Contains(res.Text, want) {
			t.Fatalf("missing expected %q in:\n%s", want, res.Text)
		}
	}
}

func TestGroupDiagnosticsRuffSingleAndMultiline(t *testing.T) {
	var lines []string
	for i := 1; i <= 12; i++ {
		lines = append(lines, fmt.Sprintf(`\\server\share\pkg\a_%02d.py:%d:8: F401 [*] 'os' imported but unused`, i, i))
	}
	for i := 1; i <= 8; i++ {
		lines = append(lines,
			"E501 Line too long (120 > 88)",
			fmt.Sprintf(" --> src/mod_%02d.pyi:%d:89", i, i+10),
			"  |",
			"1 | x = 'a' * 120",
			"  |     ^^^^^^^^^",
			"  |",
			"help: Split line",
			"",
		)
	}
	// Notebook cell syntax is intentionally unrecognized and preserved if anchor / skipped safely.
	lines = append(lines,
		"F821 Undefined name `nb_var`",
		" --> Jupyter.ipynb:cell 3:1:7",
		"Found 21 errors.",
	)
	raw := strings.Join(lines, "\n")
	res := GroupDiagnostics(raw, DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !res.Grouped {
		t.Fatalf("expected Ruff diagnostics to group")
	}
	if res.TotalMatched != 20 || res.RepeatedGroups != 2 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	for _, want := range []string{
		"12x (12 files) [F401] [*] 'os' imported but unused",
		"8x (8 files) [E501] Line too long (120 > 88)",
		"Found 21 errors.",
	} {
		if !strings.Contains(res.Text, want) {
			t.Fatalf("missing expected %q in:\n%s", want, res.Text)
		}
	}
}

func TestGroupDiagnosticsRustPreventsE0308FalseMergeAndKeepsFirstFrame(t *testing.T) {
	var lines []string
	for i := 1; i <= 10; i++ {
		lines = append(lines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/int_%02d.rs:%d:5", i, i*10),
			"  |",
			fmt.Sprintf("%d |     let x: i32 = \"hello\";", i*10),
			"  |            ---   ^^^^^^^ expected `i32`, found `&str`",
			"  |",
			"",
		)
	}
	for i := 1; i <= 10; i++ {
		lines = append(lines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/bool_%02d.rs:%d:5", i, i*10),
			"  |",
			fmt.Sprintf("%d |     let ok: bool = \"hello\";", i*10),
			"  |             ----   ^^^^^^^ expected `bool`, found `&str`",
			"  |",
			"",
		)
	}
	// Short single-line Rust errors
	lines = append(lines,
		"src/short_a.rs:4:2: error[E0425]: cannot find value `foo` in this scope",
		"src/short_b.rs:9:2: error[E0425]: cannot find value `foo` in this scope",
		"error: could not compile `demo` due to 22 previous errors",
	)
	raw := strings.Join(lines, "\n")
	res := GroupDiagnostics(raw, DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !res.Grouped {
		t.Fatalf("expected Rust diagnostics to group")
	}
	if res.TotalMatched != 22 || res.RepeatedGroups != 3 {
		t.Fatalf("unexpected counts (E0308 must NOT falsely merge): %+v\n%s", res, res.Text)
	}
	for _, want := range []string{
		"10 |     let x: i32 = \"hello\";",
		"10x (10 files) [E0308] mismatched types — expected `i32`, found `&str`",
		"10x (10 files) [E0308] mismatched types — expected `bool`, found `&str`",
		"2x (2 files) [E0425] cannot find value `foo` in this scope",
		"error: could not compile `demo`",
	} {
		if !strings.Contains(res.Text, want) {
			t.Fatalf("missing expected %q in:\n%s", want, res.Text)
		}
	}
}

func TestGroupDiagnosticsGoExactMessageAndNoGoTestLogFalseMatch(t *testing.T) {
	var lines []string
	for i := 1; i <= 15; i++ {
		lines = append(lines, fmt.Sprintf("pkg/a_%02d.go:%d:2: undefined: Config", i, i+1))
	}
	for i := 1; i <= 5; i++ {
		lines = append(lines, fmt.Sprintf("pkg/b_%02d.go:%d:2: undefined: Client", i, i+1))
	}
	lines = append(lines, "pkg/c.go:99:1: syntax error: unexpected EOF")
	raw := strings.Join(lines, "\n")
	res := GroupDiagnostics(raw, DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !res.Grouped {
		t.Fatalf("expected Go diagnostics to group")
	}
	if res.TotalMatched != 21 || res.RepeatedGroups != 2 || res.UniqueCount != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if !strings.Contains(res.Text, "15x (15 files) [go] undefined: Config") ||
		!strings.Contains(res.Text, "5x (5 files) [go] undefined: Client") ||
		!strings.Contains(res.Text, "pkg/c.go:99:1: syntax error: unexpected EOF") {
		t.Fatalf("unexpected Go grouping output:\n%s", res.Text)
	}

	// Indented go test log lines must NOT be grouped as Go build diagnostics.
	var testLogs []string
	testLogs = append(testLogs, "--- FAIL: TestSuite (0.02s)")
	for i := 1; i <= 25; i++ {
		testLogs = append(testLogs, fmt.Sprintf("    suite_test.go:%d: expected 1, got 2", i))
	}
	resLogs := GroupDiagnostics(strings.Join(testLogs, "\n"), DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if resLogs.Grouped {
		t.Fatalf("indented go test logs must not be grouped as Go build errors:\n%s", resLogs.Text)
	}
}

func TestGroupDiagnosticsThresholdsAndEscapedBudget(t *testing.T) {
	// Fewer than 20 diagnostics and within budget -> must NOT group.
	var small []string
	for i := 1; i <= 10; i++ {
		small = append(small, fmt.Sprintf("pkg/a_%02d.go:%d:2: undefined: Config", i, i))
	}
	if res := GroupDiagnostics(strings.Join(small, "\n"), DiagGroupBudget{TriggerBytes: 4000, RenderBytes: 4000}); res.Grouped {
		t.Fatalf("expected <20 diagnostics within budget not to group:\n%s", res.Text)
	}

	// 19 diagnostics with long Windows backslash paths: raw <= 6000, JSON-escaped > 6000 -> MUST trigger via EscapedLen.
	var winLines []string
	longPrefix := `C:\very\deep\nested\windows\workspace\directory\structure\with\backslashes\component\submodule\alpha\beta\gamma\delta\epsilon\zeta\eta\theta\iota\kappa\lambda\mu\nu\xi\omicron\pi\rho\sigma\tau\upsilon\phi\chi\psi\omega\layer\sub\dir\pkg\file_`
	for i := 1; i <= 19; i++ {
		winLines = append(winLines, fmt.Sprintf(`%s%02d.go:%d:2: undefined: SharedConfigTypeInLongWindowsPath`, longPrefix, i, i))
	}
	winRaw := strings.Join(winLines, "\n")
	if len(winRaw) > 6000 || utf8cap.EscapedLen(winRaw) <= 6000 {
		t.Fatalf("test setup invariant failed: raw=%d escaped=%d", len(winRaw), utf8cap.EscapedLen(winRaw))
	}
	res := GroupDiagnostics(winRaw, DiagGroupBudget{TriggerBytes: 6000, RenderBytes: 5800})
	if !res.Grouped {
		t.Fatalf("expected JSON-escaped overflow to trigger grouping")
	}
	if utf8cap.EscapedLen(res.Text) > 5800 {
		t.Fatalf("grouped output exceeded RenderBytes escaped budget: %d > 5800", utf8cap.EscapedLen(res.Text))
	}

	// Budget lossless redline: within TriggerBytes (>= 20 diagnostics) but RenderBytes too tight to keep unique errors -> abort grouping.
	var mixed []string
	for i := 1; i <= 20; i++ {
		mixed = append(mixed, fmt.Sprintf("pkg/a_%02d.go:%d:2: undefined: Config", i, i))
	}
	for i := 1; i <= 5; i++ {
		mixed = append(mixed, fmt.Sprintf("pkg/u_%02d.go:%d:2: unique error number %d with extra description text", i, i, i))
	}
	mixedRaw := strings.Join(mixed, "\n")
	tightRes := GroupDiagnostics(mixedRaw, DiagGroupBudget{TriggerBytes: 8000, RenderBytes: 350})
	if tightRes.Grouped {
		t.Fatalf("expected lossless redline to reject grouping when unique errors would be truncated inside TriggerBytes:\n%s", tightRes.Text)
	}
}

func TestGroupDiagnosticsTAPExcludedFromCountAndCriticalPreserved(t *testing.T) {
	// 25 TAP TODO subtests containing fake Go-like errors + 3 real Go errors -> must NOT reach 20-diag threshold.
	var lines []string
	lines = append(lines, "TAP version 13")
	for i := 1; i <= 25; i++ {
		lines = append(lines,
			fmt.Sprintf("# Subtest: todo suite %02d", i),
			fmt.Sprintf("pkg/todo_%02d.go:%d:1: undefined: FakeTodoError", i, i),
			fmt.Sprintf("not ok %d - todo case %02d # TODO pending", i, i),
			"  ---",
			"  error: 'todo failure noise'",
			"  ...",
		)
	}
	for i := 1; i <= 3; i++ {
		lines = append(lines, fmt.Sprintf("pkg/real_%02d.go:%d:1: undefined: RealError", i, i))
	}
	res := GroupDiagnostics(strings.Join(lines, "\n"), DiagGroupBudget{TriggerBytes: 8000, RenderBytes: 8000})
	if res.Grouped {
		t.Fatalf("TAP TODO blocks must not inflate diagnostic count to trigger grouping:\n%s", res.Text)
	}

	// Over-budget failure with 30 repeated Go errors + critical crash notice + RenderChars cap.
	var crashLines []string
	for i := 1; i <= 30; i++ {
		crashLines = append(crashLines, fmt.Sprintf("pkg/mod_%02d.go:%d:4: undefined: BrokenServiceDependencyName", i, i))
	}
	crashLines = append(crashLines, "Crash diagnostic: segmentation fault (SIGSEGV / 139) due to invalid memory access.")
	crashRaw := strings.Join(crashLines, "\n")
	cRes := GroupDiagnostics(crashRaw, DiagGroupBudget{TriggerBytes: 500, RenderBytes: 500, RenderChars: 450})
	if !cRes.Grouped {
		t.Fatalf("expected crash output to group")
	}
	if utf8.RuneCountInString(cRes.Text) > 450 || utf8cap.EscapedLen(cRes.Text) > 500 {
		t.Fatalf("exceeded budget: chars=%d esc=%d", utf8.RuneCountInString(cRes.Text), utf8cap.EscapedLen(cRes.Text))
	}
	if !strings.Contains(cRes.Text, "Crash diagnostic: segmentation fault") {
		t.Fatalf("expected crash diagnostic preserved:\n%s", cRes.Text)
	}
}

func TestGroupDiagnosticsDeepSubReasonsRustXORAndNoteAndTAPBailOut(t *testing.T) {
	// 1. TypeScript 3-level nested TS2322: levels 1-2 match, level 3 differs (string vs boolean) -> must NOT merge!
	var tsLines []string
	for i := 1; i <= 10; i++ {
		tsLines = append(tsLines,
			fmt.Sprintf("src/str_%02d.ts(%d,3): error TS2322: Type 'OuterA' is not assignable to type 'OuterB'.", i, i),
			"  Types of property 'config' are incompatible.",
			"    Type 'InnerA' is not assignable to type 'InnerB'.",
			"      Type 'string' is not assignable to type 'number'.",
		)
	}
	for i := 1; i <= 10; i++ {
		tsLines = append(tsLines,
			fmt.Sprintf("src/bool_%02d.ts(%d,3): error TS2322: Type 'OuterA' is not assignable to type 'OuterB'.", i, i),
			"  Types of property 'config' are incompatible.",
			"    Type 'InnerA' is not assignable to type 'InnerB'.",
			"      Type 'boolean' is not assignable to type 'number'.",
		)
	}
	tsRes := GroupDiagnostics(strings.Join(tsLines, "\n"), DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !tsRes.Grouped || tsRes.RepeatedGroups != 2 || tsRes.TotalMatched != 20 {
		t.Fatalf("deep TS2322 must split into 2 groups, got %+v\n%s", tsRes, tsRes.Text)
	}
	if !strings.Contains(tsRes.Text, "Type 'string' is not assignable to type 'number'") ||
		!strings.Contains(tsRes.Text, "Type 'boolean' is not assignable to type 'number'") {
		t.Fatalf("deep TS2322 leaf root causes missing:\n%s", tsRes.Text)
	}

	// 2. Go 3-line tab continuation differing only on line 3 -> must NOT merge!
	var goLines []string
	for i := 1; i <= 10; i++ {
		goLines = append(goLines,
			fmt.Sprintf("pkg/a_%02d.go:%d:5: cannot use v (variable of type Impl) as Handler value in argument to Register:", i, i),
			"\tImpl does not implement Handler",
			"\t\thave Run(int)",
			"\t\twant Run(string)",
		)
	}
	for i := 1; i <= 10; i++ {
		goLines = append(goLines,
			fmt.Sprintf("pkg/b_%02d.go:%d:5: cannot use v (variable of type Impl) as Handler value in argument to Register:", i, i),
			"\tImpl does not implement Handler",
			"\t\thave Run(int)",
			"\t\twant Run(bool)",
		)
	}
	goRes := GroupDiagnostics(strings.Join(goLines, "\n"), DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !goRes.Grouped || goRes.RepeatedGroups != 2 || goRes.TotalMatched != 20 {
		t.Fatalf("deep Go continuations must split into 2 groups, got %+v\n%s", goRes, goRes.Text)
	}

	// 3. Rust XOR '^' in numbered source code line + multiline `= note: expected/found` -> must NOT merge!
	var rustLines []string
	for i := 1; i <= 6; i++ {
		rustLines = append(rustLines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/xor_i32_%02d.rs:%d:18", i, i*5),
			"  |",
			fmt.Sprintf("%d |     let x: i32 = 1u8 ^ 2;", i*5),
			"  |            ---   ^^^^^^^ expected `i32`, found `u8`",
			"  |",
			"",
		)
	}
	for i := 1; i <= 6; i++ {
		rustLines = append(rustLines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/xor_bool_%02d.rs:%d:19", i, i*5),
			"  |",
			fmt.Sprintf("%d |     let x: bool = 1u8 ^ 2;", i*5),
			"  |            ----   ^^^^^^^ expected `bool`, found `u8`",
			"  |",
			"",
		)
	}
	for i := 1; i <= 5; i++ {
		rustLines = append(rustLines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/note_a_%02d.rs:%d:9", i, i*5),
			"  |",
			fmt.Sprintf("%d |     bar(x);", i*5),
			"  |         ^",
			"  |",
			"  = note: expected struct `Alpha`",
			"             found struct `Beta`",
			"",
		)
	}
	for i := 1; i <= 5; i++ {
		rustLines = append(rustLines,
			"error[E0308]: mismatched types",
			fmt.Sprintf(" --> src/note_b_%02d.rs:%d:9", i, i*5),
			"  |",
			fmt.Sprintf("%d |     bar(y);", i*5),
			"  |         ^",
			"  |",
			"  = note: expected struct `Gamma`",
			"             found struct `Delta`",
			"",
		)
	}
	rustRes := GroupDiagnostics(strings.Join(rustLines, "\n"), DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !rustRes.Grouped || rustRes.RepeatedGroups != 4 || rustRes.TotalMatched != 22 {
		t.Fatalf("Rust XOR and multiline note E0308 must produce 4 distinct groups, got %+v\n%s", rustRes, rustRes.Text)
	}
	if strings.Contains(rustRes.Text, "mismatched types — 2;") {
		t.Fatalf("XOR operator in source line was misparsed as caret label:\n%s", rustRes.Text)
	}
	for _, want := range []string{
		"expected `i32`, found `u8`",
		"expected `bool`, found `u8`",
		"expected struct `Alpha`; found struct `Beta`",
		"expected struct `Gamma`; found struct `Delta`",
	} {
		if !strings.Contains(rustRes.Text, want) {
			t.Fatalf("missing Rust annotation %q in:\n%s", want, rustRes.Text)
		}
	}

	// 4. TAP `Bail out!` must be preserved as a critical notice.
	var bailLines []string
	bailLines = append(bailLines, "TAP version 13")
	for i := 1; i <= 25; i++ {
		bailLines = append(bailLines, fmt.Sprintf("pkg/b_%02d.go:%d:2: undefined: Config", i, i))
	}
	bailLines = append(bailLines, "Bail out! database unavailable")
	bailRes := GroupDiagnostics(strings.Join(bailLines, "\n"), DiagGroupBudget{TriggerBytes: 7900, RenderBytes: 7900})
	if !bailRes.Grouped || !strings.Contains(bailRes.Text, "Bail out! database unavailable") {
		t.Fatalf("expected TAP Bail out! preserved in grouped output:\n%s", bailRes.Text)
	}
}
