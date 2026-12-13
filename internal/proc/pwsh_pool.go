package proc

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	pwshPoolMaxIdlePerKey = 4
	pwshPoolIdleTTL       = 60 * time.Second
	pwshReadChunkBytes    = 32 * 1024
)

// PowerShellPoolOptions configures an inline PowerShell execution on the
// persistent PowerShell worker pool.
type PowerShellPoolOptions struct {
	Code       string
	Dir        string
	Env        []string
	PreferPwsh bool
	Capture    Capture
	Timeout    time.Duration
	OnStdout   func([]byte)
	OnStderr   func([]byte)
}

type pwshPoolKey struct {
	bin     string
	envHash string
}

type pwshPoolManager struct {
	mu      sync.Mutex
	idle    map[pwshPoolKey][]*pwshWorker
	reaping bool
}

var defaultPwshPool = &pwshPoolManager{
	idle: make(map[pwshPoolKey][]*pwshWorker),
}

// ClosePowerShellPool terminates all idle pooled PowerShell workers.
func ClosePowerShellPool() {
	defaultPwshPool.mu.Lock()
	var victims []*pwshWorker
	for k, list := range defaultPwshPool.idle {
		victims = append(victims, list...)
		delete(defaultPwshPool.idle, k)
	}
	defaultPwshPool.mu.Unlock()
	for _, w := range victims {
		w.close()
	}
}

