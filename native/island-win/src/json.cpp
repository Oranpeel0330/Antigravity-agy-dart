#include "json.h"

#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace island {

namespace {

void AppendUtf8(std::string& out, uint32_t cp) {
  if (cp <= 0x7Fu) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFu) {
    out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0xFFFFu) {
    out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0x10FFFFu) {
    out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  }
}

class Parser {
public:
  explicit Parser(std::string_view src) : src_(src) {}

  bool Parse(JsonValue& out, std::string* err) {
    if (src_.size() > kMaxJsonBytes) {
      SetErr(err, "json exceeds 1 MiB limit");
      return false;
    }
    // Skip optional UTF-8 BOM
    if (src_.size() >= 3 &&
        static_cast<unsigned char>(src_[0]) == 0xEF &&
        static_cast<unsigned char>(src_[1]) == 0xBB &&
        static_cast<unsigned char>(src_[2]) == 0xBF) {
      pos_ = 3;
    }
    SkipWs();
    if (!ParseValue(out, 0, err)) return false;
    SkipWs();
    if (pos_ != src_.size()) {
      SetErr(err, "trailing characters after json root");
      return false;
    }
    return true;
  }

private:
  std::string_view src_;
  size_t pos_ = 0;

  static void SetErr(std::string* err, const char* msg) {
    if (err) *err = msg;
  }

  void SkipWs() {
    while (pos_ < src_.size()) {
      char c = src_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++pos_;
      else break;
    }
  }

  bool ParseValue(JsonValue& out, int depth, std::string* err) {
    if (depth > kMaxJsonDepth) {
      SetErr(err, "json max depth exceeded");
      return false;
    }
    SkipWs();
    if (pos_ >= src_.size()) {
      SetErr(err, "unexpected end of json");
      return false;
    }
    char c = src_[pos_];
    if (c == '{') return ParseObject(out, depth + 1, err);
    if (c == '[') return ParseArray(out, depth + 1, err);
    if (c == '"') {
      std::string s;
      if (!ParseString(s, err)) return false;
      out = JsonValue::MakeString(std::move(s));
      return true;
    }
    if (c == 't') return ParseLiteral("true", JsonValue::MakeBool(true), out, err);
    if (c == 'f') return ParseLiteral("false", JsonValue::MakeBool(false), out, err);
    if (c == 'n') return ParseLiteral("null", JsonValue::MakeNull(), out, err);
    if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber(out, err);
    SetErr(err, "invalid json token");
    return false;
  }

  bool ParseLiteral(std::string_view lit, JsonValue val, JsonValue& out, std::string* err) {
    if (pos_ + lit.size() > src_.size() || src_.substr(pos_, lit.size()) != lit) {
      SetErr(err, "invalid json literal");
      return false;
    }
    pos_ += lit.size();
    out = std::move(val);
    return true;
  }

  bool ParseHex4(uint16_t& out) {
    if (pos_ + 4 > src_.size()) return false;
    uint16_t v = 0;
    for (int i = 0; i < 4; ++i) {
      char c = src_[pos_++];
      uint16_t d = 0;
      if (c >= '0' && c <= '9') d = static_cast<uint16_t>(c - '0');
      else if (c >= 'a' && c <= 'f') d = static_cast<uint16_t>(10 + (c - 'a'));
      else if (c >= 'A' && c <= 'F') d = static_cast<uint16_t>(10 + (c - 'A'));
      else return false;
      v = static_cast<uint16_t>((v << 4) | d);
    }
    out = v;
    return true;
  }

