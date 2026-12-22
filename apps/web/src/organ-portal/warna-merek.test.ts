import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Tailwind drops a colour class it does not know without a word. The Setujui button of the
 * decision dialog asked for `bg-brand`, which no theme defines, so it was white text on a white
 * dialog: present, clickable and invisible. No rendering test sees that, so the names are checked.
 */
const src = join(import.meta.dirname, "..");
const defined = new Set([...readFileSync(join(src, "styles.css"), "utf8").matchAll(/--color-(brand[a-z-]*)\s*:/g)].map((match) => match[1]));

describe("brand colour classes", () => {
  it("every brand colour a component asks for exists in the theme", () => {
    const unknown = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
      .flatMap((file) =>
        [...readFileSync(join(src, file), "utf8").matchAll(/(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide)-(brand(?:-[a-z]+)*)(?![\w-])/g)]
          .filter((match) => !defined.has(match[1]))
          .map((match) => `${file}: ${match[0]}`),
      );
    expect(defined.size).toBeGreaterThan(0);
    expect(unknown).toEqual([]);
  });
});
