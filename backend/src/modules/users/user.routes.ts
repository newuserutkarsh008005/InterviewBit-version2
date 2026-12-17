import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, isMissingSchema, pageShape, paginate, parse, FeatureUnavailableError } from "../../common/http.js";
import { loadAttempts, solveSummary, streaks } from "../analytics/activity.js";
import { activeQuestions, companiesOf, difficultyOf, taxonomyOf } from "../questions/bank.js";

/** The only account fields a client ever receives. */import { JUDGED_LANGUAGES } from "../execution/judge.js";

export const publicUser = (user: any) => ({
  id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl, bio: user.bio ?? null, role: user.role,
  status: user.status, rating: user.rating, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt
});

export const DEFAULT_PREFERENCES = { language: "python", theme: "system", editorFontSize: 14, defaultDurationSec: 3600, weeklyGoal: 5, emailContestReminders: true, emailStreakReminders: true, emailAnnouncements: true };
const preferenceShape = {
  language: z.enum(JUDGED_LANGUAGES),
  theme: z.enum(["system", "light", "dark"]),
  editorFontSize: z.number().int().min(10).max(24),
  defaultDurationSec: z.number().int().min(300).max(7200),
  weeklyGoal: z.number().int().min(1).max(100),
  emailContestReminders: z.boolean(),
  emailStreakReminders: z.boolean(),
  emailAnnouncements: z.boolean()
};
const preferenceSchema = z.strictObject(preferenceShape).partial();

const profileSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  bio: z.string().trim().max(500).nullable(),
  avatarUrl: z.string().url().max(500).startsWith("https://").nullable()
}).partial().refine((value) => Object.keys(value).length > 0, "Nothing to update");

const unavailable = (error: unknown): never => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("This feature needs a database migration that has not been applied");
  throw error;
};
/** Preferences share a row with the practice settings; clients only see their own. */
const visible = (data: any) => { const { practiceSettings: _hidden, ...rest } = data ?? {}; return { ...DEFAULT_PREFERENCES, ...rest }; };

