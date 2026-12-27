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
const { scan, getDetectionGroups, maskUncheckedSuggestions, getResidualMatch, getResidualMatches, replaceResidualsWithPlaceholders, redact, redactCustomPhrase, replaceWholePhrase, buildRedactionMap, countWords, retainVisibleRedactions, preserveUncheckedSelections, mergePrivacyPdfOcrText } = window.__privacyShieldTest;


test("app metadata describes document understanding rather than only translation", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(require("node:path").join(__dirname, "..", "manifest.json"), "utf8"));
  assert.match(html, /EasyEnglish – Understand Any Scary Document/);
  assert.match(html, /source-backed findings and practical next steps/);
  assert.equal(manifest.name, "EasyEnglish – Understand Any Scary Document");
  assert.match(manifest.description, /source-backed findings/);
  assert.equal(manifest.shortcuts[1].name, "Paste Text");
});

test("capture screen explains single-document analysis and where to compare saved documents", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /Upload one document to understand what it means, its key dates and fees, possible concerns, and next steps\. To compare two saved documents, open History\./);
  assert.match(html, /To compare two saved documents, open History/);
  assert.match(html, /Historial/);
});

test("privacy review overlay renders above the fixed bottom navigation", () => {
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.ok(css.includes(".modal-overlay.privacy-overlay { z-index: 2147483001 !important;"));
});

test("detects tenant and other named contract parties from explicit role fields", () => {
  for (const [source, expected] of [
    ["Tenant: Jordan Lee", "Jordan Lee"],
    ["Landlord: Maria Garcia", "Maria Garcia"],
    ["Guarantor: Alex Rivera", "Alex Rivera"],
    ["Applicant: Taylor Smith", "Taylor Smith"]
  ]) {
    assert.ok(scan(source).some(item => item.type === "person" && item.value === expected),
      "expected role-field name detection for " + source);
  }
});

test("redaction resolves overlapping detections without corrupting or exposing the original span", () => {
  const source = "Jordan Lee";
  const items = [
    { type: "person", value: "Jordan Lee", start: 0, end: 10, selected: true },
    { type: "person", value: "Lee", start: 7, end: 10, selected: true, placeholder: "[NAME_9]" }
  ];
  const reviewed = redact(source, items);
  assert.equal(reviewed, "[NAME_1]");
  assert.equal(items[1].placeholder, undefined);
  const key = buildRedactionMap(items, reviewed);
  assert.equal(key.length, 1);
  assert.equal(key[0].value, "Jordan Lee");
});

test("redaction ignores stale offsets and does not create a false redaction-key entry", () => {
  const source = "Jordan Lee signed the form.";
  const items = [{ type: "person", value: "Jordan Lee", start: 0, end: 10, selected: true, placeholder: "[NAME_1]" }];
  const reviewed = redact("A different source sentence.", items);
  assert.equal(reviewed, "A different source sentence.");
  assert.equal(items[0].placeholder, undefined);
  assert.equal(buildRedactionMap(items, reviewed).length, 0);
});

test("document comparison and analysis quotations must match exact source passages after whitespace normalization", () => {
  const pageText = "[PAGE 2]\\nThe monthly rent is $2,000.\\nPayment is due.";
  assert.equal(window.verifyDocumentComparisonQuote("The monthly rent is $2,000.", pageText), true);
  assert.equal(window.verifyDocumentComparisonQuote("The monthly rent is $3,000.", pageText), false);
  assert.equal(window.verifyDocumentComparisonQuote("Due $2,000.", "Due $2,000."), false);
  assert.equal(window.verifyDocumentSourceQuote("The monthly rent is $2,000.", pageText, 2), true);
  assert.equal(window.verifyDocumentSourceQuote("The monthly rent is $2,000.", "[PAGE 1] The monthly rent is $2,000.", 2), false);
  assert.equal(window.verifyDocumentSourceQuote("The monthly rent is $3,000.", pageText, 2), false);
});

test("analysis sends the reviewed text separately and the API constructs the prompt server-side", () => {
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  assert.match(privacy, /documentAnalysis: true/);
  assert.match(privacy, /documentText,/);
  assert.match(privacy, /Potential personal information remains in the reviewed text/);
  assert.match(proxy, /isDocumentAnalysis/);
  assert.match(proxy, /JSON\.stringify\(body\)/);
  assert.match(proxy, /privacy-shield-dev/);
  assert.doesNotMatch(privacy, /body: JSON\.stringify\(\{ prompt, privacyShieldApproved: true \}\)/);
});

test("history comparison uses two explicit document selections and displays their names", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /Choose two saved documents\. EasyEnglish will explain each one, then show what changed between them\./);
  assert.match(html, /toggleHistoryComparison\(' \+ h\.id \+ ',' \+ \(!selectedComparisonIds\.has\(h\.id\)\)/);
  assert.match(html, /selectedComparisonIds\.size >= 2/);
  assert.match(html, /olderDocumentText: older\.documentContext/);
  assert.match(html, /newerDocumentText: newer\.documentContext/);
  assert.match(html, /Compare both documents/);
});

test("saved-document comparison requires consent, sends reviewed texts, and verifies both source quotations", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  assert.match(html, /documentComparison: true/);
  assert.match(html, /olderDocumentText: older\.documentContext/);
  assert.match(html, /newerDocumentText: newer\.documentContext/);
  assert.match(html, /window\.confirm\(disclosure\)/);
  assert.match(html, /verifiedComparisonQuote\(oldQuote, older\.documentContext\)/);
  assert.match(html, /verifiedComparisonQuote\(newQuote, newer\.documentContext\)/);
  assert.match(proxy, /isDocumentComparison/);
  assert.match(proxy, /JSON\.stringify\(body\)/);
  assert.match(proxy, /privacy-shield-dev/);
});

test("false-positive attestations are carried only from unchecked review suggestions into later AI requests", () => {
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  assert.match(privacy, /detections\s*\.filter\(item => item && item\.selected === false/);
  assert.match(privacy, /confirmedFalsePositives/);
  assert.match(html, /privacyApprovedFalsePositives: Array\.isArray\(input\.privacyApprovedFalsePositives\)/);
  assert.match(html, /confirmedFalsePositives: currentAnalysis\.privacyApprovedFalsePositives/);
  assert.match(proxy, /body\.confirmedFalsePositives/);
});

test("comparison only displays source-backed quotes and suppresses unsupported summary when no changes verify", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /verifiedComparisonQuote\(oldQuote, older\.documentContext\)/);
  assert.match(html, /verifiedComparisonQuote\(newQuote, newer\.documentContext\)/);
  assert.match(html, /No meaningful changes could be verified\./);
});

test("important-number page labels must refer to an extracted nonblank PDF page", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.match(html, /item\.pageNumber <= pageCount && sourcePages\.has\(item\.pageNumber\)/);
  assert.match(privacy, /replace\(\/\\s\+\/g, " "\)/);
});

test("Delete All My Data clears saved comparisons as well as history", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /'jl_api_key','jl_history','jl_comparisons'/);
  assert.match(html, /selectedComparisonIds\.clear\(\)/);
  assert.match(html, /savedComparisons\.replaceChildren\(\)/);
});

test("evidence labels distinguish quote matching from verifying the underlying explanation", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /Quote found in source/);
  assert.match(html, /Quote not found in source/);
  assert.match(html, /does not independently prove the explanation is correct/);
  assert.doesNotMatch(html, /tx\(p\.evidenceVerified \? "Source matched"/);
});

test("privacy policy accurately explains Gemini image sharing and local retention", () => {
  const policy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy.html"), "utf8");
  assert.match(policy, /Photos, scans, PDFs, and Word documents are processed on your device/);
  assert.match(policy, /The original image or file is not sent for document analysis/);
  assert.match(policy, /Supported \.docx files are unpacked/);
  assert.match(policy, /supported embedded images are extracted or OCR-processed locally/);
  assert.doesNotMatch(policy, /Send to Gemini.*share the image/);
  assert.match(policy, /local storage/);
  assert.match(policy, /up to the 10 most recent saved analyses/);
  assert.match(policy, /does not delete content already sent to Google Gemini/);
});

test("detection count matches distinct checklist suggestions, not repeated occurrences", () => {
  const text = "Patient Name: Rogers, Pamela. Ms. Rogers was referred. Ms. Rogers returned.";
  const matches = scan(text).filter(item => item.type === "person");
  assert.equal(matches.length, 3, "fixture should include the full name and two surname occurrences");
  assert.equal(getDetectionGroups(matches).size, 2, "the UI should show two distinct suggestions");
});

test("detects lowercase multi-part names", () => {
  const matches = scan("My name is jane mary doe smith and I need help.");
  assert.ok(matches.some(m => m.type === "person" && m.value === "jane mary doe smith"));
});

test("detects complete and incomplete email-like identifiers", () => {
  const matches = scan("Email jane.doe@gmail.com or alternate jane.doe@gmail");
  assert.equal(matches.filter(m => m.type === "email").length, 2);
});

