package index

import (
	"bufio"
	"encoding/binary"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"agy-dart/native/agy-fast/internal/ignore"
)

const (
	DefaultFullBudgetBytes = 48 * 1024 * 1024 // 48 MiB full-content RAM tier; above switches cleanly to trigram-only
	DefaultMaxWorkspaces   = 4
	snapshotMagic          = "AGYFST01"
)

type Mode string

const (
	ModeFull        Mode = "full"
	ModeTrigramOnly Mode = "trigram-only"
)

type FileRecord struct {
	RelPosix    string
	AbsPath     string
	Size        int64
	ModTime     int64
	Sensitive   bool
	HasNonASCII bool
	Content     []byte // nil in trigram-only mode or evicted
}

type Stats struct {
	Root        string  `json:"root"`
	Mode        Mode    `json:"mode"`
	FileCount   int     `json:"fileCount"`
	CorpusBytes int64   `json:"corpusBytes"`
	TrigramKeys int     `json:"trigramKeys"`
	BuildMs     float64 `json:"buildMs"`
	WalkMs      float64 `json:"walkMs"`
	HeapAllocMB float64 `json:"heapAllocMB"`
	SysMB       float64 `json:"sysMB"`
	CacheHits   uint64  `json:"cacheHits"`
}

type Workspace struct {
	mu           sync.RWMutex
	root         string
	budgetBytes  int64
	mode         Mode
	files        []FileRecord
	byRel        map[string]int
	postings     map[uint32][]uint32
	nonASCIIFids []uint32
	orderDirty   bool
	corpusBytes  int64
	buildMs      float64
	walkMs       float64
	cacheHits    uint64
	lastSeq      uint64
	matcher      *ignore.Matcher
}

func NormalizeRoot(root string) string {
	abs, err := filepath.Abs(root)
	if err != nil {
		abs = root
	}
	abs = filepath.Clean(abs)
	if runtime.GOOS == "windows" {
		return strings.ToLower(abs)
	}
	return abs
}

func WalkWorkspaceFiles(root string, includeHidden bool) ([]string, *ignore.Matcher, error) {
	matcher := ignore.LoadForRoot(root)
	var rels []string
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if p == root {
			return nil
		}
		name := d.Name()
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		relPosix := filepath.ToSlash(rel)
		if d.IsDir() {
			if ignore.DefaultPrunedDirs[name] {
				return filepath.SkipDir
			}
			if !includeHidden && strings.HasPrefix(name, ".") {
				return filepath.SkipDir
			}
			if matcher.IsIgnored(relPosix, true) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		if !includeHidden && strings.HasPrefix(name, ".") {
			return nil
		}
		if matcher.IsIgnored(relPosix, false) {
			return nil
		}
		rels = append(rels, relPosix)
		return nil
	})
	sort.Strings(rels)
	return rels, matcher, err
}

func hasNonASCIIBytes(b []byte) bool {
	for _, c := range b {
		if c >= 0x80 {
			return true
		}
	}
	return false
}

func isASCIIString(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

func asciiLower(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + 32
	}
	return b
}

func extractFileTrigrams(b []byte, seen map[uint32]int, stamp int, dst map[uint32][]uint32, fid uint32) {
	for i := 0; i+2 < len(b); i++ {
		tri := uint32(asciiLower(b[i]))<<16 | uint32(asciiLower(b[i+1]))<<8 | uint32(asciiLower(b[i+2]))
		if seen[tri] != stamp {
			seen[tri] = stamp
			dst[tri] = append(dst[tri], fid)
		}
	}
}

