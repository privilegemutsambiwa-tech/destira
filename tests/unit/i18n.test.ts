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

// Screens added after the first pass keep their own dictionaries
// (shared/i18n/areas): each is complete in Shona and Ndebele.
import { readFileSync } from "node:fs";
import { AREAS, EN_ALL, questionOption, questionText } from "../../shared/i18n";
import { ONB_SOURCE } from "../../shared/i18n/areas/onboarding";
import { LANDING_QUIZ, quizFor, twinNote } from "../../client/src/lib/landing-quiz";

describe("area dictionaries", () => {
  it("never reuse a key another dictionary already has", () => {
    const seen = new Map<string, string>(Object.keys(en).map((k) => [k, "base"]));
    for (const [area, d] of Object.entries(AREAS)) {
      for (const k of Object.keys(d.en)) {
        expect(seen.get(k), `${area} redefines ${k}`).toBeUndefined();
        seen.set(k, area);
      }
    }
  });

  for (const [area, d] of Object.entries(AREAS)) {
    for (const lang of ["sn", "nd"] as const) {
      it(`${area}/${lang}: every line there, same placeholders, no extras`, () => {
        const tr = d[lang] as Record<string, string>;
        const src = d.en as Record<string, string>;
        expect(Object.keys(tr).sort()).toEqual(Object.keys(src).sort());
        for (const k of Object.keys(src)) {
          expect(tr[k].trim().length, `${area}.${lang}.${k} blank`).toBeGreaterThan(0);
          expect(holes(tr[k]), `${area}.${lang}.${k} placeholders`).toEqual(holes(src[k]));
        }
      });
    }
  }

  it("nothing left untranslated across all screens beyond the known few", () => {
    expect(missingKeys("sn").length).toBeLessThanOrEqual(5);
    expect(missingKeys("nd").length).toBeLessThanOrEqual(5);
    expect(Object.keys(EN_ALL).length).toBeGreaterThan(Object.keys(en).length);
  });
});

describe("twin questions", () => {
  it("match the seeded questions word for word", () => {
    const seed = readFileSync("server/seed-questions.ts", "utf8").split("\n");
    for (const [n, q] of Object.entries(ONB_SOURCE)) {
      const line = seed.find((l) => l.includes(`orderIndex: ${n}, isOnboardingQuestion: true`));
      expect(line, `seed question ${n}`).toBeTruthy();
      expect(line).toContain(JSON.stringify(q.text));
      const opts = JSON.parse(line!.match(/options: (\[[^\]]*\])/)![1]);
      expect(opts, `options of ${n}`).toEqual([...q.options]);
    }
    expect(seed.filter((l) => /orderIndex: \d+, isOnboardingQuestion: true/.test(l)).length).toBe(Object.keys(ONB_SOURCE).length);
  });

  it("show in the member's language, and in English once reworded", () => {
    expect(questionText("sn", 71, ONB_SOURCE[71].text)).toBe("Mutauro wako werudo ndeupi?");
    expect(questionText("en", 71, ONB_SOURCE[71].text)).toBe(ONB_SOURCE[71].text);
    expect(questionText("nd", 71, "Something reworded?")).toBe("Something reworded?");
    expect(questionOption("nd", 53, "Loyal")).toBe("Uthembekile");
    expect(questionOption("sn", 53, "Not an option")).toBe("Not an option");
  });
});

describe("homepage quiz", () => {
  const answers = { 31: LANDING_QUIZ[0].options[0].value, 17: LANDING_QUIZ[1].options[1].value, 43: LANDING_QUIZ[2].options[0].value };

  it("reads the same in English as before", () => {
    expect(twinNote(answers)).toEqual({
      about: "Someone who spends weekends outdoors and on the move, wants real conversation with the phones down, and says what's on their mind straight away.",
      looksFor: "someone who won't take directness personally",
    });
    expect(twinNote({ 31: LANDING_QUIZ[0].options[1].value }).about).toBe("Someone who protects slow, unbothered weekends at home.");
    expect(quizFor().map((q) => q.prompt)).toEqual(LANDING_QUIZ.map((q) => q.prompt));
    expect(quizFor().flatMap((q) => q.options.map((o) => o.label))).toEqual(LANDING_QUIZ.flatMap((q) => q.options.map((o) => o.label)));
  });

  it("keeps the saved answers in English whatever the language", () => {
    const sn = quizFor((k, v) => translate("sn", k, v));
    expect(sn.map((q) => q.options.map((o) => o.value))).toEqual(LANDING_QUIZ.map((q) => q.options.map((o) => o.value)));
    expect(sn[0].prompt).toBe("Vhiki yako yaunoda?");
    expect(twinNote(answers, (k, v) => translate("nd", k, v)).about.startsWith("Umuntu ")).toBe(true);
  });
});