test("medical-record headings and clinical terms are not classified as person names", () => {
  const text = [
    "Sample Written History and Physical Examination",
    "History and Physical Examination Comments",
    "Referral Source: Emergency Department",
    "Data Source: Patient",
    "Chief Complaint & ID",
    "History of Present Illness",
    "exacerbating factors; alleviating factors",
    "Past Medical History; Surgical; Bunionectomy",
    "Social History; Family History; Vital Signs",
    "Blood Pressure; Initial Problem; Chest Pain",
    "Revised Problem List; Differential Diagnosis; Dyspnea",
    "Review of Systems; Cardiovascular; Physical Examination"
  ].join("\n");
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("detects a patient name in Last, First format and honorific surname references", () => {
  const text = "Patient Name: Rogers, Pamela. Ms. Rogers was referred from the Emergency Department.";
  const people = scan(text).filter(item => item.type === "person").map(item => item.value);
  assert.ok(people.includes("Rogers, Pamela"), "missed comma-formatted patient name");
  assert.ok(people.includes("Rogers"), "missed surname following an honorific");
});

test("person detection rejects title-case headings, diagnosis labels, and OCR line joins", () => {
  const text = [
    "Sample Written History and Physical Examination",
    "Comments Patient",
    "Referral Source",
    "Emergency Department",
    "Data Source",
    "Patient Chief",
    "Present Illness This",
    "Exacerbating Factors",
    "Alleviating Factors",
    "Past Medical History",
    "History Surgical",
    "Bunionectomy Medical",
    "Social History",
    "Family History",
    "Vital Signs",
    "Blood Pressure",
    "Initial Problem",
    "Chest Pain",
    "Revised Problem",
    "Differential Diagnosis",
    "Dyspnea Her"
  ].join("\n");
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("person detection does not join adjacent OCR lines into a fabricated full name", () => {
  const text = "Patient Name:\nPhysical Examination\nComments Patient\n";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("explicit full-name fields detect both Last, First and First Last formats", () => {
  for (const [text, expected] of [
    ["Patient Name: Rogers, Pamela", "Rogers, Pamela"],
    ["Full Name: Pamela Rogers", "Pamela Rogers"],
    ["Member Name: Jordan Lee", "Jordan Lee"]
  ]) {
    assert.ok(scan(text).some(item => item.type === "person" && item.value === expected), "missed " + expected);
  }
});

test("patient-name fields stop before adjacent document fields", () => {
  const text = "Patient Name: Pamela Rogers Date of Birth: 01/02/1980";
  const names = scan(text).filter(item => item.type === "person").map(item => item.value);
  assert.ok(names.includes("Pamela Rogers"));
  assert.ok(!names.some(name => /Date|Birth/.test(name)));
});

test("I am in a city or describing a condition is not treated as a name", () => {
  for (const text of ["I am in San Jose.", "I am a patient.", "I am happy with the result."]) {
    assert.equal(scan(text).filter(item => item.type === "person").length, 0, "false person detection in: " + text);
  }
  assert.ok(scan("I am Pamela Rogers.").some(item => item.type === "person" && item.value === "Pamela Rogers"));
});

test("standard letter attention line is detected but generic salutation is not", () => {
  assert.ok(scan("Dear Jordan Lee, welcome.").some(item => item.type === "person" && item.value === "Jordan Lee"));
  assert.equal(scan("To Whom It May Concern").filter(item => item.type === "person").length, 0);
});

test("a realistic medical-record layout detects the patient name without redacting section labels", () => {
  const text = [
    "Sample Written History and Physical Examination",
    "History and Physical Examination Comments",
    "Patient Name: Rogers, Pamela Date: 6/2/04",
    "Referral Source: Emergency Department",
    "Data Source: Patient",
    "Chief Complaint & ID: Ms. Rogers is a 56 year old patient",
    "History of Present Illness",
    "Past Medical History",
    "Surgical History",
    "Medical History",
    "Social History",
    "Family History",
    "Review of Systems",
    "Physical Examination",
    "Vital Signs",
    "Blood Pressure 168/98, Pulse 90",
    "Initial Problem List",
    "Revised Problem List",
    "Assessment and Differential Diagnosis",
    "Plan"
  ].join("\n");
  const names = scan(text).filter(item => item.type === "person").map(item => item.value);
  assert.ok(names.includes("Rogers, Pamela"));
  assert.ok(names.includes("Rogers"));
  assert.equal(names.some(value => /Sample|Written|Physical|Examination|Referral|Emergency|Department|Chief|Complaint|History|Vital|Blood|Problem|Diagnosis|Pamela Date/.test(value)), false);
});

test("generic legal, financial, employment, and academic headings are not person names", () => {
  const text = [
    "Terms and Conditions",
    "Payment Schedule",
    "Effective Date",
    "Confidential Information",
    "Notice Period",
    "Termination Clause",
    "Governing Law",
    "Policy Number",
    "Coverage Limit",
    "Claims Department",
    "Beneficiary Designation",
    "Job Description",
    "Performance Review",
    "Salary Range",
    "Human Resources",
    "Employee Handbook",
    "Account Summary",
    "Transaction History",
    "Balance Due",
    "Court Order",
    "Case Number",
    "Motion Hearing",
    "Legal Representative",
    "Course Overview",
    "Student Handbook",
    "Academic Calendar",
    "Research Methods"
  ].join("\n");
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("recognizes accented and hyphenated Latin-script names in contextual sentences", () => {
  for (const [text, expected] of [
    ["My name is José Núñez.", "José Núñez"],
    ["Dear Zoë O'Connor, welcome.", "Zoë O'Connor"],
    ["Dr. María-José Alvarez reviewed the report.", "María-José Alvarez"],
    ["I am Jean-Luc Picard.", "Jean-Luc Picard"]
  ]) {
    assert.ok(scan(text).some(item => item.type === "person" && item.value === expected), "missed " + expected);
  }
});

test("greetings and honorifics do not join names across OCR line breaks", () => {
  const text = "Dear\nJordan Lee\nDr.\nPamela Rogers";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("a one-word name is not propagated to unrelated occurrences elsewhere", () => {
  const text = "My friend is April. The report is due in April.";
  const matches = scan(text).filter(item => item.type === "person");
  assert.equal(matches.length, 1);
  assert.equal(text.slice(matches[0].start, matches[0].end), "April");
});

test("detects both people in a coordinated attendee sentence", () => {
  const names = scan("Manuel Lee and Jordan Smith will attend.").filter(item => item.type === "person").map(item => item.value);
  assert.ok(names.includes("Manuel Lee"));
  assert.ok(names.includes("Jordan Smith"));
});

test("repeats a one-word name only when the later mention has a person-action context", () => {
  const text = "My friend is April. April said she will attend. The report is due in April.";
  const matches = scan(text).filter(item => item.type === "person");
  assert.equal(matches.length, 2);
  assert.equal(matches.map(item => text.slice(item.start, item.end)).join("|"), "April|April");
});

test("a contextual multi-token name is still found at repeated occurrences", () => {
  const text = "My name is Alex Rivera. Alex Rivera will attend.";
  const matches = scan(text).filter(item => item.type === "person" && item.value === "Alex Rivera");
  assert.equal(matches.length, 2);
});

test("detects labeled passport, driver's license, policy, claim, and employee identifiers", () => {
  const text = [
    "Passport number: X12345678",
    "Driver's license: D123-4567-8901",
    "Policy number: POL-938472",
    "Claim number: CLM-203948",
    "Employee ID: EMP-77881"
  ].join(" ");
  const matches = scan(text);
  assert.equal(matches.filter(item => item.type === "id").length, 5);
});

test("identification-number detections receive a working redaction placeholder and key label", () => {
  const text = "Passport number: X12345678";
  const detected = scan(text);
  const redacted = redact(text, detected);
  assert.match(redacted, /\[ID_1\]/);
  const key = buildRedactionMap(detected);
  assert.equal(key[0].typeLabel, "Passport number");
  assert.equal(key[0].value, "X12345678");
});

test("detects healthcare, insurance, tax, and international bank identifiers in the review checklist", () => {
  const text = [
    "Medical Record Number: MRN-847291",
    "Patient Account Number: PA12345678",
    "Patient ID: PT-928374",
    "Policy ID: POL-928374",
    "Claim ID: CLM-123456",
    "Tax ID: 12-3456789",
    "IBAN: GB82 WEST 1234 5698 7654 32",
    "Date of Birth: 1998-04-23"
  ].join(". ");
  const matches = scan(text);
  for (const [type, value] of [
    ["id", "MRN-847291"],
    ["account", "PA12345678"],
    ["id", "PT-928374"],
    ["id", "POL-928374"],
    ["id", "CLM-123456"],
    ["id", "12-3456789"],
    ["account", "GB82 WEST 1234 5698 7654 32"],
    ["dob", "1998-04-23"]
  ]) {
    assert.ok(matches.some(item => item.type === type && item.value === value),
      "missing " + type + " detection for " + value);
  }
});

test("detects post-office box addresses without treating ordinary city names as personal data", () => {
  const text = "Mailing address: P.O. Box 1234. I live in San Jose and visit Chicago.";
  const matches = scan(text);
  assert.ok(matches.some(item => item.type === "address" && /P\.?O\.?\s*Box/i.test(item.value)));
  assert.equal(matches.filter(item => item.type === "location").length, 1);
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

test("a repeated-name checkbox replacement masks every whole-name occurrence but not larger words", () => {
  const result = replaceWholePhrase("Alex Rivera emailed Alex Rivera; Alexander Rivera is different.", "Alex Rivera", "[NAME_1]");
  assert.equal(result, "[NAME_1] emailed [NAME_1]; Alexander Rivera is different.");
});

test("repeated-name replacement treats punctuation in names literally", () => {
  const result = replaceWholePhrase("A+B and A+B, but not A-B.", "A+B", "[NAME_1]");
  assert.equal(result, "[NAME_1] and [NAME_1], but not A-B.");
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
  const text = "My name is [NAME_1]. Please send it to John Doe.";
  const match = getResidualMatch(text, [{ value: "John Doe", type: "person", selected: true }]);
  assert.ok(match);
  assert.equal(match.type, "person");
  assert.equal(text.slice(match.start, match.end), "John Doe");
});

test("final review catches a newly added email and phone number", () => {
  for (const [text, expected] of [
    ["Contact me at jordan.lee@example.com", "email"],
    ["Call 415-555-0136", "phone"],
    ["Call +44 20 7946 0958", "phone"],
    ["Call +91 98765 43210", "phone"]
  ]) {
    const match = getResidualMatch(text, []);
    assert.ok(match);
    assert.equal(match.type, expected);
  }
});

test("editing nearby text does not reset an unchecked suggestion", () => {
  const original = "Alex Rivera emailed jane@example.com about the meeting tomorrow.";
  const previous = scan(original);
  const alex = previous.find(item => item.type === "person" && item.value === "Alex Rivera");
  assert.ok(alex);
  const redacted = redact(original, previous);
  alex.selected = false;
  const reviewed = redacted.split(alex.placeholder).join(alex.value).replace("about the meeting", "about tomorrow");
  const current = scan(reviewed);
  preserveUncheckedSelections(current, [alex]);
  const currentAlex = current.find(item => item.type === "person" && item.value === "Alex Rivera");
  assert.equal(currentAlex.selected, false);
});

test("unchecked duplicate remains exempt after an earlier identical occurrence is redacted", () => {
  const original = "My name is Alex Rivera. Alex Rivera will attend the meeting.";
  const detected = scan(original).filter(item => item.type === "person" && item.value === "Alex Rivera");
  assert.equal(detected.length, 2);
  detected[0].selected = true;
  detected[1].selected = false;
  const reviewed = redact(original, detected);
  assert.match(reviewed, /\[NAME_1\]/);
  assert.match(reviewed, /Alex Rivera will attend/);
  assert.equal(getResidualMatches(reviewed, detected).length, 0);
});

test("editing the preview preserves unchecked duplicate selection after earlier redaction", () => {
  const original = "My name is Alex Rivera. Alex Rivera will attend.";
  const detected = scan(original).filter(item => item.type === "person" && item.value === "Alex Rivera");
  detected[0].selected = true;
  detected[1].selected = false;
  const reviewed = redact(original, detected) + " next week";
  const rescanned = scan(reviewed);
  preserveUncheckedSelections(rescanned, detected);
  const remaining = rescanned.find(item => item.value === "Alex Rivera");
  assert.equal(remaining.selected, false);
});

test("unchecked occurrence remains exempt when a nearby selected email is redacted", () => {
  const original = "Alex Rivera emailed jane@example.com about the meeting tomorrow.";
  const detected = scan(original);
  const person = detected.find(item => item.type === "person" && item.value === "Alex Rivera");
  assert.ok(person);
  const redacted = redact(original, detected);
  person.selected = false;
  const reviewed = redacted.split(person.placeholder).join(person.value);
  assert.match(reviewed, /\[EMAIL_1\]/);
  assert.equal(getResidualMatches(reviewed, detected).length, 0);
});

test("an explicitly unchecked contextual false positive is allowed once", () => {
  const text = "My friend is Monday.";
  const unchecked = { ...scan(text)[0], selected: false };
  assert.equal(getResidualMatches(text, [unchecked]).length, 0);
});

test("a second occurrence of an unchecked suggestion is still caught", () => {
  const original = "My friend is Jordan Lee.";
  const text = original + " Jordan Lee will attend.";
  const unchecked = { ...scan(original)[0], selected: false };
  const match = getResidualMatch(text, [unchecked]);
  assert.ok(match);
  assert.equal(text.slice(match.start, match.end), "Jordan Lee");
});

test("detects names across common sentence structures", () => {
  const examples = [
    "Please send this to Jordan Lee.",
    "Dear Jordan Lee, welcome.",
    "Contact Jordan Lee about the meeting.",
    "Dr. Jordan Lee reviewed the report.",
    "Jordan Lee will attend tomorrow.",
    "my colleague is jordan lee and needs help."
  ];
  for (const text of examples) {
    assert.ok(scan(text).some(item => item.type === "person"), "missed name in: " + text);
  }
});

test("re-scans a fully replaced passage and redacts both a new name and email together", () => {
  const text = "My name is Jordan Lee. My email is jordan.lee@example.com. I will attend the meeting.";
  const matches = getResidualMatches(text, []);
  assert.ok(matches.some(item => item.type === "person" && item.value === "Jordan Lee"));
  assert.ok(matches.some(item => item.type === "email" && item.value === "jordan.lee@example.com"));
  const preview = { value: text };
  const result = replaceResidualsWithPlaceholders(preview, matches);
  assert.equal(result.total, 2);
  assert.ok(!preview.value.includes("Jordan Lee"));
  assert.ok(!preview.value.includes("jordan.lee@example.com"));
  assert.ok(preview.value.includes("[NAME_1]"));
  assert.ok(preview.value.includes("[EMAIL_1]"));
});

test("April in an explicit relationship phrase is detected and replaced when selected", () => {
  const text = "My friend is April. We will meet tomorrow.";
  const found = scan(text);
  const april = found.find(item => item.type === "person" && item.value === "April");
  assert.ok(april, "April should be detected in an explicit friend-introduction phrase");
  april.selected = true;
  const residual = getResidualMatches(text, found);
  assert.ok(residual.some(item => item.type === "person" && item.value === "April"));
  const preview = { value: text };
  replaceResidualsWithPlaceholders(preview, residual);
  assert.ok(!preview.value.includes("April"));
  assert.ok(preview.value.includes("[NAME_1]"));
});

test("custom phrase redaction replaces every case-insensitive occurrence", () => {
  const result = redactCustomPhrase("Taylor will attend. Please contact TAYLOR after the meeting.", "Taylor");
  assert.equal(result.count, 2);
  assert.equal(result.text, "[CUSTOM_1] will attend. Please contact [CUSTOM_1] after the meeting.");
});

test("custom phrase redaction treats regex characters as literal text", () => {
  const result = redactCustomPhrase("Use A+B, not A-B. A+B is required.", "A+B");
  assert.equal(result.count, 2);
  assert.equal(result.text, "Use [CUSTOM_1], not A-B. [CUSTOM_1] is required.");
});

test("custom phrase redaction leaves text unchanged when phrase is absent", () => {
  const result = redactCustomPhrase("Nothing to replace here.", "Jordan Lee");
  assert.equal(result.count, 0);
  assert.equal(result.text, "Nothing to replace here.");
});

test("a user-requested phrase remains detectable if it is added back later", () => {
  const text = "Please contact Taylor about the event.";
  assert.ok(scan(text, ["Taylor"]).some(item => item.type === "custom" && item.value === "Taylor"));
});

test("April is detected in an explicit personal-name introduction", () => {
  const text = "My friend is April. We will meet tomorrow.";
  assert.ok(scan(text).some(item => item.type === "person" && item.value === "April"));
});



test("clean text returns no residual detections", () => {
  assert.equal(getResidualMatches("The meeting is Monday. We will review the policy next week.", []).length, 0);
});


test("does not mistake Friday in an ordinary schedule sentence for a name", () => {
  const text = "The school meeting is scheduled for Friday. Please bring the printed notes.";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("manual redaction replaces every whole-word occurrence of Jordan Lee", () => {
  const text = "Please contact Jordan Lee about the meeting. Jordan Lee will send the report.";
  const result = redactCustomPhrase(text, "Jordan Lee");
  assert.equal(result.count, 2);
  assert.ok(!result.text.includes("Jordan Lee"));
  assert.equal(result.text, "Please contact [CUSTOM_1] about the meeting. [CUSTOM_1] will send the report.");
});

test("manual phrase redaction does not replace a larger word containing the phrase", () => {
  const result = redactCustomPhrase("Jordan Lee attended. Jordan Lees was not there.", "Jordan Lee");
  assert.equal(result.count, 1);
  assert.equal(result.text, "[CUSTOM_1] attended. Jordan Lees was not there.");
});

test("custom phrase rules detect a requested phrase if it is typed back into the text", () => {
  const found = scan("Please contact Jordan Lee about the meeting.", ["Jordan Lee"]);
  assert.equal(found.filter(item => item.type === "custom" && item.value === "Jordan Lee").length, 1);
});

test("five-word minimum counts redacted text and rejects a two-word standalone name", () => {
  assert.equal(countWords("Jordan Lee"), 2);
  assert.equal(countWords("Please contact Jordan Lee about the meeting."), 7);
  assert.ok(countWords("Please contact [CUSTOM_1] about the meeting.") >= 5);
});

test("does not infer a person name from an unlabelled capitalized phrase", () => {
  const matches = scan("Please review the document. Physical Examination");
  assert.equal(matches.filter(item => item.type === "person").length, 0);
});

test("standalone name heuristic excludes weekday and ordinary sentence starters", () => {
  const text = "The meeting is Friday. Please bring the notes. We will review them.";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});
 
test("does not infer a lowercase standalone name without personal context", () => {
  const text = "Please review the meeting notes before sending them. comments patient";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("detects a name in an attendee action clause without classifying the heading before it", () => {
  const text = "Please review the meeting notes. Jordan Smith will attend.";
  const names = scan(text).filter(item => item.type === "person").map(item => item.value);
  assert.ok(names.includes("Jordan Smith"));
  assert.ok(!names.includes("Physical Examination"));
});

test("does not treat a lowercase ordinary sentence as a standalone name", () => {
  const text = "the meeting starts tomorrow. please bring the printed notes.";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("detects standalone street names in explicit residence and location phrases", () => {
  for (const text of [
    "My name is Alex Rivera and I live on Wall Street.",
    "My office is on Market Street.",
    "I work near Oak Avenue.",
    "We are located at Pine Road."
  ]) {
    assert.ok(scan(text).some(item => item.type === "address" && /(?:Street|St|Avenue|Ave|Road)$/i.test(item.value)), "missed street in: " + text);
  }
});

test("does not flag street names mentioned without a personal-location context", () => {
  for (const text of [
    "The article discusses Wall Street.",
    "Wall Street is mentioned in the report.",
    "The meeting is on Monday."
  ]) {
    const matches = scan(text);
    assert.equal(matches.filter(item => item.type === "address" || item.type === "person").length, 0, "unexpected street/person detection in: " + text);
  }
});


test("classifies Wall Street as an address only in personal-location context", () => {
  const personal = scan("My name is Alex Rivera and I live on Wall Street.");
  assert.ok(personal.some(item => item.type === "address" && item.value === "Wall Street"));
  assert.equal(personal.some(item => item.type === "person" && item.value === "Wall Street"), false);
  const general = scan("I read an article about Wall Street.");
  assert.equal(general.some(item => item.value === "Wall Street"), false);
});


test("detects city, state, and country only in personal-location context", () => {
  for (const [text, expected] of [
    ["I live in San Jose.", "San Jose"],
    ["I grew up in Chicago.", "Chicago"],
    ["I am based in California.", "California"],
    ["I moved to Canada.", "Canada"]
  ]) {
    assert.ok(scan(text).some(item => item.type === "location" && item.value === expected), "missed location in: " + text);
  }
});

test("does not flag cities, states, or countries in general discussion", () => {
  for (const text of [
    "San Jose has great weather.",
    "I read an article about New York.",
    "California has many national parks.",
    "The report compares Canada and Mexico."
  ]) {
    assert.equal(scan(text).filter(item => item.type === "location").length, 0, "unexpected location detection in: " + text);
  }
});


test("builds a deduplicated local key for selected redactions only", () => {
  const items = [
    { type: "person", value: "Alex Rivera", placeholder: "[NAME_1]", selected: true },
    { type: "person", value: "Alex Rivera", placeholder: "[NAME_1]", selected: true },
    { type: "location", value: "San Jose", placeholder: "[LOCATION_1]", selected: true },
    { type: "email", value: "not-shared@example.com", placeholder: "[EMAIL_1]", selected: false }
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(buildRedactionMap(items))), [
    { placeholder: "[NAME_1]", value: "Alex Rivera", typeLabel: "Person name" },
    { placeholder: "[LOCATION_1]", value: "San Jose", typeLabel: "City, state, or country" }
  ]);
});

test("detects both origin and destination in a movement sentence", () => {
  const matches = scan("I moved from New York to Chicago.");
  assert.ok(matches.some(item => item.type === "location" && item.value === "New York"));
  assert.ok(matches.some(item => item.type === "location" && item.value === "Chicago"));
});

test("recognizes a slightly incomplete street suffix in personal-location context", () => {
  const matches = scan("I live on Wall Stree.");
  assert.ok(matches.some(item => item.type === "address" && item.value === "Wall Stree"));
  assert.equal(matches.some(item => item.type === "person" && item.value === "Wall Stree"), false);
});

test("does not classify a known city as a person in ordinary discussion", () => {
  const text = "San Jose has great weather.";
  const matches = scan(text);
  assert.equal(matches.some(item => item.value === "San Jose" && item.type === "person"), false);
  assert.equal(matches.some(item => item.value === "San Jose" && item.type === "location"), false);
});


test("detects the previously reported person-name examples without swallowing adjacent names", () => {
  const text = "My friend is Taylor Morgan. Jordan Lee will attend with Manuel Lee.";
  const names = scan(text).filter(item => item.type === "person").map(item => item.value);
  for (const name of ["Taylor Morgan", "Jordan Lee", "Manuel Lee"]) {
    assert.ok(names.includes(name), "missing " + name);
  }
});

test("does not mistake month names or weekdays in ordinary date and schedule text for people", () => {
  const text = "The meeting is Friday, April 14. We moved it to Monday in May.";
  assert.equal(scan(text).filter(item => item.type === "person").length, 0);
});

test("keeps the explicit April personal-name case while avoiding ordinary month references", () => {
  assert.ok(scan("My friend is April. Please contact her tomorrow.").some(item =>
    item.type === "person" && item.value === "April"));
  assert.equal(scan("The April report is due Monday.").filter(item => item.type === "person").length, 0);
});

test("all file-review interface and extraction-error strings have six static translations", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const dictionaryStart = html.indexOf("const PRIVACY_SHIELD_I18N = {");
  const dictionaryEnd = html.indexOf("\n};", dictionaryStart);
  assert.ok(dictionaryStart >= 0 && dictionaryEnd > dictionaryStart, "Privacy Shield translation dictionary is present");
  const dictionary = html.slice(dictionaryStart, dictionaryEnd);
  const uiStart = html.indexOf("const UI_STRINGS = [");
  const uiEnd = html.indexOf("];", uiStart);
  assert.ok(uiStart >= 0 && uiEnd > uiStart, "UI string registry is present");
  const uiStrings = html.slice(uiStart, uiEnd);
  const required = [
    "LOCAL FILE REVIEW",
    "File text is reviewed before analysis",
    "Images and PDFs are converted to text in your browser. The original file is not sent for analysis. Review the extracted text and choose what to redact before anything is sent to EasyEnglish.",
    "OCR can miss or misread information. Check the extracted text carefully. Only the text you approve after redaction is sent for analysis.",
    "PDF support did not load. Please try again.",
    "For safety and reliability, upload a PDF with 20 pages or fewer.",
    "PDF reader is unavailable.",
    "OCR library did not load.",
    "Could not load the local OCR library.",
    "This file type is not supported. Choose an image, PDF, or text file.",
    "No readable text was found. Try a clearer image or a text-based PDF.",
    "Privacy review is unavailable. Please reload the app.",
    "The extracted text is too short to analyze safely.",
    "The document contains too much text to review safely. Split it into smaller sections.",
    "File is too large. Please upload a file smaller than 15 MB.",
    "Image dimensions are too large to process safely. Please use a smaller image or crop it.",
    "The image could not be decoded. Try a JPEG, PNG, WebP, BMP, or GIF image.",
    "Could not read that file. Please try another.",
    "Text language",
    "Search text languages",
    "Available text languages",
    "PDF limit: 20 pages.",
    "Choose the main language used in your photo or PDF. This helps text recognition."
  ];
  for (const key of required) {
    const encodedKey = JSON.stringify(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const entry = dictionary.match(new RegExp("^\\s*" + encodedKey + ":\\s*(\\[[^\\n]*\\])", "m"));
    assert.ok(entry, "missing static translation: " + key);
    const translations = JSON.parse(entry[1]);
    assert.equal(translations.length, 6, "wrong language count for: " + key);
    assert.ok(translations.every(value => typeof value === "string" && value.trim()), "empty translation for: " + key);
    assert.ok(uiStrings.includes(JSON.stringify(key)), "missing from dynamic translation registry: " + key);
  }
});

test("mixed PDF OCR adds missing lines without duplicating selectable text", () => {
  const selectable = "Patient Name: Pamela Rogers\nChief Complaint: Chest Pain";
  const ocr = "Patient Name Pamela Rogers\nChief Complaint Chest Pain\nVital Signs\nBlood Pressure: 120/80";
  assert.equal(mergePrivacyPdfOcrText(selectable, ocr),
    "Patient Name: Pamela Rogers\nChief Complaint: Chest Pain\nVital Signs\nBlood Pressure: 120/80");
});

test("mixed PDF OCR merge handles punctuation and whitespace differences", () => {
  const selectable = "Contact: Jordan Lee.\nEmail: jordan.lee@example.com";
  const ocr = "Contact Jordan Lee\nEmail jordan lee example com\nNew OCR-only line";
  const merged = mergePrivacyPdfOcrText(selectable, ocr);
  assert.equal((merged.match(/Jordan Lee/g) || []).length, 1);
  assert.ok(merged.includes("New OCR-only line"));
});

test("PDF OCR merge does not discard lines merely because their words appear in a different order", () => {
  const selectable = "Patient denies chest pain but reports shortness of breath";
  const reorderedOcr = "Patient reports chest pain denies shortness of breath";
  const merged = mergePrivacyPdfOcrText(selectable, reorderedOcr);
  assert.ok(merged.includes(reorderedOcr), "reordered OCR text may carry different meaning and must be preserved");
});

test("PDF OCR merge preserves a short unique label even if its word appears elsewhere", () => {
  const merged = mergePrivacyPdfOcrText("The report includes an ID reference.", "ID");
  assert.equal(merged, "The report includes an ID reference.\nID");
});

test("PDF OCR merge removes duplicate lines repeated within OCR output", () => {
  const merged = mergePrivacyPdfOcrText("Patient Name: Pamela Rogers", "Vital Signs\nVital Signs");
  assert.equal((merged.match(/Vital Signs/g) || []).length, 1);
});

test("PDF OCR merge keeps unique short labels instead of over-deduplicating them", () => {
  const merged = mergePrivacyPdfOcrText("Patient Name: Pamela Rogers", "Chest Pain\nVital Signs");
  assert.ok(merged.includes("Chest Pain"));
  assert.ok(merged.includes("Vital Signs"));
});

test("PDF OCR merge helper is exposed in production, not only in the test harness", () => {
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const exposed = script.indexOf("window.mergePrivacyPdfOcrText = mergePrivacyPdfOcrText;");
  const testGuard = script.indexOf("if (window.__PRIVACY_SHIELD_TEST__ === true)");
  assert.ok(exposed >= 0 && testGuard > exposed);
});

test("PDF OCR merge keeps unique short labels instead of over-deduplicating them", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  for (const required of [
    "page.getOperatorList()",
    "pdfjs.OPS.paintImageXObject",
    "pdfjs.OPS.paintInlineImageXObject",
    "pageText.length < 80 || pageHasImages",
    "const ocrText = String(result?.data?.text || '').trim()",
    "pageText = window.mergePrivacyPdfOcrText(pageText, ocrText)"
  ]) assert.ok(html.includes(required), "missing mixed PDF OCR safeguard: " + required);
});

test("PDF intake uses a patched PDF.js release and disables executable PDF features", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  for (const required of [
    "pdfjs-dist@6.5.438/build/pdf.mjs",
    "pdfjs-dist@6.5.438/build/pdf.worker.mjs",
    "isEvalSupported: false",
    "enableScripting: false",
    "enableXfa: false",
    "maxImageSize: 20_000_000",
    "totalCharacters > MAX_PRIVACY_EXTRACTED_CHARS",
    "page.cleanup()"
  ]) assert.ok(html.includes(required), "missing PDF hardening: " + required);
  assert.ok(!html.includes("pdf.js/3.11.174"), "vulnerable legacy PDF.js is not referenced");
});

test("image fallback recognizes supported raster extensions without accepting SVG by MIME wildcard", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("const isImage = fileType === 'image/jpeg'"));
  assert.ok(html.includes("jpe?g|png|webp|bmp|gif"));
  assert.ok(!html.includes("fileType.startsWith('image/')"), "SVG and arbitrary image MIME types are not automatically accepted");
});

test("file intake defaults text recognition to the selected app language while keeping its setting independently searchable", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="privacy-ocr-language"/);
  assert.match(html, /function getPrivacyOcrLanguages\(\)/);
  assert.match(html, /syncPrivacyOcrLanguageWithApp\(code\)/);
  assert.match(html, /id="privacy-ocr-language-search" type="search"/);
  assert.match(html, /const safeLabel = isPdf \? 'Uploaded PDF' : isImage \? 'Uploaded image' : isDocx \? 'Uploaded Word document' : 'Uploaded text file'/);
  assert.match(html, /MAX_PRIVACY_FILE_BYTES = 15 \* 1024 \* 1024/);
  assert.match(html, /MAX_PRIVACY_IMAGE_PIXELS = 20_000_000/);
  assert.ok(html.includes("tesseract.js@5.1.1/dist/tesseract.min.js"), "OCR library is pinned to an exact version");
  assert.ok(html.includes("privacy-shield.js?v=privacy-shield-36"), "changed Privacy Shield script uses a fresh cache key");
});


test("account-number detection does not consume words after the identifier", () => {
  const text = "Account number: 123456789 is active and ready.";
  const match = scan(text).find(item => item.type === "account");
  assert.ok(match);
  assert.equal(match.value, "123456789");
});


test("unchecked suggestions remain unredacted without a separate blocking confirmation", () => {
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.doesNotMatch(script, /privacy-false-positive-confirm/);
  assert.doesNotMatch(script, /Confirm that every unchecked suggestion is a false positive/);
  assert.doesNotMatch(html, /privacy-false-positive-confirm/);
});


test("every literal Privacy Shield tx() message has a bundled translation key", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const dictionaryStart = html.indexOf("const PRIVACY_SHIELD_I18N = {");
  const dictionaryEnd = html.indexOf("\n};", dictionaryStart);
  const dictionary = html.slice(dictionaryStart, dictionaryEnd);
  const messages = [...script.matchAll(/\btx\(\s*(["'])(.*?)\1\s*\)/gs)]
    .map(match => match[2].replace(/\s+/g, " ").trim());
  for (const message of new Set(messages)) {
    assert.ok(dictionary.includes(JSON.stringify(message)), "missing bundled translation key: " + message);
  }
});

test("Privacy Shield action buttons and validation toasts use translated labels", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const dictionaryStart = html.indexOf("const PRIVACY_SHIELD_I18N = {");
  const dictionaryEnd = html.indexOf("\n};", dictionaryStart);
  const dictionary = html.slice(dictionaryStart, dictionaryEnd);
  for (const key of ["Check", "Confirm & send", "Please enter at least 5 words."]) {
    assert.ok(dictionary.includes(JSON.stringify(key)), "missing translation for action label: " + key);
  }
  assert.ok(!script.includes('textContent = "Check"'));
  assert.ok(!script.includes('textContent = "Confirm & send"'));
  assert.ok(!script.includes('showToast("Please enter at least 5 words.")'));
});

test("Privacy Shield does not log or save the first part of pasted text as a history label", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.ok(html.includes('input.privacyShield ? "Privacy Shield-approved text" : input.label'));
  assert.ok(script.includes('reviewOrigin === "file" ? (pendingFileLabel || "Uploaded document") : "Pasted text"'));
  assert.ok(!script.includes('reviewed.slice(0, 60)'));
});

test("Privacy Shield enforces the UTF-8 request size limit before sending and in the preview proxy", () => {
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(script.includes('new TextEncoder().encode(documentText).byteLength'));
  assert.ok(script.includes('requestBytes > 85000'));
  assert.ok(proxy.includes('Buffer.byteLength(body.documentText, "utf8") <= 85000'));
  assert.ok(proxy.includes('Buffer.byteLength(body.olderDocumentText, "utf8") + Buffer.byteLength(body.newerDocumentText, "utf8") <= 85000'));
  assert.ok(html.includes('MAX_PRIVACY_EXTRACTED_CHARS = 90_000'));
  assert.ok(html.includes('The document is too long to analyze safely. Split it into smaller sections.'));
});

test("upload picker accepts supported image, PDF, DOCX, and plain-text types", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('accept="image/jpeg,image/png,image/webp,image/bmp,image/gif,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx,text/plain,text/csv,text/markdown"'));
  assert.ok(html.includes("const isText = fileType === 'text/plain' || fileType === 'text/csv' || fileType === 'text/markdown'"));
  assert.ok(html.includes("const isDocx = fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'"));
});

test("Privacy Shield validates the AI response schema before rendering results", () => {
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.ok(script.includes("return validateAnalysisResult(JSON.parse(raw.replace("));
});

test("failed Privacy Shield analysis keeps the reviewed text available for retry", () => {
  const script = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(script, /window\.restorePrivacyReviewAfterFailure = function \(\)/);
  assert.match(script, /Keep the review state until analysis succeeds/);
  assert.match(html, /window\.restorePrivacyReviewAfterFailure\(\)/);
  assert.match(html, /Clear sensitive review text only after a successful Privacy Shield analysis/);
});

test("Privacy Shield diagnostic logs avoid raw error messages", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("input.privacyShield ? 'Privacy Shield analysis request failed' : e.message"));
  assert.ok(html.includes("e && e.name ? String(e.name) : 'Error'"));
});

test("all inline application scripts parse without syntax errors", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(inlineScripts.length > 0, "inline application scripts were found");
  inlineScripts.forEach((match, index) => {
    assert.doesNotThrow(() => new vm.Script(match[1]), "inline script " + index + " should parse");
  });
});


test("minimum-length checks count Chinese and Japanese characters instead of treating each passage as one word", () => {
  assert.equal(countWords("你好世界您好"), 6);
  assert.equal(countWords("こんにちは世界"), 7);
  assert.ok(countWords("你好世界您好") >= 5);
  assert.ok(countWords("こんにちは世界") >= 5);
});

test("word counting still handles space-separated English and Hindi text", () => {
  assert.equal(countWords("Please contact Jordan Lee about the meeting."), 7);
  assert.equal(countWords("मेरा नाम राहुल है"), 4);
  assert.equal(countWords("నా పేరు రాహుల్ శర్మ"), 4);
});


test("manual redaction supports names written in Chinese and Japanese scripts", () => {
  const chinese = redactCustomPhrase("请联系张伟。张伟会参加会议。", "张伟");
  assert.equal(chinese.count, 2);
  assert.equal(chinese.text, "请联系[CUSTOM_1]。[CUSTOM_1]会参加会议。");
  const japanese = redactCustomPhrase("山田太郎さんに連絡してください。山田太郎さんが来ます。", "山田太郎");
  assert.equal(japanese.count, 2);
  assert.equal(japanese.text, "[CUSTOM_1]さんに連絡してください。[CUSTOM_1]さんが来ます。");
});


test("custom CJK phrase rules find phrases next to other CJK characters", () => {
  const found = scan("请联系张伟。张伟会参加会议。", ["张伟"]);
  assert.equal(found.filter(item => item.type === "custom" && item.value === "张伟").length, 2);
});

test("re-checking a CJK phrase after restoring it replaces the phrase again", () => {
  const restored = "请联系张伟。";
  assert.equal(replaceWholePhrase(restored, "张伟", "[CUSTOM_1]"), "请联系[CUSTOM_1]。");
});


test("detects labeled names, phone numbers, and birth dates in the nine added languages", () => {
  const fixtures = [
    ["Nom du patient: Élodie Martin. Téléphone: 0612345678. Date de naissance: 1990-04-23", "Élodie Martin"],
    ["Nome do paciente: João Silva. Telefone: 11987654321. Data de nascimento: 1990-04-23", "João Silva"],
    ["Patientenname: Anna Müller. Telefonnummer: 030123456. Geburtsdatum: 1990-04-23", "Anna Müller"],
    ["اسم المريض: أحمد محمد. رقم الهاتف: 0551234567. تاريخ الميلاد: 1990-04-23", "أحمد محمد"],
    ["ФИО: Иван Петров. Телефон: 9123456789. Дата рождения: 1990-04-23", "Иван Петров"],
    ["রোগীর নাম: রাহুল শর্মা। ফোন নম্বর: 01712345678। জন্ম তারিখ: 1990-04-23", "রাহুল শর্মা"],
    ["مریض کا نام: علی رضا۔ فون نمبر: 03001234567۔ تاریخ پیدائش: 1990-04-23", "علی رضا"],
    ["Tên bệnh nhân: Nguyễn Minh An. Số điện thoại: 0912345678. Ngày sinh: 1990-04-23", "Nguyễn Minh An"],
    ["Nama pasien: Budi Santoso. Nomor telepon: 08123456789. Tanggal lahir: 1990-04-23", "Budi Santoso"]
  ];
  for (const [text, name] of fixtures) {
    const found = scan(text);
    assert.ok(found.some(item => item.type === "person" && item.value === name), "missed name: " + name);
    assert.ok(found.some(item => item.type === "phone"), "missed labeled phone in: " + text);
    assert.ok(found.some(item => item.type === "dob" && item.value === "1990-04-23"), "missed labeled birth date in: " + text);
  }
});

test("detects names after clear self-identification phrases in all six non-English languages", () => {
  const examples = [
    ["मेरा नाम राहुल शर्मा है। मुझे मदद चाहिए।", "राहुल शर्मा"],
    ["Me llamo José García. Necesito ayuda.", "José García"],
    ["నా పేరు రాహుల్ శర్మ. నాకు సహాయం కావాలి.", "రాహుల్ శర్మ"],
    ["我叫张伟，请帮我。", "张伟"],
    ["私の名前は山田太郎です。助けてください。", "山田太郎"],
    ["제 이름은 민수입니다. 도와주세요.", "민수"]
  ];
  for (const [text, name] of examples) {
    assert.ok(scan(text).some(item => item.type === "person" && item.value === name), "missed multilingual name: " + name);
  }
});


test("PDF page limit notice stays on one compact line", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.ok(html.includes("PDF limit: 20 pages."));
  const rule = css.match(/\.privacy-pdf-limit\s*\{([^}]*)\}/s);
  assert.ok(rule, "PDF limit notice has a dedicated style rule");
  assert.match(rule[1], /white-space:\s*nowrap/);
  assert.match(rule[1], /font-size:\s*\.78rem/);
});

test("all sixteen explanation languages are accepted by the preview translation proxy", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  const expected = ["Spanish", "Chinese", "Simplified Chinese", "Hindi", "Telugu", "Korean", "Japanese",
    "French", "Portuguese", "German", "Arabic", "Russian", "Bengali", "Urdu", "Vietnamese", "Indonesian"];
  const match = proxy.match(/const allowedLanguages = \[([^\]]+)\]/);
  assert.ok(match, "translation proxy language allowlist exists");
  for (const language of expected) assert.ok(match[1].includes(JSON.stringify(language)), "proxy rejects " + language);
  assert.ok(html.includes("Search languages…"), "search placeholder is registered in the UI");
  assert.match(html, /async function translateUiChunk\([\s\S]*?chunk\.length <= 5/);
});

test("new explanation languages show native progress and ready messages and translate in parallel", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const expectedCodes = ["fr", "pt", "de", "ar", "ru", "bn", "ur", "vi", "id"];
  const statusBlock = html.match(/const EXTRA_LANGUAGE_STATUS = \{([\s\S]*?)\n\};/);
  assert.ok(statusBlock, "native status translations exist");
  for (const code of expectedCodes) {
    assert.match(statusBlock[1], new RegExp("\\b" + code + ": \\{"));
  }
  for (const key of ["Translating the app… one moment", "✅ Ready",
    "Some text could not be translated. Try again with a better connection.",
    "Connect to the internet once to translate the whole app"]) {
    assert.ok(statusBlock[1].includes(JSON.stringify(key)), "missing localized status key: " + key);
  }
  assert.match(html, /const activeTranslationRuns = new Map\(\)/);
  assert.match(html, /Math\.min\(4, chunks\.length\)/, "translation uses a capped four-worker pool");
  assert.match(html, /✅ Ready/);
});

test("explanation-language search has no native datalist dropdown arrow", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.match(html, /id="lang-search" type="search" placeholder="Search languages…"/);
  assert.doesNotMatch(html, /id="lang-search"[^>]*list="language-options"/);
  assert.doesNotMatch(html, /<datalist id="language-options"/);
  assert.match(html, /id="language-suggestions" class="language-suggestions" role="listbox"/);
  assert.match(html, /aria-autocomplete="list"/);
  assert.match(html, /match && match\[0\] !== getLang\(\)/);
  assert.match(html, /search\.addEventListener\('input', renderSuggestions\)/);
  assert.match(css, /\.language-suggestions\s*\{/);
  assert.match(css, /\.language-suggestion:hover/);
});

test("text language selector remains visible above the examples and fixed bottom navigation", () => {
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(css, /#screen-capture\s*\{[^}]*justify-content:\s*flex-start/s);
  assert.match(css, /#screen-capture\s*\{[^}]*padding-bottom:\s*calc\(156px\s*\+\s*var\(--safe-bottom\)\)/s);
  assert.match(css, /#screen-capture \.privacy-ocr-language-setting\s*\{[^}]*flex:\s*0 0 auto/s);
  assert.match(html, /privacy-shield\.css\?v=privacy-shield-(?:ocr-)?\d+/);
});

test("text language selector uses a compact searchable translated layout", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.match(html, /privacy-ocr-language-picker/);
  assert.match(html, /Choose the main language used in your photo or PDF\. This helps text recognition\./);
  assert.match(html, /privacy-shield\.css\?v=privacy-shield-(?:ocr-)?\d+/);
  assert.match(css, /\.privacy-ocr-language-row\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(css, /\.privacy-ocr-language-setting\s*\{[^}]*max-width:\s*420px/s);
  assert.match(css, /\.privacy-ocr-language-setting select\s*\{[^}]*width:\s*100%/s);
});

test("text language selector has accessible help text and unique privacy translation keys", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const dictionaryStart = html.indexOf("const PRIVACY_SHIELD_I18N = {");
  const dictionaryEnd = html.indexOf("\n};", dictionaryStart);
  assert.ok(dictionaryStart >= 0 && dictionaryEnd > dictionaryStart, "privacy translation dictionary exists");
  const dictionary = html.slice(dictionaryStart, dictionaryEnd);
  for (const key of ["Text language", "Search text languages", "Available text languages", "Choose the main language used in your photo or PDF. This helps text recognition."]) {
    assert.equal(dictionary.split('"' + key + '"').length - 1, 1, "expected exactly one translation entry for " + key);
  }
  assert.match(html, /<input id="privacy-ocr-language-search" type="search"/);
  assert.match(html, /<p id="privacy-ocr-language-help">Choose the main language used in your photo or PDF\. This helps text recognition\.<\/p>/);
  assert.match(html, /privacy-shield\.css\?v=privacy-shield-(?:ocr-)?\d+/);
});


test("PDF loading task is disposed when document initialization fails before a PDF proxy exists", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("async function extractPdfTextLocally(file)");
  const end = html.indexOf("async function processImageFile(file)", start);
  assert.ok(start >= 0 && end > start, "PDF extraction function is present");
  const extraction = html.slice(start, end);
  assert.match(extraction, /let pdf = null;/);
  assert.ok(extraction.includes("pdf = await loadingTask.promise;"));
  assert.ok(extraction.includes("if (pdf) await pdf.destroy();"));
  assert.ok(extraction.includes("else await loadingTask.destroy();"));
});


test("editing reviewed text preserves explanation keys for visible automatic redactions", () => {
  const original = "Alex Rivera will attend the meeting tomorrow.";
  const detected = scan(original);
  const redacted = redact(original, detected);
  assert.match(redacted, /\[NAME_1\]/);
  const edited = redacted.replace("tomorrow", "next week");
  const retained = retainVisibleRedactions(scan(edited), detected, edited);
  const key = buildRedactionMap(retained);
  assert.equal(key.length, 1);
  assert.deepEqual(
    { placeholder: key[0].placeholder, value: key[0].value },
    { placeholder: "[NAME_1]", value: "Alex Rivera" }
  );
});

test("generated redaction placeholders do not collide with labels already in the source", () => {
  const text = "Existing label [NAME_1]. Alex Rivera met Taylor Morgan.";
  const alexStart = text.indexOf("Alex Rivera");
  const taylorStart = text.indexOf("Taylor Morgan");
  const items = [
    { type: "person", value: "Alex Rivera", start: alexStart, end: alexStart + "Alex Rivera".length, selected: true },
    { type: "person", value: "Taylor Morgan", start: taylorStart, end: taylorStart + "Taylor Morgan".length, selected: true }
  ];
  const result = redact(text, items);
  assert.equal(result, "Existing label [NAME_1]. [NAME_2] met [NAME_3].");
  assert.equal(items[0].placeholder, "[NAME_2]");
  assert.equal(items[1].placeholder, "[NAME_3]");
});

test("unchecked suggestions are clearly disclosed before the send action in every supported language", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  const reminder = "If you uncheck a suggestion or leave it unredacted, its original text stays in the message sent to Google AI. It may contain personal information. Only leave it unredacted if you have reviewed it and are comfortable sharing it.";
  assert.match(html, /class="privacy-send-reminder"/);
  assert.ok(html.includes(reminder));
  assert.match(css, /\.privacy-send-reminder\s*\{[^}]*border:\s*1px solid #d8a63a/s);
  const dictionaryStart = html.indexOf("const PRIVACY_SHIELD_I18N = {");
  const dictionaryEnd = html.indexOf("\n};", dictionaryStart);
  const dictionary = html.slice(dictionaryStart, dictionaryEnd);
  const escapedKey = '"' + reminder + '"';
  assert.equal(dictionary.split(escapedKey).length - 1, 1, "reminder has one translation entry");
  const entryStart = dictionary.indexOf(escapedKey);
  const entryEnd = dictionary.indexOf("\n", entryStart);
  const entry = dictionary.slice(entryStart, entryEnd);
  assert.equal((entry.match(/","/g) || []).length, 5, "reminder includes translations for all six non-English languages");
  assert.match(html, /privacy-shield\.css\?v=privacy-shield-(?:ocr-)?\d+/);
});


test("handwriting test lab keeps the photo local and uses only the on-device model", () => {
  const root = require("node:path").join(__dirname, "..");
  const html = fs.readFileSync(require("node:path").join(root, "handwriting-lab.html"), "utf8");
  const app = fs.readFileSync(require("node:path").join(root, "handwriting-lab.js"), "utf8");
  const worker = fs.readFileSync(require("node:path").join(root, "handwriting-lab-worker.js"), "utf8");
  const preprocess = fs.readFileSync(require("node:path").join(root, "handwriting-lab-preprocess.js"), "utf8");
  const license = fs.readFileSync(require("node:path").join(root, "third-party", "accuscan-LICENSE.txt"), "utf8");

  assert.ok(html.includes("EXPERIMENTAL · ENGLISH ONLY"));
  assert.match(html, /photo stays on this device/i);
  assert.match(html, /Recognize selected line \(on this device\)/i);
  assert.match(html, /One manually selected line per recognition/);
  assert.doesNotMatch(html, /Gemini AI|AI second reading|sent to Google Gemini/i);
  assert.doesNotMatch(app, /Gemini|handwritingOcrApproved|handwritingImage|fetch\(|FileReader|aiRecognizeButton/);
  assert.ok(app.includes("https://raw.githubusercontent.com/shashank11yadav/AccuScan/d0b53c9d80825a49d9c6e1519c9f433838b5bf19/web/public/models/model.onnx"));
  assert.ok(app.includes("createImageBitmap(file, { imageOrientation: 'from-image' })"));
  assert.ok(worker.includes("onnxruntime-web@1.31.1"));
  assert.ok(worker.includes("executionProviders:['wasm']"));
  assert.ok(worker.includes("fetch(modelUrl, {mode:'cors',credentials:'omit'"));
  assert.ok(worker.includes("beamDecode"));
  assert.ok(worker.includes("handwriting-lab-decode.js"));
  assert.ok(preprocess.includes("INPUT_HEIGHT=64"));
  assert.ok(preprocess.includes("MIN_CONTRAST=24"));
  assert.match(license, /MIT License/);
  assert.doesNotMatch(app + worker, /FormData|XMLHttpRequest|sendBeacon/);
});


test("saved evidence verification survives rendering without retaining the original document text", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /sourceText \? verifyQuote\(item\.sourceQuote, item\.pageNumber\) : item\.evidenceVerified === true/);
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.match(html, /window\.verifyDocumentSourceQuote\(quote, sourceText, pageNumber\)/);
  assert.match(privacy, /chunks\.find\(match => Number\(match\[1\]\) === pageNumber\)/);
});

test("analysis results render evidence status, source quotations, page references, and next steps", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.match(html, /What matters most/);
  assert.match(html, /Important numbers and dates/);
  assert.match(html, /What should I do next\?/);
  assert.match(html, /Quote found in source/);
  assert.match(html, /Quote not found in source/);
  assert.match(css, /\.evidence-card blockquote/);
  assert.match(css, /\.next-step-list/);
});

test("saved history limits retained document follow-up text to the 10 most recent analyses", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /history\.slice\(10\)\.forEach\(item => \{ if \(item && item\.documentContext\) item\.documentContext = ''; \}\)/);
});

test("history supports local search across saved document titles and analysis summaries", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /id="history-search"/);
  assert.match(html, /item\.label, item\.headline, item\.bottomLine, item\.documentType/);
  assert.match(html, /No matching analyses\./);
});

