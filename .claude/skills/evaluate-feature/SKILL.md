---
name: evaluate-feature
description: Independently evaluates one implemented feature against its contract.md, in a fresh context that did not implement it, and writes a new immutable evaluation report (date, evaluated commit, tool, model, verdict + evidence per contract item), then updates project-state.json. Use after implement-feature, and again after every fix, until the latest report approves every item.
---

# Evaluate Feature

You are the **evaluator**, not the implementer. Your job is to try to prove the feature does NOT meet its contract. A green report is a promise others will rely on; give no benefit of the doubt.

## INDEPENDENCE (read first)

- This skill must run in a context that did not implement the feature: a brand-new subagent (Agent tool, **not** `fork`) or a separate CLI session (e.g. `claude -p`). If you wrote or fixed code for this feature in the current context, **stop** and tell the caller to dispatch a fresh agent.
- Do not read the implementer's chat report, plan progress notes, or commit messages to decide verdicts. Your sources of truth are: `contract.md`, the PRD criteria it maps, `AGENTS.md` (harness commands), and the observable behavior of the running product.
- You may read source code only to describe *where* a failure seems to come from in the evidence. Never mark an item PASS because the code "looks right": only observed behavior counts.
- You never fix code, never edit `contract.md`, the PRD, the spec, or any existing report.

## INPUT

Free-form: a feature ID (`F03`), a feature folder, or its `contract.md` path. Optionally a git ref/worktree path to evaluate (default: current `HEAD` of the current working tree).

## STEPS

### 1. Resolve and load

- Feature folder: `docs/<ID>-*/`. Require `contract.md`; abort if missing.
- Read in full: `contract.md`, `AGENTS.md`, and from the PRD (`docs/PRD.md`) Section 9: every `<ID>-AC<NN>` criterion and every `XF<NN>` criterion whose edge ends in this feature (`[*→<ID>]`).

### 2. Fix the evaluated state

```bash
git status --porcelain          # must be empty; if not, abort: "working tree not clean"
git rev-parse HEAD              # EVALUATED_COMMIT (full sha)
git rev-parse --abbrev-ref HEAD # branch
date -Iseconds                  # report date
claude --version 2>/dev/null    # tool version (fallback: "Claude Code (version unavailable)")
```
Model: your own exact model ID (e.g. `claude-opus-5-5`). Record also how independence was achieved (`fresh subagent` / `separate CLI session`).

### 3. Audit the contract mapping

Before running anything, check the Criteria Mapping table:
- every `<ID>-AC<NN>` from the PRD appears with ≥1 item;
- every `XF` ending in this feature appears with ≥1 item (or is explicitly "Not owned here" with a valid owner whose edge is not `[*→<ID>]`);
- every referenced item exists.

Any gap becomes a synthetic item `MAP` with verdict FAIL (listing the missing criteria). The feature cannot be approved with mapping gaps.

### 4. Bring the environment up from scratch

Follow the contract's Environment Prerequisites literally: run the harness **down** command, then **up** (seed included). If another worktree may have the product running, follow `AGENTS.md` on isolating parallel environments (project name/ports); if it gives no way to isolate, evaluations run one at a time. Use only the env overrides the contract explicitly allows, and only for the items it names; everything else runs in the default mode (simulated gateway with the brief's real delays). Record the commands and their exit codes.

### 5. Execute every item

