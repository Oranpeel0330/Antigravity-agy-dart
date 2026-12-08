    (function () {
      try {
        var root = document.documentElement;
        var validModes = { auto: true, light: true, mocha: true };
        var validPalettes = {
          macaron: true,
          sakura: true,
          unit00: true,
          kairos: true,
          pandora: true,
          echo3: true,
          candy: true,
          classic: true
        };
        var ssrTheme = '';
        var ssrPalette = '';
        try {
          if (root && typeof root.getAttribute === 'function') {
            ssrTheme = String(root.getAttribute('data-saved-theme-mode') || '').trim().toLowerCase();
            ssrPalette = String(root.getAttribute('data-saved-palette') || '').trim().toLowerCase();
          }
        } catch {}
        var saved = '';
        var savedPalette = '';
        try {
          if (typeof localStorage !== 'undefined' && localStorage) {
            saved = String(localStorage.getItem('agy-dart-ui-theme') || '').trim().toLowerCase();
            savedPalette = String(localStorage.getItem('agy-dart-ui-palette') || '').trim().toLowerCase();
          }
        } catch {}
        var mode = validModes[ssrTheme] ? ssrTheme : (validModes[saved] ? saved : 'auto');
        var palette = validPalettes[ssrPalette] ? ssrPalette : (validPalettes[savedPalette] ? savedPalette : 'macaron');
        var dark = mode === 'mocha' || (mode === 'auto' && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        var isPopout = false;
        var isFrameless = false;
        var initialLang = '';
        if (typeof window !== 'undefined' && typeof URLSearchParams === 'function') {
          var params = new URLSearchParams((window.location && window.location.search) || '');
          if (params.get('popout') === '1') {
            isPopout = true;
          }
          if (params.get('frameless') === '1') {
            isFrameless = true;
          }
          if (isFrameless) {
            var qTheme = String(params.get('theme') || '').trim().toLowerCase();
            if (qTheme === 'light' || qTheme === 'mocha') {
              mode = qTheme;
              dark = qTheme === 'mocha';
            }
            var qPalette = String(params.get('palette') || '').trim().toLowerCase();
            if (qPalette === 'classic' || qPalette === 'sakura' || qPalette === 'unit00' || qPalette === 'kairos' || qPalette === 'pandora' || qPalette === 'echo3' || qPalette === 'candy' || qPalette === 'macaron') {
              palette = qPalette;
            }
            var qLang = String(params.get('lang') || '').trim().toLowerCase();
            if (qLang === 'zh' || qLang === 'en') {
              initialLang = qLang;
            }
          }
        }
        if (root) {
          if (root.dataset) root.dataset.themeMode = mode;
          root.setAttribute('data-theme', dark ? 'mocha' : 'light');
          root.setAttribute('data-palette', palette);
          if (initialLang) {
            root.setAttribute('lang', initialLang);
          }
          if (typeof root.getAttribute === 'function' && root.getAttribute('data-popout') === '1') {
            isPopout = true;
          }
          if (isPopout) {
            root.setAttribute('data-popout', '1');
          }
          if (isPopout && isFrameless) {
            root.setAttribute('data-frameless', '1');
            root.setAttribute('data-island-state', 'collapsed');
          }
        }
        var themeColor = palette === 'classic'
          ? (dark ? '#09090f' : (isPopout ? '#eef2f6' : '#ffffff'))
          : palette === 'sakura'
            ? (dark ? '#1A0E14' : '#FFF5F8')
            : palette === 'unit00'
              ? (dark ? '#0A141E' : '#F8FCFF')
              : palette === 'kairos'
                ? (dark ? '#0E1117' : '#E9EDF3')
                : palette === 'pandora'
                  ? (dark ? '#14171D' : '#EDE1C5')
                  : palette === 'echo3'
                    ? (dark ? '#0A0B1E' : '#E4EEF6')
                    : palette === 'candy'
                      ? (dark ? '#111520' : '#F4F4F0')
                      : (dark ? '#0F1116' : '#F4F4F0');
        var meta =
          (typeof document.getElementById === 'function' && document.getElementById('theme-color-meta')) ||
          (typeof document.querySelector === 'function' && document.querySelector('meta[name="theme-color"]')) ||
          null;
        if (meta && typeof meta.setAttribute === 'function') {
          meta.setAttribute('content', themeColor);
        }
      } catch {}
    })();