test("document follow-up blocks sending when the reviewed text still contains detected identifiers", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.match(privacy, /window.hasPotentialPersonalInformation = function \(text, confirmedFalsePositives\)/);
  assert.match(html, /window\.hasPotentialPersonalInformation\(currentAnalysis\.documentContext, currentAnalysis\.privacyApprovedFalsePositives/);
  assert.match(html, /Redact it before asking a follow-up question/);
});

test("document follow-up is grounded in reviewed document context and verifies returned quotations", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const proxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  assert.match(html, /documentQuestion: true/);
  assert.match(html, /documentText: currentAnalysis\.documentContext/);
  assert.match(html, /source.includes\(q\)/);
  assert.match(html, /currentAnalysis\.documentContext/);
  assert.match(proxy, /body\.documentQuestion === true/);
});

test("PDF extraction refuses image pages when OCR returns no readable content", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /unreadableImagePages\.push\(pageNumber\)/);
  assert.match(html, /if \(unreadableImagePages\.length\)/);
  assert.match(html, /Some PDF pages could not be read/);
});

test("PDF evidence references map to actual page numbers even when earlier pages are blank", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /new Map\(pageChunks\.map\(match => \[Number\(match\[1\]\), match\[2\]\]\)\)/);
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.match(privacy, /chunks\.find\(match => Number\(match\[1\]\) === pageNumber\)/);
  assert.match(html, /sourcePages\.has\(item\.pageNumber\)/);
});

