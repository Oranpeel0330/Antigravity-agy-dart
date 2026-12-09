#include "renderer.h"

#include "config.h"
#include "themes.h"

#include <objbase.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace island {

namespace {

constexpr wchar_t kFontFamily[] = L"Source Han Sans CN";

D2D1_COLOR_F ArgbToD2D(uint32_t argb, float opacityMul = 1.0f) {
  float a = static_cast<float>((argb >> 24) & 0xFFu) / 255.0f;
  float r = static_cast<float>((argb >> 16) & 0xFFu) / 255.0f;
  float g = static_cast<float>((argb >> 8) & 0xFFu) / 255.0f;
  float b = static_cast<float>(argb & 0xFFu) / 255.0f;
  return D2D1::ColorF(r, g, b, std::clamp(a * opacityMul, 0.0f, 1.0f));
}

uint32_t WithAlpha(uint32_t rgb, uint8_t alpha) {
  return (static_cast<uint32_t>(alpha) << 24) | (rgb & 0x00FFFFFFu);
}

PremulRgba SourceOverStraight(const PremulRgba& dst, uint32_t srcArgb, float alphaMul = 1.0f) {
  float a = (static_cast<float>((srcArgb >> 24) & 0xFFu) / 255.0f) * std::clamp(alphaMul, 0.0f, 1.0f);
  float r = static_cast<float>((srcArgb >> 16) & 0xFFu) / 255.0f;
  float g = static_cast<float>((srcArgb >> 8) & 0xFFu) / 255.0f;
  float b = static_cast<float>(srcArgb & 0xFFu) / 255.0f;
  float inv = 1.0f - a;
  return PremulRgba{
    b * a + dst.b * inv,
    g * a + dst.g * inv,
    r * a + dst.r * inv,
    a + dst.a * inv
  };
}

uint8_t FloatToByte(float v) {
  int iv = static_cast<int>(std::llround(std::clamp(v, 0.0f, 1.0f) * 255.0f));
  return static_cast<uint8_t>(std::clamp(iv, 0, 255));
}

float ButtonOpacityMul(HitId id, HitId hovered, HitId pressed, float hoverOp, float pressOp) {
  if (id == pressed) return pressOp;
  if (id == hovered) return hoverOp;
  return 1.0f;
}

// Custom IDWriteTextRenderer that bakes all glyph runs into Direct2D geometries
class GlyphOutlineCollector final : public IDWriteTextRenderer {
public:
  explicit GlyphOutlineCollector(ID2D1Factory* factory) : factory_(factory) {}
  ~GlyphOutlineCollector() {
    for (ID2D1Geometry* g : geos_) {
      if (g) g->Release();
    }
  }

  ComPtr<ID2D1Geometry> BuildCombinedGeometry() {
    ComPtr<ID2D1Geometry> out;
    if (geos_.empty() || !factory_) return out;
    if (geos_.size() == 1) {
      ID2D1Geometry* g = geos_[0];
      g->AddRef();
      *out.GetAddressOf() = g;
      return out;
    }
    ComPtr<ID2D1GeometryGroup> grp;
    if (SUCCEEDED(factory_->CreateGeometryGroup(
          D2D1_FILL_MODE_WINDING,
          geos_.data(),
          static_cast<UINT32>(geos_.size()),
          grp.GetAddressOf()))) {
      ID2D1Geometry* g = grp.Get();
      g->AddRef();
      *out.GetAddressOf() = g;
    }
    return out;
  }

  // IUnknown (stack-allocated, non-heap)
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override {
    if (!ppvObject) return E_POINTER;
    if (riid == __uuidof(IUnknown) || riid == __uuidof(IDWritePixelSnapping) || riid == __uuidof(IDWriteTextRenderer)) {
      *ppvObject = static_cast<IDWriteTextRenderer*>(this);
      AddRef();
      return S_OK;
    }
    *ppvObject = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }

  // IDWritePixelSnapping
  HRESULT STDMETHODCALLTYPE IsPixelSnappingDisabled(void*, BOOL* isDisabled) override {
    if (!isDisabled) return E_POINTER;
    *isDisabled = TRUE;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetCurrentTransform(void*, DWRITE_MATRIX* transform) override {
    if (!transform) return E_POINTER;
    transform->m11 = 1.0f; transform->m12 = 0.0f;
    transform->m21 = 0.0f; transform->m22 = 1.0f;
    transform->dx = 0.0f;  transform->dy = 0.0f;
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetPixelsPerDip(void*, FLOAT* pixelsPerDip) override {
    if (!pixelsPerDip) return E_POINTER;
    *pixelsPerDip = 1.0f;
    return S_OK;
  }

  bool HasFontMetrics() const { return hasFm_; }
  const DWRITE_FONT_METRICS& FontMetrics() const { return fm_; }

  // IDWriteTextRenderer
  HRESULT STDMETHODCALLTYPE DrawGlyphRun(
      void*,
      FLOAT baselineOriginX,
      FLOAT baselineOriginY,
      DWRITE_MEASURING_MODE,
      DWRITE_GLYPH_RUN const* glyphRun,
      DWRITE_GLYPH_RUN_DESCRIPTION const*,
      IUnknown*) override {
    if (!factory_ || !glyphRun || !glyphRun->fontFace || glyphRun->glyphCount == 0) return S_OK;
    if (!hasFm_) {
      glyphRun->fontFace->GetMetrics(&fm_);
      hasFm_ = true;
    }

    ComPtr<ID2D1PathGeometry> pathGeo;
    HRESULT hr = factory_->CreatePathGeometry(pathGeo.GetAddressOf());
    if (FAILED(hr)) return hr;

    ComPtr<ID2D1GeometrySink> sink;
    hr = pathGeo->Open(sink.GetAddressOf());
    if (FAILED(hr)) return hr;

    hr = glyphRun->fontFace->GetGlyphRunOutline(
      glyphRun->fontEmSize,
      glyphRun->glyphIndices,
      glyphRun->glyphAdvances,
      glyphRun->glyphOffsets,
      glyphRun->glyphCount,
      glyphRun->isSideways,
      (glyphRun->bidiLevel % 2) != 0,
      sink.Get());
    sink->Close();
    if (FAILED(hr)) return hr;

    ComPtr<ID2D1TransformedGeometry> txGeo;
    D2D1_MATRIX_3X2_F tx = D2D1::Matrix3x2F::Translation(baselineOriginX, baselineOriginY);
    hr = factory_->CreateTransformedGeometry(pathGeo.Get(), tx, txGeo.GetAddressOf());
    if (SUCCEEDED(hr) && txGeo) {
      ID2D1Geometry* raw = txGeo.Get();
      raw->AddRef();
      geos_.push_back(raw);
    }
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE DrawUnderline(void*, FLOAT, FLOAT, DWRITE_UNDERLINE const*, IUnknown*) override {
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE DrawStrikethrough(void*, FLOAT, FLOAT, DWRITE_STRIKETHROUGH const*, IUnknown*) override {
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE DrawInlineObject(void*, FLOAT, FLOAT, IDWriteInlineObject*, BOOL, BOOL, IUnknown*) override {
    return S_OK;
  }

private:
  ID2D1Factory* factory_ = nullptr;
  std::vector<ID2D1Geometry*> geos_;
  DWRITE_FONT_METRICS fm_{};
  bool hasFm_ = false;
};

} // namespace

PremulRgba ComputePillInteriorBg(const ThemeDef& t) {
  double baseOp = t.shadowOpacity;
  uint8_t a1 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 155.0)), 14, 120));
  uint8_t a2 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 92.0)), 9, 80));
  uint8_t a3 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 48.0)), 5, 46));

  PremulRgba p{}; // transparent (0,0,0,0)
  p = SourceOverStraight(p, WithAlpha(t.shadowColor, a3));
  p = SourceOverStraight(p, WithAlpha(t.shadowColor, a2));
  p = SourceOverStraight(p, WithAlpha(t.shadowColor, a1));
  p = SourceOverStraight(p, t.shellBg);
  return p;
}

IslandRenderer::~IslandRenderer() {
  Shutdown();
}

bool IslandRenderer::EnsureDWrite() {
  if (!dwriteFactory_) {
    HRESULT hr = DWriteCreateFactory(
      DWRITE_FACTORY_TYPE_SHARED,
      __uuidof(IDWriteFactory),
      reinterpret_cast<IUnknown**>(dwriteFactory_.GetAddressOf()));
    if (FAILED(hr) || !dwriteFactory_) return false;
  }
  if (!tabularTypography_ && dwriteFactory_) {
    HRESULT hr = dwriteFactory_->CreateTypography(tabularTypography_.GetAddressOf());
    if (SUCCEEDED(hr) && tabularTypography_) {
      tabularTypography_->AddFontFeature(DWRITE_FONT_FEATURE{DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES, 1});
      tabularTypography_->AddFontFeature(DWRITE_FONT_FEATURE{DWRITE_FONT_FEATURE_TAG_LINING_FIGURES, 1});
    }
  }
  if (!fontMetricsLoaded_ && dwriteFactory_) {
    fontMetricsLoaded_ = true;
    fontAscentRatio_ = 0.880f;
    fontDescentRatio_ = 0.120f;
    fontLineGapRatio_ = 0.0f;
    ComPtr<IDWriteFontCollection> coll;
    if (SUCCEEDED(dwriteFactory_->GetSystemFontCollection(coll.GetAddressOf(), FALSE)) && coll) {
      UINT32 idx = 0;
      BOOL exists = FALSE;
      if (SUCCEEDED(coll->FindFamilyName(kFontFamily, &idx, &exists)) && exists) {
        ComPtr<IDWriteFontFamily> family;
        if (SUCCEEDED(coll->GetFontFamily(idx, family.GetAddressOf())) && family) {
          ComPtr<IDWriteFont> font;
          if (SUCCEEDED(family->GetFirstMatchingFont(
                DWRITE_FONT_WEIGHT_BOLD, DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, font.GetAddressOf())) && font) {
            DWRITE_FONT_METRICS fm{};
            font->GetMetrics(&fm);
            if (fm.designUnitsPerEm > 0) {
              float invUpm = 1.0f / static_cast<float>(fm.designUnitsPerEm);
              fontAscentRatio_ = static_cast<float>(fm.ascent) * invUpm;
              fontDescentRatio_ = static_cast<float>(fm.descent) * invUpm;
              fontLineGapRatio_ = static_cast<float>(std::max(0, static_cast<int>(fm.lineGap))) * invUpm;
            }
          }
        }
      }
    }
  }
  return true;
}

bool IslandRenderer::EnsureD2DAndWic() {
  if (!d2dFactory_) {
    HRESULT hr = D2D1CreateFactory(
      D2D1_FACTORY_TYPE_SINGLE_THREADED,
      __uuidof(ID2D1Factory),
      nullptr,
      reinterpret_cast<void**>(d2dFactory_.GetAddressOf()));
    if (FAILED(hr) || !d2dFactory_) return false;
  }
  if (!roundStroke_ && d2dFactory_) {
    D2D1_STROKE_STYLE_PROPERTIES strokeProps = D2D1::StrokeStyleProperties(
      D2D1_CAP_STYLE_ROUND,
      D2D1_CAP_STYLE_ROUND,
      D2D1_CAP_STYLE_ROUND,
      D2D1_LINE_JOIN_ROUND,
      10.0f,
      D2D1_DASH_STYLE_SOLID,
      0.0f);
    d2dFactory_->CreateStrokeStyle(strokeProps, nullptr, 0, roundStroke_.GetAddressOf());
  }
  if (!wicFactory_) {
    HRESULT hr = CoCreateInstance(
      CLSID_WICImagingFactory,
      nullptr,
      CLSCTX_INPROC_SERVER,
      __uuidof(IWICImagingFactory),
      reinterpret_cast<void**>(wicFactory_.GetAddressOf()));
    if (FAILED(hr) || !wicFactory_) return false;
  }
  return true;
}

bool IslandRenderer::EnsureRenderTarget() {
  if (rt_ && solidBrush_ && strokeBrush_ && wicBitmap_) return true;
  if (pixelW_ <= 0 || pixelH_ <= 0) return false;
  if (!EnsureD2DAndWic()) return false;

  if (!wicBitmap_) {
    HRESULT hr = wicFactory_->CreateBitmap(
      static_cast<UINT>(pixelW_),
      static_cast<UINT>(pixelH_),
      GUID_WICPixelFormat32bppPBGRA,
      WICBitmapCacheOnLoad,
      wicBitmap_.GetAddressOf());
    if (FAILED(hr) || !wicBitmap_) return false;
  }
  if (!rt_) {
    D2D1_RENDER_TARGET_PROPERTIES props = D2D1::RenderTargetProperties(
      D2D1_RENDER_TARGET_TYPE_SOFTWARE,
      D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
      static_cast<float>(dpi_),
      static_cast<float>(dpi_),
      D2D1_RENDER_TARGET_USAGE_NONE,
      D2D1_FEATURE_LEVEL_DEFAULT);
    HRESULT hr = d2dFactory_->CreateWicBitmapRenderTarget(wicBitmap_.Get(), props, rt_.GetAddressOf());
    if (FAILED(hr) || !rt_) return false;
    rt_->SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
    rt_->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
  }
  if (!solidBrush_) {
    HRESULT hr = rt_->CreateSolidColorBrush(D2D1::ColorF(D2D1::ColorF::White), solidBrush_.GetAddressOf());
    if (FAILED(hr) || !solidBrush_) {
      rt_.Reset();
      return false;
    }
  }
  if (!strokeBrush_) {
    HRESULT hr = rt_->CreateSolidColorBrush(D2D1::ColorF(D2D1::ColorF::White), strokeBrush_.GetAddressOf());
    if (FAILED(hr) || !strokeBrush_) {
      solidBrush_.Reset();
      rt_.Reset();
      return false;
    }
  }
  return true;
}

bool IslandRenderer::Initialize() {
  if (!EnsureDWrite()) return false;
  return EnsureD2DAndWic();
}

void IslandRenderer::ReleaseSurface() {
  pillStaticReady_ = false;
  strokeBrush_.Reset();
  solidBrush_.Reset();
  rt_.Reset();
  wicBitmap_.Reset();

  if (memDc_) {
    if (oldBitmap_) {
      SelectObject(memDc_, oldBitmap_);
      oldBitmap_ = nullptr;
    }
    DeleteDC(memDc_);
    memDc_ = nullptr;
  }
  if (dibBitmap_) {
    DeleteObject(dibBitmap_);
    dibBitmap_ = nullptr;
  }
  dibBits_ = nullptr;
  stageDipW_ = 0;
  stageDipH_ = 0;
  pixelW_ = 0;
  pixelH_ = 0;
}

void IslandRenderer::Shutdown() {
  ReleaseSurface();
  comicCache_.clear();
  formatCache_.clear();
  hitRects_.clear();
  roundStroke_.Reset();
  tabularTypography_.Reset();
  wicFactory_.Reset();
  dwriteFactory_.Reset();
  d2dFactory_.Reset();
  fontMetricsLoaded_ = false;
}

bool IslandRenderer::EnsureSurface(int stageDipW, int stageDipH, UINT dpi) {
  if (stageDipW <= 0 || stageDipH <= 0) return false;
  if (dpi < 72) dpi = 96;
  int targetPxW = std::max(1, static_cast<int>(std::ceil(static_cast<double>(stageDipW) * static_cast<double>(dpi) / 96.0)));
  int targetPxH = std::max(1, static_cast<int>(std::ceil(static_cast<double>(stageDipH) * static_cast<double>(dpi) / 96.0)));
  if (memDc_ && dibBitmap_ && dibBits_ &&
      stageDipW_ == stageDipW && stageDipH_ == stageDipH &&
      pixelW_ == targetPxW && pixelH_ == targetPxH && dpi_ == dpi) {
    return true;
  }

  bool shrinkingFromExpanded = (stageDipH_ > kCompactPillStageH && stageDipH <= kCompactPillStageH);
  ReleaseSurface();
  if (shrinkingFromExpanded) {
    HibernateD2D();
  }

  HDC screenDc = GetDC(nullptr);
  memDc_ = CreateCompatibleDC(screenDc);
  if (screenDc) ReleaseDC(nullptr, screenDc);
  if (!memDc_) {
    ReleaseSurface();
    return false;
  }

  BITMAPINFO bmi{};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = targetPxW;
  bmi.bmiHeader.biHeight = -targetPxH; // top-down DIB
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;

  dibBitmap_ = CreateDIBSection(memDc_, &bmi, DIB_RGB_COLORS, &dibBits_, nullptr, 0);
  if (!dibBitmap_ || !dibBits_) {
    ReleaseSurface();
    return false;
  }
  oldBitmap_ = SelectObject(memDc_, dibBitmap_);

  stageDipW_ = stageDipW;
  stageDipH_ = stageDipH;
  pixelW_ = targetPxW;
  pixelH_ = targetPxH;
  dpi_ = dpi;
  return EnsureRenderTarget();
}

