import type { PrismaClient } from "../../generated/prisma/client.js";
import { isMissingSchema } from "../../common/http.js";
import { lockInterview } from "../interviews/timeout.js";
import {
  DISCLOSURE, DISCLOSURE_VERSION, EVENT_TYPES, FOCUS_POLICY, LATE_TELEMETRY, LIMITS, focusScore, warningsBetween, warningsUpTo,
  type EventType, type Warning
} from "./policy.js";

export class BehaviourError extends Error {
  constructor(public code: string, message: string, public status = 409, public details?: unknown) { super(message); }
}

export type IncomingEvent = {
  sequenceNumber: number; eventType: EventType; occurredAt: Date; durationMs?: number | undefined; metadata?: Record<string, string> | undefined;
};

const TX = { maxWait: 20_000, timeout: 20_000 };
const WARNED = ["TAB_HIDDEN", "FULLSCREEN_EXIT"] as const;

type InterviewRow = { id: string; userId: string; mode: string; status: string; startedAt: Date | null; expiresAt: Date | null; completedAt: Date | null; abandonedAt: Date | null; updatedAt: Date; configuration: unknown };

/** The acknowledgement the candidate gave before starting, or null. Stored on the interview, so it needs no table of its own. */
export const monitoringOf = (interview: { configuration?: unknown }) =>
  ((interview.configuration ?? {}) as { monitoring?: { disclosureVersion: string; acknowledgedAt: string } }).monitoring ?? null;

/** Where an interview stands for ingestion: live, or ended (and when). Time is used as well as status, because expiry is only recorded on a read. */
function phaseOf(interview: InterviewRow, now: Date): { phase: "NOT_STARTED" | "NOT_ACTIVE" | "LIVE" | "ENDED"; endedAt: Date | null } {
  if (interview.status === "CREATED") return { phase: "NOT_STARTED", endedAt: null };
  if (interview.status === "PAUSED") return { phase: "NOT_ACTIVE", endedAt: null };
  if (interview.status === "ACTIVE") {
    return interview.expiresAt && interview.expiresAt <= now ? { phase: "ENDED", endedAt: interview.expiresAt } : { phase: "LIVE", endedAt: null };
  }
  const endedAt = interview.status === "COMPLETED" ? interview.completedAt : interview.status === "ABANDONED" ? interview.abandonedAt : interview.expiresAt;
  return { phase: "ENDED", endedAt: endedAt ?? interview.updatedAt };
}

export class BehaviourService {
  constructor(private prisma: PrismaClient) {}

  private async own(userId: string, interviewId: string): Promise<InterviewRow | null> {
    return this.prisma.interview.findFirst({ where: { id: interviewId, userId } }) as Promise<InterviewRow | null>;
  }

  private stressOnly(interview: InterviewRow) {
    if (interview.mode !== "STRESS") throw new BehaviourError("MONITORING_NOT_APPLICABLE", "Behavioural monitoring applies to Stress interviews only");
  }

  /** Records the candidate's affirmative acknowledgement of the disclosure. Required before a Stress interview can start. Idempotent. */
  async acknowledge(userId: string, interviewId: string, disclosureVersion: string) {
    const interview = await this.own(userId, interviewId);
    if (!interview) return null;
    this.stressOnly(interview);
    if (disclosureVersion !== DISCLOSURE_VERSION) {
      throw new BehaviourError("DISCLOSURE_VERSION_MISMATCH", "Acknowledge the current disclosure text", 409, { currentVersion: DISCLOSURE_VERSION });
    }
    return this.prisma.$transaction(async (tx) => {
      await lockInterview(tx, interviewId);
      const locked = await tx.interview.findFirst({ where: { id: interviewId, userId } });
      if (!locked) return null;
      const existing = monitoringOf(locked);
      if (existing) return { acknowledged: true, ...existing };
      if (locked.status !== "CREATED") {
        throw new BehaviourError("ACKNOWLEDGEMENT_TOO_LATE", "Monitoring can only be acknowledged before the interview starts, so this interview is not monitored");
      }
      const monitoring = { disclosureVersion, acknowledgedAt: new Date().toISOString() };
      await tx.interview.update({ where: { id: interviewId }, data: { configuration: { ...((locked.configuration ?? {}) as object), monitoring } as never } });
      return { acknowledged: true, ...monitoring };
    }, TX);
  }

