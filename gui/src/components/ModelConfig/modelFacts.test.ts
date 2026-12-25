import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import { modelFacts } from "./modelFacts";

const tablePrice = (more: Partial<ModelDescription>) =>
  modelFacts(
    {
      title: "Daybreak",
      provider: "bedrock",
      model: "openai.gpt-daybreak-blue-5.6-sol",
      ...more,
    } as ModelDescription,
    {},
  ).facts.tablePrice;

describe("the table price of a loaded Bedrock model", () => {
  it("is that of the ID its requests will send", () => {
    expect(tablePrice({})).toEqual({ input: 4.4, output: 22 });
    expect(tablePrice({ crossRegionInference: "global" })).toEqual({
      input: 4,
      output: 20,
    });
  });
});
