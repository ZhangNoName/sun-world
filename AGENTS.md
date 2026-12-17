# AGENTS.md

This repository is the source of truth for the Sun World site.

## Project

- Production blog: https://blog.sunworld.site
- Stars homepage: https://sunworld.site
- Stars WWW: https://www.sunworld.site
- API site: https://api.sunworld.site
- Repository: git@github.com:ZhangNoName/sun-world.git
- Primary branch: main
- Server path: /home/lighthouse/blog/sun-world

## Read First

- Read this file, CLAUDE.md, .ai/README.md, README.md, docs/current-state.md, docs/engineering-conventions.md, and docs/agent-handoff.md before making changes.
- For React page or component work, read and use the [Sun World UI skill](.agents/skills/sun-world-ui/SKILL.md) before editing. Search the shared library first and build missing shared controls in `@sun-world/ui` on shadcn New York (Radix UI). Run `node scripts/check-web-ui-library.mjs` after UI changes.
- Project-local instructions override the server-level /home/lighthouse/AGENTS.md contract.
- Keep operational decisions, deploy notes, and gotchas in docs/current-state.md or focused docs under docs/.
- For each substantive Sun World iteration, use [sun-world-blog](.agents/skills/sun-world-blog/SKILL.md) to prepare an update with a category and tags. Assess whether images add information before including them, and record the publication status in the relevant handoff.

## Collaboration Contract

- Treat repository files as the long-term context. Do not rely on chat history as the only memory.
- Use main as the deploy branch. Short-lived feature branches are optional for risky work.
- Prefer small, reviewable changes that match the existing code style.
- Do not run destructive Git commands such as git reset --hard or git push --force unless the user explicitly asks for that exact operation.
- If local and remote branches diverge, stop and report instead of merging, rebasing, resetting, or force-pushing automatically.
- Do not commit secrets, API keys, .env values, certificates, private keys, or passwords.
- Before deployment, check git status and verify the build or the narrowest useful command.

## Project Toolchain

- Project commands must use the package manager and runtime declared by this
  repository, not Codex bundled tooling.
- Prefer `corepack pnpm ...` for manual pnpm commands so `packageManager` and
  `engines.pnpm` are respected.
- When a project script invokes bare `pnpm` internally, make sure the project
  Node/Corepack path has priority over Codex runtime paths in `PATH` before
  running it.
- Codex bundled pnpm is for Codex runtime/plugin support only. It must not
  override this repository's `packageManager` or `engines` requirements.

## Context Handoff

- Chat context is not the source of truth. Persist context in repository docs.
- Use `.ai/README.md` as the AI workspace entrypoint for plans, sync protocol,
  and server resource policy.
- Use `.ai/protocols/agent-pipeline.md` for subagent, Codex, and Claude Code
  communication and handoff rules.
- Use docs/current-state.md for stable environment, domain, service, and deploy state.
- Use docs/agent-handoff.md as the short active handoff entrypoint. Put branch-specific task state in docs/handoff/branches/ and older completed checkpoints in docs/handoff/archive/.
- Keep `docs/` as the durable project documentation root. If agent task context
  is migrated later, use lowercase `.task/` for task state/plans/protocol relay
  and update all read-order references before moving files.
- Update the relevant handoff file before switching between Codex, Claude Code, local manual work, or a long pause. For feature branches, prefer docs/handoff/branches/<branch-slug>.md and keep docs/agent-handoff.md to links and the latest stable checkpoint.
- When archiving handoff notes on any branch other than main, commit the archive update before continuing. On main, keep the archive update reviewable but do not auto-commit unless the user asks.
- When any protocol or agent rule changes, update repository docs first, then
  broadcast the delta to active subagents and include it in the next Claude Code
  / `claude-ds` prompt.
- A handoff update should include: current goal, status, important files touched, commands run, verification result, blockers, and next suggested step.
- Never put secrets, tokens, passwords, private keys, or full env values in any handoff file.

## Build And Deploy

Nginx serves `blog.sunworld.site` from Docker container `my-frontend` on host
port 8081. The apex and WWW homepages serve the separate Stars project.
Use the [frontend workflow and rollback procedure](deploy/frontend/README.md)
for production releases. The legacy daily timer was inactive and masked on
2026-11-19.

## Verification

A production release must verify the running image ID, the blog build manifest and the homepage on local port 8081 and `https://blog.sunworld.site` before discarding the previous container.

For ICP filing compliance, the homepage must show `豫ICP备2024081960号` and link to `https://beian.miit.gov.cn/`.

The [React homepage](apps/web/src/modules/home/pages/HomePage.tsx) places the [filing card](apps/web/src/modules/home/ui/IcpFilingCard.tsx) after the desktop weather card and below the mobile feed. From the repository root, run `corepack pnpm check:web`. After building, it checks the linked filing number in both `apps/web/dist/index.html` and `apps/web/dist/home.html` before JavaScript starts.
