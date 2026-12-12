import assert from "node:assert/strict";
import test from "node:test";

const buildSopOutline = await import("../src/lib/sop-outline.mjs").then((module) => module.buildSopOutline);

test("SOP outline numbers headings and nested subheadings with jump targets", () => {
  const outline = buildSopOutline([
    { kind: "title", text: "Audio SOP" },
    { kind: "heading", text: "Audio" },
    { kind: "subheading", text: "Microphones" },
    { kind: "body", text: "Instructions" },
    { kind: "subheading", text: "Mixer" },
    { kind: "heading", text: "Video" },
    { kind: "subheading", text: "Switcher" },
  ]);

  assert.deepEqual(outline, [
    { id: "sop-section-1", number: "1", title: "Audio", level: 1 },
    { id: "sop-section-2", number: "1.1", title: "Microphones", level: 2 },
    { id: "sop-section-4", number: "1.2", title: "Mixer", level: 2 },
    { id: "sop-section-5", number: "2", title: "Video", level: 1 },
    { id: "sop-section-6", number: "2.1", title: "Switcher", level: 2 },
  ]);
});
