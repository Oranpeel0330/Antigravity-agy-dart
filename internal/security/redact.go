package security

import (
	"strings"

	"agy-dart/internal/lazyre"
)

type secretRule struct {
	kind    string
	hint    uint32
	re      *lazyre.Regexp
	replace func(match string, sub []string) string
}

const (
	hintPrivateKey uint32 = 1 << iota
	hintAnthropicKey
	hintOpenAIKey
	hintStripeKey
	hintGitHubToken
	hintGoogleAPIKey
	hintAWSAccessKey
	hintSlackToken
	hintHFToken
	hintNPMToken
	hintPyPIToken
	hintBearerToken
	hintJWT
	hintDBURLPassword
	hintURLPassword
	hintEnvSecret
	hintAt
)

var (
	placeholderValueRE = lazyre.New(`(?i)^(?:your[_-]|example|changeme|placeholder|dummy|fake[_-]|mock[_-]|sample[_-]|redacted|\[redacted|\$\{|\{\{|<[^>]+>|\*{4,}|x{6,}|0{8,}|123456)`)
	codeExprValueRE    = lazyre.New(`(?i)^(?:process\.env\.|os\.environ|env\.|config\.|opts\.|options\.|args\.|this\.)`)
	hintTrigger        = [256]bool{
		'-': true,
		'_': true,
		':': true,
		'=': true,
		'@': true,
		'z': true,
		'I': true,
		'J': true,
	}
)

var secretRules = []secretRule{
	{
		kind: "PRIVATE_KEY",
		hint: hintPrivateKey,
		re:   lazyre.New(`-----BEGIN (?:[A-Z0-9 ]{1,32} )?PRIVATE KEY(?: BLOCK)?-----[\s\S]+?-----END (?:[A-Z0-9 ]{1,32} )?PRIVATE KEY(?: BLOCK)?-----`),
		replace: func(match string, _ []string) string {
			if len(match) > 16512 {
				return match
			}
			return "[REDACTED:PRIVATE_KEY]"
		},
	},
	{
		kind:    "ANTHROPIC_KEY",
		hint:    hintAnthropicKey,
		re:      lazyre.New(`\bsk-ant-[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:ANTHROPIC_KEY]" },
	},
	{
		kind:    "OPENAI_KEY",
		hint:    hintOpenAIKey,
		re:      lazyre.New(`\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:OPENAI_KEY]" },
	},
	{
		kind:    "STRIPE_KEY",
		hint:    hintStripeKey,
		re:      lazyre.New(`\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b`),
		replace: func(string, []string) string { return "[REDACTED:STRIPE_KEY]" },
	},
	{
		kind:    "GITHUB_TOKEN",
		hint:    hintGitHubToken,
		re:      lazyre.New(`\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b`),
		replace: func(string, []string) string { return "[REDACTED:GITHUB_TOKEN]" },
	},
	{
		kind:    "GOOGLE_API_KEY",
		hint:    hintGoogleAPIKey,
		re:      lazyre.New(`\bAIza[0-9A-Za-z_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:GOOGLE_API_KEY]" },
	},
	{
		kind:    "AWS_ACCESS_KEY",
		hint:    hintAWSAccessKey,
		re:      lazyre.New(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`),
		replace: func(string, []string) string { return "[REDACTED:AWS_ACCESS_KEY]" },
	},
	{
		kind:    "SLACK_TOKEN",
		hint:    hintSlackToken,
		re:      lazyre.New(`\bxox[baprs]-[0-9A-Za-z-]{10,}\b`),
		replace: func(string, []string) string { return "[REDACTED:SLACK_TOKEN]" },
	},
	{
		kind:    "HF_TOKEN",
		hint:    hintHFToken,
		re:      lazyre.New(`\bhf_[A-Za-z0-9]{25,}\b`),
		replace: func(string, []string) string { return "[REDACTED:HF_TOKEN]" },
	},
	{
		kind:    "NPM_TOKEN",
		hint:    hintNPMToken,
		re:      lazyre.New(`\bnpm_[A-Za-z0-9]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:NPM_TOKEN]" },
	},
	{
		kind:    "PYPI_TOKEN",
		hint:    hintPyPIToken,
		re:      lazyre.New(`\bpypi-[A-Za-z0-9_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:PYPI_TOKEN]" },
	},
	{
		kind: "BEARER_TOKEN",
		hint: hintBearerToken,
		re:   lazyre.New(`(?i)(\bAuthorization\s*:\s*Bearer\s+)([A-Za-z0-9._~+/-]{20,}=*)`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:BEARER_TOKEN]"
		},
	},
	{
		kind:    "JWT",
		hint:    hintJWT,
		re:      lazyre.New(`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b`),
		replace: func(string, []string) string { return "[REDACTED:JWT]" },
	},
	{
		kind: "DB_URL_PASSWORD",
		hint: hintDBURLPassword | hintAt,
		re:   lazyre.New(`(?i)(\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^:\s/@]{1,64}:)([^@\s/]{4,})(@)`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:DB_PASS]" + sub[3]
		},
	},
	{
		kind: "URL_PASSWORD",
		hint: hintURLPassword | hintAt,
		re:   lazyre.New(`(?i)(\b(?:https?|socks(?:4a?|5h?)?):\/\/[^:\s/@"'\x60]{0,64}:)([^@\s/"'\x60]+)(@[^\s/"'\x60,;)\]])`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:URL_PASS]" + sub[3]
		},
	},
	{
		kind: "ENV_SECRET",
		hint: hintEnvSecret,
		re:   lazyre.New(`(?im)((?:^|[\s,{])["']?(?:[A-Za-z][A-Za-z0-9_]{0,40}_)?(?:api_?key|secret_?key|access_?key|auth_?token|private_?key|client_?secret|db_?password|api_?secret|signing_?secret|access_?token|refresh_?token)["']?\s*[:=]\s*["']?)([^\s"',;}\r\n]{12,})(["']?)`),
		replace: func(match string, sub []string) string {
			val := sub[2]
			if placeholderValueRE.MatchString(val) ||
				codeExprValueRE.MatchString(val) ||
				strings.ContainsAny(val, "()") ||
				strings.HasPrefix(val, "[REDACTED:") {
				return match
			}
			return sub[1] + "[REDACTED:SECRET]" + sub[3]
		},
	},
}