test("document parties are displayed only with verified source quotations", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /const parties = Array\.isArray\(value\.parties\)/);
  assert.match(html, /r\.parties\?\.length/);
  assert.match(html, /Parties involved/);
  assert.match(html, /evidenceVerified: sourceText \? verifyQuote\(item\.sourceQuote, item\.pageNumber\)/);
});

test("document evidence benchmark covers consumer document types and all seven supported languages", () => {
  const fixtures = JSON.parse(fs.readFileSync(require("node:path").join(__dirname, "fixtures", "document-benchmark.json"), "utf8"));
  const supported = new Set(["English", "Hindi", "Chinese", "Telugu", "Korean", "Spanish", "Japanese"]);
  assert.ok(fixtures.length >= 18);
  for (const fixture of fixtures) {
    assert.ok(fixture.id && fixture.type && supported.has(fixture.language));
    assert.ok(fixture.expectedQuotes.length > 0);
    for (const quote of fixture.expectedQuotes) {
      assert.equal(window.verifyDocumentSourceQuote(quote, fixture.text, null), true, fixture.id + ": " + quote);
    }
    assert.equal(window.verifyDocumentSourceQuote("This unsupported fee is $999.99.", fixture.text, null), false, fixture.id);
  }
});

test("analysis validation verifies exact source quotations and preserves uncertainty labels", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /evidenceVerified: sourceText \? verifyQuote\(item\.sourceQuote, item\.pageNumber\) : item\.evidenceVerified === true/);
  assert.match(html, /certainty: \['explicit', 'interpretation', 'possible'\]/);
  assert.match(html, /Every keyFinding and importantNumber must include an exact continuous sourceQuote/);
  assert.match(html, /\[PAGE n\]/);
  assert.match(html, /pages\.push\('\[PAGE '/);
});