func BuildWorkspace(root string, budgetBytes int64) (*Workspace, error) {
	if budgetBytes <= 0 {
		budgetBytes = DefaultFullBudgetBytes
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	t0 := time.Now()
	rels, matcher, err := WalkWorkspaceFiles(absRoot, false)
	if err != nil {
		return nil, err
	}
	tWalk := time.Since(t0)

	// Pass 1: metadata stat to choose full vs trigram-only tier BEFORE allocating file buffers.
	type fileMeta struct {
		rel      string
		abs      string
		size     int64
		modTime  int64
		valid    bool
		sensitive bool
	}
	metas := make([]fileMeta, len(rels))
	var totalEstimated int64
	for i, rel := range rels {
		abs := filepath.Join(absRoot, filepath.FromSlash(rel))
		st, statErr := os.Stat(abs)
		if statErr != nil || !st.Mode().IsRegular() || st.Size() == 0 || st.Size() > ignore.MaxFileBytes {
			continue
		}
		metas[i] = fileMeta{
			rel:       rel,
			abs:       abs,
			size:      st.Size(),
			modTime:   st.ModTime().UnixNano(),
			valid:     true,
			sensitive: ignore.IsSensitivePath(rel),
		}
		totalEstimated += st.Size()
	}

	mode := ModeFull
	keepContent := true
	if totalEstimated > budgetBytes {
		mode = ModeTrigramOnly
		keepContent = false
	}

	workers := runtime.NumCPU()
	if workers > 8 {
		workers = 8
	}
	if workers < 1 {
		workers = 1
	}

	validIndices := make([]int, 0, len(metas))
	for i := range metas {
		if metas[i].valid {
			validIndices = append(validIndices, i)
		}
	}

	files := make([]FileRecord, len(validIndices))
	jobs := make(chan int, len(validIndices))
	for fid := range validIndices {
		jobs <- fid
	}
	close(jobs)

	localMaps := make([]map[uint32][]uint32, workers)
	var corpusBytes int64
	var bytesMu sync.Mutex
	var wg sync.WaitGroup

	for w := 0; w < workers; w++ {
		localMaps[w] = make(map[uint32][]uint32, 4096)
		wg.Add(1)
		go func(wid int) {
			defer wg.Done()
			lm := localMaps[wid]
			seen := make(map[uint32]int, 512)
			var localBytes int64
			for fid := range jobs {
				m := metas[validIndices[fid]]
				data, readErr := os.ReadFile(m.abs)
				if readErr != nil || len(data) == 0 || len(data) > ignore.MaxFileBytes || ignore.IsLikelyBinary(data) {
					continue
				}
				localBytes += int64(len(data))
				rec := FileRecord{
					RelPosix:    m.rel,
					AbsPath:     m.abs,
					Size:        int64(len(data)),
					ModTime:     m.modTime,
					Sensitive:   m.sensitive,
					HasNonASCII: hasNonASCIIBytes(data),
				}
				if keepContent {
					rec.Content = data
				}
				files[fid] = rec
				extractFileTrigrams(data, seen, fid+1, lm, uint32(fid))
			}
			bytesMu.Lock()
			corpusBytes += localBytes
			bytesMu.Unlock()
		}(w)
	}
	wg.Wait()

	// Compact out skipped binary/unreadable entries while remapping fids cleanly.
	compact := make([]FileRecord, 0, len(files))
	remap := make([]int32, len(files))
	byRel := make(map[string]int, len(files))
	var nonASCIIFids []uint32
	for oldIdx, rec := range files {
		if rec.RelPosix == "" {
			remap[oldIdx] = -1
			continue
		}
		newIdx := len(compact)
		remap[oldIdx] = int32(newIdx)
		byRel[rec.RelPosix] = newIdx
		if rec.HasNonASCII {
			nonASCIIFids = append(nonASCIIFids, uint32(newIdx))
		}
		compact = append(compact, rec)
	}

	postings := make(map[uint32][]uint32, 32768)
	for _, lm := range localMaps {
		for tri, fids := range lm {
			dst := postings[tri]
			for _, oldFid := range fids {
				nf := remap[oldFid]
				if nf >= 0 {
					dst = append(dst, uint32(nf))
				}
			}
			postings[tri] = dst
		}
	}
	for tri, fids := range postings {
		if len(fids) > 1 {
			sort.Slice(fids, func(i, j int) bool { return fids[i] < fids[j] })
		}
		postings[tri] = fids
	}

	ws := &Workspace{
		root:         absRoot,
		budgetBytes:  budgetBytes,
		mode:         mode,
		files:        compact,
		byRel:        byRel,
		postings:     postings,
		nonASCIIFids: nonASCIIFids,
		corpusBytes:  corpusBytes,
		buildMs:      float64(time.Since(t0).Microseconds()) / 1000.0,
		walkMs:       float64(tWalk.Microseconds()) / 1000.0,
		matcher:      matcher,
	}
	return ws, nil
}

func (ws *Workspace) Root() string {
	return ws.root
}

func (ws *Workspace) Mode() Mode {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	return ws.mode
}

func (ws *Workspace) Stats() Stats {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	return Stats{
		Root:        ws.root,
		Mode:        ws.mode,
		FileCount:   len(ws.files),
		CorpusBytes: ws.corpusBytes,
		TrigramKeys: len(ws.postings),
		BuildMs:     ws.buildMs,
		WalkMs:      ws.walkMs,
		HeapAllocMB: float64(ms.HeapAlloc) / (1024 * 1024),
		SysMB:       float64(ms.Sys) / (1024 * 1024),
		CacheHits:   ws.cacheHits,
	}
}

func (ws *Workspace) RecordHit() {
	ws.mu.Lock()
	ws.cacheHits++
	ws.mu.Unlock()
}

func (ws *Workspace) OrderDirty() bool {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	return ws.orderDirty
}

func (ws *Workspace) FilesSnapshot() []FileRecord {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	out := make([]FileRecord, len(ws.files))
	copy(out, ws.files)
	return out
}

func (ws *Workspace) LookupByRel(relPosix string) (int, bool) {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	fid, ok := ws.byRel[relPosix]
	return fid, ok
}

// LookupCandidates returns sorted file indices containing every trigram in needle (ASCII-lowered).
// For case-insensitive queries: non-ASCII needles fall back to full scan, and ASCII needles union
// in any file with non-ASCII bytes (covering Unicode case folding such as Kelvin sign U+212A -> k).
func (ws *Workspace) LookupCandidates(needle string, caseSensitive bool) ([]uint32, bool) {
	if len(needle) < 3 {
		return nil, false
	}
	if !caseSensitive && !isASCIIString(needle) {
		return nil, false
	}
	ws.mu.RLock()
	defer ws.mu.RUnlock()

	var lists [][]uint32
	seenTri := make(map[uint32]bool, len(needle))
	for i := 0; i+2 < len(needle); i++ {
		tri := uint32(asciiLower(needle[i]))<<16 | uint32(asciiLower(needle[i+1]))<<8 | uint32(asciiLower(needle[i+2]))
		if seenTri[tri] {
			continue
		}
		seenTri[tri] = true
		l := ws.postings[tri]
		if len(l) == 0 {
			if !caseSensitive && len(ws.nonASCIIFids) > 0 {
				out := make([]uint32, len(ws.nonASCIIFids))
				copy(out, ws.nonASCIIFids)
				return out, true
			}
			return []uint32{}, true
		}
		lists = append(lists, l)
	}
	if len(lists) == 0 {
		return nil, false
	}
	sort.Slice(lists, func(i, j int) bool { return len(lists[i]) < len(lists[j]) })
	cur := make([]uint32, len(lists[0]))
	copy(cur, lists[0])
	for i := 1; i < len(lists) && len(cur) > 0; i++ {
		cur = intersectSorted(cur, lists[i])
	}
	if !caseSensitive && len(ws.nonASCIIFids) > 0 {
		cur = unionSorted(cur, ws.nonASCIIFids)
	}
	return cur, true
}

func unionSorted(a, b []uint32) []uint32 {
	out := make([]uint32, 0, len(a)+len(b))
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		if a[i] == b[j] {
			out = append(out, a[i])
			i++
			j++
		} else if a[i] < b[j] {
			out = append(out, a[i])
			i++
		} else {
			out = append(out, b[j])
			j++
		}
	}
	out = append(out, a[i:]...)
	out = append(out, b[j:]...)
	return out
}

