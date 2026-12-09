package slice

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"agy-dart/native/agy-fast/internal/ignore"
	"agy-dart/native/agy-fast/internal/index"
)

type Range struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type Request struct {
	Cwd           string  `json:"cwd"`
	Path          string  `json:"path"`
	Ranges        []Range `json:"ranges"`
	DenySensitive bool    `json:"denySensitive,omitempty"`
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

func Read(ws *index.Workspace, req Request) (Response, error) {
	absRoot, err := filepath.Abs(req.Cwd)
	if err != nil {
		return Response{}, err
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return Response{}, err
	}
	realRoot = filepath.Clean(realRoot)

	target := req.Path
	if !filepath.IsAbs(target) {
		target = filepath.Join(absRoot, target)
	}
	target = filepath.Clean(target)
	relLogical, err := filepath.Rel(absRoot, target)
	if err != nil || relLogical == ".." || strings.HasPrefix(relLogical, ".."+string(filepath.Separator)) || filepath.IsAbs(relLogical) {
		return Response{}, errors.New("path escapes workspace boundary")
	}
	realTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		return Response{}, err
	}
	realTarget = filepath.Clean(realTarget)
	relReal, err := filepath.Rel(realRoot, realTarget)
	if err != nil || relReal == ".." || strings.HasPrefix(relReal, ".."+string(filepath.Separator)) || filepath.IsAbs(relReal) {
		return Response{}, errors.New("path escapes workspace boundary via symlink or junction")
	}

	relPosix := filepath.ToSlash(relLogical)
	realRelPosix := filepath.ToSlash(relReal)
	if req.DenySensitive && (ignore.IsSensitivePath(relPosix) || ignore.IsSensitivePath(realRelPosix)) {
		return Response{}, errors.New("sensitive file denied")
	}

	var data []byte
	fromIndex := false
	if ws != nil {
		if fid, ok := ws.LookupByRel(realRelPosix); ok {
			if rec, fresh, freshOk := ws.ReadFreshContent(fid); freshOk {
				data = fresh
				fromIndex = rec.Content != nil
			}
		}
	}
	if data == nil {
		st, sErr := os.Stat(realTarget)
		if sErr != nil {
			return Response{}, sErr
		}
		if !st.Mode().IsRegular() {
			return Response{}, errors.New("target is not a regular file")
		}
		if st.Size() > ignore.MaxFileBytes {
			return Response{}, errors.New("file exceeds 2 MiB slice limit")
		}
		b, rErr := os.ReadFile(realTarget)
		if rErr != nil {
			return Response{}, rErr
		}
		if ignore.IsLikelyBinary(b) {
			return Response{}, errors.New("binary file refused")
		}
		data = b
	}

	lines := strings.Split(string(data), "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	for i := range lines {
		lines[i] = strings.TrimSuffix(lines[i], "\r")
	}

	segs := make([]Segment, 0, len(req.Ranges))
	for _, r := range req.Ranges {
		s := r.Start
		e := r.End
		if s < 1 {
			s = 1
		}
		if e <= 0 || e > len(lines) {
			e = len(lines)
		}
		if s > e || s > len(lines) {
			segs = append(segs, Segment{Start: s, End: e, Lines: []string{}})
			continue
		}
		segLines := make([]string, e-s+1)
		copy(segLines, lines[s-1:e])
		segs = append(segs, Segment{Start: s, End: e, Lines: segLines})
	}
	return Response{
		File:       relPosix,
		TotalLines: len(lines),
		Segments:   segs,
		FromIndex:  fromIndex,
	}, nil
}
