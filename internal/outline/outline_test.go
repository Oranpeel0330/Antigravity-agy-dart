package outline

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"agy-dart/internal/utf8cap"
)

func TestSymbolsMultiLanguageAndDepth(t *testing.T) {
	goSrc := `package demo

type Server struct {
	Port int
}

func (s *Server) Start(addr string) error {
	return nil
}

func Helper(请求编号, 用户编号, 工作区路径, 目标文件路径, 读取范围, 编码格式 string) int {
	return len(目标文件路径)
}
`
	syms := Symbols("server.go", []byte(goSrc), 0)
	if len(syms) != 3 {
		t.Fatalf("go symbols = %d, want 3: %+v", len(syms), syms)
	}
	if syms[0].Name != "Server" || syms[0].Kind != "struct" {
		t.Fatalf("unexpected first go symbol: %+v", syms[0])
	}
	if syms[1].Kind != "method" || syms[1].Name != "Server.Start" || !strings.Contains(syms[1].Signature, "Start(addr string) error") {
		t.Fatalf("unexpected go method symbol: %+v", syms[1])
	}
	if sig := syms[2].Signature; !strings.HasSuffix(sig, "编码...") {
		t.Fatalf("expected truncation after the last complete character, got %q", sig)
	}

	twoGoSrc := `package demo

type A struct{}
type B struct{}
type Box[T any] struct{ v T }

func (a *A) Run() int { return 1 }
func (b B) Run() int { return 2 }
func (x *Box[T]) Run() {}

type 订单 struct{}
type Price金额 = int
func (单 *订单) 获取详情() Price金额 { return 0 }
func 中文函数() {}
`
	twoSyms := Symbols("two.go", []byte(twoGoSrc), 0)
	wantNames := []string{"A", "B", "Box", "A.Run", "B.Run", "Box.Run", "订单", "Price金额", "订单.获取详情", "中文函数"}
	if len(twoSyms) != len(wantNames) {
		t.Fatalf("unexpected Go declarations: %+v", twoSyms)
	}
	for i, want := range wantNames {
		if twoSyms[i].Name != want {
			t.Errorf("Go symbol %d = %q, want %q", i, twoSyms[i].Name, want)
		}
	}

	tsSrc := `export class Widget {
  render(width: number): string {
    return "";
  }
}
export const helper = (a: string): boolean => true;
`
	tsSyms := Symbols("widget.ts", []byte(tsSrc), 0)
	if len(tsSyms) != 2 || len(tsSyms[0].Children) != 1 {
		t.Fatalf("ts symbols = %+v", tsSyms)
	}
	if tsSyms[0].Children[0].Name != "render" || !strings.Contains(tsSyms[0].Children[0].Signature, "render(width: number): string") {
		t.Fatalf("unexpected ts method: %+v", tsSyms[0].Children[0])
	}
	tsTop := Symbols("widget.ts", []byte(tsSrc), 1)
	if len(tsTop[0].Children) != 0 {
		t.Fatalf("expected children pruned at maxDepth=1, got %+v", tsTop[0].Children)
	}

	pySrc := `class Worker:
    def run(self, x: int) -> bool:
        return True

def main():
    pass
`
	pySyms := Symbols("worker.py", []byte(pySrc), 0)
	if len(pySyms) != 2 || len(pySyms[0].Children) != 1 || pySyms[0].Children[0].Name != "run" {
		t.Fatalf("py symbols = %+v", pySyms)
	}

	cpp := []byte(`struct Item { int id; };
union Value { int number; };
struct Item current;
union Value pending;
struct Item *next(int id) { return &current; }
std::vector<std::pair<int, int>>
api::Index::find(
    int id) const { return {}; }
`)
	cSyms := Symbols("index.cpp", cpp, 0)
	if len(cSyms) != 4 || cSyms[0].Name != "Item" || cSyms[1].Kind != "union" || cSyms[2].Name != "next" {
		t.Fatalf("unexpected C++ declarations: %+v", cSyms)
	}
	if fn := cSyms[3]; fn.Name != "api::Index::find" || fn.StartLine != 6 || fn.EndLine != 8 {
		t.Fatalf("expected the full multiline definition, got %+v", fn)
	}

	rsSrc := `pub struct Store {
    n: usize,
}
impl Store {
    pub fn get(&self, id: u64) -> Option<u64> {
        None
    }
}
`
	rsSyms := Symbols("store.rs", []byte(rsSrc), 0)
	if len(rsSyms) != 2 || rsSyms[1].Kind != "impl" || len(rsSyms[1].Children) != 1 {
		t.Fatalf("rs symbols = %+v", rsSyms)
	}

	rsUnitAndGeneric := `pub struct A;
impl A {
    pub fn run(&self) -> i32 {
        1
    }
}
pub struct B<T>(T);
impl<T: Clone> Display for mod_x::B<T> {
    fn run(&self) -> i32 {
        2
    }
}
`
	rsUG := Symbols("r.rs", []byte(rsUnitAndGeneric), 0)
	if len(rsUG) != 4 || rsUG[1].Kind != "impl" || rsUG[1].Name != "A" || len(rsUG[1].Children) != 1 || rsUG[1].Children[0].Name != "run" ||
		rsUG[3].Kind != "impl" || rsUG[3].Name != "B" || len(rsUG[3].Children) != 1 || rsUG[3].Children[0].Name != "run" {
		t.Fatalf("unexpected Rust unit/generic impl symbols: %+v", rsUG)
	}
}