void IslandRenderer::HibernateD2D() {
  strokeBrush_.Reset();
  solidBrush_.Reset();
  rt_.Reset();
  wicBitmap_.Reset();
  comicCache_.clear();
  roundStroke_.Reset();
  d2dFactory_.Reset();
  wicFactory_.Reset();
  formatCache_.clear();
  tabularTypography_.Reset();
  dwriteFactory_.Reset();
  fontMetricsLoaded_ = false;
  HeapCompact(GetProcessHeap(), 0);
}

IDWriteTextFormat* IslandRenderer::GetTextFormat(
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool ellipsis) {
  if (!EnsureDWrite()) return nullptr;
  TextFormatKey key{
    static_cast<int>(std::llround(fontSize * 10.0f)),
    static_cast<int>(weight),
    static_cast<int>(hAlign),
    static_cast<int>(vAlign),
    ellipsis
  };
  for (const auto& e : formatCache_) {
    if (e.key == key) return e.fmt.Get();
  }
  ComPtr<IDWriteTextFormat> fmt;
  HRESULT hr = dwriteFactory_->CreateTextFormat(
    kFontFamily,
    nullptr,
    weight,
    DWRITE_FONT_STYLE_NORMAL,
    DWRITE_FONT_STRETCH_NORMAL,
    fontSize,
    L"",
    fmt.GetAddressOf());
  if (FAILED(hr) || !fmt) return nullptr;

  fmt->SetTextAlignment(hAlign);
  fmt->SetParagraphAlignment(vAlign);
  fmt->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (ellipsis) {
    ComPtr<IDWriteInlineObject> sign;
    if (SUCCEEDED(dwriteFactory_->CreateEllipsisTrimmingSign(fmt.Get(), sign.GetAddressOf()))) {
      DWRITE_TRIMMING trimming{DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0};
      fmt->SetTrimming(&trimming, sign.Get());
    }
  }
  IDWriteTextFormat* raw = fmt.Get();
  formatCache_.push_back(TextFormatEntry{key, std::move(fmt)});
  return raw;
}

ComPtr<IDWriteTextLayout> IslandRenderer::CreateTextLayout(
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    float maxW,
    float maxH,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool tabular,
    bool ellipsis) {
  ComPtr<IDWriteTextLayout> layout;
  if (!EnsureDWrite()) return layout;
  IDWriteTextFormat* fmt = GetTextFormat(fontSize, weight, hAlign, vAlign, ellipsis);
  if (!fmt) return layout;

  HRESULT hr = dwriteFactory_->CreateTextLayout(
    text.data(),
    static_cast<UINT32>(text.size()),
    fmt,
    maxW,
    maxH,
    layout.GetAddressOf());
  if (FAILED(hr) || !layout) return ComPtr<IDWriteTextLayout>{};

  if (tabular && tabularTypography_ && !text.empty()) {
    DWRITE_TEXT_RANGE range{0, static_cast<UINT32>(text.size())};
    layout->SetTypography(tabularTypography_.Get(), range);
  }
  return layout;
}

D2D1_SIZE_F IslandRenderer::MeasureText(
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    bool tabular) {
  if (text.empty() || !EnsureDWrite()) return D2D1::SizeF(0.0f, 0.0f);
  ComPtr<IDWriteTextLayout> layout = CreateTextLayout(
    text, fontSize, weight, 2000.0f, 200.0f,
    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_NEAR, tabular, false);
  if (!layout) return D2D1::SizeF(0.0f, 0.0f);
  DWRITE_TEXT_METRICS m{};
  if (FAILED(layout->GetMetrics(&m))) return D2D1::SizeF(0.0f, 0.0f);
  return D2D1::SizeF(m.widthIncludingTrailingWhitespace, m.height);
}

const IslandRenderer::ComicGeoEntry* IslandRenderer::GetOrBuildComicGeo(
    std::wstring_view text,
    float fontSize,
    bool heavy) {
  if (text.empty() || !EnsureDWrite()) return nullptr;
  if (!d2dFactory_ && !EnsureD2DAndWic()) return nullptr;
  ComicGeoKey key{std::wstring(text), static_cast<int>(std::llround(fontSize * 10.0f)), heavy};
  for (const auto& e : comicCache_) {
    if (e.key == key) return &e;
  }

  DWRITE_FONT_WEIGHT weight = heavy ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD;
  float em = std::max(6.0f, fontSize);
  ComPtr<IDWriteTextLayout> layout = CreateTextLayout(
    text, em, weight, 2000.0f, 200.0f,
    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_NEAR, true, false);
  if (!layout) return nullptr;

  DWRITE_TEXT_METRICS m{};
  layout->GetMetrics(&m);
  DWRITE_LINE_METRICS lm{};
  UINT32 lineCount = 0;
  float baseline = em * fontAscentRatio_;
  if (SUCCEEDED(layout->GetLineMetrics(&lm, 1, &lineCount)) && lineCount >= 1) {
    baseline = lm.baseline;
  }

  GlyphOutlineCollector collector(d2dFactory_.Get());
  if (FAILED(layout->Draw(nullptr, &collector, 0.0f, 0.0f))) return nullptr;
  ComPtr<ID2D1Geometry> geo = collector.BuildCombinedGeometry();
  if (!geo) return nullptr;

  D2D1_RECT_F b{};
  HRESULT bHr = geo->GetBounds(nullptr, &b);
  if (FAILED(bHr) ||
      !std::isfinite(b.left) || !std::isfinite(b.top) ||
      !std::isfinite(b.right) || !std::isfinite(b.bottom) ||
      b.right <= b.left || b.bottom <= b.top) {
    return nullptr;
  }

  float ascR = fontAscentRatio_;
  float descR = fontDescentRatio_;
  if (collector.HasFontMetrics() && collector.FontMetrics().designUnitsPerEm > 0) {
    float invUpm = 1.0f / static_cast<float>(collector.FontMetrics().designUnitsPerEm);
    ascR = static_cast<float>(collector.FontMetrics().ascent) * invUpm;
    descR = static_cast<float>(collector.FontMetrics().descent) * invUpm;
  }
  float emTop = baseline - ascR * em;
  float emBot = baseline + descR * em;
  float optCy = (emTop + emBot) * 0.5f;
  float halfSpan = std::max(optCy - std::min(emTop, b.top), std::max(emBot, b.bottom) - optCy);
  float visH = std::max(1.0f, 2.0f * halfSpan);

  if (comicCache_.size() >= 64) {
    comicCache_.clear();
  }
  comicCache_.push_back(ComicGeoEntry{
    std::move(key), std::move(geo), m.widthIncludingTrailingWhitespace, visH, optCy});
  return &comicCache_.back();
}

D2D1_SIZE_F IslandRenderer::MeasureComicText(
    std::wstring_view text,
    float fontSize,
    bool heavy,
    float strokeThick,
    float shadowOffset,
    bool hasSecondary) {
  if (text.empty()) return D2D1::SizeF(0.0f, 0.0f);
  const ComicGeoEntry* entry = GetOrBuildComicGeo(text, fontSize, heavy);
  if (!entry) return D2D1::SizeF(0.0f, 0.0f);
  float pad = std::max(0.0f, strokeThick * 0.5f);
  float sh = std::max(0.0f, shadowOffset);
  float extraSh = (hasSecondary && sh > 0.0f) ? 1.1f : 0.0f;
  float totalSh = sh + extraSh;
  return D2D1::SizeF(
    std::ceil(entry->width + pad * 2.0f + totalSh),
    std::ceil(entry->height + pad * 2.0f + totalSh));
}

void IslandRenderer::DrawComicText(
    float x,
    float y,
    std::wstring_view text,
    float fontSize,
    bool heavy,
    uint32_t fillArgb,
    uint32_t strokeArgb,
    float strokeThick,
    float shadowOffset,
    bool hasSecondary,
    uint32_t secondaryArgb,
    float skewDeg) {
  if (text.empty() || !rt_) return;
  const ComicGeoEntry* entry = GetOrBuildComicGeo(text, fontSize, heavy);
  if (!entry || !entry->geo) return;

  float st = std::max(0.5f, strokeThick);
  float pad = st * 0.5f;
  float sh = std::max(0.0f, shadowOffset);
  float extraSh = (hasSecondary && sh > 0.0f) ? 1.1f : 0.0f;
  float totalSh = sh + extraSh;
  float totalH = std::ceil(entry->height + pad * 2.0f + totalSh);
  float drawY = y + (totalH - totalSh) * 0.5f - entry->optCy;

  D2D1_MATRIX_3X2_F savedTx{};
  rt_->GetTransform(&savedTx);

  D2D1_MATRIX_3X2_F baseTx = D2D1::Matrix3x2F::Translation(x + pad, drawY);
  if (std::abs(skewDeg) > 0.01f) {
    D2D1_POINT_2F center = D2D1::Point2F(x + pad + entry->width * 0.5f, drawY + entry->optCy);
    baseTx = baseTx * D2D1::Matrix3x2F::Skew(skewDeg, 0.0f, center);
  }

  // Pass 1: Secondary accent shadow (Mocha comic themes)
  if (hasSecondary && sh > 0.0f) {
    float secSh = sh + 1.1f;
    rt_->SetTransform(D2D1::Matrix3x2F::Translation(secSh, secSh) * baseTx * savedTx);
    ID2D1SolidColorBrush* secBrush = Brush(secondaryArgb);
    rt_->DrawGeometry(entry->geo.Get(), secBrush, st, roundStroke_.Get());
    rt_->FillGeometry(entry->geo.Get(), secBrush);
  }

  // Pass 2: Primary ink shadow
  if (sh > 0.0f) {
    rt_->SetTransform(D2D1::Matrix3x2F::Translation(sh, sh) * baseTx * savedTx);
    ID2D1SolidColorBrush* inkBrush = Brush(strokeArgb);
    rt_->DrawGeometry(entry->geo.Get(), inkBrush, st, roundStroke_.Get());
    rt_->FillGeometry(entry->geo.Get(), inkBrush);
  }

  // Pass 3 & 4: Ink outline + inner bright fill
  rt_->SetTransform(baseTx * savedTx);
  rt_->DrawGeometry(entry->geo.Get(), Brush(strokeArgb), st, roundStroke_.Get());
  rt_->FillGeometry(entry->geo.Get(), Brush(fillArgb));

  rt_->SetTransform(savedTx);
}

void IslandRenderer::DrawPlainText(
    const D2D1_RECT_F& rect,
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    uint32_t argb,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool tabular,
    bool ellipsis) {
  if (text.empty() || !rt_) return;
  float w = std::max(1.0f, rect.right - rect.left);
  float h = std::max(1.0f, rect.bottom - rect.top);
  ComPtr<IDWriteTextLayout> layout = CreateTextLayout(
    text, fontSize, weight, w, h, hAlign, vAlign, tabular, ellipsis);
  if (!layout) return;
  if (vAlign == DWRITE_PARAGRAPH_ALIGNMENT_CENTER &&
      fontLineGapRatio_ > 0.001f &&
      text.find_first_of(L"\r\n") == std::wstring_view::npos) {
    float emH = (fontAscentRatio_ + fontDescentRatio_) * fontSize;
    float ascH = fontAscentRatio_ * fontSize;
    layout->SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, emH, ascH);
  }
  rt_->DrawTextLayout(D2D1::Point2F(rect.left, rect.top), layout.Get(), Brush(argb), D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

ID2D1SolidColorBrush* IslandRenderer::Brush(uint32_t argb, float opacityMul) {
  solidBrush_->SetColor(ArgbToD2D(argb, opacityMul * viewOpacity_));
  return solidBrush_.Get();
}

ID2D1SolidColorBrush* IslandRenderer::StrokeBrush(uint32_t argb, float opacityMul) {
  strokeBrush_->SetColor(ArgbToD2D(argb, opacityMul * viewOpacity_));
  return strokeBrush_.Get();
}

ComPtr<ID2D1LinearGradientBrush> IslandRenderer::CreateHGrad(
    const D2D1_RECT_F& rect,
    uint32_t argb1,
    uint32_t argb2) {
  ComPtr<ID2D1LinearGradientBrush> out;
  if (!rt_) return out;
  D2D1_GRADIENT_STOP stops[2]{
    {0.0f, ArgbToD2D(argb1, viewOpacity_)},
    {1.0f, ArgbToD2D(argb2, viewOpacity_)}
  };
  ComPtr<ID2D1GradientStopCollection> coll;
  if (FAILED(rt_->CreateGradientStopCollection(stops, 2, coll.GetAddressOf()))) return out;
  float yMid = (rect.top + rect.bottom) * 0.5f;
  rt_->CreateLinearGradientBrush(
    D2D1::LinearGradientBrushProperties(D2D1::Point2F(rect.left, yMid), D2D1::Point2F(rect.right, yMid)),
    coll.Get(),
    out.GetAddressOf());
  return out;
}

void IslandRenderer::DrawRightRoundedRect(
    const D2D1_RECT_F& rect,
    float rightRadius,
    ID2D1Brush* fill,
    ID2D1Brush* stroke,
    float strokeWidth,
    bool strokeLeft) {
  if (!d2dFactory_ || !rt_) return;
  float w = rect.right - rect.left;
  float h = rect.bottom - rect.top;
  if (w <= 0.1f || h <= 0.1f) return;
  float r = std::min({rightRadius, w, h * 0.5f});

  ComPtr<ID2D1PathGeometry> geo;
  if (FAILED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) return;
  ComPtr<ID2D1GeometrySink> sink;
  if (FAILED(geo->Open(sink.GetAddressOf()))) return;

  sink->BeginFigure(D2D1::Point2F(rect.left, rect.top), D2D1_FIGURE_BEGIN_FILLED);
  sink->AddLine(D2D1::Point2F(rect.right - r, rect.top));
  if (r > 0.05f) {
    sink->AddArc(D2D1::ArcSegment(
      D2D1::Point2F(rect.right, rect.top + r),
      D2D1::SizeF(r, r),
      0.0f,
      D2D1_SWEEP_DIRECTION_CLOCKWISE,
      D2D1_ARC_SIZE_SMALL));
    sink->AddLine(D2D1::Point2F(rect.right, rect.bottom - r));
    sink->AddArc(D2D1::ArcSegment(
      D2D1::Point2F(rect.right - r, rect.bottom),
      D2D1::SizeF(r, r),
      0.0f,
      D2D1_SWEEP_DIRECTION_CLOCKWISE,
      D2D1_ARC_SIZE_SMALL));
  } else {
    sink->AddLine(D2D1::Point2F(rect.right, rect.bottom));
  }
  sink->AddLine(D2D1::Point2F(rect.left, rect.bottom));
  sink->EndFigure(D2D1_FIGURE_END_CLOSED);
  sink->Close();

  if (fill) {
    rt_->FillGeometry(geo.Get(), fill);
  }
  if (stroke && strokeWidth > 0.0f) {
    if (strokeLeft) {
      rt_->DrawGeometry(geo.Get(), stroke, strokeWidth);
    } else {
      // Open path without left edge (matches BorderThickness="0,1,1,1")
      ComPtr<ID2D1PathGeometry> borderGeo;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(borderGeo.GetAddressOf()))) {
        ComPtr<ID2D1GeometrySink> bs;
        if (SUCCEEDED(borderGeo->Open(bs.GetAddressOf()))) {
          float half = strokeWidth * 0.5f;
          float t = rect.top + half;
          float b = rect.bottom - half;
          float rr = rect.right - half;
          float ar = std::max(0.0f, r - half);
          bs->BeginFigure(D2D1::Point2F(rect.left, t), D2D1_FIGURE_BEGIN_HOLLOW);
          bs->AddLine(D2D1::Point2F(rr - ar, t));
          if (ar > 0.05f) {
            bs->AddArc(D2D1::ArcSegment(
              D2D1::Point2F(rr, t + ar),
              D2D1::SizeF(ar, ar),
              0.0f,
              D2D1_SWEEP_DIRECTION_CLOCKWISE,
              D2D1_ARC_SIZE_SMALL));
            bs->AddLine(D2D1::Point2F(rr, b - ar));
            bs->AddArc(D2D1::ArcSegment(
              D2D1::Point2F(rr - ar, b),
              D2D1::SizeF(ar, ar),
              0.0f,
              D2D1_SWEEP_DIRECTION_CLOCKWISE,
              D2D1_ARC_SIZE_SMALL));
          } else {
            bs->AddLine(D2D1::Point2F(rr, b));
          }
          bs->AddLine(D2D1::Point2F(rect.left, b));
          bs->EndFigure(D2D1_FIGURE_END_OPEN);
          bs->Close();
          rt_->DrawGeometry(borderGeo.Get(), stroke, strokeWidth);
        }
      }
    }
  }
}

