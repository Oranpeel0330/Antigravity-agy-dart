package mcp

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"
)

func TestFramerShortNDJSONDoesNotStall(t *testing.T) {
	pr, pw := io.Pipe()
	defer pw.Close()
	defer pr.Close()

	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	done := make(chan struct{})
	go func() {
		defer close(done)
		srv.ServeStream(context.Background(), pr, &out)
	}()

	errCh := make(chan error, 1)
	go func() {
		_, err := pw.Write([]byte("[]\n"))
		errCh <- err
	}()
	if err := <-errCh; err != nil {
		t.Fatal(err)
	}

	_ = pr.Close()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("ServeStream stalled on short NDJSON frame")
	}
	if !strings.Contains(out.String(), `-32600`) {
		t.Fatalf("expected -32600 response for empty batch, got %q", out.String())
	}
}

func TestFramerShortNDJSONImmediateResponseBeforeEOF(t *testing.T) {
	pr, pw := io.Pipe()
	outR, outW := io.Pipe()
	defer pw.Close()
	defer pr.Close()
	defer outR.Close()

	srv := NewServer(Options{Name: "t", Version: "1"})
	go func() {
		defer outW.Close()
		srv.ServeStream(context.Background(), pr, outW)
	}()

	if _, err := pw.Write([]byte("[]\n")); err != nil {
		t.Fatal(err)
	}
	resCh := make(chan string, 1)
	go func() {
		buf := make([]byte, 512)
		n, _ := outR.Read(buf)
		resCh <- string(buf[:n])
	}()

	select {
	case got := <-resCh:
		if !strings.Contains(got, `-32600`) {
			t.Fatalf("expected immediate -32600, got %q", got)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("timed out waiting for immediate response to short NDJSON frame")
	}
}

func TestFramerOversizedNDJSONDrainsTrailingPayload(t *testing.T) {
	smuggled := `{"jsonrpc":"2.0","id":99,"method":"ping","params":{"pad":"` + strings.Repeat("x", maxFrameBytes+65536) + `"}}` + "\n"
	followUp := `{"jsonrpc":"2.0","id":100,"method":"ping"}` + "\n"

	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	srv.ServeStream(context.Background(), strings.NewReader(smuggled+followUp), &out)

	got := out.String()
	if !strings.Contains(got, `"code":-32600`) {
		t.Fatalf("expected oversized frame error, got %q", got)
	}
	if strings.Contains(got, `"id":99`) {
		t.Fatalf("smuggled trailing payload on oversized line executed: %q", got)
	}
	if !strings.Contains(got, `"id":100`) {
		t.Fatalf("expected valid next line (id=100) to succeed after drain, got %q", got)
	}
}

func TestFramerContentLengthHeaderStillWorks(t *testing.T) {
	body := `{"jsonrpc":"2.0","id":7,"method":"ping"}`
	wire := "Content-Length: " + "40" + "\r\n\r\n" + body
	if len(body) != 40 {
		t.Fatalf("unexpected body len %d", len(body))
	}
	srv := NewServer(Options{Name: "t", Version: "1"})
	var out bytes.Buffer
	srv.ServeStream(context.Background(), strings.NewReader(wire), &out)
	if !strings.Contains(out.String(), "Content-Length:") || !strings.Contains(out.String(), `"id":7`) {
		t.Fatalf("expected Content-Length ping response, got %q", out.String())
	}
}

func TestFramerFatalHeaderErrorsAbortDesyncStream(t *testing.T) {
	srv := NewServer(Options{Name: "framing-test", Version: "1.0.0"})
	followUp := `{"jsonrpc":"2.0","id":100,"method":"ping"}` + "\n"
	smuggledBody := `{"jsonrpc":"2.0","id":99,"method":"ping"}` + "\n"
	cases := []struct {
		name    string
		payload string
		wantMsg string
	}{
		{
			name:    "no_cl_oversized_header",
			payload: fmt.Sprintf("Content-Type: application/json\r\nX-Pad: %s\r\n\r\n%s%s", strings.Repeat("N", maxHeaderBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "cl_gt_max_frame_bytes",
			payload: fmt.Sprintf("Content-Length: %d\r\n\r\n%s%s", maxFrameBytes+1, smuggledBody, followUp),
			wantMsg: "frame exceeds size limit",
		},
		{
			name:    "cl_gt_max_frame_bytes_in_oversized_header",
			payload: fmt.Sprintf("Content-Type: application/json\r\nX-Pad: %s\r\nContent-Length: %d\r\n\r\n%s%s", strings.Repeat("M", maxHeaderBytes+1024), maxFrameBytes+1, smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "cl_line_over_64_bytes_after_overflow",
			payload: fmt.Sprintf("Content-Type: application/json\r\nX-Pad: %s\r\nContent-Length:%s%d\r\n\r\n%s%s", strings.Repeat("L", maxHeaderBytes+1024), strings.Repeat(" ", 60), len(smuggledBody), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "cl_before_overflow",
			payload: fmt.Sprintf("Content-Length: %d\r\nX-Pad: %s\r\n\r\n%s%s", len(smuggledBody), strings.Repeat("A", maxHeaderBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "cl_after_overflow",
			payload: fmt.Sprintf("Content-Type: application/json\r\nX-Pad: %s\r\nContent-Length: %d\r\n\r\n%s%s", strings.Repeat("B", maxHeaderBytes+1024), len(smuggledBody), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "negative_cl",
			payload: fmt.Sprintf("Content-Length: -1\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "frame exceeds size limit",
		},
		{
			name:    "non_numeric_cl",
			payload: fmt.Sprintf("Content-Length: abc\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "frame exceeds size limit",
		},
		{
			name:    "plus_signed_cl",
			payload: fmt.Sprintf("Content-Length: +42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "frame exceeds size limit",
		},
		{
			name:    "minus_zero_cl",
			payload: fmt.Sprintf("Content-Length: -0\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "frame exceeds size limit",
		},
		{
			name:    "missing_cl_header",
			payload: fmt.Sprintf("Content-Type: application/json\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "missing Content-Length header",
		},
		{
			name:    "duplicate_cl_header",
			payload: fmt.Sprintf("Content-Length: %d\r\nContent-Length: %d\r\n\r\n%s%s", len(smuggledBody), maxFrameBytes+1, smuggledBody, followUp),
			wantMsg: "duplicate Content-Length header",
		},
		{
			name:    "space_before_colon_cl_header",
			payload: fmt.Sprintf("Content-Type: application/json\r\nContent-Length : 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "valid_cl_then_space_before_colon_cl_header",
			payload: fmt.Sprintf("Content-Length: 42\r\nContent-Length : 99\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "tab_before_colon_cl_header",
			payload: fmt.Sprintf("Content-Type: application/json\r\nContent-Length\t: 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_space_before_colon_then_cl",
			payload: fmt.Sprintf("Content-Length : 42\r\nContent-Length: 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_tab_before_colon_then_cl",
			payload: fmt.Sprintf("Content-Length\t: 42\r\nContent-Length: 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_space_before_colon_only",
			payload: fmt.Sprintf("Content-Length : 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_space_before_colon_lf_smuggled",
			payload: fmt.Sprintf("Content-Length : 42\n%s", followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_lower_space_before_colon",
			payload: fmt.Sprintf("content-length : 42\r\n\r\n%s%s", smuggledBody, followUp),
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "line1_space_before_colon_oversized",
			payload: fmt.Sprintf("Content-Length : 42%s\r\n\r\n%s%s", strings.Repeat(" ", maxHeaderBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "oversized_cl_42_line_16mb",
			payload: fmt.Sprintf("Content-Length: 42%s\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "oversized_cl_neg1_line_16mb",
			payload: fmt.Sprintf("Content-Length: -1%s\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "oversized_cl_gt_max_line_16mb",
			payload: fmt.Sprintf("Content-Length: %d%s\r\n\r\n%s%s", maxFrameBytes+1, strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "oversized_ct_line_16mb",
			payload: fmt.Sprintf("Content-Type: application/json%s\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "oversized_leading_ws_cl_line",
			payload: fmt.Sprintf("%sContent-Length: 42%s\r\n\r\n%s%s", strings.Repeat(" \t", maxHeaderBytes/2), strings.Repeat(" ", 1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "16mb_leading_spaces_before_cl_42",
			payload: fmt.Sprintf("%sContent-Length: 42\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "16mb_leading_tabs_before_cl_42",
			payload: fmt.Sprintf("%sContent-Length: 42\r\n\r\n%s%s", strings.Repeat("\t", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "16mb_leading_spaces_before_ct",
			payload: fmt.Sprintf("%sContent-Type: application/json\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "leading_spaces_exact_max_header_plus_one",
			payload: fmt.Sprintf("%sContent-Length: 42\r\n\r\n%s%s", strings.Repeat(" ", maxHeaderBytes+1), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
		{
			name:    "id1_cl_then_16mb_leading_spaces_cl_42",
			payload: fmt.Sprintf("Content-Length: 60\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\r\n%sContent-Length: 42\r\n\r\n%s%s", strings.Repeat(" ", maxFrameBytes+1024), smuggledBody, followUp),
			wantMsg: "oversized header",
		},
	}
	var outBuf bytes.Buffer
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outBuf.Reset()
			rc := srv.ServeStream(context.Background(), strings.NewReader(tc.payload), &outBuf)
			if rc != 0 {
				t.Fatalf("ServeStream rc = %d, want 0", rc)
			}
			got := outBuf.String()
			if strings.Contains(got, `"id":99`) || strings.Contains(got, `"id":100`) {
				t.Fatalf("desynchronized Content-Length stream executed trailing request: %q", got)
			}
			if !strings.Contains(got, "-32600") || !strings.Contains(got, tc.wantMsg) {
				t.Fatalf("expected -32600 (%q), got %q", tc.wantMsg, got)
			}
		})
	}
}

func TestFramerOversizedHeaderNameBeforeColonFastFail(t *testing.T) {
	srv := NewServer(Options{Name: "framing-test", Version: "1.0.0"})
	followUp := `{"jsonrpc":"2.0","id":100,"method":"ping"}` + "\n"
	cases := []struct {
		name    string
		payload string
		wantMsg string
	}{
		{
			name:    "cl_17k_spaces_before_colon",
			payload: "Content-Length" + strings.Repeat(" ", 17*1024) + ": 42\n" + followUp,
			wantMsg: "oversized header",
		},
		{
			name:    "cl_16m_spaces_before_colon",
			payload: "Content-Length" + strings.Repeat(" ", maxFrameBytes+4096) + ": 42\n" + followUp,
			wantMsg: "oversized header",
		},
		{
			name:    "ct_16m_spaces_before_colon",
			payload: "Content-Type" + strings.Repeat(" ", maxFrameBytes+4096) + ": application/json\n" + followUp,
			wantMsg: "oversized header",
		},
		{
			name:    "cl_vtab_before_colon",
			payload: "Content-Length\v: 42\n" + followUp,
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "cl_nbsp_before_colon",
			payload: "Content-Length\u00a0: 42\n" + followUp,
			wantMsg: "malformed Content-Length header",
		},
		{
			name:    "cl_vtab_16m_spaces_before_colon",
			payload: "Content-Length\v" + strings.Repeat(" ", maxFrameBytes+4096) + ": 42\n" + followUp,
			wantMsg: "oversized header",
		},
		{
			name:    "cl_nbsp_16m_spaces_before_colon",
			payload: "Content-Length\u00a0" + strings.Repeat(" ", maxFrameBytes+4096) + ": 42\n" + followUp,
			wantMsg: "oversized header",
		},
		{
			name:    "leading_ws_cl_16m_spaces_before_colon",
			payload: strings.Repeat(" ", maxHeaderBytes-4) + "Content-Length" + strings.Repeat(" ", maxFrameBytes+4096) + ": 42\n" + followUp,
			wantMsg: "oversized header",
		},
	}
	var outBuf bytes.Buffer
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outBuf.Reset()
			start := time.Now()
			rc := srv.ServeStream(context.Background(), strings.NewReader(tc.payload), &outBuf)
			elapsed := time.Since(start)
			if rc != 0 {
				t.Fatalf("ServeStream rc = %d, want 0", rc)
			}
			got := outBuf.String()
			if strings.Contains(got, `"id":100`) {
				t.Fatalf("oversized or malformed header executed trailing id:100: %q", got)
			}
			if !strings.Contains(got, "-32600") || !strings.Contains(got, tc.wantMsg) {
				t.Fatalf("expected fatal -32600 (%q), got %q", tc.wantMsg, got)
			}
			if elapsed > time.Second {
				t.Fatalf("expected fast fail < 1s, took %v", elapsed)
			}
		})
	}

	t.Run("non_header_cl_suffix_drains_nonfatally", func(t *testing.T) {
		payload := "Content-Lengthfoo" + strings.Repeat(" ", maxFrameBytes+4096) + "\n" + followUp
		outBuf.Reset()
		rc := srv.ServeStream(context.Background(), strings.NewReader(payload), &outBuf)
		if rc != 0 {
			t.Fatalf("ServeStream rc = %d, want 0", rc)
		}
		got := outBuf.String()
		if !strings.Contains(got, "-32600") || !strings.Contains(got, "frame exceeds size limit") {
			t.Fatalf("expected non-fatal oversized NDJSON error, got %q", got)
		}
		if !strings.Contains(got, `"id":100`) {
			t.Fatalf("expected follow-up id:100 to succeed after non-header drain, got %q", got)
		}
	})
}
