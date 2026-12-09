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
	v2VersionMetaPlaceholder = `<meta name="agy-dart-version" content="__AGY_DART_VERSION__">`
	v2HTMLOpenMarker         = `<html lang="en">`
	v2TitleMarker            = `<title>agy-dart Context Inspector</title>`
	v2HeadCloseMarker        = `</head>`
)

type PageRenderer struct {
	index   []byte
	v2Index []byte
	version string
}

func validateExactOnceMarkers(raw []byte, markers []string) error {
	for _, m := range markers {
		if n := bytes.Count(raw, []byte(m)); n != 1 {
			return fmt.Errorf("v2 index.html expected marker %q exactly once, found %d", m, n)
		}
	}
	return nil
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

	v2Raw, err := fs.ReadFile(assets, "ui/v2/index.html")
	if err != nil {
		return PageRenderer{}, fmt.Errorf("read ui/v2/index.html: %w", err)
	}
	if err := validateExactOnceMarkers(v2Raw, []string{
		v2HTMLOpenMarker,
		v2TitleMarker,
		v2VersionMetaPlaceholder,
		v2HeadCloseMarker,
	}); err != nil {
		return PageRenderer{}, err
	}
	v2WithVer := bytes.Replace(
		v2Raw,
		[]byte(v2VersionMetaPlaceholder),
		[]byte(`<meta name="agy-dart-version" content="`+html.EscapeString(version)+`">`),
		1,
	)

	return PageRenderer{
		index:   withVer,
		v2Index: v2WithVer,
		version: version,
	}, nil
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
		out = strings.Replace(out, v2HTMLOpenMarker, `<html lang="en" `+strings.Join(attrs, " ")+`>`, 1)
	}
	if popout {
		out = strings.Replace(out, v2TitleMarker, `<title>`+PopoutWindowTitle+`</title>`, 1)
	}
	tokenMeta := "  <meta name=\"agy-dart-token\" content=\"" + html.EscapeString(string(token)) + "\">\n</head>"
	if strings.Contains(out, v2HeadCloseMarker) {
		out = strings.Replace(out, v2HeadCloseMarker, tokenMeta, 1)
	}
	return []byte(out)
}

func (p PageRenderer) Render(appearance store.UIAppearance, hasSQLiteAppearance bool, token Token, popout bool) []byte {
	return renderTemplate(p.index, appearance, hasSQLiteAppearance, token, popout)
}

func (p PageRenderer) RenderV2(appearance store.UIAppearance, hasSQLiteAppearance bool, token Token, popout bool) []byte {
	return renderTemplate(p.v2Index, appearance, hasSQLiteAppearance, token, popout)
}
