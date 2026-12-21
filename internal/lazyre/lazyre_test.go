package lazyre

import (
	"reflect"
	"sync"
	"testing"
)

func TestLazyCompilationAndString(t *testing.T) {
	re := New(`(?P<key>[a-z]+)=(?P<val>\d+)`)
	if re.re != nil {
		t.Fatalf("expected nil compiled regexp before first use")
	}
	if got := re.String(); got != `(?P<key>[a-z]+)=(?P<val>\d+)` {
		t.Fatalf("String() = %q", got)
	}
	if re.re != nil {
		t.Fatalf("expected String() not to compile regexp")
	}
	if !re.MatchString("foo=42") {
		t.Fatalf("expected MatchString to match")
	}
	if re.re == nil {
		t.Fatalf("expected compiled regexp after first match")
	}
	if !re.Match([]byte("bar=7")) {
		t.Fatalf("expected Match to match")
	}
	if got := re.FindString("x foo=42 y"); got != "foo=42" {
		t.Fatalf("FindString = %q", got)
	}
	if got := re.FindStringIndex("x foo=42 y"); !reflect.DeepEqual(got, []int{2, 8}) {
		t.Fatalf("FindStringIndex = %v", got)
	}
	if got := re.FindStringSubmatch("foo=42"); !reflect.DeepEqual(got, []string{"foo=42", "foo", "42"}) {
		t.Fatalf("FindStringSubmatch = %v", got)
	}
	if got := re.FindStringSubmatchIndex("foo=42"); !reflect.DeepEqual(got, []int{0, 6, 0, 3, 4, 6}) {
		t.Fatalf("FindStringSubmatchIndex = %v", got)
	}
	if got := re.FindAllString("a=1 b=2", -1); !reflect.DeepEqual(got, []string{"a=1", "b=2"}) {
		t.Fatalf("FindAllString = %v", got)
	}
	if got := re.FindAllStringIndex("a=1 b=2", -1); !reflect.DeepEqual(got, [][]int{{0, 3}, {4, 7}}) {
		t.Fatalf("FindAllStringIndex = %v", got)
	}
	if got := re.FindAllStringSubmatch("a=1 b=2", -1); !reflect.DeepEqual(got, [][]string{{"a=1", "a", "1"}, {"b=2", "b", "2"}}) {
		t.Fatalf("FindAllStringSubmatch = %v", got)
	}
	if got := re.FindAllStringSubmatchIndex("a=1 b=2", -1); !reflect.DeepEqual(got, [][]int{{0, 3, 0, 1, 2, 3}, {4, 7, 4, 5, 6, 7}}) {
		t.Fatalf("FindAllStringSubmatchIndex = %v", got)
	}
	if got := re.ReplaceAllString("a=1 b=2", "$key:$val"); got != "a:1 b:2" {
		t.Fatalf("ReplaceAllString = %q", got)
	}
	if got := re.ReplaceAllStringFunc("a=1 b=2", func(s string) string { return "[" + s + "]" }); got != "[a=1] [b=2]" {
		t.Fatalf("ReplaceAllStringFunc = %q", got)
	}
	if got := re.ReplaceAllLiteralString("a=1", "$key"); got != "$key" {
		t.Fatalf("ReplaceAllLiteralString = %q", got)
	}
	if got := re.Split("x a=1 y b=2 z", -1); !reflect.DeepEqual(got, []string{"x ", " y ", " z"}) {
		t.Fatalf("Split = %v", got)
	}
	if got := re.SubexpNames(); !reflect.DeepEqual(got, []string{"", "key", "val"}) {
		t.Fatalf("SubexpNames = %v", got)
	}
}

func TestInvalidExprPanicsOnFirstUseNotNew(t *testing.T) {
	re := New(`[invalid`)
	if re.re != nil {
		t.Fatalf("expected nil compiled regexp after New")
	}
	defer func() {
		if r := recover(); r == nil {
			t.Fatalf("expected panic on invalid regexp at first use")
		}
	}()
	_ = re.Get()
}

func TestConcurrentSafety(t *testing.T) {
	re := New(`^item-(\d+)$`)
	const goroutines = 32
	var wg sync.WaitGroup
	wg.Add(goroutines)
	for i := 0; i < goroutines; i++ {
		go func() {
			defer wg.Done()
			for j := 0; j < 200; j++ {
				if !re.MatchString("item-123") {
					t.Errorf("unexpected non-match")
				}
				if got := re.FindStringSubmatch("item-456"); len(got) != 2 || got[1] != "456" {
					t.Errorf("unexpected submatch: %v", got)
				}
			}
		}()
	}
	wg.Wait()
}
