import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatHours } from "./utils";

describe("formatHours", () => {
  it("formats hour values with h suffix and up to 2 decimals", () => {
    assert.equal(formatHours(5), "5h");
    assert.equal(formatHours(8), "8h");
    assert.equal(formatHours(7.5), "7,5h");
    assert.equal(formatHours("192.25"), "192,25h");
  });

  it("formats minute values divided by 60 with 1 decimal and h suffix", () => {
    assert.equal(formatHours(480, { unit: "minutes" }), "8,0h");
    assert.equal(formatHours(450, { unit: "minutes" }), "7,5h");
    assert.equal(formatHours(0, { unit: "minutes" }), "0,0h");
  });

  it("handles null, undefined, and non-finite inputs safely", () => {
    assert.equal(formatHours(null), "0h");
    assert.equal(formatHours(undefined), "0h");
    assert.equal(formatHours(Number.NaN), "0h");
    assert.equal(formatHours(undefined, { unit: "minutes" }), "0,0h");
  });
});
