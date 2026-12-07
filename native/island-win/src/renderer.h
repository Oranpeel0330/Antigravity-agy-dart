#pragma once

#include <windows.h>
#include <d2d1.h>
#include <dwrite.h>
#include <wincodec.h>

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "spring.h"
#include "state.h"

namespace island {

template <typename T>
class ComPtr {
public:
  ComPtr() = default;
  ~ComPtr() { Reset(); }
  ComPtr(const ComPtr& other) : ptr_(other.ptr_) {
    if (ptr_) ptr_->AddRef();
  }
  ComPtr& operator=(const ComPtr& other) {
    if (this != &other) {
      Reset();
      ptr_ = other.ptr_;
      if (ptr_) ptr_->AddRef();
    }
    return *this;
  }
  ComPtr(ComPtr&& other) noexcept : ptr_(other.ptr_) { other.ptr_ = nullptr; }
  ComPtr& operator=(ComPtr&& other) noexcept {
    if (this != &other) {
      Reset();
      ptr_ = other.ptr_;
      other.ptr_ = nullptr;
    }
    return *this;
  }

  void Reset() {
    if (ptr_) {
      ptr_->Release();
      ptr_ = nullptr;
    }
  }
  T* Get() const { return ptr_; }
  T** GetAddressOf() {
    Reset();
    return &ptr_;
  }
  T* operator->() const { return ptr_; }
  explicit operator bool() const { return ptr_ != nullptr; }

private:
  T* ptr_ = nullptr;
};

enum class HitId {
  None = 0,
  Shell,
  AutoFollowBtn,
  KeepaliveToggleBtn,
  KeepaliveMinusBtn,
  KeepalivePlusBtn,
  QuotaToggleBtn,
  HostOnlyBtn,
  LockExpandBtn,
  ThemeBtn,
  RefreshBtn,
  CloseBtn,
  Subtitle,
  QuotaRow,
  CopyPromptBtn,
  CopyBriefBtn,
  CopyCompactBtn
};

struct HitRect {
  HitId id = HitId::None;
  D2D1_RECT_F rect{};
  bool isHandCursor = true;
};

struct LayoutMetrics {
  double cardH = 196.0;
  double minWinH = 256.0;
  double pillTubeInnerW = 52.0;
  double heroTubeInnerW = 286.1;
  double ttlTrackInnerW = 316.0;
};

struct PremulRgba {
  float b = 0.0f;
  float g = 0.0f;
  float r = 0.0f;
  float a = 0.0f;
};

PremulRgba ComputePillInteriorBg(const ThemeDef& t);

class IslandRenderer {
public:
  IslandRenderer() = default;
  ~IslandRenderer();

  IslandRenderer(const IslandRenderer&) = delete;
  IslandRenderer& operator=(const IslandRenderer&) = delete;

  static constexpr int kCompactPillStageH = 68;

  bool Initialize();
  void Shutdown();

  bool EnsureSurface(int stageDipW, int stageDipH, UINT dpi);
  void HibernateD2D();

  LayoutMetrics ComputeLayoutMetrics(const IslandState& state);

  bool RenderFrame(
    const IslandState& state,
    const MorphFrame& morph,
    int64_t nowMs,
    HitId hoveredId,
    HitId pressedId);

  bool CanRenderBusyHaloOnly(int stageDipW, int stageDipH, UINT dpi) const;
  bool RenderBusyHaloOnly(const IslandState& state, const MorphFrame& morph);

  bool PresentToLayeredWindow(HWND hwnd, int winX, int winY);
  bool SaveSurfaceToPng(const std::wstring& filePath);

  HitId HitTest(float dipX, float dipY, const MorphFrame& morph) const;
  bool IsHandCursorHit(HitId id) const;
  bool GetControlRect(HitId id, D2D1_RECT_F& outRect) const;
  std::wstring GetTooltipText(HitId id, const IslandState& state) const;

  // Creates a 32bpp premultiplied DIB HBITMAP of a colored palette dot for native Win32 menus
  HBITMAP CreatePaletteDotBitmap(uint32_t fillArgb, uint32_t strokeArgb, int pxSize);

