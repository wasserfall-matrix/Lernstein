"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const css = fs.readFileSync(require.resolve("../styles.css"), "utf8");
const gemstones = require("../data/gemstones.json");

class TestElement {
  constructor(tagName, className = "", text = "") {
    this.tagName = tagName;
    this.classNames = new Set(className.split(/\s+/).filter(Boolean));
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.text = text;
    this.disabled = false;
    this.classList = {
      add: (name) => this.classNames.add(name),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !this.classNames.has(name) : force;
        if (shouldAdd) this.classNames.add(name);
        else this.classNames.delete(name);
        return shouldAdd;
      },
    };
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  focus() {}

  click() {
    if (!this.disabled) this.listeners.get("click")?.();
  }

  matches(selector) {
    return selector === "button" && this.tagName === "button";
  }

  querySelectorAll(selector) {
    const matches = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (selector.startsWith(".") && child.classNames.has(selector.slice(1))) matches.push(child);
        else if (selector === "button" && child.matches(selector)) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    if (selector === ".flashcard-actions button") {
      return this.querySelector(".flashcard-actions")?.querySelectorAll("button") ?? [];
    }
    return matches;
  }

  querySelector(selector) {
    if (selector === ".flashcard-actions button") {
      return this.querySelector(".flashcard-actions")?.querySelectorAll("button")[0] ?? null;
    }
    return this.querySelectorAll(selector)[0] ?? null;
  }

  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
}

function functionSource(name, nextName) {
  const start = app.indexOf(`function ${name}(`);
  const end = app.indexOf(`\nfunction ${nextName}(`, start);
  assert.notEqual(start, -1, `missing ${name}`);
  assert.notEqual(end, -1, `missing ${nextName}`);
  return app.slice(start, end);
}

function createRenderer() {
  const labels = {
    de: {
      flashcardAnswerSide: "Antwort",
      flashcardRevealPrompt: "Karte antippen, um die Antwort aufzudecken",
      practiceAgain: "Noch üben",
      knewIt: "Wusste ich",
      missingSource: "Keine Angabe",
    },
    en: {
      flashcardAnswerSide: "Answer",
      flashcardRevealPrompt: "Activate the card to reveal the answer",
      practiceAgain: "Practice again",
      knewIt: "I knew it",
      missingSource: "Not available",
    },
  };
  const advances = [];
  const ratings = [];
  const answerArea = new TestElement("div", "answer-area");
  const context = {
    state: { mode: "flashcard", category: "names", property: "hardness", language: "de" },
    answerRevealed: false,
    hasAnswered: false,
    currentGem: null,
    ui: { answerArea, next: new TestElement("button") },
    document: { createElement: (tagName) => new TestElement(tagName) },
    createElement: (tagName, className, text) => new TestElement(tagName, className, text),
    getPropertyLabel: (property) => property,
    translationsFor: (key) => labels[context.state.language][key] || key,
    selectGemImage: () => null,
    trackImageLoading: () => {},
    playFeedbackSound: () => {},
    vibrateForOutcome: () => {},
    countRoundResult: () => {},
    recordResult: (_gem, correct) => ratings.push(correct),
    renderProgress: () => {},
    nextQuestion: () => advances.push(true),
    showFeedback: () => {},
    renderAnswerArea: () => {},
  };
  vm.createContext(context);
  vm.runInContext([
    functionSource("capitalizeName", "getPropertyLabel"),
    functionSource("usableHardness", "normalizeHardnessDisplay"),
    functionSource("normalizeHardnessDisplay", "getExpectedValue"),
    functionSource("getExpectedValue", "displayValue"),
    functionSource("displayValue", "expectedForCurrent"),
    functionSource("expectedForCurrent", "activeProgressKey"),
    "function getFlashcardAnswerLabel() {\n  if (state.category === \"names\") return translationsFor(\"flashcardAnswerSide\");\n  return getPropertyLabel(state.category === \"hardness\" ? \"hardness\" : state.property);\n}",
    functionSource("appendFlashcardRatingActions", "renderFlashcard"),
    functionSource("renderFlashcard", "rateFlashcard"),
    functionSource("rateFlashcard", "renderMatching"),
  ].join("\n\n"), context);
  return { context, advances, ratings, answerArea };
}

