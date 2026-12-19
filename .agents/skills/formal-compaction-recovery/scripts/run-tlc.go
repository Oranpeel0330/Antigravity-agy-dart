// Runs TLC on spec/CompactionRecovery.tla from a scratch copy so TLC's state
// directories never land in the repository.
//
// Usage:
//
//	go run .agents/skills/formal-compaction-recovery/scripts/run-tlc.go [--jar <tla2tools.jar>] [--mutants | --break <Guard> | --current]
//
// Exit codes: 0 expected outcome, 1 unexpected outcome, 2 could not run.
package main

import (
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

var guards = map[string]string{
	"StaleEpisodeGate":         "NoStaleCompactionAnchor",
	"ResumeSuppressesAnchor":   "NoAnchorAfterCtxResume",
	"SlashCompactDeferGate":    "NoAnchorOnPendingSlashCompact",
	"PrimarySessionGate":       "NoNonPrimaryAnchor",
	"SealedAnchorDedup":        "SingleShotAnchorPerEpisode",
	"CommitBeforeEmit":         "SingleShotAnchorPerEpisode",
	"InvalidateOnCompact":      "NoStaleReadDedupAfterCompact",
	"GateRespectsReadDedup":    "NoStaleReadDedupAfterCompact",
	"AtomicInvalidateAndMark":  "NoPostCompactReadWipe",
	"TailSeekGuard":            "NoStaleReadDedupAfterCompact",
	"StableEpisodeKey":         "NoHotTurnAnchorInjection",
	"MonotonicEpisodeHistory":  "NoStaleEpisodeReplay",
	"ResumeClearsSessionReads": "NoStaleReadDedupAfterResume",
}

var guardOrder = []string{
	"StaleEpisodeGate",
	"ResumeSuppressesAnchor",
	"SlashCompactDeferGate",
	"PrimarySessionGate",
	"SealedAnchorDedup",
	"CommitBeforeEmit",
	"InvalidateOnCompact",
	"GateRespectsReadDedup",
	"AtomicInvalidateAndMark",
	"TailSeekGuard",
	"StableEpisodeKey",
	"MonotonicEpisodeHistory",
	"ResumeClearsSessionReads",
}

func die(msg string) {
	fmt.Printf("run-tlc could not run: %s\n", msg)
	os.Exit(2)
}

type tlcResult struct {
	out      string
	passed   bool
	violated string
}

var violatedRe = regexp.MustCompile(`Error: Invariant (\w+) is violated`)

func runTLC(workDir, jarPath, cfgName, workers string) tlcResult {
	metaDir := filepath.Join(workDir, "states-"+cfgName)
	cmd := exec.Command("java",
		"-XX:+UseParallelGC",
		"-cp", jarPath,
		"tlc2.TLC",
		"-workers", workers,
		"-metadir", metaDir,
		"-config", cfgName,
		"CompactionRecovery.tla",
	)
	cmd.Dir = workDir
	outBytes, err := cmd.CombinedOutput()
	if err != nil && cmd.ProcessState == nil {
		die(fmt.Sprintf("java did not start (%v); TLC needs Java 11 or newer on PATH", err))
	}
	out := string(outBytes)
	violated := ""
	if m := violatedRe.FindStringSubmatch(out); len(m) >= 2 {
		violated = m[1]
	}
	return tlcResult{
		out:      out,
		passed:   strings.Contains(out, "Model checking completed. No error has been found."),
		violated: violated,
	}
}

func brokenCfg(workDir, name string) string {
	baseCfg := "CompactionRecovery.cfg"
	cfgPath := filepath.Join(workDir, baseCfg)
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		die(err.Error())
	}
	re := regexp.MustCompile(`(?m)^(\s*` + regexp.QuoteMeta(name) + `\s*=\s*)TRUE\s*$`)
	if !re.Match(raw) {
		die(fmt.Sprintf("%s has no line %q", baseCfg, name+" = TRUE"))
	}
	replaced := re.ReplaceAllString(string(raw), "${1}FALSE")
	outName := "Broken-" + name + ".cfg"
	if err := os.WriteFile(filepath.Join(workDir, outName), []byte(replaced), 0o644); err != nil {
		die(err.Error())
	}
	return outName
}

func defaultJarPath() string {
	if v := strings.TrimSpace(os.Getenv("TLA2TOOLS_JAR")); v != "" {
		return v
	}
	return strings.TrimSpace(os.Getenv("TLA2TOOLS"))
}