test("desktop camera modal is keyboard accessible and releases camera resources on close or page hide", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /aria-modal="true" aria-labelledby="live-camera-title"/);
  assert.match(html, /aria-label="Live camera preview"/);
  assert.match(html, /video\.setAttribute\('aria-label', tx\('Live camera preview'\)\)/);
  assert.match(html, /cameraModal\?\.classList\.contains\('open'\) && e\.key === 'Tab'/);
  assert.match(html, /cameraModal\.contains\(document\.activeElement\)/);
  assert.match(html, /cancel\.focus\(\{preventScroll:true\}\)/);
  assert.match(html, /if \(document\.getElementById\('live-camera-modal'\)\?\.classList\.contains\('open'\)\)\s*\{\s*e\.preventDefault\(\);\s*closeLiveCamera\(\);/);
  assert.match(html, /getTracks\(\)\.forEach\(track =>\s*\{\s*try \{ track\.stop\(\); \}/);
  assert.match(html, /document\.addEventListener\('visibilitychange',[\s\S]*?if \(document\.hidden\) stopLiveCamera\(false\)/);
  assert.match(html, /window\.addEventListener\('pagehide',[\s\S]*?stopLiveCamera\(false\)/);
  assert.match(html, /scan-doc-btn'\)\?\.focus\(\{preventScroll:true\}\)/);
});

test("all photo and camera intake uses local OCR and enters Privacy Shield before any AI request", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const apiProxy = fs.readFileSync(require("node:path").join(__dirname, "..", "api", "translate.js"), "utf8");
  assert.match(html, /if \(isImage\) \{\s*\/\/ All image OCR stays on this device\. The image is never sent before text review\.\s*extracted = await extractImageTextLocally\(file\);\s*\}/);
  assert.match(html, /window\.beginPrivacyFileReview\(extracted, safeLabel\)/);
  assert.match(html, /navigator\.mediaDevices\?\.getUserMedia/);
  assert.match(html, /drawImage\(video, 0, 0, canvas\.width, canvas\.height\)/);
  assert.match(html, /processImageFile\(photo\)/);
  assert.doesNotMatch(html, /transcribeHandwritingWithGemini|handwritingOcrApproved:\s*true|requestHandwritingImageConsent/);
  assert.match(apiProxy, /if \(body\.handwritingOcrApproved === true \|\| body\.handwritingImage\)/);
  assert.doesNotMatch(apiProxy, /const isHandwriting/);
  assert.match(apiProxy, /handwriting image.*not accepted|raw image.*not accepted/i);
});

test("PDF, DOCX, image, and text-file uploads all extract locally and enter the same review gate", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /application\/pdf/);
  assert.match(html, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
  assert.match(html, /\.docx/);
  assert.match(html, /async function extractDocxTextLocally\(file\)/);
  assert.match(html, /word\/document\.xml/);
  assert.match(html, /word\/(?:document|header\\d\+|footer\\d\+|footnotes|endnotes|comments)/);
  assert.match(html, /if \(isPdf\) \{[\s\S]*extractPdfTextLocally\(file\)[\s\S]*else if \(isImage\)[\s\S]*extractImageTextLocally\(file\)[\s\S]*else if \(isDocx\)[\s\S]*extractDocxTextLocally\(file\)[\s\S]*else if \(isText\)[\s\S]*file\.text\(\)/);
  assert.match(html, /window\.beginPrivacyFileReview\(extracted, safeLabel\)/);
  assert.match(html, /window\.beginPrivacyFileReview\(extracted, safeLabel\)/);
});




test("DOCX extraction reads body, headers, footers, notes, comments, and embedded images locally", async () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("let privacyZipPromise = null;");
  const end = html.indexOf("async function processImageFile(file) {", start);
  assert.ok(start >= 0 && end > start, "DOCX extraction helpers can be isolated");
  const source = html.slice(start, end) + "\nglobalThis.runDocxExtraction = extractDocxTextLocally;";

  const xml = value => '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + value + '</w:t></w:r></w:p></w:body></w:document>';
  const content = {
    "word/document.xml": xml("Main document text"),
    "word/header1.xml": xml("Header reference"),
    "word/footer1.xml": xml("Footer reference"),
    "word/footnotes.xml": xml("Footnote reference"),
    "word/endnotes.xml": xml("Endnote reference"),
    "word/comments.xml": xml("Comment reference")
  };
  const mediaPath = "word/media/image1.png";
  const allPaths = [...Object.keys(content), mediaPath];
  const files = Object.fromEntries(allPaths.map(path => [path, {
    dir: false,
    _data: { uncompressedSize: (content[path] || "image").length },
    async: async type => type === "blob" ? { size: 128 } : content[path]
  }]));
  const zip = { files, file(path) { return files[path]; } };
  const fakeWindow = { JSZip: { loadAsync: async () => zip } };
  class FakeDOMParser {
    parseFromString(markup) {
      const paragraphs = [...markup.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map(match => {
        const nodes = [...match[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
          .map(textMatch => ({ textContent: textMatch[1] }));
        return { getElementsByTagNameNS(_namespace, name) { return name === "t" ? nodes : []; } };
      });
      return {
        getElementsByTagName() { return []; },
        getElementsByTagNameNS(_namespace, name) { return name === "p" ? paragraphs : []; }
      };
    }
  }
  class FakeFile {
    constructor(_parts, name, options) { this.name = name; this.type = options.type; this.size = 128; }
  }
  const sandbox = {
    window: fakeWindow,
    document: { createElement() { return {}; }, head: { appendChild() {} } },
    DOMParser: FakeDOMParser,
    File: FakeFile,
    TextEncoder,
    MAX_PRIVACY_EXTRACTED_CHARS: 90000,
    MAX_PRIVACY_FILE_BYTES: 15 * 1024 * 1024,
    extractImageTextLocally: async image => {
      assert.equal(image.type, "image/png");
      return "Embedded image text with Account Number 123456789";
    }
  };
  vm.runInNewContext(source, sandbox);
  const extracted = await sandbox.runDocxExtraction({ arrayBuffer: async () => new ArrayBuffer(0) });
  for (const expected of ["Main document text", "Header reference", "Footer reference", "Footnote reference", "Endnote reference", "Comment reference", "Embedded image text with Account Number 123456789"]) {
    assert.ok(extracted.includes(expected), "missing extracted DOCX content: " + expected);
  }
});



test("PDF findings require a matching page number while comparisons may match either source page", () => {
  const source = "[PAGE 1] The service fee is $25 and must be paid by May 1. [PAGE 2] Monthly rent is $2,000 and is due on the first day.";
  const pageOneQuote = "The service fee is $25 and must be paid by May 1.";
  const pageTwoQuote = "Monthly rent is $2,000 and is due on the first day.";

  assert.equal(window.verifyDocumentSourceQuote(pageOneQuote, source, 1), true);
  assert.equal(window.verifyDocumentSourceQuote(pageOneQuote, source, 2), false);
  assert.equal(window.verifyDocumentSourceQuote(pageOneQuote, source, null), false);
  assert.equal(window.verifyDocumentSourceQuote(pageOneQuote, source, 99), false);
  assert.equal(window.verifyDocumentSourceQuote(pageTwoQuote, source, 2), true);
  assert.equal(window.verifyDocumentComparisonQuote(pageOneQuote, source), true);
  assert.equal(window.verifyDocumentComparisonQuote(pageTwoQuote, source), true);

  const plainText = "The service fee is $25 and must be paid by May 1.";
  assert.equal(window.verifyDocumentSourceQuote(plainText, plainText, null), true);
});


test("analysis validation removes misleading page labels when a quotation is missing or belongs to another page", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("function validateAnalysisResult(value, sourceText = \"\") {");
  const end = html.indexOf("\n\nasync function callGeminiText", start);
  assert.ok(start >= 0 && end > start, "analysis validator can be isolated for a direct behavioral test");
  vm.runInNewContext(html.slice(start, end), context);

  const source = "[PAGE 1] Monthly rent is $1,500 and is due on the first day. [PAGE 2] The security deposit is $500 and is refundable after move-out.";
  const result = context.validateAnalysisResult({
    headline: "Lease summary",
    bottomLine: "The lease sets rent and a deposit.",
    keyFindings: [
      { title: "Rent", whatItMeans: "Monthly rent is $1,500.", category: "money", certainty: "explicit", sourceQuote: "Monthly rent is $1,500 and is due on the first day.", pageNumber: 1 },
      { title: "Deposit", whatItMeans: "The deposit is $500.", category: "money", certainty: "explicit", sourceQuote: "The security deposit is $500 and is refundable after move-out.", pageNumber: 1 },
      { title: "Unsupported fee", whatItMeans: "A $900 fee applies.", category: "money", certainty: "explicit", sourceQuote: "A $900 processing fee is due immediately.", pageNumber: 2 }
    ],
    importantNumbers: [
      { label: "Deposit", value: "$500", context: "Refundable after move-out.", sourceQuote: "The security deposit is $500 and is refundable after move-out.", pageNumber: 2 }
    ],
    parties: []
  }, source);

  assert.equal(result.keyFindings[0].evidenceVerified, true);
  assert.equal(result.keyFindings[0].pageNumber, 1);
  assert.equal(result.keyFindings[1].evidenceVerified, false);
  assert.equal(result.keyFindings[1].pageNumber, null);
  assert.equal(result.keyFindings[2].evidenceVerified, false);
  assert.equal(result.keyFindings[2].pageNumber, null);
  assert.equal(result.importantNumbers[0].evidenceVerified, true);
  assert.equal(result.importantNumbers[0].pageNumber, 2);
});


test("document-analysis prompt requires full-document coverage and preserves conditional terms", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /silently inventory every material amount, date, deadline, fee, recurring charge, right, obligation, exception, condition/);
  assert.match(html, /Words such as may, must, unless, only if, subject to, up to, and within change the meaning/);
  assert.match(html, /Distinguish an amount billed from an amount adjusted, paid, credited, or still owed/);
  assert.match(html, /Distinguish a deadline to respond or appeal from a payment due date/);
});


test("redaction key keeps specific identifier meanings instead of collapsing every ID into one generic label", () => {
  const text = [
    "Medical Record Number: MRN-847291",
    "Patient Account Number: PA12345678",
    "Patient ID: PT-928374",
    "Policy ID: POL-928374",
    "Claim ID: CLM-123456",
    "Tax ID: 12-3456789",
    "IBAN: GB82 WEST 1234 5698 7654 32"
  ].join("\n");
  const matches = scan(text);
  const reviewed = redact(text, matches);
  const key = buildRedactionMap(matches, reviewed);
  const labels = Object.fromEntries(key.map(item => [item.value, item.typeLabel]));
  assert.equal(labels["MRN-847291"], "Medical record number");
  assert.equal(labels["PA12345678"], "Patient account number");
  assert.equal(labels["PT-928374"], "Patient ID");
  assert.equal(labels["POL-928374"], "Policy ID");
  assert.equal(labels["CLM-123456"], "Claim ID");
  assert.equal(labels["12-3456789"], "Tax ID");
  assert.equal(labels["GB82 WEST 1234 5698 7654 32"], "International Bank Account Number");
});

test("unchecked identifiers remain visible while checked identifiers are replaced", () => {
  const text = "Patient ID: PT-928374; IBAN: GB82 WEST 1234 5698 7654 32";
  const matches = scan(text);
  const iban = matches.find(item => item.type === "account" && item.value.startsWith("GB82"));
  assert.ok(iban, "IBAN should be detected");
  iban.selected = false;
  const reviewed = redact(text, matches);
  assert.doesNotMatch(reviewed, /PT-928374/, "checked patient ID should be replaced");
  assert.match(reviewed, /GB82 WEST 1234 5698 7654 32/, "unchecked IBAN should remain visible");
});


test("empty red-flag results are cautious and do not imply the document is safe", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /No specific red flags were identified by the AI/);
  assert.match(html, /does not guarantee that the document is safe, accurate, or complete/);
  assert.doesNotMatch(html, /This document looks pretty straightforward — nice\./);
});

