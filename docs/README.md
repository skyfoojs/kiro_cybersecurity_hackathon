# SafeQR documentation

Start with the repo-root [README](../README.md) for setup. This folder holds the design.

| File | What it is | Read it when |
|---|---|---|
| [HANDOFF.md](HANDOFF.md) | The spec and single source of truth: idea, layout, architecture, storage, rules, scoring, LLM design, API contract, security, repo structure, demo, **§18 implementation status** | You are changing behaviour or onboarding |
| [feeds-roadmap.md](feeds-roadmap.md) | How threat feeds are downloaded, normalised and looked up, plus the `R-FREEHOST` and `R-CERTMISMATCH` rules. Its **Findings** section lists what was verified and where the build differs | You touch `apps/api/src/sources/feeds/` |
| [diagrams/System-overview-swimlane-v2.svg](diagrams/System-overview-swimlane-v2.svg) | The whole system, lane by lane, without rule names | You want the big picture |
| [diagrams/Rule-based-swimlane-v2.svg](diagrams/Rule-based-swimlane-v2.svg) | Every rule, its weight, the feed lookup, hard overrides and weighted points | You add or tune a rule |
| [diagrams/LLM-based-swimlane-v2.svg](diagrams/LLM-based-swimlane-v2.svg) | Claude's input, facts, the agent loop, the validator and how facts become points | You touch `apps/api/src/llm/` or LLM scoring |
| [archive/NEXTJS_SETUP_PROMPT.md](archive/NEXTJS_SETUP_PROMPT.md) | The one-off prompt that scaffolded the repo. Historical | Almost never |

## Keeping the docs true

- The **diagrams are the source of truth for the flow**. If the code and a diagram disagree, decide which is right, then fix the other.
- When you add a rule, update the rule table in `HANDOFF.md` §7.1 and the rule-based diagram, and note which demo sample triggers it.
- When you change a contract in `packages/shared`, update the matching section of `HANDOFF.md` (§7.3 for LLM facts, §8 for scoring, §9 for the API).
- The SVGs are plain text. Edit them in place, and check they render (open in a browser) before committing.
- Update §18 (status) whenever a stub becomes real or a known mismatch is fixed.
