# Running Omp Web in Docker

This project ships a production image and a Compose example. The image runs as the unprivileged `node` user, listens on port `30141` inside the container, and includes `bash`, `git` and `openssh-client` for Omp Web's terminal, shell, and Git features. The application itself does not require a Docker-specific environment variable to start; the image supplies its container bind address and port. The Compose example requires a password so the high-privilege UI is not accidentally exposed without authentication.

## Start with Compose

```sh
cp .env.example .env
# Edit .env and set OMP_WEB_PASSWORD to a long, unique secret.
mkdir -p workspace
docker compose up --build -d
```

Open <http://localhost:30141>. The published port is bound to host loopback only. To use another local port, set `OMP_WEB_PORT` in `.env`; the application still listens on `30141` inside the container.

The equivalent Podman command is `podman compose up --build -d` when the Compose provider is installed. To build without Compose, run `podman build -t omp-web .`.

## Persistent and injected volumes

`compose.yaml` deliberately shows two different kinds of mount:

| Container path | Compose example | Why it is used |
| --- | --- | --- |
| `/home/node/.omp/agent` | Named volume `omp-agent-data` | **The primary persistent data mount.** This is omp's default agent directory because the image sets `HOME=/home/node`. It holds sessions/transcripts, model and provider configuration/credentials, extensions and packages, MCP settings/auth, and Omp Web's own agent-scoped state. It must be writable. |
| `/home/node/omp-cwd` | Named volume `omp-cwd-data` | Persists the default new-session directories (`~/omp-cwd/YYYYMMDD`) and files created there. |
| `/workspace` | Bind mount from `WORKSPACE_DIR` | Project files the agent should browse, edit, and run commands in. It must be writable for normal coding use. |

The named agent volume is initialized automatically and persists across container recreation. To use an existing host omp agent directory instead, replace the `omp-agent-data` entry with a bind mount, for example:

```yaml
      - ${HOME}/.omp/agent:/home/node/.omp/agent
```

That bind mount is read/write because Omp Web updates settings, credentials, session data, and other files there. Ensure the container's `node` user can write to the host directory. Do not mount the host agent directory read-only. It contains sensitive provider credentials and grants Omp Web access to them.

Other useful optional mounts, depending on your setup:

- `~/.agents/skills` to `/home/node/.agents/skills` (read-only if skills are only consumed; read/write if you install/manage global skills in the container).
- `~/.ssh` to `/home/node/.ssh` when the agent should clone private repositories over SSH.
- A host project folder to the same absolute path inside the container.
- Additional project directories to their corresponding container paths if sessions/worktrees use them.

Project-local configuration such as `.omp/` and `.agents/` is already included when its project directory is bind-mounted. If you use the default new-session folder (`/home/node/omp-cwd/YYYYMMDD`), mount a separate persistent volume there too, or select a mounted workspace as the session cwd.

### Reopening existing sessions

Session records contain the absolute working-directory path used when they were created. Mounting a host project at `/workspace` does **not** make an old session recorded as `/home/alice/src/project` resolve to `/workspace`. To resume old sessions with their working directories intact, mount each needed host directory at that same absolute path inside the container and retain the same path between runs. Set both `WORKSPACE_DIR` and `WORKSPACE_CONTAINER_DIR` in `.env` to identical absolute paths for a single workspace, for example:

```dotenv
WORKSPACE_DIR=/home/alice/src/project
WORKSPACE_CONTAINER_DIR=/home/alice/src/project
```

The paths that existed on the host when the sessions were created must be mounted into the container. Paths are not rewritten when sessions are imported.

