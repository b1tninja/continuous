import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY_LEVELS,
  levelRank,
  levelsOfArea,
  normalizeLevels,
  normalizePolicy,
  parsePolicyLevel,
  parseWebLevel,
  POLICY_AREAS,
  POLICY_LEVELS,
  POLICY_PRESETS,
  questionDecider,
  questionsAutoAnswer,
  questionsNeverAsk,
  type PolicyLevel,
  type PolicySettings,
} from "./policy";

/**
 * Delegate is the Questions level where the agent makes every decision for you.
 * That is decision making, not review, so it is not Automatic: Automatic is the
 * reviewer, on every area, and is a different decider rather than a looser one.
 */
const settings = (
  questions: PolicyLevel,
  youDecide?: ("irreversible" | "detail")[],
): PolicySettings => ({
  levels: { ...DEFAULT_POLICY_LEVELS, questions },
  ...(youDecide ? { questions: { youDecide } } : {}),
});

describe("which areas offer which levels", () => {
  it("Questions offers Delegate and no other area does", () => {
    expect(levelsOfArea("questions")).toContain("delegate");
    for (const area of POLICY_AREAS.filter((a) => a !== "questions")) {
      expect(levelsOfArea(area), area).not.toContain("delegate");
    }
  });

  it("every area offers the four shared levels, in the list's order", () => {
    for (const area of POLICY_AREAS) {
      const shared = levelsOfArea(area).filter(
        (l) => l !== "delegate" && l !== "idgaf",
      );
      expect(shared, area).toEqual([
        "manual",
        "cautious",
        "permissive",
        "automatic",
      ]);
    }
  });

  it("Delegate is last, after Automatic: it is not a step along the review road", () => {
    expect(POLICY_LEVELS[POLICY_LEVELS.length - 1]).toBe("delegate");
    expect(POLICY_LEVELS.indexOf("automatic")).toBeLessThan(
      POLICY_LEVELS.indexOf("delegate"),
    );
  });
});

describe("rank: Automatic does not loosen Permissive, Delegate does", () => {
  it("Permissive and Automatic rank the same, so neither raises the other", () => {
    expect(levelRank("permissive")).toBe(levelRank("automatic"));
  });

  it("Delegate ranks above both, because fewer questions reach you", () => {
    expect(levelRank("delegate")).toBeGreaterThan(levelRank("permissive"));
    expect(levelRank("delegate")).toBeGreaterThan(levelRank("automatic"));
  });

  it("a retired spelling ranks as the level it is read as", () => {
    expect(levelRank("yolo")).toBe(levelRank("idgaf"));
    expect(levelRank("idgaf")).toBeGreaterThan(levelRank("permissive"));
  });

  it("text that is not a level ranks -1", () => {
    expect(levelRank("nope")).toBe(-1);
    expect(levelRank(undefined)).toBe(-1);
    expect(levelRank("")).toBe(-1);
    // not an own property: no accident of the prototype chain
    expect(levelRank("constructor")).toBe(-1);
    expect(levelRank("toString")).toBe(-1);
  });
});

describe("who answers a question", () => {
  it("Delegate: the agent decides every type, whatever the lists say", () => {
    const own = settings("delegate", ["irreversible", "detail"]);
    for (const type of [
      "scope",
      "irreversible",
      "security",
      "cost",
      "detail",
      undefined,
      "made up",
    ]) {
      expect(questionDecider(own, type), String(type)).toBe("agent");
    }
  });

  it("Automatic is review and no question reviewer exists: it works as Permissive", () => {
    const own = settings("automatic", ["irreversible"]);
    expect(questionDecider(own, "irreversible")).toBe("person");
    expect(questionDecider(own, "detail")).toBe("agent");
    // not delegation: a type on your own list still reaches you
    expect(questionDecider(own, "irreversible")).not.toBe("agent");
  });

  it("only Delegate never asks", () => {
    for (const level of POLICY_LEVELS) {
      expect(questionsNeverAsk(level), level).toBe(level === "delegate");
    }
    expect(questionsNeverAsk(undefined)).toBe(false);
  });

  it("a loop may answer for the agent at Permissive, Automatic and Delegate only", () => {
    for (const level of POLICY_LEVELS) {
      expect(questionsAutoAnswer(level), level).toBe(
        level === "permissive" || level === "automatic" || level === "delegate",
      );
    }
  });
});

