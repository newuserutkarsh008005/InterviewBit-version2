import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, pageQuery, parse } from "../../common/http.js";
import { BehaviourError, BehaviourService, type IncomingEvent } from "./behaviour.service.js";
import { DISCLOSURE_VERSION, EVENT_TYPES, LIMITS } from "./policy.js";

/** The few short descriptive fields an event may carry. Anything else is refused, so nothing about the page or the user can slip in. */
const metadata = z.object({
  reason: z.string().max(64).regex(/^[A-Za-z0-9_.\- ]*$/).optional(),
  code: z.string().max(64).regex(/^[A-Za-z0-9_.\- ]*$/).optional()
}).strict();

const eventSchema = z.object({
  sequenceNumber: z.number().int().min(0).max(2_000_000_000),
  eventType: z.enum(EVENT_TYPES),
  occurredAt: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  durationMs: z.number().int().min(0).max(LIMITS.maxDurationMs).optional(),
  metadata: metadata.optional()
}).strict();
const batchSchema = z.object({ events: z.array(eventSchema).min(1).max(LIMITS.maxBatchEvents) }).strict();

export function createBehaviourRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const service = new BehaviourService(prisma);
  const notFound = (res: any) => fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void notFound(res)));

  const run = (work: (req: any, res: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { await work(req, res); }
    catch (error) {
      if (error instanceof BehaviourError) return void fail(res, error.status, error.code, error.message, error.details);
      throw error; // anything unexpected goes to the app's error handler, which reveals nothing
    }
  };

  router.post("/:id/monitoring/acknowledge", auth, csrf, run(async (req, res) => {
    const body = parse(res, z.object({ disclosureVersion: z.string().min(1).max(100), acknowledged: z.literal(true) }).strict(), req.body);
    if (!body) return;
    const result = await service.acknowledge(req.user!.id, String(req.params.id), body.disclosureVersion);
    if (!result) return void notFound(res);
    res.json({ data: result });
  }));

  router.post("/:id/behavior-events", auth, csrf, run(async (req, res) => {
    // A score (or any other field) from the client is never accepted: the schema is strict.
    if (Buffer.byteLength(JSON.stringify(req.body ?? {}), "utf8") > LIMITS.maxBatchBytes) return void fail(res, 413, "PAYLOAD_TOO_LARGE", `A batch can be at most ${LIMITS.maxBatchBytes} bytes`);
    const body = parse(res, batchSchema, req.body);
    if (!body) return;
    const result = await service.ingest(req.user!.id, String(req.params.id), body.events as IncomingEvent[]);
    if (!result) return void notFound(res);
    res.json({ data: result });
  }));

  router.get("/:id/behavior-events", auth, run(async (req, res) => {
    const query = parse(res, pageQuery, req.query);
    if (!query) return;
    const result = await service.list(req.user!.id, String(req.params.id), query.page, query.limit);
    if (!result) return void notFound(res);
    res.json({ data: result });
  }));

  router.get("/:id/behavior-summary", auth, run(async (req, res) => {
    const result = await service.summary(req.user!.id, String(req.params.id));
    if (!result) return void notFound(res);
    res.json({ data: result });
  }));

  return router;
}
export { DISCLOSURE_VERSION };