  int PixelWidth() const { return pixelW_; }
  int PixelHeight() const { return pixelH_; }
  int StageDipHeight() const { return stageDipH_; }
  UINT Dpi() const { return dpi_; }
  double LastPillTubeInnerW() const { return static_cast<double>(lastPillTubeInnerW_); }
  const uint8_t* DibPixels() const { return static_cast<const uint8_t*>(dibBits_); }

private:
  struct TextFormatKey {
    int sizeTenth = 120;
    int weight = 400;
    int hAlign = 0;
    int vAlign = 0;
    bool ellipsis = false;
    bool operator==(const TextFormatKey& o) const = default;
  };
  struct TextFormatEntry {
    TextFormatKey key;
    ComPtr<IDWriteTextFormat> fmt;
  };

  struct ComicGeoKey {
    std::wstring text;
    int sizeTenth = 120;
    bool heavy = true;
    bool operator==(const ComicGeoKey& o) const = default;
  };
  struct ComicGeoEntry {
    ComicGeoKey key;
    ComPtr<ID2D1Geometry> geo;
    float width = 0.0f;
    float height = 0.0f;
    float optCy = 0.0f;
  };

  struct ExpandedLayout {
    float expLeft = 44.0f;
    float expTop = 22.0f;
    float expW = 322.0f;
    float totalH = 172.0f;

    D2D1_RECT_F row0Rect{};
    D2D1_RECT_F autoFollowRect{};
    D2D1_RECT_F keepGroupRect{};
    D2D1_RECT_F keepToggleRect{};
    D2D1_RECT_F keepSepRect{};
    D2D1_RECT_F keepMinusRect{};
    D2D1_RECT_F keepMaxRect{};
    D2D1_RECT_F keepPlusRect{};

    bool showQuotaToggle = false;
    D2D1_RECT_F quotaToggleRect{};
    D2D1_RECT_F hostOnlyRect{};
    D2D1_RECT_F lockExpandRect{};
    D2D1_RECT_F themeBtnRect{};
    D2D1_RECT_F refreshBtnRect{};
    D2D1_RECT_F closeBtnRect{};

    D2D1_RECT_F heroBoxRect{};
    D2D1_RECT_F heroHeaderRect{};
    D2D1_RECT_F heroLabelRect{};
    D2D1_RECT_F heroTokensRect{};
    D2D1_RECT_F pctPillRect{};
    D2D1_RECT_F wmPillRect{};
    D2D1_RECT_F heroThermRect{};
    bool showSubtitle = false;
    D2D1_RECT_F subtitleRect{};

    D2D1_RECT_F ttlHeaderRect{};
    D2D1_RECT_F ttlTrackRect{};

    bool showQuotaRow = false;
    D2D1_RECT_F quotaRowRect{};
    D2D1_RECT_F quota5hColRect{};
    D2D1_RECT_F quotaWkColRect{};

    D2D1_RECT_F copyPromptRect{};
    D2D1_RECT_F copyBriefRect{};
    D2D1_RECT_F copyCompactRect{};

    float heroTubeInnerW = 286.1f;
    float ttlTrackInnerW = 316.0f;
  };

  void ReleaseSurface();
  bool EnsureDWrite();
  bool EnsureD2DAndWic();
  bool EnsureRenderTarget();
  IDWriteTextFormat* GetTextFormat(
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool ellipsis = false);

  ComPtr<IDWriteTextLayout> CreateTextLayout(
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    float maxW,
    float maxH,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool tabular = false,
    bool ellipsis = false);

  D2D1_SIZE_F MeasureText(
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    bool tabular = false);

  const ComicGeoEntry* GetOrBuildComicGeo(std::wstring_view text, float fontSize, bool heavy);
  D2D1_SIZE_F MeasureComicText(
    std::wstring_view text,
    float fontSize,
    bool heavy,
    float strokeThick,
    float shadowOffset,
    bool hasSecondary);

  void DrawComicText(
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
    float skewDeg = 0.0f);

