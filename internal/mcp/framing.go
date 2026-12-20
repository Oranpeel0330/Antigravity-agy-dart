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
		line, lErr := f.readNDJSONLine()
		if lErr != nil {
			return nil, false, lErr
		}
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 {
			continue
		}

		lower := strings.ToLower(string(trimmed))
		if strings.HasPrefix(lower, "content-length:") || strings.HasPrefix(lower, "content-type:") {
			headerBytes, hErr := f.readRemainingHeaders(trimmed)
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

		return trimmed, false, nil
	}
}

func (f *framer) readRemainingHeaders(firstLine []byte) ([]byte, error) {
	var buf bytes.Buffer
	buf.Write(firstLine)
	for {
		line, err := f.readNDJSONLine()
		if err != nil {
			return nil, err
		}
		trimmed := bytes.TrimRight(line, "\r\n")
		if len(trimmed) == 0 {
			return buf.Bytes(), nil
		}
		buf.WriteByte('\n')
		buf.Write(trimmed)
		if buf.Len() > maxHeaderBytes {
			return nil, &framingErr{code: -32600, message: "Invalid Request: oversized header", useContentLength: true}
		}
	}
}

func (f *framer) readNDJSONLine() ([]byte, error) {
	var buf bytes.Buffer
	for {
		frag, err := f.r.ReadSlice('\n')
		if buf.Len()+len(frag) > maxFrameBytes {
			if err == bufio.ErrBufferFull {
				for {
					if _, dErr := f.r.ReadSlice('\n'); dErr != bufio.ErrBufferFull {
						break
					}
				}
			}
			return nil, &framingErr{code: -32600, message: "Invalid Request: frame exceeds size limit", useContentLength: false}
		}
		buf.Write(frag)
		if err == nil {
			return buf.Bytes(), nil
		}
		if err == bufio.ErrBufferFull {
			continue
		}
		if err == io.EOF {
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