ComPtr<ID2D1PathGeometry> IslandRenderer::BuildChamferedGeometry(
    const D2D1_RECT_F& rect,
    float chamfer) const {
  ComPtr<ID2D1PathGeometry> geo;
  if (!d2dFactory_) return geo;
  float w = rect.right - rect.left;
  float h = rect.bottom - rect.top;
  if (w <= 0.5f || h <= 0.5f) return geo;
  float c = std::clamp(chamfer, 0.0f, std::min(w, h) * 0.46f);
  if (FAILED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) return ComPtr<ID2D1PathGeometry>{};
  ComPtr<ID2D1GeometrySink> sink;
  if (FAILED(geo->Open(sink.GetAddressOf()))) return ComPtr<ID2D1PathGeometry>{};

  sink->BeginFigure(D2D1::Point2F(rect.left, rect.top), D2D1_FIGURE_BEGIN_FILLED);
  sink->AddLine(D2D1::Point2F(rect.right - c, rect.top));
  if (c > 0.05f) {
    sink->AddLine(D2D1::Point2F(rect.right, rect.top + c));
  }
  sink->AddLine(D2D1::Point2F(rect.right, rect.bottom));
  sink->AddLine(D2D1::Point2F(rect.left + c, rect.bottom));
  if (c > 0.05f) {
    sink->AddLine(D2D1::Point2F(rect.left, rect.bottom - c));
  }
  sink->EndFigure(D2D1_FIGURE_END_CLOSED);
  sink->Close();
  return geo;
}

void IslandRenderer::DrawDiamond(
    D2D1_POINT_2F center,
    float radius,
    uint32_t fillArgb,
    float fillOpMul,
    uint32_t strokeArgb,
    float strokeW) {
  if (!d2dFactory_ || !rt_ || radius <= 0.1f) return;
  ComPtr<ID2D1PathGeometry> geo;
  if (FAILED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) return;
  ComPtr<ID2D1GeometrySink> sink;
  if (FAILED(geo->Open(sink.GetAddressOf()))) return;

  sink->BeginFigure(D2D1::Point2F(center.x, center.y - radius), D2D1_FIGURE_BEGIN_FILLED);
  sink->AddLine(D2D1::Point2F(center.x + radius, center.y));
  sink->AddLine(D2D1::Point2F(center.x, center.y + radius));
  sink->AddLine(D2D1::Point2F(center.x - radius, center.y));
  sink->EndFigure(D2D1_FIGURE_END_CLOSED);
  sink->Close();

  if ((fillArgb >> 24) != 0 && fillOpMul > 0.001f) {
    rt_->FillGeometry(geo.Get(), Brush(fillArgb, fillOpMul));
  }
  if (strokeW > 0.05f && (strokeArgb >> 24) != 0) {
    rt_->DrawGeometry(geo.Get(), StrokeBrush(strokeArgb), strokeW);
  }
}

void IslandRenderer::DrawComicHazardStripe(
    const D2D1_RECT_F& innerRect,
    float topRightChamfer,
    float stripeH,
    uint32_t colorA,
    uint32_t colorB,
    uint32_t inkRuleColor) {
  if (!d2dFactory_ || !rt_) return;
  float w = innerRect.right - innerRect.left;
  float h = std::min(stripeH, innerRect.bottom - innerRect.top);
  if (w <= 2.0f || h <= 0.5f) return;

  float c = std::clamp(topRightChamfer, 0.0f, w * 0.45f);
  float topRightX = innerRect.right - c;
  float botY = innerRect.top + h;
  float botRightX = std::min(innerRect.right, topRightX + h);

  // Base fill of the hazard bar (colorB) clipped to top-right chamfer
  {
    ComPtr<ID2D1PathGeometry> baseGeo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(baseGeo.GetAddressOf()))) {
      ComPtr<ID2D1GeometrySink> s;
      if (SUCCEEDED(baseGeo->Open(s.GetAddressOf()))) {
        s->BeginFigure(D2D1::Point2F(innerRect.left, innerRect.top), D2D1_FIGURE_BEGIN_FILLED);
        s->AddLine(D2D1::Point2F(topRightX, innerRect.top));
        s->AddLine(D2D1::Point2F(botRightX, botY));
        s->AddLine(D2D1::Point2F(innerRect.left, botY));
        s->EndFigure(D2D1_FIGURE_END_CLOSED);
        s->Close();
        rt_->FillGeometry(baseGeo.Get(), Brush(colorB));
      }
    }
  }

  // -45deg diagonal colorA bands (bandW = 8 DIP, period = 16 DIP) clipped analytically
  const float bandW = 8.0f;
  const float period = 16.0f;
  for (float xStart = innerRect.left - h; xStart < botRightX + bandW; xStart += period) {
    float t0 = std::clamp(xStart, innerRect.left, topRightX);
    float t1 = std::clamp(xStart + bandW, innerRect.left, topRightX);
    float b0 = std::clamp(xStart + h, innerRect.left, botRightX);
    float b1 = std::clamp(xStart + bandW + h, innerRect.left, botRightX);
    if (t1 <= t0 + 0.05f && b1 <= b0 + 0.05f) continue;

    ComPtr<ID2D1PathGeometry> segGeo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(segGeo.GetAddressOf()))) {
      ComPtr<ID2D1GeometrySink> s;
      if (SUCCEEDED(segGeo->Open(s.GetAddressOf()))) {
        s->BeginFigure(D2D1::Point2F(t0, innerRect.top), D2D1_FIGURE_BEGIN_FILLED);
        s->AddLine(D2D1::Point2F(t1, innerRect.top));
        s->AddLine(D2D1::Point2F(b1, botY));
        s->AddLine(D2D1::Point2F(b0, botY));
        s->EndFigure(D2D1_FIGURE_END_CLOSED);
        s->Close();
        rt_->FillGeometry(segGeo.Get(), Brush(colorA));
      }
    }
  }

  // Bottom 1.2 DIP ink separator line
  float ruleY = botY + 0.5f;
  float ruleRightX = std::min(innerRect.right, topRightX + h + 0.5f);
  rt_->DrawLine(
    D2D1::Point2F(innerRect.left, ruleY),
    D2D1::Point2F(ruleRightX, ruleY),
    Brush(inkRuleColor),
    1.2f);
}

