const BEGIN_PREFIX = "-----BEGIN ";
const MAX_BEGIN_LENGTH = BEGIN_PREFIX.length + 33 + "PRIVATE KEY BLOCK-----".length;
const REDACTED = "[REDACTED:PRIVATE_KEY]";

// Only the suffix that might become a delimiter belongs to the next push.
function delimiterOverlap(text, offset, delimiter) {
  const limit = Math.min(text.length - offset, delimiter.length - 1);
  for (let length = limit; length > 0; length--) {
    if (text.endsWith(delimiter.slice(0, length))) return length;
  }
  return 0;
}

// Each stdout or stderr stream owns a filter. Private-key bodies are discarded
// as they arrive, even if the closing delimiter never arrives.
export function createOutputPemFilter() {
  const opening = /-----BEGIN ((?:[A-Z0-9 ]{1,32} )?PRIVATE KEY(?: BLOCK)?)-----/g;
  let closing = "";
  let carry = "";
  let redactions = 0;
  return {
    get redactions() { return redactions; },
    push(text, final = false) {
      const input = carry + text;
      carry = "";
      let output = "";
      let offset = 0;
      while (offset < input.length) {
        if (closing) {
          const end = input.indexOf(closing, offset);
          if (end < 0) {
            if (!final) carry = closing.slice(0, delimiterOverlap(input, offset, closing));
            break;
          }
          offset = end + closing.length;
          closing = "";
          continue;
        }
        opening.lastIndex = offset;
        const begin = opening.exec(input);
        if (begin) {
          output += input.slice(offset, begin.index) + REDACTED;
          closing = "-----END " + begin[1] + "-----";
          redactions++;
          offset = opening.lastIndex;
          continue;
        }
        if (!final) {
          const tail = Math.max(offset, input.length - MAX_BEGIN_LENGTH + 1);
          const candidate = input.indexOf(BEGIN_PREFIX, tail);
          if (candidate >= 0) {
            // Copy this bounded suffix so it cannot keep a large input string alive.
            carry = Buffer.from(input.slice(candidate), "utf16le").toString("utf16le");
          } else {
            carry = BEGIN_PREFIX.slice(0, delimiterOverlap(input, offset, BEGIN_PREFIX));
          }
        }
        output += input.slice(offset, input.length - carry.length);
        break;
      }
      return output;
    }
  };
}
