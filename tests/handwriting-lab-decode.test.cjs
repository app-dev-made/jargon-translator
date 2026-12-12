const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "handwriting-lab-decode.js"), "utf8")
  .replace("export function beamDecode", "function beamDecode") +
  "\nglobalThis.beamDecode = beamDecode;\n";
const sandbox = {};
vm.runInNewContext(source, sandbox);
const { beamDecode } = sandbox;

function framesFor(text, repeats = 2) {
  const labels = [];
  for (const ch of text) {
    const label = ch.charCodeAt(0) - 31;
    if (labels.length) labels.push(0);
    for (let i = 0; i < repeats; i++) labels.push(label);
  }
  const classes = 96;
  const data = new Float32Array(labels.length * classes).fill(-20);
  labels.forEach((label, frame) => {
    data[frame * classes + label] = 0;
  });
  return { data, frames: labels.length, classes };
}

test("CTC beam decoder collapses repeated frames and preserves spaces", () => {
  const sample = framesFor("Bob Lee");
  assert.equal(beamDecode(sample.data, sample.frames, sample.classes), "Bob Lee");
});

test("CTC beam decoder requires a blank between identical letters", () => {
  const sample = framesFor("letter");
  assert.equal(beamDecode(sample.data, sample.frames, sample.classes), "letter");
});

test("decoder does not replace unusual names with dictionary words", () => {
  const sample = framesFor("Qzx");
  assert.equal(beamDecode(sample.data, sample.frames, sample.classes), "Qzx");
});

test("decoder rejects malformed model output", () => {
  assert.throws(() => beamDecode(new Float32Array(2), 3, 96), /Invalid handwriting model output/);
});

test("decoder rejects unsafe beam widths", () => {
  const sample = framesFor("OK");
  assert.throws(() => beamDecode(sample.data, sample.frames, sample.classes, 100), /Invalid handwriting decoder configuration/);
});