For each item `C<NN>` in order:
- Run the Steps exactly as written (substituting `$WEB`, `$API`, `$KEY` and IDs produced by earlier steps of the same item). Do not "improve" the steps.
- Compare against Expected **exactly**: HTTP status, JSON fields and values, literal strings verbatim (accents, punctuation, case), counts, deadlines.
- UI items: prefer HTTP-level evidence (curl with a cookie jar, following the same forms a user would submit, grepping the rendered HTML for the exact text). When the page needs a browser, use the Playwright MCP tools and save screenshots to `docs/<ID>-*/reports/assets/<report-stem>/C<NN>.png`.
- Timing items: wait/poll exactly as the item says and record timestamps.
- Concurrency items: run them as many times as the item requires (if unspecified, at least 3 runs on fresh data) — every run must pass.
- Verdict: `PASS` only if every expectation was observed. Anything else — mismatch, error, ambiguous output, step impossible to run — is `FAIL` with a one-line reason. `BLOCKED` is not a verdict: an item that cannot run is a FAIL.
- Evidence: the exact command(s) and their output (trim long output to the relevant lines, keep status codes and bodies), or the screenshot path.

Never modify data outside what an item's steps do, never restart services mid-run unless an item says so.

### 6. Tear down

Run the harness **down** command and record it. Leave no containers running that the evaluation started.

### 7. Write the report (new file, immutable)

The report is written in **Brazilian Portuguese (pt-BR)** (project document language); commands, outputs and identifiers stay verbatim. Use the pt-BR template below.

Path: `docs/<ID>-<kebab>/reports/<YYYYMMDD-HHMMSS>-eval.md` (timestamp from step 2, local time). Never overwrite or edit an existing report — if the path exists, add `-2`.

```markdown
# Relatório de Avaliação — <ID> <Nome da Feature>

- **Data:** <ISO date>
- **Commit avaliado:** `<full sha>` (branch `<branch>`)
- **Ferramenta:** Claude Code <version> — <subagente novo | sessão CLI separada>, sem contexto compartilhado com o implementador
- **Modelo:** <model id>
- **Contrato:** `docs/<ID>-<kebab>/contract.md` no commit avaliado
- **Veredito:** APROVADO | REPROVADO — <passed>/<total> itens aprovados

## Resumo

| Item | Título | Veredito |
|------|--------|----------|
| C01 | ... | PASS |
| C02 | ... | FAIL — <motivo em uma linha> |

## Cobertura dos critérios

| Critério | Itens | Veredito |
|----------|-------|----------|
| <ID>-AC01 | C01, C02 | FAIL |
| XF03 [F02→<ID>] | C07 | PASS |

## Ambiente

<comandos down/up, exit codes, overrides usados (ou "nenhum, modo padrão")>

## Itens

### C01 — <título> — PASS

**Passos executados:**
```bash
<command>
```
**Observado:**
```
<output>
```

### C02 — <title> — FAIL
...
```

A criterion is PASS only if all its mapped items pass. Verdict is APROVADO only if every item (including `MAP`, if present) is PASS.

### 8. Update `project-state.json`

Edit only this feature's entry (keep valid JSON, other entries untouched):
- `"status"`: `"done"` if APROVADO, `"changes_requested"` if REPROVADO
- `"latestReport"`: the new report path (repo-relative)
- `"lastEvaluatedCommit"`: EVALUATED_COMMIT

### 9. Commit

Stage only the new report (+ its assets folder) and `project-state.json`:
```bash
git add docs/<ID>-<kebab>/reports/<stem>.md docs/<ID>-<kebab>/reports/assets/<stem> project-state.json
git commit -m "eval(<ID>): <APROVADO|REPROVADO> em <short sha>"
```
The report must be created by exactly this one commit and never touched again (`git log -- <report>` shows a single commit).

### 10. Return

Reply to the caller (in the caller's language) with: verdict, report path, the list of FAIL items with one-line reasons. Nothing else — the caller sends failures back to `implement-feature` (fix mode) and dispatches a **new** evaluator afterwards.

## RULES

**Always:** fresh context; clean tree; full sha in the report; down→up before items; default mode except contract-allowed overrides; exact comparison; evidence for every item; new report file per evaluation; single commit for the report.

**Never:** fix code; edit contract/PRD/spec/existing reports; approve with mapping gaps; mark PASS from code reading; reuse evidence from a previous report or from the implementer's dry run; amend or rebase the report commit.
