package search

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
	"agy-dart/internal/security"
)

const defaultGitTimeout = 10 * time.Second

func isGitGrepCommand(safeArgs []string) bool {
	for i, a := range safeArgs {
		if a == "--no-pager" && i+1 < len(safeArgs) {
			return safeArgs[i+1] == "grep"
		}
	}
	return false
}

func hasGitGrepFlag(safeArgs []string, target string) bool {
	inGrep := false
	for i, a := range safeArgs {
		if !inGrep {
			if a == "--no-pager" && i+1 < len(safeArgs) && safeArgs[i+1] == "grep" {
				inGrep = true
			}
			continue
		}
		if a == "grep" {
			continue
		}
		if a == "--" {
			break
		}
		if a == target {
			return true
		}
	}
	return false
}

func gitGrepLineIsSensitive(line string) bool {
	if line == "" || line == "--" {
		return false
	}
	sep := strings.IndexAny(line, ":\x00")
	if sep >= 0 {
		if sens, _ := security.DetectSensitiveFile(line[:sep]); sens {
			return true
		}
		rest := line[sep+1:]
		if sep2 := strings.IndexAny(rest, ":\x00"); sep2 > 0 {
			if sens, _ := security.DetectSensitiveFile(rest[:sep2]); sens {
				return true
			}
		}
	} else if sens, _ := security.DetectSensitiveFile(line); sens {
		return true
	}
	limit := len(line)
	if sep >= 0 && sep < limit {
		limit = sep
	}
	for i := 0; i < limit; i++ {
		if line[i] != '-' {
			continue
		}
		j := i + 1
		for j < limit && line[j] >= '0' && line[j] <= '9' {
			j++
		}
		if j > i+1 && j < len(line) && line[j] == '-' {
			if sens, _ := security.DetectSensitiveFile(line[:i]); sens {
				return true
			}
		}
	}
	return false
}

func RunGit(ctx context.Context, root pathutil.Abs, rawArgs []string, maxResults int, denySensitive bool) (Result, error) {
	if root == "" {
		return Result{}, fmt.Errorf("git search requires a workspace root")
	}
	safeArgs, err := security.ValidateReadOnlyGitArgs(rawArgs)
	if err != nil {
		return Result{}, err
	}
	isGrep := isGitGrepCommand(safeArgs)
	if denySensitive && isGrep && hasGitGrepFlag(safeArgs, "--no-exclude-standard") {
		return Result{}, fmt.Errorf("flag %q is not allowed when sensitive file guard is enabled", "--no-exclude-standard")
	}
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, defaultGitTimeout)
		defer cancel()
	}
	out, err := proc.Run(ctx, proc.Spec{
		Path: "git",
		Args: safeArgs,
		Dir:  string(root),
	})
	if out.TimedOut {
		return Result{}, fmt.Errorf("git command timed out")
	}
	stdout := out.Stdout.String()
	stderr := strings.TrimSpace(out.Stderr.String())
	if out.ExitCode != 0 {
		// git grep exits 1 with empty stdout/stderr when no matches are found.
		var exitErr *exec.ExitError
		if out.ExitCode == 1 && stderr == "" && stdout == "" && isGitGrepCommand(safeArgs) && (err == nil || errors.As(err, &exitErr)) {
			return Result{Engine: "git"}, nil
		}
		if stderr != "" {
			return Result{}, fmt.Errorf("git exited %d: %s", out.ExitCode, stderr)
		}
		if err != nil {
			return Result{}, err
		}
		return Result{}, fmt.Errorf("git exited %d", out.ExitCode)
	}
	if err != nil {
		return Result{}, err
	}

	limit := clampInt(maxResults, 40, 1, 200)
	lines := strings.Split(strings.ReplaceAll(stdout, "\r\n", "\n"), "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	if denySensitive && isGrep {
		filtered := make([]string, 0, len(lines))
		for _, ln := range lines {
			if gitGrepLineIsSensitive(ln) {
				continue
			}
			filtered = append(filtered, ln)
		}
		lines = filtered
	}
	truncated := false
	if len(lines) > limit*10 {
		lines = lines[:limit*10]
		truncated = true
	}
	gitOutput := strings.Join(lines, "\n")
	if denySensitive && gitOutput != "" {
		gitOutput, _ = security.Redact(gitOutput)
	}
	return Result{
		Engine:       "git",
		GitOutput:    gitOutput,
		TotalMatches: len(lines),
		Truncated:    truncated,
	}, nil
}
