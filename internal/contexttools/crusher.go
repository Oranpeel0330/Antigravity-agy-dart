package contexttools

import (
	"bytes"
	"encoding/json"
	"strings"

	"agy-dart/internal/filters"
)

type CrushOptions = filters.CrushOptions
type CrushStats = filters.CrushStats
type CrushedResult = filters.CrushedResult

func IsJSONLike(raw string) bool {
	return filters.IsJSONLike(raw)
}

func CrushJSON(raw string, maxBytes int) (CrushedResult, bool) {
	return filters.CrushJSON(raw, maxBytes)
}

func CrushJSONWithOptions(raw string, opts CrushOptions) (CrushedResult, bool) {
	return filters.CrushJSONWithOptions(raw, opts)
}

func marshalNoEscape(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
