package handoff

import "testing"

func TestSanitizeGreetingCustomUnicodeWhitespaceParity(t *testing.T) {
	got := SanitizeGreetingCustom("\u3000hi\u3000there\u3000")
	if got != "hi there" {
		t.Fatalf("SanitizeGreetingCustom U+3000 = %q, want %q", got, "hi there")
	}
	got2 := SanitizeGreetingCustom("\u3000，\u00A0宝宝！\u3000")
	if got2 != "宝宝" {
		t.Fatalf("SanitizeGreetingCustom unicode punct/ws = %q, want %q", got2, "宝宝")
	}
}
