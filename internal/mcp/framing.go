package mcp

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxFrameBytes  = 16 * 1024 * 1024
	maxHeaderBytes = 16 * 1024
)

type framingErr struct {
	code             int
	message          string
	useContentLength bool
	fatal            bool
}

func (e *framingErr) Error() string { return e.message }

type framer struct {
	r *bufio.Reader
}

func newFramer(r io.Reader) *framer {
	return &framer{r: bufio.NewReaderSize(r, 64*1024)}
}

func (f *framer) Next() (msg []byte, useContentLength bool, err error) {
	for {
		for {
			b, peekErr := f.r.Peek(1)
			if peekErr != nil {
				return nil, false, peekErr
			}
			if b[0] != '\r' && b[0] != '\n' {
				break
			}
			_, _ = f.r.ReadByte()
		}

		firstLine, lErr := f.readNDJSONLine()
		if lErr != nil {
			return nil, lErrIsHeader(lErr), lErr
		}
		if hasMalformedContentLengthPrefix(firstLine) {
			return nil, true, &framingErr{code: -32600, message: "Invalid Request: malformed Content-Length header", useContentLength: true, fatal: true}
		}
		if hasHeaderPrefix(firstLine) {
			headerBytes, hErr := f.readHeadersFromFirstLine(firstLine)
			if hErr != nil {
				return nil, true, hErr
			}
			contentLen, pErr := parseContentLength(headerBytes)
			if pErr != nil {
				return nil, true, pErr
			}
			if contentLen > maxFrameBytes {
				return nil, true, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: true, fatal: true}
			}
			body := make([]byte, contentLen)
			if _, rErr := io.ReadFull(f.r, body); rErr != nil {
				return nil, true, rErr
			}
			return body, true, nil
		}

		trimmed := bytes.TrimSpace(firstLine)
		if len(trimmed) == 0 {
			continue
		}
		return trimmed, false, nil
	}
}

func (f *framer) readHeadersFromFirstLine(firstLine []byte) ([]byte, error) {
	var buf bytes.Buffer
	buf.Write(firstLine)
	if buf.Len() > maxHeaderBytes {
		return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true, fatal: true}
	}
	for {
		b, err := f.r.ReadByte()
		if err != nil {
			return nil, err
		}
		buf.WriteByte(b)
		if buf.Len() > maxHeaderBytes {
			return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true, fatal: true}
		}
		raw := buf.Bytes()
		if bytes.HasSuffix(raw, []byte("\r\n\r\n")) {
			return raw[:len(raw)-4], nil
		}
		if bytes.HasSuffix(raw, []byte("\n\n")) {
			return raw[:len(raw)-2], nil
		}
	}
}

func lErrIsHeader(err error) bool {
	fe, ok := err.(*framingErr)
	return ok && fe.useContentLength
}

func hasMalformedContentLengthPrefix(line []byte) bool {
	trimmed := bytes.TrimLeft(line, " \t")
	const name = "content-length"
	if !hasASCIIPrefixFold(trimmed, name) {
		return false
	}
	rest := trimmed[len(name):]
	trimmedRest := bytes.TrimLeftFunc(rest, func(r rune) bool {
		return r != '\r' && r != '\n' && unicode.IsSpace(r)
	})
	return len(trimmedRest) < len(rest) && len(trimmedRest) > 0 && trimmedRest[0] == ':'
}

func hasHeaderLikeNamePrefix(b []byte) bool {
	trimmed := bytes.TrimLeft(b, " \t")
	for _, name := range []string{"content-length", "content-type"} {
		if !hasASCIIPrefixFold(trimmed, name) {
			continue
		}
		rest := trimmed[len(name):]
		if len(rest) == 0 {
			continue
		}
		if rest[0] == ':' {
			return true
		}
		r, _ := utf8.DecodeRune(rest)
		if r != '\r' && r != '\n' && unicode.IsSpace(r) {
			return true
		}
	}
	return false
}

