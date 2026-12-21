package security

import (
	"strings"
	"testing"
)

func TestScanSecretHintsCoversEveryRule(t *testing.T) {
	cases := []struct {
		kind    string
		hintBit uint32
		sample  string
		wantHit int
		wantOut string
	}{
		{
			kind:    "PRIVATE_KEY",
			hintBit: hintPrivateKey,
			sample:  "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAsecret\n-----END RSA PRIVATE KEY-----",
			wantHit: 1,
			wantOut: "[REDACTED:PRIVATE_KEY]",
		},
		{
			kind:    "ANTHROPIC_KEY",
			hintBit: hintAnthropicKey,
			sample:  "key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234",
			wantHit: 1,
			wantOut: "[REDACTED:ANTHROPIC_KEY]",
		},
		{
			kind:    "OPENAI_KEY",
			hintBit: hintOpenAIKey,
			sample:  "key=sk-proj-abcdefghijklmnopqrstuvwxyz1234",
			wantHit: 1,
			wantOut: "[REDACTED:OPENAI_KEY]",
		},
		{
			kind:    "STRIPE_KEY",
			hintBit: hintStripeKey,
			sample:  "stripe=sk_live_1234567890abcdef",
			wantHit: 1,
			wantOut: "[REDACTED:STRIPE_KEY]",
		},
		{
			kind:    "STRIPE_KEY_RK",
			hintBit: hintStripeKey,
			sample:  "stripe=rk_live_1234567890abcdef",
			wantHit: 1,
			wantOut: "[REDACTED:STRIPE_KEY]",
		},
		{
			kind:    "GITHUB_TOKEN_CLASSIC",
			hintBit: hintGitHubToken,
			sample:  "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
			wantHit: 1,
			wantOut: "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:    "GITHUB_TOKEN_PAT",
			hintBit: hintGitHubToken,
			sample:  "github_pat_1234567890abcdefghijklmnopqrstuvwxyz",
			wantHit: 1,
			wantOut: "[REDACTED:GITHUB_TOKEN]",
		},
		{
			kind:    "GOOGLE_API_KEY",
			hintBit: hintGoogleAPIKey,
			sample:  "AIzaSyA1234567890abcdefghijklmnopqrstuvwx",
			wantHit: 1,
			wantOut: "[REDACTED:GOOGLE_API_KEY]",
		},
		{
			kind:    "AWS_ACCESS_KEY_AKIA",
			hintBit: hintAWSAccessKey,
			sample:  "AKIAIOSFODNN7EXAMPLE",
			wantHit: 1,
			wantOut: "[REDACTED:AWS_ACCESS_KEY]",
		},
		{
			kind:    "AWS_ACCESS_KEY_ASIA",
			hintBit: hintAWSAccessKey,
			sample:  "ASIAIOSFODNN7EXAMPLE",
			wantHit: 1,
			wantOut: "[REDACTED:AWS_ACCESS_KEY]",
		},
		{
			kind:    "SLACK_TOKEN",
			hintBit: hintSlackToken,
			sample:  "xoxb-1234567890-abcdefghij",
			wantHit: 1,
			wantOut: "[REDACTED:SLACK_TOKEN]",
		},
		{
			kind:    "HF_TOKEN",
			hintBit: hintHFToken,
			sample:  "hf_1234567890abcdefghijklmnop",
			wantHit: 1,
			wantOut: "[REDACTED:HF_TOKEN]",
		},
		{
			kind:    "NPM_TOKEN",
			hintBit: hintNPMToken,
			sample:  "npm_1234567890abcdefghijklmnopqrstuvwxyz",
			wantHit: 1,
			wantOut: "[REDACTED:NPM_TOKEN]",
		},
		{
			kind:    "PYPI_TOKEN",
			hintBit: hintPyPIToken,
			sample:  "pypi-1234567890abcdefghijklmnopqrstuvwxyz",
			wantHit: 1,
			wantOut: "[REDACTED:PYPI_TOKEN]",
		},
		{
			kind:    "BEARER_TOKEN",
			hintBit: hintBearerToken,
			sample:  "authorization: bearer abcdefghijklmnopqrstuvwxyz123456",
			wantHit: 1,
			wantOut: "[REDACTED:BEARER_TOKEN]",
		},
		{
			kind:    "JWT",
			hintBit: hintJWT,
			sample:  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmno",
			wantHit: 1,
			wantOut: "[REDACTED:JWT]",
		},
		{
			kind:    "DB_URL_PASSWORD",
			hintBit: hintDBURLPassword,
			sample:  "postgres://alice:s3cr3tpass@db.example.com:5432/app",
			wantHit: 1,
			wantOut: "[REDACTED:DB_PASS]",
		},
		{
			kind:    "DB_URL_PASSWORD_EOF",
			hintBit: hintDBURLPassword,
			sample:  "redis://u:1234@",
			wantHit: 1,
			wantOut: "[REDACTED:DB_PASS]",
		},
		{
			kind:    "URL_PASSWORD",
			hintBit: hintURLPassword,
			sample:  "https://alice:supersecretpass@example.com/path",
			wantHit: 1,
			wantOut: "[REDACTED:URL_PASS]",
		},
		{
			kind:    "URL_PASSWORD_MIN_LEN_11",
			hintBit: hintURLPassword,
			sample:  "http://:1@a",
			wantHit: 1,
			wantOut: "[REDACTED:URL_PASS]",
		},
		{
			kind:    "ENV_SECRET_KEY",
			hintBit: hintEnvSecret,
			sample:  `MY_API_KEY="aBcDeFgHiJkL"`,
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
		{
			kind:    "ENV_SECRET_TOKEN",
			hintBit: hintEnvSecret,
			sample:  `refresh_token : 'abcdef12345678'`,
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
		{
			kind:    "ENV_SECRET_SECRET",
			hintBit: hintEnvSecret,
			sample:  `signingsecret=abcdef123456`,
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
		{
			kind:    "ENV_SECRET_PASSWORD",
			hintBit: hintEnvSecret,
			sample:  `db_password: superlongsecretvalue`,
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
		{
			kind:    "DB_URL_LONG_S",
			hintBit: hintDBURLPassword,
			sample:  "po\u017ftgre\u017f://alice:s3cr3tpass@db.example.com",
			wantHit: 1,
			wantOut: "[REDACTED:DB_PASS]",
		},
		{
			kind:    "URL_LONG_S",
			hintBit: hintURLPassword,
			sample:  "http\u017f://alice:s3cr3tpass@example.com/x",
			wantHit: 1,
			wantOut: "[REDACTED:URL_PASS]",
		},
		{
			kind:    "ENV_SECRET_KELVIN_LONG_S",
			hintBit: hintEnvSecret,
			sample:  "api_\u212aey=aBcDeFgHiJkL",
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
		{
			kind:    "ENV_SECRET_LONG_S",
			hintBit: hintEnvSecret,
			sample:  "\u017fecret_key=aBcDeFgHiJkL",
			wantHit: 1,
			wantOut: "[REDACTED:SECRET]",
		},
	}

	var covered uint32
	for _, tc := range cases {
		t.Run(tc.kind, func(t *testing.T) {
			mask := scanSecretHints(tc.sample)
			if mask&tc.hintBit == 0 {
				t.Fatalf("scanSecretHints(%q) = %#x, missing bit %#x", tc.sample, mask, tc.hintBit)
			}
			covered |= tc.hintBit
			out, hits := Redact(tc.sample)
			if hits != tc.wantHit {
				t.Fatalf("Redact(%q) hits = %d, want %d (out=%q)", tc.sample, hits, tc.wantHit, out)
			}
			if !strings.Contains(out, tc.wantOut) {
				t.Fatalf("Redact(%q) = %q, want substring %q", tc.sample, out, tc.wantOut)
			}
		})
	}

	for _, rule := range secretRules {
		if covered&rule.hintBit == 0 {
			t.Errorf("rule %s bit %#x was not exercised by TestScanSecretHintsCoversEveryRule", rule.kind, rule.hintBit)
		}
		if rule.hintBit == 0 {
			t.Errorf("rule %s has zero hintBit", rule.kind)
		}
	}
}

func TestRedactFastPathCleanText(t *testing.T) {
	clean := []string{
		"",
		"short",
		"http://:1@",
		"plain build output line 1\nplain build output line 2\n",
		"task-runner disk-usage mask-input risk-free",
		"https://example.com/docs/path?a=1&b=2",
		"https://example.com:8443/api/v1/health",
		"foo=bar baz=12345678901234567890",
		"api_key=short123456",
		"2026-12-21T00:00:00Z INFO status: ok latency=42ms",
		strings.Repeat("ok package example/foo/bar 0.012s https://example.com:443/status\n", 1000),
	}

	for _, s := range clean {
		if mask := scanSecretHints(s); mask != 0 {
			t.Errorf("expected zero hint mask for clean text (%d bytes), got %#x for prefix %.80q", len(s), mask, s)
		}
		out, hits := Redact(s)
		if hits != 0 || out != s {
			t.Errorf("expected unmodified zero-hit result for %.80q, got hits=%d out=%.80q", s, hits, out)
		}
	}
}

func TestScanSecretHintsMatchesUnfilteredOracle(t *testing.T) {
	samples := []string{
		"Bearer abcdefghijklmnopqrstuvwxyz123456",
		"AUTHORIZATION\t:\nBEARER\tABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
		"mongodb+srv://user:pass1234@cluster0.example.net/db",
		"amqps://u:p@ssw0rd@broker.example.com:5671",
		"socks5h://u:secret@proxy.example.com/x",
		"socks://user:SuperSecret123@127.0.0.1:1080",
		"SOCKS://user:SuperSecret123@127.0.0.1:1080",
		"x\u017focks://user:SuperSecret123@127.0.0.1:1080",
		"x\u017focks5://user:secretpass@127.0.0.1:1080",
		"proxy_\u017focks5://user:secretpass@host",
		"1\u017focks4://user:secretpass@host",
		"\u017focks5://user:secretpass@host",
		" \u017focks5://user:secretpass@host",
		`{"client_secret": "1234567890abcdef", "ok": true}`,
		`prefix_accesskey="1234567890abcdef"`,
		`AUTHTOKEN=1234567890abcdef`,
		"-----BEGIN EC PRIVATE KEY-----\nbody\n-----END EC PRIVATE KEY-----",
		"Authorization: Bearer your_token_here_1234567890",
		"api_key=process.env.MY_API_KEY_VALUE",
	}
	for _, s := range samples {
		mask := scanSecretHints(s)
		out, hits := Redact(s)
		var oracleHits int
		oracleOut := s
		for _, rule := range secretRules {
			matches := rule.re.FindAllStringSubmatchIndex(oracleOut, -1)
			if len(matches) == 0 {
				continue
			}
			if mask&rule.hintBit == 0 {
				t.Fatalf("rule %s matched %q but hintBit %#x missing from mask %#x", rule.kind, s, rule.hintBit, mask)
			}
			var b strings.Builder
			b.Grow(len(oracleOut))
			last := 0
			for _, idx := range matches {
				b.WriteString(oracleOut[last:idx[0]])
				full := oracleOut[idx[0]:idx[1]]
				sub := make([]string, len(idx)/2)
				for i := 0; i < len(idx)/2; i++ {
					if idx[2*i] >= 0 {
						sub[i] = oracleOut[idx[2*i]:idx[2*i+1]]
					}
				}
				rep := rule.replace(full, sub)
				if rep != full {
					oracleHits++
				}
				b.WriteString(rep)
				last = idx[1]
			}
			b.WriteString(oracleOut[last:])
			oracleOut = b.String()
		}
		if out != oracleOut || hits != oracleHits {
			t.Fatalf("Redact mismatch for %q:\ngot  hits=%d out=%q\nwant hits=%d out=%q", s, hits, out, oracleHits, oracleOut)
		}
	}
}