test("result disclaimer is document-neutral and gives accurate review guidance", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /Not professional advice/);
  assert.match(html, /relevant organization or a qualified professional before acting/);
  assert.doesNotMatch(html, /Always consult a licensed attorney before making legal decisions/);
  assert.match(html, /Only the reviewed text you approve is sent to Google Gemini for analysis/);
});

test("privacy image review modal closes before bottom navigation", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const modalStart = html.indexOf('<div class="modal-overlay privacy-overlay" id="privacy-image-modal"');
  const nextModal = html.indexOf("<!-- ── DRAFT EMAIL MODAL ── -->", modalStart);
  const navStart = html.indexOf('<nav id="bottom-nav"');
  assert.ok(modalStart >= 0, "privacy image review modal exists");
  assert.ok(nextModal > modalStart, "next modal follows the image review modal");
  assert.ok(navStart > nextModal, "bottom navigation follows the modal sections");
  const modalMarkup = html.slice(modalStart, nextModal);
  const openDivs = (modalMarkup.match(/<div\b/g) || []).length;
  const closeDivs = (modalMarkup.match(/<\/div>/g) || []).length;
  assert.equal(closeDivs, openDivs, "privacy image review modal has balanced div tags");
});


test("localized name fields are detected without relying on capitalization alone", () => {
  const cases = [
    ["Nombre: Maria Garcia", "Maria Garcia"],
    ["रोगी का नाम: राहुल शर्मा", "राहुल शर्मा"],
    ["రోగి పేరు: రవి కుమార్", "రవి కుమార్"],
    ["患者姓名：王小明", "王小明"],
    ["患者氏名：山田太郎", "山田太郎"],
    ["환자명: 김민수", "김민수"]
  ];
  for (const [source, expected] of cases) {
    assert.ok(scan(source).some(item => item.type === "person" && item.value === expected),
      "expected localized name detection for " + source);
  }
});