func intersectSorted(a, b []uint32) []uint32 {
	out := a[:0]
	i, j := 0, 0
	for i < len(a) && j < len(b) {
		if a[i] == b[j] {
			out = append(out, a[i])
			i++
			j++
		} else if a[i] < b[j] {
			i++
		} else {
			j++
		}
	}
	return out
}

// ReadFreshContent reads file content with mtime/size coherence verification against disk.
// In full mode, returns cached content if stat matches; in trigram-only mode (or if changed), reads from disk.
func (ws *Workspace) ReadFreshContent(fid int) (FileRecord, []byte, bool) {
	ws.mu.RLock()
	if fid < 0 || fid >= len(ws.files) {
		ws.mu.RUnlock()
		return FileRecord{}, nil, false
	}
	rec := ws.files[fid]
	ws.mu.RUnlock()

	st, err := os.Stat(rec.AbsPath)
	if err != nil || !st.Mode().IsRegular() || st.Size() > ignore.MaxFileBytes {
		return rec, nil, false
	}
	if rec.Content != nil && st.Size() == rec.Size && st.ModTime().UnixNano() == rec.ModTime {
		return rec, rec.Content, true
	}
	data, err := os.ReadFile(rec.AbsPath)
	if err != nil || len(data) == 0 || ignore.IsLikelyBinary(data) {
		return rec, nil, false
	}
	return rec, data, true
}

