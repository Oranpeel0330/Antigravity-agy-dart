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
			return nil, false, lErr
		}
		lower := strings.ToLower(string(bytes.TrimLeft(firstLine, " \t")))
		if strings.HasPrefix(lower, "content-length:") || strings.HasPrefix(lower, "content-type:") {
			headerBytes, hErr := f.readHeadersFromFirstLine(firstLine)
			if hErr != nil {
				return nil, true, hErr
			}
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
		f.drainOversizedHeader(buf.Bytes())
		return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true}
	}
	for {
		b, err := f.r.ReadByte()
		if err != nil {
			return nil, err
		}
		buf.WriteByte(b)
		if buf.Len() > maxHeaderBytes {
			f.drainOversizedHeader(buf.Bytes())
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

func (f *framer) drainOversizedHeader(prefix []byte) {
	contentLen, hasCL := parseContentLength(prefix)
	var tail []byte
	if len(prefix) > 4 {
		tail = append([]byte(nil), prefix[len(prefix)-4:]...)
	} else {
		tail = append([]byte(nil), prefix...)
	}
	var lineBuf []byte
	if !hasCL {
		if nl := bytes.LastIndexByte(prefix, '\n'); nl >= 0 && nl+1 < len(prefix) {
			lineBuf = append([]byte(nil), prefix[nl+1:]...)
			if len(lineBuf) > 64 {
				lineBuf = lineBuf[:64]
			}
		}
	}
	for !bytes.HasSuffix(tail, []byte("\r\n\r\n")) && !bytes.HasSuffix(tail, []byte("\n\n")) {
		b, err := f.r.ReadByte()
		if err != nil {
			return
		}
		tail = append(tail, b)
		if len(tail) > 4 {
			tail = tail[len(tail)-4:]
		}
		if !hasCL {
			if b == '\n' {
				if n, ok := parseContentLength(lineBuf); ok {
					contentLen, hasCL = n, true
				}
				lineBuf = lineBuf[:0]
			} else if len(lineBuf) < 64 {
				lineBuf = append(lineBuf, b)
			}
		}
	}
	if hasCL && contentLen > 0 && contentLen <= maxFrameBytes {
		_, _ = io.CopyN(io.Discard, f.r, int64(contentLen))
	}
}

func (f *framer) readNDJSONLine() ([]byte, error) {
	var buf bytes.Buffer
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
