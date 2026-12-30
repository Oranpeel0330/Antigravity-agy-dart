package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"agy-dart/internal/buildinfo"
	"agy-dart/internal/mcpipc"
)

type shimConfig struct {
	server           string
	profile          string
	tools            string
	toolsSet         bool
	schemaProfile    string
	schemaProfileSet bool
	schemaCompat     string
	schemaCompatSet  bool
	sandboxTmp       bool
	direct           bool
	daemonBin        string
	stateDir         string
	idleTimeout      string
	showVersion      bool
}

func main() {
	mcpipc.SilenceStderr()
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout))
}

func parseArgs(args []string) (shimConfig, error) {
	cfg := shimConfig{
		server:        "",
		schemaProfile: "compact",
	}
	var positionals []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if !strings.HasPrefix(arg, "-") || arg == "-" {
			positionals = append(positionals, arg)
			continue
		}
		name, val, hasEq := strings.Cut(arg, "=")
		nextVal := func() (string, error) {
			if hasEq {
				return val, nil
			}
			if i+1 >= len(args) {
				return "", fmt.Errorf("flag %s requires a value", name)
			}
			i++
			return args[i], nil
		}
		switch name {
		case "-v", "--version":
			cfg.showVersion = true
		case "--unified":
			cfg.server = "unified"
		case "--sandbox-tmp":
			cfg.sandboxTmp = true
		case "--direct":
			cfg.direct = true
		case "--profile":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.profile = strings.ToLower(strings.TrimSpace(v))
		case "--tools":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.tools = v
			cfg.toolsSet = true
		case "--schema-profile":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.schemaProfile = strings.ToLower(strings.TrimSpace(v))
			cfg.schemaProfileSet = true
		case "--schema-compat":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.schemaCompat = strings.ToLower(strings.TrimSpace(v))
			cfg.schemaCompatSet = true
		case "--daemon-bin":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.daemonBin = strings.TrimSpace(v)
		case "--state-dir":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.stateDir = strings.TrimSpace(v)
		case "--idle-timeout":
			v, err := nextVal()
			if err != nil {
				return cfg, err
			}
			cfg.idleTimeout = strings.TrimSpace(v)
		default:
			return cfg, fmt.Errorf("unknown flag %q", name)
		}
	}

	// Accept drop-in "mcp <server>" or "<server>" or empty (defaults to "unified").
	if len(positionals) > 0 && positionals[0] == "mcp" {
		positionals = positionals[1:]
	}
	if cfg.server == "" && len(positionals) > 0 {
		cfg.server = strings.ToLower(strings.TrimSpace(positionals[0]))
	}
	if cfg.server == "" {
		cfg.server = "unified"
	}
	switch cfg.server {
	case "unified", "fast", "context":
	default:
		return cfg, fmt.Errorf("unknown mcp server %q", cfg.server)
	}
	if cfg.server == "unified" && !cfg.schemaProfileSet {
		cfg.schemaProfile = "full"
	}
	if !cfg.direct && isTruthyEnv(os.Getenv("AGY_DART_SHIM_DIRECT")) {
		cfg.direct = true
	}
	return cfg, nil
}