// Invalidate refreshes specific paths synchronously (or marks a rebuild if new/deleted files appeared).
func (ws *Workspace) Invalidate(paths []string) error {
	if len(paths) == 0 {
		rebuilt, err := BuildWorkspace(ws.root, ws.budgetBytes)
		if err != nil {
			return err
		}
		ws.mu.Lock()
		ws.mode = rebuilt.mode
		ws.files = rebuilt.files
		ws.byRel = rebuilt.byRel
		ws.postings = rebuilt.postings
		ws.nonASCIIFids = rebuilt.nonASCIIFids
		ws.orderDirty = false
		ws.corpusBytes = rebuilt.corpusBytes
		ws.buildMs = rebuilt.buildMs
		ws.walkMs = rebuilt.walkMs
		ws.matcher = rebuilt.matcher
		ws.mu.Unlock()
		return nil
	}

	ws.mu.Lock()
	defer ws.mu.Unlock()
	for _, raw := range paths {
		abs := raw
		if !filepath.IsAbs(abs) {
			abs = filepath.Join(ws.root, raw)
		}
		rel, err := filepath.Rel(ws.root, abs)
		if err != nil || strings.HasPrefix(rel, "..") {
			continue
		}
		relPosix := filepath.ToSlash(rel)
		if ignore.IsPathExcluded(relPosix, ws.matcher, false) {
			if fid, exists := ws.byRel[relPosix]; exists {
				ws.files[fid].Content = nil
				ws.files[fid].Size = 0
				ws.files[fid].ModTime = 0
			}
			continue
		}
		st, statErr := os.Lstat(abs)
		fid, exists := ws.byRel[relPosix]
		if statErr != nil || !st.Mode().IsRegular() || st.Size() == 0 || st.Size() > ignore.MaxFileBytes {
			if exists {
				ws.files[fid].Content = nil
				ws.files[fid].Size = 0
				ws.files[fid].ModTime = 0
			}
			continue
		}
		data, readErr := os.ReadFile(abs)
		if readErr != nil || len(data) == 0 || ignore.IsLikelyBinary(data) {
			continue
		}
		nonASCII := hasNonASCIIBytes(data)
		if !exists {
			fid = len(ws.files)
			ws.byRel[relPosix] = fid
			ws.orderDirty = true
			ws.files = append(ws.files, FileRecord{
				RelPosix:    relPosix,
				AbsPath:     abs,
				Size:        int64(len(data)),
				ModTime:     st.ModTime().UnixNano(),
				Sensitive:   ignore.IsSensitivePath(relPosix),
				HasNonASCII: nonASCII,
			})
		} else {
			ws.files[fid].Size = int64(len(data))
			ws.files[fid].ModTime = st.ModTime().UnixNano()
			ws.files[fid].HasNonASCII = nonASCII
		}
		if nonASCII {
			ws.nonASCIIFids = insertSortedUnique(ws.nonASCIIFids, uint32(fid))
		}
		if ws.mode == ModeFull {
			ws.files[fid].Content = data
		} else {
			ws.files[fid].Content = nil
		}
		// Add new trigrams (monotone superset: false positives are verified on ReadFreshContent).
		seen := make(map[uint32]int, 256)
		tmp := make(map[uint32][]uint32, 256)
		extractFileTrigrams(data, seen, 1, tmp, uint32(fid))
		for tri := range tmp {
			ws.postings[tri] = insertSortedUnique(ws.postings[tri], uint32(fid))
		}
	}
	return nil
}