func hasHeaderPrefix(line []byte) bool {
	trimmed := bytes.TrimLeft(line, " \t")
	return hasASCIIPrefixFold(trimmed, "content-length:") || hasASCIIPrefixFold(trimmed, "content-type:") || hasMalformedContentLengthPrefix(trimmed)
}

func hasASCIIPrefixFold(b []byte, prefix string) bool {
	if len(b) < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		c := b[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		if c != prefix[i] {
			return false
		}
	}
	return true
}

func isASCIIDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func (f *framer) readNDJSONLine() ([]byte, error) {
	var buf bytes.Buffer
	oversized := false
	isHeader := false
	headerDecided := false
	seenNonSpace := false
	leadingWS := 0
	for {
		frag, err := f.r.ReadSlice('\n')
		if !oversized {
			if !seenNonSpace {
				nonWS := bytes.TrimLeft(frag, " \t")
				if len(nonWS) > 0 {
					leadingWS += len(frag) - len(nonWS)
					seenNonSpace = true
				} else {
					leadingWS += len(frag)
				}
				if leadingWS > maxHeaderBytes {
					return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true, fatal: true}
				}
			}
			if buf.Len()+len(frag) > maxFrameBytes {
				oversized = true
				buf.Reset()
			} else {
				buf.Write(frag)
				if !headerDecided && seenNonSpace {
					tail := buf.Bytes()[leadingWS:]
					if len(tail) >= len("content-length")+utf8.UTFMax || err != bufio.ErrBufferFull {
						isHeader = hasHeaderLikeNamePrefix(tail)
						headerDecided = true
					}
				}
				if isHeader && buf.Len() > maxHeaderBytes {
					return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true, fatal: true}
				}
			}
		}
		if err == nil {
			if oversized {
				return nil, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: false}
			}
			return buf.Bytes(), nil
		}
		if err == bufio.ErrBufferFull {
			continue
		}
		if err == io.EOF {
			if oversized {
				return nil, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: false}
			}
			if buf.Len() > 0 {
				return buf.Bytes(), nil
			}
			return nil, io.EOF
		}
		return nil, err
	}
}

func parseContentLength(header []byte) (int, error) {
	found := false
	contentLen := 0
	for _, line := range strings.Split(strings.ReplaceAll(string(header), "\r\n", "\n"), "\n") {
		colon := strings.IndexByte(line, ':')
		if colon < 0 {
			continue
		}
		name := strings.TrimLeft(line[:colon], " \t")
		if !strings.EqualFold(name, "content-length") {
			if strings.EqualFold(strings.TrimSpace(name), "content-length") {
				return 0, &framingErr{code: -32600, message: "Invalid Request: malformed Content-Length header", useContentLength: true, fatal: true}
			}
			continue
		}
		if found {
			return 0, &framingErr{code: -32600, message: "Invalid Request: duplicate Content-Length header", useContentLength: true, fatal: true}
		}
		val := strings.TrimSpace(line[colon+1:])
		if !isASCIIDigits(val) {
			return 0, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: true, fatal: true}
		}
		n, err := strconv.Atoi(val)
		if err != nil {
			return 0, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: true, fatal: true}
		}
		found = true
		contentLen = n
	}
	if !found {
		return 0, &framingErr{code: -32600, message: "Invalid Request: missing Content-Length header", useContentLength: true, fatal: true}
	}
	return contentLen, nil
}

func writeFramed(w io.Writer, payload []byte, useContentLength bool) error {
	if useContentLength {
		header := fmt.Sprintf("Content-Length: %d\r\n\r\n", len(payload))
		if _, err := io.WriteString(w, header); err != nil {
			return err
		}
		_, err := w.Write(payload)
		return err
	}
	if _, err := w.Write(payload); err != nil {
		return err
	}
	_, err := w.Write([]byte{'\n'})
	return err
}