void IslandRenderer::DrawIconBolt(const D2D1_RECT_F& box, uint32_t fillArgb) {
  if (!d2dFactory_ || !rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  ComPtr<ID2D1PathGeometry> geo;
  if (FAILED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) return;
  ComPtr<ID2D1GeometrySink> s;
  if (FAILED(geo->Open(s.GetAddressOf()))) return;
  s->BeginFigure(pt(13.0f, 2.0f), D2D1_FIGURE_BEGIN_FILLED);
  s->AddLine(pt(4.0f, 14.0f));
  s->AddLine(pt(11.0f, 14.0f));
  s->AddLine(pt(10.0f, 22.0f));
  s->AddLine(pt(19.0f, 10.0f));
  s->AddLine(pt(12.0f, 10.0f));
  s->EndFigure(D2D1_FIGURE_END_CLOSED);
  s->Close();
  rt_->FillGeometry(geo.Get(), Brush(fillArgb));
}

void IslandRenderer::DrawIconQuota(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!d2dFactory_ || !rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  float sw = 2.2f * sx;
  ID2D1SolidColorBrush* br = Brush(fgArgb);

  ComPtr<ID2D1PathGeometry> arcGeo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(arcGeo.GetAddressOf()))) {
    ComPtr<ID2D1GeometrySink> s;
    if (SUCCEEDED(arcGeo->Open(s.GetAddressOf()))) {
      s->BeginFigure(pt(4.5f, 17.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddArc(D2D1::ArcSegment(
        pt(19.5f, 17.0f),
        D2D1::SizeF(8.5f * sx, 8.5f * sy),
        0.0f,
        D2D1_SWEEP_DIRECTION_CLOCKWISE,
        D2D1_ARC_SIZE_LARGE));
      s->EndFigure(D2D1_FIGURE_END_OPEN);
      s->Close();
      rt_->DrawGeometry(arcGeo.Get(), br, sw, roundStroke_.Get());
    }
  }
  rt_->DrawLine(pt(12.0f, 16.0f), pt(16.0f, 10.5f), br, sw, roundStroke_.Get());
  rt_->FillEllipse(D2D1::Ellipse(pt(12.0f, 16.0f), 1.6f * sx, 1.6f * sy), br);
}

void IslandRenderer::DrawIconHostOnly(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  ID2D1SolidColorBrush* br = Brush(fgArgb);

  D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(
    D2D1::RectF(box.left + 3.5f * sx, box.top + 3.5f * sy, box.left + 20.5f * sx, box.top + 20.5f * sy),
    2.0f * sx, 2.0f * sy);
  rt_->DrawRoundedRectangle(rr, br, 2.1f * sx, roundStroke_.Get());
  rt_->DrawLine(pt(3.5f, 9.0f), pt(20.5f, 9.0f), br, 2.1f * sx, roundStroke_.Get());
  rt_->DrawLine(pt(8.5f, 14.5f), pt(15.5f, 14.5f), br, 2.8f * sx, roundStroke_.Get());
}

void IslandRenderer::DrawIconPin(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!d2dFactory_ || !rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  float sw = 2.2f * sx;
  ID2D1SolidColorBrush* br = Brush(fgArgb);

  rt_->DrawLine(pt(12.0f, 17.0f), pt(12.0f, 22.0f), br, sw, roundStroke_.Get());
  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) {
    ComPtr<ID2D1GeometrySink> s;
    if (SUCCEEDED(geo->Open(s.GetAddressOf()))) {
      s->BeginFigure(pt(7.0f, 17.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddLine(pt(17.0f, 17.0f));
      s->AddLine(pt(15.5f, 12.5f));
      s->AddLine(pt(15.5f, 6.0f));
      s->AddArc(D2D1::ArcSegment(pt(14.5f, 5.0f), D2D1::SizeF(1.0f * sx, 1.0f * sy), 0.0f,
                                 D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
      s->AddLine(pt(9.5f, 5.0f));
      s->AddArc(D2D1::ArcSegment(pt(8.5f, 6.0f), D2D1::SizeF(1.0f * sx, 1.0f * sy), 0.0f,
                                 D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
      s->AddLine(pt(8.5f, 12.5f));
      s->EndFigure(D2D1_FIGURE_END_CLOSED);
      s->Close();
      rt_->DrawGeometry(geo.Get(), br, sw, roundStroke_.Get());
    }
  }
}

void IslandRenderer::DrawIconTheme(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!d2dFactory_ || !rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  ID2D1SolidColorBrush* br = Brush(fgArgb);

  rt_->DrawEllipse(D2D1::Ellipse(pt(12.0f, 12.0f), 9.0f * sx, 9.0f * sy), br, 2.2f * sx);
  ComPtr<ID2D1PathGeometry> halfGeo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(halfGeo.GetAddressOf()))) {
    ComPtr<ID2D1GeometrySink> s;
    if (SUCCEEDED(halfGeo->Open(s.GetAddressOf()))) {
      s->BeginFigure(pt(12.0f, 3.0f), D2D1_FIGURE_BEGIN_FILLED);
      s->AddArc(D2D1::ArcSegment(pt(12.0f, 21.0f), D2D1::SizeF(9.0f * sx, 9.0f * sy), 0.0f,
                                 D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
      s->EndFigure(D2D1_FIGURE_END_CLOSED);
      s->Close();
      rt_->FillGeometry(halfGeo.Get(), br);
    }
  }
}

void IslandRenderer::DrawIconRefresh(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!d2dFactory_ || !rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  float sw = 2.2f * sx;
  ID2D1SolidColorBrush* br = Brush(fgArgb);

  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(geo.GetAddressOf()))) {
    ComPtr<ID2D1GeometrySink> s;
    if (SUCCEEDED(geo->Open(s.GetAddressOf()))) {
      // M4 4v5h5
      s->BeginFigure(pt(4.0f, 4.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddLine(pt(4.0f, 9.0f));
      s->AddLine(pt(9.0f, 9.0f));
      s->EndFigure(D2D1_FIGURE_END_OPEN);

      // M20 20v-5h-5
      s->BeginFigure(pt(20.0f, 20.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddLine(pt(20.0f, 15.0f));
      s->AddLine(pt(15.0f, 15.0f));
      s->EndFigure(D2D1_FIGURE_END_OPEN);

      // M20 9 A8 8 0 0 0 5.6 5.6 L4 9
      s->BeginFigure(pt(20.0f, 9.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddArc(D2D1::ArcSegment(pt(5.6f, 5.6f), D2D1::SizeF(8.0f * sx, 8.0f * sy), 0.0f,
                                 D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
      s->AddLine(pt(4.0f, 9.0f));
      s->EndFigure(D2D1_FIGURE_END_OPEN);

      // M20 15 l-1.6 3.4 A8 8 0 0 1 4 15
      s->BeginFigure(pt(20.0f, 15.0f), D2D1_FIGURE_BEGIN_HOLLOW);
      s->AddLine(pt(18.4f, 18.4f));
      s->AddArc(D2D1::ArcSegment(pt(4.0f, 15.0f), D2D1::SizeF(8.0f * sx, 8.0f * sy), 0.0f,
                                 D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
      s->EndFigure(D2D1_FIGURE_END_OPEN);

      s->Close();
      rt_->DrawGeometry(geo.Get(), br, sw, roundStroke_.Get());
    }
  }
}

void IslandRenderer::DrawIconClose(const D2D1_RECT_F& box, uint32_t fgArgb) {
  if (!rt_) return;
  float sx = (box.right - box.left) / 24.0f;
  float sy = (box.bottom - box.top) / 24.0f;
  auto pt = [&](float x, float y) { return D2D1::Point2F(box.left + x * sx, box.top + y * sy); };
  float sw = 2.5f * sx;
  ID2D1SolidColorBrush* br = Brush(fgArgb);
  rt_->DrawLine(pt(6.0f, 6.0f), pt(18.0f, 18.0f), br, sw, roundStroke_.Get());
  rt_->DrawLine(pt(18.0f, 6.0f), pt(6.0f, 18.0f), br, sw, roundStroke_.Get());
}

IslandRenderer::ExpandedLayout IslandRenderer::BuildExpandedLayout(const IslandState& state) {
  ExpandedLayout lay{};
  const ThemeDef& t = state.CurrentTheme();
  bool isZh = state.IsZh();
  bool isComic = t.isComic;
  if (isComic) {
    lay.expTop = 24.0f;
  }

  float x0 = lay.expLeft;
  float y = lay.expTop;
  float w = lay.expW;

  // Row 0: Top micro control strip
  std::wstring afText = state.autoFollow ? GetUiText("autoFollow", isZh) : GetUiText("locked", isZh);
  std::wstring kaText = state.keepaliveOn ? GetUiText("keepOn", isZh) : GetUiText("keepOff", isZh);
  std::wstring kaMaxText = L"\u00D7" + std::to_wstring(state.keepaliveMax);

  D2D1_SIZE_F afSz = isComic
    ? MeasureComicText(afText, 10.5f, false, 1.8f, 0.9f, false)
    : MeasureText(afText, 10.5f, DWRITE_FONT_WEIGHT_BOLD);
  D2D1_SIZE_F kaSz = isComic
    ? MeasureComicText(kaText, 10.5f, false, 1.8f, 0.9f, false)
    : MeasureText(kaText, 10.5f, DWRITE_FONT_WEIGHT_BOLD);
  D2D1_SIZE_F kaMaxSz = MeasureText(kaMaxText, 10.5f, DWRITE_FONT_WEIGHT_BOLD, true);

  float chipBorder = isComic ? 1.6f : 1.2f;
  float afW = std::ceil(afSz.width + 11.0f + chipBorder * 2.0f);
  float afH = 20.0f;
  float kaToggleW = std::ceil(kaSz.width + 10.0f);
  float kaMaxW = std::ceil(kaMaxSz.width + 2.0f);
  float kaGroupW = kaToggleW + 1.0f + 14.0f + kaMaxW + 14.0f + chipBorder * 2.0f;
  float kaGroupH = 20.0f;

  float row0H = std::max({20.0f, afH, kaGroupH});
  lay.row0Rect = D2D1::RectF(x0, y, x0 + w, y + row0H);

  float afTop = y + (row0H - afH) * 0.5f;
  lay.autoFollowRect = D2D1::RectF(x0, afTop, x0 + afW, afTop + afH);

  float kgLeft = lay.autoFollowRect.right + 4.0f;
  float kgTop = y + (row0H - kaGroupH) * 0.5f;
  lay.keepGroupRect = D2D1::RectF(kgLeft, kgTop, kgLeft + kaGroupW, kgTop + kaGroupH);

  float kx = kgLeft + chipBorder;
  float kyInnerTop = kgTop + chipBorder;
  float kyInnerBot = kgTop + kaGroupH - chipBorder;
  lay.keepToggleRect = D2D1::RectF(kx, kyInnerTop, kx + kaToggleW, kyInnerBot);
  kx += kaToggleW;
  float sepTop = kgTop + (kaGroupH - 12.0f) * 0.5f;
  lay.keepSepRect = D2D1::RectF(kx, sepTop, kx + 1.0f, sepTop + 12.0f);
  kx += 1.0f;
  lay.keepMinusRect = D2D1::RectF(kx, kyInnerTop, kx + 14.0f, kyInnerBot);
  kx += 14.0f;
  lay.keepMaxRect = D2D1::RectF(kx, kyInnerTop, kx + kaMaxW, kyInnerBot);
  kx += kaMaxW;
  lay.keepPlusRect = D2D1::RectF(kx, kyInnerTop, kx + 14.0f, kyInnerBot);

  // Right icon buttons (20x20, 2 DIP gap)
  float iconTop = y + (row0H - 20.0f) * 0.5f;
  float rx = x0 + w;
  auto allocRightIcon = [&](D2D1_RECT_F& out) {
    out = D2D1::RectF(rx - 20.0f, iconTop, rx, iconTop + 20.0f);
    rx -= 22.0f;
  };
  allocRightIcon(lay.closeBtnRect);
  allocRightIcon(lay.refreshBtnRect);
  allocRightIcon(lay.themeBtnRect);
  allocRightIcon(lay.lockExpandRect);
  allocRightIcon(lay.hostOnlyRect);
  lay.showQuotaToggle = state.quotaAvailable;
  if (lay.showQuotaToggle) {
    allocRightIcon(lay.quotaToggleRect);
  }

  y += row0H + 8.0f;

  // Row 1: HeroBox
  float heroPadL = 10.0f, heroPadT = 7.0f, heroPadR = 10.0f, heroPadB = 8.0f;
  float heroBtL = isComic ? 5.0f : 1.3f;
  float heroBtT = isComic ? 2.2f : 1.3f;
  float heroBtR = isComic ? 2.2f : 1.3f;
  float heroBtB = isComic ? 2.2f : 1.3f;

  float hx = x0 + heroBtL + heroPadL;
  float hw = w - heroBtL - heroBtR - heroPadL - heroPadR;

  int winK = std::max(1, static_cast<int>(std::llround(static_cast<double>(state.windowTokens) / 1000.0)));
  std::wstring heroTokStr = (state.hasUsage ? FormatCompactTokens(state.contextTokens) : L"0") + L" / " + std::to_wstring(winK) + L"k";
  std::wstring heroPctStr = std::to_wstring(std::clamp(state.contextPct, 0, 100)) + L"%";
  std::wstring wmStr = (state.watermark == "critical") ? GetUiText("wmCrit", isZh)
                     : (state.watermark == "warn") ? GetUiText("wmWarn", isZh)
                     : GetUiText("wmOk", isZh);

  D2D1_SIZE_F lblSz = MeasureText(L"CONTEXT", 10.0f, isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD);
  D2D1_SIZE_F tokSz = isComic
    ? MeasureComicText(heroTokStr, 15.5f, true, 2.8f, 1.4f, t.HasComicSecondaryShadow())
    : MeasureText(heroTokStr, 15.5f, DWRITE_FONT_WEIGHT_BOLD, true);
  D2D1_SIZE_F pctSz = isComic
    ? MeasureComicText(heroPctStr, 12.0f, true, 2.4f, 1.2f, t.HasComicSecondaryShadow())
    : MeasureText(heroPctStr, 10.5f, DWRITE_FONT_WEIGHT_BOLD, true);
  D2D1_SIZE_F wmSz = isComic
    ? MeasureComicText(wmStr, 10.0f, false, 2.0f, 0.9f, false)
    : MeasureText(wmStr, 10.0f, DWRITE_FONT_WEIGHT_BOLD);

  float badgeH = 20.0f;
  float pctPillW = isComic ? std::ceil(pctSz.width + 4.0f) : std::ceil(pctSz.width + 12.0f + 2.0f);
  float pctPillH = badgeH;
  float wmPillW = std::ceil(wmSz.width + 12.0f + 2.0f);
  float wmPillH = badgeH;

  float headerH = std::max({lblSz.height, tokSz.height, pctPillH, wmPillH, 20.0f});
  float hy = y + heroBtT + heroPadT;
  lay.heroHeaderRect = D2D1::RectF(hx, hy, hx + hw, hy + headerH);

  float lblTop = hy + (headerH - lblSz.height) * 0.5f;
  lay.heroLabelRect = D2D1::RectF(hx, lblTop, hx + std::ceil(lblSz.width), lblTop + lblSz.height);
  float tokLeft = lay.heroLabelRect.right + 6.0f;
  float tokTop = hy + (headerH - tokSz.height) * 0.5f;
  lay.heroTokensRect = D2D1::RectF(tokLeft, tokTop, tokLeft + std::ceil(tokSz.width), tokTop + tokSz.height);

  float wmLeft = hx + hw - wmPillW;
  float wmTop = hy + (headerH - wmPillH) * 0.5f;
  lay.wmPillRect = D2D1::RectF(wmLeft, wmTop, wmLeft + wmPillW, wmTop + wmPillH);

  float pctLeft = wmLeft - (isComic ? 6.0f : 4.0f) - pctPillW;
  float pctTop = hy + (headerH - pctPillH) * 0.5f;
  lay.pctPillRect = D2D1::RectF(pctLeft, pctTop, pctLeft + pctPillW, pctTop + pctPillH);

  float thermTop = hy + headerH + 6.0f;
  float thermH = isComic ? 15.0f : 17.0f;
  lay.heroThermRect = D2D1::RectF(hx, thermTop, hx + hw, thermTop + thermH);
  lay.heroTubeInnerW = isComic ? std::max(100.0f, hw - 4.4f) : std::max(100.0f, hw - 13.3f);

  float heroInnerEndY = thermTop + thermH;
  lay.showSubtitle = state.HasVisibleSubtitle();
  if (lay.showSubtitle) {
    D2D1_SIZE_F subSz = MeasureText(L"Ag", 9.5f, DWRITE_FONT_WEIGHT_MEDIUM);
    float subH = std::max(13.0f, std::ceil(subSz.height));
    float subTop = heroInnerEndY + 5.0f;
    lay.subtitleRect = D2D1::RectF(hx, subTop, hx + hw, subTop + subH);
    heroInnerEndY = subTop + subH;
  }

  float heroBot = heroInnerEndY + heroPadB + heroBtB;
  lay.heroBoxRect = D2D1::RectF(x0, y, x0 + w, heroBot);
  y = heroBot + 8.0f;

  // Row 2: Prompt Cache TTL Row (Margin 2,0,2,9)
  float ttlX = x0 + 2.0f;
  float ttlW = w - 4.0f;
  D2D1_SIZE_F ttlSz = MeasureText(L"TTL", 10.5f, isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD);
  float ttlHdrH = std::max(14.0f, std::ceil(ttlSz.height));
  lay.ttlHeaderRect = D2D1::RectF(ttlX, y, ttlX + ttlW, y + ttlHdrH);
  float ttlTrackTop = y + ttlHdrH + 4.0f;
  lay.ttlTrackRect = D2D1::RectF(ttlX, ttlTrackTop, ttlX + ttlW, ttlTrackTop + 5.5f);
  lay.ttlTrackInnerW = std::max(100.0f, ttlW - 2.0f);
  y = ttlTrackTop + 5.5f + 9.0f;

  // Row 3: Quota Row (optional)
  lay.showQuotaRow = state.ShouldShowQuotaRow();
  if (lay.showQuotaRow) {
    D2D1_SIZE_F qSz = MeasureText(L"5h 94%", 9.5f, isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD);
    float qHdrH = std::max(13.0f, std::ceil(qSz.height));
    float qInnerH = qHdrH + 3.5f + 4.5f;
    float qRowH = qInnerH + 5.0f + 6.0f + 2.0f; // padding 7,5,7,6 + border 1*2
    lay.quotaRowRect = D2D1::RectF(x0, y, x0 + w, y + qRowH);

    float qInnerL = x0 + 8.0f;
    float qInnerR = x0 + w - 8.0f;
    float qInnerT = y + 6.0f;
    float qInnerB = y + 6.0f + qInnerH;
    float colW = (qInnerR - qInnerL - 10.0f) * 0.5f;
    lay.quota5hColRect = D2D1::RectF(qInnerL, qInnerT, qInnerL + colW, qInnerB);
    lay.quotaWkColRect = D2D1::RectF(qInnerL + colW + 10.0f, qInnerT, qInnerR, qInnerB);

    y += qRowH + 8.0f;
  }

  // Row 4: Action buttons (3 equal cols, 6 DIP gap, height 28)
  float btnW = (w - 12.0f) / 3.0f;
  float btnH = 28.0f;
  lay.copyPromptRect = D2D1::RectF(x0, y, x0 + btnW, y + btnH);
  lay.copyBriefRect = D2D1::RectF(x0 + btnW + 6.0f, y, x0 + btnW * 2.0f + 6.0f, y + btnH);
  lay.copyCompactRect = D2D1::RectF(x0 + (btnW + 6.0f) * 2.0f, y, x0 + w, y + btnH);
  y += btnH;

  lay.totalH = y - lay.expTop;
  return lay;
}

LayoutMetrics IslandRenderer::ComputeLayoutMetrics(const IslandState& state) {
  LayoutMetrics m{};
  const ThemeDef& t = state.CurrentTheme();
  ExpandedLayout lay = BuildExpandedLayout(state);
  double bt = t.borderThick * 2.0;
  double topPad = static_cast<double>(lay.expTop - 12.0f);
  double needed = std::ceil(static_cast<double>(lay.totalH) + topPad + 12.0 + bt + 2.0);
  m.cardH = std::max(160.0, needed);
  m.minWinH = std::max(256.0, std::ceil(m.cardH + 44.0));
  m.pillTubeInnerW = static_cast<double>(lastPillTubeInnerW_);
  m.heroTubeInnerW = static_cast<double>(lay.heroTubeInnerW);
  m.ttlTrackInnerW = static_cast<double>(lay.ttlTrackInnerW);
  return m;
}

void IslandRenderer::DrawPillView(const IslandState& state, const MorphFrame& morph, int64_t nowMs) {
  if (morph.pillOpacity <= 0.005 || !rt_) return;

  const ThemeDef& t = state.CurrentTheme();
  bool isComic = t.isComic;

  const float x0 = 81.0f;
  const float y0 = 12.0f;
  const float w = 248.0f;
  const float h = 36.0f;
  const float cy = y0 + h * 0.5f;

  D2D1_MATRIX_3X2_F savedTx{};
  rt_->GetTransform(&savedTx);

  float ps = static_cast<float>(morph.pillScale);
  D2D1_MATRIX_3X2_F scaleTx = D2D1::Matrix3x2F::Scale(ps, ps, D2D1::Point2F(x0 + w * 0.5f, cy));
  rt_->SetTransform(scaleTx * savedTx);

  uint32_t dotColor = (state.watermark == "critical") ? t.critColor
                    : (state.watermark == "warn") ? t.warnColor
                    : t.okColor;
  uint32_t fill1 = (state.watermark == "critical") ? t.fillCrit1
                 : (state.watermark == "warn") ? t.fillWarn1
                 : t.fillOk1;
  uint32_t fill2 = (state.watermark == "critical") ? t.fillCrit2
                 : (state.watermark == "warn") ? t.fillWarn2
                 : t.fillOk2;

  // Col 0: Status dot / 45deg diamond shield beacon + busy halo (13x13, Margin -2,0,4,0 -> footprint 15)
  float dotCx = x0 - 2.0f + 6.5f;
  if (isComic) {
    if (morph.haloOpacity > 0.005) {
      float haloR = 6.2f * static_cast<float>(morph.haloScale);
      DrawDiamond(D2D1::Point2F(dotCx, cy), haloR, dotColor, static_cast<float>(morph.haloOpacity), 0, 0.0f);
    }
    DrawDiamond(D2D1::Point2F(dotCx, cy), 4.5f, dotColor, 1.0f, t.ComicInkColor(), 1.5f);
  } else {
    if (morph.haloOpacity > 0.005) {
      float haloR = 5.5f * static_cast<float>(morph.haloScale);
      rt_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(dotCx, cy), haloR, haloR),
                       Brush(dotColor, static_cast<float>(morph.haloOpacity)));
    }
    rt_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(dotCx, cy), 3.75f, 3.75f), Brush(dotColor));
  }

  // Col 1: Tokens + Pct
  float curX = x0 + 15.0f;
  std::wstring tokStr = state.hasUsage ? FormatCompactTokens(state.contextTokens) : L"--";
  std::wstring pctStr = state.hasUsage ? (std::to_wstring(std::clamp(state.contextPct, 0, 100)) + L"%") : L"";

  if (isComic) {
    D2D1_SIZE_F tokSz = MeasureComicText(tokStr, 12.5f, true, 2.2f, 1.0f, t.HasComicSecondaryShadow());
    DrawComicText(
      curX, cy - tokSz.height * 0.5f, tokStr, 12.5f, true,
      t.ComicHeroFillColor(), t.ComicInkColor(), 2.2f, 1.0f,
      t.HasComicSecondaryShadow(), t.ComicSecondaryShadowColor(), 0.0f);
    curX += tokSz.width;
  } else {
    D2D1_SIZE_F tokSz = MeasureText(tokStr, 12.5f, DWRITE_FONT_WEIGHT_BOLD, true);
    DrawPlainText(
      D2D1::RectF(curX, y0, curX + std::ceil(tokSz.width) + 2.0f, y0 + h),
      tokStr, 12.5f, DWRITE_FONT_WEIGHT_BOLD, t.textPrimary,
      DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);
    curX += std::ceil(tokSz.width);
  }

  if (!pctStr.empty()) {
    curX += 4.0f;
    DWRITE_FONT_WEIGHT pctWeight = isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_MEDIUM;
    D2D1_SIZE_F pctSz = MeasureText(pctStr, 10.5f, pctWeight, true);
    DrawPlainText(
      D2D1::RectF(curX, y0, curX + std::ceil(pctSz.width) + 2.0f, y0 + h),
      pctStr, 10.5f, pctWeight, t.textMuted,
      DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);
    curX += std::ceil(pctSz.width);
  }

  // Right-side columns measured right-to-left: Col 5 (bolt), Col 4 (TTL), Col 3 (divider)
  float rightX = x0 + w;

  // Col 5: Keepalive bolt 11x11, Margin(6,0,0,0)
  D2D1_RECT_F boltBox = D2D1::RectF(rightX - 11.0f, cy - 5.5f, rightX, cy + 5.5f);
  DrawIconBolt(boltBox, state.keepaliveOn ? t.keepOnFg : t.textMuted);
  rightX -= (11.0f + 6.0f);

  // Col 4: TTL prefix + TTL text
  int liveTtl = state.ComputeLiveTtl(nowMs);
  std::wstring ttlStr = (liveTtl < 0) ? L"--:--" : (liveTtl == 0 ? L"00:00" : FormatTtl(liveTtl));
  uint32_t ttlColor = (liveTtl < 0) ? t.textMuted
                    : (liveTtl <= 45) ? t.ttlCrit
                    : (liveTtl <= 90) ? t.ttlWarn
                    : t.ttlOk;
  DWRITE_FONT_WEIGHT ttlWeight = isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD;
  D2D1_SIZE_F ttlTextSz = MeasureText(ttlStr, 11.5f, ttlWeight, true);
  float ttlTextW = std::ceil(ttlTextSz.width);
  DrawPlainText(
    D2D1::RectF(rightX - ttlTextW - 1.0f, y0, rightX + 1.0f, y0 + h),
    ttlStr, 11.5f, ttlWeight, ttlColor,
    DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);
  rightX -= ttlTextW;

  D2D1_SIZE_F ttlPfxSz = MeasureText(L"TTL", 9.5f, DWRITE_FONT_WEIGHT_MEDIUM);
  float ttlPfxW = std::ceil(ttlPfxSz.width);
  rightX -= 4.0f;
  DrawPlainText(
    D2D1::RectF(rightX - ttlPfxW - 1.0f, y0, rightX + 1.0f, y0 + h),
    L"TTL", 9.5f, DWRITE_FONT_WEIGHT_MEDIUM, t.textMuted,
    DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, false);
  rightX -= ttlPfxW;

  // Col 3: Divider 1x11, Margin(0,0,8,0)
  rightX -= 8.0f;
  rt_->FillRectangle(D2D1::RectF(rightX - 1.0f, cy - 5.5f, rightX, cy + 5.5f), Brush(t.divider));
  rightX -= 1.0f;

  // Col 2: Mini horizontal gauge (Segmented Battle HUD Shield Bar for comic, Thermometer for others)
  float thermL = curX + 8.0f;
  float thermR = rightX - 8.0f;
  float thermW = thermR - thermL;
  if (thermW > 18.0f) {
    if (isComic) {
      uint32_t inkCol = t.ComicInkColor();
      D2D1_RECT_F outerBar = D2D1::RectF(thermL, cy - 4.5f, thermR, cy + 4.5f);
      rt_->FillRoundedRectangle(D2D1::RoundedRect(outerBar, 2.0f, 2.0f), Brush(inkCol));
      D2D1_RECT_F slotRect = D2D1::RectF(thermL + 2.0f, cy - 2.5f, thermR - 2.0f, cy + 2.5f);
      rt_->FillRectangle(slotRect, Brush(t.trackBg));

      float innerW = std::max(4.0f, slotRect.right - slotRect.left);
      lastPillTubeInnerW_ = innerW;
      float fillW = std::clamp(static_cast<float>(morph.pillFillW), 0.0f, innerW);
      if (fillW > 0.3f) {
        D2D1_RECT_F fillRect = D2D1::RectF(slotRect.left, slotRect.top, slotRect.left + fillW, slotRect.bottom);
        ComPtr<ID2D1LinearGradientBrush> grad = CreateHGrad(fillRect, fill1, fill2);
        if (grad) {
          rt_->FillRectangle(fillRect, grad.Get());
        } else {
          rt_->FillRectangle(fillRect, Brush(fill1));
        }
        // Cel-shaded top highlight & bottom shade
        rt_->FillRectangle(D2D1::RectF(fillRect.left, fillRect.top, fillRect.right, fillRect.top + 1.3f), Brush(0x58FFFFFFu));
        rt_->FillRectangle(D2D1::RectF(fillRect.left, fillRect.bottom - 1.3f, fillRect.right, fillRect.bottom), Brush(0x48000000u));
        if (fillW < innerW - 1.0f) {
          rt_->FillRectangle(D2D1::RectF(fillRect.right, slotRect.top, std::min(slotRect.right, fillRect.right + 1.6f), slotRect.bottom), Brush(inkCol));
        }
      }

      // Segmented battle HUD vertical dividers every 10 DIPs
      for (float sxDiv = slotRect.left + 10.0f; sxDiv < slotRect.right - 2.5f; sxDiv += 10.0f) {
        rt_->FillRectangle(D2D1::RectF(sxDiv, slotRect.top, sxDiv + 1.3f, slotRect.bottom), Brush(0x70000000u));
      }
    } else {
      float thermTop = cy - 5.5f;
      // PillTrack: Margin(7,0,0,0), Height=6, right radius 3, Border 0,1,1,1
      D2D1_RECT_F trackRect = D2D1::RectF(thermL + 7.0f, thermTop + 2.5f, thermR, thermTop + 8.5f);
      DrawRightRoundedRect(trackRect, 3.0f, Brush(t.trackBg), StrokeBrush(t.trackBorder), 1.0f, false);

      // PillThermBulbOuter: diameter 10.5, stroke 1.0
      D2D1_POINT_2F bulbC = D2D1::Point2F(thermL + 5.25f, cy);
      rt_->FillEllipse(D2D1::Ellipse(bulbC, 4.75f, 4.75f), Brush(t.trackBg));
      rt_->DrawEllipse(D2D1::Ellipse(bulbC, 4.75f, 4.75f), Brush(t.trackBorder), 1.0f);

      // PillTrackInner: Margin(8,0,1,0), Height=4
      float innerL = thermL + 8.0f;
      float innerR = thermR - 1.0f;
      float innerW = std::max(4.0f, innerR - innerL);
      lastPillTubeInnerW_ = innerW;
      D2D1_RECT_F innerRect = D2D1::RectF(innerL, thermTop + 3.5f, innerR, thermTop + 7.5f);

      float fillW = std::clamp(static_cast<float>(morph.pillFillW), 0.0f, innerW);
      if (fillW > 0.2f) {
        D2D1_RECT_F fillRect = D2D1::RectF(innerL, innerRect.top, innerL + fillW, innerRect.bottom);
        ComPtr<ID2D1LinearGradientBrush> grad = CreateHGrad(fillRect, fill1, fill2);
        ID2D1Brush* fillBrush = grad ? static_cast<ID2D1Brush*>(grad.Get()) : static_cast<ID2D1Brush*>(Brush(fill1));
        DrawRightRoundedRect(fillRect, 2.0f, fillBrush, nullptr, 0.0f, true);
      }

      // PillThermNeck: 5x4 at x+6
      rt_->FillRectangle(D2D1::RectF(thermL + 6.0f, thermTop + 3.5f, thermL + 11.0f, thermTop + 7.5f), Brush(fill1));
      // PillThermBulbFill: diameter 8.5 centered at (thermL + 5.25, cy)
      rt_->FillEllipse(D2D1::Ellipse(bulbC, 4.25f, 4.25f), Brush(fill1));
      // Specular highlight dot: 2.5x2.5 at (thermL + 2.5, thermTop + 2.2)
      rt_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(thermL + 3.75f, thermTop + 3.45f), 1.25f, 1.25f), Brush(0xAAFFFFFFu));

      // 3 Ticks at 1/4, 2/4, 3/4
      float tickY = thermTop + 2.5f;
      float qW = innerW * 0.25f;
      rt_->FillRectangle(D2D1::RectF(innerL + qW - 1.0f, tickY, innerL + qW, tickY + 2.5f), Brush(t.tickNormal));
      rt_->FillRectangle(D2D1::RectF(innerL + qW * 2.0f - 1.0f, tickY, innerL + qW * 2.0f, tickY + 3.5f), Brush(t.tickNormal));
      rt_->FillRectangle(D2D1::RectF(innerL + qW * 3.0f - 1.0f, tickY, innerL + qW * 3.0f, tickY + 3.5f), Brush(t.tickWarn));
    }
  }

  rt_->SetTransform(savedTx);
}

void IslandRenderer::DrawExpandedView(
    const IslandState& state,
    const MorphFrame& morph,
    const ExpandedLayout& lay,
    int64_t nowMs,
    HitId hoveredId,
    HitId pressedId) {
  if (morph.expOpacity <= 0.005 || !rt_) return;

  const ThemeDef& t = state.CurrentTheme();
  bool isZh = state.IsZh();
  bool isComic = t.isComic;
  uint32_t inkColor = t.ComicInkColor();

  D2D1_MATRIX_3X2_F savedTx{};
  rt_->GetTransform(&savedTx);

  float es = static_cast<float>(morph.expScale);
  float anchorX = lay.expLeft + lay.expW * 0.5f;
  float anchorY = lay.expTop;
  D2D1_MATRIX_3X2_F expTx =
    D2D1::Matrix3x2F::Scale(es, es, D2D1::Point2F(anchorX, anchorY)) *
    D2D1::Matrix3x2F::Translation(0.0f, static_cast<float>(morph.expTranslateY));
  rt_->SetTransform(expTx * savedTx);

  auto drawRoundedBox = [&](const D2D1_RECT_F& r, float radius, uint32_t bg, uint32_t border, float bw, float opMul) {
    float half = bw * 0.5f;
    D2D1_RECT_F inset = D2D1::RectF(r.left + half, r.top + half, r.right - half, r.bottom - half);
    float rr = std::max(0.0f, radius - half);
    if ((bg >> 24) != 0) {
      rt_->FillRoundedRectangle(D2D1::RoundedRect(inset, rr, rr), Brush(bg, opMul));
    }
    if (bw > 0.05f && (border >> 24) != 0) {
      rt_->DrawRoundedRectangle(D2D1::RoundedRect(inset, rr, rr), Brush(border, opMul), bw);
    }
  };

  auto drawComicControlBox = [&](const D2D1_RECT_F& r, float radius, uint32_t bg, uint32_t innerRim,
                                 float bw, float shOff, bool isPrimary, bool isPressed, float opMul) {
    float effSh = isPressed ? 0.5f : shOff;
    if (effSh > 0.1f) {
      D2D1_RECT_F shRect = D2D1::RectF(r.left + effSh, r.top + effSh, r.right + effSh, r.bottom + effSh);
      rt_->FillRoundedRectangle(D2D1::RoundedRect(shRect, radius, radius), Brush(WithAlpha(t.shadowColor, 0xE6), opMul));
    }
    D2D1_RECT_F boxR = isPressed
      ? D2D1::RectF(r.left + 1.0f, r.top + 1.0f, r.right + 1.0f, r.bottom + 1.0f)
      : r;
    rt_->FillRoundedRectangle(D2D1::RoundedRect(boxR, radius, radius), Brush(inkColor, opMul));
    D2D1_RECT_F inR = D2D1::RectF(boxR.left + bw, boxR.top + bw, boxR.right - bw, boxR.bottom - bw);
    if (inR.right > inR.left + 1.0f && inR.bottom > inR.top + 1.0f) {
      float ir = std::max(0.5f, radius - bw * 0.6f);
      // Base opaque fill + theme tint so translucent mocha tints read solidly over dark chassis
      if ((bg >> 24) < 0xFFu) {
        rt_->FillRoundedRectangle(D2D1::RoundedRect(inR, ir, ir), Brush(t.heroBg, opMul));
      }
      rt_->FillRoundedRectangle(D2D1::RoundedRect(inR, ir, ir), Brush(bg, opMul));
      // Cel-shaded top highlight & bottom shade band
      float hiH = std::min(2.0f, (inR.bottom - inR.top) * 0.25f);
      float loH = std::min(2.4f, (inR.bottom - inR.top) * 0.28f);
      rt_->FillRectangle(D2D1::RectF(inR.left + 0.5f, inR.top, inR.right - 0.5f, inR.top + hiH),
                         Brush(isPrimary ? 0x5CFFFFFFu : 0x22FFFFFFu, opMul));
      rt_->FillRectangle(D2D1::RectF(inR.left + 0.5f, inR.bottom - loH, inR.right - 0.5f, inR.bottom),
                         Brush(0x42000000u, opMul));
      if (t.isMocha && (innerRim >> 24) != 0 && !isPrimary) {
        D2D1_RECT_F rimR = D2D1::RectF(inR.left + 0.5f, inR.top + 0.5f, inR.right - 0.5f, inR.bottom - 0.5f);
        rt_->DrawRoundedRectangle(D2D1::RoundedRect(rimR, ir, ir), Brush(innerRim, opMul), 1.0f);
      }
    }
  };

  // --- Row 0: AutoFollowBtn ---
  {
    float op = ButtonOpacityMul(HitId::AutoFollowBtn, hoveredId, pressedId, 0.92f, 0.80f);
    uint32_t bg = state.autoFollow ? t.chipOnBg : t.chipLockBg;
    uint32_t fg = state.autoFollow ? t.chipOnFg : t.chipLockFg;
    uint32_t bd = state.autoFollow ? t.chipOnBorder : t.chipLockBorder;
    if (isComic) {
      drawComicControlBox(lay.autoFollowRect, 3.0f, bg, bd, 1.9f, 1.8f, false, pressedId == HitId::AutoFollowBtn, op);
    } else {
      drawRoundedBox(lay.autoFollowRect, 10.0f, bg, bd, 1.2f, op);
    }
    std::wstring txt = state.autoFollow ? GetUiText("autoFollow", isZh) : GetUiText("locked", isZh);
    if (isComic) {
      D2D1_SIZE_F sz = MeasureComicText(txt, 10.5f, false, 1.8f, 0.9f, false);
      float tx = (lay.autoFollowRect.left + lay.autoFollowRect.right - sz.width) * 0.5f;
      float ty = (lay.autoFollowRect.top + lay.autoFollowRect.bottom - sz.height) * 0.5f;
      DrawComicText(tx, ty, txt, 10.5f, false, 0xFFF6FAFFu, inkColor, 1.8f, 0.9f, false, 0);
    } else {
      DrawPlainText(lay.autoFollowRect, txt, 10.5f, DWRITE_FONT_WEIGHT_BOLD, fg,
                    DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    }
  }

  // --- Row 0: KeepaliveGroup ---
  {
    uint32_t bg = state.keepaliveOn ? t.keepOnBg : t.keepOffBg;
    uint32_t fg = state.keepaliveOn ? t.keepOnFg : t.keepOffFg;
    uint32_t bd = state.keepaliveOn ? t.keepOnBorder : t.keepOffBorder;
    if (isComic) {
      drawComicControlBox(lay.keepGroupRect, 3.0f, bg, bd, 1.9f, 1.8f, false, false, 1.0f);
    } else {
      drawRoundedBox(lay.keepGroupRect, 10.0f, bg, bd, 1.2f, 1.0f);
    }

    // Toggle button
    float togOp = ButtonOpacityMul(HitId::KeepaliveToggleBtn, hoveredId, pressedId, 0.88f, 0.72f);
    std::wstring kaTxt = state.keepaliveOn ? GetUiText("keepOn", isZh) : GetUiText("keepOff", isZh);
    if (isComic) {
      D2D1_SIZE_F sz = MeasureComicText(kaTxt, 10.5f, false, 1.8f, 0.9f, false);
      float tx = lay.keepToggleRect.left + 6.0f + ((lay.keepToggleRect.right - lay.keepToggleRect.left - 10.0f) - sz.width) * 0.5f;
      float ty = (lay.keepToggleRect.top + lay.keepToggleRect.bottom - sz.height) * 0.5f;
      DrawComicText(tx, ty, kaTxt, 10.5f, false, 0xFFF6FAFFu, inkColor, 1.8f, 0.9f, false, 0);
    } else {
      D2D1_RECT_F padRect = D2D1::RectF(lay.keepToggleRect.left + 2.0f, lay.keepToggleRect.top,
                                        lay.keepToggleRect.right, lay.keepToggleRect.bottom);
      DrawPlainText(padRect, kaTxt, 10.5f, DWRITE_FONT_WEIGHT_BOLD,
                    WithAlpha(fg, static_cast<uint8_t>(std::llround(255.0f * togOp))),
                    DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    }

    // Separator
    rt_->FillRectangle(lay.keepSepRect, Brush(isComic ? inkColor : bd));

    // Minus spin button
    float spinHoverR = isComic ? 2.0f : std::min(7.0f, (lay.keepMinusRect.bottom - lay.keepMinusRect.top) * 0.5f);
    if (hoveredId == HitId::KeepaliveMinusBtn || pressedId == HitId::KeepaliveMinusBtn) {
      uint32_t hBg = (pressedId == HitId::KeepaliveMinusBtn) ? 0x3A808080u : 0x24808080u;
      rt_->FillRoundedRectangle(D2D1::RoundedRect(lay.keepMinusRect, spinHoverR, spinHoverR), Brush(hBg));
    }
    DrawPlainText(lay.keepMinusRect, L"\u2212", 9.5f, DWRITE_FONT_WEIGHT_BOLD, fg,
                  DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);

    // ×N text
    std::wstring maxStr = L"\u00D7" + std::to_wstring(state.keepaliveMax);
    DrawPlainText(lay.keepMaxRect, maxStr, 10.5f, DWRITE_FONT_WEIGHT_BOLD, fg,
                  DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);

    // Plus spin button
    if (hoveredId == HitId::KeepalivePlusBtn || pressedId == HitId::KeepalivePlusBtn) {
      uint32_t hBg = (pressedId == HitId::KeepalivePlusBtn) ? 0x3A808080u : 0x24808080u;
      rt_->FillRoundedRectangle(D2D1::RoundedRect(lay.keepPlusRect, spinHoverR, spinHoverR), Brush(hBg));
    }
    DrawPlainText(lay.keepPlusRect, L"+", 10.5f, DWRITE_FONT_WEIGHT_BOLD, fg,
                  DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
  }

  // --- Row 0: Right Icon Buttons ---
  auto drawIconBtn = [&](HitId id, const D2D1_RECT_F& r, bool active, float iconSz, auto drawFn) {
    float op = ButtonOpacityMul(id, hoveredId, pressedId, 0.90f, 0.74f);
    uint32_t bg = active ? t.accentBg : t.iconBg;
    uint32_t bd = active ? t.accentBorder : t.iconBorder;
    uint32_t fg = active ? t.accentFg : t.iconFg;
    if (isComic) {
      drawComicControlBox(r, 3.0f, bg, bd, 1.9f, 1.8f, active, pressedId == id, op);
    } else {
      drawRoundedBox(r, 10.0f, bg, bd, 1.2f, op);
    }
    float off = (isComic && pressedId == id) ? 1.0f : 0.0f;
    float cx = (r.left + r.right) * 0.5f + off;
    float cy = (r.top + r.bottom) * 0.5f + off;
    D2D1_RECT_F ib = D2D1::RectF(cx - iconSz * 0.5f, cy - iconSz * 0.5f, cx + iconSz * 0.5f, cy + iconSz * 0.5f);
    drawFn(ib, fg);
  };

  if (lay.showQuotaToggle) {
    drawIconBtn(HitId::QuotaToggleBtn, lay.quotaToggleRect, state.showQuota, 10.5f,
                [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconQuota(b, fg); });
  }
  drawIconBtn(HitId::HostOnlyBtn, lay.hostOnlyRect, state.hostOnly, 10.5f,
              [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconHostOnly(b, fg); });
  drawIconBtn(HitId::LockExpandBtn, lay.lockExpandRect, state.lockedOpen, 10.5f,
              [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconPin(b, fg); });
  drawIconBtn(HitId::ThemeBtn, lay.themeBtnRect, false, 10.5f,
              [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconTheme(b, fg); });
  drawIconBtn(HitId::RefreshBtn, lay.refreshBtnRect, false, 10.5f,
              [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconRefresh(b, fg); });
  drawIconBtn(HitId::CloseBtn, lay.closeBtnRect, false, 9.5f,
              [this](const D2D1_RECT_F& b, uint32_t fg) { DrawIconClose(b, fg); });

  // --- Row 1: HeroBox ---
  uint32_t dotColor = (state.watermark == "critical") ? t.critColor
                    : (state.watermark == "warn") ? t.warnColor
                    : t.okColor;
  uint32_t badgeBg = (state.watermark == "critical") ? t.critBg
                   : (state.watermark == "warn") ? t.warnBg
                   : t.okBg;
  uint32_t badgeBd = (state.watermark == "critical") ? t.critBorder
                   : (state.watermark == "warn") ? t.warnBorder
                   : t.okBorder;
  uint32_t heroBd = (state.watermark == "critical") ? t.heroBorderCrit
                  : (state.watermark == "warn") ? t.heroBorderWarn
                  : t.heroBorderOk;
  uint32_t fill1 = (state.watermark == "critical") ? t.fillCrit1
                 : (state.watermark == "warn") ? t.fillWarn1
                 : t.fillOk1;
  uint32_t fill2 = (state.watermark == "critical") ? t.fillCrit2
                 : (state.watermark == "warn") ? t.fillWarn2
                 : t.fillOk2;

  if (isComic) {
    // Borderlands .bl-spotlight box: 3 DIP radius, 2.2 DIP heavy ink frame, 5 DIP left status bar & hard drop shadow
    D2D1_RECT_F heroSh = D2D1::RectF(
      lay.heroBoxRect.left + 3.0f,
      lay.heroBoxRect.top + 3.0f,
      lay.heroBoxRect.right + 3.0f,
      lay.heroBoxRect.bottom + 3.0f);
    rt_->FillRoundedRectangle(D2D1::RoundedRect(heroSh, 3.0f, 3.0f), Brush(WithAlpha(t.shadowColor, 0xEC)));
    rt_->FillRoundedRectangle(D2D1::RoundedRect(lay.heroBoxRect, 3.0f, 3.0f), Brush(inkColor));

    D2D1_RECT_F innerHero = D2D1::RectF(
      lay.heroBoxRect.left + 2.2f,
      lay.heroBoxRect.top + 2.2f,
      lay.heroBoxRect.right - 2.2f,
      lay.heroBoxRect.bottom - 2.2f);
    rt_->FillRoundedRectangle(D2D1::RoundedRect(innerHero, 1.5f, 1.5f), Brush(t.heroBg));
    // 5 DIP thick status accent bar along left inner edge
    rt_->FillRectangle(
      D2D1::RectF(innerHero.left, innerHero.top, innerHero.left + 3.4f, innerHero.bottom),
      Brush(heroBd));
    // 1 DIP inner structural rim
    D2D1_RECT_F rimHero = D2D1::RectF(innerHero.left + 3.9f, innerHero.top + 0.5f, innerHero.right - 0.5f, innerHero.bottom - 0.5f);
    rt_->DrawRectangle(rimHero, Brush(t.divider), 1.0f);
  } else {
    drawRoundedBox(lay.heroBoxRect, 14.0f, t.heroBg, heroBd, 1.3f, 1.0f);
  }

  // HeroLabel ("CONTEXT")
  DrawPlainText(lay.heroLabelRect, L"CONTEXT", 10.0f,
                isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD,
                t.textMuted, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);

  // HeroTokens
  int winK = std::max(1, static_cast<int>(std::llround(static_cast<double>(state.windowTokens) / 1000.0)));
  std::wstring heroTokStr = (state.hasUsage ? FormatCompactTokens(state.contextTokens) : L"0") + L" / " + std::to_wstring(winK) + L"k";
  if (isComic) {
    DrawComicText(
      lay.heroTokensRect.left, lay.heroTokensRect.top, heroTokStr, 15.5f, true,
      t.ComicHeroFillColor(), inkColor, 2.8f, 1.4f,
      t.HasComicSecondaryShadow(), t.ComicSecondaryShadowColor(), -6.0f);
  } else {
    DrawPlainText(lay.heroTokensRect, heroTokStr, 15.5f, DWRITE_FONT_WEIGHT_BOLD, t.textPrimary,
                  DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);
  }

  // PctPill + HeroPct (unboxed .bl-hero-ink numeral in comic mode)
  std::wstring heroPctStr = std::to_wstring(std::clamp(state.contextPct, 0, 100)) + L"%";
  if (isComic) {
    uint32_t pctFill = (state.watermark == "critical") ? t.fillCrit2
                     : (state.watermark == "warn") ? t.fillWarn1
                     : t.ComicHeroFillColor();
    D2D1_SIZE_F sz = MeasureComicText(heroPctStr, 12.0f, true, 2.4f, 1.2f, t.HasComicSecondaryShadow());
    float tx = (lay.pctPillRect.left + lay.pctPillRect.right - sz.width) * 0.5f;
    float ty = (lay.pctPillRect.top + lay.pctPillRect.bottom - sz.height) * 0.5f;
    DrawComicText(tx, ty, heroPctStr, 12.0f, true, pctFill, inkColor, 2.4f, 1.2f,
                  t.HasComicSecondaryShadow(), t.ComicSecondaryShadowColor(), -6.0f);
  } else {
    drawRoundedBox(lay.pctPillRect, 7.0f, t.iconBg, t.divider, 1.0f, 1.0f);
    DrawPlainText(lay.pctPillRect, heroPctStr, 10.5f, DWRITE_FONT_WEIGHT_BOLD, t.textPrimary,
                  DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);
  }

  // WatermarkPill + HeroWatermark (.bl-tag sticker in comic mode)
  std::wstring wmStr = (state.watermark == "critical") ? GetUiText("wmCrit", isZh)
                     : (state.watermark == "warn") ? GetUiText("wmWarn", isZh)
                     : GetUiText("wmOk", isZh);
  if (isComic) {
    D2D1_RECT_F wmSh = D2D1::RectF(lay.wmPillRect.left + 1.5f, lay.wmPillRect.top + 1.5f,
                                   lay.wmPillRect.right + 1.5f, lay.wmPillRect.bottom + 1.5f);
    rt_->FillRoundedRectangle(D2D1::RoundedRect(wmSh, 2.5f, 2.5f), Brush(inkColor));
    if ((badgeBg >> 24) < 0xFFu) {
      rt_->FillRoundedRectangle(D2D1::RoundedRect(lay.wmPillRect, 2.5f, 2.5f), Brush(t.heroBg));
    }
    drawRoundedBox(lay.wmPillRect, 2.5f, badgeBg, badgeBd, 1.6f, 1.0f);
    D2D1_SIZE_F sz = MeasureComicText(wmStr, 10.0f, false, 2.0f, 0.9f, false);
    float tx = (lay.wmPillRect.left + lay.wmPillRect.right - sz.width) * 0.5f;
    float ty = (lay.wmPillRect.top + lay.wmPillRect.bottom - sz.height) * 0.5f;
    DrawComicText(tx, ty, wmStr, 10.0f, false, 0xFFFFFDF2u, inkColor, 2.0f, 0.9f, false, 0);
  } else {
    drawRoundedBox(lay.wmPillRect, 7.0f, badgeBg, badgeBd, 1.0f, 1.0f);
    DrawPlainText(lay.wmPillRect, wmStr, 10.0f, DWRITE_FONT_WEIGHT_BOLD, dotColor,
                  DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
  }

  // Context Gauge inside HeroBox (Segmented Battle HUD Shield Bar for comic, Thermometer for others)
  if (isComic) {
    float tx = lay.heroThermRect.left;
    float ty = lay.heroThermRect.top + 1.5f;
    float tr = lay.heroThermRect.right;
    D2D1_RECT_F outerBar = D2D1::RectF(tx, ty, tr, ty + 12.0f);
    rt_->FillRoundedRectangle(D2D1::RoundedRect(outerBar, 2.5f, 2.5f), Brush(inkColor));

    D2D1_RECT_F slotR = D2D1::RectF(tx + 2.2f, ty + 2.2f, tr - 2.2f, ty + 9.8f);
    rt_->FillRectangle(slotR, Brush(t.trackBg));

    float inW = std::max(10.0f, slotR.right - slotR.left);
    float fillW = std::clamp(static_cast<float>(morph.heroFillW), 0.0f, inW);
    if (fillW > 0.3f) {
      D2D1_RECT_F fillRect = D2D1::RectF(slotR.left, slotR.top, slotR.left + fillW, slotR.bottom);
      ComPtr<ID2D1LinearGradientBrush> grad = CreateHGrad(fillRect, fill1, fill2);
      if (grad) {
        rt_->FillRectangle(fillRect, grad.Get());
      } else {
        rt_->FillRectangle(fillRect, Brush(fill1));
      }

      // Cel-shaded top highlight & bottom shade + leading ink end-cap
      rt_->FillRectangle(D2D1::RectF(fillRect.left, fillRect.top, fillRect.right, fillRect.top + 1.8f), Brush(0x5CFFFFFFu));
      rt_->FillRectangle(D2D1::RectF(fillRect.left, fillRect.bottom - 1.8f, fillRect.right, fillRect.bottom), Brush(0x4C000000u));
      if (fillW < inW - 1.2f) {
        rt_->FillRectangle(D2D1::RectF(fillRect.right, slotR.top, std::min(slotR.right, fillRect.right + 2.0f), slotR.bottom), Brush(inkColor));
      }
    }

    // Vertical battle HUD segment dividers every 18 DIPs
    for (float sxDiv = slotR.left + 18.0f; sxDiv < slotR.right - 3.0f; sxDiv += 18.0f) {
      rt_->FillRectangle(D2D1::RectF(sxDiv, slotR.top, sxDiv + 1.8f, slotR.bottom), Brush(0x64000000u));
    }
  } else {
    float tx = lay.heroThermRect.left;
    float ty = lay.heroThermRect.top;
    float tr = lay.heroThermRect.right;
    float tcy = ty + 8.5f;

    // HeroTrack: x+11..tr, h=10, right radius 5, border 0,1.3,1.3,1.3
    D2D1_RECT_F hTrack = D2D1::RectF(tx + 11.0f, ty + 3.5f, tr, ty + 13.5f);
    DrawRightRoundedRect(hTrack, 5.0f, Brush(t.trackBg), StrokeBrush(t.trackBorder), 1.3f, false);

    // ThermBulbOuter: 16x16, stroke 1.3
    D2D1_POINT_2F bc = D2D1::Point2F(tx + 8.0f, tcy);
    rt_->FillEllipse(D2D1::Ellipse(bc, 7.35f, 7.35f), Brush(t.trackBg));
    rt_->DrawEllipse(D2D1::Ellipse(bc, 7.35f, 7.35f), Brush(t.trackBorder), 1.3f);

    // HeroTrackInner: x+12 .. tr-1.3, h=7.4
    float inL = tx + 12.0f;
    float inR = tr - 1.3f;
    float inW = std::max(10.0f, inR - inL);
    float fillW = std::clamp(static_cast<float>(morph.heroFillW), 0.0f, inW);
    if (fillW > 0.2f) {
      D2D1_RECT_F fillRect = D2D1::RectF(inL, ty + 4.8f, inL + fillW, ty + 12.2f);
      ComPtr<ID2D1LinearGradientBrush> grad = CreateHGrad(fillRect, fill1, fill2);
      ID2D1Brush* fillBrush = grad ? static_cast<ID2D1Brush*>(grad.Get()) : static_cast<ID2D1Brush*>(Brush(fill1));
      DrawRightRoundedRect(fillRect, 3.7f, fillBrush, nullptr, 0.0f, true);
    }

    // ThermNeckBridge: 7x7.4 at x+9
    rt_->FillRectangle(D2D1::RectF(tx + 9.0f, ty + 4.8f, tx + 16.0f, ty + 12.2f), Brush(fill1));
    // ThermBulbFill: 13.2x13.2 centered at (tx+8, tcy)
    rt_->FillEllipse(D2D1::Ellipse(bc, 6.6f, 6.6f), Brush(fill1));
    // Bulb glass highlight: 4x4 at (tx+4, ty+3.2)
    rt_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(tx + 6.0f, ty + 5.2f), 2.0f, 2.0f), Brush(0xB8FFFFFFu));
    // Tube glass highlight: Margin(14, 5.4, 5, 0), h=1.6, r=0.8
    if (tr - tx > 24.0f) {
      rt_->FillRoundedRectangle(
        D2D1::RoundedRect(D2D1::RectF(tx + 14.0f, ty + 5.4f, tr - 5.0f, ty + 7.0f), 0.8f, 0.8f),
        Brush(0x48FFFFFFu));
    }

    // 7 Ticks across 8 equal columns inside (tx+12 .. tr-2, y=ty+3.5)
    float tickAreaL = tx + 12.0f;
    float tickAreaW = std::max(16.0f, (tr - 2.0f) - tickAreaL);
    float colW = tickAreaW / 8.0f;
    float tickTop = ty + 3.5f;
    struct TickSpec { int idx; float w; float h; uint32_t col; };
    TickSpec ticks[7] = {
      {1, 1.0f, 3.2f, t.tickNormal},
      {2, 1.2f, 5.0f, t.tickNormal},
      {3, 1.0f, 3.2f, t.tickNormal},
      {4, 1.2f, 5.5f, t.tickNormal},
      {5, 1.0f, 3.2f, t.tickNormal},
      {6, 1.4f, 6.0f, t.tickWarn},
      {7, 1.4f, 5.5f, t.tickCrit}
    };
    for (const auto& tk : ticks) {
      float rx = tickAreaL + colW * static_cast<float>(tk.idx);
      rt_->FillRectangle(D2D1::RectF(rx - tk.w, tickTop, rx, tickTop + tk.h), Brush(tk.col));
    }
  }

  // ActiveConvSubtitle (optional)
  if (lay.showSubtitle) {
    DrawPlainText(lay.subtitleRect, state.FormatSubtitleText(), 9.5f, DWRITE_FONT_WEIGHT_MEDIUM,
                  t.textMuted, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, false, true);
  }

  // --- Row 2: Prompt Cache TTL ---
  {
    int liveTtl = state.ComputeLiveTtl(nowMs);
    uint32_t ttlColor = (liveTtl < 0) ? t.textMuted
                      : (liveTtl <= 45) ? t.ttlCrit
                      : (liveTtl <= 90) ? t.ttlWarn
                      : t.ttlOk;
    uint32_t ttlBarCol = (liveTtl <= 45) ? t.ttlBarCrit
                       : (liveTtl <= 90) ? t.ttlBarWarn
                       : t.ttlBarOk;

    DWRITE_FONT_WEIGHT tw = isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD;
    DrawPlainText(lay.ttlHeaderRect, GetUiText("ttlTitle", isZh), 10.5f, tw, t.textMuted,
                  DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);

    std::wstring kaDesc;
    if (state.keepaliveOn) {
      kaDesc = (isZh ? L"保活 " : L"Warm ") + std::to_wstring(state.keepaliveUsed) + L"/" + std::to_wstring(state.keepaliveMax);
    } else {
      kaDesc = isZh ? L"保活关" : L"Warm OFF";
    }
    std::wstring ttlValStr;
    if (liveTtl < 0) {
      ttlValStr = GetUiText("ttlCold", isZh) + L" \u00B7 " + kaDesc;
    } else if (liveTtl == 0) {
      ttlValStr = GetUiText("ttlExpired", isZh) + L" \u00B7 " + kaDesc;
    } else {
      std::wstring remLabel = isZh ? (L"剩 " + FormatTtl(liveTtl)) : (FormatTtl(liveTtl) + L" left");
      ttlValStr = remLabel + L" \u00B7 " + kaDesc;
    }
    DrawPlainText(lay.ttlHeaderRect, ttlValStr, 10.5f, tw, ttlColor,
                  DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);

    if (isComic) {
      D2D1_RECT_F cTrk = D2D1::RectF(lay.ttlTrackRect.left, lay.ttlTrackRect.top - 0.5f,
                                      lay.ttlTrackRect.right, lay.ttlTrackRect.bottom + 0.8f);
      rt_->FillRoundedRectangle(D2D1::RoundedRect(cTrk, 2.0f, 2.0f), Brush(inkColor));
      D2D1_RECT_F cSlot = D2D1::RectF(cTrk.left + 1.6f, cTrk.top + 1.6f, cTrk.right - 1.6f, cTrk.bottom - 1.6f);
      rt_->FillRectangle(cSlot, Brush(t.trackBg));
      float innerW = std::max(0.0f, cSlot.right - cSlot.left);
      float fillW = std::clamp(static_cast<float>(morph.ttlFillW), 0.0f, innerW);
      if (fillW > 0.2f) {
        D2D1_RECT_F fR = D2D1::RectF(cSlot.left, cSlot.top, cSlot.left + fillW, cSlot.bottom);
        rt_->FillRectangle(fR, Brush(ttlBarCol));
        rt_->FillRectangle(D2D1::RectF(fR.left, fR.top, fR.right, fR.top + 1.2f), Brush(0x52FFFFFFu));
        if (fillW < innerW - 1.0f) {
          rt_->FillRectangle(D2D1::RectF(fR.right, cSlot.top, std::min(cSlot.right, fR.right + 1.5f), cSlot.bottom), Brush(inkColor));
        }
      }
    } else {
      drawRoundedBox(lay.ttlTrackRect, 2.75f, t.trackBg, t.trackBorder, 1.0f, 1.0f);
      float innerL = lay.ttlTrackRect.left + 1.0f;
      float innerW = std::max(0.0f, (lay.ttlTrackRect.right - 1.0f) - innerL);
      float fillW = std::clamp(static_cast<float>(morph.ttlFillW), 0.0f, innerW);
      if (fillW > 0.2f) {
        rt_->FillRoundedRectangle(
          D2D1::RoundedRect(D2D1::RectF(innerL, lay.ttlTrackRect.top + 1.0f, innerL + fillW, lay.ttlTrackRect.bottom - 1.0f), 2.0f, 2.0f),
          Brush(ttlBarCol));
      }
    }
  }

  // --- Row 3: Quota Row ---
  if (lay.showQuotaRow) {
    float qOp = state.quotaRefreshing ? 0.72f : 1.0f;
    if (pressedId == HitId::QuotaRow) qOp *= 0.85f;
    if (isComic) {
      drawComicControlBox(lay.quotaRowRect, 3.0f, t.heroBg, t.divider, 1.9f, 2.0f, false, pressedId == HitId::QuotaRow, qOp);
    } else {
      drawRoundedBox(lay.quotaRowRect, 10.0f, t.heroBg, t.divider, 1.0f, qOp);
    }

    auto drawQuotaCol = [&](const D2D1_RECT_F& col, std::wstring_view label, int pct, int64_t resetMs, std::string_view lvl) {
      if (pct < 0) return;
      float colW = col.right - col.left;
      float hdrH = std::max(12.0f, (col.bottom - col.top) - 8.0f);
      D2D1_RECT_F hdrRect = D2D1::RectF(col.left, col.top, col.right, col.top + hdrH);

      DrawPlainText(hdrRect, label, 9.5f, DWRITE_FONT_WEIGHT_BOLD, t.textMuted,
                    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);

      std::wstring cd = FormatQuotaCountdown(resetMs, pct, nowMs, isZh);
      std::wstring valStr = std::to_wstring(pct) + L"%";
      if (!cd.empty()) valStr += L" \u00B7 " + cd;

      uint32_t fg = (lvl == "critical") ? t.critColor : (lvl == "warn") ? t.warnColor : t.textPrimary;
      uint32_t bar = (lvl == "critical") ? t.ttlBarCrit : (lvl == "warn") ? t.ttlBarWarn : t.ttlBarOk;
      DrawPlainText(hdrRect, valStr, 9.5f, isComic ? DWRITE_FONT_WEIGHT_HEAVY : DWRITE_FONT_WEIGHT_BOLD, fg,
                    DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_PARAGRAPH_ALIGNMENT_CENTER, true);

      D2D1_RECT_F trk = D2D1::RectF(col.left, col.bottom - 4.5f, col.right, col.bottom);
      drawRoundedBox(trk, isComic ? 1.5f : 2.25f, t.trackBg, isComic ? inkColor : t.trackBorder, isComic ? 1.3f : 0.8f, qOp);
      float inset = isComic ? 1.3f : 0.8f;
      float tw = std::max(4.0f, colW - inset * 2.0f);
      float fw = std::max(2.0f, std::round(tw * static_cast<float>(pct) / 100.0f));
      fw = std::min(fw, tw);
      rt_->FillRoundedRectangle(
        D2D1::RoundedRect(D2D1::RectF(trk.left + inset, trk.top + inset, trk.left + inset + fw, trk.bottom - inset),
                          isComic ? 0.5f : 1.5f, isComic ? 0.5f : 1.5f),
        Brush(bar, qOp));
    };

    drawQuotaCol(lay.quota5hColRect, GetUiText("quota5h", isZh), state.quota5hPct, state.quota5hResetAtMs, state.quota5hLevel);
    drawQuotaCol(lay.quotaWkColRect, GetUiText("quotaWk", isZh), state.quotaWkPct, state.quotaWkResetAtMs, state.quotaWkLevel);
  }

  // --- Row 4: Quick Handoff Action Buttons ---
  auto drawActionBtn = [&](HitId id, FlashButtonId fid, const D2D1_RECT_F& r, std::wstring_view defText,
                           bool isPrimary, uint32_t bg, uint32_t fg, uint32_t bd) {
    float op = ButtonOpacityMul(id, hoveredId, pressedId, 0.92f, 0.80f);
    if (isComic) {
      drawComicControlBox(r, 3.0f, bg, bd, 2.2f, 2.4f, isPrimary, pressedId == id, op);
    } else {
      drawRoundedBox(r, 12.0f, bg, bd, 1.3f, op);
    }
    std::wstring txt = (state.flashedBtn == fid && !state.flashText.empty()) ? state.flashText : std::wstring(defText);
    if (isComic) {
      float off = (pressedId == id) ? 1.0f : 0.0f;
      float st = isPrimary ? 2.4f : 2.1f;
      float sh = isPrimary ? 1.2f : 1.0f;
      uint32_t cFill = isPrimary ? 0xFFFFFDF2u : 0xFFF6FAFFu;
      D2D1_SIZE_F sz = MeasureComicText(txt, 11.0f, false, st, sh, false);
      float tx = (r.left + r.right - sz.width) * 0.5f + off;
      float ty = (r.top + r.bottom - sz.height) * 0.5f + off;
      DrawComicText(tx, ty, txt, 11.0f, false, cFill, inkColor, st, sh, false, 0);
    } else {
      DrawPlainText(r, txt, 11.0f, DWRITE_FONT_WEIGHT_BOLD, fg,
                    DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    }
  };

  drawActionBtn(HitId::CopyPromptBtn, FlashButtonId::CopyPrompt, lay.copyPromptRect,
                GetUiText("copyPrompt", isZh), true, t.accentBg, t.accentFg, t.accentBorder);
  drawActionBtn(HitId::CopyBriefBtn, FlashButtonId::CopyBrief, lay.copyBriefRect,
                GetUiText("copyBrief", isZh), false, t.secBtnBg, t.secBtnFg, t.secBtnBorder);
  drawActionBtn(HitId::CopyCompactBtn, FlashButtonId::CopyCompact, lay.copyCompactRect,
                GetUiText("copyCompact", isZh), false, t.secBtnBg, t.secBtnFg, t.secBtnBorder);

  rt_->SetTransform(savedTx);
}

bool IslandRenderer::RenderFrame(
    const IslandState& state,
    const MorphFrame& morph,
    int64_t nowMs,
    HitId hoveredId,
    HitId pressedId) {
  if (!dibBits_) return false;
  if (!EnsureRenderTarget()) return false;

  const ThemeDef& t = state.CurrentTheme();
  bool drawExpanded = (morph.expOpacity > 0.005);
  ExpandedLayout lay{};
  if (drawExpanded) {
    lay = BuildExpandedLayout(state);
    // Rebuild hit-test table for expanded controls
    hitRects_.clear();
    hitRects_.push_back({HitId::AutoFollowBtn, lay.autoFollowRect, true});
    hitRects_.push_back({HitId::KeepaliveToggleBtn, lay.keepToggleRect, true});
    hitRects_.push_back({HitId::KeepaliveMinusBtn, lay.keepMinusRect, true});
    hitRects_.push_back({HitId::KeepalivePlusBtn, lay.keepPlusRect, true});
    if (lay.showQuotaToggle) {
      hitRects_.push_back({HitId::QuotaToggleBtn, lay.quotaToggleRect, true});
    }
    hitRects_.push_back({HitId::HostOnlyBtn, lay.hostOnlyRect, true});
    hitRects_.push_back({HitId::LockExpandBtn, lay.lockExpandRect, true});
    hitRects_.push_back({HitId::ThemeBtn, lay.themeBtnRect, true});
    hitRects_.push_back({HitId::RefreshBtn, lay.refreshBtnRect, true});
    hitRects_.push_back({HitId::CloseBtn, lay.closeBtnRect, true});
    if (lay.showSubtitle) {
      hitRects_.push_back({HitId::Subtitle, lay.subtitleRect, false});
    }
    if (lay.showQuotaRow) {
      hitRects_.push_back({HitId::QuotaRow, lay.quotaRowRect, true});
    }
    hitRects_.push_back({HitId::CopyPromptBtn, lay.copyPromptRect, true});
    hitRects_.push_back({HitId::CopyBriefBtn, lay.copyBriefRect, true});
    hitRects_.push_back({HitId::CopyCompactBtn, lay.copyCompactRect, true});
  } else {
    hitRects_.clear();
  }

  viewOpacity_ = 1.0f;
  rt_->BeginDraw();
  rt_->SetTransform(D2D1::Matrix3x2F::Identity());
  rt_->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));

  float sx = static_cast<float>(morph.shellLeft);
  float sy = static_cast<float>(morph.shellTop);
  float sw = static_cast<float>(morph.shellW);
  float sh = static_cast<float>(morph.shellH);
  float sr = static_cast<float>(morph.shellR);

  // 1. Vector drop shadow (hard offset comic ink shadow + dark accent rim kiss for Borderlands, 3-layer soft blur for others)
  float bw = std::max(0.5f, static_cast<float>(t.borderThick));
  float morphT = std::clamp((sr - 18.0f) / 4.0f, 0.0f, 1.0f);
  float comicChamfer = 9.0f + 4.0f * morphT;

  if (sw > 2.0f && sh > 2.0f) {
    if (t.isComic) {
      float shOff = 3.5f + 1.0f * morphT;
      if (t.isMocha) {
        D2D1_RECT_F kissRect = D2D1::RectF(sx + shOff + 1.0f, sy + shOff + 1.0f, sx + sw + shOff + 1.0f, sy + sh + shOff + 1.0f);
        ComPtr<ID2D1PathGeometry> kissGeo = BuildChamferedGeometry(kissRect, comicChamfer);
        if (kissGeo) {
          rt_->FillGeometry(kissGeo.Get(), Brush(WithAlpha(t.accentBg, 0xCC)));
        }
      }
      D2D1_RECT_F shRect = D2D1::RectF(sx + shOff, sy + shOff, sx + sw + shOff, sy + sh + shOff);
      ComPtr<ID2D1PathGeometry> shGeo = BuildChamferedGeometry(shRect, comicChamfer);
      if (shGeo) {
        rt_->FillGeometry(shGeo.Get(), Brush(WithAlpha(t.shadowColor, 0xF0)));
      }
    } else {
      double baseOp = t.shadowOpacity;
      uint8_t a1 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 155.0)), 14, 120));
      uint8_t a2 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 92.0)), 9, 80));
      uint8_t a3 = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(baseOp * 48.0)), 5, 46));

      rt_->FillRoundedRectangle(
        D2D1::RoundedRect(D2D1::RectF(sx - 7.0f, sy - 2.0f, sx + sw + 7.0f, sy + sh + 12.0f), sr + 7.0f, sr + 7.0f),
        Brush(WithAlpha(t.shadowColor, a3)));
      rt_->FillRoundedRectangle(
        D2D1::RoundedRect(D2D1::RectF(sx - 4.0f, sy - 0.5f, sx + sw + 4.0f, sy + sh + 7.5f), sr + 4.0f, sr + 4.0f),
        Brush(WithAlpha(t.shadowColor, a2)));
      rt_->FillRoundedRectangle(
        D2D1::RoundedRect(D2D1::RectF(sx - 1.5f, sy + 0.5f, sx + sw + 1.5f, sy + sh + 3.5f), sr + 1.5f, sr + 1.5f),
        Brush(WithAlpha(t.shadowColor, a1)));
    }
  }

  // 2. Shell background, top hazard bar & border (45deg chamfered heavy-ink HUD for Borderlands, rounded capsule for others)
  if (sw > 2.0f && sh > 2.0f) {
    float half = bw * 0.5f;
    D2D1_RECT_F shellRect = D2D1::RectF(sx + half, sy + half, sx + sw - half, sy + sh - half);
    if (t.isComic) {
      float outerC = std::max(1.0f, comicChamfer - half);
      ComPtr<ID2D1PathGeometry> shellGeo = BuildChamferedGeometry(shellRect, outerC);
      if (shellGeo) {
        rt_->FillGeometry(shellGeo.Get(), Brush(t.shellBg));

        // Top -45deg hazard stripe inside inner chassis
        D2D1_RECT_F innerShell = D2D1::RectF(sx + bw, sy + bw, sx + sw - bw, sy + sh - bw);
        float innerC = std::max(1.0f, comicChamfer - bw);
        float hzH = 3.2f + 1.4f * morphT;
        DrawComicHazardStripe(innerShell, innerC, hzH, t.ComicStripeColorA(), t.ComicStripeColorB(), t.ComicInkColor());

        // 1 DIP structural inner border (--bl-border) + 2.5 DIP heavy ink outer frame (--bl-ink)
        D2D1_RECT_F structRect = D2D1::RectF(sx + bw + 0.5f, sy + bw + 0.5f, sx + sw - bw - 0.5f, sy + sh - bw - 0.5f);
        ComPtr<ID2D1PathGeometry> structGeo = BuildChamferedGeometry(structRect, std::max(1.0f, comicChamfer - bw - 0.5f));
        if (structGeo) {
          rt_->DrawGeometry(structGeo.Get(), StrokeBrush(t.divider), 1.0f);
        }
        rt_->DrawGeometry(shellGeo.Get(), StrokeBrush(t.ComicShellInkBorder()), bw);
      }
    } else {
      float rr = std::max(0.0f, sr - half);
      rt_->FillRoundedRectangle(D2D1::RoundedRect(shellRect, rr, rr), Brush(t.shellBg));
      rt_->DrawRoundedRectangle(D2D1::RoundedRect(shellRect, rr, rr), Brush(t.shellBorder), bw);
    }
  }

  // 3. Zero-allocation axis-aligned clip + per-view alpha modulation (no software CreateLayer/PushLayer overhead)
  bool needClip = (morph.pillOpacity > 0.005 && morph.expOpacity > 0.005) ||
                  (drawExpanded && (sw < 349.0f || sh < lay.totalH + 20.0f)) ||
                  (!drawExpanded && sw < 268.0f);
  D2D1_RECT_F innerClipRect = D2D1::RectF(
    sx + bw,
    sy + bw,
    sx + bw + std::max(1.0f, sw - bw * 2.0f),
    sy + bw + std::max(1.0f, sh - bw * 2.0f));

  if (needClip) {
    rt_->PushAxisAlignedClip(innerClipRect, D2D1_ANTIALIAS_MODE_ALIASED);
  }

  if (morph.pillOpacity > 0.005) {
    viewOpacity_ = std::clamp(static_cast<float>(morph.pillOpacity), 0.0f, 1.0f);
    DrawPillView(state, morph, nowMs);
  }
  if (drawExpanded) {
    viewOpacity_ = std::clamp(static_cast<float>(morph.expOpacity), 0.0f, 1.0f);
    DrawExpandedView(state, morph, lay, nowMs, hoveredId, pressedId);
  }
  viewOpacity_ = 1.0f;

  if (needClip) {
    rt_->PopAxisAlignedClip();
  }

  HRESULT hr = rt_->EndDraw();
  if (FAILED(hr)) {
    pillStaticReady_ = false;
    HibernateD2D();
    return false;
  }

  UINT stride = static_cast<UINT>(pixelW_) * 4u;
  UINT bufSize = stride * static_cast<UINT>(pixelH_);
  hr = wicBitmap_->CopyPixels(nullptr, stride, bufSize, static_cast<BYTE*>(dibBits_));
  if (FAILED(hr)) {
    pillStaticReady_ = false;
    HibernateD2D();
    return false;
  }
  pillStaticReady_ = (!drawExpanded && morph.pillOpacity >= 0.995 && morph.expOpacity <= 0.005);
  return true;
}

