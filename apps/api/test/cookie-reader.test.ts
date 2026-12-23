import { describe, expect, it } from "vitest";

import { readCookie, readCookieAll } from "../src/modules/hub-auth/service.js";

describe("reading a cookie header", () => {
  it("ignores spaces and tabs around a pair", () => {
    expect(readCookie("a=1; \t name=x\t;b=2", "name")).toBe("x");
    expect(readCookieAll("name=x; \tname=y", "name")).toEqual(["x", "y"]);
  });

  it("does not take a name with any other character for the same name", () => {
    for (const other of ["\u00a0", "\u000b", "\ufeff"]) {
      expect(readCookie(`a=1; ${other}name=x`, "name")).toBeNull();
      expect(readCookieAll(`${other}name=x; name=y`, "name")).toEqual(["y"]);
    }
  });

  it("stays fast on a long run of spaces", () => {
    const header = `a${" ".repeat(15_000)}b=1; name=x`;
    const start = performance.now();
    for (let i = 0; i < 20; i += 1) expect(readCookie(header, "name")).toBe("x");
    expect(performance.now() - start).toBeLessThan(200);
  });
});
