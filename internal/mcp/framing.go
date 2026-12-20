package mcp

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"strconv"
	"strings"
)

const (
	maxFrameBytes  = 16 * 1024 * 1024
	maxHeaderBytes = 16 * 1024
)

type framingErr struct {
	code             int
	message          string
	useContentLength bool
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
		var firstByte byte
		for {
			b, peekErr := f.r.Peek(1)
			if peekErr != nil {
				return nil, false, peekErr
			}
			if b[0] != '\r' && b[0] != '\n' {
				firstByte = b[0]
				break
			}
			_, _ = f.r.ReadByte()
		}

		var prefix []byte
		if firstByte == 'c' || firstByte == 'C' {
			p, isHeader, pErr := f.readHeaderPrefix()
			if isHeader {
				headerRest, hErr := f.readHeaders()
				if hErr != nil {
					return nil, true, hErr
				}
				headerBytes := append(p, headerRest...)
				contentLen, ok := parseContentLength(headerBytes)
				if !ok {
					continue
				}
				if contentLen < 0 || contentLen > maxFrameBytes {
					return nil, true, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: true}
				}
				body := make([]byte, contentLen)
				if _, rErr := io.ReadFull(f.r, body); rErr != nil {
					return nil, true, rErr
				}
				return body, true, nil
			}
			if pErr != nil && pErr != io.EOF {
				return nil, false, pErr
			}
			if pErr == io.EOF {
				trimmed := bytes.TrimSpace(p)
				if len(trimmed) == 0 {
					return nil, false, io.EOF
				}
				return trimmed, false, nil
			}
			if len(p) > 0 && p[len(p)-1] == '\n' {
				trimmed := bytes.TrimSpace(p)
				if len(trimmed) == 0 {
					continue
				}
				return trimmed, false, nil
			}
			prefix = p
		}

		line, lErr := f.readNDJSONLine(prefix)
		if lErr != nil {
			return nil, false, lErr
		}
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 {
			continue
		}
		return trimmed, false, nil
	}
}

func (f *framer) readHeaderPrefix() ([]byte, bool, error) {
	var buf bytes.Buffer
	for buf.Len() < 16 {
		b, err := f.r.ReadByte()
		if err != nil {
			return buf.Bytes(), false, err
		}
		buf.WriteByte(b)
		if b == '\n' {
			return buf.Bytes(), false, nil
		}
		lower := strings.ToLower(buf.String())
		if !strings.HasPrefix("content-length:", lower) && !strings.HasPrefix("content-type:", lower) {
			return buf.Bytes(), false, nil
		}
		if lower == "content-length:" || lower == "content-type:" {
			return buf.Bytes(), true, nil
		}
	}
	return buf.Bytes(), false, nil
}

func (f *framer) readHeaders() ([]byte, error) {
	var buf bytes.Buffer
	for {
		b, err := f.r.ReadByte()
		if err != nil {
			return nil, err
		}
		buf.WriteByte(b)
		if buf.Len() > maxHeaderBytes {
			return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true}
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

func (f *framer) readNDJSONLine(prefix []byte) ([]byte, error) {
	var buf bytes.Buffer
	buf.Write(prefix)
	oversized := false
	for {
		frag, err := f.r.ReadSlice('\n')
		if !oversized {
			if buf.Len()+len(frag) > maxFrameBytes {
				oversized = true
				buf.Reset()
			} else {
				buf.Write(frag)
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

func parseContentLength(header []byte) (int, bool) {
	for _, line := range strings.Split(strings.ReplaceAll(string(header), "\r\n", "\n"), "\n") {
		colon := strings.IndexByte(line, ':')
		if colon < 0 {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(line[:colon]), "content-length") {
			n, err := strconv.Atoi(strings.TrimSpace(line[colon+1:]))
			if err != nil {
				return -1, true
			}
			return n, true
		}
	}
	return 0, false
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
