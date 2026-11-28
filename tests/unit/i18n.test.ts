// Language dictionaries (Part N, shared/i18n): every Shona and Ndebele line
// answers an English one, keeps its {placeholders}, and anything missing
// falls back to English rather than showing a blank or a key.
import { describe, expect, it } from "vitest";
import { en } from "../../shared/i18n/en";
import { sn } from "../../shared/i18n/sn";
import { nd } from "../../shared/i18n/nd";
import { asLang, missingKeys, optionLabel, translate } from "../../shared/i18n";
import { GENDER_OPTIONS, SEEKING_OPTIONS, DATING_INTENT_OPTIONS } from "../../shared/essentials";
import { LOOKING_FOR_OPTIONS } from "../../shared/friends";
import { FAITH_OPTIONS, MARRIAGE_OPTIONS, WANTS_CHILDREN_OPTIONS } from "../../shared/profile-details";

const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("dictionaries", () => {
  for (const [name, dict] of [["sn", sn], ["nd", nd]] as const) {
    it(`${name}: only known keys, same placeholders, no blanks`, () => {
      for (const [k, v] of Object.entries(dict)) {
        expect(k in en, `${name} has a key English hasn't: ${k}`).toBe(true);
        expect(v!.trim().length, `${name}.${k} is blank`).toBeGreaterThan(0);
        expect(holes(v!), `${name}.${k} placeholders`).toEqual(holes((en as Record<string, string>)[k]));
      }
    });
  }

  it("covers almost everything on the first screens", () => {
    // Church names left in English are fine; anything more is a gap.
    expect(missingKeys("sn").length).toBeLessThanOrEqual(5);
    expect(missingKeys("nd").length).toBeLessThanOrEqual(5);
  });

  it("has a label for every option the first screens show", () => {
    const groups = [
      ["gender", GENDER_OPTIONS], ["seeking", SEEKING_OPTIONS], ["intent", DATING_INTENT_OPTIONS],
      ["mode", LOOKING_FOR_OPTIONS], ["faith", FAITH_OPTIONS], ["children", WANTS_CHILDREN_OPTIONS], ["marriage", MARRIAGE_OPTIONS],
    ] as const;
    for (const [g, opts] of groups) {
      for (const o of opts as readonly { value: string; label: string }[]) {
        expect((en as Record<string, string>)[`opt.${g}.${o.value}`], `opt.${g}.${o.value}`).toBe(o.label);
      }
    }
  });
});

describe("translate", () => {
  it("fills placeholders and falls back to English", () => {
    expect(translate("en", "push.match.body", { name: "Rudo" })).toBe("You and Rudo matched.");
    expect(translate("sn", "push.match.body", { name: "Rudo" })).toBe("Iwe naRudo mawirirana.");
    expect(translate("nd", "push.tonight.many", { n: 3 })).toContain("3");
    // Methodist has no Shona line: English, not a key.
    expect(optionLabel("sn", "faith", "methodist", "Methodist")).toBe("Methodist");
    expect(optionLabel("sn", "gender", "woman", "Woman")).toBe("Mukadzi");
    expect(optionLabel("nd", "nope", "x", "Fallback")).toBe("Fallback");
  });

  it("only knows three languages", () => {
    expect(asLang("sn")).toBe("sn");
    expect(asLang("nd")).toBe("nd");
    expect(asLang("fr")).toBe("en");
    expect(asLang(null)).toBe("en");
  });
});