export function createUserRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const stored = (userId: string) => prisma.userPreference.findUnique({ where: { userId } }).catch(unavailable);

  router.get("/me", auth, (req, res) => { res.json({ data: publicUser(req.user) }); });

  router.patch("/me", auth, csrf, async (req, res) => {
    const data = parse(res, profileSchema, req.body);
    if (!data) return;
    res.json({ data: publicUser(await prisma.user.update({ where: { id: req.user!.id }, data })) });
  });

  // Uploading an image needs file storage, which is not set up; an avatar can be set by URL with PATCH /users/me.
  router.delete("/me/avatar", auth, csrf, async (req, res) => {
    res.json({ data: publicUser(await prisma.user.update({ where: { id: req.user!.id }, data: { avatarUrl: null } })) });
  });

  router.get("/me/preferences", auth, async (req, res) => { res.json({ data: visible((await stored(req.user!.id))?.data) }); });

  router.patch("/me/preferences", auth, csrf, async (req, res) => {
    const changes = parse(res, preferenceSchema, req.body);
    if (!changes) return;
    const userId = req.user!.id;
    const data = { ...((await stored(userId))?.data as object ?? {}), ...changes };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.json({ data: visible(data) });
  });

  // Replaces every preference: anything not sent returns to its default.
  router.put("/me/preferences", auth, csrf, async (req, res) => {
    const body = parse(res, z.strictObject(preferenceShape).partial(), req.body);
    if (!body) return;
    const userId = req.user!.id;
    const practiceSettings = ((await stored(userId))?.data as any)?.practiceSettings;
    const data = { ...body, ...(practiceSettings && { practiceSettings }) };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.json({ data: visible(data) });
  });

  router.get("/me/statistics", auth, async (req, res) => {
    const userId = req.user!.id;
    const [attempts, interviews] = await Promise.all([
      loadAttempts(prisma, userId),
      prisma.interview.groupBy({ by: ["status"], where: { userId }, _count: true })
    ]);
    const summary = solveSummary(attempts);
    res.json({
      data: {
        rating: (req.user as any).rating,
        memberSince: (req.user as any).createdAt,
        questionsAttempted: summary.attempted.size,
        questionsSolved: summary.solved.size,
        officialSubmissions: summary.submissions,
        accuracy: summary.accuracy,
        interviews: Object.fromEntries(interviews.map((row) => [row.status, row._count])),
        streak: streaks(attempts)
      }
    });
  });

  router.get("/me/bookmarks", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const rows = await prisma.bookmark.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" } }).catch(unavailable);
    const bank = new Map((await activeQuestions(prisma)).map((record) => [record.slug, record]));
    // A bookmark on a question that is no longer published is hidden, not deleted.
    const items = rows.filter((row) => bank.has(row.questionSlug)).map((row) => {
      const record = bank.get(row.questionSlug)!;
      return { slug: record.slug, title: record.title, difficulty: difficultyOf(record), rating: record.rating ?? null, topic: taxonomyOf(record).topic, bookmarkedAt: row.createdAt };
    });
    res.json({ data: paginate(items, query.page, query.limit) });
  });

  router.get("/me/companies", auth, async (req, res) => {
    const [rows, records] = await Promise.all([prisma.userCompany.findMany({ where: { userId: req.user!.id }, orderBy: { companySlug: "asc" } }).catch(unavailable), activeQuestions(prisma)]);
    res.json({ data: rows.map((row) => ({ slug: row.companySlug, questionCount: records.filter((record) => companiesOf(record).includes(row.companySlug)).length, addedAt: row.createdAt })) });
  });

  // Replaces your target companies. Only companies that have stored questions can be chosen.
  router.put("/me/companies", auth, csrf, async (req, res) => {
    const body = parse(res, z.strictObject({ companies: z.array(z.string().min(1).max(100)).max(20) }), req.body);
    if (!body) return;
    const known = new Set((await activeQuestions(prisma)).flatMap(companiesOf));
    const unknown = [...new Set(body.companies)].filter((slug) => !known.has(slug));
    if (unknown.length) return fail(res, 422, "UNKNOWN_COMPANY", "Some companies have no stored questions", { unknown });
    const userId = req.user!.id;
    const companies = [...new Set(body.companies)];
    await prisma.$transaction([prisma.userCompany.deleteMany({ where: { userId } }), prisma.userCompany.createMany({ data: companies.map((companySlug) => ({ userId, companySlug })) })]).catch(unavailable);
    res.json({ data: { companies } });
  });

  /* Everything stored about you, except credentials and tokens. */
  router.get("/me/export", auth, async (req, res) => {
    const userId = req.user!.id;
    const optional = <T>(work: PromiseLike<T>, empty: T) => Promise.resolve(work).catch((error) => (isMissingSchema(error) ? empty : Promise.reject(error)));
    const [preferences, interviews, submissions, practiceSessions, practiceSubmissions, ratings, topics, subtopics, patterns, bookmarks, companies, notifications, focus, revisions, deletion, behaviour, snapshots, stressScores, aiEvaluations, leaderboard, trackRatings, itemAttempts, tests] = await Promise.all([
      stored(userId),
      prisma.interview.findMany({ where: { userId }, include: { reports: true, questions: { include: { question: { select: { slug: true } } } } }, orderBy: { createdAt: "asc" } }),
      prisma.codeSubmission.findMany({ where: { userId }, include: { interviewQuestion: { select: { interviewId: true, question: { select: { slug: true } } } } }, orderBy: { createdAt: "asc" } }),
      optional(prisma.practiceSession.findMany({ where: { userId } }), []), optional(prisma.practiceSubmission.findMany({ where: { userId } }), []),
      prisma.userRatingHistory.findMany({ where: { userId } }),
      prisma.userTopicMastery.findMany({ where: { userId }, include: { Topic: { select: { slug: true } } } }),
      prisma.userSubtopicMastery.findMany({ where: { userId }, include: { Subtopic: { select: { slug: true } } } }),
      prisma.userPatternMastery.findMany({ where: { userId }, include: { Pattern: { select: { slug: true } } } }),
      optional(prisma.bookmark.findMany({ where: { userId } }), []), optional(prisma.userCompany.findMany({ where: { userId } }), []),
      optional(prisma.notification.findMany({ where: { userId } }), []), optional(prisma.focusSession.findMany({ where: { userId } }), []),
      optional(prisma.practiceRevision.findMany({ where: { userId } }), []), optional(prisma.dataDeletionRequest.findUnique({ where: { userId } }), null),
      // Browser focus events reported during Stress interviews, and the latest editor contents saved for each question.
      optional(prisma.behaviourEvent.findMany({ where: { userId }, orderBy: [{ interviewId: "asc" }, { sequenceNumber: "asc" }] }), []),
      optional(prisma.interviewQuestionSnapshot.findMany({ where: { interviewQuestion: { interview: { userId } } }, include: { interviewQuestion: { select: { interviewId: true, question: { select: { slug: true } } } } } }), []),
      optional(prisma.stressMetric.findMany({ where: { userId }, orderBy: { calculatedAt: "asc" } }), []),
      optional(prisma.aiEvaluation.findMany({ where: { userId }, orderBy: { requestedAt: "asc" } }), []),
      optional(prisma.leaderboardPreference.findUnique({ where: { userId } }), null),
      optional(prisma.trackRating.findMany({ where: { userId }, select: { rating: true, track: { select: { slug: true } } } }), []),
      optional(prisma.attempt.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { response: true, correct: true, createdAt: true, item: { select: { externalId: true } } } }), []),
      // without the snapshot, which holds the answers
      optional(prisma.paperSession.findMany({ where: { userId }, orderBy: { startedAt: "asc" }, select: { status: true, score: true, answers: true, startedAt: true, finishedAt: true, paper: { select: { title: true } } } }), [])
    ]);
    res.setHeader("Content-Disposition", 'attachment; filename="interviewbit-export.json"');
    res.json({
      data: {
        exportedAt: new Date().toISOString(), profile: publicUser(req.user), preferences: preferences?.data ?? null,
        interviews: interviews.map(({ questions, ...row }) => ({ ...row, userId: undefined, questions: questions.map(({ question, ...item }) => ({ ...item, questionSlug: question.slug })) })),
        submissions: submissions.map(({ interviewQuestion, ...row }) => ({ ...row, interviewId: interviewQuestion.interviewId, questionSlug: interviewQuestion.question.slug })),
        practiceSessions, practiceSubmissions, ratingHistory: ratings,
        mastery: { topics: topics.map(({ Topic, ...row }) => ({ ...row, slug: Topic.slug })), subtopics: subtopics.map(({ Subtopic, ...row }) => ({ ...row, slug: Subtopic.slug })), patterns: patterns.map(({ Pattern, ...row }) => ({ ...row, slug: Pattern.slug })) },
        modes: { ratings: trackRatings, attempts: itemAttempts, tests },
        bookmarks, targetCompanies: companies, notifications, focusSessions: focus, revisions, deletionRequest: deletion,
        leaderboardPreference: leaderboard && { visible: leaderboard.visible, leaderboardName: leaderboard.leaderboardName, updatedAt: leaderboard.updatedAt },
        aiEvaluations: aiEvaluations.map(({ userId: _owner, lockedUntil: _lease, ...row }) => row),
        stressScores: stressScores.map(({ userId: _owner, ...row }) => row),
        behaviourEvents: behaviour.map(({ userId: _owner, ...row }) => row),
        codeSnapshots: snapshots.map(({ interviewQuestion, ...row }) => ({ ...row, interviewId: interviewQuestion.interviewId, questionSlug: interviewQuestion.question.slug }))
      }
    });
  });

  /* Records the request. Nothing is deleted here: an operator processes it, so the response says so. */
  router.delete("/me/data", auth, csrf, async (req, res) => {
    const userId = req.user!.id;
    const request = await prisma.dataDeletionRequest.upsert({ where: { userId }, create: { userId }, update: {} }).catch(unavailable);
    res.status(202).json({ data: { status: request.status, requestedAt: request.requestedAt, note: "Your request is recorded. No data has been deleted yet; it will be removed when the request is processed." } });
  });

  return router;
}
