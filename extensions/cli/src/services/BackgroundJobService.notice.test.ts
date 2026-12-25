import { beforeEach, describe, expect, it, vi } from "vitest";

import { BackgroundJobService } from "./BackgroundJobService.js";

describe("BackgroundJobService: endings are announced and described", () => {
  let service: BackgroundJobService;
  beforeEach(() => {
    service = new BackgroundJobService();
  });

  function running(command = "npm test") {
    const job = service.createJob(command);
    if (!job) throw new Error("no job");
    job.status = "running";
    return job;
  }

  it("tells a listener once for every way a job ends", () => {
    const seen: string[] = [];
    service.onEnded((j) => seen.push(`${j.id}:${j.status}`));
    const a = running();
    const b = running();
    const c = running();
    service.completeJob(a.id, 1);
    service.failJob(b.id, "spawn failed");
    service.cancelJob(c.id);
    expect(seen).toEqual([
      `${a.id}:failed`,
      `${b.id}:failed`,
      `${c.id}:cancelled`,
    ]);
    // A job that already ended does not announce itself again
    service.completeJob(a.id, 1);
    expect(seen).toHaveLength(3);
  });

  it("stops announcing once the listener is removed", () => {
    const listener = vi.fn();
    const off = service.onEnded(listener);
    off();
    service.completeJob(running().id, 0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("does not call a job that a signal ended a success", () => {
    const job = running();
    service.completeJob(job.id, null, "SIGKILL");
    expect(job.status).toBe("failed");
    expect(job.signal).toBe("SIGKILL");
    expect(job.exitCode).toBeNull();
  });

  it("remembers the session that started a job", () => {
    service.sessionId = () => "s-1";
    expect(running().sessionId).toBe("s-1");
  });

  it("names the running jobs when the limit refuses another", () => {
    for (let i = 0; i < 5; i++) running(`watch ${i}`);
    expect(service.createJob("one more")).toBeNull();
    const message = service.limitMessage();
    expect(message).toContain("limit of 5");
    for (let i = 0; i < 5; i++) expect(message).toContain(`watch ${i}`);
    expect(message).toMatch(/wait_seconds|\/jobs/);
    expect(message).not.toMatch(/try again/i);
  });
});
