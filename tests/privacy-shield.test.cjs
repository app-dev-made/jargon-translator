const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const elements = new Map();
function element() {
  return {
    addEventListener() {},
    classList: { add() {}, remove() {} },
    closest() { return { hidden: false }; },
    replaceChildren() {},
    append() {},
    setAttribute() {},
    value: "",
    checked: false,
    hidden: false,
    textContent: ""
  };
}
const document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  },
  createElement() { return element(); }
};
const window = { __PRIVACY_SHIELD_TEST__: true, openPasteModal() {} };
const context = {
  window, document, sessionStorage: { removeItem() {} },
  showToast() {}, runAnalysis() {}, buildPrompt(value) { return value; },
  console, setTimeout() {}, clearTimeout() {}
};
const source = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
vm.runInNewContext(source, context);
const { scan, maskUncheckedSuggestions, getResidualMatch } = window.__privacyShieldTest;

test("detects lowercase multi-part names", () => {
  const matches = scan("My name is jane mary doe smith and I need help.");
  assert.ok(matches.some(m => m.type === "person" && m.value === "jane mary doe smith"));
});

test("detects complete and incomplete email-like identifiers", () => {
  const matches = scan("Email jane.doe@gmail.com or alternate jane.doe@gmail");
  assert.equal(matches.filter(m => m.type === "email").length, 2);
});

test("detects common identifier types in synthetic text", () => {
  const text = [
    "SSN 123-45-6789",
    "Call 408-555-0192",
    "Address 123 Oak Street",
    "DOB: 01/02/2000",
    "Account number: 123456789",
    "Card 4111 1111 1111 1111"
  ].join(". ");
  const types = new Set(scan(text).map(m => m.type));
  for (const expected of ["ssn", "phone", "address", "dob", "account", "payment"]) {
    assert.ok(types.has(expected), "missing detection type: " + expected);
  }
});

test("does not flag ordinary prose or unrelated short numbers", () => {
  const matches = scan("The meeting is Monday. We have 30 days to respond and will review the policy next week.");
  assert.equal(matches.length, 0);
});

test("finds repeated occurrences of the same explicitly named person", () => {
  const matches = scan("My name is Alex Rivera. Alex Rivera will attend.");
  assert.equal(matches.filter(m => m.type === "person" && m.value === "Alex Rivera").length, 2);
});

test("unchecking one duplicate exempts only one occurrence from residual scanning", () => {
  const result = maskUncheckedSuggestions("Alex Rivera and Alex Rivera", ["Alex Rivera"]);
  assert.equal(result, "[USER-REVIEWED-FALSE-POSITIVE] and Alex Rivera");
});

test("multiple unchecked duplicate occurrences are exempted one at a time", () => {
  const result = maskUncheckedSuggestions("Alex Rivera; Alex Rivera; Alex Rivera", ["Alex Rivera", "Alex Rivera"]);
  assert.equal(result, "[USER-REVIEWED-FALSE-POSITIVE]; [USER-REVIEWED-FALSE-POSITIVE]; Alex Rivera");
});


test("detects a friend introduced by a relationship phrase", () => {
  const matches = scan("My name is Alex Rivera. My friend is Taylor Morgan. Alex Rivera and Taylor Morgan will attend.");
  assert.ok(matches.some(m => m.type === "person" && m.value === "Taylor Morgan"));
});

test("final review catches a newly added name after scanning", () => {
  const text = "My name is [PERSON NAME 1]. I also know John Doe.";
  const match = getResidualMatch(text, [{ value: "John Doe", type: "person", selected: true }]);
  assert.ok(match);
  assert.equal(match.type, "person");
  assert.equal(text.slice(match.start, match.end), "John Doe");
});

test("final review catches a newly added email and phone number", () => {
  for (const [text, expected] of [
    ["Contact me at jordan.lee@example.com", "email"],
    ["Call 415-555-0136", "phone"]
  ]) {
    const match = getResidualMatch(text, []);
    assert.ok(match);
    assert.equal(match.type, expected);
  }
});

test("ordinary edits after an unchecked false-positive suggestion remain allowed", () => {
  const text = "The meeting is Monday. We will review the policy next week.";
  assert.equal(getResidualMatch(text, [{ value: "Monday", type: "person" }]), null);
});

test("a second occurrence of an unchecked suggestion is still caught", () => {
  const text = "Jordan Lee was mentioned. Jordan Lee will attend.";
  const match = getResidualMatch(text, [{ value: "Jordan Lee", type: "person" }]);
  assert.ok(match);
  assert.equal(text.slice(match.start, match.end), "Jordan Lee");
});
