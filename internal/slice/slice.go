package slice

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"agy-dart/internal/ignore"
	"agy-dart/internal/index"
	"agy-dart/internal/pathutil"
	"agy-dart/internal/security"
)

const maxFileBytes = 2 << 20

type Range struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type Request struct {
	Root          pathutil.ConfirmedRoot
	Path          string
	Ranges        []Range
	DenySensitive bool
}

type Segment struct {
	Start int      `json:"start"`
	End   int      `json:"end"`
	Lines []string `json:"lines"`
}

type Response struct {
	File       string    `json:"file"`
	TotalLines int       `json:"totalLines"`
	Segments   []Segment `json:"segments"`
	FromIndex  bool      `json:"fromIndex"`
}

func ParseLineRangeSpec(spec string) (string, []Range, error) {
	trimmed := strings.TrimSpace(spec)
	if trimmed == "" {
		return "", nil, errors.New("empty line range spec")
	}
	colonIdx := strings.LastIndexByte(trimmed, ':')
	if colonIdx <= 1 && len(trimmed) >= 2 && ((trimmed[0] >= 'a' && trimmed[0] <= 'z') || (trimmed[0] >= 'A' && trimmed[0] <= 'Z')) && trimmed[1] == ':' {
		return "", nil, fmt.Errorf("missing line ranges in spec %q", spec)
	}
	if colonIdx <= 0 || colonIdx == len(trimmed)-1 {
		return "", nil, fmt.Errorf("invalid line range spec %q", spec)
	}
	filePath := strings.TrimSpace(trimmed[:colonIdx])
	rangePart := strings.TrimSpace(trimmed[colonIdx+1:])
	if filePath == "" || rangePart == "" {
		return "", nil, fmt.Errorf("invalid line range spec %q", spec)
	}

	parts := strings.Split(rangePart, ",")
	ranges := make([]Range, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if dash := strings.IndexByte(part, '-'); dash >= 0 {
			sStr := strings.TrimSpace(part[:dash])
			eStr := strings.TrimSpace(part[dash+1:])
			s, err := strconv.Atoi(sStr)
			if err != nil || s < 1 {
				return "", nil, fmt.Errorf("invalid start line %q in spec %q", sStr, spec)
			}
			e, err := strconv.Atoi(eStr)
			if err != nil || e < s {
				return "", nil, fmt.Errorf("invalid end line %q in spec %q", eStr, spec)
			}
			ranges = append(ranges, Range{Start: s, End: e})
			continue
		}
		n, err := strconv.Atoi(part)
		if err != nil || n < 1 {
			return "", nil, fmt.Errorf("invalid line number %q in spec %q", part, spec)
		}
		ranges = append(ranges, Range{Start: n, End: n})
	}
	if len(ranges) == 0 {
		return "", nil, fmt.Errorf("no line ranges parsed from %q", spec)
	}
	return filePath, ranges, nil
}

func Read(ws *index.Workspace, req Request) (Response, error) {
	sp, err := req.Root.ResolveSafe(req.Path)
	if err != nil {
		return Response{}, err
	}
	return ReadSafe(ws, sp, req.Ranges, req.DenySensitive)
}

func ReadSafe(ws *index.Workspace, sp pathutil.SafePath, ranges []Range, denySensitive bool) (Response, error) {
	relPosix := sp.Rel()
	if denySensitive && (security.IsSensitivePath(relPosix) || security.IsSensitivePath(string(sp.Real()))) {
		return Response{}, errors.New("sensitive file denied")
	}

	var data []byte
	fromIndex := false
	if ws != nil {
		if fid, ok := ws.LookupByRel(relPosix); ok {
			if rec, fresh, freshOk := ws.ReadFreshContent(fid); freshOk {
				data = fresh
				fromIndex = rec.Content != nil
			}
		}
	}
	if data == nil {
		realTarget := string(sp.Real())
		st, sErr := os.Stat(realTarget)
		if sErr != nil {
			return Response{}, sErr
		}
		if !st.Mode().IsRegular() {
			return Response{}, errors.New("target is not a regular file")
		}
		if st.Size() > maxFileBytes {
			return Response{}, errors.New("file exceeds 2 MiB slice limit")
		}
		b, rErr := os.ReadFile(realTarget)
		if rErr != nil {
			return Response{}, rErr
		}
		if ignore.LikelyBinary(b) {
			return Response{}, errors.New("binary file refused")
		}
		data = b
	}

	totalLines := 0
	if len(data) > 0 {
		totalLines = bytes.Count(data, []byte{'\n'})
		if data[len(data)-1] != '\n' {
			totalLines++
		}
	}

	segs := make([]Segment, len(ranges))
	maxNeeded := 0
	activeCount := 0
	for i, r := range ranges {
		s := r.Start
		e := r.End
		if s < 1 {
			s = 1
		}
		if e <= 0 || e > totalLines {
			e = totalLines
		}
		if s > e || s > totalLines {
			segs[i] = Segment{Start: s, End: e, Lines: []string{}}
			continue
		}
		segs[i] = Segment{Start: s, End: e, Lines: make([]string, 0, e-s+1)}
		if e > maxNeeded {
			maxNeeded = e
		}
		activeCount++
	}

	if activeCount > 0 {
		lineNo := 0
		for pos := 0; pos < len(data) && lineNo < maxNeeded; {
			lineNo++
			nl := bytes.IndexByte(data[pos:], '\n')
			var end, next int
			if nl < 0 {
				end = len(data)
				next = len(data)
			} else {
				end = pos + nl
				next = end + 1
			}
			lineBytes := data[pos:end]
			pos = next

			var lineStr string
			converted := false
			for i := range segs {
				if lineNo < segs[i].Start || lineNo > segs[i].End || cap(segs[i].Lines) == 0 {
					continue
				}
				if !converted {
					if len(lineBytes) > 0 && lineBytes[len(lineBytes)-1] == '\r' {
						lineBytes = lineBytes[:len(lineBytes)-1]
					}
					lineStr = string(lineBytes)
					converted = true
				}
				segs[i].Lines = append(segs[i].Lines, lineStr)
			}
		}
	}

	return Response{
		File:       relPosix,
		TotalLines: totalLines,
		Segments:   segs,
		FromIndex:  fromIndex,
	}, nil
}
