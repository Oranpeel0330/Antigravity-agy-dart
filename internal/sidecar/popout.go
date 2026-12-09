package sidecar

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	agydart "agy-dart"
	"agy-dart/internal/config"
)

type PopoutRequest struct {
	Action      string `json:"action"`
	FocusOnly   *bool  `json:"hostOnly,omitempty"`
	AlwaysOnTop *bool  `json:"alwaysOnTop,omitempty"`
	Theme       string `json:"theme,omitempty"`
	Palette     string `json:"palette,omitempty"`
	Lang        string `json:"lang,omitempty"`
	ShowQuota   *bool  `json:"showQuota,omitempty"`
	AutoLaunch  *bool  `json:"autoLaunch,omitempty"`
	Browser     string `json:"browser,omitempty"`
}

type PopoutStatus struct {
	OK                   bool   `json:"ok"`
	AlwaysOnTop          bool   `json:"alwaysOnTop"`
	AlwaysOnTopSupported bool   `json:"alwaysOnTopSupported"`
	PopoutURL            string `json:"popoutUrl"`
	WindowTitle          string `json:"windowTitle"`
	Mode                 string `json:"mode,omitempty"`
	Browser              string `json:"browser,omitempty"`
	Theme                string `json:"theme,omitempty"`
	Palette              string `json:"palette,omitempty"`
	SuppressedInTest     bool   `json:"suppressedInTest,omitempty"`
	Error                string `json:"error,omitempty"`
}

type PopoutManager struct {
	mu          sync.Mutex
	env         config.Env
	mode        Mode
	alwaysOnTop bool
	popoutMode  string
	browser     string
	theme       string
	palette     string
	baseURL     string
	token       string
	companionLn net.Listener
	companionSv *http.Server
	handlerFn   func(token string) http.Handler
}

func NewPopoutManager(env config.Env, mode Mode, baseURL string, token string, handlerFn func(token string) http.Handler) *PopoutManager {
	if env == nil {
		env = config.OSEnv()
	}
	return &PopoutManager{
		env:       env,
		mode:      mode,
		baseURL:   baseURL,
		token:     token,
		handlerFn: handlerFn,
	}
}

func (m *PopoutManager) SetBaseURL(u string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.baseURL = u
}

func (m *PopoutManager) Status() PopoutStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	popURL := ""
	if m.baseURL != "" {
		popURL = strings.TrimRight(m.baseURL, "/") + "/?popout=1"
	}
	return PopoutStatus{
		OK:                   true,
		AlwaysOnTop:          m.alwaysOnTop,
		AlwaysOnTopSupported: runtime.GOOS == "windows" || runtime.GOOS == "darwin",
		PopoutURL:            popURL,
		WindowTitle:          PopoutWindowTitle,
		Mode:                 m.popoutMode,
		Browser:              m.browser,
		Theme:                m.theme,
		Palette:              m.palette,
	}
}

func (m *PopoutManager) EnsureCompanion() (string, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.baseURL != "" && m.token != "" {
		return m.baseURL, m.token, nil
	}
	if m.handlerFn == nil {
		return "", "", fmt.Errorf("companion handler unavailable")
	}
	tok, err := GenerateToken()
	if err != nil {
		return "", "", err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", err
	}
	addr := ln.Addr().(*net.TCPAddr)
	baseURL := fmt.Sprintf("http://127.0.0.1:%d", addr.Port)
	srv := &http.Server{
		Handler: m.handlerFn(string(tok)),
	}
	m.companionLn = ln
	m.companionSv = srv
	m.baseURL = baseURL
	m.token = string(tok)
	go func() {
		_ = srv.Serve(ln)
	}()
	return baseURL, string(tok), nil
}

func (m *PopoutManager) Close() {
	m.mu.Lock()
	srv := m.companionSv
	m.companionSv = nil
	m.companionLn = nil
	m.mu.Unlock()
	if srv != nil {
		_ = srv.Close()
	}
}