For Podman on SELinux hosts, bind mounts may need a `:Z` label suffix. Rootless Podman/Docker bind mounts also need permissions that let UID 1000 (the image's `node` user) access the files; adjust host ownership or use your engine's user-namespace mapping as appropriate.

### Cloning over SSH

The image ships `ssh`, `ssh-keygen`, `ssh-keyscan` and `ssh-add`, so `git clone git@…` works once the container has a key and the server's host key. To use a key you already have, mount its directory — read-only is enough, but then add the host keys on the host first, because ssh cannot write `known_hosts` there:

```yaml
      - ${HOME}/.ssh:/home/node/.ssh:ro
```

To create one in the container instead, use the terminal; a writable `~/.ssh` is needed, so mount it read/write or generate the key in a mounted folder and point `GIT_SSH_COMMAND` at it:

```sh
mkdir -p ~/.ssh && chmod 700 ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N '' -C 'omp-web'
```

Add the public key to the Git host, and record its host key so the first clone does not stop at an interactive confirmation the agent cannot answer:

```sh
ssh-keyscan github.com >> ~/.ssh/known_hosts
```

SSH refuses a key that other users can read, so a bind-mounted `~/.ssh` must be owned by UID 1000 (the image's `node` user) with mode `700` on the directory and `600` on the private key. Never bake a private key into the image.

## Environment variables

The Compose file explicitly sets the following:

| Variable | Container value / requirement | Purpose |
| --- | --- | --- |
| `PORT` | `30141` | Internal HTTP port. Keep the Compose container port in sync if you change it. |
| `OMP_WEB_HOSTNAME` | `0.0.0.0` | Required for access through the container network; Omp Web's normal non-container default is loopback-only. |
| `OMP_WEB_NO_OPEN` | `1` | Prevents attempts to open a browser in the container. |
| `OMP_WEB_OMP_AGENT_DIR` | `/home/node/.omp/agent` | Explicitly points omp at the persistent agent mount; normally omp resolves `$HOME/.omp/agent` itself. |
| `OMP_WEB_PASSWORD` | Required by the Compose interpolation | Enables browser password login. Use a strong secret. |
| `OMP_WEB_ALLOWED_HOSTS` | Optional, empty by default | Comma-separated, exact proxy/custom hostnames. Set this when a reverse proxy forwards a hostname not otherwise accepted by Omp Web. |
| `OMP_WEB_FRAME_ANCESTORS` | Optional, empty by default | Comma-separated CSP sources of other origins allowed to embed Omp Web in an iframe, for example `https://portal.example`. Unset, only Omp Web's own origin may frame it. |
| `OMP_WEB_SKIP_VERSION_CHECK` | `1` | Disables the Omp Web update check in this deployment. |

There are no model API keys required to start the web server. Configure provider credentials in the Models panel or persist an existing omp agent directory. Provider API requests still require network access unless using a local provider.

Pass other supported variables through the service's `environment:` section. Compose uses `.env` for interpolation; adding a variable there alone does not pass it into the container. See [Docker's environment variable documentation](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/). For example, add this entry alongside the existing environment entries in `compose.yaml`:

```yaml
      OMP_WEB_APP_NAME: ${OMP_WEB_APP_NAME:-Omp Web}
```

Then set `OMP_WEB_APP_NAME=Work Pi` in `.env` and run `docker compose up -d` to recreate the service with the updated environment. `docker compose restart` retains the container's existing environment. Apply the same explicit mapping for the optional variables below:

- `OMP_WEB_APP_NAME`: PWA manifest name.
- `OMP_WEB_IDLE_TIMEOUT_MS`, `OMP_WEB_SHUTDOWN_DEADLINE_MS`, `OMP_WEB_MCP_IDLE_MS`: session/MCP lifecycle timings.
- `PI_CODEMODE_MAX_WORKERS`: Pi code-mode worker limit.
- `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`: outbound proxy configuration.
- `PI_OFFLINE`: disable online model-catalog, plugin and Omp Web update checks.
- `OMP_WEB_DISABLE_MCP`: disable MCP integration.
- `OMP_WEB_PUSH_SUBJECT`: optional Web Push VAPID subject.
- `GITHUB_TOKEN` or `GH_TOKEN`: optional GitHub API token used by skill update checks.
- `OMP_WEB_PERF`, `OMP_WEB_SSE_BACKLOG_LIMIT_BYTES`: performance diagnostics / SSE backpressure tuning.
- `OMP_WEB_WORKTREE_BASE_SUFFIX`: suffix of the folder Omp Web creates worktrees in; see [worktrees.md](worktrees.md).

Refer to the Configuration section of the main README for option defaults and validation details. Never bake passwords or provider tokens into the image.

## Security notes

Omp Web can invoke tools, run shell commands, edit project files, and access the agent credentials in its mounted agent directory. Treat the service as a trusted local application, not a public website. Compose binds the published port to `127.0.0.1`; for remote access, use a trusted HTTPS reverse proxy or VPN, keep password authentication enabled, and configure `OMP_WEB_ALLOWED_HOSTS` for the forwarded hostname. Do not expose plain HTTP to the public internet.

The mounted workspace is writable by the agent. Only mount directories you intend Omp Web to access. Keep the writable agent directory and provider credentials private.

## Images

This repository does not publish prebuilt images. Build the image locally with Docker or `compose.yaml`.
