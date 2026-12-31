package store

import "math"

func isWordSafeSep(b byte) bool {
	if b >= 128 {
		return false
	}
	if (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b == '-' {
		return false
	}
	return true
}

// wordSafeCut adjusts a UTF-8 byte boundary cut backward up to min(256, 25%) bytes
// to avoid splitting an ASCII identifier across chunks.
func wordSafeCut(s string, cut int) int {
	if cut <= 0 || cut >= len(s) {
		return cut
	}
	if isWordSafeSep(s[cut]) || isWordSafeSep(s[cut-1]) {
		return cut
	}
	floor := cut - 256
	if pct := int(math.Ceil(float64(cut) * 0.75)); pct > floor {
		floor = pct
	}
	if floor < 1 {
		floor = 1
	}
	for i := cut - 1; i >= floor; i-- {
		if isWordSafeSep(s[i]) {
			return i + 1
		}
	}
	return cut
}
