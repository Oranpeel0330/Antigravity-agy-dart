package mcpdaemon

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"
	"time"

	"agy-dart/internal/mcpipc"
)

type StatusResult struct {
	Running     bool   `json:"running"`
	PID         int    `json:"pid,omitempty"`
	Addr        string `json:"addr,omitempty"`
	Version     string `json:"version,omitempty"`
	ActiveConns int64  `json:"activeConns"`
	StateFile   string `json:"stateFile"`
}

type ReloadOptions struct {
	StateDir    string
	StateKey    string
	BinaryPath  string
	IdleTimeout string
	SandboxTmp  bool
	Env         []string
}

type ReloadResult struct {
	OK                  bool   `json:"ok"`
	OldPID              int    `json:"oldPid,omitempty"`
	NewPID              int    `json:"newPid"`
	Addr                string `json:"addr"`
	Version             string `json:"version"`
	PreviousActiveConns int64  `json:"previousActiveConns"`
	StateFile           string `json:"stateFile"`
}

func Control(stateFile, action string) (mcpipc.HandshakeResponse, mcpipc.DaemonState, error) {
	st, err := mcpipc.ReadState(stateFile)
	if err != nil {
		return mcpipc.HandshakeResponse{}, mcpipc.DaemonState{}, err
	}
	if !mcpipc.ProcessAlive(st.PID) {
		return mcpipc.HandshakeResponse{}, st, errors.New("daemon process not alive")
	}
	conn, err := net.DialTimeout("tcp", st.Addr, 1500*time.Millisecond)
	if err != nil {
		return mcpipc.HandshakeResponse{}, st, err
	}
	defer conn.Close()

	_ = conn.SetDeadline(time.Now().Add(4 * time.Second))
	if err := mcpipc.WriteLine(conn, mcpipc.HandshakeRequest{
		Protocol: mcpipc.ProtocolVersion,
		Token:    st.Token,
		Control:  action,
	}); err != nil {
		return mcpipc.HandshakeResponse{}, st, err
	}
	var resp mcpipc.HandshakeResponse
	if err := mcpipc.ReadLine(bufio.NewReaderSize(conn, 4096), mcpipc.MaxHandshakeLineBytes, &resp); err != nil {
		return mcpipc.HandshakeResponse{}, st, err
	}
	if !resp.OK {
		return resp, st, errors.New(resp.Error)
	}
	if action != "" && resp.AckControl != action {
		return resp, st, fmt.Errorf("daemon does not support control action %q", action)
	}
	return resp, st, nil
}

func QueryStatus(stateDir, stateKey string) StatusResult {
	stateFile, _, _ := mcpipc.StatePaths(stateDir, stateKey)
	resp, st, err := Control(stateFile, "status")
	if err != nil {
		return StatusResult{
			Running:   false,
			StateFile: stateFile,
		}
	}
	return StatusResult{
		Running:     true,
		PID:         resp.PID,
		Addr:        st.Addr,
		Version:     resp.Version,
		ActiveConns: resp.ActiveConns,
		StateFile:   stateFile,
	}
}

func StopDaemon(stateDir, stateKey string, waitTimeout time.Duration) (oldPID int, prevConns int64, stopped bool, err error) {
	if waitTimeout <= 0 {
		waitTimeout = 6 * time.Second
	}
	stateFile, _, _ := mcpipc.StatePaths(stateDir, stateKey)
	resp, st, cerr := Control(stateFile, "shutdown")
	if cerr != nil {
		// If state file exists with a live PID that didn't understand control (e.g. pre-reload daemon),
		// send terminate gracefully via Process.Kill only when PID is alive and still owns stateFile.
		if st.PID > 0 && mcpipc.ProcessAlive(st.PID) {
			if p, ferr := os.FindProcess(st.PID); ferr == nil {
				_ = p.Kill()
				deadline := time.Now().Add(waitTimeout)
				for mcpipc.ProcessAlive(st.PID) && time.Now().Before(deadline) {
					time.Sleep(20 * time.Millisecond)
				}
				mcpipc.RemoveStateIfOwned(stateFile, st.PID, st.Token)
				return st.PID, 0, true, nil
			}
		}
		return 0, 0, false, nil
	}

	deadline := time.Now().Add(waitTimeout)
	for mcpipc.ProcessAlive(st.PID) && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if mcpipc.ProcessAlive(st.PID) {
		return st.PID, resp.ActiveConns, false, fmt.Errorf("daemon PID %d did not exit within %v", st.PID, waitTimeout)
	}
	return st.PID, resp.ActiveConns, true, nil
}

func Reload(opts ReloadOptions) (ReloadResult, error) {
	if strings.TrimSpace(opts.StateDir) == "" {
		return ReloadResult{}, errors.New("mcpdaemon: StateDir is required")
	}
	if strings.TrimSpace(opts.BinaryPath) == "" {
		return ReloadResult{}, errors.New("mcpdaemon: BinaryPath is required")
	}

	stateFile, startupLockFile, _ := mcpipc.StatePaths(opts.StateDir, opts.StateKey)
	lock, err := mcpipc.AcquireLock(startupLockFile, 12*time.Second, 20*time.Second)
	if err != nil {
		return ReloadResult{}, fmt.Errorf("mcpdaemon: acquire startup lock: %w", err)
	}
	defer lock.Release()

	oldPID, prevConns, _, err := StopDaemon(opts.StateDir, opts.StateKey, 6*time.Second)
	if err != nil {
		return ReloadResult{}, err
	}

	daemonArgs := []string{
		"mcp-daemon",
		"--state-dir", opts.StateDir,
		"--state-key", opts.StateKey,
	}
	if strings.TrimSpace(opts.IdleTimeout) != "" {
		daemonArgs = append(daemonArgs, "--idle-timeout", strings.TrimSpace(opts.IdleTimeout))
	}
	if opts.SandboxTmp {
		daemonArgs = append(daemonArgs, "--sandbox-tmp")
	}
	env := opts.Env
	if len(env) == 0 {
		env = os.Environ()
	}
	if _, err := mcpipc.StartDetached(opts.BinaryPath, daemonArgs, env); err != nil {
		return ReloadResult{}, fmt.Errorf("mcpdaemon: start detached daemon: %w", err)
	}

	deadline := time.Now().Add(8 * time.Second)
	delay := 15 * time.Millisecond
	for {
		resp, st, cerr := Control(stateFile, "status")
		if cerr == nil && resp.PID > 0 && resp.PID != oldPID {
			return ReloadResult{
				OK:                  true,
				OldPID:              oldPID,
				NewPID:              resp.PID,
				Addr:                st.Addr,
				Version:             resp.Version,
				PreviousActiveConns: prevConns,
				StateFile:           stateFile,
			}, nil
		}
		if time.Now().After(deadline) {
			return ReloadResult{}, errors.New("mcpdaemon: timed out waiting for reloaded daemon")
		}
		time.Sleep(delay)
		if delay < 60*time.Millisecond {
			delay += 10 * time.Millisecond
		}
	}
}
