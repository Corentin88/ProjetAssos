export const sessionWarningMilliseconds = 5 * 60_000
export type SessionTiming = { sessionId: string; now: number; absoluteExpiresAt: number; inactivityExpiresAt: number }

export function sessionWarning(timing: SessionTiming, elapsed: number) {
  const absolute = timing.absoluteExpiresAt <= timing.inactivityExpiresAt
  const deadline = absolute ? timing.absoluteExpiresAt : timing.inactivityExpiresAt
  const remaining = Math.max(0, deadline - timing.now - Math.max(0, elapsed))
  return { absolute, remaining, near: remaining <= sessionWarningMilliseconds }
}