func insertSortedUnique(list []uint32, val uint32) []uint32 {
	idx := sort.Search(len(list), func(i int) bool { return list[i] >= val })
	if idx < len(list) && list[idx] == val {
		return list
	}
	list = append(list, 0)
	copy(list[idx+1:], list[idx:])
	list[idx] = val
	return list
}

// SaveSnapshot persists a compact binary trigram index (without file contents) to disk.
func (ws *Workspace) SaveSnapshot(filePath string) error {
	ws.mu.RLock()
	defer ws.mu.RUnlock()
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		return err
	}
	tmp := filePath + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	bw := bufio.NewWriterSize(f, 64*1024)
	if _, err := bw.WriteString(snapshotMagic); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	writeStr := func(s string) error {
		if err := binary.Write(bw, binary.LittleEndian, uint32(len(s))); err != nil {
			return err
		}
		_, err := bw.WriteString(s)
		return err
	}
	if err := writeStr(ws.root); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := binary.Write(bw, binary.LittleEndian, uint32(len(ws.files))); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	for _, rec := range ws.files {
		if err := writeStr(rec.RelPosix); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
		if err := binary.Write(bw, binary.LittleEndian, rec.Size); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
		if err := binary.Write(bw, binary.LittleEndian, rec.ModTime); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
	}
	if err := binary.Write(bw, binary.LittleEndian, uint32(len(ws.postings))); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	for tri, fids := range ws.postings {
		if err := binary.Write(bw, binary.LittleEndian, tri); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
		if err := binary.Write(bw, binary.LittleEndian, uint32(len(fids))); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
		for _, fid := range fids {
			if err := binary.Write(bw, binary.LittleEndian, fid); err != nil {
				f.Close()
				os.Remove(tmp)
				return err
			}
		}
	}
	if err := bw.Flush(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, filePath)
}

