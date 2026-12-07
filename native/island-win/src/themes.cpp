#include "themes.h"

#include "config.h"

#include <cmath>
#include <cstdio>
#include <string>

namespace island {

uint32_t ThemeDef::ComicInkColor() const {
  if (isMocha) return 0xFF050608u;
  std::string_view p(palette);
  if (p == "pandora") return 0xFF141414u;
  if (p == "echo3") return 0xFF101929u;
  return 0xFF12161Eu;
}

uint32_t ThemeDef::ComicShellInkBorder() const {
  std::string_view p(palette);
  if (isMocha) {
    if (p == "pandora") return 0xFF0A0B0Eu;
    if (p == "echo3") return 0xFF060712u;
    return 0xFF07090Du;
  }
  if (p == "pandora") return 0xFF141414u;
  if (p == "echo3") return 0xFF101929u;
  return 0xFF12161Eu;
}

uint32_t ThemeDef::ComicStripeColorA() const {
  return accentBg;
}

uint32_t ThemeDef::ComicStripeColorB() const {
  std::string_view p(palette);
  if (p == "pandora") return 0xFF141414u;
  if (p == "echo3") return isMocha ? 0xFF0E0B26u : 0xFF101929u;
  return isMocha ? 0xFF131720u : 0xFF12161Eu;
}

uint32_t ThemeDef::ComicHeroFillColor() const {
  return isMocha ? 0xFFF6FAFFu : accentBg;
}

bool ThemeDef::HasComicSecondaryShadow() const {
  return isComic && isMocha;
}

uint32_t ThemeDef::ComicSecondaryShadowColor() const {
  return accentBg;
}

const std::array<ThemeDef, kThemeCount>& GetAllThemes() {
  static const std::array<ThemeDef, kThemeCount> kThemes = {{
    // 0: macaron:light
    {
      "macaron:light", "macaron", "light", false, false,
      0xFAF4F4F0u, 0xFF141414u, 0xFF141414u, 0.20,
      0xFFFFFFFFu, 0xFF141414u, 0xFFC46A00u, 0xFFB42318u,
      0xFF141414u, 0xFF57595Eu, 0xFFC8C8C0u,
      0xFF24262Du, 0xFF141414u,
      0x66FFFFFFu, 0xCCFFC900u, 0xCCFF6B4Au,
      0xFFB1FF6Bu, 0xFF98F5FFu, 0xFFFFC900u, 0xFFFF8C1Au, 0xFFFF6B4Au, 0xFFFF4D8Du,
      0xFF1E5600u, 0xFFEEFFDEu, 0xFF246300u,
      0xFF8A4600u, 0xFFFFF1DCu, 0xFFC46A00u,
      0xFFB42318u, 0xFFFFEDE8u, 0xFFB42318u,
      0xFFFFC900u, 0xFF141414u, 0xFF141414u,
      0xFFB1FF6Bu, 0xFF141414u, 0xFF141414u,
      0xFFFFC900u, 0xFF141414u, 0xFF141414u,
      0xFFD8FAFFu, 0xFF055E73u, 0xFF141414u,
      0xFFFFFFFFu, 0xFF57595Eu, 0xFF141414u,
      0xFFFFFFFFu, 0xFF141414u, 0xFF141414u,
      0xFFFFFFFFu, 0xFF141414u, 0xFF141414u,
      0xFF055E73u, 0xFF8A4600u, 0xFFB42318u,
      0xFF98F5FFu, 0xFFFFC900u, 0xFFFF6B4Au,
      1.6
    },
    // 1: macaron:mocha
    {
      "macaron:mocha", "macaron", "mocha", true, false,
      0xF211141Bu, 0xFF3A4258u, 0xFF000000u, 0.44,
      0xFF181C26u, 0xFF343B4Eu, 0xFFFFD25Au, 0xFFFF6B4Au,
      0xFFF4F5F7u, 0xFF9AA2B4u, 0xFF2C3242u,
      0xFF0A0C10u, 0xFF343B4Eu,
      0x55FFFFFFu, 0xCCFFC900u, 0xCCFF6B4Au,
      0xFFB1FF6Bu, 0xFF98F5FFu, 0xFFFFC900u, 0xFFFF9E2Cu, 0xFFFF6B4Au, 0xFFFF90E8u,
      0xFFB1FF6Bu, 0x24B1FF6Bu, 0x66B1FF6Bu,
      0xFFFFD25Au, 0x24FFD25Au, 0x66FFD25Au,
      0xFFFF6B4Au, 0x24FF6B4Au, 0x66FF6B4Au,
      0xFFFFC900u, 0xFF141414u, 0xFF141414u,
      0x26B1FF6Bu, 0xFFB1FF6Bu, 0xFFB1FF6Bu,
      0x28FFC900u, 0xFFFFC900u, 0xFFFFC900u,
      0x2298F5FFu, 0xFF98F5FFu, 0x6698F5FFu,
      0xFF1C202Bu, 0xFF9AA2B4u, 0xFF343B4Eu,
      0xFF1C202Bu, 0xFFC6CDDCu, 0xFF343B4Eu,
      0xFF1E222Du, 0xFFF4F5F7u, 0xFF3B4256u,
      0xFF98F5FFu, 0xFFFFD25Au, 0xFFFF6B4Au,
      0xFF98F5FFu, 0xFFFFD25Au, 0xFFFF6B4Au,
      1.5
    },
    // 2: sakura:light
    {
      "sakura:light", "sakura", "light", false, false,
      0xFAFFF5F8u, 0xFFF4A5BAu, 0xFF8F2447u, 0.16,
      0xFFFFF9FBu, 0xFFFFC2D1u, 0xFFD4846Au, 0xFFB83254u,
      0xFF733146u, 0xFF85455Au, 0xFFFFC2D1u,
      0xFFFFE5ECu, 0xFFF4A5BAu,
      0x888F2447u, 0xCCD4846Au, 0xCCB83254u,
      0xFFFFB8CAu, 0xFFFF8FABu, 0xFFF5B89Eu, 0xFFD4846Au, 0xFFE0527Bu, 0xFFB83254u,
      0xFF8C2B4Bu, 0xFFFFEAF0u, 0xFFF4A5BAu,
      0xFF8A3E2Du, 0xFFFFF0EBu, 0xFFE5A58Eu,
      0xFF8E1B3Au, 0xFFFFE0E9u, 0xFFB83254u,
      0xFFFF8FABu, 0xFF4E182Au, 0xFFE87498u,
      0xFFFFD6E2u, 0xFF733146u, 0xFFF4A5BAu,
      0xFFFFF0EBu, 0xFF8A3E2Du, 0xFFD4846Au,
      0xFFFFE5ECu, 0xFF8F2447u, 0xFFF4A5BAu,
      0xFFFFF9FBu, 0xFF85455Au, 0xFFFFC2D1u,
      0xFFFFF9FBu, 0xFF733146u, 0xFFFFC2D1u,
      0xFFFFF9FBu, 0xFF733146u, 0xFFF4A5BAu,
      0xFF8C2B4Bu, 0xFF8A3E2Du, 0xFF8E1B3Au,
      0xFFFF8FABu, 0xFFD4846Au, 0xFFB83254u,
      1.4
    },
    // 3: sakura:mocha
    {
      "sakura:mocha", "sakura", "mocha", true, false,
      0xF21A0E14u, 0xFF7C3F59u, 0xFF000000u, 0.48,
      0xFF25141Cu, 0xFF5C2E42u, 0xFFE89D84u, 0xFFE0527Bu,
      0xFFFCEAF0u, 0xFFC48EA2u, 0xFF5C2E42u,
      0xFF140A0Fu, 0xFF5C2E42u,
      0x66FCEAF0u, 0xCCF7BCA4u, 0xCCE0527Bu,
      0xFFFFC2D1u, 0xFFFF8FABu, 0xFFF7BCA4u, 0xFFE89D84u, 0xFFFF7F9Fu, 0xFFE0527Bu,
      0xFFFF9BB4u, 0x29FF8FABu, 0x66FF8FABu,
      0xFFF7BCA4u, 0x26F7BCA4u, 0x66F7BCA4u,
      0xFFFF7F9Fu, 0x2EE0527Bu, 0x88E0527Bu,
      0xFFFF8FABu, 0xFF2B0D18u, 0xFFFFA6BEu,
      0x29FF8FABu, 0xFFFF9BB4u, 0xFF7C3F59u,
      0x26F7BCA4u, 0xFFF7BCA4u, 0xFFE89D84u,
      0x29FF8FABu, 0xFFFFA6BEu, 0xFF7C3F59u,
      0xFF301A24u, 0xFFC48EA2u, 0xFF5C2E42u,
      0xFF301A24u, 0xFFFCEAF0u, 0xFF5C2E42u,
      0xFF301A24u, 0xFFFCEAF0u, 0xFF7C3F59u,
      0xFFFFA6BEu, 0xFFF7BCA4u, 0xFFFF7F9Fu,
      0xFFFF8FABu, 0xFFF7BCA4u, 0xFFE0527Bu,
      1.4
    },
    // 4: unit00:light
    {
      "unit00:light", "unit00", "light", false, false,
      0xFAF8FCFFu, 0xFF68A5D4u, 0xFF1B5A8Cu, 0.16,
      0xFFFFFFFFu, 0xFF87B9DFu, 0xFFC96A1Bu, 0xFFC43B59u,
      0xFF173A54u, 0xFF3C6888u, 0xFFBAD9EEu,
      0xFFDFEFFBu, 0xFF87B9DFu,
      0x88246EA8u, 0xCCC96A1Bu, 0xCCC43B59u,
      0xFF5CA4DFu, 0xFF246EA8u, 0xFFF0A45Cu, 0xFFC96A1Bu, 0xFFE05574u, 0xFFC43B59u,
      0xFF135D4Fu, 0xFFE6F7F3u, 0xFF8CD4C5u,
      0xFF8C4508u, 0xFFFFF4E8u, 0xFFF0B982u,
      0xFF99213Eu, 0xFFFDECEFu, 0xFFECA3B4u,
      0xFF246EA8u, 0xFFFFFFFFu, 0xFF1B5A8Cu,
      0xFFD6EBFCu, 0xFF173A54u, 0xFF68A5D4u,
      0xFFFFF4E8u, 0xFF8C4508u, 0xFFC96A1Bu,
      0xFFE3F2FDu, 0xFF1B5A8Cu, 0xFF68A5D4u,
      0xFFF1F8FEu, 0xFF3C6888u, 0xFFBAD9EEu,
      0xFFF1F8FEu, 0xFF173A54u, 0xFFBAD9EEu,
      0xFFFFFFFFu, 0xFF173A54u, 0xFF87B9DFu,
      0xFF1B5A8Cu, 0xFF8C4508u, 0xFF99213Eu,
      0xFF246EA8u, 0xFFC96A1Bu, 0xFFC43B59u,
      1.4
    },
    // 5: unit00:mocha
    {
      "unit00:mocha", "unit00", "mocha", true, false,
      0xF20A141Eu, 0xFF3F76A3u, 0xFF000000u, 0.50,
      0xFF112030u, 0xFF264866u, 0xFFF0A45Cu, 0xFFF06482u,
      0xFFE4F2FCu, 0xFF82B0D2u, 0xFF264866u,
      0xFF071018u, 0xFF264866u,
      0x66E4F2FCu, 0xCCF7BE84u, 0xCCF06482u,
      0xFF87CEF7u, 0xFF4BA3DFu, 0xFFF7BE84u, 0xFFF0A45Cu, 0xFFFF8BA4u, 0xFFF06482u,
      0xFF6EE3CBu, 0x264CD4B8u, 0x664CD4B8u,
      0xFFF7BE84u, 0x26F0A45Cu, 0x66F0A45Cu,
      0xFFFF8BA4u, 0x2CF06482u, 0x88F06482u,
      0xFF66BDF2u, 0xFF07131Du, 0xFF87CEF7u,
      0x2666BDF2u, 0xFF8CD0F8u, 0xFF3F76A3u,
      0x26F0A45Cu, 0xFFF7BE84u, 0xFFF0A45Cu,
      0x2666BDF2u, 0xFF8CD0F8u, 0xFF3F76A3u,
      0xFF162A3Eu, 0xFF82B0D2u, 0xFF264866u,
      0xFF162A3Eu, 0xFFE4F2FCu, 0xFF264866u,
      0xFF162A3Eu, 0xFFE4F2FCu, 0xFF3F76A3u,
      0xFF8CD0F8u, 0xFFF7BE84u, 0xFFFF8BA4u,
      0xFF66BDF2u, 0xFFF0A45Cu, 0xFFF06482u,
      1.4
    },
    // 6: kairos:light
    {
      "kairos:light", "kairos", "light", false, true,
      0xFFF2F5F9u, 0xFF12161Eu, 0xFF12161Eu, 0.28,
      0xFFFFFFFFu, 0xFF007DA8u, 0xFFC97A00u, 0xFFD42626u,
      0xFF12161Eu, 0xFF475569u, 0xFF5E708Cu,
      0xFF23262Eu, 0xFF12161Eu,
      0x88007DA8u, 0xCCC97A00u, 0xCCD42626u,
      0xFF0099CCu, 0xFF007DA8u, 0xFFF4D03Fu, 0xFFC97A00u, 0xFFFF4D4Du, 0xFFD42626u,
      0xFF13661Eu, 0xFFE7F8E8u, 0xFF239618u,
      0xFF7C4A00u, 0xFFFFF6DBu, 0xFFC97A00u,
      0xFF9E1414u, 0xFFFDEAEAu, 0xFFD42626u,
      0xFFFFB900u, 0xFF12161Eu, 0xFF12161Eu,
      0xFFE0F4FAu, 0xFF005C7Du, 0xFF12161Eu,
      0xFFFFF6DBu, 0xFF7C4A00u, 0xFF12161Eu,
      0xFFE0F4FAu, 0xFF005C7Du, 0xFF12161Eu,
      0xFFE4EAF2u, 0xFF475569u, 0xFF12161Eu,
      0xFFE4EAF2u, 0xFF12161Eu, 0xFF12161Eu,
      0xFFE4EAF2u, 0xFF12161Eu, 0xFF12161Eu,
      0xFF005C7Du, 0xFF7C4A00u, 0xFF9E1414u,
      0xFF007DA8u, 0xFFC97A00u, 0xFFD42626u,
      2.5
    },
    // 7: kairos:mocha
    {
      "kairos:mocha", "kairos", "mocha", true, true,
      0xFF131720u, 0xFFFFB900u, 0xFF050609u, 0.56,
      0xFF191F2Bu, 0xFF00D2FFu, 0xFFF4D03Fu, 0xFFFF4D4Du,
      0xFFE8EEF5u, 0xFF8D9DB5u, 0xFF3B4C69u,
      0xFF07090Du, 0xFF3B4C69u,
      0x8800D2FFu, 0xCCF4D03Fu, 0xCCFF4D4Du,
      0xFF4CE8FFu, 0xFF00D2FFu, 0xFFF7DC6Fu, 0xFFF4D03Fu, 0xFFFF8585u, 0xFFFF4D4Du,
      0xFF6BE858u, 0x263EC427u, 0x883EC427u,
      0xFFF7DC6Fu, 0x26F4D03Fu, 0x88F4D03Fu,
      0xFFFF8585u, 0x2CFF4D4Du, 0x88FF4D4Du,
      0xFFFFB900u, 0xFF121214u, 0xFF07090Du,
      0x2600D2FFu, 0xFF7BE8FFu, 0xFF00D2FFu,
      0x26F4D03Fu, 0xFFF7DC6Fu, 0xFFF4D03Fu,
      0x2600D2FFu, 0xFF7BE8FFu, 0xFF00D2FFu,
      0xFF232C3Du, 0xFF8D9DB5u, 0xFF3B4C69u,
      0xFF232C3Du, 0xFFE8EEF5u, 0xFF3B4C69u,
      0xFF232C3Du, 0xFFE8EEF5u, 0xFF3B4C69u,
      0xFF7BE8FFu, 0xFFF7DC6Fu, 0xFFFF8585u,
      0xFF00D2FFu, 0xFFF4D03Fu, 0xFFFF4D4Du,
      2.5
    },
    // 8: pandora:light
    {
      "pandora:light", "pandora", "light", false, true,
      0xFFF5ECDAu, 0xFF141414u, 0xFF141414u, 0.28,
      0xFFFCF7ECu, 0xFFE7820Bu, 0xFFC97A00u, 0xFFD42626u,
      0xFF161412u, 0xFF594B3Bu, 0xFF87674Au,
      0xFF23262Eu, 0xFF141414u,
      0x880E7E8Au, 0xCCC97A00u, 0xCCD42626u,
      0xFF14A3B2u, 0xFF0E7E8Au, 0xFFF4D03Fu, 0xFFC97A00u, 0xFFFF4D4Du, 0xFFD42626u,
      0xFF166B10u, 0xFFE7F6E3u, 0xFF239618u,
      0xFF7E4700u, 0xFFFFF1CCu, 0xFFC97A00u,
      0xFF9B1515u, 0xFFFCE6E2u, 0xFFD42626u,
      0xFFFFCC00u, 0xFF141414u, 0xFF141414u,
      0xFFDDF4F5u, 0xFF0A5B64u, 0xFF141414u,
      0xFFFFF1CCu, 0xFF7E4700u, 0xFF141414u,
      0xFFDDF4F5u, 0xFF0A5B64u, 0xFF141414u,
      0xFFE7D6B1u, 0xFF594B3Bu, 0xFF141414u,
      0xFFE7D6B1u, 0xFF161412u, 0xFF141414u,
      0xFFE7D6B1u, 0xFF161412u, 0xFF141414u,
      0xFF0A5B64u, 0xFF7E4700u, 0xFF9B1515u,
      0xFF0E7E8Au, 0xFFC97A00u, 0xFFD42626u,
      2.5
    },
    // 9: pandora:mocha
    {
      "pandora:mocha", "pandora", "mocha", true, true,
      0xFF1A1F27u, 0xFFFFCC00u, 0xFF08090Cu, 0.56,
      0xFF222933u, 0xFFFCB100u, 0xFFF4D03Fu, 0xFFFF4D4Du,
      0xFFE1E8EDu, 0xFF94A6B5u, 0xFF3B4C66u,
      0xFF0A0B0Eu, 0xFF3B4C66u,
      0x8811CCCFu, 0xCCF4D03Fu, 0xCCFF4D4Du,
      0xFF42E8EBu, 0xFF11CCCFu, 0xFFF7DC6Fu, 0xFFF4D03Fu, 0xFFFF8F8Fu, 0xFFFF4D4Du,
      0xFF6BE858u, 0x263EC427u, 0x883EC427u,
      0xFFF7DC6Fu, 0x26F4D03Fu, 0x88F4D03Fu,
      0xFFFF8F8Fu, 0x2CFF4D4Du, 0x88FF4D4Du,
      0xFFFFCC00u, 0xFF141414u, 0xFF0A0B0Eu,
      0x2611CCCFu, 0xFF74ECF0u, 0xFF11CCCFu,
      0x26F4D03Fu, 0xFFF7DC6Fu, 0xFFF4D03Fu,
      0x2611CCCFu, 0xFF74ECF0u, 0xFF11CCCFu,
      0xFF2B3442u, 0xFF94A6B5u, 0xFF3B4C66u,
      0xFF2B3442u, 0xFFE1E8EDu, 0xFF3B4C66u,
      0xFF2B3442u, 0xFFE1E8EDu, 0xFF3B4C66u,
      0xFF74ECF0u, 0xFFF7DC6Fu, 0xFFFF8F8Fu,
      0xFF11CCCFu, 0xFFF4D03Fu, 0xFFFF4D4Du,
      2.5
    },
    // 10: echo3:light
    {
      "echo3:light", "echo3", "light", false, true,
      0xFFEDF4FAu, 0xFF101929u, 0xFF101929u, 0.28,
      0xFFFFFFFFu, 0xFF0FB6BDu, 0xFFC97A00u, 0xFFD42626u,
      0xFF101929u, 0xFF47607Eu, 0xFF235789u,
      0xFF1B2433u, 0xFF101929u,
      0x880FB6BDu, 0xCCC97A00u, 0xCCD42626u,
      0xFF1AD0D8u, 0xFF0FB6BDu, 0xFFF4D03Fu, 0xFFC97A00u, 0xFFFF4D4Du, 0xFFD42626u,
      0xFF13661Eu, 0xFFE6F7E8u, 0xFF239618u,
      0xFF824900u, 0xFFFFF4D6u, 0xFFC97A00u,
      0xFF9E1414u, 0xFFFDEAEAu, 0xFFD42626u,
      0xFF0FB6BDu, 0xFF07191Cu, 0xFF101929u,
      0xFFDCF7F8u, 0xFF00737Au, 0xFF101929u,
      0xFFFFF4D6u, 0xFF824900u, 0xFF101929u,
      0xFFDCF7F8u, 0xFF00737Au, 0xFF101929u,
      0xFFDCEAF5u, 0xFF47607Eu, 0xFF101929u,
      0xFFDCEAF5u, 0xFF101929u, 0xFF101929u,
      0xFFDCEAF5u, 0xFF101929u, 0xFF101929u,
      0xFF00737Au, 0xFF824900u, 0xFF9E1414u,
      0xFF0FB6BDu, 0xFFC97A00u, 0xFFD42626u,
      2.5
    },
    // 11: echo3:mocha
    {
      "echo3:mocha", "echo3", "mocha", true, true,
      0xFF0E1028u, 0xFF11CCCFu, 0xFF04050Fu, 0.58,
      0xFF151C36u, 0xFF11CCCFu, 0xFFFCB100u, 0xFFFF4D4Du,
      0xFFE6F2FAu, 0xFF8CA9C4u, 0xFF36716Bu,
      0xFF060712u, 0xFF36716Bu,
      0x8811CCCFu, 0xCCFCB100u, 0xCCFF4D4Du,
      0xFF42E8EBu, 0xFF11CCCFu, 0xFFFFD04Du, 0xFFFCB100u, 0xFFFF8585u, 0xFFFF4D4Du,
      0xFF6BE858u, 0x263EC427u, 0x883EC427u,
      0xFFFFD04Du, 0x26FCB100u, 0x88FCB100u,
      0xFFFF8585u, 0x2CFF4D4Du, 0x88FF4D4Du,
      0xFF11CCCFu, 0xFF07161Bu, 0xFF060712u,
      0x2611CCCFu, 0xFF7CF4F6u, 0xFF11CCCFu,
      0x26FCB100u, 0xFFFFD04Du, 0xFFFCB100u,
      0x2611CCCFu, 0xFF7CF4F6u, 0xFF11CCCFu,
      0xFF1E2A4Du, 0xFF8CA9C4u, 0xFF36716Bu,
      0xFF1E2A4Du, 0xFFE6F2FAu, 0xFF36716Bu,
      0xFF1E2A4Du, 0xFFE6F2FAu, 0xFF36716Bu,
      0xFF7CF4F6u, 0xFFFFD04Du, 0xFFFF8585u,
      0xFF11CCCFu, 0xFFFCB100u, 0xFFFF4D4Du,
      2.5
    },
    // 12: candy:light
    {
      "candy:light", "candy", "light", false, false,
      0xFAF4F4F0u, 0xFF141414u, 0xFF141414u, 0.24,
      0xFFFFFFFFu, 0xFF141414u, 0xFFB56E00u, 0xFFB82318u,
      0xFF141414u, 0xFF545760u, 0xFFC8C8C0u,
      0xFF1E2028u, 0xFF141414u,
      0x66FFFFFFu, 0xCCFFC900u, 0xCCFF6B4Au,
      0xFFB1FF6Bu, 0xFF98F5FFu, 0xFFFFC900u, 0xFFFFAE33u, 0xFFFF6B4Au, 0xFFFF90E8u,
      0xFF1C5700u, 0xFFB1FF6Bu, 0xFF141414u,
      0xFF7A4700u, 0xFFFFC900u, 0xFF141414u,
      0xFFA61E14u, 0xFFFFEDE8u, 0xFFB82318u,
      0xFF98F5FFu, 0xFF141414u, 0xFF141414u,
      0xFFB1FF6Bu, 0xFF141414u, 0xFF141414u,
      0xFFFFC900u, 0xFF141414u, 0xFF141414u,
      0xFFE3FDFFu, 0xFF03576Bu, 0xFF141414u,
      0xFFFFFFFFu, 0xFF545760u, 0xFF141414u,
      0xFFFFFFFFu, 0xFF141414u, 0xFF141414u,
      0xFFFFFFFFu, 0xFF141414u, 0xFF141414u,
      0xFF03576Bu, 0xFF7A4700u, 0xFFA61E14u,
      0xFF98F5FFu, 0xFFFFC900u, 0xFFFF6B4Au,
      1.8
    },
    // 13: candy:mocha
    {
      "candy:mocha", "candy", "mocha", true, false,
      0xF2111520u, 0xFF98F5FFu, 0xFF040409u, 0.50,
      0xFF191F2Eu, 0xFF98F5FFu, 0xFFFFC900u, 0xFFFF6B4Au,
      0xFFF5F9FFu, 0xFF9BA8C7u, 0xFF384361u,
      0xFF242D45u, 0xFF56658Fu,
      0x6698F5FFu, 0xCCFFC900u, 0xCCFF6B4Au,
      0xFFB1FF6Bu, 0xFF98F5FFu, 0xFFFFC900u, 0xFFFFAE33u, 0xFFFF6B4Au, 0xFFFF90E8u,
      0xFFB1FF6Bu, 0x28B1FF6Bu, 0xFFB1FF6Bu,
      0xFFFFD54Fu, 0x28FFC900u, 0xFFFFC900u,
      0xFFFF9780u, 0x2EFF6B4Au, 0xFFFF6B4Au,
      0xFF98F5FFu, 0xFF141414u, 0xFF98F5FFu,
      0x28B1FF6Bu, 0xFFB1FF6Bu, 0xFFB1FF6Bu,
      0x28FFC900u, 0xFFFFD54Fu, 0xFFFFC900u,
      0x2898F5FFu, 0xFF98F5FFu, 0xFF98F5FFu,
      0xFF232B40u, 0xFF9BA8C7u, 0xFF384361u,
      0xFF232B40u, 0xFFF5F9FFu, 0xFF56658Fu,
      0xFF232B40u, 0xFFF5F9FFu, 0xFF56658Fu,
      0xFF98F5FFu, 0xFFFFD54Fu, 0xFFFF9780u,
      0xFF98F5FFu, 0xFFFFC900u, 0xFFFF6B4Au,
      1.6
    },
    // 14: classic:light
    {
      "classic:light", "classic", "light", false, false,
      0xFAFFFFFFu, 0xFFCBD2DCu, 0xFF0F172Au, 0.16,
      0xFFF2F7FFu, 0xFFBFDBFEu, 0xFFF59E0Bu, 0xFFF87171u,
      0xFF0F172Au, 0xFF5B6472u, 0xFFDDE3ECu,
      0xFFE2E8F0u, 0xFF94A3B8u,
      0x66475569u, 0xCCCA8A04u, 0xCCDC2626u,
      0xFF2563EBu, 0xFF0EA5E9u, 0xFFF59E0Bu, 0xFFEA580Cu, 0xFFEF4444u, 0xFFDC2626u,
      0xFF166534u, 0xFFECFDF5u, 0xFFBBF7D0u,
      0xFF92400Eu, 0xFFFFFBEBu, 0xFFFDE68Au,
      0xFF991B1Bu, 0xFFFEF2F2u, 0xFFFECACAu,
      0xFF2563EBu, 0xFFFFFFFFu, 0xFF1D4ED8u,
      0xFFECFDF5u, 0xFF166534u, 0xFF86EFACu,
      0xFFFFFBEBu, 0xFF92400Eu, 0xFFFCD34Du,
      0xFFEFF6FFu, 0xFF1E40AFu, 0xFF93C5FDu,
      0xFFF8FAFCu, 0xFF64748Bu, 0xFFCBD5E1u,
      0xFFF8FAFCu, 0xFF334155u, 0xFFCBD5E1u,
      0xFFFFFFFFu, 0xFF111827u, 0xFFCBD5E1u,
      0xFF1D4ED8u, 0xFFB45309u, 0xFFB91C1Cu,
      0xFF2563EBu, 0xFFF59E0Bu, 0xFFEF4444u,
      1.2
    },
    // 15: classic:mocha
    {
      "classic:mocha", "classic", "mocha", true, false,
      0xF20E0E17u, 0xFF313244u, 0xFF000000u, 0.46,
      0xFF161623u, 0xFF313244u, 0xFFF9E2AFu, 0xFFF38BA8u,
      0xFFCDD6F4u, 0xFF9399B2u, 0xFF313244u,
      0xFF1E1E2Eu, 0xFF45475Au,
      0x55CDD6F4u, 0xCCF9E2AFu, 0xCCF38BA8u,
      0xFF89B4FAu, 0xFF94E2D5u, 0xFFFAB387u, 0xFFF9E2AFu, 0xFFF38BA8u, 0xFFEBA0ACu,
      0xFFA6E3A1u, 0x1FA6E3A1u, 0x55A6E3A1u,
      0xFFF9E2AFu, 0x1FF9E2AFu, 0x55F9E2AFu,
      0xFFF38BA8u, 0x1FF38BA8u, 0x55F38BA8u,
      0xFFCBA6F7u, 0xFF11111Bu, 0xFFCBA6F7u,
      0x22A6E3A1u, 0xFFA6E3A1u, 0x55A6E3A1u,
      0x22F9E2AFu, 0xFFF9E2AFu, 0x55F9E2AFu,
      0x2289B4FAu, 0xFF89B4FAu, 0x5589B4FAu,
      0xFF181825u, 0xFF9399B2u, 0xFF313244u,
      0xFF181825u, 0xFFBAC2DEu, 0xFF313244u,
      0xFF181825u, 0xFFCDD6F4u, 0xFF313244u,
      0xFF89B4FAu, 0xFFF9E2AFu, 0xFFF38BA8u,
      0xFF89B4FAu, 0xFFF9E2AFu, 0xFFF38BA8u,
      1.2
    }
  }};
  return kThemes;
}

const ThemeDef& FindThemeByKey(std::string_view key) {
  const auto& all = GetAllThemes();
  for (const auto& t : all) {
    if (key == t.key) return t;
  }
  return all[0]; // macaron:light
}

bool HasThemeKey(std::string_view key) {
  for (const auto& t : GetAllThemes()) {
    if (key == t.key) return true;
  }
  return false;
}

const std::array<PaletteMenuDef, kPaletteCount>& GetPaletteMenuDefs() {
  static const std::array<PaletteMenuDef, kPaletteCount> kDefs = {{
    {"macaron", L"马卡龙",      L"Macaron",       0xFFFFC900u, 0xFF141414u},
    {"sakura",  L"樱花粉雪",    L"Sakura Snow",   0xFFFF8FABu, 0xFF733146u},
    {"unit00",  L"零号机",      L"Unit-00",       0xFF66BDF2u, 0xFF246EA8u},
    {"kairos",  L"凯罗斯 BL4",  L"Kairos (BL4)",  0xFFFFB900u, 0xFF07090Du},
    {"pandora", L"潘多拉 BL2",  L"Pandora (BL2)", 0xFFFFCC00u, 0xFF141414u},
    {"echo3",   L"ECHO-3 全息", L"ECHO-3 (BL3)",  0xFF11CCCFu, 0xFF0E0B26u},
    {"candy",   L"糖果弹窗",    L"Candy Window",  0xFF98F5FFu, 0xFF141414u},
    {"classic", L"经典",        L"Classic",       0xFF2563EBu, 0xFF64748Bu}
  }};
  return kDefs;
}

const std::array<ModeMenuDef, kModeCount>& GetModeMenuDefs() {
  static const std::array<ModeMenuDef, kModeCount> kDefs = {{
    {"light", L"浅色 (Light)", L"Light"},
    {"mocha", L"深色 (Mocha)", L"Dark (Mocha)"}
  }};
  return kDefs;
}

std::wstring GetUiText(std::string_view key, bool isZh) {
  if (key == "autoFollow")        return isZh ? L"自动跟随" : L"Auto";
  if (key == "locked")            return isZh ? L"已锁定" : L"Locked";
  if (key == "keepOn")            return isZh ? L"保活: 开" : L"Warm: ON";
  if (key == "keepOff")           return isZh ? L"保活: 关" : L"Warm: OFF";
  if (key == "ttlTitle")          return isZh ? L"提示词缓存 TTL" : L"Prompt Cache TTL";
  if (key == "ttlExpired")        return isZh ? L"已过期" : L"Expired";
  if (key == "ttlCold")           return isZh ? L"等待会话" : L"Waiting";
  if (key == "copyPrompt")        return isZh ? L"交接提示" : L"Prompt";
  if (key == "copyBrief")         return isZh ? L"实时简报" : L"Live Brief";
  if (key == "copyCompact")       return L"/compact";
  if (key == "tipCopyPrompt")     return isZh ? L"复制四节交接指令（含事实锚点、Git 现场与恢复命令，贴给当前窗口生成交接单）"
                                              : L"Copy 4-section handoff prompt (anchors, Git snapshot & resume commands)";
  if (key == "tipCopyBrief")      return isZh ? L"复制当前会话实时事实简报 Markdown（含检查点、已改文件与缓存诊断）"
                                              : L"Copy live session brief Markdown (checkpoint, modified files & cache diagnostics)";
  if (key == "tipCopyCompact")    return isZh ? L"复制单行 /compact 焦点压缩指令（保留约束、已改文件、失败报错与待办）"
                                              : L"Copy single-line /compact command with key session anchors";
  if (key == "tipKeepMinus")      return isZh ? L"减少当前会话最大自动保活次数（最少 1 次）"
                                              : L"Decrease max auto-keepalive rounds for this session (min 1)";
  if (key == "tipKeepPlus")       return isZh ? L"增加当前会话最大自动保活次数（最多 20 次）"
                                              : L"Increase max auto-keepalive rounds for this session (max 20)";
  if (key == "copyBusy")          return isZh ? L"生成中…" : L"Working…";
  if (key == "copied")            return isZh ? L"\u2713 已复制" : L"\u2713 Copied";
  if (key == "copiedCompat")      return isZh ? L"\u2713 已复制简版" : L"\u2713 Copied Brief";
  if (key == "copiedGeneric")     return isZh ? L"\u2713 已复制通用" : L"\u2713 Generic";
  if (key == "copyFail")          return isZh ? L"暂无会话" : L"No Session";
  if (key == "copyErr")           return isZh ? L"请求失败" : L"Req Failed";
  if (key == "copyTimeout")       return isZh ? L"请求超时" : L"Timed Out";
  if (key == "copyClipErr")       return isZh ? L"剪贴板忙" : L"Clip Busy";
  if (key == "wmOk")              return L"OK";
  if (key == "wmWarn")            return isZh ? L"偏高" : L"HIGH";
  if (key == "wmCrit")            return isZh ? L"危急" : L"HOT";
  if (key == "tipAuto")           return isZh ? L"点击切换：自动跟随最新会话 / 锁定当前会话"
                                              : L"Toggle Auto-Follow / Lock current conversation";
  if (key == "tipKeep")           return isZh ? L"开关当前会话提示词缓存自动保活"
                                              : L"Toggle automatic cache keepalive for current session";
  if (key == "tipLock")           return isZh ? L"切换：悬停自动收起 / 锁定展开卡片"
                                              : L"Toggle hover auto-collapse / pin expanded card";
  if (key == "tipTheme")          return isZh ? L"选择配色与明暗模式（点击展开菜单）"
                                              : L"Choose palette & light/dark mode";
  if (key == "tipRefresh")        return isZh ? L"立即刷新上下文与缓存数据" : L"Refresh telemetry now";
  if (key == "tipClose")          return isZh ? L"关闭灵动岛小窗" : L"Close companion island";
  if (key == "quota5h")           return L"5h";
  if (key == "quotaWk")           return isZh ? L"周" : L"Wk";
  if (key == "quotaFull")         return isZh ? L"满额" : L"Full";
  if (key == "quotaSoon")         return isZh ? L"即将重置" : L"Soon";
  if (key == "tipQuota")          return isZh ? L"Gemini 剩余额度 — 点击立即刷新" : L"Gemini quota — click to refresh";
  if (key == "tipQuotaBusy")      return isZh ? L"正在刷新 Gemini 额度..." : L"Refreshing Gemini quota...";
  if (key == "tipQuotaToggleOn")  return isZh ? L"灵动岛额度条：已开启（点击隐藏）" : L"Island quota bar: ON (click to hide)";
  if (key == "tipQuotaToggleOff") return isZh ? L"灵动岛额度条：已隐藏（点击显示）" : L"Island quota bar: OFF (click to show)";
  if (key == "menuShowQuota")     return isZh ? L"显示额度条 (Gemini 5h / 周)" : L"Show Quota Bar (Gemini 5h / Wk)";
  if (key == "tipHostOnlyOn")     return isZh ? L"仅在 Antigravity 内显示：已开启（切去其他程序自动隐藏，点击改为全局悬浮）"
                                              : L"Antigravity-only: ON (hides in other apps; click for global float)";
  if (key == "tipHostOnlyOff")    return isZh ? L"全局悬浮显示（切去其他程序仍置顶，点击改为仅在 Antigravity 内显示）"
                                              : L"Global float: ON (stays over other apps; click for Antigravity-only)";
  if (key == "menuHostOnly")      return isZh ? L"仅在 Antigravity 内显示（切程序自动隐藏）"
                                              : L"Only Show in Antigravity (Auto-Hide)";
  if (key == "menuAutoLaunch")    return isZh ? L"随 Antigravity 启动自动打开悬浮小窗"
                                              : L"Auto-Open on Antigravity Startup";
  if (key == "menuThemeSub")      return isZh ? L"切换配色与明暗" : L"Palette & Theme";
  if (key == "followPrefix")      return isZh ? L"跟随：" : L"Following: ";
  if (key == "lockedPrefix")      return isZh ? L"锁定：" : L"Locked: ";
  return Utf8ToWide(key);
}

std::wstring FormatCompactTokens(int tok) {
  if (tok <= 0) return L"0";
  wchar_t buf[32]{};
  if (tok >= 100000) {
    int roundedK = static_cast<int>(std::llround(static_cast<double>(tok) / 1000.0));
    std::swprintf(buf, 32, L"%dk", roundedK);
    return buf;
  }
  if (tok >= 1000) {
    std::swprintf(buf, 32, L"%.1fk", static_cast<double>(tok) / 1000.0);
    return buf;
  }
  std::swprintf(buf, 32, L"%d", tok);
  return buf;
}

std::wstring FormatTtl(int sec) {
  if (sec <= 0) return L"00:00";
  int m = sec / 60;
  int s = sec % 60;
  wchar_t buf[32]{};
  std::swprintf(buf, 32, L"%02d:%02d", m, s);
  return buf;
}

std::wstring FormatQuotaCountdown(int64_t resetAtMs, int pct, int64_t nowMs, bool isZh) {
  if (resetAtMs <= 0) {
    if (pct >= 100) return GetUiText("quotaFull", isZh);
    return L"";
  }
  int64_t diffSec = static_cast<int64_t>(std::floor(static_cast<double>(resetAtMs - nowMs) / 1000.0));
  if (diffSec <= 0) return GetUiText("quotaSoon", isZh);
  wchar_t buf[32]{};
  if (diffSec >= 86400) {
    int d = static_cast<int>(diffSec / 86400);
    int h = static_cast<int>((diffSec % 86400) / 3600);
    std::swprintf(buf, 32, L"%dd%02dh", d, h);
    return buf;
  }
  if (diffSec >= 3600) {
    int h = static_cast<int>(diffSec / 3600);
    int m = static_cast<int>((diffSec % 3600) / 60);
    std::swprintf(buf, 32, L"%dh%02dm", h, m);
    return buf;
  }
  if (diffSec >= 60) {
    int m = static_cast<int>(std::ceil(static_cast<double>(diffSec) / 60.0));
    std::swprintf(buf, 32, L"%dm", m);
    return buf;
  }
  return L"<1m";
}

std::wstring WrapInlineCodeWide(std::wstring_view text) {
  std::wstring s;
  s.reserve(text.size());
  bool prevCrLf = false;
  for (wchar_t c : text) {
    if (c == L'\r' || c == L'\n') {
      if (!prevCrLf) {
        s.push_back(L' ');
        prevCrLf = true;
      }
    } else {
      s.push_back(c);
      prevCrLf = false;
    }
  }
  s = TrimWide(s);
  size_t maxRun = 0;
  size_t curRun = 0;
  for (wchar_t c : s) {
    if (c == L'`') {
      ++curRun;
      if (curRun > maxRun) maxRun = curRun;
    } else {
      curRun = 0;
    }
  }
  std::wstring delim(maxRun + 1, L'`');
  bool needsPad = !s.empty() && (s.front() == L'`' || s.back() == L'`');
  if (needsPad) {
    return delim + L" " + s + L" " + delim;
  }
  return delim + s + delim;
}

std::wstring SanitizePromptPlainTextWide(std::wstring_view text) {
  std::wstring s;
  s.reserve(text.size());
  bool prevCrLf = false;
  for (wchar_t c : text) {
    if (c == L'\r' || c == L'\n') {
      if (!prevCrLf) {
        s.push_back(L' ');
        prevCrLf = true;
      }
    } else {
      s.push_back(c);
      prevCrLf = false;
    }
  }
  s = TrimWide(s);
  if (s.empty()) return L"";
  if (s.find(L"```") != std::wstring::npos) {
    return WrapInlineCodeWide(s);
  }
  return s;
}

namespace {

std::wstring BuildCompatPromptFromAnchors(const JsonValue& a, bool isZh) {
  std::wstring out = isZh
    ? L"请基于以下最新事实锚点，用简洁精炼的中文交接当前会话现场与下一步计划："
    : L"Please hand off this session concisely using the verified anchors below:";

  auto addLine = [&](std::wstring_view line) {
    out.push_back(L'\n');
    out.append(line);
  };

  if (const JsonValue* v = a.Get("conversationId"); v && v->IsString() && !TrimAscii(v->strVal).empty()) {
    addLine((isZh ? L"- 会话 ID：" : L"- Conversation: ") + WrapInlineCodeWide(Utf8ToWide(v->strVal)));
  }
  if (const JsonValue* v = a.Get("workspace"); v && v->IsString() && !TrimAscii(v->strVal).empty()) {
    addLine((isZh ? L"- 工作区：" : L"- Workspace: ") + WrapInlineCodeWide(Utf8ToWide(v->strVal)));
  }
  if (const JsonValue* v = a.Get("branch"); v && v->IsString() && !TrimAscii(v->strVal).empty()) {
    addLine((isZh ? L"- Git 分支：" : L"- Git Branch: ") + WrapInlineCodeWide(Utf8ToWide(v->strVal)));
  }
  const JsonValue* sampledVal = a.Get("sampledAt");
  const JsonValue* headStatusVal = a.Get("gitHeadStatus");
  const JsonValue* headVal = a.Get("gitHead");
  const JsonValue* dirtyVal = a.Get("gitDirtyEntries");
  bool hasGitInfo =
    (sampledVal && sampledVal->IsString() && !TrimAscii(sampledVal->strVal).empty()) ||
    (headStatusVal && headStatusVal->IsString() && !TrimAscii(headStatusVal->strVal).empty()) ||
    (headVal && headVal->IsString() && !TrimAscii(headVal->strVal).empty()) ||
    (dirtyVal && !dirtyVal->IsNull());
  if (hasGitInfo) {
    std::string statusStr = (headStatusVal && headStatusVal->IsString()) ? TrimAscii(headStatusVal->strVal) : "";
    std::string headStr = (headVal && headVal->IsString()) ? TrimAscii(headVal->strVal) : "";
    std::wstring headDisplay;
    if (statusStr == "commit" && !headStr.empty()) {
      headDisplay = WrapInlineCodeWide(Utf8ToWide(headStr));
    } else if (statusStr == "unborn") {
      headDisplay = isZh ? L"尚无提交" : L"No commits yet";
    } else if (statusStr.empty() && !headStr.empty()) {
      headDisplay = WrapInlineCodeWide(Utf8ToWide(headStr));
    } else {
      headDisplay = isZh ? L"未知" : L"Unknown";
    }
    std::wstring dirtyDisplay = isZh ? L"未知" : L"Unknown";
    if (dirtyVal && dirtyVal->IsNumber()) {
      double dv = dirtyVal->AsDouble(-1.0);
      if (std::isfinite(dv) && dv >= 0.0) {
        dirtyDisplay = WrapInlineCodeWide(std::to_wstring(static_cast<int64_t>(std::floor(dv))));
      }
    }
    if (isZh) {
      addLine(L"- Git HEAD：" + headDisplay + L"（脏条目：" + dirtyDisplay + L"）");
    } else {
      addLine(L"- Git HEAD: " + headDisplay + L" (dirty: " + dirtyDisplay + L")");
    }
  }
  if (const JsonValue* tasks = a.Get("nextTasks"); tasks && tasks->IsArray() && !tasks->arrVal.empty()) {
    std::wstring joined;
    for (const JsonValue& item : tasks->arrVal) {
      std::wstring clean = SanitizePromptPlainTextWide(Utf8ToWide(item.AsString()));
      if (clean.empty()) continue;
      if (!joined.empty()) joined.append(isZh ? L"；" : L"; ");
      joined.append(clean);
    }
    if (!joined.empty()) {
      addLine((isZh ? L"- 待办任务：" : L"- Next Tasks: ") + joined);
    }
  }
  if (const JsonValue* files = a.Get("modifiedFiles"); files && files->IsArray() && !files->arrVal.empty()) {
    std::wstring joined;
    for (const JsonValue& item : files->arrVal) {
      std::wstring clean = TrimWide(Utf8ToWide(item.AsString()));
      if (clean.empty()) continue;
      if (!joined.empty()) joined.append(L", ");
      joined.append(WrapInlineCodeWide(clean));
    }
    if (!joined.empty()) {
      addLine((isZh ? L"- 涉及文件：" : L"- Modified Files: ") + joined);
    }
  }
  return out;
}

} // namespace

PromptResolveResult ResolvePromptFromHandoff(
    const JsonValue& snap,
    std::string_view expectedConvId,
    bool isZh) {
  PromptResolveResult res{};
  if (!snap.IsObject()) return res;
  if (const JsonValue* okVal = snap.Get("ok"); okVal && !okVal->AsBool(false)) {
    return res;
  }
  const JsonValue* scopeVal = snap.Get("scope");
  if (!scopeVal || !scopeVal->IsString() || TrimAscii(scopeVal->strVal) != "conversation") {
    return res;
  }
  const JsonValue* convVal = snap.Get("conversationId");
  std::string topConv = (convVal && convVal->IsString()) ? TrimAscii(convVal->strVal) : "";
  if (expectedConvId.empty() || topConv != expectedConvId) {
    return res;
  }
  const JsonValue* topConfVal = snap.Get("confirmedConversation");
  const JsonValue* anchors = snap.Get("anchors");
  const JsonValue* anchorConfVal = (anchors && anchors->IsObject()) ? anchors->Get("confirmed") : nullptr;
  bool topConfirmed = (topConfVal && topConfVal->IsBool() && topConfVal->AsBool(false));
  bool anchorConfirmed = (anchorConfVal && anchorConfVal->IsBool() && anchorConfVal->AsBool(false));
  if (!topConfirmed || !anchorConfirmed) {
    res.status = PromptResolveStatus::Unconfirmed;
    return res;
  }

  if (snap.Has("handoffPrompt")) {
    const JsonValue* hp = snap.Get("handoffPrompt");
    if (!hp || !hp->IsObject()) {
      res.status = PromptResolveStatus::InvalidOrMissing;
      return res;
    }
    const char* langKey = isZh ? "zh" : "en";
    const JsonValue* langVal = hp->Get(langKey);
    if (!langVal || !langVal->IsString() || TrimAscii(langVal->strVal).empty()) {
      res.status = PromptResolveStatus::InvalidOrMissing;
      return res;
    }
    res.status = PromptResolveStatus::ServerPrompt;
    res.text = Utf8ToWide(langVal->strVal);
    return res;
  }

  res.status = PromptResolveStatus::LegacyCompatPrompt;
  res.text = BuildCompatPromptFromAnchors(*anchors, isZh);
  return res;
}

std::wstring BuildPromptFromHandoff(const JsonValue& snap, bool isZh) {
  if (!snap.IsObject()) return L"";
  if (snap.Has("handoffPrompt")) {
    const JsonValue* topConf = snap.Get("confirmedConversation");
    const JsonValue* a = snap.Get("anchors");
    const JsonValue* aConf = (a && a->IsObject()) ? a->Get("confirmed") : nullptr;
    if (!topConf || !topConf->IsBool() || !topConf->AsBool(false) ||
        !aConf || !aConf->IsBool() || !aConf->AsBool(false)) {
      return L"";
    }
    const JsonValue* hp = snap.Get("handoffPrompt");
    if (!hp || !hp->IsObject()) return L"";
    const JsonValue* v = hp->Get(isZh ? "zh" : "en");
    if (!v || !v->IsString() || TrimAscii(v->strVal).empty()) return L"";
    return Utf8ToWide(v->strVal);
  }
  const JsonValue* a = snap.Get("anchors");
  const JsonValue* confirmed = (a && a->IsObject()) ? a->Get("confirmed") : nullptr;
  if (!a || !a->IsObject() || !confirmed || !confirmed->AsBool(false)) {
    return L"";
  }
  return BuildCompatPromptFromAnchors(*a, isZh);
}

} // namespace island
