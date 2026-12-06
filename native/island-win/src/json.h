#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace island {

struct JsonValue {
  enum class Type {
    Null,
    Bool,
    Number,
    String,
    Array,
    Object
  };

  Type type = Type::Null;
  bool boolVal = false;
  double numVal = 0.0;
  int64_t intVal = 0;
  bool isInt = false;
  std::string strVal;
  std::vector<JsonValue> arrVal;
  std::vector<std::pair<std::string, JsonValue>> objVal;

  static JsonValue MakeNull() { return JsonValue{}; }
  static JsonValue MakeBool(bool v) {
    JsonValue j;
    j.type = Type::Bool;
    j.boolVal = v;
    return j;
  }
  static JsonValue MakeInt(int64_t v) {
    JsonValue j;
    j.type = Type::Number;
    j.intVal = v;
    j.numVal = static_cast<double>(v);
    j.isInt = true;
    return j;
  }
  static JsonValue MakeDouble(double v) {
    JsonValue j;
    j.type = Type::Number;
    j.numVal = v;
    j.intVal = static_cast<int64_t>(v);
    j.isInt = false;
    return j;
  }
  static JsonValue MakeString(std::string v) {
    JsonValue j;
    j.type = Type::String;
    j.strVal = std::move(v);
    return j;
  }
  static JsonValue MakeArray() {
    JsonValue j;
    j.type = Type::Array;
    return j;
  }
  static JsonValue MakeObject() {
    JsonValue j;
    j.type = Type::Object;
    return j;
  }

  bool IsNull() const { return type == Type::Null; }
  bool IsBool() const { return type == Type::Bool; }
  bool IsNumber() const { return type == Type::Number; }
  bool IsString() const { return type == Type::String; }
  bool IsArray() const { return type == Type::Array; }
  bool IsObject() const { return type == Type::Object; }

  const JsonValue* Get(std::string_view key) const {
    if (type != Type::Object) return nullptr;
    for (const auto& kv : objVal) {
      if (kv.first == key) return &kv.second;
    }
    return nullptr;
  }

  bool Has(std::string_view key) const { return Get(key) != nullptr; }

  void Set(std::string key, JsonValue val) {
    if (type != Type::Object) {
      type = Type::Object;
      objVal.clear();
    }
    for (auto& kv : objVal) {
      if (kv.first == key) {
        kv.second = std::move(val);
        return;
      }
    }
    objVal.emplace_back(std::move(key), std::move(val));
  }

  bool AsBool(bool def = false) const {
    if (type == Type::Bool) return boolVal;
    return def;
  }

  int64_t AsInt64(int64_t def = 0) const {
    if (type != Type::Number) return def;
    return isInt ? intVal : static_cast<int64_t>(numVal);
  }

  int AsInt(int def = 0) const {
    return static_cast<int>(AsInt64(def));
  }

  double AsDouble(double def = 0.0) const {
    if (type != Type::Number) return def;
    return numVal;
  }

  std::string AsString(std::string_view def = "") const {
    if (type == Type::String) return strVal;
    return std::string(def);
  }
};

static constexpr size_t kMaxJsonBytes = 1024u * 1024u;
static constexpr int kMaxJsonDepth = 32;

bool ParseJson(std::string_view text, JsonValue& out, std::string* err = nullptr);
std::string SerializeJson(const JsonValue& val);

} // namespace island
