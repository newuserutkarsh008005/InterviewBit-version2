# Expansion plan: five new modes

Status: Aptitude (phases 0 and 1) is built. The other modes are not.

## Decisions so far

| Mode | Includes |
| --- | --- |
| Aptitude | Topic practice, timed mocks, company papers, videos and notes. Sections: quantitative, logical, verbal, data interpretation. Mocks are placement style: a timer per section, optional negative marking, answers after submitting |
| System design | Concept lessons, diagram board, AI interview |
| Frontend | Theory quizzes, live UI builder, JavaScript coding, AI interview |
| Backend | Theory quizzes, SQL practice, API building, AI interview |
| Cloud | Theory quizzes, scenario questions, command practice, AI interview |

Content for the new modes is provided by the project owner.

**Assumption to confirm:** the user picks a mode first (DSA, Aptitude and so on), and each mode has its own home, progress and rating.

## Architecture

DSA stays as it is (`Question`, the judge, interviews). The new modes share one engine beside it.

```
Mode → Skill → Item → Attempt
                 │
   ┌─────────────┼──────────────┬──────────────┐
 Quiz checker  In-browser     Existing       AI (Gemini)
 (server)      runners        code judge     interview, feedback
                 │
       Rating per mode · Mastery · Resources
```

### Tables

| Table | Holds |
| --- | --- |
| `Track` | A mode |
| `Skill` | A section or topic in a mode |
| `Item` | Type, prompt, options, answer, explanation, difficulty, type-specific data (JSON), status |
| `Resource` | Video, note or doc for a skill or item: creator, link, language, priority |
| `Paper` | A mock or company paper: sections, time limits, marking, its items |
| `Attempt` | A user's answer and score |
| `PaperSession` | One run of a paper, with server-side timers |
| `TrackRating`, `SkillMastery` | Progress per mode, separate from the DSA rating |

Item types: `single_choice`, `multi_choice`, `numeric`, `written`, `ui_build`, `js_code`, `sql`, `api_logic`, `diagram`, `command`.

Passages and charts shared by several questions (reading comprehension, data interpretation) are stored once and referenced by those items.

### How each special tool works

| Tool | Approach | Affects rating? |
| --- | --- | --- |
| Quiz and mock | Answers stay on the server until submitted | Yes |
| API building | Logic written as functions (rate limiter, pagination), checked by the existing judge | Yes |
| UI builder | Sandboxed frame in the browser. HTML, CSS and JS first, React later | No |
| JavaScript coding | Tests run in a browser worker, because timers and callbacks don't fit the judge's input/output tests | No |
| SQL practice | SQLite in the browser; result rows are compared | No |
| Command practice | A simulated terminal for a fixed set of Docker, Git and Linux tasks | No |
| Diagram board | Boxes and arrows saved as data; AI comments on them | No |
| AI interview | Extends the existing voice interview with a prompt and rubric per mode | No |

Anything checked only in the browser can be faked, so it never changes a rating. AI feedback never changes a rating.

## Build order

| Phase | Work | Size |
| --- | --- | --- |
| 0 | Tables, import, mode picker, quiz screen, admin editing | Large |
| 1 | Aptitude: practice, resources, mocks, company papers | Large |
| 2 | Theory quizzes for Backend, Cloud, Frontend; Cloud scenarios | Small |
| 3 | AI interview for all four technical modes | Medium |
| 4 | System design lessons and diagram board | Large |
| 5 | Frontend UI builder and JavaScript coding | Medium |
| 6 | SQL practice and API building | Medium |
| 7 | Cloud command practice | Medium |

Each phase ships on its own.

## Content you provide

One file per mode and section, kept **outside the public repository**. CSV or a spreadsheet is fine for quizzes, with these columns:

`skill, type, difficulty, question, option_a, option_b, option_c, option_d, answer, explanation, resource_url, company`

For a first release of Aptitude: about 25 questions in each of the four sections.

Company papers should be your own questions following a company's pattern, not copies of its real test.

## Limits

- Gemini's free quota is shared by hints, evaluations and interviews, so AI interviews need daily caps.
- Database changes to production are applied only after approval.