func isTruthyEnv(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func resolveDaemonBin(explicit string) string {
	if explicit != "" {
		return filepath.Clean(explicit)
	}
	if envBin := strings.TrimSpace(os.Getenv("AGY_DART_DAEMON_BIN")); envBin != "" {
		return filepath.Clean(envBin)
	}
	mainName := "agy-dart"
	if runtime.GOOS == "windows" {
		mainName = "agy-dart.exe"
	}
	if exe, err := os.Executable(); err == nil && exe != "" {
		cand := filepath.Join(filepath.Dir(exe), mainName)
		if st, serr := os.Stat(cand); serr == nil && !st.IsDir() {
			return cand
		}
	}
	if p, err := exec.LookPath(mainName); err == nil {
		return p
	}
	return ""
}

func resolveHome() string {
	if h, err := os.UserHomeDir(); err == nil && strings.TrimSpace(h) != "" {
		return h
	}
	if h := strings.TrimSpace(os.Getenv("HOME")); h != "" {
		return h
	}
	return strings.TrimSpace(os.Getenv("USERPROFILE"))
}

func run(args []string, in io.Reader, out io.Writer) int {
	cfg, err := parseArgs(args)
	if err != nil {
		return 2
	}
	if cfg.showVersion {
		_, _ = fmt.Fprintln(out, buildinfo.Version)
		return 0
	}

	daemonBin := resolveDaemonBin(cfg.daemonBin)
	if cfg.direct {
		if daemonBin == "" {
			return runFailOpenLoop(in, out, cfg.server, nil, false)
		}
		return runDirectMCP(daemonBin, cfg, in, out)
	}

	home := resolveHome()
	cwd, _ := os.Getwd()
	stateDir := cfg.stateDir
	if stateDir == "" {
		stateDir = mcpipc.DefaultStateDir(home)
	}
	dbPath := os.Getenv("AGY_DART_DB_PATH")
	cfgPath := os.Getenv("AGY_DART_CONFIG_PATH")
	stateKey := mcpipc.StateKey(home, dbPath, cfgPath, cfg.sandboxTmp, daemonBin)
	stateFile, startupLockFile, _ := mcpipc.StatePaths(stateDir, stateKey)

	p := &shimProxy{
		cfg:             cfg,
		daemonBin:       daemonBin,
		stateDir:        stateDir,
		stateKey:        stateKey,
		stateFile:       stateFile,
		startupLockFile: startupLockFile,
		cwd:             cwd,
		envMap:          mcpipc.ForwardableEnv(os.Environ()),
		out:             out,
		pending:         make(map[string]*pendingReq),
	}
	return p.serve(in)
}

func buildDirectMCPArgs(cfg shimConfig) []string {
	args := []string{"mcp", cfg.server}
	if cfg.profile != "" {
		args = append(args, "--profile", cfg.profile)
	}
	if cfg.toolsSet {
		args = append(args, "--tools", cfg.tools)
	}
	if cfg.schemaProfileSet {
		args = append(args, "--schema-profile", cfg.schemaProfile)
	}
	if cfg.schemaCompatSet {
		args = append(args, "--schema-compat", cfg.schemaCompat)
	}
	if cfg.sandboxTmp {
		args = append(args, "--sandbox-tmp")
	}
	return args
}

func runDirectMCP(daemonBin string, cfg shimConfig, in io.Reader, out io.Writer) int {
	cmd := exec.Command(daemonBin, buildDirectMCPArgs(cfg)...)
	cmd.Stdin = in
	cmd.Stdout = out
	cmd.Stderr = io.Discard
	if err := cmd.Run(); err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return exitErr.ExitCode()
		}
		return 1
	}
	return 0
}

type pendingReq struct {
	idRaw   json.RawMessage
	method  string
	raw     []byte
	useCL   bool
	connGen uint64
	retried bool
}

type shimProxy struct {
	cfg             shimConfig
	daemonBin       string
	stateDir        string
	stateKey        string
	stateFile       string
	startupLockFile string
	cwd             string
	envMap          map[string]string
	out             io.Writer

	outMu     sync.Mutex
	connectMu sync.Mutex

	mu                sync.Mutex
	conn              net.Conn
	connGen           uint64
	closed            bool
	cachedInit        []byte
	cachedInitCL      bool
	cachedNotifInit   []byte
	cachedNotifInitCL bool
	pending           map[string]*pendingReq
	wg                sync.WaitGroup
}

func (p *shimProxy) handshakeReq(token string) mcpipc.HandshakeRequest {
	return mcpipc.HandshakeRequest{
		Protocol:         mcpipc.ProtocolVersion,
		Token:            token,
		Server:           p.cfg.server,
		Profile:          p.cfg.profile,
		Tools:            p.cfg.tools,
		ToolsSet:         p.cfg.toolsSet,
		SchemaProfile:    p.cfg.schemaProfile,
		SchemaProfileSet: p.cfg.schemaProfileSet,
		SchemaCompat:     p.cfg.schemaCompat,
		SchemaCompatSet:  p.cfg.schemaCompatSet,
		SandboxTmp:       p.cfg.sandboxTmp,
		Cwd:              p.cwd,
		Env:              p.envMap,
	}
}

