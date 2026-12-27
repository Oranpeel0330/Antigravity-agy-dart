package installer

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"agy-dart/internal/lockfile"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/proc"
)

const (
	defaultFreshLockGrace = 2 * time.Second
	defaultLockRetryDelay = 25 * time.Millisecond
	defaultLockMaxRetries = 12
)

type lockPayload struct {
	PID       int      `json:"pid"`
	StartedAt int64    `json:"startedAt"`
	Token     string   `json:"token"`
	Action    string   `json:"action,omitempty"`
	Targets   []string `json:"targets,omitempty"`
}

type LockOptions struct {
	Action         string
	Targets        []string
	Now            func() time.Time
	FreshLockGrace time.Duration
	StaleLockAge   time.Duration // Deprecated: elapsed time never proves an owner is dead.
	RetryDelay     time.Duration
	MaxRetries     int
	ProbePID       func(pid int) bool
	Sleep          func(time.Duration)
}

type LockHandle struct {
	path  string
	token string
	info  os.FileInfo
}

type lockStatus uint8

const (
	lockMissing lockStatus = iota
	lockActive
	lockInitializing
	lockStale
	lockEperm
)

type lockInspection struct {
	status    lockStatus
	pid       int
	startedAt int64
	action    string
	snapshot  lockfile.Snapshot
}

func newUUIDv4() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		now := time.Now().UnixNano()
		return fmt.Sprintf("fallback-%d", now)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	var out [36]byte
	hex.Encode(out[0:8], b[0:4])
	out[8] = '-'
	hex.Encode(out[9:13], b[4:6])
	out[13] = '-'
	hex.Encode(out[14:18], b[6:8])
	out[18] = '-'
	hex.Encode(out[19:23], b[8:10])
	out[23] = '-'
	hex.Encode(out[24:36], b[10:16])
	return string(out[:])
}

func isDarwinSystemRootSymlink(cur, target string) bool {
	if runtime.GOOS != "darwin" || cur == target {
		return false
	}
	return cur == "/var" || cur == "/tmp" || cur == "/etc"
}