// LoadSnapshot restores a trigram-only workspace snapshot from disk (fast cold warm-up).
func LoadSnapshot(filePath string, expectedRoot string, budgetBytes int64) (*Workspace, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	br := bufio.NewReaderSize(f, 64*1024)
	magic := make([]byte, len(snapshotMagic))
	if _, err := io.ReadFull(br, magic); err != nil || string(magic) != snapshotMagic {
		return nil, errors.New("invalid snapshot magic")
	}
	readStr := func() (string, error) {
		var n uint32
		if err := binary.Read(br, binary.LittleEndian, &n); err != nil {
			return "", err
		}
		if n > 16*1024 {
			return "", errors.New("corrupt string length")
		}
		buf := make([]byte, n)
		if _, err := io.ReadFull(br, buf); err != nil {
			return "", err
		}
		return string(buf), nil
	}
	root, err := readStr()
	if err != nil {
		return nil, err
	}
	if expectedRoot != "" && NormalizeRoot(root) != NormalizeRoot(expectedRoot) {
		return nil, errors.New("snapshot root mismatch")
	}
	var fileCount uint32
	if err := binary.Read(br, binary.LittleEndian, &fileCount); err != nil {
		return nil, err
	}
	if fileCount > 500000 {
		return nil, errors.New("snapshot fileCount exceeds safety limit")
	}
	files := make([]FileRecord, fileCount)
	byRel := make(map[string]int, fileCount)
	var corpusBytes int64
	for i := uint32(0); i < fileCount; i++ {
		rel, err := readStr()
		if err != nil {
			return nil, err
		}
		if rel == "" || rel == ".." || strings.HasPrefix(rel, "../") || strings.Contains(rel, "/../") || filepath.IsAbs(rel) {
			return nil, errors.New("invalid relative path in snapshot")
		}
		var sz, mt int64
		if err := binary.Read(br, binary.LittleEndian, &sz); err != nil {
			return nil, err
		}
		if err := binary.Read(br, binary.LittleEndian, &mt); err != nil {
			return nil, err
		}
		files[i] = FileRecord{
			RelPosix:    rel,
			AbsPath:     filepath.Join(root, filepath.FromSlash(rel)),
			Size:        sz,
			ModTime:     mt,
			Sensitive:   ignore.IsSensitivePath(rel),
			HasNonASCII: true, // conservative on snapshot restore so case-insensitive ASCII queries remain sound
		}
		byRel[rel] = int(i)
		corpusBytes += sz
	}
	nonASCIIFids := make([]uint32, fileCount)
	for i := uint32(0); i < fileCount; i++ {
		nonASCIIFids[i] = i
	}
	var triCount uint32
	if err := binary.Read(br, binary.LittleEndian, &triCount); err != nil {
		return nil, err
	}
	if triCount > 2000000 {
		return nil, errors.New("snapshot triCount exceeds safety limit")
	}
	postings := make(map[uint32][]uint32, triCount)
	for i := uint32(0); i < triCount; i++ {
		var tri, n uint32
		if err := binary.Read(br, binary.LittleEndian, &tri); err != nil {
			return nil, err
		}
		if err := binary.Read(br, binary.LittleEndian, &n); err != nil {
			return nil, err
		}
		if n > fileCount {
			return nil, errors.New("snapshot posting list exceeds fileCount")
		}
		fids := make([]uint32, n)
		for j := uint32(0); j < n; j++ {
			if err := binary.Read(br, binary.LittleEndian, &fids[j]); err != nil {
				return nil, err
			}
			if fids[j] >= fileCount {
				return nil, errors.New("snapshot fid out of range")
			}
		}
		postings[tri] = fids
	}
	if budgetBytes <= 0 {
		budgetBytes = DefaultFullBudgetBytes
	}
	return &Workspace{
		root:         root,
		budgetBytes:  budgetBytes,
		mode:         ModeTrigramOnly,
		files:        files,
		byRel:        byRel,
		postings:     postings,
		nonASCIIFids: nonASCIIFids,
		corpusBytes:  corpusBytes,
		matcher:      ignore.LoadForRoot(root),
	}, nil
}

type buildFlight struct {
	done               chan struct{}
	ws                 *Workspace
	err                error
	pendingFullRebuild bool
	pendingInvalidates []string
}

// Pool manages up to MaxWorkspaces LRU workspaces across all platforms with singleflight builds.
type Pool struct {
	mu          sync.Mutex
	maxCount    int
	budgetBytes int64
	seq         uint64
	entries     map[string]*Workspace
	inflight    map[string]*buildFlight
}

func NewPool(maxCount int, budgetBytes int64) *Pool {
	if maxCount <= 0 {
		maxCount = DefaultMaxWorkspaces
	}
	if budgetBytes <= 0 {
		budgetBytes = DefaultFullBudgetBytes
	}
	return &Pool{
		maxCount:    maxCount,
		budgetBytes: budgetBytes,
		entries:     make(map[string]*Workspace),
		inflight:    make(map[string]*buildFlight),
	}
}

func (p *Pool) Get(root string) *Workspace {
	key := NormalizeRoot(root)
	p.mu.Lock()
	defer p.mu.Unlock()
	ws := p.entries[key]
	if ws != nil {
		p.seq++
		ws.lastSeq = p.seq
	}
	return ws
}