bool IslandRenderer::CanRenderBusyHaloOnly(int stageDipW, int stageDipH, UINT dpi) const {
  if (!pillStaticReady_ || !dibBits_ || !memDc_ || pixelW_ <= 0 || pixelH_ <= 0) return false;
  return stageDipW_ == stageDipW && stageDipH_ == stageDipH && dpi_ == dpi;
}

bool IslandRenderer::RenderBusyHaloOnly(const IslandState& state, const MorphFrame& morph) {
  if (!pillStaticReady_ || !dibBits_ || pixelW_ <= 0 || pixelH_ <= 0) return false;

  const ThemeDef& t = state.CurrentTheme();
  uint32_t dotColor = (state.watermark == "critical") ? t.critColor
                    : (state.watermark == "warn") ? t.warnColor
                    : t.okColor;
  PremulRgba baseBg = ComputePillInteriorBg(t);

  float scale = static_cast<float>(dpi_) / 96.0f;
  float cx = 85.5f * scale;
  float cy = 30.0f * scale;
  float dotR = (t.isComic ? 3.85f : 3.75f) * scale;
  float inkR = 5.15f * scale;
  float haloR = (t.isComic ? 6.2f : 5.5f) * static_cast<float>(morph.haloScale) * scale;
  float haloOp = static_cast<float>(std::clamp(morph.haloOpacity, 0.0, 1.0));
  uint32_t inkCol = t.ComicInkColor();

  int patchR = static_cast<int>(std::ceil(9.2f * scale)) + 1;
  int minX = std::max(0, static_cast<int>(std::floor(cx)) - patchR);
  int maxXLimit = std::min(pixelW_ - 1, static_cast<int>(std::floor(95.5f * scale)) - 1);
  int maxX = std::min(maxXLimit, static_cast<int>(std::ceil(cx)) + patchR);
  int minY = std::max(0, static_cast<int>(std::floor(cy)) - patchR);
  int maxY = std::min(pixelH_ - 1, static_cast<int>(std::ceil(cy)) + patchR);
  if (minX > maxX || minY > maxY) return false;

  uint8_t* pixels = static_cast<uint8_t*>(dibBits_);
  size_t stride = static_cast<size_t>(pixelW_) * 4u;
  constexpr float kInvSqrt2 = 0.70710678f;

  for (int y = minY; y <= maxY; ++y) {
    float dy = (static_cast<float>(y) + 0.5f) - cy;
    uint8_t* row = pixels + static_cast<size_t>(y) * stride;
    for (int x = minX; x <= maxX; ++x) {
      float dx = (static_cast<float>(x) + 0.5f) - cx;
      float dist = t.isComic
        ? (std::abs(dx) + std::abs(dy)) * kInvSqrt2
        : std::sqrt(dx * dx + dy * dy);
      PremulRgba out = baseBg;

      if (haloOp > 0.005f) {
        float effHaloR = t.isComic ? (haloR * kInvSqrt2) : haloR;
        float haloCov = std::clamp(effHaloR + 0.5f - dist, 0.0f, 1.0f);
        if (haloCov > 0.0f) {
          out = SourceOverStraight(out, dotColor, haloOp * haloCov);
        }
      }

      if (t.isComic) {
        float inkCov = std::clamp((inkR * kInvSqrt2) + 0.5f - dist, 0.0f, 1.0f);
        if (inkCov > 0.0f) {
          out = SourceOverStraight(out, inkCol, inkCov);
        }
        float coreCov = std::clamp((dotR * kInvSqrt2) + 0.5f - dist, 0.0f, 1.0f);
        if (coreCov > 0.0f) {
          out = SourceOverStraight(out, dotColor, coreCov);
        }
      } else {
        float dotCov = std::clamp(dotR + 0.5f - dist, 0.0f, 1.0f);
        if (dotCov > 0.0f) {
          out = SourceOverStraight(out, dotColor, dotCov);
        }
      }

      uint8_t* px = row + static_cast<size_t>(x) * 4u;
      px[0] = FloatToByte(out.b);
      px[1] = FloatToByte(out.g);
      px[2] = FloatToByte(out.r);
      px[3] = FloatToByte(out.a);
    }
  }
  return true;
}