function cardCategories() {
  const propertyBlock = app.match(/const propertyOptions = \[([\s\S]*?)\n\];/)?.[1];
  assert.ok(propertyBlock, "property options should be declared");
  const properties = [...propertyBlock.matchAll(/\["([^"]+)",\s*"[^"]+"\]/g)].map((match) => match[1]);
  return ["names", "hardness", ...properties];
}

test("flashcard backs contain the localized source answer and are hidden only until reveal", () => {
  const { context, answerArea } = createRenderer();
  const categories = cardCategories();

  for (const language of ["de", "en"]) {
    context.state.language = language;
    context.state.mode = "flashcard";
    for (const category of categories) {
      context.state.category = category === "names" || category === "hardness" ? category : "properties";
      context.state.property = category === "names" || category === "hardness" ? "hardness" : category;
      const gem = gemstones.find((candidate) => context.getExpectedValue(candidate) !== null);
      if (!gem) {
        assert.equal(category, "formation", `${category} should be the only property without source-backed answers`);
        continue;
      }

      context.currentGem = gem;
      context.answerRevealed = false;
      context.hasAnswered = false;
      answerArea.replaceChildren();
      context.renderFlashcard();

      const card = answerArea.querySelector(".flashcard-flip");
      const back = card?.querySelector(".flashcard-back");
      assert.ok(back, `${language}/${category}: answer back should be inserted into the card`);
      const expected = context.displayValue(context.getExpectedValue(gem));
      assert.ok(back.textContent.includes(expected), `${language}/${category}: back should contain ${expected}`);
      assert.equal(back.getAttribute("aria-hidden"), "true", `${language}/${category}: back should start hidden`);

      card.click();
      assert.equal(back.getAttribute("aria-hidden"), "false", `${language}/${category}: reveal should expose the back`);
      assert.ok(back.textContent.includes(expected), `${language}/${category}: revealed back should retain the answer`);
      assert.equal(answerArea.querySelectorAll(".flashcard-actions button").length, 2);
    }
  }

  assert.match(css, /\.flashcard-front\[aria-hidden="true"\],\s*\.flashcard-back\[aria-hidden="true"\]\s*\{\s*visibility:\s*hidden/);
  assert.match(css, /\.flashcard-flip\.is-revealed\s*\{\s*transform:\s*rotateY\(180deg\);\s*animation:\s*flashcard-flip 640ms/);
  assert.match(css, /@keyframes flashcard-flip[\s\S]*?translateZ\(18px\)[\s\S]*?rotateY\(180deg\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.flashcard-flip\.is-revealed\s*\{[^}]*animation:\s*none/s);
});

test("both flashcard self-ratings advance the round with the selected result", () => {
  const { context, advances, ratings, answerArea } = createRenderer();
  context.state.mode = "flashcard";
  context.state.category = "names";
  context.state.language = "de";
  context.currentGem = gemstones.find((gem) => gem.name.de);
  context.answerRevealed = false;
  context.hasAnswered = false;
  answerArea.replaceChildren();
  context.renderFlashcard();

  const card = answerArea.querySelector(".flashcard-flip");
  card.click();
  const actions = answerArea.querySelectorAll(".flashcard-actions button");
  assert.equal(actions.length, 2);
  actions[0].click();
  assert.deepEqual(ratings, [false]);
  assert.equal(advances.length, 1);

  context.hasAnswered = false;
  context.answerRevealed = false;
  answerArea.replaceChildren();
  context.renderFlashcard();
  answerArea.querySelector(".flashcard-flip").click();
  answerArea.querySelectorAll(".flashcard-actions button")[1].click();
  assert.deepEqual(ratings, [false, true]);
  assert.equal(advances.length, 2);
});
