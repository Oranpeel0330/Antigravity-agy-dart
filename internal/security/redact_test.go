package security

import (
	"strings"
	"testing"
)

func TestScanSecretHintsCoversEveryRule(t *testing.T) {
	cases := []struct {
		kind   string
		sample string
		want   uint32
		redact string
	}{
		{"PRIVATE_KEY", "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----", hintPrivateKey, "[REDACTED:PRIVATE_KEY]"},
		{"ANTHROPIC_KEY", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234", hintAnthropicKey, "[REDACTED:ANTHROPIC_KEY]"},
		{"OPENAI_KEY", "sk-proj-abcdefghijklmnopqrstuvwxyz1234", hintOpenAIKey, "[REDACTED:OPENAI_KEY]"},
		{"STRIPE_KEY", "sk_live_1234567890abcdef", hintStripeKey, "[REDACTED:STRIPE_KEY]"},
		{"STRIPE_KEY", "rk_live_1234567890abcdef", hintStripeKey, "[REDACTED:STRIPE_KEY]"},
		{"GITHUB_TOKEN", "ghp_1234567890abcdefghijklmnopqrstuvwxyz", hintGitHubToken, "[REDACTED:GITHUB_TOKEN]"},
		{"GITHUB_TOKEN", "github_pat_1234567890abcdefghijklmnopqrstuvwxyz", hintGitHubToken, "[REDACTED:GITHUB_TOKEN]"},
		{"GOOGLE_API_KEY", "AIzaSyA1234567890abcdefghijklmnopqrstuvwxyz", hintGoogleAPIKey, "[REDACTED:GOOGLE_API_KEY]"},
		{"AWS_ACCESS_KEY", "AKIAIOSFODNN7EXAMPLE", hintAWSAccessKey, "[REDACTED:AWS_ACCESS_KEY]"},
		{"AWS_ACCESS_KEY", "ASIAIOSFODNN7EXAMPLE", hintAWSAccessKey, "[REDACTED:AWS_ACCESS_KEY]"},
		{"SLACK_TOKEN", "xoxb-1234567890-abcdef", hintSlackToken, "[REDACTED:SLACK_TOKEN]"},
		{"HF_TOKEN", "hf_1234567890abcdefghijklmnop", hintHFToken, "[REDACTED:HF_TOKEN]"},
		{"NPM_TOKEN", "npm_1234567890abcdefghijklmnopqrstuvwxyz", hintNPMToken, "[REDACTED:NPM_TOKEN]"},
		{"PYPI_TOKEN", "pypi-1234567890abcdefghijklmnopqrstuvwxyz", hintPyPIToken, "[REDACTED:PYPI_TOKEN]"},
		{"BEARER_TOKEN", "aUtHoRiZaTiOn : bEaReR abcdefghijklmnopqrstuvwxyz123456", hintBearerToken, "[REDACTED:BEARER_TOKEN]"},
		{"JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop", hintJWT, "[REDACTED:JWT]"},
		{"DB_URL_PASSWORD", "po\u017ftgre\u017f://alice:s3cretpass@db.example/app", hintDBURLPassword | hintAt, "[REDACTED:DB_PASS]"},
		{"DB_URL_PASSWORD", "mongodb+srv://alice:s3cretpass@db.example/app", hintDBURLPassword | hintAt, "[REDACTED:DB_PASS]"},
		{"DB_URL_PASSWORD", "AMQPS://alice:s3cretpass@mq.example/vhost", hintDBURLPassword | hintAt, "[REDACTED:DB_PASS]"},
		{"URL_PASSWORD", "http\u017f://alice:s3cretpass@example.com/path", hintURLPassword | hintAt, "[REDACTED:URL_PASS]"},
		{"URL_PASSWORD", "SOCKS5H://alice:s3cretpass@proxy.example/path", hintURLPassword | hintAt, "[REDACTED:URL_PASS]"},
		{"ENV_SECRET", `MY_API_KEY="supersecretvalue123"`, hintEnvSecret, "[REDACTED:SECRET]"},
		{"ENV_SECRET", `{"refresh_token": "supersecretvalue123"}`, hintEnvSecret, "[REDACTED:SECRET]"},
		{"ENV_SECRET", `api_` + "\u212a" + `ey=supersecretvalue123`, hintEnvSecret, "[REDACTED:SECRET]"},
		{"ENV_SECRET", "\u017f" + `igning_` + "\u017f" + `ecret=supersecretvalue123`, hintEnvSecret, "[REDACTED:SECRET]"},
		{"ENV_SECRET", `dbpassword=supersecretvalue123`, hintEnvSecret, "[REDACTED:SECRET]"},
		{"ENV_SECRET", `auth_token=supersecretvalue123`, hintEnvSecret, "[REDACTED:SECRET]"},
	}

	byKind := make(map[string]secretRule, len(secretRules))
	for _, r := range secretRules {
		byKind[r.kind] = r
	}

	for _, tc := range cases {
		rule, ok := byKind[tc.kind]
		if !ok {
			t.Fatalf("unknown rule kind %q", tc.kind)
		}
		if rule.hint != tc.want {
			t.Fatalf("rule %s hint=%#x, want %#x", tc.kind, rule.hint, tc.want)
		}
		mask := scanSecretHints(tc.sample)
		if mask&rule.hint != rule.hint {
			t.Errorf("%s sample %q did not set hint %#x (got %#x)", tc.kind, tc.sample, rule.hint, mask)
		}
		out, hits := Redact(tc.sample)
		if hits != 1 || !strings.Contains(out, tc.redact) {
			t.Errorf("%s sample %q: hits=%d out=%q, want %q", tc.kind, tc.sample, hits, out, tc.redact)
		}
	}
}

func TestScanSecretHintsEveryRuleHasNonZeroHint(t *testing.T) {
	for _, r := range secretRules {
		if r.hint == 0 {
			t.Errorf("rule %s has zero hint mask", r.kind)
		}
	}
}

func TestRedactCleanTextFastPath(t *testing.T) {
	clean := strings.Repeat("build ok package internal/foo elapsed 12ms line 42\n", 4096)
	if mask := scanSecretHints(clean); mask != 0 {
		t.Fatalf("expected zero mask for clean text, got %#x", mask)
	}
	out, hits := Redact(clean)
	if hits != 0 || out != clean {
		t.Fatalf("expected untouched clean text, hits=%d", hits)
	}

	urlWithoutAt := "see https://example.com/docs and postgres://db.example/app for details"
	if mask := scanSecretHints(urlWithoutAt); mask&hintAt != 0 {
		t.Fatalf("expected no hintAt, got %#x", mask)
	}
	if out, hits := Redact(urlWithoutAt); hits != 0 || out != urlWithoutAt {
		t.Fatalf("expected untouched URL without @, hits=%d out=%q", hits, out)
	}
}