bool IslandRenderer::PresentToLayeredWindow(HWND hwnd, int winX, int winY) {
  if (!hwnd || !memDc_ || pixelW_ <= 0 || pixelH_ <= 0) return false;
  HDC screenDc = GetDC(nullptr);
  POINT ptSrc{0, 0};
  POINT ptDst{winX, winY};
  SIZE szWnd{pixelW_, pixelH_};
  BLENDFUNCTION blend{};
  blend.BlendOp = AC_SRC_OVER;
  blend.BlendFlags = 0;
  blend.SourceConstantAlpha = 255;
  blend.AlphaFormat = AC_SRC_ALPHA;
  BOOL ok = UpdateLayeredWindow(hwnd, screenDc, &ptDst, &szWnd, memDc_, &ptSrc, 0, &blend, ULW_ALPHA);
  if (screenDc) ReleaseDC(nullptr, screenDc);
  return ok != FALSE;
}

bool IslandRenderer::SaveSurfaceToPng(const std::wstring& filePath) {
  if (!wicFactory_ || !wicBitmap_ || filePath.empty()) return false;
  ComPtr<IWICStream> stream;
  HRESULT hr = wicFactory_->CreateStream(stream.GetAddressOf());
  if (FAILED(hr)) return false;
  hr = stream->InitializeFromFilename(filePath.c_str(), GENERIC_WRITE);
  if (FAILED(hr)) return false;

  ComPtr<IWICBitmapEncoder> encoder;
  hr = wicFactory_->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.GetAddressOf());
  if (FAILED(hr)) return false;
  hr = encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache);
  if (FAILED(hr)) return false;

  ComPtr<IWICBitmapFrameEncode> frame;
  hr = encoder->CreateNewFrame(frame.GetAddressOf(), nullptr);
  if (FAILED(hr)) return false;
  hr = frame->Initialize(nullptr);
  if (FAILED(hr)) return false;
  hr = frame->SetSize(static_cast<UINT>(pixelW_), static_cast<UINT>(pixelH_));
  if (FAILED(hr)) return false;
  WICPixelFormatGUID pf = GUID_WICPixelFormat32bppPBGRA;
  hr = frame->SetPixelFormat(&pf);
  if (FAILED(hr)) return false;
  hr = frame->WriteSource(wicBitmap_.Get(), nullptr);
  if (FAILED(hr)) return false;
  hr = frame->Commit();
  if (FAILED(hr)) return false;
  hr = encoder->Commit();
  return SUCCEEDED(hr);
}