func (p *shimProxy) connectExisting() (net.Conn, *bufio.Reader, error) {
	st, err := mcpipc.ReadState(p.stateFile)
	if err != nil {
		return nil, nil, err
	}
	if !mcpipc.ProcessAlive(st.PID) {
		return nil, nil, errors.New("daemon pid dead")
	}
	conn, err := net.DialTimeout("tcp", st.Addr, 1500*time.Millisecond)
	if err != nil {
		return nil, nil, err
	}
	_ = conn.SetDeadline(time.Now().Add(4 * time.Second))
	if err := mcpipc.WriteLine(conn, p.handshakeReq(st.Token)); err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	br := bufio.NewReaderSize(conn, 64*1024)
	var resp mcpipc.HandshakeResponse
	if err := mcpipc.ReadLine(br, mcpipc.MaxHandshakeLineBytes, &resp); err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	if !resp.OK {
		_ = conn.Close()
		return nil, nil, errors.New(resp.Error)
	}
	_ = conn.SetDeadline(time.Time{})
	return conn, br, nil
}

func (p *shimProxy) connectOrLaunch() (net.Conn, *bufio.Reader, error) {
	if c, br, err := p.connectExisting(); err == nil {
		return c, br, nil
	}
	if p.daemonBin == "" {
		return nil, nil, errors.New("agy-dart binary not found")
	}

	lock, err := mcpipc.AcquireLock(p.startupLockFile, 12*time.Second, 20*time.Second)
	if err != nil {
		// One final check in case daemon came up while waiting.
		if c, br, cerr := p.connectExisting(); cerr == nil {
			return c, br, nil
		}
		return nil, nil, err
	}
	defer lock.Release()

	// Double-check after acquiring startup lock so racing shims share the launched daemon.
	if c, br, err := p.connectExisting(); err == nil {
		return c, br, nil
	}

	daemonArgs := []string{
		"mcp-daemon",
		"--state-dir", p.stateDir,
		"--state-key", p.stateKey,
	}
	if p.cfg.idleTimeout != "" {
		daemonArgs = append(daemonArgs, "--idle-timeout", p.cfg.idleTimeout)
	}
	if p.cfg.sandboxTmp {
		daemonArgs = append(daemonArgs, "--sandbox-tmp")
	}
	if _, err := mcpipc.StartDetached(p.daemonBin, daemonArgs, os.Environ()); err != nil {
		return nil, nil, err
	}

	deadline := time.Now().Add(8 * time.Second)
	delay := 15 * time.Millisecond
	for {
		if c, br, err := p.connectExisting(); err == nil {
			return c, br, nil
		}
		if time.Now().After(deadline) {
			return nil, nil, errors.New("timeout waiting for agy-dart mcp-daemon")
		}
		time.Sleep(delay)
		if delay < 60*time.Millisecond {
			delay += 10 * time.Millisecond
		}
	}
}

func (p *shimProxy) ensureConnected(replayInit bool) (net.Conn, uint64, error) {
	p.mu.Lock()
	if p.conn != nil {
		c, g := p.conn, p.connGen
		p.mu.Unlock()
		return c, g, nil
	}
	if p.closed {
		p.mu.Unlock()
		return nil, 0, io.EOF
	}
	p.mu.Unlock()

	p.connectMu.Lock()
	defer p.connectMu.Unlock()

	p.mu.Lock()
	if p.conn != nil {
		c, g := p.conn, p.connGen
		p.mu.Unlock()
		return c, g, nil
	}
	if p.closed {
		p.mu.Unlock()
		return nil, 0, io.EOF
	}
	initFrame := append([]byte(nil), p.cachedInit...)
	initCL := p.cachedInitCL
	notifFrame := append([]byte(nil), p.cachedNotifInit...)
	notifCL := p.cachedNotifInitCL
	p.mu.Unlock()

	conn, br, err := p.connectOrLaunch()
	if err != nil {
		return nil, 0, err
	}

	if replayInit && len(initFrame) > 0 {
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		if err := mcpipc.WriteFramed(conn, initFrame, initCL); err != nil {
			_ = conn.Close()
			return nil, 0, err
		}
		fr := mcpipc.NewFramer(br)
		if _, _, err := fr.Next(); err != nil {
			_ = conn.Close()
			return nil, 0, err
		}
		if len(notifFrame) > 0 {
			_ = mcpipc.WriteFramed(conn, notifFrame, notifCL)
		}
		_ = conn.SetDeadline(time.Time{})
	}

	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		_ = conn.Close()
		return nil, 0, io.EOF
	}
	p.connGen++
	gen := p.connGen
	p.conn = conn
	p.wg.Add(1)
	p.mu.Unlock()

	go p.readDaemonLoop(conn, br, gen)
	return conn, gen, nil
}

