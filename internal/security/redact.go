package security

import (
	"strings"

	"agy-dart/internal/lazyre"
)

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

	allSecretHints uint32 = (1 << 16) - 1
)

type secretRule struct {
	kind    string
	hintBit uint32
	re      *lazyre.Regexp
	replace func(match string, sub []string) string
}

var (
	placeholderValueRE = lazyre.New(`(?i)^(?:your[_-]|example|changeme|placeholder|dummy|fake[_-]|mock[_-]|sample[_-]|redacted|\[redacted|\$\{|\{\{|<[^>]+>|\*{4,}|x{6,}|0{8,}|123456)`)
	codeExprValueRE    = lazyre.New(`(?i)^(?:process\.env\.|os\.environ|env\.|config\.|opts\.|options\.|args\.|this\.)`)
	urlSchemes         = []string{
		"http", "https",
		"socks", "socks4", "socks4a", "socks5", "socks5h",
	}
	dbURLSchemes = []string{
		"postgres", "postgresql",
		"mysql",
		"mongodb", "mongodb+srv",
		"redis", "rediss",
		"amqp", "amqps",
	}
	envKeyPrefixes    = []string{"api", "secret", "access", "private"}
	envTokenPrefixes  = []string{"auth", "access", "refresh"}
	envSecretPrefixes = []string{"client", "api", "signing"}
	envPassPrefixes   = []string{"db"}
)

