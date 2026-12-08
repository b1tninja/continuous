import { describe, expect, it } from "vitest";

import {
  isUnavailableError,
  ModelAvailability,
  ModelAvailabilityEvent,
  RETRY_DELAYS_MS,
} from "./modelAvailability";

const target = {
  providerName: "openai",
  apiBase: "http://127.0.0.1:8083/v1",
  model: "m",
};

const refused = () =>
  Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8083"), {
    code: "ECONNREFUSED",
  });

function setup() {
  const clock = { now: 0 };
  const availability = new ModelAvailability(() => clock.now);
  const events: ModelAvailabilityEvent[] = [];
  availability.subscribe((e) => events.push(e));
  return { clock, availability, events };
}

describe("isUnavailableError", () => {
  it("counts a refused connection and a server that has no model to give", () => {
    expect(isUnavailableError(refused())).toBe(true);
    expect(isUnavailableError(new Error("HTTP 404 Not Found from x"))).toBe(
      true,
    );
    expect(isUnavailableError({ status: 503 })).toBe(true);
  });

  it("does not count a bad request or a cancelled one", () => {
    expect(isUnavailableError(new Error("HTTP 400 Bad Request from x"))).toBe(
      false,
    );
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(isUnavailableError(abort)).toBe(false);
  });
});

describe("ModelAvailability", () => {
  it("pauses longer after each failure, up to the last delay", () => {
    const { clock, availability, events } = setup();
    for (const delay of [...RETRY_DELAYS_MS, RETRY_DELAYS_MS.at(-1)!]) {
      availability.failed(target, refused());
      clock.now += delay - 1;
      expect(availability.isPaused(target)).toBe(true);
      clock.now += 1;
      expect(availability.isPaused(target)).toBe(false);
    }
    expect(events.filter((e) => e.first)).toHaveLength(1);
  });

  it("ignores failures that arrive during a pause", () => {
    const { clock, availability, events } = setup();
    availability.failed(target, refused());
    availability.failed(target, refused());
    clock.now = RETRY_DELAYS_MS[0];
    expect(availability.isPaused(target)).toBe(false);
    expect(events).toHaveLength(1);
  });

  it("starts over once the model answers", () => {
    const { availability, events } = setup();
    availability.failed(target, refused());
    availability.succeeded(target);
    expect(availability.isUnavailable(target)).toBe(false);
    availability.failed(target, refused());
    expect(events.map((e) => [e.type, e.first])).toEqual([
      ["unavailable", true],
      ["recovered", undefined],
      ["unavailable", true],
    ]);
  });

  it("keeps each model and address apart", () => {
    const { availability } = setup();
    availability.failed(target, refused());
    expect(
      availability.isPaused({ ...target, apiBase: "http://127.0.0.1:1/v1" }),
    ).toBe(false);
  });
});
