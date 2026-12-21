package lazyre

import (
	"reflect"
	"strings"
	"sync"
	"testing"
)

func TestLazyCompilation(t *testing.T) {
	invalid := New("[unclosed")
	if invalid.re != nil {
		t.Fatal("expected nil compiled regexp immediately after New")
	}
	if got := invalid.String(); got != "[unclosed" {
		t.Fatalf("String() = %q, want %q", got, "[unclosed")
	}
	if invalid.re != nil {
		t.Fatal("expected String() not to trigger compilation")
	}

	valid := New(`(?P<key>[a-z]+)=(\d+)`)
	if valid.re != nil {
		t.Fatal("expected nil compiled regexp before first use")
	}
	if !valid.MatchString("foo=42") {
		t.Fatal("expected MatchString to match")
	}
	first := valid.re
	if first == nil {
		t.Fatal("expected compiled regexp after first use")
	}
	if valid.Get() != first {
		t.Fatal("expected Get() to reuse the compiled regexp")
	}
}

func TestInvalidExpressionPanicsOnUse(t *testing.T) {
	r := New("(unclosed")
	defer func() {
		if recover() == nil {
			t.Fatal("expected panic on invalid regexp")
		}
	}()
	r.Get()
}

func TestConcurrentAccess(t *testing.T) {
	r := New(`item-(\d+)`)
	const goroutines = 32
	var wg sync.WaitGroup
	wg.Add(goroutines)
	start := make(chan struct{})
	ptrs := make([]any, goroutines)
	for i := range goroutines {
		go func(idx int) {
			defer wg.Done()
			<-start
			ptrs[idx] = r.Get()
			if !r.MatchString("item-123") {
				t.Errorf("goroutine %d: expected match", idx)
			}
			if got := r.FindStringSubmatch("item-456"); len(got) != 2 || got[1] != "456" {
				t.Errorf("goroutine %d: FindStringSubmatch = %v", idx, got)
			}
		}(i)
	}
	close(start)
	wg.Wait()
	for i := 1; i < goroutines; i++ {
		if ptrs[i] != ptrs[0] {
			t.Fatalf("goroutine %d received different regexp pointer", i)
		}
	}
}

func TestForwardingMethods(t *testing.T) {
	r := New(`(?P<word>[a-z]+)-(\d+)`)
	if !r.Match([]byte("abc-12")) {
		t.Fatal("Match failed")
	}
	if got := r.FindString("x abc-12 y"); got != "abc-12" {
		t.Fatalf("FindString = %q", got)
	}
	if got := r.FindStringSubmatch("abc-12"); !reflect.DeepEqual(got, []string{"abc-12", "abc", "12"}) {
		t.Fatalf("FindStringSubmatch = %v", got)
	}
	if got := r.FindStringIndex("x abc-12 y"); !reflect.DeepEqual(got, []int{2, 8}) {
		t.Fatalf("FindStringIndex = %v", got)
	}
	if got := r.FindStringSubmatchIndex("x abc-12 y"); !reflect.DeepEqual(got, []int{2, 8, 2, 5, 6, 8}) {
		t.Fatalf("FindStringSubmatchIndex = %v", got)
	}
	if got := r.FindAllString("a-1 b-2", -1); !reflect.DeepEqual(got, []string{"a-1", "b-2"}) {
		t.Fatalf("FindAllString = %v", got)
	}
	if got := r.FindAllStringSubmatch("a-1 b-2", -1); len(got) != 2 || got[1][2] != "2" {
		t.Fatalf("FindAllStringSubmatch = %v", got)
	}
	if got := r.FindAllStringSubmatchIndex("a-1 b-2", -1); len(got) != 2 || !reflect.DeepEqual(got[0], []int{0, 3, 0, 1, 2, 3}) {
		t.Fatalf("FindAllStringSubmatchIndex = %v", got)
	}
	if got := r.FindAllStringIndex("a-1 b-2", -1); !reflect.DeepEqual(got, [][]int{{0, 3}, {4, 7}}) {
		t.Fatalf("FindAllStringIndex = %v", got)
	}
	if got := r.ReplaceAllString("a-1", "$1:$2"); got != "a:1" {
		t.Fatalf("ReplaceAllString = %q", got)
	}
	if got := r.ReplaceAllStringFunc("a-1", strings.ToUpper); got != "A-1" {
		t.Fatalf("ReplaceAllStringFunc = %q", got)
	}
	if got := r.ReplaceAllLiteralString("a-1", "$1"); got != "$1" {
		t.Fatalf("ReplaceAllLiteralString = %q", got)
	}
	if got := r.Split("x a-1 y", -1); !reflect.DeepEqual(got, []string{"x ", " y"}) {
		t.Fatalf("Split = %v", got)
	}
	if got := r.SubexpNames(); !reflect.DeepEqual(got, []string{"", "word", ""}) {
		t.Fatalf("SubexpNames = %v", got)
	}
}