describe("the top level", () => {
  it("reads as IDGAF on a tool area", () => {
    for (const word of ["idgaf", "IDGAF", " yolo ", "Yolo"]) {
      expect(parsePolicyLevel(word), word).toBe("idgaf");
    }
  });

  it("reads as Delegate on Questions, which is what it meant there", () => {
    for (const word of ["idgaf", "yolo", "IDGAF"]) {
      const { policy, problems } = normalizePolicy({
        levels: { questions: word },
      });
      expect(problems, word).toEqual([
        'levels.questions: "idgaf" is not a Questions level, so it is read as Delegate.',
      ]);
      expect(policy.levels.questions, word).toBe("delegate");
    }
  });

  it("is kept where a level guards calls, Permissive on Plan edits", () => {
    const { policy, problems } = normalizePolicy({
      levels: {
        context: "idgaf",
        tools: "yolo",
        edits: "IDGAF",
        plan: "idgaf",
      },
    });
    // Only Plan edits is read differently; `tools: idgaf` says nothing
    expect(problems).toEqual([
      'levels.plan: "idgaf" is not a Plan edits level, so it is read as Permissive.',
    ]);
    expect(policy.levels).toMatchObject({
      context: "idgaf",
      tools: "idgaf",
      edits: "idgaf",
      plan: "permissive",
    });
  });
});

describe("Delegate is valid on Questions only", () => {
  it("is refused on another area, with the reason, and the default applies", () => {
    for (const area of ["context", "tools", "edits", "plan"] as const) {
      const { policy, problems } = normalizePolicy({
        levels: { [area]: "delegate" },
      });
      expect(problems, area).toEqual([
        `${area}: "delegate" is a Questions level only`,
      ]);
      expect(policy.levels[area], area).toBe(DEFAULT_POLICY_LEVELS[area]);
    }
  });

  it("is read on Questions", () => {
    const { policy, problems } = normalizePolicy({
      levels: { questions: "delegate" },
    });
    expect(problems).toEqual([]);
    expect(policy.levels.questions).toBe("delegate");
  });

  it("is not a Web level, which follows the other areas' levels", () => {
    expect(parseWebLevel("delegate")).toBeUndefined();
    expect(parseWebLevel("automatic")).toBe("automatic");
    expect(parseWebLevel("off")).toBe("off");
  });

  it("an unknown word is still a problem, not Delegate", () => {
    const { problems } = normalizePolicy({
      levels: { questions: "everything" },
    });
    expect(problems).toHaveLength(1);
  });
});

describe("the IDGAF preset leaves Questions alone", () => {
  it("sets Questions to the default, not Delegate and not Automatic", () => {
    expect(POLICY_PRESETS.idgaf.levels.questions).toBe(
      DEFAULT_POLICY_LEVELS.questions,
    );
    expect(POLICY_PRESETS.idgaf.levels.questions).not.toBe("delegate");
    expect(POLICY_PRESETS.idgaf.levels.questions).not.toBe("automatic");
  });

  it("sets IDGAF where a level guards calls", () => {
    const { questions: _q, ...rest } = POLICY_PRESETS.idgaf.levels;
    expect(Object.values(rest)).toEqual([
      "idgaf",
      "idgaf",
      "idgaf",
      "permissive",
    ]);
  });
});