var secretRules = []secretRule{
	{
		kind:    "PRIVATE_KEY",
		hintBit: hintPrivateKey,
		re:      lazyre.New(`-----BEGIN (?:[A-Z0-9 ]{1,32} )?PRIVATE KEY(?: BLOCK)?-----[\s\S]+?-----END (?:[A-Z0-9 ]{1,32} )?PRIVATE KEY(?: BLOCK)?-----`),
		replace: func(match string, _ []string) string {
			if len(match) > 16512 {
				return match
			}
			return "[REDACTED:PRIVATE_KEY]"
		},
	},
	{
		kind:    "ANTHROPIC_KEY",
		hintBit: hintAnthropicKey,
		re:      lazyre.New(`\bsk-ant-[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:ANTHROPIC_KEY]" },
	},
	{
		kind:    "OPENAI_KEY",
		hintBit: hintOpenAIKey,
		re:      lazyre.New(`\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b`),
		replace: func(string, []string) string { return "[REDACTED:OPENAI_KEY]" },
	},
	{
		kind:    "STRIPE_KEY",
		hintBit: hintStripeKey,
		re:      lazyre.New(`\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b`),
		replace: func(string, []string) string { return "[REDACTED:STRIPE_KEY]" },
	},
	{
		kind:    "GITHUB_TOKEN",
		hintBit: hintGitHubToken,
		re:      lazyre.New(`\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b`),
		replace: func(string, []string) string { return "[REDACTED:GITHUB_TOKEN]" },
	},
	{
		kind:    "GOOGLE_API_KEY",
		hintBit: hintGoogleAPIKey,
		re:      lazyre.New(`\bAIza[0-9A-Za-z_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:GOOGLE_API_KEY]" },
	},
	{
		kind:    "AWS_ACCESS_KEY",
		hintBit: hintAWSAccessKey,
		re:      lazyre.New(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`),
		replace: func(string, []string) string { return "[REDACTED:AWS_ACCESS_KEY]" },
	},
	{
		kind:    "SLACK_TOKEN",
		hintBit: hintSlackToken,
		re:      lazyre.New(`\bxox[baprs]-[0-9A-Za-z-]{10,}\b`),
		replace: func(string, []string) string { return "[REDACTED:SLACK_TOKEN]" },
	},
	{
		kind:    "HF_TOKEN",
		hintBit: hintHFToken,
		re:      lazyre.New(`\bhf_[A-Za-z0-9]{25,}\b`),
		replace: func(string, []string) string { return "[REDACTED:HF_TOKEN]" },
	},
	{
		kind:    "NPM_TOKEN",
		hintBit: hintNPMToken,
		re:      lazyre.New(`\bnpm_[A-Za-z0-9]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:NPM_TOKEN]" },
	},
	{
		kind:    "PYPI_TOKEN",
		hintBit: hintPyPIToken,
		re:      lazyre.New(`\bpypi-[A-Za-z0-9_-]{30,}\b`),
		replace: func(string, []string) string { return "[REDACTED:PYPI_TOKEN]" },
	},
	{
		kind:    "BEARER_TOKEN",
		hintBit: hintBearerToken,
		re:      lazyre.New(`(?i)(\bAuthorization\s*:\s*Bearer\s+)([A-Za-z0-9._~+/-]{20,}=*)`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:BEARER_TOKEN]"
		},
	},
	{
		kind:    "JWT",
		hintBit: hintJWT,
		re:      lazyre.New(`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b`),
		replace: func(string, []string) string { return "[REDACTED:JWT]" },
	},
	{
		kind:    "DB_URL_PASSWORD",
		hintBit: hintDBURLPassword,
		re:      lazyre.New(`(?i)(\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^:\s/@]{1,64}:)([^@\s/]{4,})(@)`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:DB_PASS]" + sub[3]
		},
	},
	{
		kind:    "URL_PASSWORD",
		hintBit: hintURLPassword,
		re:      lazyre.New(`(?i)(\b(?:https?|socks(?:4a?|5h?)?):\/\/[^:\s/@"'\x60]{0,64}:)([^@\s/"'\x60]+)(@[^\s/"'\x60,;)\]])`),
		replace: func(match string, sub []string) string {
			if placeholderValueRE.MatchString(sub[2]) {
				return match
			}
			return sub[1] + "[REDACTED:URL_PASS]" + sub[3]
		},
	},
	{
		kind:    "ENV_SECRET",
		hintBit: hintEnvSecret,
		re:      lazyre.New(`(?im)((?:^|[\s,{])["']?(?:[A-Za-z][A-Za-z0-9_]{0,40}_)?(?:api_?key|secret_?key|access_?key|auth_?token|private_?key|client_?secret|db_?password|api_?secret|signing_?secret|access_?token|refresh_?token)["']?\s*[:=]\s*["']?)([^\s"',;}\r\n]{12,})(["']?)`),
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

func isWordByte(b byte) bool {
	return ('0' <= b && b <= '9') || ('A' <= b && b <= 'Z') || ('a' <= b && b <= 'z') || b == '_'
}

func wordStart(s string, i int) bool {
	return i == 0 || !isWordByte(s[i-1])
}

func wordBoundaryAt(s string, i int) bool {
	prevWord := i > 0 && isWordByte(s[i-1])
	currWord := i < len(s) && isWordByte(s[i])
	return prevWord != currWord
}

func isRE2Space(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\f' || b == '\r'
}

func hasPrefixAt(s string, i int, p string) bool {
	return i+len(p) <= len(s) && s[i:i+len(p)] == p
}

func asciiLower(b byte) byte {
	if 'A' <= b && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

func hasPrefixFoldASCIIAt(s string, i int, p string) bool {
	if i+len(p) > len(s) {
		return false
	}
	for j := 0; j < len(p); j++ {
		if asciiLower(s[i+j]) != p[j] {
			return false
		}
	}
	return true
}

func matchSuffixFoldRE2(s string, end int, lit string) int {
	p := end
	for j := len(lit) - 1; j >= 0; j-- {
		want := lit[j]
		if p == 0 {
			return -1
		}
		if asciiLower(s[p-1]) == want {
			p--
			continue
		}
		if want == 's' && p >= 2 && s[p-2] == 0xC5 && s[p-1] == 0xBF {
			p -= 2
			continue
		}
		if want == 'k' && p >= 3 && s[p-3] == 0xE2 && s[p-2] == 0x84 && s[p-1] == 0xAA {
			p -= 3
			continue
		}
		return -1
	}
	return p
}

func hasSchemeBefore(s string, colonIdx int, schemes []string) bool {
	for _, sc := range schemes {
		if start := matchSuffixFoldRE2(s, colonIdx, sc); start >= 0 && wordBoundaryAt(s, start) {
			return true
		}
	}
	return false
}

func urlPasswordHints(s string, colonIdx int) uint32 {
	n := len(s)
	j := colonIdx + 3
	for j < n {
		c := s[j]
		if c == ':' || c == '/' || c == '@' || isRE2Space(c) {
			break
		}
		j++
	}
	if j >= n || s[j] != ':' {
		return 0
	}
	k := j + 1
	for k < n {
		c := s[k]
		if c == '@' || c == '/' || isRE2Space(c) {
			break
		}
		k++
	}
	if k >= n || s[k] != '@' {
		return 0
	}
	passLen := k - (j + 1)
	if passLen < 1 {
		return 0
	}
	var bits uint32
	if k+1 < n && hasSchemeBefore(s, colonIdx, urlSchemes) {
		bits |= hintURLPassword
	}
	if j > colonIdx+3 && passLen >= 4 && hasSchemeBefore(s, colonIdx, dbURLSchemes) {
		bits |= hintDBURLPassword
	}
	return bits
}

func hasPrefixOptUnderscore(s string, pos int, prefixes []string) bool {
	if pos > 0 && s[pos-1] == '_' {
		pos--
	}
	for _, p := range prefixes {
		if matchSuffixFoldRE2(s, pos, p) >= 0 {
			return true
		}
	}
	return false
}

func hasEnvSecretKeywordBefore(s string, delimIdx int) bool {
	if delimIdx+13 > len(s) {
		return false
	}
	end := delimIdx
	for end > 0 && isRE2Space(s[end-1]) {
		end--
	}
	if end > 0 && (s[end-1] == '"' || s[end-1] == '\'') {
		end--
	}
	if end == 0 {
		return false
	}
	switch asciiLower(s[end-1]) {
	case 'y':
		if pos := matchSuffixFoldRE2(s, end, "key"); pos >= 0 {
			return hasPrefixOptUnderscore(s, pos, envKeyPrefixes)
		}
	case 'n':
		if pos := matchSuffixFoldRE2(s, end, "token"); pos >= 0 {
			return hasPrefixOptUnderscore(s, pos, envTokenPrefixes)
		}
	case 't':
		if pos := matchSuffixFoldRE2(s, end, "secret"); pos >= 0 {
			return hasPrefixOptUnderscore(s, pos, envSecretPrefixes)
		}
	case 'd':
		if pos := matchSuffixFoldRE2(s, end, "password"); pos >= 0 {
			return hasPrefixOptUnderscore(s, pos, envPassPrefixes)
		}
	}
	return false
}

func hasAuthorizationColonAt(s string, i int) bool {
	if !wordStart(s, i) || !hasPrefixFoldASCIIAt(s, i, "authorization") {
		return false
	}
	j := i + len("authorization")
	for j < len(s) && isRE2Space(s[j]) {
		j++
	}
	return j < len(s) && s[j] == ':'
}

func scanSecretHints(s string) uint32 {
	var mask uint32
	n := len(s)
	for i := 0; i < n; i++ {
		switch s[i] {
		case '-':
			if mask&hintPrivateKey == 0 && i+10 < n && s[i+1] == '-' && s[i+2] == '-' && hasPrefixAt(s, i, "-----BEGIN ") {
				mask |= hintPrivateKey
			}
		case 's':
			if i+2 < n && s[i+1] == 'k' {
				if s[i+2] == '-' && wordStart(s, i) {
					if mask&hintAnthropicKey == 0 && hasPrefixAt(s, i, "sk-ant-") {
						mask |= hintAnthropicKey
					}
					mask |= hintOpenAIKey
				} else if s[i+2] == '_' && mask&hintStripeKey == 0 && wordStart(s, i) && hasPrefixAt(s, i, "sk_live_") {
					mask |= hintStripeKey
				}
			}
		case 'r':
			if mask&hintStripeKey == 0 && i+7 < n && s[i+1] == 'k' && s[i+2] == '_' && wordStart(s, i) && hasPrefixAt(s, i, "rk_live_") {
				mask |= hintStripeKey
			}
		case 'g':
			if mask&hintGitHubToken == 0 && i+3 < n {
				if s[i+1] == 'h' && s[i+3] == '_' && wordStart(s, i) {
					switch s[i+2] {
					case 'p', 'o', 'u', 's', 'r':
						mask |= hintGitHubToken
					}
				} else if s[i+1] == 'i' && wordStart(s, i) && hasPrefixAt(s, i, "github_pat_") {
					mask |= hintGitHubToken
				}
			}
		case 'A':
			if i+3 < n {
				switch s[i+1] {
				case 'I':
					if mask&hintGoogleAPIKey == 0 && wordStart(s, i) && hasPrefixAt(s, i, "AIza") {
						mask |= hintGoogleAPIKey
					}
				case 'K', 'S':
					if mask&hintAWSAccessKey == 0 && wordStart(s, i) && (hasPrefixAt(s, i, "AKIA") || hasPrefixAt(s, i, "ASIA")) {
						mask |= hintAWSAccessKey
					}
				case 'u', 'U':
					if mask&hintBearerToken == 0 && i+13 < n && hasAuthorizationColonAt(s, i) {
						mask |= hintBearerToken
					}
				}
			}
		case 'a':
			if mask&hintBearerToken == 0 && i+13 < n && (s[i+1] == 'u' || s[i+1] == 'U') && hasAuthorizationColonAt(s, i) {
				mask |= hintBearerToken
			}
		case 'x':
			if mask&hintSlackToken == 0 && i+4 < n && s[i+1] == 'o' && s[i+2] == 'x' && s[i+4] == '-' && wordStart(s, i) {
				switch s[i+3] {
				case 'b', 'a', 'p', 'r', 's':
					mask |= hintSlackToken
				}
			}
		case 'h':
			if mask&hintHFToken == 0 && i+2 < n && s[i+1] == 'f' && s[i+2] == '_' && wordStart(s, i) {
				mask |= hintHFToken
			}
		case 'n':
			if mask&hintNPMToken == 0 && i+3 < n && s[i+1] == 'p' && s[i+2] == 'm' && s[i+3] == '_' && wordStart(s, i) {
				mask |= hintNPMToken
			}
		case 'p':
			if mask&hintPyPIToken == 0 && i+4 < n && s[i+1] == 'y' && s[i+2] == 'p' && s[i+3] == 'i' && s[i+4] == '-' && wordStart(s, i) {
				mask |= hintPyPIToken
			}
		case 'e':
			if mask&hintJWT == 0 && i+2 < n && s[i+1] == 'y' && s[i+2] == 'J' && wordStart(s, i) {
				mask |= hintJWT
			}
		case ':':
			if mask&(hintURLPassword|hintDBURLPassword) != (hintURLPassword|hintDBURLPassword) && i+2 < n && s[i+1] == '/' && s[i+2] == '/' {
				mask |= urlPasswordHints(s, i)
			}
			if mask&hintEnvSecret == 0 && hasEnvSecretKeywordBefore(s, i) {
				mask |= hintEnvSecret
			}
		case '=':
			if mask&hintEnvSecret == 0 && hasEnvSecretKeywordBefore(s, i) {
				mask |= hintEnvSecret
			}
		default:
			continue
		}
		if mask == allSecretHints {
			return mask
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
		if mask&rule.hintBit == 0 {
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
