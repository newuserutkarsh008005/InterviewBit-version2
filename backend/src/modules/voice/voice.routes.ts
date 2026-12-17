import { z } from "zod";
import express, { Router, type ErrorRequestHandler, type RequestHandler, type Response } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, parse } from "../../common/http.js";
import { createAiProvider, type AiProvider } from "../ai/gemini.provider.js";
import { cleanText, resumeTextFromPdf, ResumeError } from "./resume.js";
import { codeEventBody, createBody, turnBody } from "./schema.js";
import { withCallLog } from "../ai/call-log.js";
import { settingsFor } from "../admin/settings.js";
import { synthesize, ttsEnabled, TTS_MAX_CHARS } from "./tts.js";
import { AiProviderError } from "../ai/gemini.provider.js";
import { VoiceError, VoiceService } from "./voice.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createVoiceRouter(
  prisma: PrismaClient, env: Environment,
  // A person is waiting for each turn, so these use the assistant's faster model and timeout; the report may take longer.
  fast: AiProvider | null = withCallLog(createAiProvider({ ...env, AI_MODEL: env.VOICE_TURN_MODEL || env.AI_ASSISTANT_MODEL || env.AI_MODEL }, { timeoutMs: env.AI_ASSISTANT_REQUEST_TIMEOUT, maxRetries: 1, hedgeMs: 1800 }), prisma, "voice.turn"),
  slow: AiProvider | null = withCallLog(createAiProvider(env, { timeoutMs: env.AI_EVALUATION_REQUEST_TIMEOUT }), prisma, "voice.report")
) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const service = new VoiceService(prisma, env, fast, slow);
  const settings = settingsFor(prisma, env);
  /** The administrator's runtime switch. It can only turn voice interviews off: the environment flag and a configured provider are still required. */
  const switchedOn = async () => { try { return await settings.bool("voice_interviews_enabled"); } catch { return true; } };
  router.use(async (req, res, next) => {
    if (req.method === "GET" && req.path === "/config") return next();
    if (await switchedOn()) return next();
    fail(res, 503, "AI_DISABLED", "Voice interviews are disabled");
  });

  const handle = (res: Response, error: unknown) => {
    if (error instanceof VoiceError) return fail(res, error.status, error.code, error.message, error.details);
    if (error instanceof ResumeError) return fail(res, 400, error.code, error.message);
    // Anything else is ours: nothing from the request, the resume or the code goes into the message.
    return fail(res, 500, "INTERNAL_ERROR", "Something went wrong");
  };
  const run = (res: Response, task: () => Promise<unknown>, status = 200) =>
    task().then((data) => void res.status(status).json({ data }), (error) => void handle(res, error));
  const withId = (res: Response, id: unknown) => (typeof id === "string" && UUID.test(id) ? id : (fail(res, 404, "VOICE_SESSION_NOT_FOUND", "Interview not found"), null));

  router.get("/config", auth, async (_req, res) => { const config = service.config(); res.json({ data: { ...config, enabled: config.enabled && (await switchedOn()) } }); });

  const tooLarge: ErrorRequestHandler = (error, _req, res, next) => {
    if ((error as { type?: string })?.type === "entity.too.large") return void fail(res, 400, "PDF_TOO_LARGE", "The PDF is too large");
    next(error);
  };
  const extract: RequestHandler = async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return void fail(res, 400, "NOT_A_PDF", "Send the PDF as the request body with Content-Type: application/pdf");
    await run(res, async () => {
      // The bytes are read from memory and dropped: nothing is written to disk, so there is no file to clean up or expose.
      const { text, pages, truncated } = await resumeTextFromPdf(req.body, env.VOICE_RESUME_MAX_CHARS, env.VOICE_RESUME_PDF_BYTES);
      return { text, pages, truncated };
    });
  };
  router.post("/resume", auth, csrf, express.raw({ type: "application/pdf", limit: env.VOICE_RESUME_PDF_BYTES }), tooLarge, extract);

  router.get("/active", auth, (req, res) => void run(res, () => service.active(req.user!.id)));

  router.post("/", auth, csrf, async (req, res) => {
    const body = parse(res, createBody, req.body);
    if (!body) return;
    await run(res, () => service.create(req.user!.id, { ...body, resumeText: cleanText(body.resumeText, env.VOICE_RESUME_MAX_CHARS + 1) }), 201);
  });

  router.get("/:id", auth, (req, res) => { const id = withId(res, req.params.id); if (id) void run(res, () => service.get(req.user!.id, id)); });

  router.post("/:id/turns", auth, csrf, async (req, res) => {
    const id = withId(res, req.params.id); if (!id) return;
    const body = parse(res, turnBody, req.body); if (!body) return;
    await run(res, () => service.turn(req.user!.id, id, body));
  });

  // The same turn as POST /:id/turns, sent as server-sent events so the interviewer can start speaking before the whole reply exists:
  // {type:"sentence", text}, then {type:"done", data} (the same body as the plain call), or {type:"error", code, message}.
  router.post("/:id/turns/stream", auth, csrf, async (req, res) => {
    const id = withId(res, req.params.id); if (!id) return;
    const body = parse(res, turnBody, req.body); if (!body) return;
    let open = false;
    let sentences = 0;
    const send = (event: object) => {
      if (!open) {
        res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
        res.flushHeaders(); open = true;
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      const result = await service.turn(req.user!.id, id, body, (text) => { sentences++; send({ type: "sentence", text }); });
      // A repeated request, or a reply that was not streamed, still has to be heard.
      if (!sentences) send({ type: "sentence", text: result.turn.text });
      send({ type: "done", data: result });
      res.end();
    } catch (error) {
      if (!open) return void handle(res, error);
      const known = error instanceof VoiceError ? error : null;
      send({ type: "error", code: known?.code ?? "INTERNAL_ERROR", message: known?.message ?? "Something went wrong" });
      res.end();
    }
  });

  /** The interviewer's line as speech. Only for the person's own open interview, and only the interviewer's words are sent. */
  router.post("/:id/speak", auth, csrf, async (req, res) => {
    const id = withId(res, req.params.id); if (!id) return;
    const body = parse(res, z.strictObject({ text: z.string().trim().min(1).max(TTS_MAX_CHARS) }), req.body);
    if (!body) return;
    if (!ttsEnabled(env)) return void fail(res, 503, "TTS_DISABLED", "The interviewer's voice is not available");
    const open = await prisma.voiceInterview.findFirst({ where: { id, userId: req.user!.id, status: "ACTIVE" }, select: { id: true } });
    if (!open) return void fail(res, 404, "VOICE_SESSION_NOT_FOUND", "Interview not found");
    const started = performance.now();
    let via = "none";
    const record = (ok: boolean, code: string | null) => { try { void Promise.resolve(prisma.aiCallLog.create({ data: { feature: "voice.tts", model: via, ok, errorCode: code, durationMs: Math.round(performance.now() - started) } })).catch(() => {}); } catch { /* logging never fails a call */ } };
    try {
      const made = await synthesize(env, body.text); via = made.via; const audio = made.audio;
      record(true, null);
      res.set({ "Content-Type": "audio/wav", "Cache-Control": "no-store", "Content-Length": String(audio.length) }).send(audio);
    } catch (error) {
      const code = error instanceof AiProviderError ? error.code : "UNKNOWN"; record(false, code);
      fail(res, code === "PROVIDER_QUOTA" ? 429 : 502, "TTS_FAILED", "The interviewer's voice is unavailable right now");
    }
  });

  router.post("/:id/code-events", auth, csrf, async (req, res) => {
    const id = withId(res, req.params.id); if (!id) return;
    const body = parse(res, codeEventBody, req.body); if (!body) return;
    await run(res, () => service.codeEvent(req.user!.id, id, body));
  });

  router.post("/:id/finish", auth, csrf, async (req, res) => { const id = withId(res, req.params.id); if (id) await run(res, () => service.finish(req.user!.id, id)); });
  router.get("/:id/report", auth, (req, res) => { const id = withId(res, req.params.id); if (id) void run(res, () => service.report(req.user!.id, id)); });
  router.delete("/:id", auth, csrf, async (req, res) => { const id = withId(res, req.params.id); if (id) await run(res, () => service.remove(req.user!.id, id)); });

  return router;
}
