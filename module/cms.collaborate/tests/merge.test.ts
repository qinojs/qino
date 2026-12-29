import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

// @ts-ignore browser module without types
import { balanced, diff, merge, moved } from "../pub/merge.js";

const merged = (base: string, mine: string, theirs: string) => merge(base, mine, theirs).value;

test("cms.collaborate: edits at different places both survive", () => {
  const base = "<p>One two three.</p><p>Four five.</p>";
  assertEquals(merge(base, "<p>One 2 three.</p><p>Four five.</p>", "<p>One two three.</p><p>Four <b>five</b>.</p>"),
    { value: "<p>One 2 three.</p><p>Four <b>five</b>.</p>", conflict: false });
  assertEquals(merged("a b c", "a c", "a b c d"), "a c d");
  assertEquals(merged("a b c", "a b c", "a c"), "a c");
  assertEquals(merged("a b c", "a x c", "a x c"), "a x c");
});

test("cms.collaborate: additions at one place are both kept", () => {
  assertEquals(merge("", "mine", "theirs "), { value: "theirs mine", conflict: false });
  // the same addition is one, wherever the diff would put it and however far the other got with it
  assertEquals(merged("one two", "zero one new two", "one new two"), "zero one new two");
  assertEquals(merged("one two", "one new and two", "one new two"), "one new and two");
});

test("cms.collaborate: the same word changed twice keeps mine and says so", () => {
  assertEquals(merge("a word here", "a mine here", "a theirs here."), { value: "a mine here.", conflict: true });
});

test("cms.collaborate: a merge never leaves broken html", () => {
  for (const [mine, theirs] of [["<b>one two</b> three", "one <i>two three</i>"], ["<p>one two</p><p>three</p>", "<h2>one two three</h2>"]]) {
    assertEquals(balanced(merged("one two three", mine, theirs)), true);
  }
  assertEquals([balanced("a<br>b<img src=x>"), balanced("<b><i></b></i>"), balanced("<b>")], [true, false, false]);
});

test("cms.collaborate: random edits of separate halves always merge cleanly", () => {
  const words = ["<b>x</b>", "tea", "milk", " ", "&amp;", ".", "ä"];
  let seed = 7;
  const random = (n: number) => (seed = seed * 16807 % 2147483647) % n;
  const text = (n: number) => Array.from({ length: n }, () => words[random(words.length)]).join("");
  for (let i = 0; i < 300; i++) {
    const [left, right, left2, right2] = [text(random(6)), text(random(6)), text(random(6)), text(random(6))];
    assertEquals(merge(left + "|MIDDLE|" + right, left2 + "|MIDDLE|" + right, left + "|MIDDLE|" + right2),
      { value: left2 + "|MIDDLE|" + right2, conflict: false });
  }
});

test("cms.collaborate: the caret stays at its letters", () => {
  const caret = (a: string, b: string, offset: number) => moved(offset, diff([...a], [...b]));
  assertEquals(caret("one two", "zero one two", 4), 9);
  assertEquals(caret("one two", "one two three", 7), 7);
  assertEquals(caret("one two", "two", 2), 0);
  assertEquals(caret("one two", "one", 7), 3);
});
