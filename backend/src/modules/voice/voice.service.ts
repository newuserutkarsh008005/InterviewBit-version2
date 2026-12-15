import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ttsEnabled, TTS_MAX_CHARS } from "./tts.js";
import type { Environment } from "../../config/environment.js";
import type { AiProvider } from "../ai/gemini.provider.js";
import { parseModelJson } from "../ai/evaluation/schema.js";
import { isMissingSchema } from "../../common/http.js";
import { activeQuestions, findActive } from "../questions/bank.js";
import { publicQuestion, visibleTests } from "../questions/serialize.js";
import { rankQuestions } from "../intelligence/selection.js";
import { learnerContext } from "../intelligence/recommend.js";
import { nudgePrompt, reportPrompt, turnPrompt, type Context } from "./prompt.js";
import { CONSENT_TEXT, CONSENT_VERSION, REPORT_VERSION, SCORE_NAMES, modelNudge, modelReport, modelTurn, type ModelReport } from "./schema.js";
import { SayStream, takeSentences } from "./say-stream.js";
import { nextStage, PLAN, STAGES, TARGET_RATING, type Level, type Stage } from "./stages.js";

/** A failure with a stable code, which the routes turn into a response. */
export class VoiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}

const STALE_TURN_MS = 90_000;
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const READY_AFTER_CODING_ANSWERS = 3;

type Db = Pick<PrismaClient, "voiceInterview" | "voiceTurn">;

export const publicTurn = (turn: { position: number; speaker: string; stage: string; text: string; createdAt: Date }) =>
  ({ position: turn.position, speaker: turn.speaker, stage: turn.stage, text: turn.text, at: turn.createdAt });

export class VoiceService {
  constructor(private prisma: PrismaClient, private env: Environment, private fast: AiProvider | null, private slow: AiProvider | null = fast) {}

  get enabled() { return this.env.VOICE_INTERVIEWS_ENABLED === "true" && this.fast !== null; }

  config() {
    return {
      enabled: this.enabled,
      tts: { enabled: ttsEnabled(this.env), maxCharacters: TTS_MAX_CHARS },
      levels: ["junior", "mid", "senior"],
      stages: [...STAGES],
      limits: {
        resumeCharacters: this.env.VOICE_RESUME_MAX_CHARS, jobDescriptionCharacters: 8000, answerCharacters: 2000,
        sourceCodeCharacters: 20000, dailySessions: this.env.VOICE_SESSIONS_PER_USER_PER_DAY, maxTurns: this.env.VOICE_MAX_TURNS,
        resumePdfBytes: this.env.VOICE_RESUME_PDF_BYTES, reactionMinIntervalSec: this.env.VOICE_NUDGE_MIN_INTERVAL_SEC
      },
      consentVersion: CONSENT_VERSION,
      consentText: CONSENT_TEXT
    };
  }

  private requireAi() {
    if (!this.enabled) throw new VoiceError(503, "AI_DISABLED", "Voice interviews are disabled");
    return this.fast!;
  }

  /** Sessions nobody finished are closed and lose their resume, so personal text never outlives its interview. */
  private async closeStale(userId: string) {
    await this.prisma.voiceInterview.updateMany({
      where: { userId, status: "ACTIVE", updatedAt: { lt: new Date(Date.now() - SESSION_MAX_AGE_MS) } },
      data: { status: "ABANDONED", resumeText: null, jobDescription: null, code: null, finishedAt: new Date() }
    });
  }