describe("normalizeLevels: levels from saved or typed text", () => {
  it("keeps every level an area has, in any case", () => {
    const { levels, problems } = normalizeLevels({
      context: "Manual",
      tools: " CAUTIOUS ",
      edits: "permissive",
      plan: "automatic",
      questions: "delegate",
    });
    expect(levels).toEqual({
      context: "manual",
      tools: "cautious",
      edits: "permissive",
      plan: "automatic",
      questions: "delegate",
    });
    expect(problems).toEqual([]);
  });

  it("reads idgaf and yolo per area", () => {
    for (const word of ["idgaf", "IDGAF", "yolo", " Yolo "]) {
      const { levels, problems } = normalizeLevels({
        context: word,
        tools: word,
        edits: word,
        plan: word,
        questions: word,
      });
      expect(levels.context, word).toBe("idgaf");
      expect(levels.tools, word).toBe("idgaf");
      expect(levels.edits, word).toBe("idgaf");
      expect(levels.plan, word).toBe("permissive");
      expect(levels.questions, word).toBe("delegate");
      expect(problems, word).toHaveLength(2);
    }
  });

  it("says so when Plan edits or Questions is given IDGAF, and only then", () => {
    const plan = normalizeLevels({ plan: "idgaf" });
    expect(plan.levels.plan).toBe("permissive");
    expect(plan.problems).toEqual([
      'levels.plan: "idgaf" is not a Plan edits level, so it is read as Permissive.',
    ]);
    const questions = normalizeLevels({ questions: "idgaf" });
    expect(questions.levels.questions).toBe("delegate");
    expect(questions.problems).toEqual([
      'levels.questions: "idgaf" is not a Questions level, so it is read as Delegate.',
    ]);
    // A tool area keeps IDGAF and says nothing; a clean set says nothing
    expect(normalizeLevels({ tools: "idgaf" }).problems).toEqual([]);
    expect(
      normalizeLevels({ plan: "permissive", questions: "delegate" }).problems,
    ).toEqual([]);
  });

  it("refuses Delegate on any area but Questions, and says which", () => {
    const { levels, problems } = normalizeLevels({
      tools: "delegate",
      plan: "delegate",
      questions: "delegate",
    });
    expect(levels.tools).toBe(DEFAULT_POLICY_LEVELS.tools);
    expect(levels.plan).toBe(DEFAULT_POLICY_LEVELS.plan);
    expect(levels.questions).toBe("delegate");
    expect(problems).toEqual([
      'tools: "delegate" is a Questions level only',
      'plan: "delegate" is a Questions level only',
    ]);
  });

  it("falls back to the area's default for a value it cannot read, and reports it", () => {
    for (const bad of ["sometimes", "", 5, null, {}, ["manual"], true]) {
      const { levels, problems } = normalizeLevels({ edits: bad });
      expect(levels.edits, String(bad)).toBe(DEFAULT_POLICY_LEVELS.edits);
      expect(problems, String(bad)).toHaveLength(1);
    }
  });

  it("takes nothing from the prototype", () => {
    for (const word of ["constructor", "__proto__", "toString"]) {
      const { levels, problems } = normalizeLevels({ tools: word });
      expect(levels.tools, word).toBe(DEFAULT_POLICY_LEVELS.tools);
      expect(problems, word).toHaveLength(1);
    }
  });

  it("leaves an area it was not given at its default, silently", () => {
    for (const raw of [undefined, null, {}, "text", 3, []]) {
      const { levels, problems } = normalizeLevels(raw);
      expect(levels, JSON.stringify(raw)).toEqual(DEFAULT_POLICY_LEVELS);
      expect(problems).toEqual([]);
    }
  });

  it("ignores a key that is not an area", () => {
    const { levels, problems } = normalizeLevels({
      colour: "manual",
      tools: "manual",
    });
    expect(levels.tools).toBe("manual");
    expect(levels).not.toHaveProperty("colour");
    expect(problems).toEqual([]);
  });

  it("reads Web, and falls back to following Tool use when it cannot", () => {
    expect(normalizeLevels({ web: "listed" }).levels.web).toBe("listed");
    expect(normalizeLevels({ web: "off" }).levels.web).toBe("off");
    expect(normalizeLevels({ web: "idgaf" }).levels.web).toBe("idgaf");
    const bad = normalizeLevels({ web: "nonsense" });
    expect(bad.levels.web).toBeUndefined();
    expect(bad.problems).toHaveLength(1);
    expect(normalizeLevels({}).levels.web).toBeUndefined();
  });

  it("does not change what it was given, and does not share the defaults", () => {
    const given = { tools: "idgaf", questions: "idgaf" };
    const copy = { ...given };
    const a = normalizeLevels(given).levels;
    expect(given).toEqual(copy);
    a.tools = "manual";
    expect(normalizeLevels({}).levels.tools).toBe(DEFAULT_POLICY_LEVELS.tools);
    expect(DEFAULT_POLICY_LEVELS.tools).not.toBe("manual");
  });

  it("agrees with normalizePolicy, which now uses it", () => {
    const raw = {
      tools: "yolo",
      questions: "idgaf",
      plan: "delegate",
      web: "x",
    };
    expect(normalizePolicy({ levels: raw }).policy.levels).toEqual(
      normalizeLevels(raw).levels,
    );
    expect(normalizePolicy({ levels: raw }).problems).toEqual(
      normalizeLevels(raw).problems,
    );
  });
});