HitId IslandRenderer::HitTest(float dipX, float dipY, const MorphFrame& morph) const {
  bool inShell =
    dipX >= static_cast<float>(morph.shellLeft) &&
    dipX <= static_cast<float>(morph.shellLeft + morph.shellW) &&
    dipY >= static_cast<float>(morph.shellTop) &&
    dipY <= static_cast<float>(morph.shellTop + morph.shellH);
  if (!inShell) return HitId::None;

  if (morph.expHitVisible) {
    for (const auto& hr : hitRects_) {
      if (dipX >= hr.rect.left && dipX <= hr.rect.right &&
          dipY >= hr.rect.top && dipY <= hr.rect.bottom) {
        return hr.id;
      }
    }
  }
  return HitId::Shell;
}

bool IslandRenderer::IsHandCursorHit(HitId id) const {
  return id != HitId::None && id != HitId::Shell && id != HitId::Subtitle;
}

bool IslandRenderer::GetControlRect(HitId id, D2D1_RECT_F& outRect) const {
  for (const auto& hr : hitRects_) {
    if (hr.id == id) {
      outRect = hr.rect;
      return true;
    }
  }
  return false;
}

std::wstring IslandRenderer::GetTooltipText(HitId id, const IslandState& state) const {
  bool isZh = state.IsZh();
  switch (id) {
    case HitId::Shell: {
      if (!state.expanded) {
        std::wstring tipLabel = state.FormatConvTipLabel();
        if (!tipLabel.empty()) {
          std::wstring pfx = state.autoFollow ? GetUiText("followPrefix", isZh) : GetUiText("lockedPrefix", isZh);
          return pfx + tipLabel;
        }
      }
      return L"";
    }
    case HitId::AutoFollowBtn: {
      std::wstring base = GetUiText("tipAuto", isZh);
      std::wstring tipLabel = state.FormatConvTipLabel();
      if (!tipLabel.empty()) {
        std::wstring pfx = state.autoFollow ? GetUiText("followPrefix", isZh) : GetUiText("lockedPrefix", isZh);
        return pfx + tipLabel + L"\r\n" + base;
      }
      return base;
    }
    case HitId::KeepaliveToggleBtn: return GetUiText("tipKeep", isZh);
    case HitId::KeepaliveMinusBtn:  return GetUiText("tipKeepMinus", isZh);
    case HitId::KeepalivePlusBtn:   return GetUiText("tipKeepPlus", isZh);
    case HitId::QuotaToggleBtn:     return GetUiText(state.showQuota ? "tipQuotaToggleOn" : "tipQuotaToggleOff", isZh);
    case HitId::HostOnlyBtn:        return GetUiText(state.hostOnly ? "tipHostOnlyOn" : "tipHostOnlyOff", isZh);
    case HitId::LockExpandBtn:      return GetUiText("tipLock", isZh);
    case HitId::ThemeBtn:           return GetUiText("tipTheme", isZh);
    case HitId::RefreshBtn:         return GetUiText("tipRefresh", isZh);
    case HitId::CloseBtn:           return GetUiText("tipClose", isZh);
    case HitId::Subtitle:           return state.FormatSubtitleText();
    case HitId::QuotaRow:           return GetUiText(state.quotaRefreshing ? "tipQuotaBusy" : "tipQuota", isZh);
    case HitId::CopyPromptBtn:      return GetUiText("tipCopyPrompt", isZh);
    case HitId::CopyBriefBtn:       return GetUiText("tipCopyBrief", isZh);
    case HitId::CopyCompactBtn:     return GetUiText("tipCopyCompact", isZh);
    default:                        return L"";
  }
}

