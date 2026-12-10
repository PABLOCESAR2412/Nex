// Rules for scheduling a piece, kept free of server imports so they can be tested on their own.
//
// A piece scheduled without an account only organizes the calendar. A piece scheduled with an account is published
// automatically when it is due; that is the user's confirmation, so the piece must already be approved.

export type ScheduleCurrent = {
  state: string;
  publish_account_id: string | null;
  scheduled_at: string | null;
  schedule_status: string | null;
  schedule_error: string | null;
};

export type ScheduleInput = {
  state: string;
  scheduledAt: string | null;
  publishAccountId: string | null;
};

export type SchedulePlan =
  | { error: string }
  | { state: string; scheduledAt: string | null; publishAccountId: string | null; scheduleStatus: string | null; scheduleError: string | null };

export function planSchedule(current: ScheduleCurrent, input: ScheduleInput, now = Date.now()): SchedulePlan {
  const wasScheduledWithAccount = current.state === "programada" && !!current.publish_account_id;

  if (input.state !== "programada") {
    // Cancelling an automatic schedule gives the approval back instead of dropping the piece to a draft.
    const state = wasScheduledWithAccount && input.state === "borrador" ? "aprobada" : input.state;
    return { state, scheduledAt: null, publishAccountId: null, scheduleStatus: null, scheduleError: null };
  }

  if (!input.scheduledAt) return { error: "Añade una fecha y hora para programar la pieza." };
  const scheduledMs = new Date(input.scheduledAt).getTime();
  if (!Number.isFinite(scheduledMs)) return { error: "Añade una fecha y hora válida para programar la pieza." };
  const normalizedScheduledAt = new Date(scheduledMs).toISOString();
  const unchanged = current.state === "programada"
    && current.publish_account_id === input.publishAccountId
    && !!current.scheduled_at
    && new Date(current.scheduled_at).getTime() === scheduledMs;
  if (!unchanged && scheduledMs <= now) return { error: "La fecha de publicación debe estar en el futuro." };

  if (input.publishAccountId) {
    const approved = current.state === "aprobada" || (current.state === "programada" && current.publish_account_id === input.publishAccountId);
    if (!approved) return { error: "Aprueba la pieza antes de programar su publicación automática." };
  }

  return {
    state: "programada",
    scheduledAt: normalizedScheduledAt,
    publishAccountId: input.publishAccountId,
    scheduleStatus: input.publishAccountId ? (unchanged ? current.schedule_status ?? "pending" : "pending") : null,
    scheduleError: input.publishAccountId && unchanged ? current.schedule_error : null,
  };
}
