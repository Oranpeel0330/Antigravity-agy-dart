package sidecar

import (
	"bytes"
	"fmt"
	"html"
	"io/fs"
	"strings"

	"agy-dart/internal/store"
)

const PopoutWindowTitle = "agy-dart Dynamic Island"

const (
	versionMetaPlaceholder = `<meta name="agy-dart-version" content="__AGY_DART_VERSION__">`
	htmlOpenMarker         = `<html lang="en">`
	titleMarker            = `<title>agy-dart Context Inspector</title>`
	headCloseMarker        = `</head>`
)

type PageRenderer struct {
	index   []byte
	version string
	split   bool
	p0      []byte
	p1      []byte
	p2      []byte
	p3      []byte
}

func validateExactOnceMarkers(raw []byte, markers []string) error {
	for _, m := range markers {
		if n := bytes.Count(raw, []byte(m)); n != 1 {
			return fmt.Errorf("index.html expected marker %q exactly once, found %d", m, n)
		}
	}
	return nil
}

func NewPageRenderer(assets fs.FS, version string) (PageRenderer, error) {
	raw, err := fs.ReadFile(assets, "index.html")
	if err != nil {
		return PageRenderer{}, fmt.Errorf("read index.html: %w", err)
	}
	if err := validateExactOnceMarkers(raw, []string{
		htmlOpenMarker,
		titleMarker,
		versionMetaPlaceholder,
		headCloseMarker,
	}); err != nil {
		return PageRenderer{}, err
	}
	prefixedVer := "v" + strings.TrimPrefix(version, "v")
	withVer := bytes.Replace(
		raw,
		[]byte(versionMetaPlaceholder),
		[]byte(`<meta name="agy-dart-version" content="`+html.EscapeString(prefixedVer)+`">`),
		1,
	)

	pr := PageRenderer{
		index:   withVer,
		version: version,
	}
	htmlIdx := bytes.Index(withVer, []byte(htmlOpenMarker))
	titleIdx := bytes.Index(withVer, []byte(titleMarker))
	headIdx := bytes.Index(withVer, []byte(headCloseMarker))
	if htmlIdx >= 0 && titleIdx > htmlIdx+len(htmlOpenMarker) && headIdx > titleIdx+len(titleMarker) {
		pr.split = true
		pr.p0 = withVer[:htmlIdx]
		pr.p1 = withVer[htmlIdx+len(htmlOpenMarker) : titleIdx]
		pr.p2 = withVer[titleIdx+len(titleMarker) : headIdx]
		pr.p3 = withVer[headIdx+len(headCloseMarker):]
	}
	return pr, nil
}

func renderTemplate(raw []byte, appearance store.UIAppearance, hasSQLiteAppearance bool, token Token, popout bool) []byte {
	out := string(raw)
	var attrs []string
	if popout {
		attrs = append(attrs, `data-popout="1"`)
	}
	if hasSQLiteAppearance {
		if appearance.Theme != "" {
			attrs = append(attrs, `data-saved-theme-mode="`+html.EscapeString(appearance.Theme)+`"`)
		}
		if appearance.Palette != "" {
			attrs = append(attrs, `data-saved-palette="`+html.EscapeString(appearance.Palette)+`"`)
		}
	}
	if len(attrs) > 0 {
		out = strings.Replace(out, htmlOpenMarker, `<html lang="en" `+strings.Join(attrs, " ")+`>`, 1)
	}
	if popout {
		out = strings.Replace(out, titleMarker, `<title>`+PopoutWindowTitle+`</title>`, 1)
	}
	tokenMeta := "  <meta name=\"agy-dart-token\" content=\"" + html.EscapeString(string(token)) + "\">\n</head>"
	if strings.Contains(out, headCloseMarker) {
		out = strings.Replace(out, headCloseMarker, tokenMeta, 1)
	}
	return []byte(out)
}

func (p PageRenderer) Render(appearance store.UIAppearance, hasSQLiteAppearance bool, token Token, popout bool) []byte {
	if !p.split {
		return renderTemplate(p.index, appearance, hasSQLiteAppearance, token, popout)
	}
	var htmlTag string
	var attrBuf strings.Builder
	if popout {
		attrBuf.WriteString(` data-popout="1"`)
	}
	if hasSQLiteAppearance {
		if appearance.Theme != "" {
			attrBuf.WriteString(` data-saved-theme-mode="`)
			attrBuf.WriteString(html.EscapeString(appearance.Theme))
			attrBuf.WriteByte('"')
		}
		if appearance.Palette != "" {
			attrBuf.WriteString(` data-saved-palette="`)
			attrBuf.WriteString(html.EscapeString(appearance.Palette))
			attrBuf.WriteByte('"')
		}
	}
	if attrBuf.Len() > 0 {
		htmlTag = `<html lang="en"` + attrBuf.String() + `>`
	} else {
		htmlTag = htmlOpenMarker
	}

	title := titleMarker
	if popout {
		title = `<title>` + PopoutWindowTitle + `</title>`
	}
	escapedTok := html.EscapeString(string(token))
	const tokPrefix = "  <meta name=\"agy-dart-token\" content=\""
	const tokSuffix = "\">\n</head>"

	total := len(p.p0) + len(htmlTag) + len(p.p1) + len(title) + len(p.p2) + len(tokPrefix) + len(escapedTok) + len(tokSuffix) + len(p.p3)
	out := make([]byte, 0, total)
	out = append(out, p.p0...)
	out = append(out, htmlTag...)
	out = append(out, p.p1...)
	out = append(out, title...)
	out = append(out, p.p2...)
	out = append(out, tokPrefix...)
	out = append(out, escapedTok...)
	out = append(out, tokSuffix...)
	out = append(out, p.p3...)
	return out
}
