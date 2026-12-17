# Content files for a learning mode

Copy these four files into a folder **outside this repository**, replace the example rows with your own questions, and upload them in **Admin Console → Modes content** (or `npm run content:import -w backend -- aptitude <folder>`). Keep real answer files out of a public repository.

- `questions.csv` (required): `id` is your own unique id; re-uploading the same id updates that question. `type` is `single_choice`, `multi_choice` or `numeric`. `answer` is the option letter (`b`, or `a,c`) or the number (`12.5` or `3/4`). `difficulty` is `easy`, `medium` or `hard`.
- `passages.csv`: text or a table shared by several questions, referred to by `passage_id`.
- `resources.csv`: videos, notes and articles for a topic. A lower `priority` is shown first.
- `papers.csv`: mock tests and company papers. `minutes` is needed on the first row of each section. With `negative_marking` set to `yes`, a blank `penalty` means a quarter of the marks.

The upload checks every row first and writes nothing if any row is wrong. New questions and tests are drafts until you publish them.