HBITMAP IslandRenderer::CreatePaletteDotBitmap(uint32_t fillArgb, uint32_t strokeArgb, int pxSize) {
  if (pxSize < 8 || !EnsureD2DAndWic()) return nullptr;
  ComPtr<IWICBitmap> bmp;
  if (FAILED(wicFactory_->CreateBitmap(
        static_cast<UINT>(pxSize),
        static_cast<UINT>(pxSize),
        GUID_WICPixelFormat32bppPBGRA,
        WICBitmapCacheOnLoad,
        bmp.GetAddressOf()))) {
    return nullptr;
  }
  D2D1_RENDER_TARGET_PROPERTIES props = D2D1::RenderTargetProperties(
    D2D1_RENDER_TARGET_TYPE_SOFTWARE,
    D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
    96.0f, 96.0f, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_FEATURE_LEVEL_DEFAULT);
  ComPtr<ID2D1RenderTarget> target;
  if (FAILED(d2dFactory_->CreateWicBitmapRenderTarget(bmp.Get(), props, target.GetAddressOf()))) {
    return nullptr;
  }
  ComPtr<ID2D1SolidColorBrush> br;
  if (FAILED(target->CreateSolidColorBrush(ArgbToD2D(fillArgb), br.GetAddressOf()))) return nullptr;

  float c = static_cast<float>(pxSize) * 0.5f;
  float strokeW = std::max(1.2f, static_cast<float>(pxSize) * 0.14f);
  float r = std::max(2.0f, c - strokeW * 0.5f - 1.0f);

  target->BeginDraw();
  target->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));
  br->SetColor(ArgbToD2D(fillArgb));
  target->FillEllipse(D2D1::Ellipse(D2D1::Point2F(c, c), r, r), br.Get());
  br->SetColor(ArgbToD2D(strokeArgb));
  target->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(c, c), r, r), br.Get(), strokeW);
  if (FAILED(target->EndDraw())) return nullptr;

  BITMAPINFO bmi{};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = pxSize;
  bmi.bmiHeader.biHeight = -pxSize;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HDC screenDc = GetDC(nullptr);
  HBITMAP hBmp = CreateDIBSection(screenDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (screenDc) ReleaseDC(nullptr, screenDc);
  if (!hBmp || !bits) {
    if (hBmp) DeleteObject(hBmp);
    return nullptr;
  }
  UINT stride = static_cast<UINT>(pxSize) * 4u;
  if (FAILED(bmp->CopyPixels(nullptr, stride, stride * static_cast<UINT>(pxSize), static_cast<BYTE*>(bits)))) {
    DeleteObject(hBmp);
    return nullptr;
  }
  return hBmp;
}

} // namespace island
