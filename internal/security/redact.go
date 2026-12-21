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
	hintAnthropic
	hintOpenAI
	hintStripe
	hintGitHub
	hintGoogleAPI
	hintAWS
	hintSlack
	hintHF
	hintNPM
	hintPyPI
	hintBearer
	hintJWT
	hintDBURL
	hintURLPass
	hintEnvSecret
)

var (
	placeholderValueRE = lazyre.New(`(?i)^(?:your[_-]|example|changeme|placeholder|dummy|fake[_-]|mock[_-]|sample[_-]|redacted|\[redacted|\$\{|\{\{|<[^>]+>|\*{4,}|x{6,}|0{8,}|123456)`)
	codeExprValueRE    = lazyre.New(`(?i)^(?:process\.env\.|os\.environ|env\.|config\.|opts\.|options\.|args\.|this\.)`)
	isHintAnchor       = [256]bool{
		'-': true,
		'_': true,
		'z': true,
		'K': true,
		'S': true,
		'J': true,
		':': true,
		'=': true,
		'@': true,
	}
	dbURLSchemes = []string{
		"postgres",
		"postgresql",
		"mysql",
		"mongodb",
		"mongodb+srv",
		"redis",
		"rediss",
		"amqp",
		"amqps",
	}
	urlSchemes = []string{
		"http",
		"https",
		"socks",
		"socks4",
		"socks4a",
		"socks5",
		"socks5h",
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
		hint:    hintAnthropic,
		re:      lazyre.New(`\bsk-ant-[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:ANTHROPIC_KEY]" },
	},
	{
		kind:    "OPENAI_KEY",
		hint:    hintOpenAI,
		re:      lazyre.New(`\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:OPENAI_KEY]" },
	},
	{
		kind:    "STRIPE_KEY",
		hint:    hintStripe,
		re:      lazyre.New(`\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b`),
		replace: func(string, []string) string { return "[REDACTED:STRIPE_KEY]" },
	},
	{
		kind:    "GITHUB_TOKEN",
		hint:    hintGitHub,
		re:      lazyre.New(`\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b`),
		replace: func(string, []string) string { return "[REDACTED:GITHUB_TOKEN]" },
	},
	{
		kind:    "GOOGLE_API_KEY",
		hint:    hintGoogleAPI,
		re:      lazyre.New(`\bAIza[0-9A-Za-z_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:GOOGLE_API_KEY]" },
	},
	{
		kind:    "AWS_ACCESS_KEY",
		hint:    hintAWS,
		re:      lazyre.New(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`),
		replace: func(string, []string) string { return "[REDACTED:AWS_ACCESS_KEY]" },
	},
	{
		kind:    "SLACK_TOKEN",
		hint:    hintSlack,
		re:      lazyre.New(`\bxox[baprs]-[0-9A-Za-z-]{10,}\b`),
		replace: func(string, []string) string { return "[REDACTED:SLACK_TOKEN]" },
	},
	{
		kind:    "HF_TOKEN",
		hint:    hintHF,
		re:      lazyre.New(`\bhf_[A-Za-z0-9]{25,}\b`),
		replace: func(string, []string) string { return "[REDACTED:HF_TOKEN]" },
	},
	{
		kind:    "NPM_TOKEN",
		hint:    hintNPM,
		re:      lazyre.New(`\bnpm_[A-Za-z0-9]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:NPM_TOKEN]" },
	},
	{
		kind:    "PYPI_TOKEN",
		hint:    hintPyPI,
		re:      lazyre.New(`\bpypi-[A-Za-z0-9_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:PYPI_TOKEN]" },
	},
	{
		kind: "BEARER_TOKEN",
		hint: hintBearer,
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
		hint: hintDBURL,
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
		hint: hintURLPass,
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

func scanSecretHints(s string) uint32 {
	n := len(s)
	var mask uint32
	var hasDBScheme, hasURLScheme bool
	for i := 0; i < n; i++ {
		c := s[i]
		if !isHintAnchor[c] {
			continue
		}
		switch c {
		case '-':
			if mask&hintPrivateKey == 0 && i+11 <= n && s[i:i+11] == "-----BEGIN " {
				mask |= hintPrivateKey
			}
			if i >= 2 && s[i-1] == 'k' && s[i-2] == 's' {
				mask |= hintOpenAI
				if mask&hintAnthropic == 0 && i+5 <= n && s[i+1:i+5] == "ant-" {
					mask |= hintAnthropic
				}
			}
			if mask&hintPyPI == 0 && i >= 4 && s[i-4:i] == "pypi" {
				mask |= hintPyPI
			}
			if mask&hintSlack == 0 && i >= 4 && s[i-4] == 'x' && s[i-3] == 'o' && s[i-2] == 'x' && isSlackType(s[i-1]) {
				mask |= hintSlack
			}
		case '_':
			if mask&hintStripe == 0 && i >= 2 && s[i-1] == 'k' && (s[i-2] == 's' || s[i-2] == 'r') && i+6 <= n && s[i+1:i+6] == "live_" {
				mask |= hintStripe
			}
			if mask&hintGitHub == 0 {
				if i >= 3 && s[i-3] == 'g' && s[i-2] == 'h' && isGitHubType(s[i-1]) {
					mask |= hintGitHub
				} else if i >= 10 && s[i-10:i] == "github_pat" {
					mask |= hintGitHub
				}
			}
			if mask&hintHF == 0 && i >= 2 && s[i-2] == 'h' && s[i-1] == 'f' {
				mask |= hintHF
			}
			if mask&hintNPM == 0 && i >= 3 && s[i-3:i] == "npm" {
				mask |= hintNPM
			}
		case 'z':
			if mask&hintGoogleAPI == 0 && i >= 2 && s[i-2] == 'A' && s[i-1] == 'I' && i+1 < n && s[i+1] == 'a' {
				mask |= hintGoogleAPI
			}
		case 'K', 'S':
			if mask&hintAWS == 0 && i >= 1 && s[i-1] == 'A' && i+2 < n && s[i+1] == 'I' && s[i+2] == 'A' {
				mask |= hintAWS
			}
		case 'J':
			if mask&hintJWT == 0 && i >= 3 && s[i-3] == '.' && s[i-2] == 'e' && s[i-1] == 'y' {
				mask |= hintJWT
			}
		case ':':
			if (!hasDBScheme || !hasURLScheme) && i+2 < n && s[i+1] == '/' && s[i+2] == '/' {
				if !hasDBScheme && hasSchemeFoldBack(s, i, dbURLSchemes) {
					hasDBScheme = true
				}
				if !hasURLScheme && hasSchemeFoldBack(s, i, urlSchemes) {
					hasURLScheme = true
				}
			}
			if mask&hintBearer == 0 && hasBearerHeaderAt(s, i) {
				mask |= hintBearer
			}
			if mask&hintEnvSecret == 0 && hasEnvSecretStem(s, i) {
				mask |= hintEnvSecret
			}
		case '=':
			if mask&hintEnvSecret == 0 && hasEnvSecretStem(s, i) {
				mask |= hintEnvSecret
			}
		case '@':
			if hasDBScheme {
				mask |= hintDBURL
			}
			if hasURLScheme {
				mask |= hintURLPass
			}
		}
	}
	return mask
}

func isSlackType(c byte) bool {
	return c == 'b' || c == 'a' || c == 'p' || c == 'r' || c == 's'
}

func isGitHubType(c byte) bool {
	return c == 'p' || c == 'o' || c == 'u' || c == 's' || c == 'r'
}

func isRE2Space(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f'
}

func skipWSBack(s string, idx int) int {
	for idx > 0 && isRE2Space(s[idx-1]) {
		idx--
	}
	return idx
}

func skipWSFwd(s string, idx int) int {
	for idx < len(s) && isRE2Space(s[idx]) {
		idx++
	}
	return idx
}

func matchFoldBack(s string, end int, target string) int {
	pos := end
	for i := len(target) - 1; i >= 0; i-- {
		if pos <= 0 {
			return -1
		}
		tb := target[i]
		c := s[pos-1]
		if c < 128 {
			if c >= 'A' && c <= 'Z' {
				c += 'a' - 'A'
			}
			if c != tb {
				return -1
			}
			pos--
			continue
		}
		if tb == 's' && pos >= 2 && s[pos-2] == 0xC5 && c == 0xBF {
			pos -= 2
			continue
		}
		if tb == 'k' && pos >= 3 && s[pos-3] == 0xE2 && s[pos-2] == 0x84 && c == 0xAA {
			pos -= 3
			continue
		}
		return -1
	}
	return pos
}

func matchFoldASCIIFwd(s string, start int, target string) bool {
	if start+len(target) > len(s) {
		return false
	}
	for i := 0; i < len(target); i++ {
		c := s[start+i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		if c != target[i] {
			return false
		}
	}
	return true
}

func hasSchemeFoldBack(s string, colonIdx int, schemes []string) bool {
	for _, sc := range schemes {
		if matchFoldBack(s, colonIdx, sc) >= 0 {
			return true
		}
	}
	return false
}

func hasBearerHeaderAt(s string, colonIdx int) bool {
	j := skipWSBack(s, colonIdx)
	if matchFoldBack(s, j, "authorization") < 0 {
		return false
	}
	k := skipWSFwd(s, colonIdx+1)
	return matchFoldASCIIFwd(s, k, "bearer") && k+6 < len(s) && isRE2Space(s[k+6])
}

func hasEnvSecretStem(s string, sepIdx int) bool {
	j := skipWSBack(s, sepIdx)
	if j > 0 && (s[j-1] == '"' || s[j-1] == '\'') {
		j--
	}
	if j < 6 {
		return false
	}
	last := s[j-1]
	if last >= 'A' && last <= 'Z' {
		last += 'a' - 'A'
	}
	switch last {
	case 'y':
		p := matchFoldBack(s, j, "key")
		if p < 0 {
			return false
		}
		if p > 0 && s[p-1] == '_' {
			p--
		}
		return matchFoldBack(s, p, "api") >= 0 ||
			matchFoldBack(s, p, "secret") >= 0 ||
			matchFoldBack(s, p, "access") >= 0 ||
			matchFoldBack(s, p, "private") >= 0
	case 'n':
		p := matchFoldBack(s, j, "token")
		if p < 0 {
			return false
		}
		if p > 0 && s[p-1] == '_' {
			p--
		}
		return matchFoldBack(s, p, "auth") >= 0 ||
			matchFoldBack(s, p, "access") >= 0 ||
			matchFoldBack(s, p, "refresh") >= 0
	case 't':
		p := matchFoldBack(s, j, "secret")
		if p < 0 {
			return false
		}
		if p > 0 && s[p-1] == '_' {
			p--
		}
		return matchFoldBack(s, p, "client") >= 0 ||
			matchFoldBack(s, p, "api") >= 0 ||
			matchFoldBack(s, p, "signing") >= 0
	case 'd':
		p := matchFoldBack(s, j, "password")
		if p < 0 {
			return false
		}
		if p > 0 && s[p-1] == '_' {
			p--
		}
		return matchFoldBack(s, p, "db") >= 0
	default:
		return false
	}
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
		if mask&rule.hint == 0 {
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
