package sidecar

import (
	"bytes"
	"html"
	"io/fs"
	"strings"

	"agy-dart/internal/store"
)

const PopoutWindowTitle = "agy-dart Dynamic Island"

var (
	htmlMarkerBytes  = []byte(`<html lang="en">`)
	titleMarkerBytes = []byte(`<title>agy-dart Context Inspector</title>`)
	headMarkerBytes  = []byte(`</head>`)
)

type PageRenderer struct {
	index            []byte
	beforeHTML       []byte
	betweenHTMLTitle []byte
	betweenTitleHead []byte
	afterHead        []byte
	baseLen          int
	hasMarkers       bool
	version          string
}

func NewPageRenderer(assets fs.FS, version string) (PageRenderer, error) {
	raw, err := fs.ReadFile(assets, "index.html")
	if err != nil {
		return PageRenderer{}, err
	}
	withVer := bytes.Replace(
		raw,
		[]byte(`id="dashboard-version">--</span>`),
		[]byte(`id="dashboard-version">v`+html.EscapeString(version)+`</span>`),
		1,
	)
	pr := PageRenderer{
		index:   withVer,
		version: version,
	}
	htmlIdx := bytes.Index(withVer, htmlMarkerBytes)
	titleIdx := bytes.Index(withVer, titleMarkerBytes)
	headIdx := bytes.Index(withVer, headMarkerBytes)
	if htmlIdx >= 0 && titleIdx >= htmlIdx+len(htmlMarkerBytes) && headIdx >= titleIdx+len(titleMarkerBytes) {
		pr.beforeHTML = withVer[:htmlIdx]
		pr.betweenHTMLTitle = withVer[htmlIdx+len(htmlMarkerBytes) : titleIdx]
		pr.betweenTitleHead = withVer[titleIdx+len(titleMarkerBytes) : headIdx]
		pr.afterHead = withVer[headIdx+len(headMarkerBytes):]
		pr.baseLen = len(withVer)
		pr.hasMarkers = true
	}
	return pr, nil
}

func (p PageRenderer) Render(appearance store.UIAppearance, hasSQLiteAppearance bool, token Token, popout bool) []byte {
	if p.hasMarkers {
		escapedTok := html.EscapeString(string(token))
		var themeEsc, palEsc string
		if hasSQLiteAppearance {
			if appearance.Theme != "" {
				themeEsc = html.EscapeString(appearance.Theme)
			}
			if appearance.Palette != "" {
				palEsc = html.EscapeString(appearance.Palette)
			}
		}
		extra := 64 + len(escapedTok) + len(themeEsc) + len(palEsc)
		if popout {
			extra += 64
		}
		var buf bytes.Buffer
		buf.Grow(p.baseLen + extra)
		buf.Write(p.beforeHTML)
		buf.WriteString(`<html lang="en"`)
		if popout {
			buf.WriteString(` data-popout="1"`)
		}
		if themeEsc != "" {
			buf.WriteString(` data-saved-theme-mode="`)
			buf.WriteString(themeEsc)
			buf.WriteByte('"')
		}
		if palEsc != "" {
			buf.WriteString(` data-saved-palette="`)
			buf.WriteString(palEsc)
			buf.WriteByte('"')
		}
		buf.WriteByte('>')
		buf.Write(p.betweenHTMLTitle)
		if popout {
			buf.WriteString(`<title>` + PopoutWindowTitle + `</title>`)
		} else {
			buf.Write(titleMarkerBytes)
		}
		buf.Write(p.betweenTitleHead)
		buf.WriteString(`  <meta name="agy-dart-token" content="`)
		buf.WriteString(escapedTok)
		buf.WriteString("\">\n</head>")
		buf.Write(p.afterHead)
		return buf.Bytes()
	}

	out := string(p.index)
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
		out = strings.Replace(out, `<html lang="en">`, `<html lang="en" `+strings.Join(attrs, " ")+`>`, 1)
	}
	if popout {
		out = strings.Replace(out, `<title>agy-dart Context Inspector</title>`, `<title>`+PopoutWindowTitle+`</title>`, 1)
	}
	tokenMeta := "  <meta name=\"agy-dart-token\" content=\"" + html.EscapeString(string(token)) + "\">\n</head>"
	if strings.Contains(out, "</head>") {
		out = strings.Replace(out, "</head>", tokenMeta, 1)
	}
	return []byte(out)
}