func TestSymbolsMarkdownJSONYAMLDiffAndRenderBudget(t *testing.T) {
	mdSrc := "# Title\n```go\n# Not a heading\n```\n## Sub\n"
	mdSyms := Symbols("README.md", []byte(mdSrc), 0)
	if len(mdSyms) != 1 || len(mdSyms[0].Children) != 1 || mdSyms[0].Children[0].Name != "Sub" {
		t.Fatalf("markdown symbols = %+v", mdSyms)
	}

	jsonSrc := "{\n  \"name\": \"agy-dart\",\n  \"version\": \"1.0\"\n}\n"
	jsonSyms := Symbols("package.json", []byte(jsonSrc), 0)
	if len(jsonSyms) != 2 || jsonSyms[0].Name != "name" || jsonSyms[1].Name != "version" {
		t.Fatalf("json symbols = %+v", jsonSyms)
	}

	yamlSrc := "service:\n  port: 8080\n  host: localhost\n"
	yamlSyms := Symbols("cfg.yaml", []byte(yamlSrc), 0)
	if len(yamlSyms) != 1 || len(yamlSyms[0].Children) != 2 {
		t.Fatalf("yaml symbols = %+v", yamlSyms)
	}

	diffSrc := `diff --git a/foo.go b/foo.go
--- a/foo.go
+++ b/foo.go
@@ -10,3 +10,4 @@ func Foo()
 context
+added
`
	diffSyms := Symbols("fix.patch", []byte(diffSrc), 0)
	if len(diffSyms) != 1 || diffSyms[0].Name != "foo.go" || len(diffSyms[0].Children) != 1 {
		t.Fatalf("diff symbols = %+v", diffSyms)
	}

	budget := utf8cap.Budget(60)
	out := Render("README.md", 5, mdSyms, budget)
	if utf8cap.EscapedLen(out) > int(budget) {
		t.Fatalf("Render exceeded budget: len=%d > %d\n%s", utf8cap.EscapedLen(out), budget, out)
	}
}

func TestRepoMapAndBuildCoreHubs(t *testing.T) {
	dir := t.TempDir()
	mustWrite := func(rel, content string) {
		t.Helper()
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite("go.mod", "module example.com/demo\n\ngo 1.26\n")
	mustWrite("internal/core/a_test.go", "package core\n")
	mustWrite("internal/core/core.go", "package core\nfunc Core() {}\n")
	mustWrite("internal/a/a.go", "package a\nimport \"example.com/demo/internal/core\"\n")
	mustWrite("internal/b/b.go", "package b\nimport `example.com/demo/internal/core`\n")
	mustWrite("internal/docs/docs.go", "package docs\n")
	mustWrite("cmd/extra.go", "package main\n/*\nimport \"example.com/demo/internal/docs\"\n*/\nimport (_ \"example.com/demo/internal/a\")\n")
	mustWrite("cmd/main.go", "package main\nimport (\n\t\"example.com/demo/internal/a\"\n\t\"example.com/demo/internal/core\"\n)\n")
	mustWrite("web/shared.js", "export const value = 1")
	mustWrite("web/app.ts", "import { value } from './shared'")
	mustWrite("web/api.mjs", "export { value } from './shared.js'")
	mustWrite("web/load.cjs", "const shared = require('./shared')")

	tree, err := RepoMap(dir, nil, 3)
	if err != nil {
		t.Fatal(err)
	}
	if tree.Files < 4 || tree.Dirs < 3 {
		t.Fatalf("unexpected tree counts: files=%d dirs=%d", tree.Files, tree.Dirs)
	}

	hubs, err := BuildCoreHubs(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []HubEntry{{"internal/core/core.go", 3}, {"web/shared.js", 3}, {"internal/a/a.go", 2}}
	if !slices.Equal(hubs, want) {
		t.Fatalf("got hubs %v, want %v", hubs, want)
	}

	src := CollectHubSources(dir, nil)
	p := filepath.Join(dir, "web", "load.cjs")
	if err := os.Rename(p, p+".old"); err != nil {
		t.Fatal(err)
	}
	want = []HubEntry{{"internal/core/core.go", 3}, {"internal/a/a.go", 2}, {"web/shared.js", 2}}
	if partial, complete := src.Build(); complete || !slices.Equal(partial, want) {
		t.Fatalf("expected a partial ranking after a source disappeared, got %v complete=%v", partial, complete)
	}
}
