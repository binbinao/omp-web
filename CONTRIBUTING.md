# Contributing to Omp Web

[中文](./docs/CONTRIBUTING.zh-CN.md)

Omp Web is a local browser UI for the [omp coding agent](https://omp.sh/), with pi's in-process runtime kept behind the same interface. It reads and writes the runtime's own agent directory and configuration (omp's by default, pi's when the pi runtime is selected). Most declined pull requests are well built but fall outside that scope, so please read this page before starting on a feature.

## What Omp Web is for

- **Doing in a browser what a terminal does less well.** Browse sessions by project. Read files, diffs and tool output. Configure models, skills, agents, plugins and MCP servers through forms instead of hand-edited JSON. Use the agent from a phone or from another machine on your network.
- **Behaving like the runtime it drives.** On the omp runtime, omp's own CLI and configuration are the reference; on the pi runtime, pi's CLI, extensions and TUI (`@earendil-works/pi-tui`) are. A session should behave the same in Omp Web and in the runtime it uses.

## Out of scope

These are declined however well they are implemented:

- **Changes to what omp or pi itself does.** This covers the system prompt, tool behavior, prompt template expansion, retries, compaction, and what gets written to session files. Propose these upstream in the runtime's own project.
- **Features that could be an extension.** Examples are scheduled messages, custom commands and new providers. An extension works in the runtime and in Omp Web; scheduled sending is one example.
- **Omp Web-only configuration or extension API.** This means new config files only Omp Web reads, new `ctx.ui.*` options or `extension_ui_request` fields, and new meanings for existing fields. The web client decides how to display what the runtime's protocol already expresses. The one exception is an extension's web card, for a tool or for a command's `ctx.ui.custom()`: two `pi-web/v1/*` messages on pi's event bus, which the pi CLI ignores ([ADR 0008](docs/adr/0008-web-plugins.md)). A field Omp Web's server sets on an event for its own page, which no extension sets or reads (`webCard`), is display, not extension API.
- **IDE or Git client features.** This covers an editor beyond in-place text editing ([ADR 0009](docs/adr/0009-in-place-text-editing.md)), creating files, copying, batch operations on several files, commit history and a second diff view. The file viewer edits one existing text file at a time in a plain textarea, and the file tree's management stops at New folder, Rename, Move (drag) and Delete. Anything more is left to the agent or to your own editor.
- **New subsystems or operating modes.** Examples are schedulers, long-running background agents, UI slots beyond an extension's web card ([ADR 0008](docs/adr/0008-web-plugins.md)), a second "lite" mode, and multi-pane layouts.
- **Visual customization beyond the built-in themes.** That rules out custom themes, skins, chat backgrounds and extra accent colors. Appearance is one of the built-in themes (Light, Mist, Rose, Sand, Lilac, Dark, Pine, Slate, Dusk, Ember, high contrast light or dark, Zenburn, or following the system), plus a few typography settings.
- **More session management.** The sidebar's session management is kept small on purpose: list, pin, archive, rename, fork, delete, and project order. Discuss anything beyond that in an issue first.
- **Patching omp's or pi's private methods or internal state.** These change without notice between releases. Ask the relevant upstream project for an API instead.

## What gets merged easily

- Bug fixes that include reproduction steps on `main` and fix the cause, not the symptom.
- Small UX improvements that need no new setting, especially ones that match the runtime's TUI.
- Better rendering of what the runtime already produces: tool output, Markdown, extension UI.
- Fixes for mobile, PWA, Windows and older Safari.
- Performance work with before-and-after measurements.

## UI rules

- Show each fact once, in the place where the runtime produces it.
- One good default beats a setting. Add a switch only when both choices are common.
- Keep the top bar and the composer quiet. Configuration belongs in Settings.
- Use the existing theme tokens in `app/globals.css`. Do not add new colors.

## Before you open a pull request

- **For a feature, open an issue first** that describes the use case. A quick answer on whether it fits can save you from building it.
- **Keep it to one change per pull request.** Split unrelated fixes into separate ones.
- **For a bug fix, explain how to reproduce it** on `main` and why the change fixes the cause.
- **Run the checks:** `npm test`, `node_modules/.bin/tsc --noEmit`, and `npm run lint`. Do not run `next build` during development (see [AGENTS.md](./AGENTS.md)).
- **Translate new UI text.** Add each key to [every built-in language package](./docs/i18n.md#adding-or-changing-ui-text) with the same placeholders as in English.
- **Read the relevant topic notes.** [AGENTS.md](./AGENTS.md) maps each area of the code to a note in `docs/agents/`. Read the notes for every file you change.
- **Avoid new runtime dependencies.** If one is needed, say why.

A declined pull request does not always mean the idea is rejected. When part of it fits, the closing comment says which part, and that part often comes back later in a narrower form.