  /**
   * Stores a batch of events. All or nothing: a batch with any invalid event is refused whole. An event already stored under the same
   * sequence number is ignored (so a retry is safe) and reported. Returns the warnings this batch crossed; the client never supplies them.
   */
  async ingest(userId: string, interviewId: string, events: IncomingEvent[], now = new Date()) {
    const first = await this.own(userId, interviewId);
    if (!first) return null;
    this.stressOnly(first);
    if (!monitoringOf(first)) throw new BehaviourError("MONITORING_NOT_ACKNOWLEDGED", "This interview is not monitored: the disclosure was not acknowledged before it started");

    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockInterview(tx, interviewId);
        const interview = await tx.interview.findFirst({ where: { id: interviewId, userId } }) as InterviewRow | null;
        if (!interview) return null;
        const { phase, endedAt } = phaseOf(interview, now);
        if (phase === "NOT_STARTED" || phase === "NOT_ACTIVE") throw new BehaviourError("INTERVIEW_NOT_ACTIVE", "Events are accepted while the interview is running");
        if (phase === "ENDED") {
          const lateOnly = events.every((event) => LATE_TELEMETRY.includes(event.eventType));
          if (!lateOnly || !endedAt || now.getTime() - endedAt.getTime() > LIMITS.lateTelemetryMs) {
            throw new BehaviourError("INTERVIEW_FINALIZED", "The interview has ended, so behavioural events are no longer accepted");
          }
        }
        // The client's clock is only evidence, but an event from outside the interview cannot belong to it.
        const earliest = (interview.startedAt?.getTime() ?? 0) - LIMITS.clockSkewMs;
        const latest = now.getTime() + LIMITS.clockSkewMs;
        const bad = events.flatMap((event, index) => event.occurredAt.getTime() < earliest || event.occurredAt.getTime() > latest ? [index] : []);
        if (bad.length) throw new BehaviourError("INVALID_EVENT_TIMESTAMP", "An event happened before the interview started or in the future", 400, { eventIndexes: bad });

        const stored = await tx.behaviourEvent.count({ where: { interviewId } });
        if (stored + events.length > LIMITS.maxEventsPerInterview) {
          throw new BehaviourError("EVENT_LIMIT_REACHED", `At most ${LIMITS.maxEventsPerInterview} events are kept per interview`, 409);
        }
        const countOf = async (type: (typeof WARNED)[number]) => tx.behaviourEvent.count({ where: { interviewId, eventType: type } });
        const before = { TAB_HIDDEN: await countOf("TAB_HIDDEN"), FULLSCREEN_EXIT: await countOf("FULLSCREEN_EXIT") };

        const inserted = await tx.behaviourEvent.createMany({
          skipDuplicates: true,
          data: events.map((event) => ({
            interviewId, userId, eventType: event.eventType, sequenceNumber: event.sequenceNumber, occurredAt: event.occurredAt, receivedAt: now,
            durationMs: event.durationMs ?? null, ...(event.metadata && { metadata: event.metadata })
          }))
        });

        // Warnings are only for what happened while the interview was running; late connection telemetry never warns.
        const warnings: Warning[] = [];
        if (phase === "LIVE") {
          for (const type of WARNED) warnings.push(...warningsBetween(type, before[type], await countOf(type)));
        }
        return { accepted: inserted.count, duplicates: events.length - inserted.count, warnings, totalStored: stored + inserted.count };
      }, TX);
    } catch (error) {
      if (isMissingSchema(error)) throw new BehaviourError("FEATURE_UNAVAILABLE", "Behavioural monitoring is not available yet", 503);
      throw error;
    }
  }

  async list(userId: string, interviewId: string, page: number, limit: number) {
    const interview = await this.own(userId, interviewId);
    if (!interview) return null;
    this.stressOnly(interview);
    try {
      const where = { interviewId, userId };
      const [rows, total] = await Promise.all([
        this.prisma.behaviourEvent.findMany({ where, orderBy: [{ occurredAt: "asc" }, { sequenceNumber: "asc" }], skip: (page - 1) * limit, take: limit }),
        this.prisma.behaviourEvent.count({ where })
      ]);
      return {
        items: rows.map((row) => ({ sequenceNumber: row.sequenceNumber, eventType: row.eventType, occurredAt: row.occurredAt, receivedAt: row.receivedAt, durationMs: row.durationMs, metadata: row.metadata })),
        page, limit, total
      };
    } catch (error) {
      if (isMissingSchema(error)) throw new BehaviourError("FEATURE_UNAVAILABLE", "Behavioural monitoring is not available yet", 503);
      throw error;
    }
  }

  async summary(userId: string, interviewId: string, now = new Date()) {
    const interview = await this.own(userId, interviewId);
    if (!interview) return null;
    this.stressOnly(interview);
    const acknowledgement = monitoringOf(interview);
    let rows: Array<{ eventType: string; occurredAt: Date; receivedAt: Date }> = [];
    try {
      if (acknowledgement) rows = await this.prisma.behaviourEvent.findMany({ where: { interviewId, userId }, select: { eventType: true, occurredAt: true, receivedAt: true }, orderBy: { occurredAt: "asc" } });
    } catch (error) {
      if (isMissingSchema(error)) throw new BehaviourError("FEATURE_UNAVAILABLE", "Behavioural monitoring is not available yet", 503);
      throw error;
    }
    const counts = Object.fromEntries(EVENT_TYPES.map((type) => [type, rows.filter((row) => row.eventType === type).length])) as Record<EventType, number>;
    const { phase, endedAt } = phaseOf(interview, now);
    // A finished interview is scored as it ended, so reading it later never changes the number; a running one is scored now.
    const evaluatedAt = phase === "ENDED" && endedAt ? endedAt : now;
    const scored = rows.filter((row) => row.occurredAt.getTime() <= evaluatedAt.getTime() + LIMITS.clockSkewMs);
    const focus = acknowledgement ? focusScore(scored, evaluatedAt) : null;
    return {
      interviewId, status: interview.status, monitored: Boolean(acknowledgement),
      disclosure: acknowledgement ? { version: acknowledgement.disclosureVersion, acknowledgedAt: acknowledgement.acknowledgedAt } : null,
      counts,
      warnings: acknowledgement ? WARNED.flatMap((type) => warningsUpTo(type, counts[type])) : [],
      events: { total: rows.length, first: rows[0]?.occurredAt ?? null, last: rows[rows.length - 1]?.occurredAt ?? null },
      focus: {
        policy: FOCUS_POLICY.version, provisional: FOCUS_POLICY.provisional,
        score: focus?.score ?? null,
        evaluatedAt: focus ? evaluatedAt : null,
        reason: acknowledgement ? null : "This interview was not monitored",
        evidence: focus?.evidence ?? null,
        notes: [
          "A count of browser events the client reported. It is not evidence of cheating and does not affect your rating.",
          "Recent violations count more; sustained focus reduces the effect of earlier ones, and the events themselves are never removed.",
          "Inactivity is never recorded as a violation.",
          ...(FOCUS_POLICY.provisional ? ["The weights are provisional and not yet calibrated."] : [])
        ]
      }
    };
  }
}
export { DISCLOSURE };