  void DrawPlainText(
    const D2D1_RECT_F& rect,
    std::wstring_view text,
    float fontSize,
    DWRITE_FONT_WEIGHT weight,
    uint32_t argb,
    DWRITE_TEXT_ALIGNMENT hAlign,
    DWRITE_PARAGRAPH_ALIGNMENT vAlign,
    bool tabular = false,
    bool ellipsis = false);

  ID2D1SolidColorBrush* Brush(uint32_t argb, float opacityMul = 1.0f);
  ID2D1SolidColorBrush* StrokeBrush(uint32_t argb, float opacityMul = 1.0f);
  ComPtr<ID2D1LinearGradientBrush> CreateHGrad(
    const D2D1_RECT_F& rect,
    uint32_t argb1,
    uint32_t argb2);

  void DrawRightRoundedRect(
    const D2D1_RECT_F& rect,
    float rightRadius,
    ID2D1Brush* fill,
    ID2D1Brush* stroke,
    float strokeWidth,
    bool strokeLeft = true);

  ComPtr<ID2D1PathGeometry> BuildChamferedGeometry(const D2D1_RECT_F& rect, float chamfer) const;
  void DrawDiamond(
    D2D1_POINT_2F center,
    float radius,
    uint32_t fillArgb,
    float fillOpMul,
    uint32_t strokeArgb,
    float strokeW);
  void DrawComicHazardStripe(
    const D2D1_RECT_F& innerRect,
    float topRightChamfer,
    float stripeH,
    uint32_t colorA,
    uint32_t colorB,
    uint32_t inkRuleColor);

  void DrawPillView(const IslandState& state, const MorphFrame& morph, int64_t nowMs);
  void DrawExpandedView(
    const IslandState& state,
    const MorphFrame& morph,
    const ExpandedLayout& lay,
    int64_t nowMs,
    HitId hoveredId,
    HitId pressedId);
  ExpandedLayout BuildExpandedLayout(const IslandState& state);

  void DrawIconBolt(const D2D1_RECT_F& box, uint32_t fillArgb);
  void DrawIconQuota(const D2D1_RECT_F& box, uint32_t fgArgb);
  void DrawIconHostOnly(const D2D1_RECT_F& box, uint32_t fgArgb);
  void DrawIconPin(const D2D1_RECT_F& box, uint32_t fgArgb);
  void DrawIconTheme(const D2D1_RECT_F& box, uint32_t fgArgb);
  void DrawIconRefresh(const D2D1_RECT_F& box, uint32_t fgArgb);
  void DrawIconClose(const D2D1_RECT_F& box, uint32_t fgArgb);

  ComPtr<ID2D1Factory> d2dFactory_;
  ComPtr<IDWriteFactory> dwriteFactory_;
  ComPtr<IWICImagingFactory> wicFactory_;
  ComPtr<IDWriteTypography> tabularTypography_;
  ComPtr<ID2D1StrokeStyle> roundStroke_;

  ComPtr<IWICBitmap> wicBitmap_;
  ComPtr<ID2D1RenderTarget> rt_;
  ComPtr<ID2D1SolidColorBrush> solidBrush_;
  ComPtr<ID2D1SolidColorBrush> strokeBrush_;
  float viewOpacity_ = 1.0f;

  HDC memDc_ = nullptr;
  HBITMAP dibBitmap_ = nullptr;
  HGDIOBJ oldBitmap_ = nullptr;
  void* dibBits_ = nullptr;

  int stageDipW_ = 0;
  int stageDipH_ = 0;
  int pixelW_ = 0;
  int pixelH_ = 0;
  UINT dpi_ = 96;

  std::vector<TextFormatEntry> formatCache_;
  std::vector<ComicGeoEntry> comicCache_;
  std::vector<HitRect> hitRects_;
  bool fontMetricsLoaded_ = false;
  float fontAscentRatio_ = 0.880f;
  float fontDescentRatio_ = 0.120f;
  float fontLineGapRatio_ = 0.0f;
  float lastPillTubeInnerW_ = 52.0f;
  bool pillStaticReady_ = false;
};

} // namespace island
