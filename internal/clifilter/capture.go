package clifilter

import (
	"bytes"
	"fmt"
	"strings"
	"unicode/utf8"

	"agy-dart/internal/filters"
	"agy-dart/internal/proc"
	"agy-dart/internal/security"
	"agy-dart/internal/utf8cap"
)

type capturedLog struct {
	text       string
	redactions int
	gap        bool
}

// Beyond the contiguous prefix, keep a bounded sample of complete diagnostic
// lines. Their offsets let us exclude lines that are still in the rolling tail.
type errorSample struct {
	seen    int64
	line    []byte
	discard bool
	hits    []errorLine
}

type errorLine struct {
	end  int64
	text string
}

const maxDiagnosticBytes = 4096

func (s *errorSample) observe(p []byte) {
	// Start one line early so an error spanning the head boundary is whole.
	const start, maxLines = headCaptureMaxBytes - maxDiagnosticBytes, 32
	if s.seen < start {
		n := min(len(p), start-int(s.seen))
		s.seen += int64(n)
		s.discard = n > 0 && p[n-1] != '\n'
		p = p[n:]
	}
	for len(p) > 0 && len(s.hits) < maxLines {
		part, rest, newline := bytes.Cut(p, []byte{'\n'})
		s.seen += int64(len(part))
		if len(s.line)+len(part) > maxDiagnosticBytes {
			s.discard = true
		}
		if !s.discard {
			s.line = append(s.line, part...)
		}
		if !newline {
			return
		}
		s.seen++
		if !s.discard && s.seen > headCaptureMaxBytes {
			line := string(s.line)
			if filters.IsFailureAnchorLine(filters.StripANSIAndProgress(line), true) {
				s.hits = append(s.hits, errorLine{s.seen, line})
			}
		}
		s.line, s.discard = s.line[:0], false
		p = rest
	}
}

func (s *errorSample) render(c proc.Captured, cut bool) capturedLog {
	// proc.Truncated only means the head filled. The tail can still hold
	// every remaining byte, including the other half of a secret or rune.
	gap := c.TotalBytes > int64(len(c.Head)+len(c.Tail))
	var raw string
	if !gap {
		data := c.Bytes()
		if cut {
			data, _ = utf8cap.TrimIncompleteTail(data)
		}
		raw = string(data)
	} else {
		head, _ := utf8cap.TrimIncompleteTail(c.Head)
		tail := c.Tail
		// At a gap prefer complete lines. A detached suffix can lose both
		// the error marker and the field name needed by the redactor.
		if i := bytes.LastIndexByte(head, '\n'); i >= 0 && len(head)-i <= maxDiagnosticBytes {
			head = head[:i+1]
		}
		if i := bytes.IndexByte(tail, '\n'); i >= 0 && i <= maxDiagnosticBytes {
			tail = tail[i+1:]
		}
		tailStart := c.TotalBytes - int64(len(tail))
		for len(tail) > 0 && !utf8.RuneStart(tail[0]) {
			tail = tail[1:]
		}
		if cut {
			tail, _ = utf8cap.TrimIncompleteTail(tail)
		}
		var b strings.Builder
		b.Grow(len(head) + len(tail) + 128)
		b.Write(head)
		fmt.Fprintf(&b, "\n[... partial capture of %d B; middle omitted except sampled errors ...]\n", c.TotalBytes)
		for _, hit := range s.hits {
			if hit.end > tailStart {
				break
			}
			b.WriteString(hit.text)
			b.WriteByte('\n')
		}
		b.WriteString("[... captured tail ...]\n")
		b.Write(tail)
		raw = b.String()
	}
	text, redactions := security.Redact(raw)
	return capturedLog{text, redactions, gap}
}
