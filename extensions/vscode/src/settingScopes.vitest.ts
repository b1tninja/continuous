import { describe, expect, it } from "vitest";

const properties =
  require("../package.json").contributes.configuration.properties;

describe("VS Code setting scopes", () => {
  it.each([
    "continuous.accountsFromVSCode",
    "continuous.shareMcpServersWithVSCode",
    "continuous.shareModelsWithVSCode",
    "continuous.enableConsole",
  ])("%s cannot be set by a workspace", (key) => {
    expect(["application", "machine"]).toContain(properties[key]?.scope);
  });

  it("has no sync period setting, because nothing syncs on a timer", () => {
    expect(properties["continuous.remoteConfigSyncPeriod"]).toBeUndefined();
  });

  it("says the telemetry setting does nothing", () => {
    expect(
      properties["continuous.telemetryEnabled"].deprecationMessage,
    ).toBeTruthy();
  });
});
