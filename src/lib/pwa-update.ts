import type { offlineQueueUpdateState } from "./offline-sales";

export type UpdateSafety = "offline" | "unknown" | "pending" | "editing" | "ready";
export type QueueUpdateState = ReturnType<typeof offlineQueueUpdateState>;

/** A first install is not an update. Only the real waiting worker qualifies. */
export function waitingUpdate<T extends { state: string }>(
  controller: unknown,
  registration: { waiting: T | null } | undefined,
): T | null {
  const waiting = registration?.waiting;
  return controller && waiting?.state === "installed" ? waiting : null;
}

/** Only guidance, never a guarantee that another tab/device is safe to close. */
export function updateSafety(input: {
  online: boolean;
  queue: QueueUpdateState;
  pathname: string;
  editing: boolean;
}): UpdateSafety {
  if (input.queue === "unknown") return "unknown";
  if (input.queue === "pending") return "pending";
  if (!input.online) return "offline";
  // Conservative: only the root dashboard can offer close-and-reopen guidance.
  // New sales, details, settings, checkout and unknown routes are all editing risks.
  if (input.editing || input.pathname !== "/dashboard") return "editing";
  return "ready";
}