test("international phone numbers without a country prefix are detected only when labelled", () => {
  const labelled = scan("Teléfono: 612 345 678; Mobile: 020 7946 0958; 電話番号：090-1234-5678");
  assert.ok(labelled.some(item => item.type === "phone" && item.value === "612 345 678"));
  assert.ok(labelled.some(item => item.type === "phone" && item.value === "020 7946 0958"));
  assert.ok(labelled.some(item => item.type === "phone" && item.value === "090-1234-5678"));
  assert.equal(scan("The reference code is 612 345 678").some(item => item.type === "phone"), false);
  assert.equal(scan("Mobile: 12345").some(item => item.type === "phone"), false);
});

test("localized birth-date fields are detected", () => {
  const cases = [
    "Fecha de nacimiento: 1998-04-23",
    "जन्म तिथि: 23/04/1998",
    "పుట్టిన తేదీ: 1998/04/23",
    "生年月日：1998-04-23",
    "出生日期：1998-04-23",
    "생년월일: 1998-04-23"
  ];
  for (const source of cases) {
    assert.ok(scan(source).some(item => item.type === "dob"), "expected birth-date detection for " + source);
  }
});


test("text-language picker is searchable, visible above examples, and follows the selected app language by default", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  const picker = html.indexOf('id="text-language-setting"');
  const examples = html.indexOf('<div class="recent-label">Try these examples</div>');
  assert.ok(picker > 0 && examples > picker, "text language control appears before examples");
  assert.match(html, /<label for="privacy-ocr-language-search">Text language<\/label>/);
  assert.match(html, /id="privacy-ocr-language-search" type="search"/);
  assert.match(html, /id="privacy-ocr-language-suggestions"[\s\S]*?role="listbox"/);
  assert.match(html, /function syncPrivacyOcrLanguageWithApp\(code = getLang\(\)\)/);
  assert.match(html, /syncPrivacyOcrLanguageWithApp\(code\);/);
  assert.match(html, /syncPrivacyOcrLanguageWithApp\(getLang\(\)\)/);
  assert.match(html, /const requested = languageControl\?\.value \|\| languageByAppCode/);
  assert.match(css, /\.privacy-ocr-language-suggestions\s*\{[^}]*max-height:\s*230px/s);
  assert.match(css, /\.privacy-ocr-language-suggestions\[hidden\]\s*\{\s*display:\s*none/s);
  for (const language of ["eng","hin","chi_sim","tel","kor","spa","jpn","fra","por","deu","ara","rus","ben","urd","vie","ind"]) {
    assert.ok(html.includes('value="' + language + '"'), "missing text-language option " + language);
  }
});