func lowerASCII(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

func isRE2Space(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\r' || b == '\f' || b == '\v'
}

func eqFoldASCII(s, lowerLit string) bool {
	if len(s) != len(lowerLit) {
		return false
	}
	for i := 0; i < len(lowerLit); i++ {
		if lowerASCII(s[i]) != lowerLit[i] {
			return false
		}
	}
	return true
}

func matchFoldBackRE2(s string, end int, lowerLit string) (int, bool) {
	j := end
	for k := len(lowerLit) - 1; k >= 0; k-- {
		if j <= 0 {
			return 0, false
		}
		c := lowerLit[k]
		if lowerASCII(s[j-1]) == c {
			j--
			continue
		}
		if c == 's' && j >= 2 && s[j-2] == 0xc5 && s[j-1] == 0xbf {
			j -= 2
			continue
		}
		if c == 'k' && j >= 3 && s[j-3] == 0xe2 && s[j-2] == 0x84 && s[j-1] == 0xaa {
			j -= 3
			continue
		}
		return 0, false
	}
	return j, true
}

func matchAnyFoldBackRE2(s string, end int, lowerLits ...string) bool {
	for _, lit := range lowerLits {
		if _, ok := matchFoldBackRE2(s, end, lit); ok {
			return true
		}
	}
	return false
}

func matchDBScheme(s string, end int) bool {
	return matchAnyFoldBackRE2(s, end,
		"postgres",
		"postgresql",
		"mysql",
		"mongodb",
		"mongodb+srv",
		"redis",
		"rediss",
		"amqp",
		"amqps",
	)
}

func matchURLScheme(s string, end int) bool {
	return matchAnyFoldBackRE2(s, end,
		"http",
		"https",
		"socks",
		"socks4",
		"socks4a",
		"socks5",
		"socks5h",
	)
}

func matchBearerHeader(s string, colon int) bool {
	j := colon + 1
	for j < len(s) && isRE2Space(s[j]) {
		j++
	}
	if j+6 >= len(s) || !eqFoldASCII(s[j:j+6], "bearer") || !isRE2Space(s[j+6]) {
		return false
	}
	p := colon
	for p > 0 && isRE2Space(s[p-1]) {
		p--
	}
	return p >= 13 && eqFoldASCII(s[p-13:p], "authorization")
}

func matchEnvSecretBeforeAssign(s string, assign int) bool {
	p := assign
	for p > 0 && isRE2Space(s[p-1]) {
		p--
	}
	if p > 0 && (s[p-1] == '"' || s[p-1] == '\'') {
		p--
	}
	if p == 0 {
		return false
	}
	switch lowerASCII(s[p-1]) {
	case 'y':
		start, ok := matchFoldBackRE2(s, p, "key")
		if !ok {
			return false
		}
		if start > 0 && s[start-1] == '_' {
			start--
		}
		return matchAnyFoldBackRE2(s, start, "api", "secret", "access", "private")
	case 'n':
		start, ok := matchFoldBackRE2(s, p, "token")
		if !ok {
			return false
		}
		if start > 0 && s[start-1] == '_' {
			start--
		}
		return matchAnyFoldBackRE2(s, start, "auth", "access", "refresh")
	case 't':
		start, ok := matchFoldBackRE2(s, p, "secret")
		if !ok {
			return false
		}
		if start > 0 && s[start-1] == '_' {
			start--
		}
		return matchAnyFoldBackRE2(s, start, "client", "api", "signing")
	case 'd':
		start, ok := matchFoldBackRE2(s, p, "password")
		if !ok {
			return false
		}
		if start > 0 && s[start-1] == '_' {
			start--
		}
		_, ok = matchFoldBackRE2(s, start, "db")
		return ok
	default:
		return false
	}
}

func scanSecretHints(s string) uint32 {
	var mask uint32
	n := len(s)
	for i := 0; i < n; i++ {
		c := s[i]
		if !hintTrigger[c] {
			continue
		}
		switch c {
		case '-':
			if i+11 <= n && s[i:i+11] == "-----BEGIN " {
				mask |= hintPrivateKey
			}
			if i >= 2 && s[i-2] == 's' && s[i-1] == 'k' {
				mask |= hintOpenAIKey
				if i+5 <= n && s[i+1:i+5] == "ant-" {
					mask |= hintAnthropicKey
				}
			}
			if i >= 4 && s[i-4] == 'x' && s[i-3] == 'o' && s[i-2] == 'x' {
				switch s[i-1] {
				case 'b', 'a', 'p', 'r', 's':
					mask |= hintSlackToken
				}
			}
			if i >= 4 && s[i-4:i] == "pypi" {
				mask |= hintPyPIToken
			}
		case '_':
			if i >= 2 && s[i-1] == 'k' && (s[i-2] == 's' || s[i-2] == 'r') && i+6 <= n && s[i+1:i+6] == "live_" {
				mask |= hintStripeKey
			}
			if i >= 3 && s[i-3] == 'g' && s[i-2] == 'h' {
				switch s[i-1] {
				case 'p', 'o', 'u', 's', 'r':
					mask |= hintGitHubToken
				}
			}
			if i >= 6 && i+5 <= n && s[i-6:i] == "github" && s[i+1:i+5] == "pat_" {
				mask |= hintGitHubToken
			}
			if i >= 2 && s[i-2] == 'h' && s[i-1] == 'f' {
				mask |= hintHFToken
			}
			if i >= 3 && s[i-3:i] == "npm" {
				mask |= hintNPMToken
			}
		case 'z':
			if i >= 2 && i+1 < n && s[i-2] == 'A' && s[i-1] == 'I' && s[i+1] == 'a' {
				mask |= hintGoogleAPIKey
			}
		case 'I':
			if i >= 2 && i+1 < n && s[i-2] == 'A' && (s[i-1] == 'K' || s[i-1] == 'S') && s[i+1] == 'A' {
				mask |= hintAWSAccessKey
			}
		case 'J':
			if i >= 2 && s[i-2] == 'e' && s[i-1] == 'y' {
				mask |= hintJWT
			}
		case '@':
			mask |= hintAt
		case ':':
			if i+2 < n && s[i+1] == '/' && s[i+2] == '/' {
				if matchDBScheme(s, i) {
					mask |= hintDBURLPassword
				}
				if matchURLScheme(s, i) {
					mask |= hintURLPassword
				}
			}
			if matchBearerHeader(s, i) {
				mask |= hintBearerToken
			}
			if matchEnvSecretBeforeAssign(s, i) {
				mask |= hintEnvSecret
			}
		case '=':
			if matchEnvSecretBeforeAssign(s, i) {
				mask |= hintEnvSecret
			}
		}
	}
	return mask
}

func Redact(s string) (out string, hits int) {
	if len(s) < 11 {
		return s, 0
	}
	mask := scanSecretHints(s)
	if mask == 0 {
		return s, 0
	}
	out = s
	for _, rule := range secretRules {
		if mask&rule.hint != rule.hint {
			continue
		}
		matches := rule.re.FindAllStringSubmatchIndex(out, -1)
		if len(matches) == 0 {
			continue
		}
		var b strings.Builder
		b.Grow(len(out))
		last := 0
		for _, idx := range matches {
			b.WriteString(out[last:idx[0]])
			full := out[idx[0]:idx[1]]
			sub := make([]string, len(idx)/2)
			for i := 0; i < len(idx)/2; i++ {
				if idx[2*i] >= 0 {
					sub[i] = out[idx[2*i]:idx[2*i+1]]
				}
			}
			rep := rule.replace(full, sub)
			if rep != full {
				hits++
			}
			b.WriteString(rep)
			last = idx[1]
		}
		b.WriteString(out[last:])
		out = b.String()
	}
	return out, hits
}
