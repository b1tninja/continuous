import { expect, test } from "vitest";

import { applyWebSpotlight } from "./userWebSettings";

test("off writes web.spotlight: false and keeps the other web keys", () => {
  const next = applyWebSpotlight(
    { name: "t", version: "1", web: { robots: "respect" } } as any,
    false,
  );
  expect((next as any).web).toEqual({ robots: "respect", spotlight: false });
});

test("on removes the key, and the web section with it when empty", () => {
  const next = applyWebSpotlight(
    { name: "t", version: "1", web: { spotlight: false } } as any,
    true,
  );
  expect(next).toEqual({ name: "t", version: "1" });
});
