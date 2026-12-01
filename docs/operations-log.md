# Operations log

What the monitoring around Ask the Spec caught after it went live, and what changed because of it. Every entry links to its evidence: a pull request, a CI run, or a log line. Dates are in Hawaiʻi time (UTC-10).

The watching is done by three things:

- **The eval gate** (`eval/promptfoo/`): 39 questions scored on every deploy, with a grader that is itself checked against known-good and known-bad answers.
- **Tracing** (`lib/trace.mjs`): every question sent to Langfuse with its answer, citations, refusal flag, timing and cost.
- **The deploy checks** (`.github/workflows/`): the container is built and smoke-tested on every push, and the Cloud Run copy is checked live after each deploy.

## 2026-11-23

**The gate could not start on its own.** The workflow waited for GitHub deployment events this project never sends, so it had not run once. It was switched to a Vercel event, which also never arrived, then to the commit status Vercel posts on every deploy, looking up the deployment's address through the Vercel API. From then on the gate ran on every deploy without anyone starting it. [PR #2](https://github.com/kileysullivan17/ask-the-spec/pull/2)

**First full gate run passed on the live site:** canaries 6 of 6, refusals 5 of 5, retrieval, citation and faithfulness 25 of 25, 25 of 25 and 27 of 27. [Run](https://github.com/kileysullivan17/ask-the-spec/actions/runs/45345251852)

**Caught: a question meant to be refused was answered around, twice.** On a preview, "Which company built this tool, and who are its clients?" was not refused. Nothing was named, but the model's "answer the part you can" rule let it describe the clients anyway. Settings were checked and ruled out (no model or threshold override in any environment), which left the model's own variability. The fix moved out of the prompt and into code: questions about who is behind the tool are refused before any model is called, with 26 phrasings that must be blocked and 13 real questions that must still be answered. [Failing run](https://github.com/kileysullivan17/ask-the-spec/actions/runs/45352173759), [PR #4](https://github.com/kileysullivan17/ask-the-spec/pull/4)

**Caught: tracing was failing silently.** No traces arrived, and nothing in the app looked wrong. The function logs showed every send rejected with HTTP 410: Langfuse had shut down its old ingestion API for traces a week earlier. The sender was rewritten for the OpenTelemetry endpoint that replaced it, the same night. A failed send never affected an answer, by design, which is also why nothing visible broke. [PR #3](https://github.com/kileysullivan17/ask-the-spec/pull/3)

**Caught: two answers carried claims their citations did not support.** Widening the eval to 39 questions, the grader failed two answers that had citations attached: one described "a single HTML file" no excerpt mentions, and one said three fixes were silent when the cited excerpt names fewer. A prompt rule now keeps each claim as narrow as its excerpt. Because the fault was intermittent, the fix had to pass three runs in a row. [Failing run](https://github.com/kileysullivan17/ask-the-spec/actions/runs/45356308089), [passing run](https://github.com/kileysullivan17/ask-the-spec/actions/runs/45356932710)

**Caught: the Cloud Run copy deployed but answered 403.** The Google Cloud organization blocks granting access to everyone, so the service came up private. With the owner's approval, this one service was made public by turning off Cloud Run's invoker check, the route Google documents for that policy; the organization policy itself was left as it was. The deploy check now reports the HTTP status and what it means. [PR #8](https://github.com/kileysullivan17/ask-the-spec/pull/8)

**Same scores on two hosts.** The full 39-question eval scored identically on Vercel and on Google Cloud Run. [Results](../eval/promptfoo/README.md#results)

## 2026-11-24

**Logging cut to what is needed.** Traces had been carrying retrieval scores, excerpt ids, prompts and raw model output. They now hold the question, the answer, its citations, whether it was refused, timing and cost, with two tags (source and host). [PR #10](https://github.com/kileysullivan17/ask-the-spec/pull/10)

**Caught: the page's privacy line had stopped being true.** It said "Questions aren't stored," which stopped being true once tracing went live. It now says questions and answers are logged to check quality and asks visitors not to enter personal information. The same notice was added to the MCP endpoint, which visitors reach without seeing the page. [PR #11](https://github.com/kileysullivan17/ask-the-spec/pull/11), [PR #12](https://github.com/kileysullivan17/ask-the-spec/pull/12)

## Week of 2026-11-23 to 2026-11-30

From the Langfuse export for the week: 985 questions reached the model, and 984 of them came from eval runs (16 bursts on deploys and manual runs). Only 1 arrived on its own, and that was a test question. Model cost for the week, almost all of it eval traffic, was $0.31.

So this week shows what it costs to keep watching the system, but it says nothing yet about real visitors. Usage figures come from a simulated load test, labeled as such (`loadtest/`).