func (m *PopoutManager) Handle(ctx context.Context, req PopoutRequest) PopoutStatus {
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		action = "status"
	}
	if req.AlwaysOnTop != nil {
		m.mu.Lock()
		m.alwaysOnTop = *req.AlwaysOnTop
		m.mu.Unlock()
	}
	switch action {
	case "status", "pin":
		return m.Status()
	case "theme", "settheme":
		theme := strings.ToLower(strings.TrimSpace(req.Theme))
		palette := strings.ToLower(strings.TrimSpace(req.Palette))
		if action == "settheme" || theme != "" {
			if !validEffectiveThemes[theme] {
				return PopoutStatus{OK: false, Error: "Field 'theme' must be 'light' or 'mocha'"}
			}
		}
		if palette != "" && !validUIPalettes[palette] {
			return PopoutStatus{OK: false, Error: "Field 'palette' must be a supported palette"}
		}
		m.mu.Lock()
		if theme != "" {
			m.theme = theme
		}
		if palette != "" {
			m.palette = palette
		}
		m.mu.Unlock()
		return m.Status()
	case "close":
		m.Close()
		return m.Status()
	case "open":
		baseURL, token, err := m.EnsureCompanion()
		if err != nil {
			return PopoutStatus{OK: false, Error: err.Error()}
		}
		popURL := strings.TrimRight(baseURL, "/") + "/?popout=1"
		if !isLoopbackHTTPURL(popURL) {
			return PopoutStatus{OK: false, Error: "non_loopback_popout_url"}
		}
		if v, ok := m.env.Lookup("AGY_DART_DISABLE_POPOUT_SPAWN"); ok && v == "1" {
			st := m.Status()
			st.PopoutURL = popURL
			st.SuppressedInTest = true
			return st
		}
		browserName, launchErr := m.launchCompanionProcess(popURL, token, req)
		if launchErr != nil {
			return PopoutStatus{OK: false, PopoutURL: popURL, Error: launchErr.Error()}
		}
		m.mu.Lock()
		m.browser = browserName
		if m.popoutMode == "" {
			m.popoutMode = "island"
		}
		m.mu.Unlock()
		st := m.Status()
		st.PopoutURL = popURL
		return st
	default:
		return PopoutStatus{OK: false, Error: "unknown popout action"}
	}
}

func isLoopbackHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || !strings.EqualFold(u.Scheme, "http") {
		return false
	}
	h := strings.ToLower(u.Hostname())
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func (m *PopoutManager) launchCompanionProcess(popURL, token string, req PopoutRequest) (string, error) {
	home := m.env.Home()
	extraEnv := []string{
		"AGY_DART_ISLAND_URL=" + popURL,
		"AGY_DART_ISLAND_TOKEN=" + token,
	}
	if req.Theme != "" {
		extraEnv = append(extraEnv, "AGY_DART_ISLAND_THEME="+req.Theme)
	}
	if req.Palette != "" {
		extraEnv = append(extraEnv, "AGY_DART_ISLAND_PALETTE="+req.Palette)
	}
	if req.Lang != "" {
		extraEnv = append(extraEnv, "AGY_DART_ISLAND_LANG="+req.Lang)
	}

	if runtime.GOOS == "windows" && strings.ToLower(req.Browser) != "browser" {
		if home != "" {
			nativeExe := filepath.Join(home, ".agy-dart", "bin", "agy-dart-island-win-x64.exe")
			if _, err := os.Stat(nativeExe); err == nil {
				cmd := exec.Command(nativeExe, "--url", popURL)
				cmd.Env = append(os.Environ(), extraEnv...)
				if err := cmd.Start(); err == nil {
					return "native-island-win", nil
				}
			}
		}
		if script := agydart.PopoutIslandWinScript(); len(script) > 0 {
			tmpScript := filepath.Join(os.TempDir(), fmt.Sprintf("agy-dart-island-%d.ps1", os.Getpid()))
			if err := os.WriteFile(tmpScript, script, 0o600); err == nil {
				cmd := exec.Command("powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmpScript, "-Url", popURL)
				cmd.Env = append(os.Environ(), extraEnv...)
				if err := cmd.Start(); err == nil {
					return "wpf-island-win", nil
				}
			}
		}
	}

	if runtime.GOOS == "darwin" && strings.ToLower(req.Browser) != "browser" {
		if script := agydart.PopoutIslandMacScript(); len(script) > 0 {
			tmpScript := filepath.Join(os.TempDir(), fmt.Sprintf("agy-dart-island-%d.js", os.Getpid()))
			if err := os.WriteFile(tmpScript, script, 0o600); err == nil {
				cmd := exec.Command("osascript", "-l", "JavaScript", tmpScript, popURL)
				cmd.Env = append(os.Environ(), extraEnv...)
				if err := cmd.Start(); err == nil {
					return "macos-wkwebview", nil
				}
			}
		}
	}

	for _, candidate := range []string{"msedge", "google-chrome", "chromium", "firefox"} {
		if p, err := exec.LookPath(candidate); err == nil {
			arg := "--app=" + popURL
			if candidate == "firefox" {
				arg = popURL
			}
			cmd := exec.Command(p, arg)
			cmd.Env = append(os.Environ(), extraEnv...)
			if err := cmd.Start(); err == nil {
				return candidate, nil
			}
		}
	}
	return "", fmt.Errorf("no companion browser or native island binary available")
}