func envFingerprint(env []string) string {
	sorted := make([]string, len(env))
	copy(sorted, env)
	sort.Strings(sorted)
	h := sha256.New()
	for _, kv := range sorted {
		h.Write([]byte(kv))
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (m *pwshPoolManager) acquire(key pwshPoolKey, env []string) (*pwshWorker, error) {
	m.mu.Lock()
	list := m.idle[key]
	for len(list) > 0 {
		w := list[len(list)-1]
		list = list[:len(list)-1]
		if w.isAlive() {
			if len(list) == 0 {
				delete(m.idle, key)
			} else {
				m.idle[key] = list
			}
			m.mu.Unlock()
			return w, nil
		}
		w.close()
	}
	delete(m.idle, key)
	m.mu.Unlock()

	return spawnPwshWorker(key, env)
}

func (m *pwshPoolManager) release(w *pwshWorker) {
	if w == nil || !w.isAlive() {
		if w != nil {
			w.close()
		}
		return
	}
	w.lastUsed = time.Now()
	m.mu.Lock()
	list := m.idle[w.key]
	if len(list) >= pwshPoolMaxIdlePerKey {
		m.mu.Unlock()
		w.close()
		return
	}
	m.idle[w.key] = append(list, w)
	if !m.reaping {
		m.reaping = true
		go m.reapLoop()
	}
	m.mu.Unlock()
}

func (m *pwshPoolManager) reapLoop() {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		now := time.Now()
		var expired []*pwshWorker
		m.mu.Lock()
		for k, list := range m.idle {
			kept := list[:0]
			for _, w := range list {
				if !w.isAlive() || now.Sub(w.lastUsed) >= pwshPoolIdleTTL {
					expired = append(expired, w)
				} else {
					kept = append(kept, w)
				}
			}
			if len(kept) == 0 {
				delete(m.idle, k)
			} else {
				m.idle[k] = kept
			}
		}
		empty := len(m.idle) == 0
		if empty {
			m.reaping = false
		}
		m.mu.Unlock()
		for _, w := range expired {
			w.close()
		}
		if empty {
			return
		}
	}
}

type pwshRunSink struct {
	outCap      *captureWriter
	errCap      *captureWriter
	outSentinel []byte
	errSentinel []byte

	outDone chan int
	errDone chan struct{}
}

type pwshWorker struct {
	key      pwshPoolKey
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	killFn   func()
	waitCh   chan struct{}
	dead     atomic.Bool
	lastUsed time.Time

	sinkMu sync.Mutex
	sink   *pwshRunSink
}

func spawnPwshWorker(key pwshPoolKey, env []string) (*pwshWorker, error) {
	cmd := exec.Command(
		key.bin,
		"-NoLogo",
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-Command", "-",
	)
	if len(env) > 0 {
		cmd.Env = env
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("proc: pwsh stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("proc: pwsh stdout pipe: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("proc: pwsh stderr pipe: %w", err)
	}

	killFn, err := startPersistentProcess(cmd)
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("proc: start persistent pwsh: %w", err)
	}

	w := &pwshWorker{
		key:      key,
		cmd:      cmd,
		stdin:    stdin,
		killFn:   killFn,
		waitCh:   make(chan struct{}),
		lastUsed: time.Now(),
	}

	go func() {
		_ = cmd.Wait()
		w.dead.Store(true)
		close(w.waitCh)
	}()

	go w.readStdout(stdout)
	go w.readStderr(stderr)

	// Initialize UTF-8 console encoding once for the worker lifetime.
	initCmd := psUTF8Prelude + " $ProgressPreference = 'SilentlyContinue'\n"
	if _, err := io.WriteString(w.stdin, initCmd); err != nil {
		w.close()
		return nil, fmt.Errorf("proc: init persistent pwsh: %w", err)
	}
	return w, nil
}

func (w *pwshWorker) isAlive() bool {
	if w == nil || w.dead.Load() {
		return false
	}
	select {
	case <-w.waitCh:
		return false
	default:
		return true
	}
}

func (w *pwshWorker) close() {
	if w == nil {
		return
	}
	w.dead.Store(true)
	if w.stdin != nil {
		_ = w.stdin.Close()
	}
	if w.killFn != nil {
		w.killFn()
	}
	select {
	case <-w.waitCh:
	case <-time.After(500 * time.Millisecond):
	}
}

func (w *pwshWorker) activeSink() *pwshRunSink {
	w.sinkMu.Lock()
	s := w.sink
	w.sinkMu.Unlock()
	return s
}

func (w *pwshWorker) readStdout(r io.Reader) {
	tmp := make([]byte, pwshReadChunkBytes)
	var pending []byte
	for {
		n, err := r.Read(tmp)
		if n > 0 {
			s := w.activeSink()
			if s != nil {
				pending = append(pending, tmp[:n]...)
				pending = w.drainStdoutBuffer(s, pending)
			}
		}
		if err != nil {
			w.dead.Store(true)
			if s := w.activeSink(); s != nil {
				if len(pending) > 0 {
					_, _ = s.outCap.Write(pending)
					pending = nil
				}
				select {
				case s.outDone <- -1:
				default:
				}
			}
			return
		}
	}
}

func (w *pwshWorker) drainStdoutBuffer(s *pwshRunSink, buf []byte) []byte {
	idx := bytes.Index(buf, s.outSentinel)
	if idx >= 0 {
		after := buf[idx+len(s.outSentinel):]
		nl := bytes.IndexByte(after, '\n')
		if nl < 0 {
			// Sentinel found, wait for the trailing ":<rc>\n".
			return buf
		}
		if idx > 0 {
			_, _ = s.outCap.Write(buf[:idx])
		}
		codePart := strings.TrimSpace(string(after[:nl]))
		codePart = strings.TrimPrefix(codePart, ":")
		rc := 0
		if parsed, pErr := strconv.Atoi(codePart); pErr == nil {
			rc = parsed
		}
		select {
		case s.outDone <- rc:
		default:
		}
		rem := after[nl+1:]
		if len(rem) == 0 {
			return buf[:0]
		}
		next := make([]byte, len(rem))
		copy(next, rem)
		return next
	}

	// Keep a tail window of len(outSentinel)-1 bytes in case the sentinel straddles reads.
	keep := len(s.outSentinel) - 1
	if len(buf) > keep {
		flushLen := len(buf) - keep
		_, _ = s.outCap.Write(buf[:flushLen])
		copy(buf, buf[flushLen:])
		return buf[:keep]
	}
	return buf
}

func (w *pwshWorker) readStderr(r io.Reader) {
	tmp := make([]byte, pwshReadChunkBytes)
	var pending []byte
	for {
		n, err := r.Read(tmp)
		if n > 0 {
			s := w.activeSink()
			if s != nil {
				pending = append(pending, tmp[:n]...)
				pending = w.drainStderrBuffer(s, pending)
			}
		}
		if err != nil {
			w.dead.Store(true)
			if s := w.activeSink(); s != nil {
				if len(pending) > 0 {
					_, _ = s.errCap.Write(pending)
					pending = nil
				}
				select {
				case s.errDone <- struct{}{}:
				default:
				}
			}
			return
		}
	}
}

func (w *pwshWorker) drainStderrBuffer(s *pwshRunSink, buf []byte) []byte {
	idx := bytes.Index(buf, s.errSentinel)
	if idx >= 0 {
		after := buf[idx+len(s.errSentinel):]
		nl := bytes.IndexByte(after, '\n')
		if nl < 0 {
			return buf
		}
		if idx > 0 {
			_, _ = s.errCap.Write(buf[:idx])
		}
		select {
		case s.errDone <- struct{}{}:
		default:
		}
		rem := after[nl+1:]
		if len(rem) == 0 {
			return buf[:0]
		}
		next := make([]byte, len(rem))
		copy(next, rem)
		return next
	}

	keep := len(s.errSentinel) - 1
	if len(buf) > keep {
		flushLen := len(buf) - keep
		_, _ = s.errCap.Write(buf[:flushLen])
		copy(buf, buf[flushLen:])
		return buf[:keep]
	}
	return buf
}

func quotePSLiteral(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func newPoolNonce() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func stagePooledPs1(code string) (string, func(), error) {
	f, err := os.CreateTemp("", "agy-dart-pool-*.ps1")
	if err != nil {
		return "", nil, fmt.Errorf("proc: create pooled ps1: %w", err)
	}
	tmpPath := f.Name()
	cleanup := func() { _ = os.Remove(tmpPath) }
	staged := code
	if strings.TrimSpace(code) != "" {
		staged = code + "\n" + psExitEpilogue
	}
	if _, err := f.WriteString("\uFEFF" + staged); err != nil {
		_ = f.Close()
		cleanup()
		return "", nil, fmt.Errorf("proc: write pooled ps1: %w", err)
	}
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		cleanup()
		return "", nil, fmt.Errorf("proc: chmod pooled ps1: %w", err)
	}
	if err := f.Close(); err != nil {
		cleanup()
		return "", nil, fmt.Errorf("proc: close pooled ps1: %w", err)
	}
	return tmpPath, cleanup, nil
}

// RunPowerShellPooled executes an inline PowerShell script on a resident
// PowerShell worker pool using Microsoft agent-framework-go / go-powershell
// style sentinel framing (stdout + stderr boundaries, cwd re-anchoring, and
// kill-on-timeout process-tree teardown).
func RunPowerShellPooled(ctx context.Context, opts PowerShellPoolOptions) (Result, error) {
	if err := ctx.Err(); err != nil {
		return Result{ExitCode: -1, TimedOut: errors.Is(err, context.DeadlineExceeded)}, err
	}
	if opts.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, opts.Timeout)
		defer cancel()
	}

	psBin, err := ResolvePowerShellBinary(opts.PreferPwsh, opts.Env)
	if err != nil {
		return Result{ExitCode: -1}, err
	}
	env := opts.Env
	if len(env) == 0 {
		env = os.Environ()
	}

	tmpPath, cleanup, err := stagePooledPs1(opts.Code)
	if err != nil {
		return Result{ExitCode: -1}, err
	}
	defer cleanup()

	start := time.Now()
	key := pwshPoolKey{bin: psBin, envHash: envFingerprint(env)}
	w, err := defaultPwshPool.acquire(key, env)
	if err != nil {
		return Result{ExitCode: -1, Elapsed: time.Since(start)}, err
	}

	nonce := newPoolNonce()
	outSentinel := "__AGY_OUT_" + nonce + "__"
	errSentinel := "__AGY_ERR_" + nonce + "__"

	outCap := newCaptureWriterWithHook(opts.Capture, opts.OnStdout)
	errCap := newCaptureWriterWithHook(opts.Capture, opts.OnStderr)
	sink := &pwshRunSink{
		outCap:      outCap,
		errCap:      errCap,
		outSentinel: []byte(outSentinel),
		errSentinel: []byte(errSentinel),
		outDone:     make(chan int, 1),
		errDone:     make(chan struct{}, 1),
	}

	w.sinkMu.Lock()
	w.sink = sink
	w.sinkMu.Unlock()

	clearSink := func() {
		w.sinkMu.Lock()
		if w.sink == sink {
			w.sink = nil
		}
		w.sinkMu.Unlock()
	}

	var dirPrefix string
	if strings.TrimSpace(opts.Dir) != "" {
		dirPrefix = "Set-Location -LiteralPath " + quotePSLiteral(opts.Dir) + "; "
	}
	frame := fmt.Sprintf(
		"%s$global:LASTEXITCODE = $null; $__agyCode = 0; try { & %s; $__agyOk = $?; if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { $__agyCode = [int]$LASTEXITCODE } elseif (-not $__agyOk) { $__agyCode = 1 } } catch { [Console]::Error.WriteLine($_.ToString()); $__agyCode = 1 } finally { [Console]::Out.Flush(); [Console]::Error.WriteLine(%s); [Console]::Error.Flush(); [Console]::WriteLine(%s + ':' + $__agyCode); [Console]::Out.Flush() }\n",
		dirPrefix,
		quotePSLiteral(tmpPath),
		quotePSLiteral(errSentinel),
		quotePSLiteral(outSentinel),
	)

	if _, wErr := io.WriteString(w.stdin, frame); wErr != nil {
		clearSink()
		w.close()
		return Result{
			ExitCode: -1,
			Stdout:   outCap.snapshot(),
			Stderr:   errCap.snapshot(),
			Elapsed:  time.Since(start),
		}, wErr
	}

	var (
		exitCode int
		gotOut   bool
		gotErr   bool
	)
	for !(gotOut && gotErr) {
		select {
		case rc := <-sink.outDone:
			exitCode = rc
			gotOut = true
		case <-sink.errDone:
			gotErr = true
		case <-ctx.Done():
			clearSink()
			w.close()
			timedOut := errors.Is(ctx.Err(), context.DeadlineExceeded)
			return Result{
				ExitCode: 1,
				TimedOut: timedOut,
				Stdout:   outCap.snapshot(),
				Stderr:   errCap.snapshot(),
				Elapsed:  time.Since(start),
			}, ctx.Err()
		}
	}

	clearSink()
	if !w.isAlive() || exitCode < 0 {
		w.close()
		if exitCode < 0 {
			exitCode = 1
		}
	} else {
		defaultPwshPool.release(w)
	}

	var runErr error
	if exitCode != 0 {
		runErr = fmt.Errorf("exit status %d", exitCode)
	}
	return Result{
		ExitCode: exitCode,
		Stdout:   outCap.snapshot(),
		Stderr:   errCap.snapshot(),
		Elapsed:  time.Since(start),
	}, runErr
}
