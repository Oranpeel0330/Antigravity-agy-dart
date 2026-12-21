package security

import (
	"strings"
	"testing"
)

func TestScanSecretHintsCoversEveryRule(t *testing.T) {
	cases := []struct {
		kind   string
		hint   uint32
		sample string
		want   string
	}{
		{
			kind:   "PRIVATE_KEY",
			hint:   hintPrivateKey,
			sample: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAsecret\n-----END RSA PRIVATE KEY-----",
			want:   "[REDACTED:PRIVATE_KEY]",
		},
		{
			kind:   "ANTHROPIC_KEY",
			hint:   hintAnthropic,
			sample: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234",
			want:   "[REDACTED:ANTHROPIC_KEY]",
		},
		{
			kind:   "OPENAI_KEY",
			hint:   hintOpenAI,
			sample: "sk-proj-abcdefghijklmnopqrstuvwxyz1234",
			want:   "[REDACTED:OPENAI_KEY]",
		},
		{
			kind:   "STRIPE_KEY",
			hint:   hintStripe,
			sample: "sk_live_1234567890abcdef",
			want:   "[REDACTED:STRIPE_KEY]",
		},
		{
			kind:   "STRIPE_KEY",
			hint:   hintStripe,
			sample: "rk_live_1234567890abcdef",
			want:   "[REDACTED:STRIPE_KEY]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "gho_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "ghu_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "ghs_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "ghr_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GITHUB_TOKEN",
			hint:   hintGitHub,
			sample: "github_pat_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:   "GOOGLE_API_KEY",
			hint:   hintGoogleAPI,
			sample: "AIzaSyD1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:GOOGLE_API_KEY]",
		},
		{
			kind:   "AWS_ACCESS_KEY",
			hint:   hintAWS,
			sample: "AKIAIOSFODNN7EXAMPLE",
			want:   "[REDACTED:AWS_ACCESS_KEY]",
		},
		{
			kind:   "AWS_ACCESS_KEY",
			hint:   hintAWS,
			sample: "ASIAIOSFODNN7EXAMPLE",
			want:   "[REDACTED:AWS_ACCESS_KEY]",
		},
		{
			kind:   "SLACK_TOKEN",
			hint:   hintSlack,
			sample: "xoxb-1234567890-abcdef",
			want:   "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:   "SLACK_TOKEN",
			hint:   hintSlack,
			sample: "xoxa-1234567890-abcdef",
			want:   "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:   "SLACK_TOKEN",
			hint:   hintSlack,
			sample: "xoxp-1234567890-abcdef",
			want:   "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:   "SLACK_TOKEN",
			hint:   hintSlack,
			sample: "xoxr-1234567890-abcdef",
			want:   "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:   "SLACK_TOKEN",
			hint:   hintSlack,
			sample: "xoxs-1234567890-abcdef",
			want:   "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:   "HF_TOKEN",
			hint:   hintHF,
			sample: "hf_1234567890abcdefghijklmnop",
			want:   "[REDACTED:HF_TOKEN]",
		},
		{
			kind:   "NPM_TOKEN",
			hint:   hintNPM,
			sample: "npm_1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:NPM_TOKEN]",
		},
		{
			kind:   "PYPI_TOKEN",
			hint:   hintPyPI,
			sample: "pypi-1234567890abcdefghijklmnopqrstuvwxyz",
			want:   "[REDACTED:PYPI_TOKEN]",
		},
		{
			kind:   "BEARER_TOKEN",
			hint:   hintBearer,
			sample: "authorization:\n  bEaReR\tABCDEFGHIJKLMNOPQRSTUVWXYZ012345",
			want:   "[REDACTED:BEARER_TOKEN]",
		},
		{
			kind:   "JWT",
			hint:   hintJWT,
			sample: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
			want:   "[REDACTED:JWT]",
		},
		{
			kind:   "DB_URL_PASSWORD",
			hint:   hintDBURL,
			sample: "POSTGRES://alice:supersecret@db.internal:5432/app",
			want:   "[REDACTED:DB_PASS]",
		},
		{
			kind:   "DB_URL_PASSWORD",
			hint:   hintDBURL,
			sample: "mongodb+srv://alice:supersecret@cluster.example.net/app",
			want:   "[REDACTED:DB_PASS]",
		},
		{
			kind:   "DB_URL_PASSWORD",
			hint:   hintDBURL,
			sample: "rediss://alice:supersecret@cache.example.net:6379",
			want:   "[REDACTED:DB_PASS]",
		},
		{
			kind:   "URL_PASSWORD",
			hint:   hintURLPass,
			sample: "HTTPS://alice:supersecret@example.com/path",
			want:   "[REDACTED:URL_PASS]",
		},
		{
			kind:   "URL_PASSWORD",
			hint:   hintURLPass,
			sample: "socks5h://alice:supersecret@proxy.example.com:1080",
			want:   "[REDACTED:URL_PASS]",
		},
		{
			kind:   "URL_PASSWORD",
			hint:   hintURLPass,
			sample: "http://:a@b",
			want:   "[REDACTED:URL_PASS]",
		},
		{
			kind:   "ENV_SECRET",
			hint:   hintEnvSecret,
			sample: `MY_API_KEY="abcdefghijklmnop"`,
			want:   "[REDACTED:SECRET]",
		},
		{
			kind:   "ENV_SECRET",
			hint:   hintEnvSecret,
			sample: `{"refresh_token" : "abcdefghijklmnop"}`,
			want:   "[REDACTED:SECRET]",
		},
		{
			kind:   "ENV_SECRET",
			hint:   hintEnvSecret,
			sample: `dbpassword=abcdefghijklmnop`,
			want:   "[REDACTED:SECRET]",
		},
		{
			kind:   "ENV_SECRET",
			hint:   hintEnvSecret,
			sample: `api_Key=abcdefghijklmnop`,
			want:   "[REDACTED:SECRET]",
		},
		{
			kind:   "ENV_SECRET",
			hint:   hintEnvSecret,
			sample: `db_paſſword=abcdefghijklmnop`,
			want:   "[REDACTED:SECRET]",
		},
		{
			kind:   "URL_PASSWORD",
			hint:   hintURLPass,
			sample: `httpſ://alice:supersecret@proxy.example.com:1080`,
			want:   "[REDACTED:URL_PASS]",
		},
	}

	covered := make(map[string]bool, len(secretRules))
	for _, tc := range cases {
		covered[tc.kind] = true
		mask := scanSecretHints(tc.sample)
		if mask&tc.hint == 0 {
			t.Errorf("%s: scanSecretHints(%q) = %#x, missing bit %#x", tc.kind, tc.sample, mask, tc.hint)
		}
		out, hits := Redact(tc.sample)
		if hits < 1 || !strings.Contains(out, tc.want) {
			t.Errorf("%s: Redact(%q) = (%q, %d), want substring %q", tc.kind, tc.sample, out, hits, tc.want)
		}
	}

	for _, rule := range secretRules {
		if rule.hint == 0 {
			t.Errorf("rule %s has zero hint bit", rule.kind)
		}
		if !covered[rule.kind] {
			t.Errorf("rule %s is missing from TestScanSecretHintsCoversEveryRule", rule.kind)
		}
	}
}

func TestScanSecretHintsCleanMultiKBText(t *testing.T) {
	line := "ok  \tagy-dart/internal/filters\t0.012s user=dev key=val count=42 path=a/b/c-d_e\n"
	clean := strings.Repeat(line, 2000)

	if mask := scanSecretHints(clean); mask != 0 {
		t.Fatalf("expected zero mask on clean text, got %#x", mask)
	}
	out, hits := Redact(clean)
	if hits != 0 || out != clean {
		t.Fatalf("expected unchanged clean text and 0 hits, got hits=%d len=%d", hits, len(out))
	}

	urlOnly := strings.Repeat("GET https://example.com/docs/api/v1/items?page=1&sort=asc 200 OK\n", 500)
	if mask := scanSecretHints(urlOnly); mask != 0 {
		t.Fatalf("expected zero mask on URL-without-@ text, got %#x", mask)
	}
	out, hits = Redact(urlOnly)
	if hits != 0 || out != urlOnly {
		t.Fatalf("expected unchanged urlOnly text and 0 hits, got hits=%d", hits)
	}
}