func main() {
	var (
		jarPath    string
		mutants    bool
		breakGuard string
		current    bool
		specDir    string
	)
	flag.StringVar(&jarPath, "jar", defaultJarPath(), "path to tla2tools.jar (or set TLA2TOOLS_JAR / TLA2TOOLS)")
	flag.BoolVar(&mutants, "mutants", false, "check every broken variant; each must violate its property")
	flag.StringVar(&breakGuard, "break", "", "check one broken variant (Guard = FALSE) and print its trace")
	flag.BoolVar(&current, "current", false, "run CompactionRecoveryCurrent.cfg aligned to current sync commit 6165b31")
	flag.StringVar(&specDir, "spec-dir", filepath.Join(".agents", "skills", "formal-compaction-recovery", "spec"), "directory containing CompactionRecovery.tla and .cfg files")
	flag.Parse()

	if strings.TrimSpace(jarPath) == "" {
		die("give the TLC jar with --jar <path to tla2tools.jar>, TLA2TOOLS_JAR, or TLA2TOOLS")
	}
	absJar, err := filepath.Abs(jarPath)
	if err != nil {
		die(err.Error())
	}
	if _, err := os.Stat(absJar); err != nil {
		die("TLC jar not found: " + absJar)
	}
	if breakGuard != "" && guards[breakGuard] == "" {
		die("--break takes one of: " + strings.Join(guardOrder, ", "))
	}

	entries, err := os.ReadDir(specDir)
	if err != nil {
		die(fmt.Sprintf("read spec-dir %s: %v", specDir, err))
	}
	workDir, err := os.MkdirTemp("", "agy-dart-compaction-tlc-*")
	if err != nil {
		die(err.Error())
	}
	defer func() { _ = os.RemoveAll(workDir) }()

	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(specDir, e.Name()))
		if err != nil {
			die(err.Error())
		}
		if err := os.WriteFile(filepath.Join(workDir, e.Name()), data, 0o644); err != nil {
			die(err.Error())
		}
	}

	code := 0
	switch {
	case current:
		fmt.Println("=== CompactionRecoveryCurrent.cfg (aligned to sync commit 6165b31)")
		res := runTLC(workDir, absJar, "CompactionRecoveryCurrent.cfg", "1")
		fmt.Println(strings.TrimRight(res.out, "\r\n"))
		if !res.passed {
			code = 1
		}
		if code == 0 {
			fmt.Println("\nPASS: TLC found no violation in CompactionRecoveryCurrent.cfg")
		} else {
			fmt.Printf("\nFAIL: CompactionRecoveryCurrent.cfg violated %s\n", res.violated)
		}
	case breakGuard != "":
		fmt.Printf("=== broken variant: %s = FALSE (must violate %s)\n", breakGuard, guards[breakGuard])
		res := runTLC(workDir, absJar, brokenCfg(workDir, breakGuard), "1")
		fmt.Println(strings.TrimRight(res.out, "\r\n"))
		if res.violated != guards[breakGuard] {
			code = 1
		}
		if code == 0 {
			fmt.Printf("\nCAUGHT: %s is violated, as it must be\n", res.violated)
		} else {
			fmt.Printf("\nNOT CAUGHT: expected %s to be violated\n", guards[breakGuard])
		}
	case mutants:
		for _, name := range guardOrder {
			prop := guards[name]
			res := runTLC(workDir, absJar, brokenCfg(workDir, name), "1")
			ok := res.violated == prop
			if !ok {
				code = 1
			}
			status := "NOT CAUGHT"
			if ok {
				status = "CAUGHT    "
			}
			viol := "no violation"
			if res.violated != "" {
				viol = res.violated + " violated"
			}
			fmt.Printf("%s  %s = FALSE  ->  %s (expected %s)\n", status, name, viol, prop)
		}
		if code == 0 {
			fmt.Println("\nPASS: every broken variant violates the property that guards it")
		} else {
			fmt.Println("\nFAIL: a broken variant slipped through; the spec no longer tests that guard")
		}
	default:
		for _, cfg := range []string{"CompactionRecovery.cfg", "CompactionRecoveryDeep.cfg"} {
			fmt.Println("=== " + cfg)
			res := runTLC(workDir, absJar, cfg, "auto")
			fmt.Println(strings.TrimRight(res.out, "\r\n"))
			if !res.passed {
				code = 1
			}
		}
		if code == 0 {
			fmt.Println("\nPASS: TLC found no violation in any configuration")
		} else {
			fmt.Println("\nFAIL: read the trace above")
		}
	}

	os.Exit(code)
}
