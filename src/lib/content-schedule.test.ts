import { describe, expect, it } from "vitest";
import { planSchedule, type ScheduleCurrent } from "./content-schedule";

const now = Date.parse("2026-12-06T12:00:00Z");
const base: ScheduleCurrent = { state: "aprobada", publish_account_id: null, scheduled_at: null, schedule_status: null, schedule_error: null };
const future = "2026-12-07T15:00:00.000Z";

describe("planSchedule", () => {
  it("keeps a calendar-only schedule without an account", () => {
    expect(planSchedule(base, { state: "programada", scheduledAt: future, publishAccountId: null }, now))
      .toEqual({ state: "programada", scheduledAt: future, publishAccountId: null, scheduleStatus: null, scheduleError: null });
  });

  it("schedules automatic publishing only for an approved piece", () => {
    expect(planSchedule(base, { state: "programada", scheduledAt: future, publishAccountId: "acc" }, now))
      .toMatchObject({ state: "programada", publishAccountId: "acc", scheduleStatus: "pending" });
    expect(planSchedule({ ...base, state: "borrador" }, { state: "programada", scheduledAt: future, publishAccountId: "acc" }, now))
      .toEqual({ error: "Aprueba la pieza antes de programar su publicación automática." });
  });

  it("rejects missing or past dates", () => {
    expect(planSchedule(base, { state: "programada", scheduledAt: null, publishAccountId: null }, now)).toHaveProperty("error");
    expect(planSchedule(base, { state: "programada", scheduledAt: "2026-12-06T11:00:00.000Z", publishAccountId: "acc" }, now))
      .toEqual({ error: "La fecha de publicación debe estar en el futuro." });
  });

  it("lets an already scheduled piece be saved again after its date, keeping the delivery status", () => {
    const scheduled: ScheduleCurrent = { state: "programada", publish_account_id: "acc", scheduled_at: "2026-12-06T11:00:00.000Z", schedule_status: "running", schedule_error: null };
    expect(planSchedule(scheduled, { state: "programada", scheduledAt: "2026-12-06T11:00:00.000Z", publishAccountId: "acc" }, now))
      .toMatchObject({ scheduleStatus: "running" });
  });

  it("restarts the delivery when the date or account changes", () => {
    const failed: ScheduleCurrent = { state: "programada", publish_account_id: "acc", scheduled_at: future, schedule_status: "failed", schedule_error: "x" };
    expect(planSchedule(failed, { state: "programada", scheduledAt: "2026-12-08T15:00:00.000Z", publishAccountId: "acc" }, now))
      .toMatchObject({ scheduleStatus: "pending", scheduleError: null });
  });

  it("returns the approval when an automatic schedule is cancelled", () => {
    const scheduled: ScheduleCurrent = { state: "programada", publish_account_id: "acc", scheduled_at: future, schedule_status: "pending", schedule_error: null };
    expect(planSchedule(scheduled, { state: "borrador", scheduledAt: null, publishAccountId: null }, now))
      .toMatchObject({ state: "aprobada", publishAccountId: null, scheduleStatus: null });
  });

  it("normalizes offset timestamps to UTC ISO and rejects invalid dates", () => {
    expect(planSchedule(base, { state: "programada", scheduledAt: "2026-12-07T17:00:00+02:00", publishAccountId: null }, now))
      .toMatchObject({ state: "programada", scheduledAt: "2026-12-07T15:00:00.000Z" });
    expect(planSchedule(base, { state: "programada", scheduledAt: "not-a-date", publishAccountId: null }, now))
      .toEqual({ error: "Añade una fecha y hora válida para programar la pieza." });
  });
});