test("capture screen adds small spacing below text-language label and after example options", () => {
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.match(css, /#text-language-setting\s*>\s*label\s*\{[^}]*margin-bottom:\s*5px/s);
  assert.ok(css.includes("#screen-capture #example-chips {\n  margin-bottom: 4px;"));
});


test("example options retain room above the fixed tabs after spacing adjustment", () => {
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  assert.match(css, /#screen-capture\s+#example-chips\s*\{[^}]*margin-bottom:\s*4px/s);
  assert.match(css, /#screen-capture\s+\.privacy-ocr-language-setting\s*\{[^}]*margin-top:\s*8px;[^}]*margin-bottom:\s*8px/s);
});


test("Android GitHub Pages uses the production API while Vercel previews use the same-origin proxy", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const privacy = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  assert.match(html, /window\.EASYENGLISH_API_ENDPOINT = location\.hostname === "app-dev-made\.github\.io"\s*\? "https:\/\/easyenglish-api\.vercel\.app\/api\/translate"\s*:\s*"\/api\/translate"/);
  assert.ok(html.includes('fetch(window.EASYENGLISH_API_ENDPOINT || "/api/translate"'));
  assert.ok(privacy.includes('fetch(window.EASYENGLISH_API_ENDPOINT || "/api/translate"'));
  assert.doesNotMatch(html, /EMBEDDED_API_KEY\s*=\s*["']AIza/);
  assert.doesNotMatch(html, /fetch\(["']\/api\/translate["']/);
  assert.doesNotMatch(privacy, /fetch\(["']\/api\/translate["']/);
});


test("manifest preserves the Android/PWA scan shortcut and supported file handlers", () => {
  const manifest = JSON.parse(fs.readFileSync(require("node:path").join(__dirname, "..", "manifest.json"), "utf8"));
  assert.ok(manifest.shortcuts.some(item => item.name === "Scan Document" && item.url === "./index.html?action=scan"));
  const handlers = manifest.file_handlers.find(item => item.action === "./index.html");
  assert.ok(handlers, "file handler action remains inside the EasyEnglish app scope");
  for (const [mime, extension] of [
    ["image/jpeg", ".jpg"], ["image/png", ".png"], ["image/webp", ".webp"],
    ["image/bmp", ".bmp"], ["image/gif", ".gif"], ["application/pdf", ".pdf"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
    ["text/plain", ".txt"], ["text/csv", ".csv"], ["text/markdown", ".md"]
  ]) assert.ok(handlers.accept[mime]?.includes(extension), "missing file handler " + mime);
  assert.equal(new URL(manifest.scope, "https://app-dev-made.github.io/jargon-translator/manifest.json").pathname, "/jargon-translator/");
  assert.equal(new URL(manifest.start_url, "https://app-dev-made.github.io/jargon-translator/manifest.json").pathname, "/jargon-translator/index.html");
});

test("Privacy Shield review hides fixed navigation and keeps the modal above the app", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const js = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.js"), "utf8");
  const css = fs.readFileSync(require("node:path").join(__dirname, "..", "privacy-shield.css"), "utf8");
  const navStart = html.indexOf('<nav id="bottom-nav"');
  assert.notEqual(navStart, -1, "bottom navigation exists");
  const navEnd = html.indexOf(">", navStart);
  assert.equal(html.slice(navStart, navEnd + 1).includes("style="), false, "navigation has no inline stacking override");
  assert.ok(html.includes(".bottom-nav {") && html.includes("position:fixed; display:flex; visibility:visible;"));
  assert.ok(html.includes("z-index:1100; backdrop-filter:blur(4px);"), "all standard dialogs must layer above the fixed bottom navigation");
  assert.ok(css.includes("body.privacy-review-active #bottom-nav { display: none !important;"));
  assert.ok(css.includes(".modal-overlay.privacy-overlay { z-index: 2147483001 !important;"));
  assert.ok(js.includes('document.body.classList.add("privacy-review-active")'));
  assert.ok(js.includes('document.body.classList.remove("privacy-review-active")'));
  assert.doesNotMatch(js, /setBottomNavForPrivacyReview|nav\.style\.setProperty/);
  assert.equal(html.includes(".bottom-nav { z-index: 1000 !important;"), false);
  assert.equal(html.includes("html body nav#bottom-nav"), false);
});


test("history has an IndexedDB recovery copy and requests persistent browser storage", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("indexedDB.open('easyenglish-local-history', 1)"));
  assert.ok(html.includes("writeEEHistoryBackup(history)"));
  assert.ok(html.includes("restoreEEHistoryBackup()"));
  assert.ok(html.includes("navigator.storage.persist()"));
  assert.ok(html.includes("clearEEHistoryBackup()"));
  assert.ok(html.includes("function exportHistory()"));
  assert.ok(html.includes("function importHistoryBackup(input)"));
  assert.ok(html.includes("history-import-file"));
  assert.ok(html.includes("function clearHistory()"));
});


test("results separate Read Aloud controls from document type and history comparison explains the workflow", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /justify-content:center;margin-top:12px;margin-bottom:10px;/);
  assert.match(html, /#history-list \.history-item \{ margin-bottom:18px; \}/);
  assert.match(html, /Understand two documents/);
  assert.match(html, /Choose two saved documents\. EasyEnglish will explain each one, then show what changed between them\./);
  assert.match(html, /both reviewed texts are sent to Google Gemini/);
});

test("history comparison selection and saved comparison cards have clear spacing and selected-state labels", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /history-compare-kicker/);
  assert.match(html, /\.history-section-title\{margin:30px 0 14px/);
  assert.match(html, /\.evidence-card\.comparison-change p,\s*\.evidence-card\.comparison-change small,\s*\.evidence-card\.comparison-change blockquote\{color:#62594f!important;line-height:1\.35!important;margin:5px 0!important\}/);
  assert.match(html, /Past analyses/);
  assert.match(html, /Compare both documents/);
  assert.match(html, /renderComparisonKey\(report\.olderRedactionMap, report\.olderLabel\)/);
  assert.match(html, /renderComparisonKey\(report\.newerRedactionMap, report\.newerLabel\)/);
  assert.match(html, /not sent to Gemini/);
  assert.match(html, /history-compare-count/);
  assert.match(html, /history-compare-chip/);
  assert.match(html, /selected.length === 2 \? 'Compare both documents' : 'Choose '/);
  assert.match(html, /\+ Select for comparison/);
  assert.match(html, /saved-comparison-list/);
  assert.match(html, /gap:16px; margin-top:12px/);
});

test("saved-result translation covers explanation fields but preserves source evidence and personal names", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /function collectSavedAnalysisTranslationFields\(analysis\)/);
  assert.match(html, /add\(item, "whatItMeans"\)/);
  assert.match(html, /add\(item, "context"\)/);
  assert.match(html, /add\(item, "action"\); add\(item, "reason"\)/);
  assert.match(html, /translationComplete: true/);
  assert.match(html, /localizedFull\?\.translationComplete === true/);
  assert.match(html, /version\?\.translationComplete === true/);
  const collector = html.slice(html.indexOf("function collectSavedAnalysisTranslationFields"), html.indexOf("async function requestSavedAnalysisTranslation"));
  assert.doesNotMatch(collector, /add\(item, "(?:name|sourceQuote|value|original|jargon)"\)/);
  assert.doesNotMatch(collector, /documentContext/);
});

test("legacy image analysis cannot send raw image data to the API", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /else if \(input\.type === 'image'\) \{\s*throw new Error\('Image files must go through local text extraction and Privacy Shield review before analysis\.'\);/);
  assert.doesNotMatch(html, /else if \(apiKey && input\.type === 'image'\)\s*\{\s*result = await callGeminiImage/);
});

test("Read Aloud controls wrap safely on narrow phone screens and refresh the app cache", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const worker = fs.readFileSync(require("node:path").join(__dirname, "..", "sw.js"), "utf8");
  assert.match(html, /display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;margin-top:12px;/);
  assert.match(html, /flex:0 1 220px;min-width:0;padding:11px 14px;font-size:0\.9rem/);
  assert.match(worker, /const CACHE_NAME = 'easyenglish-v71'/);
});

test("read aloud offers free device voice selection, preview, and persistent speed controls", () => {
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('id="speech-voice-select"'));
  assert.ok(html.includes('id="speech-rate"'));
  assert.ok(html.includes('id="read-aloud-options-btn"'));
  assert.ok(html.includes('id="read-aloud-options"'));
  assert.ok(html.includes('id="read-aloud-voice-select"'));
  assert.ok(html.includes('id="read-aloud-rate"'));
  assert.equal((html.match(/min="0\.5" max="2" step="0\.05" value="1\.00"/g) || []).length, 2,
    "both speed sliders allow 0.5×–2.0× and default to 1.00×");
  assert.match(html, /const current = localStorage\.getItem\('ee-speech-rate-v3'\)/,
    "the current versioned speed preference takes precedence over legacy browser storage");
  assert.match(html, /previousValue !== 0\.5/,
    "a stale 0.5× value from the previous version is not treated as a saved choice");
  assert.match(html, /legacy !== 0\.8 && legacy !== 0\.5[\s\S]*?return 1;/,
    "old default values are not restored as saved preferences");
  assert.match(html, /flex:0 1 220px;min-width:0;padding:11px 14px;font-size:0\.9rem/,
    "Read Aloud uses a compact button width and padding");
  assert.match(html, /updateSpeechRateLabel\(speechRate\(\)\.toFixed\(2\)\)/,
    "both visible sliders and labels initialize from the current default or saved preference");
  assert.match(html, /const parsed = Number\(value\);[\s\S]*?Math\.min\(2, Math\.max\(0\.5, Number\.isFinite\(parsed\) \? parsed : 1\)\)/,
    "saved speed values use the same supported range");
  assert.ok(html.includes('function toggleReadAloudOptions()'));
  assert.match(html, /aria-controls="read-aloud-options"/);
  assert.match(html, /selects = \['speech-voice-select', 'read-aloud-voice-select'\]/);
  assert.ok(html.includes('onclick="previewReadAloudVoice()"'));
  assert.ok(html.includes("function voiceQualityScore(voice)"));
  assert.ok(html.includes("function populateSpeechVoicePicker()"));
  assert.ok(html.includes("function previewReadAloudVoice()"));
  assert.ok(html.includes("localStorage.setItem('ee-speech-rate-v3'"));
  assert.ok(html.includes("window.speechSynthesis.addEventListener?.('voiceschanged'"));
  assert.ok(html.includes("u.rate = speechRate();"));
  assert.ok(html.includes("Voice choices and quality are provided by your device."));
  assert.doesNotMatch(html, /speechSynthesis.*https?:\/\//);
});
