import assert from "node:assert/strict";
import test from "node:test";
import { createOutputPemFilter } from "../context/lib/output-pem-filter.js";

const marker = "[REDACTED:PRIVATE_KEY]";
const block = (label) => `-----BEGIN ${label}-----\r\nsynthetic fixture\r\n-----END ${label}-----`;

test("PEM labels, including different adjacent labels, survive every possible split", () => {
  for (const label of ["PRIVATE KEY", "RSA PRIVATE KEY", "ENCRYPTED PRIVATE KEY", "OPENSSH PRIVATE KEY", "PGP PRIVATE KEY BLOCK", "A".repeat(32) + " PRIVATE KEY BLOCK"]) {
    const input = "前🧭\n" + block(label) + block("EC PRIVATE KEY") + "\n後";
    const expected = "前🧭\n" + marker + marker + "\n後";
    for (let cut = 0; cut <= input.length; cut++) {
      const filter = createOutputPemFilter();
      assert.equal(filter.push(input.slice(0, cut)) + filter.push(input.slice(cut), true), expected);
      assert.equal(filter.redactions, 2);
    }
    const filter = createOutputPemFilter();
    let actual = "";
    for (const character of input) actual += filter.push(character);
    assert.equal(actual + filter.push("", true), expected);
  }
});

test("long private-key bodies emit no fragments and only their matching footer closes them", () => {
  const filter = createOutputPemFilter();
  assert.equal(filter.push("before\n-----BEGIN OPENSSH PRIVATE KEY-----"), "before\n" + marker);
  const segment = "x".repeat(64 * 1024);
  for (let i = 0; i < 64; i++) assert.equal(filter.push(segment), "");
  assert.equal(filter.push("-----END RSA PRIVATE KEY-----more synthetic data"), "");
  assert.equal(filter.push("-----END OPENSSH PR"), "");
  assert.equal(filter.push("IVATE KEY-----\nafter", true), "\nafter");
  assert.equal(filter.redactions, 1);
});

test("missing or partial footer stays redacted at EOF, independent streams remain independent", () => {
  for (const footer of ["", "-----", "-----END PRIVATE KEY----"]) {
    const filter = createOutputPemFilter();
    const other = createOutputPemFilter();
    assert.equal(filter.push("ordinary\n-----BEGIN PRIVATE KEY-----fixture"), "ordinary\n" + marker);
    assert.equal(other.push("independent data", true), "independent data");
    assert.equal(filter.push(footer, true), "");
    assert.equal(other.redactions, 0);
    assert.equal(filter.redactions, 1);
  }
});

test("ordinary output, public PEM records, near matches and partial ordinary delimiters are preserved", () => {
  const ordinary = "报告\n" + block("PUBLIC KEY") + "\n" + block("CERTIFICATE") +
    "\n-----BEGIN unrelated🧭-----\n------BEGIN\n-----BEGIN PRIVATE K";
  for (let width = 1; width < ordinary.length; width += 3) {
    const filter = createOutputPemFilter();
    let actual = "";
    for (let i = 0; i < ordinary.length; i += width) actual += filter.push(ordinary.slice(i, i + width));
    assert.equal(actual + filter.push("", true), ordinary);
    assert.equal(filter.redactions, 0);
  }
});
