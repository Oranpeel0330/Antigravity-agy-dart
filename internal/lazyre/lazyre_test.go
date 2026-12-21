package lazyre

import (
	"reflect"
	"regexp"
	"sync"
	"testing"
)

func TestNewDefersCompilationUntilUse(t *testing.T) {
	bad := New("[unclosed")
	if got := bad.String(); got != "[unclosed" {
		t.Fatalf("String() = %q, want %q", got, "[unclosed")
	}

	defer func() {
		if r := recover(); r == nil {
			t.Fatal("expected panic on invalid regexp during Get()")
		}
	}()
	_ = bad.Get()
}

func TestInvalidExprPanicsOnMatchString(t *testing.T) {
	bad := New("(?P<unclosed")
	defer func() {
		if r := recover(); r == nil {
			t.Fatal("expected panic on invalid regexp during MatchString()")
		}
	}()
	_ = bad.MatchString("abc")
}

func TestForwardingMethodsMatchStdRegexp(t *testing.T) {
	expr := `(?P<word>[a-z]+)-(\d+)`
	l := New(expr)
	std := regexp.MustCompile(expr)
	sample := "foo-12 bar-345 baz-6"

	if l.String() != std.String() {
		t.Fatalf("String mismatch: %q vs %q", l.String(), std.String())
	}
	if l.MatchString(sample) != std.MatchString(sample) {
		t.Fatal("MatchString mismatch")
	}
	if l.Match([]byte(sample)) != std.Match([]byte(sample)) {
		t.Fatal("Match mismatch")
	}
	if l.FindString(sample) != std.FindString(sample) {
		t.Fatal("FindString mismatch")
	}
	if !reflect.DeepEqual(l.FindStringSubmatch(sample), std.FindStringSubmatch(sample)) {
		t.Fatal("FindStringSubmatch mismatch")
	}
	if !reflect.DeepEqual(l.FindStringIndex(sample), std.FindStringIndex(sample)) {
		t.Fatal("FindStringIndex mismatch")
	}
	if !reflect.DeepEqual(l.FindStringSubmatchIndex(sample), std.FindStringSubmatchIndex(sample)) {
		t.Fatal("FindStringSubmatchIndex mismatch")
	}
	if !reflect.DeepEqual(l.FindAllString(sample, -1), std.FindAllString(sample, -1)) {
		t.Fatal("FindAllString mismatch")
	}
	if !reflect.DeepEqual(l.FindAllStringSubmatch(sample, -1), std.FindAllStringSubmatch(sample, -1)) {
		t.Fatal("FindAllStringSubmatch mismatch")
	}
	if !reflect.DeepEqual(l.FindAllStringSubmatchIndex(sample, -1), std.FindAllStringSubmatchIndex(sample, -1)) {
		t.Fatal("FindAllStringSubmatchIndex mismatch")
	}
	if !reflect.DeepEqual(l.FindAllStringIndex(sample, -1), std.FindAllStringIndex(sample, -1)) {
		t.Fatal("FindAllStringIndex mismatch")
	}
	if l.ReplaceAllString(sample, "${word}:$2") != std.ReplaceAllString(sample, "${word}:$2") {
		t.Fatal("ReplaceAllString mismatch")
	}
	fn := func(s string) string { return "[" + s + "]" }
	if l.ReplaceAllStringFunc(sample, fn) != std.ReplaceAllStringFunc(sample, fn) {
		t.Fatal("ReplaceAllStringFunc mismatch")
	}
	if l.ReplaceAllLiteralString(sample, "$1") != std.ReplaceAllLiteralString(sample, "$1") {
		t.Fatal("ReplaceAllLiteralString mismatch")
	}
	if !reflect.DeepEqual(l.Split(sample, -1), std.Split(sample, -1)) {
		t.Fatal("Split mismatch")
	}
	if !reflect.DeepEqual(l.SubexpNames(), std.SubexpNames()) {
		t.Fatal("SubexpNames mismatch")
	}
}

func TestConcurrentSafety(t *testing.T) {
	l := New(`([a-z]+)=(\d+)`)
	const workers = 32
	ptrs := make([]*regexp.Regexp, workers)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			ptrs[idx] = l.Get()
			if !l.MatchString("alpha=42") {
				t.Error("expected MatchString true")
			}
			m := l.FindStringSubmatch("beta=7")
			if len(m) != 3 || m[1] != "beta" || m[2] != "7" {
				t.Errorf("unexpected submatch: %v", m)
			}
			if got := l.ReplaceAllString("k=9", "$1:$2"); got != "k:9" {
				t.Errorf("unexpected replacement: %q", got)
			}
		}(i)
	}
	close(start)
	wg.Wait()
	for i := 1; i < workers; i++ {
		if ptrs[i] != ptrs[0] {
			t.Fatalf("worker %d got different *regexp.Regexp pointer", i)
		}
	}
}
