"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const normalizeStart = app.indexOf("function normalizeAnswer(");
const normalizeEnd = app.indexOf("\nfunction capitalizeName(", normalizeStart);
const answerStart = app.indexOf("function numericAnswerMatches(");
const answerEnd = app.indexOf("\nfunction markDailyPractice(", answerStart);
assert.notEqual(normalizeStart, -1);
assert.notEqual(normalizeEnd, -1);
assert.notEqual(answerStart, -1);
assert.notEqual(answerEnd, -1);

function matcher(category = "hardness", property = "hardness") {
  const context = vm.createContext({ state: { category, property }, currentGem: null });
  vm.runInContext(
    `${app.slice(normalizeStart, normalizeEnd)}\n${app.slice(answerStart, answerEnd)}`,
    context,
  );
  return context.answersMatch;
}

test("range answers include both endpoints and values between them", () => {
  const answersMatch = matcher();
  const expected = "5.5 bis zu 6.5";

  assert.equal(answersMatch("5.5", expected), true);
  assert.equal(answersMatch("6.5", expected), true);
  assert.equal(answersMatch("6", expected), true);
});

test("range answers accept decimal commas and English source notation", () => {
  const answersMatch = matcher();

  assert.equal(answersMatch("5,75", "5.5 to 6.5"), true);
  assert.equal(answersMatch("6,5", "5.5 bis zu 6.5"), true);
});

test("range answers reject values outside the range and invalid input", () => {
  const answersMatch = matcher();
  const expected = "5.5 bis zu 6.5";

  assert.equal(answersMatch("5.49", expected), false);
  assert.equal(answersMatch("6.51", expected), false);
  assert.equal(answersMatch("not a number", expected), false);
  assert.equal(answersMatch("6..2", expected), false);
});

test("non-range numerical and non-numerical answers keep exact matching", () => {
  const hardnessMatch = matcher();
  const propertyMatch = matcher("properties", "crystal_system");

  assert.equal(hardnessMatch("5,5", "5.5"), true);
  assert.equal(hardnessMatch("5.6", "5.5"), false);
  assert.equal(propertyMatch("hexagonal", "hexagonal"), true);
  assert.equal(propertyMatch("hexagonal extra", "hexagonal"), false);
});
