# To do

Most important first. Use the hub for real work for two weeks before starting anything under **Later**.

## Next

In this order. Each one is a separate PR.

1. [ ] **Try each provider with a real key,** and fix whatever differs from the tests. Start with Groq
2. [ ] **Use LM Studio's local models** as well as Ollama's, with the same rule that private projects never leave the computer
3. [ ] **Sources and code folders:** add PDFs, slides and web pages, or link a repo. Find the parts that matter on this computer and send only those, so small free limits are enough
4. [ ] **Today page and Continue**
5. [ ] **Practice:** quizzes, and bringing back what I got wrong
6. [ ] **Claude Pro and ChatGPT** as choices in the picker

The sections below have the details.

## Open it and get to work

The goal: open the hub, pick something, and be working within ten seconds.

**Opening it**

- [ ] Start at login and open from the Dock like a normal app, with no terminal
- [ ] A setup screen that checks each key and Ollama, and says what to fix

**Knowing what to do**

- [ ] A **Today** page: the next step in each project
- [ ] **Continue** goes back to the last chat, with one line on where it stopped
- [ ] **What should I do next?** suggests three things from the notes, with reasons
- [ ] Type a thought from any screen and file it under a project later

**Doing it**

- [ ] **Start** on a task opens a chat with the task, notes and right files already loaded
- [ ] Link a project to its code folder, and choose files for a model to read
- [ ] Open the project's folder in VS Code, Claude Code, Codex or OpenCode with one click
- [ ] Keyboard shortcuts: switch project, new chat, find anything

**Stopping**

- [ ] **Done for now** drafts the notes and the next step, ready to approve

## Study, practice and research

A course or research topic is a project, so it gets the same notes, chats and model picker.

**Shared by all three**

- [ ] Add PDFs, slides, notes and web pages to a project as sources
- [ ] Answers point to the page they came from, and say when the sources don't cover something

**Study**

- [ ] Explain a topic from my own course material, then ask me to explain it back
- [ ] Turn a lecture into short notes and flashcards that I approve before they're saved
- [ ] Exam dates and what each one covers, shown on the Today page

**Practice**

- [ ] Quizzes and problem sets made from my sources, with hints before answers
- [ ] Bring back what I got wrong at growing intervals (spaced repetition)
- [ ] Coding practice that runs my code against tests instead of asking a model if it's right
- [ ] Show weak topics from my results, and practice those first

**Research**

- [ ] A reading list for each question, with status and my own notes on each paper
- [ ] Search papers through free services such as arXiv and Semantic Scholar
- [ ] Compare papers in a table: question, method, result, limits
- [ ] Citations come only from saved sources, never from a model's memory
- [ ] Export citations as BibTeX

## Use plans I already pay for

Hub runs each company's own command-line tool, already signed in. It never copies or stores a login.

- [ ] Claude Pro, through Claude Code (`claude -p`)
- [ ] ChatGPT, through Codex (`codex exec`)
- [ ] Show in the picker which account answers. Auto uses a plan only if I turn that on
- [ ] Remove `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` when starting these tools, so they can't bill an API account by mistake
- [ ] Start them in an empty folder with no permission to edit files or run commands
- [ ] Claude Enterprise: check the organization's rules first. If allowed, only for projects marked as belonging to it

## Tack

**Waiting for:** Tack's first production release, meaning a GitHub release tagged `v1.0.0` or later. The automatic Mac build doesn't count. Until then its data format can still change, so nothing above should depend on it.

Tack stays the only place tasks are stored. The hub reads and changes them there, and keeps no list of its own.

Needed in Tack first. Both are on [its v1.0.0 checklist](https://github.com/lttjiong/tack/blob/main/TODO.md#before-v100):

- [ ] A key per device, so the hub can be removed without replacing the key everywhere
- [ ] A documented, stable way for other apps to read, add and finish tasks

Then in the hub:

- [ ] Connect with a pairing code, and disconnect in one click
- [ ] Match each project to a Tack list
- [ ] Show what's due on the Today page and in each project
- [ ] Add a task from a chat, and finish one from the hub
- [ ] **Start** on a Tack task opens a chat with that task loaded
- [ ] Use tasks in **What should I do next?**
- [ ] Send exam dates and practice sessions to Tack as tasks
- [ ] Tasks follow the project's Private setting, so a private project's tasks never reach an online model
- [ ] The hub keeps working when Tack can't be reached

## Tidying up

- [ ] Delete and rename chats and projects

## Later

- [ ] Search across projects
- [ ] Log speed and quality for each model, and let Auto choose by task
- [ ] Reuse answers to repeated questions
- [ ] Use it from a phone, with a sign-in

## Done

- [x] Chat with a model picker, and switch in the middle of a chat
- [x] Auto moves to the next free model at a limit
- [x] Notes for each project, with drafts I approve
- [x] Private projects that only local models can read
- [x] Demo with pretend models
- [x] Server moved from JavaScript to Python
- [x] The look of my website

## Not doing

- A coding agent of its own. OpenCode already does that well.