func (p *shimProxy) dropConn(gen uint64, c net.Conn) {
	p.mu.Lock()
	if p.connGen == gen && p.conn == c {
		p.conn = nil
	}
	p.mu.Unlock()
	if c != nil {
		_ = c.Close()
	}
}

func (p *shimProxy) writeHost(payload []byte, useCL bool) {
	p.outMu.Lock()
	defer p.outMu.Unlock()
	_ = mcpipc.WriteFramed(p.out, payload, useCL)
}

func (p *shimProxy) readDaemonLoop(conn net.Conn, br *bufio.Reader, gen uint64) {
	defer p.wg.Done()
	fr := mcpipc.NewFramer(br)
	for {
		msg, useCL, err := fr.Next()
		if err != nil {
			break
		}
		meta := mcpipc.InspectMessage(msg)
		if meta.IsResponse && meta.IDKey != "" {
			p.mu.Lock()
			if req, ok := p.pending[meta.IDKey]; ok && req.connGen == gen {
				delete(p.pending, meta.IDKey)
			}
			p.mu.Unlock()
		}
		p.writeHost(msg, useCL)
	}

	p.dropConn(gen, conn)

	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	var orphaned []*pendingReq
	for k, req := range p.pending {
		if req.connGen == gen {
			orphaned = append(orphaned, req)
			delete(p.pending, k)
		}
	}
	p.mu.Unlock()

	for _, req := range orphaned {
		if isSafeRetryMethod(req.method) && !req.retried {
			req.retried = true
			if err := p.sendRequest(req.raw, req.useCL, req.method, req.idRaw, mcpipc.CanonicalIDKey(req.idRaw), true); err == nil {
				continue
			}
		}
		p.writeHost(makeRPCError(req.idRaw, -32000, "agy-dart daemon restarted; retry request"), req.useCL)
	}
}

func isSafeRetryMethod(method string) bool {
	switch method {
	case "initialize", "ping", "tools/list", "resources/list", "resources/read", "resources/templates/list", "prompts/list":
		return true
	default:
		return false
	}
}

func (p *shimProxy) sendRequest(raw []byte, useCL bool, method string, idRaw json.RawMessage, idKey string, alreadyRetried bool) error {
	for attempt := 0; attempt < 2; attempt++ {
		replayInit := method != "initialize"
		conn, gen, err := p.ensureConnected(replayInit)
		if err != nil {
			return err
		}
		if idKey != "" {
			p.mu.Lock()
			p.pending[idKey] = &pendingReq{
				idRaw:   append(json.RawMessage(nil), idRaw...),
				method:  method,
				raw:     append([]byte(nil), raw...),
				useCL:   useCL,
				connGen: gen,
				retried: alreadyRetried || attempt > 0,
			}
			p.mu.Unlock()
		}
		if err := mcpipc.WriteFramed(conn, raw, useCL); err != nil {
			if idKey != "" {
				p.mu.Lock()
				if cur, ok := p.pending[idKey]; ok && cur.connGen == gen {
					delete(p.pending, idKey)
				}
				p.mu.Unlock()
			}
			p.dropConn(gen, conn)
			continue
		}
		return nil
	}
	return errors.New("failed to write frame to daemon")
}

