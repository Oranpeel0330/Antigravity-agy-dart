    (function () {
      try {
        var saved = '';
        var savedPalette = '';
        try {
          if (typeof localStorage !== 'undefined' && localStorage) {
            saved = String(localStorage.getItem('agy-dart-ui-theme') || '').trim().toLowerCase();
            savedPalette = String(localStorage.getItem('agy-dart-ui-palette') || '').trim().toLowerCase();
          }
        } catch {}
        var mode = saved === 'light' || saved === 'mocha' || saved === 'auto' ? saved : 'auto';
        var palette = savedPalette === 'classic' || savedPalette === 'sakura' || savedPalette === 'unit00' || savedPalette === 'kairos' || savedPalette === 'pandora' || savedPalette === 'echo3' || savedPalette === 'candy' || savedPalette === 'macaron' ? savedPalette : 'macaron';
        var dark = mode === 'mocha' || (mode === 'auto' && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches);
        var root = document.documentElement;
        var isPopout = false;
        if (root) {
          if (root.dataset) root.dataset.themeMode = mode;
          root.setAttribute('data-theme', dark ? 'mocha' : 'light');
          root.setAttribute('data-palette', palette);
          if (typeof root.getAttribute === 'function' && root.getAttribute('data-popout') === '1') {
            isPopout = true;
          }
          if (typeof window !== 'undefined' && typeof URLSearchParams === 'function') {
            var params = new URLSearchParams((window.location && window.location.search) || '');
            if (params.get('popout') === '1') {
              isPopout = true;
              root.setAttribute('data-popout', '1');
            }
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
