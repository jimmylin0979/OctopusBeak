## Agent skills

### Issue tracker

Issues and PRDs live in GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default five triage labels. An issue gets `ready-for-agent` only after every owner decision is answered in its `## Owner decisions` section. See `docs/agents/triage-labels.md`.

### PR evidence

Every PR description carries the issue, checked acceptance criteria, test evidence, and screenshots for UI changes; CI fails a PR without them. See `docs/agents/pr-evidence.md`.

### Review findings

A review finding that a lint rule, test, or CI script could catch goes in an `auto-check-candidate` issue. See `docs/agents/review-findings.md`.

### Domain docs

Single-context layout with root `CONTEXT.md` and `docs/adr/`. See `docs/agents/domain.md`.

## Documentation map

Use [docs/README.md](docs/README.md) to find the authoritative source for each kind of project information and to apply its document lifecycle rules.
