# tasks — the execution contract

Five tools that make "done" mean "proven": `task_plan`, `task_focus`, `task_update`,
`task_evidence`, `task_complete`. Each call becomes one event; `reducer.ts` is the only
place that decides whether the event is allowed.

Vendored from **pi-tasks 0.3.1** (MIT, <https://github.com/nczz/pi-tasks>), which carries
twelve tools and an LLM-based semantic assessment. The state machine, the evidence gates,
and the ordering rules are its design; the simplifications below are this host's.

## Why a copy instead of the package

The package draws its own TUI widget through `ctx.ui.setWidget`/`setStatus`, which this
page cannot show, and it hides its tools behind the host allowlist. Owning the code lets the
page read the same state the model is gated by.

## What changed, and why

| Upstream | Here | Reason |
|---|---|---|
| 12 tools (list/next/granularity/decompose/decision/checkpoint) | 5 | Without decomposition there is no dead-end state to escape; the page renders the list, so `task_list` and `task_next` are redundant with `task_focus`. |
| Semantic assessment of every plan step and passing evidence | removed | Two extra model calls per step. The structural gates (order, evidence, quality, completion) stay; only the "is this step atomic" judgement is gone. |
| `decompositionStatus` / granularity contract | removed | Every step is created atomic. `expectedOutput` is still required, `evidenceRequired` is forced on, and `allowedActions` stays capped at three. |
| `task.snapshot` before compaction, `snapshot`/`decision` events | removed | Replay reads the branch, which compaction does not truncate; after compaction the model re-reads the contract with `task_focus`. |
| English contract text, upstream wording | Chinese | The model already works in Chinese with this host's other tools and prompts. |

Ids, event shape, and the branch-replay approach are unchanged, so a session written by an
older build still replays (unknown event types are skipped with a notice).

## Files

- `model.ts` — state and event types, the limits a rejection quotes.
- `reducer.ts` — the gates. Read this first.
- `store.ts` — replay from the session branch, append + persist.
- `render.ts` — the text the model reads (step lock, links, next permitted call).
- `tools.ts` — the five tool definitions.
- `index.ts` — the inline extension: replay on start/tree, publish to the page.
- `project.ts` — the projection the page reads (`UiTask` in `contract/events.ts`).

## Updating

Re-read upstream's `docs/IMPLEMENTATION_SPEC.md` and diff `reducer.ts` against
`dist/src/reducer.js` in the tarball. Keep the gate wording when porting a fix: the model
reads these messages as instructions.