  async active(userId: string) {
    await this.closeStale(userId);
    const row = await this.prisma.voiceInterview.findFirst({ where: { userId, status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
    return row
      ? { active: true, session: { id: row.id, stage: row.stage, status: row.status, targetRole: row.targetRole, startedAt: row.createdAt } }
      : { active: false, session: null };
  }

  private async owned(userId: string, id: string) {
    const row = await this.prisma.voiceInterview.findFirst({ where: { id, userId } });
    if (!row) throw new VoiceError(404, "VOICE_SESSION_NOT_FOUND", "Interview not found");
    return row;
  }

  private async turnsOf(db: Db, id: string) {
    return db.voiceTurn.findMany({ where: { interviewId: id }, orderBy: { position: "asc" } });
  }

  /** The coding question in the shape Code Studio already uses. Hidden tests and the reference solution are never part of it. */
  private async questionPayload(slug: string | null) {
    if (!slug) return null;
    const record = await findActive(this.prisma, slug);
    if (!record) return null;
    return { ...publicQuestion(record), visibleTests: visibleTests(record), languages: Object.keys(publicQuestion(record).starterCode ?? {}) };
  }

  private async model<T>(provider: AiProvider, prompt: string, schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }, maxOutputTokens: number): Promise<T> {
    try {
      const result = await provider.generate(prompt, { json: true, maxOutputTokens });
      const parsed = schema.safeParse(parseModelJson(result.text));
      if (!parsed.success) throw new Error("bad shape");
      return parsed.data as T;
    } catch {
      // The provider's own message can echo the request, so it is never kept or returned.
      throw new VoiceError(502, "AI_PROVIDER_FAILURE", "The interviewer is unavailable. Try again.");
    }
  }

  /**
   * The interviewer's spoken line. With `emit` and a provider that can stream, each sentence is handed over as soon as it is written, so it
   * can be spoken while the rest is still coming. With `gated`, a model that says it is ready to move on is stopped before it speaks,
   * because the next stage's opening line replaces its words.
   */
  private async speech(provider: AiProvider, prompt: string, maxOutputTokens: number, options: { gated: boolean; emit?: (sentence: string) => void }) {
    const { emit, gated } = options;
    type Line = { say: string; moveOn: boolean; note: string };
    const fail = () => new VoiceError(502, "AI_PROVIDER_FAILURE", "The interviewer is unavailable. Try again.");
    if (!emit || !provider.stream) {
      const value = await this.model<Line>(provider, prompt, modelTurn, maxOutputTokens);
      const skipped = gated && value.moveOn;
      if (emit && !skipped) takeSentences(value.say + " ").sentences.forEach(emit);
      return { value, skipped };
    }
    try {
      const reader = new SayStream();
      let sent = 0; // characters of the reply already handed over
      for await (const chunk of provider.stream(prompt, { json: true, maxOutputTokens })) {
        reader.push(chunk);
        const moveOn = reader.moveOn;
        if (moveOn === undefined) continue;
        if (gated && moveOn) return { value: { say: "", moveOn: true, note: "" } as Line, skipped: true };
        const { sentences, rest } = takeSentences(reader.say.slice(sent));
        sentences.forEach(emit);
        sent = reader.say.length - rest.length;
      }
      const parsed = modelTurn.safeParse(parseModelJson(reader.text));
      if (!parsed.success) throw new Error("bad shape");
      const value = parsed.data as Line;
      if (gated && value.moveOn) return { value, skipped: true };
      const left = value.say.slice(sent).trim();
      if (left) takeSentences(left + " ").sentences.forEach(emit);
      return { value, skipped: false };
    } catch (error) {
      if (error instanceof VoiceError) throw error;
      throw fail();
    }
  }

  private context(row: any, turns: any[], extra: Partial<Context> = {}): Context {
    return {
      targetRole: row.targetRole, level: row.level, resumeText: row.resumeText, jobDescription: row.jobDescription,
      turns, notes: Array.isArray(row.notes) ? row.notes : [], ...extra
    };
  }

  async create(userId: string, input: { targetRole: string; level: Level; jobDescription?: string; resumeText: string }) {
    const provider = this.requireAi();
    if (input.resumeText.length > this.env.VOICE_RESUME_MAX_CHARS) throw new VoiceError(400, "RESUME_TOO_LONG", `The resume is longer than ${this.env.VOICE_RESUME_MAX_CHARS} characters`);
    await this.closeStale(userId);
    const existing = await this.prisma.voiceInterview.findFirst({ where: { userId, status: "ACTIVE" } });
    if (existing) throw new VoiceError(409, "VOICE_SESSION_ACTIVE", "You already have an interview in progress", { sessionId: existing.id });
    const today = await this.prisma.voiceInterview.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    if (today >= this.env.VOICE_SESSIONS_PER_USER_PER_DAY) throw new VoiceError(429, "VOICE_LIMIT", "You have reached today's limit of voice interviews");

    const id = randomUUID();
    const draft = { targetRole: input.targetRole, level: input.level, resumeText: input.resumeText, jobDescription: input.jobDescription ?? null, notes: [] };
    const first = await this.model(provider, turnPrompt(this.context(draft, []), "INTRO", true), modelTurn, 250);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.voiceInterview.create({
          data: {
            id, userId, targetRole: input.targetRole, level: input.level, jobDescription: input.jobDescription || null, resumeText: input.resumeText,
            consentAt: new Date(), consentVersion: CONSENT_VERSION, aiCalls: 1, notes: first.note ? [first.note] : []
          }
        });
        await tx.voiceTurn.create({ data: { id: randomUUID(), interviewId: id, position: 1, speaker: "AI", stage: "INTRO", text: first.say } });
      });
    } catch (error) {
      // Two creates at once: the other one won.
      const raced = await this.prisma.voiceInterview.findFirst({ where: { userId, status: "ACTIVE" } });
      if (raced) throw new VoiceError(409, "VOICE_SESSION_ACTIVE", "You already have an interview in progress", { sessionId: raced.id });
      throw error;
    }
    return { id, stage: "INTRO" as Stage, turn: { position: 1, text: first.say }, speak: true };
  }

  async get(userId: string, id: string) {
    const row = await this.owned(userId, id);
    const turns = await this.turnsOf(this.prisma, id);
    return {
      id: row.id, status: row.status, stage: row.stage, targetRole: row.targetRole, level: row.level,
      startedAt: row.createdAt, finishedAt: row.finishedAt,
      turns: turns.map(publicTurn),
      question: row.stage === "CODING" ? await this.questionPayload(row.questionSlug) : null,
      readyToFinish: this.ready(row.stage, turns),
      resumeChars: row.resumeText?.length ?? 0
    };
  }

  private ready(stage: string, turns: Array<{ speaker: string; stage: string }>) {
    return stage === "CODING" && turns.filter((turn) => turn.speaker === "CANDIDATE" && turn.stage === "CODING").length >= READY_AFTER_CODING_ANSWERS;
  }

  /** The answer to an earlier request with the same clientTurnId, so a retry changes nothing. */
  private async replay(row: any, turns: any[], candidate: any) {
    const reply = turns.find((turn) => turn.position === candidate.position + 1 && turn.speaker === "AI");
    if (!reply) return null;
    return {
      turn: { position: reply.position, text: reply.text }, stage: reply.stage, stageChanged: reply.stage !== candidate.stage,
      question: reply.stage === "CODING" ? await this.questionPayload(row.questionSlug) : null,
      readyToFinish: this.ready(reply.stage, turns), replayed: true
    };
  }

  async turn(userId: string, id: string, input: { clientTurnId: string; text: string }, emit?: (sentence: string) => void) {
    const provider = this.requireAi();
    let row = await this.owned(userId, id);
    let turns = await this.turnsOf(this.prisma, id);

    const earlier = turns.find((turn) => turn.clientTurnId === input.clientTurnId);
    if (earlier) {
      const replayed = await this.replay(row, turns, earlier);
      if (replayed) return replayed;
      if (Date.now() - earlier.createdAt.getTime() < STALE_TURN_MS) throw new VoiceError(409, "VOICE_TURN_IN_PROGRESS", "This answer is still being processed");
    }
    if (row.status !== "ACTIVE") throw new VoiceError(409, "VOICE_SESSION_CLOSED", "This interview has ended");
    if (row.stage === "WRAPUP") throw new VoiceError(409, "VOICE_SESSION_CLOSED", "This interview has ended");

    // A candidate answer with no reply is a request still running, or one that died: the first blocks a second, the second is removed.
    const last = turns.at(-1);
    if (last && last.speaker === "CANDIDATE") {
      if (Date.now() - last.createdAt.getTime() < STALE_TURN_MS && last.clientTurnId !== input.clientTurnId) throw new VoiceError(409, "VOICE_TURN_IN_PROGRESS", "The previous answer is still being processed");
      await this.prisma.voiceTurn.deleteMany({ where: { id: last.id } });
      turns = turns.filter((turn) => turn.id !== last.id);
    }
    // The limit counts the candidate's answers, so a client can show "answer n of N".
    if (turns.filter((turn) => turn.speaker === "CANDIDATE").length >= this.env.VOICE_MAX_TURNS) throw new VoiceError(409, "VOICE_TURN_LIMIT", "This interview has reached its turn limit. Finish it to get your report.");
    if (row.aiCalls >= this.env.VOICE_MAX_AI_CALLS) throw new VoiceError(409, "VOICE_TURN_LIMIT", "This interview has used all its AI calls. Finish it to get your report.");

    const stage = row.stage as Exclude<Stage, "WRAPUP">;
    const position = (turns.at(-1)?.position ?? 0) + 1;
    const candidate = { id: randomUUID(), interviewId: id, position, speaker: "CANDIDATE" as const, stage, text: input.text, clientTurnId: input.clientTurnId };
    try {
      await this.prisma.voiceTurn.create({ data: candidate });
    } catch {
      throw new VoiceError(409, "VOICE_TURN_IN_PROGRESS", "Another answer was submitted at the same time");
    }
    const undo = () => this.prisma.voiceTurn.deleteMany({ where: { id: candidate.id } }).catch(() => undefined);

    try {
      const history = [...turns, { ...candidate, createdAt: new Date() }];
      const answers = history.filter((turn) => turn.speaker === "CANDIDATE" && turn.stage === stage).length;
      await this.prisma.voiceInterview.update({ where: { id }, data: { aiCalls: { increment: 1 } } });
      // When the stage's answer allowance is used up the move is certain, so the interviewer's next line is the only call needed: waiting
      // for two model calls in a row is what makes a turn feel slow. Otherwise the model first says whether it is ready to move on.
      const forced = stage !== "CODING" && answers >= PLAN[stage].max;
      const minimum = stage === "CODING" ? Infinity : PLAN[stage].min;
      const first = forced ? null : (await this.speech(provider, turnPrompt(this.context(row, history, await this.codingContext(row)), stage, false), 250, { gated: answers >= minimum, emit })).value;
      const next = (forced ? nextStage(stage, answers, true) : nextStage(stage, answers, first!.moveOn)) as Exclude<Stage, "WRAPUP">;
      let say = first?.say ?? "";
      let questionSlug = row.questionSlug;
      let note = first?.note ?? "";
      if (next !== stage) {
        if (next === "CODING") questionSlug = await this.pickQuestion(userId, row.level as Level);
        row = { ...row, questionSlug };
        const record = next === "CODING" ? await findActive(this.prisma, questionSlug!) : null;
        const opened = (await this.speech(provider, turnPrompt(this.context(row, history, { problem: record as any }), next, true), 250, { gated: false, emit })).value;
        say = opened.say;
        note = [first?.note, opened.note].filter(Boolean).join(" ");
        await this.prisma.voiceInterview.update({ where: { id }, data: { aiCalls: { increment: 1 } } });
      }

      const notes = [...(Array.isArray(row.notes) ? (row.notes as string[]) : []), ...(note ? [note] : [])].slice(-40);
      await this.prisma.$transaction(async (tx) => {
        await tx.voiceTurn.create({ data: { id: randomUUID(), interviewId: id, position: position + 1, speaker: "AI", stage: next, text: say } });
        await tx.voiceInterview.update({ where: { id }, data: { stage: next, questionSlug, notes } });
      });
      const all = [...history, { speaker: "AI", stage: next }];
      return {
        turn: { position: position + 1, text: say }, stage: next, stageChanged: next !== stage,
        question: next === "CODING" ? await this.questionPayload(questionSlug) : null,
        readyToFinish: this.ready(next, all), replayed: false
      };
    } catch (error) {
      // The conversation must not move on a failed turn: the answer is removed so the same one can be sent again.
      await undo();
      if (error instanceof VoiceError) throw error;
      throw new VoiceError(502, "AI_PROVIDER_FAILURE", "The interviewer is unavailable. Try again.");
    }
  }

  private async codingContext(row: any): Promise<Partial<Context>> {
    if (row.stage !== "CODING" || !row.questionSlug) return {};
    const record = await findActive(this.prisma, row.questionSlug);
    return { problem: record as any, code: row.code ? { language: row.language ?? "python", sourceCode: row.code } : null };
  }

  /** Not seen before, then the rating closest to the level's target: the same deterministic ranking interviews use. */
  private async pickQuestion(userId: string, level: Level) {
    const learner = await learnerContext(this.prisma, userId);
    const records = await activeQuestions(this.prisma);
    const ranked = rankQuestions(records as any[], { ...learner.context, targetRating: TARGET_RATING[level] });
    if (!ranked.length) throw new VoiceError(422, "NO_QUESTIONS_AVAILABLE", "No coding questions are available");
    return ranked[0]!.slug as string;
  }

  /** Live code. The latest version is kept (never each keystroke); the interviewer may answer, at most once per interval. */
  async codeEvent(userId: string, id: string, input: { event: "edit" | "run" | "stuck"; language: string; sourceCode: string }) {
    const provider = this.requireAi();
    const row = await this.owned(userId, id);
    if (row.status !== "ACTIVE") throw new VoiceError(409, "VOICE_SESSION_CLOSED", "This interview has ended");
    if (row.stage !== "CODING") throw new VoiceError(409, "VOICE_NOT_CODING", "Code events are accepted only during the coding stage");

    const changed = row.code !== input.sourceCode || row.language !== input.language;
    if (changed) await this.prisma.voiceInterview.update({ where: { id }, data: { code: input.sourceCode, language: input.language, codeUpdatedAt: new Date() } });

    const interval = this.env.VOICE_NUDGE_MIN_INTERVAL_SEC * 1000;
    const recent = row.lastNudgeAt && Date.now() - row.lastNudgeAt.getTime() < interval;
    // Nothing new to react to, too soon since the last reaction, or no budget left: stay silent without asking the model.
    if (recent || (!changed && input.event !== "stuck") || row.aiCalls >= this.env.VOICE_MAX_AI_CALLS) return { reaction: null };
    const turns = await this.turnsOf(this.prisma, id);
    if (turns.at(-1)?.speaker === "CANDIDATE") return { reaction: null }; // an answer is being processed

    // Claim the slot first so two events at once cannot both ask.
    const claimed = await this.prisma.voiceInterview.updateMany({
      where: { id, OR: [{ lastNudgeAt: null }, { lastNudgeAt: { lt: new Date(Date.now() - interval) } }] },
      data: { lastNudgeAt: new Date(), aiCalls: { increment: 1 } }
    });
    if (claimed.count !== 1) return { reaction: null };

    let reply: { say: string; note: string };
    try {
      const record = row.questionSlug ? await findActive(this.prisma, row.questionSlug) : null;
      reply = await this.model(provider, nudgePrompt(this.context(row, turns, { problem: record as any, code: { language: input.language, sourceCode: input.sourceCode } }), input.event), modelNudge, 300);
    } catch {
      return { reaction: null };
    }
    const say = reply.say.trim();
    if (!say) return { reaction: null };
    try {
      const position = (turns.at(-1)?.position ?? 0) + 1;
      await this.prisma.voiceTurn.create({ data: { id: randomUUID(), interviewId: id, position, speaker: "AI", stage: "CODING", text: say } });
    } catch {
      return { reaction: null }; // a candidate answer took that position in the meantime
    }
    return { reaction: say };
  }

  /** Deterministic coding evidence: the judge's own records for this question since the interview began. */
  private async codingEvidence(row: any) {
    if (!row.questionSlug) return { question: null, attempts: [] as unknown[] };
    const record = await findActive(this.prisma, row.questionSlug);
    const attempts = await this.prisma.practiceSubmission.findMany({
      where: { userId: row.userId, questionSlug: row.questionSlug, createdAt: { gte: row.createdAt } }, orderBy: { createdAt: "asc" }, take: 50,
      select: { kind: true, language: true, verdict: true, passedTests: true, totalTests: true, createdAt: true }
    }).catch((error) => { if (isMissingSchema(error)) return []; throw error; });
    return {
      question: record ? { slug: record.slug, title: record.title, difficulty: record.difficulty } : { slug: row.questionSlug },
      attempts: attempts.map((a) => ({ kind: a.kind, language: a.language, verdict: a.verdict, passedTests: a.passedTests, totalTests: a.totalTests, at: a.createdAt }))
    };
  }

  async finish(userId: string, id: string) {
    const row = await this.owned(userId, id);
    if (row.status === "FINISHED" && row.report) return this.reportOf(row, await this.turnsOf(this.prisma, id));
    if (row.status === "ABANDONED") throw new VoiceError(409, "VOICE_SESSION_CLOSED", "This interview was abandoned");
    // One request wins the right to build the report; any other gets the stored one, or is told it is under way.
    const claimed = await this.prisma.voiceInterview.updateMany({ where: { id, userId, status: "ACTIVE" }, data: { status: "FINISHED", stage: "WRAPUP", finishedAt: new Date() } });
    if (claimed.count !== 1) {
      const again = await this.owned(userId, id);
      if (again.report) return this.reportOf(again, await this.turnsOf(this.prisma, id));
      throw new VoiceError(409, "VOICE_REPORT_IN_PROGRESS", "The report is being prepared. Try again shortly.");
    }

    const turns = await this.turnsOf(this.prisma, id);
    const coding = await this.codingEvidence(row);
    const candidateTurns = turns.filter((turn) => turn.speaker === "CANDIDATE").length;
    let generated: ModelReport | null = null;
    if (this.slow && candidateTurns > 0) {
      try {
        generated = await this.model(this.slow, reportPrompt(this.context(row, turns, { code: row.code ? { language: row.language ?? "", sourceCode: row.code } : null }), { coding, candidateTurns }, REPORT_VERSION), modelReport, 3000);
      } catch { generated = null; }
    }
    const attempted = (coding.attempts as unknown[]).length > 0 || !!row.code;
    const scores: Record<string, number | null> = { communication: null, technicalKnowledge: null, problemSolving: null, coding: null };
    if (generated) for (const name of SCORE_NAMES) scores[name] = name === "coding" && !attempted ? null : generated.scores[name];
    const known = Object.values(scores).filter((value): value is number => value !== null);
    // The overall figure is the plain mean of the scores that exist; with none, there is no overall.
    scores.overall = known.length ? Math.round((known.reduce((sum, value) => sum + value, 0) / known.length) * 10) / 10 : null;

    const report = {
      version: REPORT_VERSION,
      status: generated ? "COMPLETED" : "PARTIAL",
      summary: generated?.summary ?? "The written assessment could not be generated. The conversation and the coding results below are complete.",
      scores,
      assessments: generated?.assessments ?? null,
      strengths: generated?.strengths ?? [], concerns: generated?.concerns ?? [], resumeObservations: generated?.resumeObservations ?? [],
      evidenceQuality: generated?.evidenceQuality ?? { level: "LIMITED", notes: ["No AI assessment was produced."] },
      codingResults: coding,
      candidateTurns
    };
    // The personal text goes now, whatever happened above.
    await this.prisma.voiceInterview.update({ where: { id }, data: { report: JSON.parse(JSON.stringify(report)), resumeText: null, jobDescription: null, code: null } });
    return this.reportOf({ ...row, report, finishedAt: new Date() }, turns);
  }

  private reportOf(row: any, turns: any[]) {
    return { report: { ...(row.report as object), transcript: turns.map(publicTurn) } };
  }

  async report(userId: string, id: string) {
    const row = await this.owned(userId, id);
    if (row.status === "ACTIVE") throw new VoiceError(409, "VOICE_REPORT_NOT_READY", "The interview is still in progress");
    if (!row.report) throw new VoiceError(404, "VOICE_REPORT_NOT_FOUND", "There is no report for this interview");
    return this.reportOf(row, await this.turnsOf(this.prisma, id));
  }

  /** Removes the interview with its transcript and report. Safe to repeat. */
  async remove(userId: string, id: string) {
    await this.prisma.voiceInterview.deleteMany({ where: { id, userId } });
    return { deleted: true };
  }
}