func guardNoSymlinkChain(p string) error {
	cleaned := filepath.Clean(p)
	for cur := cleaned; ; {
		info, err := os.Lstat(cur)
		if err == nil {
			if info.Mode()&os.ModeSymlink != 0 && !isDarwinSystemRootSymlink(cur, cleaned) {
				return fmt.Errorf("refusing symlinked path: %s", cur)
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return nil
}

func parseLockPayload(raw []byte) (lockPayload, string) {
	trimmed := strings.TrimSpace(strings.TrimPrefix(string(raw), "\uFEFF"))
	if trimmed == "" {
		return lockPayload{}, "empty"
	}
	if pid, err := strconv.Atoi(trimmed); err == nil && pid > 0 {
		return lockPayload{PID: pid}, "valid"
	}
	var p lockPayload
	if err := json.Unmarshal([]byte(trimmed), &p); err == nil && p.PID > 0 {
		return p, "valid"
	}
	return lockPayload{}, "corrupt"
}

func inspectLockFile(path string, opts LockOptions) (lockInspection, error) {
	snap, err := lockfile.Read(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return lockInspection{status: lockMissing}, nil
		}
		if errors.Is(err, os.ErrPermission) {
			return lockInspection{status: lockEperm}, nil
		}
		return lockInspection{}, err
	}
	parsed, kind := parseLockPayload(snap.Data)
	if kind != "valid" {
		if opts.Now().Sub(snap.Info.ModTime()) < opts.FreshLockGrace {
			return lockInspection{status: lockInitializing}, nil
		}
		return lockInspection{}, fmt.Errorf("cannot determine owner of target lock at %s", path)
	}
	if parsed.PID == os.Getpid() || opts.ProbePID(parsed.PID) {
		return lockInspection{
			status:    lockActive,
			pid:       parsed.PID,
			startedAt: parsed.StartedAt,
			action:    parsed.Action,
		}, nil
	}
	return lockInspection{status: lockStale, snapshot: snap}, nil
}

func createLockExclusive(lockPath string, opts LockOptions) (*LockHandle, error) {
	token := newUUIDv4()
	payload := lockPayload{
		PID:       os.Getpid(),
		StartedAt: opts.Now().UnixMilli(),
		Token:     token,
		Action:    opts.Action,
		Targets:   opts.Targets,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	data = append(data, '\n')

	info, err := lockfile.Publish(lockPath, data)
	if err != nil {
		return nil, err
	}
	return &LockHandle{path: lockPath, token: token, info: info}, nil
}

func AcquireTargetsLock(lockPath pathutil.Abs, opts LockOptions) (*LockHandle, error) {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.FreshLockGrace <= 0 {
		opts.FreshLockGrace = defaultFreshLockGrace
	}
	if opts.RetryDelay <= 0 {
		opts.RetryDelay = defaultLockRetryDelay
	}
	if opts.MaxRetries <= 0 {
		opts.MaxRetries = defaultLockMaxRetries
	}
	if opts.ProbePID == nil {
		opts.ProbePID = proc.Alive
	}
	if opts.Sleep == nil {
		opts.Sleep = time.Sleep
	}

	lp := string(lockPath)
	if err := guardNoSymlinkChain(lp); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(lp), 0o755); err != nil {
		return nil, err
	}
	reclaimPath := lp + ".reclaim"

	for attempt := 0; attempt <= opts.MaxRetries; attempt++ {
		h, err := createLockExclusive(lp, opts)
		if err == nil {
			return h, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}

		info, ierr := inspectLockFile(lp, opts)
		if ierr != nil {
			return nil, ierr
		}
		switch info.status {
		case lockMissing:
			continue
		case lockActive:
			startedHint := ""
			if info.startedAt > 0 {
				startedHint = ", started " + time.UnixMilli(info.startedAt).UTC().Format(time.RFC3339)
			}
			actionHint := ""
			if info.action != "" {
				actionHint = ", action=" + info.action
			}
			return nil, fmt.Errorf(
				"another agy-dart target operation is already in progress (PID %d%s%s, lock: %s)",
				info.pid, actionHint, startedHint, lp,
			)
		case lockEperm:
			return nil, fmt.Errorf("cannot inspect or reclaim target lock held by inaccessible process at %s", lp)
		case lockInitializing:
			if attempt < opts.MaxRetries {
				opts.Sleep(opts.RetryDelay)
				continue
			}
			return nil, fmt.Errorf("target lock %s is currently being initialized by another process", lp)
		case lockStale:
			h, err := reclaimAndAcquire(lp, reclaimPath, info.snapshot, opts)
			if h != nil {
				return h, nil
			}
			if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, os.ErrExist) {
				return nil, err
			}
			if attempt < opts.MaxRetries {
				opts.Sleep(opts.RetryDelay)
			}
		}
	}

	return nil, fmt.Errorf("unable to acquire target lock at %s after %d retries", lp, opts.MaxRetries)
}

func reclaimAndAcquire(path, guardPath string, stale lockfile.Snapshot, opts LockOptions) (*LockHandle, error) {
	if err := guardNoSymlinkChain(guardPath); err != nil {
		return nil, err
	}
	guardOpts := opts
	guardOpts.Action = "reclaim"
	guardOpts.Targets = nil
	guard, err := createLockExclusive(guardPath, guardOpts)
	if errors.Is(err, os.ErrExist) {
		current, err := inspectLockFile(guardPath, opts)
		if err == nil && current.status == lockStale {
			_, err = current.snapshot.Reclaim(guardPath, newUUIDv4())
		}
		return nil, err
	}
	if err != nil {
		return nil, err
	}
	defer guard.Release()

	confirmed, err := inspectLockFile(path, opts)
	if err != nil || confirmed.status != lockStale || !stale.Matches(confirmed.snapshot) || !guard.owns() {
		return nil, err
	}
	if removed, err := stale.Reclaim(path, guard.token); err != nil || !removed {
		return nil, err
	}
	return createLockExclusive(path, opts)
}

func (h *LockHandle) owns() bool {
	if h == nil || h.token == "" || h.path == "" {
		return false
	}
	cur, err := lockfile.Read(h.path)
	if err != nil || !os.SameFile(h.info, cur.Info) {
		return false
	}
	payload, kind := parseLockPayload(cur.Data)
	return kind == "valid" && payload.PID == os.Getpid() && payload.Token == h.token
}

func (h *LockHandle) Release() {
	if h.owns() {
		_ = os.Remove(h.path)
		h.token = ""
	}
}
