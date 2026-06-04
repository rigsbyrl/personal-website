---
name: design-agentic-workflow
description: Design agentic workflows for Claude Code. Use when asked to design, plan, decompose, architect, or build a workflow, automation, or agentic process. Covers jobs-to-be-done decomposition, workflow components (instructions, plans, files, tools, skills, permissions, review gates, deliverables, automations), multi-agent handoffs, evaluation frameworks, and implementation backlogs.
---

Design agentic workflows for Claude Code by decomposing business processes into jobs-to-be-done and mapping each job to the Claude Code building blocks that make it reliable, reviewable, and operational.

## Workflow Design Process

### Step 1 — Decompose the business process

Start by identifying the **jobs-to-be-done** (JTBD):

1. Ask: "What outcome does this process deliver, and who depends on it?"
2. Break the process into atomic jobs — each job has one owner, one trigger, and one output.
3. Identify which jobs require judgment (→ Claude handles) vs. approval (→ human gate) vs. execution (→ tool call).
4. Draw the dependency graph: which jobs must complete before others can start?

Output: a **job map** — a numbered list of jobs with owner (Claude / human / system), trigger, and expected output.

---

### Step 2 — Map jobs to Claude Code building blocks

For each job, decide which building blocks are needed:

#### Instructions
The operating rules Claude Code follows for this workflow. Write them as a system prompt or CLAUDE.md section. Include:
- Goal and success criteria
- Constraints (what Claude must NOT do)
- Output format requirements
- Escalation rules (when to stop and ask a human)

#### Plans
A step-by-step breakdown of the job written so a human reviewer can audit it. Plans are produced by Claude before execution and reviewed at a human gate before proceeding. Format:
```
1. [Step] — [why this step exists] — [expected output]
2. ...
```

#### Files
Enumerate every file the workflow touches:
- **Source materials** — inputs Claude reads (docs, data, configs)
- **Templates** — structured starting points Claude fills in
- **Artifacts** — outputs Claude produces (reports, code, summaries)
- **Mock inputs** — test fixtures used during development and evaluation

#### Tools / Plugins
List each integration Claude is allowed to call. For each tool specify:
- Name and endpoint
- Read vs. write vs. execute
- Rate limits or quota concerns
- What happens if the tool is unavailable (fallback or halt)

#### Skills
Reusable instructions that encode domain logic, formatting standards, or coding patterns. Skills are invoked by name. For each skill:
- Name (becomes the slash command)
- When to invoke it (trigger condition)
- What it enforces (the constraint it encodes)

#### Permissions
Define explicit boundaries using a permission matrix:

| Resource | Read | Create | Modify | Execute | Delete |
|---|---|---|---|---|---|
| `<path or system>` | ✓/✗ | ✓/✗ | ✓/✗ | ✓/✗ | ✓/✗ |

Map these directly to Claude Code `settings.json` `allow` / `deny` rules.

#### Human Review Gates
A gate is a checkpoint where a human must inspect output before Claude proceeds. Define each gate with:
- **Trigger** — what Claude produces that surfaces the gate
- **Reviewer** — who reviews (role, not name)
- **Decision** — approve / reject / revise
- **Timeout** — what happens if no response within N hours
- **Artifact** — what the reviewer sees (diff, summary, rendered output)

#### Deliverables
The final outputs the workflow must produce. For each deliverable:
- Format (Markdown report, CSV, JSON, slide deck, Asana tasks, PR, etc.)
- Destination (file path, API endpoint, tool)
- Acceptance criteria (what makes it "done")

#### Automations
Once the workflow is validated manually, define the automation:
- Trigger (schedule, webhook, PR event, manual slash command)
- Recurrence or one-shot
- Success notification
- Failure escalation path

---

### Step 3 — Design multi-agent handoffs

For workflows that span multiple agents or tasks:

1. **Define agent boundaries** — each agent owns a coherent set of jobs. Don't split a job across agents.
2. **Specify the handoff contract** — what data (files, structured output, context summary) one agent passes to the next.
3. **Handle failure at the boundary** — if agent B never starts or crashes, what does agent A do?
4. **Avoid shared mutable state** — agents communicate via files or explicit message passing, not in-memory globals.

Handoff template:
```
Agent A → Agent B
  Trigger: <event or output from A>
  Payload: <file path or structured schema>
  On failure: <retry / escalate / halt>
```

---

### Step 4 — Build an evaluation framework

Define how you know the workflow is working before enabling automation:

| Dimension | Metric | How to measure | Threshold |
|---|---|---|---|
| Correctness | Output matches expected | Diff against golden output | 0 regressions |
| Completeness | All deliverables produced | File existence check | 100% |
| Latency | End-to-end time | Wall clock per run | < N minutes |
| Human gate rate | % runs requiring intervention | Gate trigger count / total runs | < 20% |
| Cost | Token usage per run | Claude API usage logs | < $X per run |

Run the workflow against mock inputs before enabling automation. The evaluation framework becomes the acceptance test for the implementation backlog.

---

### Step 5 — Generate the implementation backlog

Produce a backlog with these columns: **Item**, **Type**, **Status**, **Depends on**, **Notes**.

Types: `build` | `configure` | `test` | `review` | `operationalize`

Example backlog structure:

```
## Implementation Backlog: <Workflow Name>

### Build
- [ ] Write CLAUDE.md instructions for <job>
- [ ] Create skill: /run-<skill-name>
- [ ] Create file templates: <list>
- [ ] Configure tool permissions in settings.json
- [ ] Build mock input fixtures for evaluation

### Configure
- [ ] Set up automation trigger (<cron / webhook / event>)
- [ ] Configure human review gate notifications
- [ ] Set permission matrix in .claude/settings.json

### Test
- [ ] Run workflow against mock inputs
- [ ] Verify all deliverables produced
- [ ] Confirm human gates fire correctly
- [ ] Measure latency and cost per run

### Review
- [ ] Stakeholder review of sample outputs
- [ ] Security review of permissions matrix
- [ ] Confirm escalation paths work

### Operationalize
- [ ] Enable automation trigger
- [ ] Monitor first N live runs
- [ ] Document known edge cases in CLAUDE.md
- [ ] Schedule periodic evaluation reviews
```

---

## Output Format

When designing a workflow, produce these artifacts in order:

1. **Job Map** — numbered list, one job per line
2. **Component Inventory** — one section per building block, populated only where applicable
3. **Multi-agent diagram** (if >1 agent) — ASCII flow or Mermaid
4. **Evaluation framework table**
5. **Implementation backlog** — grouped by type, checkboxes

---

## Constraints

- Do not design a workflow that writes to production systems without at least one human review gate.
- Permissions must be explicit — "Claude can read everything" is not a permission definition.
- Every automation must have a documented failure escalation path.
- Skills invoked in a workflow must exist or be listed as backlog items to build.
- Deliverables must have acceptance criteria — "a good report" is not criteria.
