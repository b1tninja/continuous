import { offersTaskList, taskListFromStartEnabled } from "./taskListOffer.js";

const base = {
  mode: "normal",
  loopItem: false,
  hasItems: false,
  fromStart: false,
};

describe("taskListFromStartEnabled", () => {
  it("is off unless set to 1 or true", () => {
    expect(taskListFromStartEnabled(undefined)).toBe(false);
    expect(taskListFromStartEnabled("0")).toBe(false);
    expect(taskListFromStartEnabled("")).toBe(false);
    expect(taskListFromStartEnabled("1")).toBe(true);
    expect(taskListFromStartEnabled("true")).toBe(true);
  });
});

describe("offersTaskList", () => {
  it("withholds the tool from an agent request with no list by default", () => {
    expect(offersTaskList(base)).toBe(false);
  });

  it("offers it from the first agent request with the flag", () => {
    expect(offersTaskList({ ...base, fromStart: true })).toBe(true);
  });

  it("offers it to keep a list a plan left", () => {
    expect(offersTaskList({ ...base, hasItems: true })).toBe(true);
  });

  it("never offers it in plan mode, flag or not", () => {
    expect(offersTaskList({ ...base, mode: "plan", fromStart: true })).toBe(
      false,
    );
    expect(offersTaskList({ ...base, mode: "plan", hasItems: true })).toBe(
      false,
    );
  });

  it("does not offer it to a loop item, which reports with FinishItem", () => {
    expect(offersTaskList({ ...base, loopItem: true, fromStart: true })).toBe(
      false,
    );
  });
});