func (p *shimProxy) serve(in io.Reader) int {
	brIn := bufio.NewReaderSize(in, 64*1024)
	fr := mcpipc.NewFramer(brIn)
	servedAny := false
	allowDirectFallback := !isTruthyEnv(os.Getenv("AGY_DART_SHIM_NO_DIRECT_FALLBACK"))

	for {
		msg, useCL, err := fr.Next()
		if err != nil {
			break
		}
		meta := mcpipc.InspectMessage(msg)
		if meta.IsObject && !meta.IsResponse {
			if meta.Method == "initialize" {
				p.mu.Lock()
				p.cachedInit = append([]byte(nil), msg...)
				p.cachedInitCL = useCL
				p.mu.Unlock()
			} else if meta.Method == "notifications/initialized" && !meta.HasID {
				p.mu.Lock()
				p.cachedNotifInit = append([]byte(nil), msg...)
				p.cachedNotifInitCL = useCL
				p.mu.Unlock()
			}
		}

		idKey := ""
		if meta.HasID && !meta.IsResponse {
			idKey = meta.IDKey
		}

		if err := p.sendRequest(msg, useCL, meta.Method, meta.IDRaw, idKey, false); err != nil {
			// If initial daemon connection failed before serving anything, fall back to direct child MCP.
			if !servedAny && allowDirectFallback && p.daemonBin != "" {
				var firstBuf bytes.Buffer
				_ = mcpipc.WriteFramed(&firstBuf, msg, useCL)
				combinedIn := io.MultiReader(&firstBuf, brIn)
				return runDirectMCP(p.daemonBin, p.cfg, combinedIn, p.out)
			}
			// Fail-open inline response so host is never blocked and stderr stays 0B.
			if meta.HasID && !meta.IsResponse {
				p.writeHost(failOpenReply(p.cfg.server, meta.Method, meta.IDRaw), useCL)
			}
			continue
		}
		servedAny = true
	}

	// Cleanly drain in-flight responses when stdin reaches EOF.
	drainDeadline := time.Now().Add(3 * time.Second)
	for {
		p.mu.Lock()
		n := len(p.pending)
		p.mu.Unlock()
		if n == 0 || time.Now().After(drainDeadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	p.mu.Lock()
	p.closed = true
	c := p.conn
	p.conn = nil
	p.mu.Unlock()
	if c != nil {
		_ = c.Close()
	}
	p.wg.Wait()
	return 0
}

func runFailOpenLoop(in io.Reader, out io.Writer, server string, firstMsg []byte, firstCL bool) int {
	handle := func(msg []byte, useCL bool) {
		meta := mcpipc.InspectMessage(msg)
		if meta.HasID && !meta.IsResponse {
			_ = mcpipc.WriteFramed(out, failOpenReply(server, meta.Method, meta.IDRaw), useCL)
		}
	}
	if len(firstMsg) > 0 {
		handle(firstMsg, firstCL)
	}
	fr := mcpipc.NewFramer(in)
	for {
		msg, useCL, err := fr.Next()
		if err != nil {
			break
		}
		handle(msg, useCL)
	}
	return 0
}

func failOpenReply(server, method string, idRaw json.RawMessage) []byte {
	if len(idRaw) == 0 {
		idRaw = json.RawMessage("null")
	}
	name := "agy-dart"
	switch server {
	case "fast":
		name = "agy-dart_fast"
	case "context":
		name = "agy-dart_context"
	}
	switch method {
	case "initialize":
		b, _ := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(idRaw),
			"result": map[string]any{
				"protocolVersion": "2025-03-26",
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": name, "version": buildinfo.Version},
			},
		})
		return b
	case "ping":
		b, _ := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(idRaw),
			"result":  map[string]any{},
		})
		return b
	case "tools/list":
		b, _ := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(idRaw),
			"result":  map[string]any{"tools": []any{}},
		})
		return b
	default:
		return makeRPCError(idRaw, -32000, "agy-dart daemon unavailable")
	}
}

func makeRPCError(idRaw json.RawMessage, code int, msg string) []byte {
	if len(idRaw) == 0 {
		idRaw = json.RawMessage("null")
	}
	b, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      json.RawMessage(idRaw),
		"error": map[string]any{
			"code":    code,
			"message": msg,
		},
	})
	return b
}
