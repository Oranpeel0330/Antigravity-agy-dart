package cli

import "testing"

func TestCompatEntryPoints(t *testing.T) {
	for _, arg := range [][]string{{"install", "--no-sync-hosts"}, {"uninstall", "--no-sync-hosts"}, {"audit", "prefix"}, {"cache"}} {
		cmd, err := Parse(arg)
		if err != nil {
			t.Error(arg, err)
			continue
		}
		if arg[0] != "audit" && arg[0] != "cache" && !cmd.NoSyncHosts {
			t.Error("ignored --no-sync-hosts")
		}
		if arg[0] == "audit" && cmd.AuditTarget != "prefix-budget" {
			t.Error("prefix alias")
		}
		if arg[0] == "cache" && cmd.Role != RoleBenchmark {
			t.Error("cache alias")
		}
	}
}

func TestLegacyAuditRouting(t *testing.T) {
	for _, key := range []string{"safety", "skills"} {
		cmd, e := Parse([]string{"audit", key})
		if e != nil || cmd.AuditTarget != "cache" || cmd.SafetyAudit != (key == "safety") || cmd.SkillsOnly != (key == "skills") {
			t.Fatal(key, e)
		}
	}
	for _, arg := range [][]string{{"memory"}, {"session"}, {"compare"}, {"audit", "session"}} {
		if _, e := Parse(arg); e == nil {
			t.Fatal("legacy operation silently redirected", arg)
		}
	}
}