  bool ParseString(std::string& out, std::string* err) {
    if (pos_ >= src_.size() || src_[pos_] != '"') {
      SetErr(err, "expected opening quote");
      return false;
    }
    ++pos_;
    out.clear();
    while (pos_ < src_.size()) {
      char c = src_[pos_++];
      if (c == '"') return true;
      unsigned char uc = static_cast<unsigned char>(c);
      if (uc < 0x20u) {
        SetErr(err, "unescaped control character in string");
        return false;
      }
      if (c != '\\') {
        out.push_back(c);
        continue;
      }
      if (pos_ >= src_.size()) {
        SetErr(err, "unterminated escape sequence");
        return false;
      }
      char esc = src_[pos_++];
      switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          uint16_t u1 = 0;
          if (!ParseHex4(u1)) {
            SetErr(err, "invalid \\uXXXX escape");
            return false;
          }
          if (u1 >= 0xD800u && u1 <= 0xDBFFu) {
            if (pos_ + 2 > src_.size() || src_[pos_] != '\\' || src_[pos_ + 1] != 'u') {
              SetErr(err, "missing low surrogate");
              return false;
            }
            pos_ += 2;
            uint16_t u2 = 0;
            if (!ParseHex4(u2) || u2 < 0xDC00u || u2 > 0xDFFFu) {
              SetErr(err, "invalid low surrogate");
              return false;
            }
            uint32_t cp = 0x10000u + ((static_cast<uint32_t>(u1 - 0xD800u) << 10) |
                                      static_cast<uint32_t>(u2 - 0xDC00u));
            AppendUtf8(out, cp);
          } else if (u1 >= 0xDC00u && u1 <= 0xDFFFu) {
            SetErr(err, "unexpected lone low surrogate");
            return false;
          } else {
            AppendUtf8(out, static_cast<uint32_t>(u1));
          }
          break;
        }
        default:
          SetErr(err, "invalid escape character");
          return false;
      }
    }
    SetErr(err, "unterminated string");
    return false;
  }

  bool ParseNumber(JsonValue& out, std::string* err) {
    size_t start = pos_;
    if (src_[pos_] == '-') ++pos_;
    if (pos_ >= src_.size()) {
      SetErr(err, "invalid number");
      return false;
    }
    if (src_[pos_] == '0') {
      ++pos_;
    } else if (src_[pos_] >= '1' && src_[pos_] <= '9') {
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    } else {
      SetErr(err, "invalid number");
      return false;
    }
    bool isFloat = false;
    if (pos_ < src_.size() && src_[pos_] == '.') {
      isFloat = true;
      ++pos_;
      if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') {
        SetErr(err, "invalid fraction");
        return false;
      }
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    }
    if (pos_ < src_.size() && (src_[pos_] == 'e' || src_[pos_] == 'E')) {
      isFloat = true;
      ++pos_;
      if (pos_ < src_.size() && (src_[pos_] == '+' || src_[pos_] == '-')) ++pos_;
      if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') {
        SetErr(err, "invalid exponent");
        return false;
      }
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    }
    std::string token(src_.substr(start, pos_ - start));
    if (!isFloat) {
      char* endPtr = nullptr;
      errno = 0;
      long long iv = std::strtoll(token.c_str(), &endPtr, 10);
      if (errno == 0 && endPtr && *endPtr == '\0') {
        out = JsonValue::MakeInt(static_cast<int64_t>(iv));
        return true;
      }
    }
    char* endPtr = nullptr;
    errno = 0;
    double dv = std::strtod(token.c_str(), &endPtr);
    if (errno != 0 || !endPtr || *endPtr != '\0' || !std::isfinite(dv)) {
      SetErr(err, "number out of range");
      return false;
    }
    out = JsonValue::MakeDouble(dv);
    return true;
  }

  bool ParseArray(JsonValue& out, int depth, std::string* err) {
    if (depth > kMaxJsonDepth) {
      SetErr(err, "json max depth exceeded");
      return false;
    }
    ++pos_; // '['
    out = JsonValue::MakeArray();
    SkipWs();
    if (pos_ < src_.size() && src_[pos_] == ']') {
      ++pos_;
      return true;
    }
    while (true) {
      JsonValue elem;
      if (!ParseValue(elem, depth, err)) return false;
      out.arrVal.push_back(std::move(elem));
      SkipWs();
      if (pos_ >= src_.size()) {
        SetErr(err, "unterminated array");
        return false;
      }
      if (src_[pos_] == ']') {
        ++pos_;
        return true;
      }
      if (src_[pos_] != ',') {
        SetErr(err, "expected ',' or ']' in array");
        return false;
      }
      ++pos_;
    }
  }

  bool ParseObject(JsonValue& out, int depth, std::string* err) {
    if (depth > kMaxJsonDepth) {
      SetErr(err, "json max depth exceeded");
      return false;
    }
    ++pos_; // '{'
    out = JsonValue::MakeObject();
    SkipWs();
    if (pos_ < src_.size() && src_[pos_] == '}') {
      ++pos_;
      return true;
    }
    while (true) {
      SkipWs();
      std::string key;
      if (!ParseString(key, err)) return false;
      SkipWs();
      if (pos_ >= src_.size() || src_[pos_] != ':') {
        SetErr(err, "expected ':' after object key");
        return false;
      }
      ++pos_;
      JsonValue val;
      if (!ParseValue(val, depth, err)) return false;
      out.Set(std::move(key), std::move(val));
      SkipWs();
      if (pos_ >= src_.size()) {
        SetErr(err, "unterminated object");
        return false;
      }
      if (src_[pos_] == '}') {
        ++pos_;
        return true;
      }
      if (src_[pos_] != ',') {
        SetErr(err, "expected ',' or '}' in object");
        return false;
      }
      ++pos_;
    }
  }
};

void SerializeString(std::string_view s, std::string& out) {
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out.append("\\\""); break;
      case '\\': out.append("\\\\"); break;
      case '\b': out.append("\\b"); break;
      case '\f': out.append("\\f"); break;
      case '\n': out.append("\\n"); break;
      case '\r': out.append("\\r"); break;
      case '\t': out.append("\\t"); break;
      default:
        if (c < 0x20u) {
          char buf[8]{};
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
          out.append(buf);
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
}

void SerializeValue(const JsonValue& v, std::string& out) {
  switch (v.type) {
    case JsonValue::Type::Null:
      out.append("null");
      break;
    case JsonValue::Type::Bool:
      out.append(v.boolVal ? "true" : "false");
      break;
    case JsonValue::Type::Number: {
      char buf[64]{};
      if (v.isInt) {
        std::snprintf(buf, sizeof(buf), "%lld", static_cast<long long>(v.intVal));
      } else if (std::isfinite(v.numVal)) {
        std::snprintf(buf, sizeof(buf), "%.15g", v.numVal);
      } else {
        std::snprintf(buf, sizeof(buf), "0");
      }
      out.append(buf);
      break;
    }
    case JsonValue::Type::String:
      SerializeString(v.strVal, out);
      break;
    case JsonValue::Type::Array:
      out.push_back('[');
      for (size_t i = 0; i < v.arrVal.size(); ++i) {
        if (i > 0) out.push_back(',');
        SerializeValue(v.arrVal[i], out);
      }
      out.push_back(']');
      break;
    case JsonValue::Type::Object:
      out.push_back('{');
      for (size_t i = 0; i < v.objVal.size(); ++i) {
        if (i > 0) out.push_back(',');
        SerializeString(v.objVal[i].first, out);
        out.push_back(':');
        SerializeValue(v.objVal[i].second, out);
      }
      out.push_back('}');
      break;
  }
}

} // namespace

bool ParseJson(std::string_view text, JsonValue& out, std::string* err) {
  Parser p(text);
  return p.Parse(out, err);
}

std::string SerializeJson(const JsonValue& val) {
  std::string out;
  out.reserve(128);
  SerializeValue(val, out);
  return out;
}

} // namespace island
