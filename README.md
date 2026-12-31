# Omp Web

[新手入门（简体中文）](./docs/getting-started.zh-CN.md)

A local browser UI for the [omp coding agent](https://omp.sh/): browse and resume conversations, run agent turns, manage models, MCP servers, skills, sub-agents and plugins, and inspect project files — all from your browser. Omp Web is an independent open-source project with two agent runtimes behind the same HTTP, API and SSE surface: the default `omp --mode rpc` child process or pi's in-process agent ([ADR 0010](docs/adr/0010-omp-rpc-runtime.md)).

## 三步跑起来（简体中文）

1. 装好 [omp](https://omp.sh/docs/install)（桌面版已内置 Node.js；如果从源码或 tarball 启动，还需 [Node.js](https://nodejs.org/) 22.19.0 以上）。
2. 从 [GitHub Releases（v0.28.0）](https://github.com/binbinao/omp-web/releases/latest) 下载对应系统的桌面版压缩包并打开（macOS 首次右键 `Omp Web.app` →「打开」；Windows 点「更多信息」→「仍要运行」）；或克隆仓库运行 `npm install && npm run dev`。
3. 浏览器打开 <http://127.0.0.1:30141>，按页面上的「开始使用」走。找不到 `omp` 时首页会直接提示安装与配置方法。

遇到问题看 [新手入门](./docs/getting-started.zh-CN.md#常见问题)。

## Runtimes

Omp Web speaks to two agent runtimes. The environment is read at server start:

| Runtime | Select with | Sessions and config come from |
| --- | --- | --- |
| **omp** (default) | unset, or anything other than `pi` | `omp`'s own directories: sessions, models, MCP, skills, task agents and plugins |
| **pi** (upstream compatible) | `PI_WEB_AGENT_RUNTIME=pi` | pi's `~/.pi/agent` (or `PI_CODING_AGENT_DIR`) |

Under the omp runtime, the settings panels are re-pointed at omp (MCP, Skills, Sub-agents, Plugins read and write omp's files), Settings › Models is a read-only list of omp's own models, and the pi-only controls without an omp equivalent are hidden rather than left pointing at pi's files: session Rename and Fork, steering/follow-up queue modes, notices, the built-in tool switches, the HTTP proxy form, project trust, and pi extension web cards. See [the omp runtime note](docs/agents/omp-runtime.md) for the details.

## Features

- **Session workspace**: browse, resume, search, pin, archive, export, and delete conversations grouped by project, with running state, context usage, cost, and compaction details.
- **Two ways to branch**: **New session** creates an independent session from an earlier message; **Edit from here** branches inside the current session.
- **Reference another session**: type `#` in the composer to include a conversation's transcript as context.
- **Project file tools**: browse and upload files, inspect Git diffs, and preview source, Markdown, images, audio, PDFs, and DOCX with automatic refresh; edit text files in place.
- **Built-in terminal**: a shell in the project directory, following the session.
- **Git worktrees**: switch checkouts from the sidebar while keeping sessions from the same repository grouped together.
- **Models**: pick a session's model from omp's own catalogue in the top bar; change reasoning level and tool preset per session.
- **Default skills out of the box**: ships 30 Chinese engineering & productivity skills from [mattpocock-skills-zh-CN](https://github.com/binbinao/mattpocock-skills-zh-CN) in `.agents/skills/` (synced via `scripts/sync-default-skills.sh`), with recommended skills surfaced first in the `/` menu.
- **Beginner-friendly onboarding & safety**: automatic startup `omp` check (`/api/omp/status`) with recovery guidance, clickable starter prompts and quick-action tips in empty sessions, and a browser/terminal warning when exposed beyond `127.0.0.1` without `PI_WEB_PASSWORD`.
- **Settings**: MCP servers (enable/disable, add, test, undo), skills (hide/show), sub-agents (create, edit, enable), plugins (install, update, enable, remove) — all against omp's own configuration under the omp runtime.
- **English, Simplified Chinese, Traditional Chinese, Korean, Russian, and Arabic UI**: follows the browser language; change it under Settings → General → Language.

## Quick Start

Omp Web requires an `omp` binary on your `PATH` (`omp --version`).

### Option 1: Desktop app (recommended — bundled Node.js, still requires `omp`)

Download the latest archive from [GitHub Releases](https://github.com/binbinao/omp-web/releases/latest):

| Platform | Download |
| --- | --- |
| **macOS (Apple Silicon)** | [`Omp-Web-macos-arm64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-arm64.zip) |
| **macOS (Intel)** | [`Omp-Web-macos-x64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-macos-x64.zip) |
| **Windows (x64)** | [`Omp-Web-windows-x64.zip`](https://github.com/binbinao/omp-web/releases/latest/download/Omp-Web-windows-x64.zip) |

First launch (unsigned builds):
- **macOS**: right-click `Omp Web.app` → **Open**
- **Windows**: click **More info** → **Run anyway**

### Option 2: From source (requires Node.js 22.19.0+)

```bash
git clone https://github.com/binbinao/omp-web.git
cd omp-web
npm install
npm run dev
```

### Option 3: Release tarball / `npx` (requires Node.js 22.19.0+)

Run the prebuilt `.tgz` asset attached to [GitHub Releases](https://github.com/binbinao/omp-web/releases/latest) directly:

```bash
npx https://github.com/binbinao/omp-web/releases/download/v0.28.0/binbinao-omp-web-0.28.0.tgz
```

> Publishing `@binbinao/omp-web` to the npm registry is automated in `.github/workflows/release.yml` once `NPM_TOKEN` is configured; after publishing, `npx @binbinao/omp-web` can be used directly.

Omp Web runs at [http://127.0.0.1:30141](http://127.0.0.1:30141). To run against pi instead, set `PI_WEB_AGENT_RUNTIME=pi`.

To leave omp's runtime for pi's own install, or point at another omp binary or state directory:

| Environment variable | Purpose |
| --- | --- |
| `PI_WEB_AGENT_RUNTIME` | Defaults to `omp`; set `pi` to fall back to pi's in-process runtime |
| `PI_WEB_OMP_BINARY` | Path to an `omp` executable other than the one on `PATH` |
| `PI_WEB_OMP_AGENT_DIR` | omp's state directory, when not its default |

## Configuration

Startup options of the dev server (a command-line option overrides its environment variable):

| Option or environment variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | Server port | `30141` |
| `PI_WEB_HOSTNAME` | Bind hostname | `127.0.0.1` |
| `PI_WEB_NO_OPEN=1` | Do not open a browser automatically | Browser opens |
| `PI_WEB_ALLOWED_HOSTS` | Other hostnames the server answers to, such as a reverse proxy's, comma-separated | Unset |
| `PI_WEB_PASSWORD` | Password to sign in with; API clients use Basic Auth with username `pi` | No password |
| `PI_WEB_IDLE_TIMEOUT_MS` | Milliseconds before an idle session closes; `0` keeps it open | `600000` (10 min) |

### Remote access

Anyone who can reach Omp Web can run commands on your computer through the agent. Bind to a non-loopback address only with a long random password, and only on a network you trust:

```bash
PI_WEB_PASSWORD='a-long-random-password' PI_WEB_HOSTNAME=0.0.0.0 npm run dev
```

The password does not encrypt the connection. Over the internet, use HTTPS through a reverse proxy or a VPN; add the proxy's hostname to `PI_WEB_ALLOWED_HOSTS`.

## Development

```bash
npm install
npm run dev
```

Run the common checks with:

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

Do not run `next build` or `npm run build` during normal development: it writes to `.next/` and can interfere with the development server. Leave builds for release work.

Before starting on a feature, read [Contributing](./CONTRIBUTING.md) for what is in scope and the pull request checklist. The development notes live in [AGENTS.md](./AGENTS.md), with per-area notes in `docs/agents/`.

## Repository Layout

```text
app/             Next.js UI and API routes
components/      React UI components
hooks/           Client state and interaction hooks
lib/             Session, agent, model, file, Git, and security logic
lib/omp-rpc/     The omp runtime: wire, transport, projections, command map
public/          Static assets and PWA files
bin/             CLI entrypoint and launch option parsing
packaging/       Desktop app packaging scripts and launchers (macOS and Windows)
scripts/         Maintenance scripts (including default skills sync)
.agents/skills/  Bundled default skills (mattpocock-skills-zh-CN)
docs/            User and contributor guides
docs/agents/     Development notes, one per area
docs/adr/        Architecture decision records
site/            The home page
demo/            Frozen static browser demo (see demo/README.md)
```

## License

[MIT](./LICENSE). Forked from [Pi Web](https://github.com/agegr/pi-web) (MIT).