func (p *Pool) Put(ws *Workspace) {
	key := NormalizeRoot(ws.root)
	p.mu.Lock()
	defer p.mu.Unlock()
	if _, exists := p.entries[key]; !exists && len(p.entries) >= p.maxCount {
		var oldestKey string
		var oldestSeq uint64
		for k, v := range p.entries {
			if oldestKey == "" || v.lastSeq < oldestSeq {
				oldestKey = k
				oldestSeq = v.lastSeq
			}
		}
		if oldestKey != "" {
			delete(p.entries, oldestKey)
		}
	}
	p.seq++
	ws.lastSeq = p.seq
	p.entries[key] = ws
}

func (p *Pool) startFlightLocked(key, root string) (*buildFlight, bool) {
	if fl, ok := p.inflight[key]; ok {
		return fl, false
	}
	fl := &buildFlight{done: make(chan struct{})}
	p.inflight[key] = fl
	budget := p.budgetBytes
	go func() {
		ws, err := BuildWorkspace(root, budget)
		for err == nil && ws != nil {
			p.mu.Lock()
			full := fl.pendingFullRebuild
			paths := fl.pendingInvalidates
			fl.pendingFullRebuild = false
			fl.pendingInvalidates = nil
			if !full && len(paths) == 0 {
				// Atomically publish ws and remove inflight under p.mu so no invalidate slips between.
				p.putLocked(key, ws)
				delete(p.inflight, key)
				fl.ws = ws
				p.mu.Unlock()
				close(fl.done)
				return
			}
			p.mu.Unlock()
			if full {
				err = ws.Invalidate(nil)
			} else {
				err = ws.Invalidate(paths)
			}
		}
		p.mu.Lock()
		fl.ws = ws
		fl.err = err
		delete(p.inflight, key)
		p.mu.Unlock()
		close(fl.done)
	}()
	return fl, true
}

func (p *Pool) putLocked(key string, ws *Workspace) {
	if _, exists := p.entries[key]; !exists && len(p.entries) >= p.maxCount {
		var oldestKey string
		var oldestSeq uint64
		for k, v := range p.entries {
			if oldestKey == "" || v.lastSeq < oldestSeq {
				oldestKey = k
				oldestSeq = v.lastSeq
			}
		}
		if oldestKey != "" {
			delete(p.entries, oldestKey)
		}
	}
	p.seq++
	ws.lastSeq = p.seq
	p.entries[key] = ws
}

// Invalidate applies path invalidation to a built workspace OR queues it onto an in-flight build
// so writes arriving during EnsureAsync are applied atomically before the workspace goes live.
func (p *Pool) Invalidate(root string, paths []string) error {
	key := NormalizeRoot(root)
	p.mu.Lock()
	if fl, ok := p.inflight[key]; ok {
		if len(paths) == 0 {
			fl.pendingFullRebuild = true
			fl.pendingInvalidates = nil
		} else if !fl.pendingFullRebuild {
			fl.pendingInvalidates = append(fl.pendingInvalidates, paths...)
		}
		p.mu.Unlock()
		return nil
	}
	ws := p.entries[key]
	p.mu.Unlock()
	if ws != nil {
		return ws.Invalidate(paths)
	}
	return nil
}

func (p *Pool) EnsureAsync(root string) {
	key := NormalizeRoot(root)
	p.mu.Lock()
	if p.entries[key] != nil {
		p.mu.Unlock()
		return
	}
	p.startFlightLocked(key, root)
	p.mu.Unlock()
}

func (p *Pool) GetOrBuild(root string) (*Workspace, error) {
	key := NormalizeRoot(root)
	p.mu.Lock()
	if ws := p.entries[key]; ws != nil {
		p.seq++
		ws.lastSeq = p.seq
		p.mu.Unlock()
		return ws, nil
	}
	fl, _ := p.startFlightLocked(key, root)
	p.mu.Unlock()
	<-fl.done
	return fl.ws, fl.err
}
