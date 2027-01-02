import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { mock } from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { McpConfig, McpConfigView } = await jiti.import("./McpConfig.tsx");
const { ConfigSidebarGroupSwitch } = await jiti.import("./SettingsUi.tsx");
const { enLocale } = await jiti.import("@/lib/i18n/messages/en.ts");
const source = await readFile(new URL("./McpConfig.tsx", import.meta.url), "utf8");
const helperSource = await readFile(new URL("./mcp-config-helpers.ts", import.meta.url), "utf8");
const displaySource = await readFile(new URL("../lib/mcp-server-display.ts", import.meta.url), "utf8");
const apiTypesSource = await readFile(new URL("../lib/api-types.ts", import.meta.url), "utf8");

const h = React.createElement;
const messages = enLocale.messages;

function render(element) {
  return renderToStaticMarkup(h(I18nProvider, null, element));
}

function decode(html) {
  return html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** The text of the markup, tags dropped, entities decoded. */
function text(html) {
  return decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function server(overrides = {}) {
  return {
    name: "github",
    scope: "global",
    sourcePath: "/Users/me/.omp/agent/mcp.json",
    configKey: "key",
    enabled: true,
    validated: true,
    envNames: [],
    headerNames: [],
    usesOAuth: false,
    commandFields: [],
    variableReferences: [],
    masked: false,
    ...overrides,
  };
}

const globalFile = { scope: "global", path: "/Users/me/.omp/agent/mcp.json", exists: true, problems: [] };
const projectFile = { scope: "project", path: "/Users/me/repo/.omp/mcp.json", exists: true, problems: [] };
const trusted = { requiresTrust: true, trusted: true, decision: true, decisionPath: "/Users/me/repo", inherited: false };
const untrusted = { requiresTrust: true, trusted: false, decision: null, inherited: false };

function overview(overrides = {}) {
  return {
    mcp: { available: true },
    codemode: { sandbox: { state: "available" }, builtinDisabled: false, preference: "automatic" },
    files: [globalFile],
    servers: [],
    ...overrides,
  };
}

const stdioServer = server({
  name: "lint",
  transport: "stdio",
  exposure: "direct",
  command: "npx",
  args: ["-y", "@acme/lint-mcp", "--api-key=••••"],
  cwd: "tools",
  envNames: ["NODE_ENV", "LINT_TOKEN"],
  commandFields: [{ kind: "env", name: "LINT_TOKEN" }],
  masked: true,
});

const httpServer = server({
  name: "github",
  transport: "http",
  exposure: "codemode",
  url: "https://api.example.com/mcp",
  headerNames: ["Authorization"],
  variableReferences: [{ kind: "header", name: "Authorization", variables: ["GITHUB_TOKEN"] }],
});

function view(props = {}) {
  return render(h(McpConfigView, {
    cwd: null,
    load: { state: "loaded", data: overview({ servers: [httpServer, stdioServer] }) },
    selected: null,
    refreshing: false,
    embedded: true,
    onSelect() {},
    onRefresh() {},
    onClose() {},
    ...props,
  }));
}

/** The opening tag of the sidebar row whose accessible name starts with `name`. */
function row(html, name) {
  return decode(html).match(new RegExp(`<button[^>]*aria-label="${name}[^"]*"[^>]*>`))?.[0];
}

test("under the omp runtime there is no Code mode, and the servers still list", () => {
  const data = overview({ servers: [httpServer, stdioServer] });
  delete data.codemode;
  const html = view({ load: { state: "loaded", data } });
  const shown = text(html);
  assert.ok(!row(html, "Code mode"), "no Code mode row without codemode info");
  assert.match(row(html, "github"), /aria-label="github: On"/);
  assert.match(row(html, "lint"), /aria-label="lint: On"/);
  assert.match(shown, /2 of 2 servers turned on/);
});
test("without a project only the global file is listed without a Code mode row", () => {
  const html = view();
  const shown = text(html);
  assert.ok(!shown.includes(messages["skills.scope.project"]), "no Project group without a project");
  assert.match(decode(html), /class="config-sidebar-group-label-text">global</);
  assert.ok(!row(html, "Code mode"), "Code mode row removed");
  assert.match(row(html, "github"), /aria-label="github: On"/);
  assert.match(shown, /2 of 2 servers turned on/);
});

test("with a project, its group comes first and every row names its state", () => {
  const data = overview({
    files: [globalFile, projectFile],
    servers: [
      server({ name: "shared", transport: "http", url: "https://a.example/mcp", shadowedByProject: true }),
      server({ name: "off", transport: "http", url: "https://b.example/mcp", enabled: false }),
      server({ name: "shared", scope: "project", sourcePath: projectFile.path, transport: "stdio", command: "node", replacesGlobal: true }),
      server({ name: "legacy", scope: "project", sourcePath: projectFile.path, invalidError: "bad config", url: "https://old/sse" }),
    ],
    project: { cwd: "/Users/me/repo" },
  });
  const html = view({ cwd: "/Users/me/repo", load: { state: "loaded", data } });
  const markup = decode(html);
  assert.ok(markup.indexOf(">project<") < markup.indexOf(">global<"));
  // Each heading holds its n/m count and the group switch, on only while every server is.
  assert.match(markup, /<span class="config-sidebar-group-count">1\/2<\/span><button type="button" role="switch" aria-checked="false" aria-label="Turn on every global server"/);
  const projectSwitch = markup.match(/<span class="config-sidebar-group-count">2\/2<\/span>(<button[^>]*>)/)?.[1];
  assert.match(projectSwitch, /aria-checked="true" aria-label="Turn off every project server"/);
  assert.doesNotMatch(projectSwitch, /disabled=""/);
  assert.match(row(html, "shared: On"), /aria-label="shared: On"/);
  assert.match(row(html, "shared: Replaced"), /aria-label="shared: Replaced by the project's server"/);
  assert.match(row(html, "off"), /aria-label="off: Turned off in the file"/);
  assert.match(row(html, "legacy"), /aria-label="legacy: Invalid"/);
  for (const badge of ["off", "refused"]) {
    assert.match(markup, new RegExp(`class="mcp-sidebar-badge is-[a-z]+">${badge}<`), badge);
  }
  assert.ok(!markup.includes("This project is not trusted"));
});

test("a stdio server's detail shows its masked command line, folder, env names and !command fields", () => {
  const html = view({ selected: "global\0lint" });
  const shown = text(html);
  const markup = decode(html);
  assert.match(markup, /<div class="config-detail-title">lint<\/div>/);
  // The Command label says it runs over stdio: no Transport row repeats it.
  assert.doesNotMatch(shown, /Transport/);
  assert.match(markup, /<div class="config-detail-grid-label">Command<\/div><div class="config-detail-grid-value is-mono mcp-config-code">npx -y @acme\/lint-mcp --api-key=••••<\/div>/);
  assert.match(shown, /Working directory tools/);
  assert.match(markup, /<code class="mcp-config-chip">NODE_ENV<\/code><code class="mcp-config-chip">LINT_TOKEN<\/code>/);
  // Names only: the values stay in the file.
  assert.doesNotMatch(shown, /Values are not shown here/);
  assert.match(shown, /Shell commands Runs a shell command on every connection: env LINT_TOKEN/);
  assert.match(markup, /<option value="direct" selected="">direct<\/option>/);
  assert.match(shown, /Every tool's full declaration goes with every request: the most tokens\./);
  assert.match(shown, /File ~\/\.omp\/agent\/mcp\.json/);
  assert.match(shown, /Parts that look like secrets are hidden\./);
  // Headers and sign-in belong to HTTP servers.
  assert.doesNotMatch(shown, /Headers|Sign-in/);

  // What the entry does not set is left out: no working directory, no env names.
  const plain = text(view({ selected: "global\0lint", load: { state: "loaded", data: overview({ servers: [{ ...stdioServer, cwd: undefined, envNames: [] }] }) } }));
  assert.doesNotMatch(plain, /Working directory|Environment|None/);
});

test("an HTTP server's detail shows its URL, header names, the variables it sends and how it signs in", () => {
  const shown = text(view({ selected: "global\0github" }));
  assert.match(shown, /URL https:\/\/api\.example\.com\/mcp/);
  assert.match(shown, /Headers Authorization Host variables/);
  assert.match(shown, /Host variables Sends environment variables of the computer running Omp Web to this server on every connection: GITHUB_TOKEN in header Authorization/);
  // Its Authorization header is how it signs in, which the Headers row already says; the URL label says HTTP.
  assert.doesNotMatch(shown, /Sign-in|Transport/);
  assert.match(shown, /Only the server's name and summary are listed; Code mode scripts search for its tools\./);
  assert.doesNotMatch(shown, /Working directory|Environment/);

  const oauth = (signedIn) => text(view({
    selected: "global\0notion",
    load: { state: "loaded", data: overview({ servers: [server({ name: "notion", transport: "http", url: "https://n/mcp", usesOAuth: true, signedIn })] }) },
  }));
  assert.match(oauth(true), /Sign-in Signed in\./);
  assert.match(oauth(false), /Sign-in Not signed in\./);
  assert.match(oauth(undefined), /Sign-in Unknown: mcp-auth\.json cannot be read\./);

});

test("a refused entry shows why, and nothing it would run or send", () => {
  const refused = server({
    name: "bad",
    invalidError: "\"sse\" transport is not supported",
    url: "https://old/sse",
    commandFields: [{ kind: "header", name: "X" }],
    variableReferences: [{ kind: "header", name: "X", variables: ["SECRET"] }],
  });
  const shown = text(view({ selected: "global\0bad", load: { state: "loaded", data: overview({ servers: [refused] }) } }));
  assert.match(shown, /Status Invalid This entry is invalid, so it never connects: "sse" transport is not supported/);
  assert.doesNotMatch(shown, /Shell commands|Host variables|Sign-in/);

  const password = text(view({
    selected: "global\0pw",
    load: { state: "loaded", data: overview({ servers: [server({ name: "pw", transport: "http", url: "https://x/mcp", webPasswordField: { kind: "header", name: "Authorization" } })] }) },
  }));
  assert.match(password, /Status Refused: references OMP_WEB_PASSWORD References OMP_WEB_PASSWORD\. Omp Web refuses to connect it/);
});

test("repository text is shown with its hidden characters escaped", () => {
  const sneaky = server({ name: "safe\u202Ejs.revres", scope: "project", sourcePath: projectFile.path, transport: "stdio", command: "node", args: ["a\nb"], envNames: ["A\u200BB"] });
  const html = view({
    cwd: "/Users/me/repo",
    selected: "project\0safe\u202Ejs.revres",
    load: { state: "loaded", data: overview({ files: [globalFile, projectFile], servers: [sneaky], project: { cwd: "/Users/me/repo", trust: trusted } }) },
  });
  assert.ok(!/[\n\u202E\u200B]/.test(html), "no raw newline, override or zero-width space reaches the markup");
  assert.match(decode(html), /"a\\u\{000A\}b"/);
  assert.match(decode(html), /safe\\u\{202E\}js\.revres/);
  assert.match(text(html), /Holds invisible or control characters/);
});

test("MCP being off, a refused project folder, and file problems are said above and below the list", () => {
  const off = text(view({ load: { state: "loaded", data: overview({ mcp: { available: false, reason: "operator-disabled", error: "x" } }) } }));
  assert.match(off, /MCP is off: OMP_WEB_DISABLE_MCP is set where Omp Web runs\./);
  const internals = text(view({ load: { state: "loaded", data: overview({ mcp: { available: false, reason: "internals-unavailable", error: "x", detail: "cannot find module" } }) } }));
  assert.match(internals, /cannot load the SDK's MCP modules\. .* cannot find module/);
  const builtin = text(view({ load: { state: "loaded", data: overview({ mcp: { available: false, reason: "builtin-disabled", error: "x", settingsPath: "/Users/me/.pi/agent/settings.json" } }) } }));
  assert.match(builtin, /the extensions setting in ~\/\.pi\/agent\/settings\.json turns off builtin:mcp/);

  const projectError = view({
    cwd: "/Users/me/gone",
    load: { state: "loaded", data: overview(), projectError: { error: "cwd must be a directory", reason: "cwd-not-directory" } },
  });
  assert.match(text(projectError), /This project's servers are not listed: The project folder no longer exists or is not a folder\./);
  assert.match(decode(projectError), /class="mcp-sidebar-group-empty">Not listed</);

  const broken = view({
    load: {
      state: "loaded",
      data: overview({ files: [{ ...globalFile, problems: [{ reason: "unparsable", error: "Unexpected token } in JSON at position 9 (line 1 column 10)" }] }] }),
    },
  });
  const shown = text(broken);
  assert.match(decode(broken), /class="config-footer-status-summary is-error">1 file problem</);
  assert.match(shown, /~\/\.omp\/agent\/mcp\.json The file is not valid JSON, so none of its servers load\. Unexpected token \} in JSON at position 9/);
  assert.match(decode(broken), /class="mcp-sidebar-group-empty">Not listed: see the file problem below</);
  // The detail pane agrees: the servers are hidden by the problem, not missing.
  assert.match(shown, /No servers could be listed: see the file problems below\./);
  assert.doesNotMatch(shown, /No MCP servers yet/);
});

test("MCP being off is said once, above the list: the server's pane points at that notice", () => {
  const html = view({
    selected: "global\0web",
    load: { state: "loaded", data: overview({
      mcp: { available: false, reason: "internals-unavailable", error: "x", detail: "cannot find module" },
      servers: [server({ name: "web", transport: "http", url: "https://x/mcp", usesOAuth: true, signedIn: false, validated: false })],
    }) },
  });
  const shown = text(html);
  assert.equal(shown.match(/MCP is off:/g)?.length, 1);
  assert.match(shown, /Servers cannot be changed here while MCP is off\./);
  assert.doesNotMatch(shown, /MCP is off on this Omp Web server/);
  assert.doesNotMatch(shown, /Listed unchecked/);
  const noticeId = noticeIdOf(html, "MCP is off");
  assert.ok(decode(html).split(`aria-describedby="${noticeId}"`).length - 1 >= 3, "Test, Remove and Sign in point at the notice");
});

test("a dangling project link needs no trust, so only the footer speaks of it", () => {
  const dangling = { ...projectFile, problems: [{ reason: "link-dangling", error: "a symbolic link to nothing" }] };
  const html = view({
    cwd: "/Users/me/repo",
    load: { state: "loaded", data: overview({
      files: [globalFile, dangling],
      project: { cwd: "/Users/me/repo", trust: { requiresTrust: false, trusted: true, decision: null, inherited: false } },
    }) },
  });
  const shown = text(html);
  assert.doesNotMatch(shown, /not trusted/);
  assert.match(shown, /1 file problem/);
});

test("the container renders with the page's trust status and handler without fetching anything itself", () => {
  assert.match(text(render(h(McpConfig, { cwd: "/Users/me/repo", trust: untrusted, onTrustProject() {}, onClose() {}, embedded: true }))), /Loading\.\.\./);
});

test("the notices above the list sit together in their own box, right before the split view", () => {
  const html = decode(view({
    load: { state: "loaded", data: overview({ servers: [httpServer], hostInactive: { owner: "/ext/other-mcp.ts", cwd: "/Users/me/repo", updatedAt: 1 } }) },
    undo: { scope: "global", name: "lint", path: globalFile.path, token: "t", expiresInMs: 60_000, undoing: false },
  }));
  const notices = html.match(/<div class="mcp-config-notices">([\s\S]*?)<\/div><div class="config-split-view">/);
  assert.ok(notices, "the notices sit in one box right before the split view");
  assert.equal((notices[1].match(/role="status" class="config-notice/g) ?? []).length, 2);
});

test("a selected row renders with the ref attached as a plain button: the ref is not an attribute", () => {
  assert.match(view({ selected: "global\0github" }), /<button type="button" aria-label="github: [^"]+" aria-current="page" class="config-sidebar-item">/);
});

test("loading, a failed load and an empty listing each say so", () => {
  assert.match(text(view({ load: { state: "loading" } })), /Loading\.\.\./);
  const denied = decode(view({ load: { state: "failed", error: { error: "Access denied", reason: "cwd-denied" } } }));
  assert.match(denied, /<div role="alert" class="config-sidebar-message is-error">Could not read the MCP settings\. Omp Web may not read this folder\.<\/div>/);
  // Nothing to translate for an internal failure: its diagnostic is the reason.
  assert.match(text(view({ load: { state: "failed", error: { error: "EACCES: permission denied", reason: "internal" } } })), /Could not read the MCP settings\. EACCES: permission denied/);
  // A load that never answered ends with a way out, never "Loading..." for good.
  assert.match(
    text(view({ load: { state: "failed", error: { error: "GET /api/mcp did not answer within 15000 ms", timedOut: true } } })),
    /Could not read the MCP settings\. Omp Web did not answer in time\. Press Refresh to try again\./,
  );
  const empty = text(view({ load: { state: "loaded", data: overview() } }));
  assert.match(empty, /No MCP servers yet\. Servers in ~\/\.omp\/agent\/mcp\.json and in a project's \.omp\/mcp\.json appear here\./);
  assert.match(empty, /global No servers/);
  assert.doesNotMatch(empty, /0 of 0/);
  assert.match(text(view({ selected: "global\0gone" })), /Select a server\./);
  assert.match(decode(view({ refreshing: true })), /<button type="button" disabled="" class="config-button config-button-secondary config-button-default">Refresh<\/button>/);
});

/** The Code mode switch's buttons, by label, with whether each is pressed and disabled. */
function codemodeOptions(html) {
  const group = decode(html).match(/<div role="group" aria-label="Code mode"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(group, "the Code mode switch is rendered");
  return [...group.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attributes, label]) => ({
    label,
    pressed: /aria-pressed="true"/.test(attributes),
    disabled: /disabled=""/.test(attributes),
    describedBy: attributes.match(/aria-describedby="([^"]+)"/)?.[1],
  }));
}

function codemodeView(info, props = {}) {
  return view({ selected: "codemode", load: { state: "loaded", data: overview({ codemode: info, ...props.data }) }, ...props.view });
}

test("the container shows that it is loading before the first answer", () => {
  assert.match(text(render(h(McpConfig, { cwd: null, onClose() {}, embedded: true }))), /Loading\.\.\./);
});

/** The Built-in tools switch's buttons, by label, with whether each is pressed and disabled. */
function modeOptions(html) {
  const group = decode(html).match(/<div role="group" aria-label="Built-in tools"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(group, "the mode switch is rendered");
  return [...group.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attributes, label]) => [
    label,
    /aria-pressed="true"/.test(attributes),
    /disabled=""/.test(attributes),
  ]);
}

test("every string the panel shows is translated", () => {
  const literal = (text) => [...text.matchAll(/\bt\("([^"]+)"/g)].map((match) => match[1]);
  const quoted = (text) => [...text.matchAll(/"((?:mcp|i18n|skills|settings)\.[\w.-]+)"/g)].map((match) => match[1]);
  const problemReasons = [...apiTypesSource.slice(
    apiTypesSource.indexOf("export type McpConfigFileProblemReason"),
    apiTypesSource.indexOf("export interface McpConfigFileProblem "),
  ).matchAll(/\| "([a-z-]+)"/g)].map((match) => match[1]);
  const reasonCodes = [...apiTypesSource.slice(
    apiTypesSource.indexOf("export type McpRefusalReason"),
    apiTypesSource.indexOf("export interface McpErrorResponse"),
  ).matchAll(/\| "([a-z-]+)"/g)].map((match) => match[1]).filter((code) => code !== "internal");
  const keys = [
    ...literal(source),
    ...quoted(source),
    ...quoted(helperSource),
    ...quoted(displaySource),
    ...problemReasons.map((reason) => `mcp.fileProblem.${reason}`),
    ...reasonCodes.map((code) => `mcp.reason.${code}`),
    "mcp.transport.stdio",
    "mcp.transport.http",
  ];
  assert.ok(literal(source).length >= 40);
  for (const key of keys) assert.equal(typeof messages[key], "string", `${key} is missing from en.ts`);
  // No English sentence is written into the markup itself.
  assert.doesNotMatch(source, />\s*[A-Z][a-z]+(?: [a-z]+){2,}[.:]?\s*</);
});

/** The selected server's exposure dropdown: its opening tag, and each option with whether it is selected. */
function exposureSelect(html) {
  const markup = decode(html);
  const match = markup.match(/(<select[^>]*class="mcp-add-input mcp-exposure-select"[^>]*>)([\s\S]*?)<\/select>/);
  assert.ok(match, "the Tools row holds the exposure dropdown");
  return {
    tag: match[1],
    options: [...match[2].matchAll(/<option value="([^"]+)"( selected="")?>([^<]*)<\/option>/g)].map(([, value, selected, label]) => ({ value, selected: Boolean(selected), label })),
  };
}

test("a server's Tools row chooses its exposure, saying in one line what each costs", () => {
  const select = exposureSelect(view({ selected: "global\0github" }));
  assert.match(select.tag, /aria-label="How github's tools reach the model"/);
  assert.doesNotMatch(select.tag, /disabled/);
  assert.deepEqual(select.options, [
    { value: "codemode", selected: true, label: "Code mode (default)" },
    { value: "deferred", selected: false, label: "tool search" },
    { value: "direct", selected: false, label: "direct" },
    { value: "hidden", selected: false, label: "hidden" },
  ]);
  // The description of the chosen exposure describes the dropdown.
  const describedBy = select.tag.match(/aria-describedby="([^"]+)"/)[1];
  assert.match(decode(view({ selected: "global\0github" })), new RegExp(`<span id="${describedBy}" class="mcp-config-line">Only the server's name and summary are listed`));
  const shown = text(view({ selected: "global\0github" }));
  assert.match(shown, /Tools Code mode \(default\) .*? Only the server's name and summary are listed; Code mode scripts search for its tools\. File/);
  assert.doesNotMatch(shown, /toolExposure/);

  // toolExposure rules are named and kept.
  const off = text(view({
    selected: "global\0github",
    load: { state: "loaded", data: overview({ servers: [{ ...httpServer, enabled: false, exposure: "deferred", toolExposureCount: 2 }] }) },
  }));
  assert.match(off, /needs no Code mode\. Rules in toolExposure \(2\) keep their own exposure\./);

  // Behind tool search, while -builtin:tool-search turns it off, only Code mode scripts reach the tools.
  const noSearch = (toolSearchDisabled) => text(view({
    selected: "global\0github",
    load: { state: "loaded", data: overview({ servers: [{ ...httpServer, exposure: "deferred" }], toolSearchDisabled }) },
  }));
  assert.match(noSearch({ settingsPath: "/Users/me/.pi/agent/settings.json" }),
    /needs no Code mode\./);
  assert.doesNotMatch(noSearch({}), /Code mode scripts/);
  assert.doesNotMatch(noSearch(undefined), /tool-search/);

  // A refused entry has no exposure to choose.
  const refused = view({ selected: "global\0bad", load: { state: "loaded", data: overview({ servers: [server({ name: "bad", invalidError: "x" })] }) } });
  assert.doesNotMatch(refused, /mcp-exposure-select/);
});

test("the exposure dropdown waits like a switch, and points at why it cannot be changed", () => {
  // The group fixture's servers, validated, so each has an exposure.
  const validated = (props = {}) => writeView({
    ...props,
    data: { servers: groupOverview().servers.map((item) => ({ ...item, exposure: "codemode" })), ...props.data },
  });
  // While any change is on its way it waits; the one for this server says it is saving.
  const saving = validated({ view: { busy: "exposure:global\0docs" } });
  assert.match(exposureSelect(saving).tag, /disabled=""/);
  assert.match(decode(saving), /<span class="mcp-exposure-choice"><select[^>]*>[\s\S]*?<\/select><span role="status" class="mcp-config-line is-dim">Saving…<\/span><\/span>/);
  assert.match(exposureSelect(validated({ view: { busy: "switch:global\0pw" } })).tag, /disabled=""/);
  assert.doesNotMatch(exposureSelect(validated()).tag, /disabled/);
  // Where no change may be written, it points at the notice that says why.
  const html = validated({ data: { mcp: { available: false, reason: "operator-disabled", error: "x" } } });
  const select = exposureSelect(html);
  assert.match(select.tag, /disabled=""/);
  assert.equal(detailControls(html).note, undefined, "the notice above the list says it");
  assert.match(select.tag, new RegExp(`aria-describedby="[^"]* ${noticeIdOf(html, "MCP is off")}"`));
});

/** The id of the notice above the list that starts with `start`. */
function noticeIdOf(html, start) {
  const id = decode(html).match(new RegExp(`<div id="([^"]+)" role="status" class="config-notice[^"]*">(?:<[^>]+>)*${start}`))?.[1];
  assert.ok(id, `a notice starts with ${start}`);
  return id;
}

/** The opening tags of the selected server's Remove button and switch, and the note under them. */
function detailControls(html) {
  const markup = decode(html);
  // The note is there only when the controls cannot be used, or under -builtin:mcp.
  const actions = markup.match(/<div class="config-detail-actions">([\s\S]*?)<\/div><\/div>(?:<div id="([^"]+)" class="config-detail-heading-note">([^<]*)<\/div>)?/);
  assert.ok(actions, "the detail header holds Remove and the switch");
  const [, buttons, noteId, note] = actions;
  return {
    remove: buttons.match(/<button[^>]*class="config-button config-button-danger[^"]*"[^>]*>([^<]*)<\/button>/),
    toggle: buttons.match(/<button type="button" role="switch"[^>]*>/)?.[0],
    noteId,
    note,
  };
}

const groupOverview = (overrides = {}) => overview({
  files: [globalFile, projectFile],
  servers: [
    server({ name: "docs", transport: "http", url: "https://docs/mcp" }),
    server({ name: "pw", transport: "http", url: "https://pw/mcp", enabled: false, webPasswordField: { kind: "header", name: "Authorization" } }),
    server({ name: "repo", scope: "project", sourcePath: projectFile.path, transport: "stdio", command: "node" }),
  ],
  project: { cwd: "/Users/me/repo", trust: trusted },
  ...overrides,
});

function writeView(props = {}) {
  return view({ cwd: "/Users/me/repo", load: { state: "loaded", data: groupOverview(props.data) }, selected: "global\0docs", ...props.view });
}

test("a server's detail switches it and removes it, with no note while both work", () => {
  const { remove, toggle, note } = detailControls(writeView());
  assert.equal(remove[1], "Remove");
  assert.doesNotMatch(remove[0], /disabled/);
  assert.match(toggle, /aria-checked="true" aria-label="Turn docs off"/);
  assert.doesNotMatch(toggle, /disabled|aria-describedby/);
  assert.equal(note, undefined, "nothing to say while the controls simply work");
  // A server that is off offers to turn it on.
  const off = detailControls(writeView({ data: { servers: [server({ name: "docs", enabled: false, transport: "http", url: "https://docs/mcp" })] } }));
  assert.match(off.toggle, /aria-checked="false" aria-label="Turn docs on"/);
});

test("why a server cannot be changed is visible text its controls point at, said once", () => {
  // MCP off on the server: everything is read-only, and the banner says so too.
  const offHtml = writeView({ data: { mcp: { available: false, reason: "operator-disabled", error: "x" } } });
  const mcpOff = detailControls(offHtml);
  assert.equal(mcpOff.note, undefined);
  assert.match(mcpOff.toggle, /disabled=""/);
  assert.match(mcpOff.toggle, new RegExp(`aria-describedby="${noticeIdOf(offHtml, "MCP is off")}"`));
  assert.match(text(offHtml), /MCP is off: OMP_WEB_DISABLE_MCP is set where Omp Web runs\. The servers are listed, but no session connects them\. Servers cannot be changed here while MCP is off\./);
  const offSwitch = decode(offHtml).match(/<span class="config-sidebar-group-count">1\/2<\/span>(<button[^>]*>)/)[1];
  const bannerId = offSwitch.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.ok(bannerId, "the disabled group switch points at the banner");
  assert.match(decode(offHtml), new RegExp(`<div id="${bannerId}" role="status" class="config-notice">MCP is off`));
  // -builtin:mcp leaves the files writable: a project can turn MCP back on.
  const builtin = writeView({ data: { mcp: { available: false, reason: "builtin-disabled", error: "x", settingsPath: "/s.json" } } });
  assert.doesNotMatch(detailControls(builtin).toggle, /disabled/);
  assert.doesNotMatch(text(builtin), /cannot be changed here/);

  // An entry that references OMP_WEB_PASSWORD is never turned on, but can be removed.
  const password = detailControls(writeView({ view: { selected: "global\0pw" } }));
  assert.equal(password.note, "It references OMP_WEB_PASSWORD, so Omp Web does not turn it on.");
  assert.match(password.toggle, /aria-checked="false"[^>]*disabled=""/);
  assert.doesNotMatch(password.remove[0], /disabled/);
});

test("while a change is on its way every control waits, and the one in use says so", () => {
  const removing = writeView({ view: { busy: "remove:global\0docs" } });
  const controls = detailControls(removing);
  assert.equal(controls.remove[1], "Removing…");
  assert.match(controls.remove[0], /disabled=""/);
  assert.match(controls.toggle, /disabled=""/);
  assert.match(decode(removing), /<button type="button" disabled="" class="config-button config-button-secondary config-button-default">Refresh<\/button>/);
  for (const match of decode(removing).matchAll(/<button type="button" role="switch"[^>]*>/g)) assert.match(match[0], /disabled=""/);

  const switching = detailControls(writeView({ view: { busy: "switch:global\0docs" } }));
  assert.match(switching.toggle, /aria-busy="true"/);
  assert.equal(switching.remove[1], "Remove");
  // A load on its way holds the controls too, so a click acts on the listing shown.
  assert.match(detailControls(writeView({ view: { refreshing: true } })).toggle, /disabled=""/);
  // The group switch shows its own wait (on: the one server off references OMP_WEB_PASSWORD).
  assert.match(decode(writeView({ view: { busy: "group:global" } })), /<span class="config-sidebar-group-count">1\/2<\/span><button type="button" role="switch" aria-checked="true" aria-busy="true"/);
});

test("a failed change is said in the server's pane with its reason, and a timeout as possibly landed", () => {
  const failed = (failure, key = "global\0docs") => decode(writeView({ view: { actionError: { key, failure } } }))
    .match(/<p role="alert" class="mcp-config-line is-error">([^<]*)<\/p>/)?.[1];
  assert.equal(failed({ error: "/x: Unexpected token", reason: "unparsable", path: "/x" }), "Could not change the server: The file is not valid JSON, so Omp Web left it unchanged.");
  assert.equal(failed({ error: "EACCES: permission denied", reason: "internal" }), "Could not change the server: EACCES: permission denied");
  assert.equal(failed({ error: "POST /api/mcp did not answer within 15000 ms", timedOut: true }),
    "Could not change the server: Omp Web did not answer in time, so the change may not have been made.");
  // Another server's failure is not shown on this one.
  assert.equal(failed({ error: "x", reason: "server-missing" }, "global\0pw"), undefined);
});

test("the group switch names what it left undone under the heading", () => {
  const html = decode(writeView({ view: { groupStatus: {
    scope: "global",
    keptOff: 1,
    failures: [{ name: "gone", failure: { error: "x", reason: "server-missing" } }, { name: "odd", failure: { error: "EIO", reason: "internal" } }],
    total: 3,
  } } }));
  const status = html.match(/<div class="config-sidebar-group-status">([\s\S]*?)<\/div><\/div>/)?.[1];
  assert.ok(status, "the status sits under the Global heading");
  assert.ok(html.indexOf("config-sidebar-group-status") > html.indexOf(">global<"));
  assert.match(status, /<div role="status" class="config-sidebar-group-note">1 server\(s\) that reference OMP_WEB_PASSWORD stayed off\.<\/div>/);
  assert.match(status, /<div role="alert" class="config-sidebar-group-error">Could not change 2 of 3 servers:\ngone: The file no longer defines this server\.\nodd: EIO/);
  const whole = decode(writeView({ view: { groupStatus: { scope: "project", keptOff: 0, failures: [], total: 1, error: { error: "x", reason: "mcp-off" } } } }));
  assert.match(whole, /<div role="alert" class="config-sidebar-group-error">Could not change the server: MCP is off/);
  assert.ok(whole.indexOf("config-sidebar-group-error") < whole.indexOf(">global<"), "under the Project heading");
});

test("a removal offers Undo until the route lets it go, and says why an undo failed", () => {
  const notice = (undo) => decode(writeView({ view: { undo: { token: "t", scope: "global", name: "lint", path: "/Users/me/.omp/agent/mcp.json", expiresInMs: 60_000, undoing: false, ...undo } } }))
    .match(/<div role="status" class="config-notice[^"]*">([\s\S]*?)<\/div>/)?.[1];
  assert.match(notice({}), /^<span class="config-notice-text">Removed lint from ~\/\.omp\/agent\/mcp\.json\.<\/span><button type="button" class="config-button config-button-secondary config-button-small">Undo<\/button>$/);
  assert.match(notice({ undoing: true }), /<button type="button" disabled="" [^>]*>Undoing…<\/button>/);
  // A name added again since keeps Undo for when it is gone; an undo that is no longer possible drops it.
  assert.match(notice({ error: { error: "x", reason: "undo-name-taken", name: "lint" } }),
    /Removed lint from ~\/\.omp\/agent\/mcp\.json\. Could not undo: The file defines a server of the same name again, so the removal was not undone\.<\/span><button[^>]*>Undo</);
  const gone = notice({ error: { error: "x", reason: "undo-unavailable" } });
  assert.match(gone, /Could not undo: The removal can no longer be undone\.$/);
  assert.doesNotMatch(gone, /<button/);
});

/** The opening tag of a group's switch, found by the n/m count in front of it. */
function groupSwitch(html, count) {
  return decode(html).match(new RegExp(`<span class="config-sidebar-group-count">${count.replace("/", "\\/")}</span>(<button[^>]*>)`))?.[1];
}

test("a group holding a server the switch never turns on can still be switched off from its heading", () => {
  // docs is on and pw, the only server off, references OMP_WEB_PASSWORD: the switch reads on and
  // offers to turn the group off. Reading "every row on" kept it off for good, and each click
  // asked to turn on again and sent nothing.
  assert.match(groupSwitch(writeView(), "1/2"), /aria-checked="true" aria-label="Turn off every global server"/);
  // The count still says what the file says.
  const pwOff = server({ name: "pw", transport: "http", url: "https://pw/mcp", enabled: false, webPasswordField: { kind: "header", name: "Authorization" } });
  assert.match(
    groupSwitch(writeView({ data: { servers: [server({ name: "docs", enabled: false, transport: "http", url: "https://docs/mcp" }), pwOff] } }), "0/2"),
    /aria-checked="false" aria-label="Turn on every global server"/,
  );
  // The shared switch's click asks for the opposite of what it shows.
  const asked = [];
  const heading = ConfigSidebarGroupSwitch({ enabled: 1, total: 2, checked: true, label: "x", onChange: (next) => asked.push(next) });
  const toggle = heading.props.children[1];
  assert.equal(toggle.props.checked, true);
  toggle.type(toggle.props).props.onClick();
  assert.deepEqual(asked, [false]);
  // Without `checked` it keeps the Skills and Plugins rule.
  assert.equal(ConfigSidebarGroupSwitch({ enabled: 1, total: 2, label: "x", onChange() {} }).props.children[1].props.checked, false);
});

test("an entry that is not an object can be removed but not switched, and says so", () => {
  const junk = server({ name: "junk", notAnObject: true, invalidError: 'server "junk" must be an object' });
  const html = writeView({ data: { servers: [junk, server({ name: "docs", transport: "http", url: "https://docs/mcp" })] }, view: { selected: "global\0junk" } });
  const controls = detailControls(html);
  assert.equal(controls.note, "This entry is not an object, so it cannot be turned on or off. Remove it, or fix it in the file.");
  assert.match(controls.toggle, new RegExp(`aria-describedby="${controls.noteId}"[^>]*disabled=""`));
  assert.doesNotMatch(controls.remove[0], /disabled/);
  // It reads as on in the count, but does not hold the group switch off.
  assert.match(groupSwitch(html, "2/2"), /aria-checked="true"/);
});

test("under -builtin:mcp a change is saved, and the note says no session connects it", () => {
  const builtin = detailControls(writeView({ data: { mcp: { available: false, reason: "builtin-disabled", error: "x", settingsPath: "/s.json" } } }));
  assert.equal(builtin.note, "Changes are saved to the file, but no session connects these servers while builtin:mcp is off.");
  assert.doesNotMatch(builtin.toggle, /disabled/);
  // MCP on: no note.
  assert.equal(detailControls(writeView()).note, undefined);
});

// ---------------------------------------------------------------------------
// Test connection
// ---------------------------------------------------------------------------

/**
 * The Status row: its state label, the lines under it (what a test or a
 * session saw, why Test cannot be used) as `value` and `text`, and the Test
 * button, which sits in the detail header beside Remove.
 */
function statusRow(html) {
  const markup = decode(html);
  const row = markup.match(/<div class="config-detail-grid-label">Status<\/div><div class="config-detail-grid-value">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(row, "the detail pane has a Status row");
  const head = row.match(/^<span class="mcp-config-lines"><span class="mcp-config-state is-[a-z]+">([^<]*)<\/span>/);
  assert.ok(head, "the Status row starts with the state label");
  const value = row.slice(head[0].length);
  const actions = markup.match(/<div class="config-detail-actions">([\s\S]*?)<\/div><\/div>/)?.[1] ?? "";
  const button = actions.match(/<button([^>]*)>(Test connection|Testing…)<\/button>/);
  assert.ok(button, "the detail header holds Test");
  return { label: head[1], value, text: text(value), button: { attributes: button[1], label: button[2] } };
}

/** The span with this id, nested spans and all. */
function spanById(markup, id) {
  const start = markup.indexOf(`<span id="${id}"`);
  assert.ok(start >= 0, `a span with id ${id}`);
  let depth = 0;
  for (const match of markup.slice(start).matchAll(/<span\b|<\/span>/g)) {
    depth += match[0] === "</span>" ? -1 : 1;
    if (depth === 0) return markup.slice(start, start + match.index + match[0].length);
  }
  assert.fail(`the span with id ${id} is never closed`);
}

// The Status row shows a time alone only when it falls on the day the row
// renders (a date otherwise), so the clock stands still at 18:00 for the rest of
// the file: a run that crossed midnight would otherwise print a date. Only Date
// is mocked; timers run as usual.
mock.timers.enable({ apis: ["Date"], now: new Date(2026, 9, 2, 18, 0).getTime() });

/** Today at 10:42, local time: the Status row then shows the time alone (a date only when it is not today). */
const TODAY_10_42 = new Date(Date.now()).setHours(10, 42, 0, 0);

function testedStatus(state, extra = {}) {
  return { origin: "test", state, tools: [], toolCount: 0, durationMs: 420, testedAt: TODAY_10_42, ...extra };
}

function testView(serverOverrides = {}, props = {}) {
  const tested = server({ name: "docs", transport: "http", url: "https://docs/mcp", exposure: "codemode", ...serverOverrides });
  return view({
    load: { state: "loaded", data: overview({ servers: [tested], ...(props.data ?? {}) }) },
    selected: mcpServerKey(tested),
    ...props.view,
  });
}

const { mcpServerKey } = await jiti.import("./mcp-config-helpers.ts");

test("an untested server offers Test in its header, beside Remove", () => {
  const html = testView();
  const { text: shown, button } = statusRow(html);
  assert.equal(button.label, "Test connection");
  assert.doesNotMatch(button.attributes, /disabled|aria-describedby/);
  assert.match(decode(html), /<div class="config-detail-actions"><button type="button" class="config-button config-button-secondary config-button-small">Test connection<\/button><button[^>]*class="config-button config-button-danger/);
  assert.equal(shown, "Not tested yet.");
  assert.equal(statusRow(html).label, "On");
  // A server that runs a shell command on every connection is labelled: its tests run one at a time.
  const serial = statusRow(testView({ transport: "stdio", url: undefined, command: "node", commandFields: [{ kind: "env", name: "TOKEN" }] }));
  assert.equal(serial.text, "Not tested yet. It runs a shell command, so its test waits for other such tests.");
  // An HTTP server's header command is such a command too.
  const header = statusRow(testView({ commandFields: [{ kind: "header", name: "Authorization" }] }));
  assert.match(header.text, /It runs a shell command, so its test waits/);
  // No listed tools before a test connected.
  assert.doesNotMatch(decode(testView()), /mcp-test-tools/);
});

test("a connected test shows what it listed, and the row reads connected", () => {
  const status = testedStatus("connected", {
    toolCount: 3,
    tools: [
      { name: "search", description: "Search the docs.", readOnly: true, exposure: "codemode" },
      { name: "publish", readOnly: false, exposure: "direct" },
      { name: "bidi‮tool", readOnly: false, exposure: "codemode" },
    ],
    serverInfo: { name: "docs-server", version: "2.1.0" },
    resources: true,
  });
  const html = testView({ status });
  const markup = decode(html);
  // The dot and the accessible name follow the test; connected needs no badge, as on needs none.
  assert.match(row(html, "docs"), /aria-label="docs: Connected when tested"/);
  assert.match(markup, /<button type="button" aria-label="docs: Connected when tested"[^>]*><span aria-hidden="true" class="config-status-dot is-active"><\/span><span class="config-sidebar-text is-grow">docs<\/span><\/button>/);
  const { label, value, text: shown } = statusRow(html);
  // The state is said once: what the test found follows it without its own "Connected".
  assert.equal(label, "Connected when tested");
  assert.match(value, /^<span class="mcp-config-line">3 tool\(s\) listed in 0\.4 s, tested at [^.]+\.<\/span>/);
  assert.match(shown, /Server: docs-server 2\.1\.0/);
  assert.match(shown, /Offers resources\./);
  assert.doesNotMatch(shown, /Ran in/, "an HTTP server runs in no folder");
  assert.match(text(markup), /Status Connected when tested 3 tool\(s\) listed/);
  // A server that offers no resources does not say so.
  assert.doesNotMatch(statusRow(testView({ status: { ...status, resources: undefined } })).text, /resource/);
  // The tools it listed go under the Tools row's choice, in the same row.
  const tools = markup.match(/<div class="config-detail-grid-label">Tools<\/div><div class="config-detail-grid-value">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(tools, "a Tools row");
  assert.match(tools, /<select[\s\S]*<\/select>[\s\S]*<ul class="mcp-test-tools">/);
  assert.match(tools, /<li class="mcp-test-tool"><span class="mcp-config-chips"><code class="mcp-config-chip">search<\/code><span class="mcp-test-tool-tag">read-only<\/span><\/span><span class="mcp-config-line is-dim">Search the docs\.<\/span><\/li>/);
  // A tool whose exposure differs from its server's says so; one like its server's does not.
  assert.match(tools, /<code class="mcp-config-chip">publish<\/code><span class="mcp-test-tool-tag">direct<\/span>/);
  assert.doesNotMatch(tools, /<span class="mcp-test-tool-tag">Code mode<\/span>/);
  // A tool name is the server's text: hidden characters are shown as codes.
  assert.match(tools, /bidi\\u\{202E\}tool/);
  // More tools than listed say how many are not shown.
  assert.match(text(decode(testView({ status: { ...status, toolCount: 10 } }))), /7 more not shown\./);
});

test("a stdio server's test names the folder it ran in", () => {
  const html = testView({ transport: "stdio", url: undefined, command: "node", status: testedStatus("connected", { cwd: "/srv/repo" }) });
  assert.match(statusRow(html).text, /Ran in \/srv\/repo\./);
  // Not when the Working directory row names that very folder; a relative one still gets the folder it resolved to.
  const own = testView({ transport: "stdio", url: undefined, command: "node", cwd: "/srv/repo", status: testedStatus("connected", { cwd: "/srv/repo" }) });
  assert.doesNotMatch(statusRow(own).text, /Ran in/);
  assert.match(text(decode(own)), /Working directory \/srv\/repo/);
  const relative = testView({ transport: "stdio", url: undefined, command: "node", cwd: "repo", status: testedStatus("connected", { cwd: "/srv/repo" }) });
  assert.match(statusRow(relative).text, /Ran in \/srv\/repo\./);
});

test("a failed test shows the error and stderr, a sign-in, and no answer, each with visible text", () => {
  const failed = testView({ status: testedStatus("failed", { error: "spawn lint-mcp ENOENT", stderr: "line one\nline\u0007two", durationMs: 1_250 }) });
  assert.match(row(failed, "docs"), /aria-label="docs: Did not connect when tested"/);
  assert.match(decode(failed), /<span class="mcp-sidebar-badge is-error">failed<\/span>/);
  const { label, value } = statusRow(failed);
  assert.equal(label, "Did not connect when tested");
  assert.match(value, /^<span class="mcp-config-line">Gave up after 1\.3 s, tested at/);
  assert.match(value, /<span class="mcp-config-line is-error">Error: <code class="mcp-config-chip">spawn lint-mcp ENOENT<\/code><\/span>/);
  // The stderr tail keeps its lines, and its control characters are shown as codes.
  assert.match(value, /<span class="mcp-config-line is-dim">The last lines it wrote to stderr:<\/span><pre class="mcp-test-output">line one\nline\\u\{0007\}two<\/pre>/);

  const signIn = testView({ status: testedStatus("needs-auth") });
  assert.match(row(signIn, "docs"), /aria-label="docs: Needs sign-in"/);
  assert.match(decode(signIn), /<span class="mcp-sidebar-badge is-warning">sign-in<\/span>/);
  assert.match(statusRow(signIn).value, /^<span class="mcp-config-line">The server asked for an OAuth sign-in\. Tested at/);
  // The panel's own Sign in, not a chat command, is where to sign in.
  assert.match(text(decode(signIn)), /Status Needs sign-in The server asked for an OAuth sign-in\./);
  assert.doesNotMatch(text(decode(signIn)), /for example with \/mcp/);

  const silent = statusRow(testView({ status: testedStatus("failed", { timedOut: true, durationMs: 20_000 }) }));
  assert.equal(silent.label, "Did not connect when tested");
  assert.match(silent.value, /^<span class="mcp-config-line">It did not answer within 20\.0 s, so Omp Web stopped the test\. Tested at/);

  // A test of a switched-off server is shown in its pane, but the row says what the file says.
  const off = testView({ enabled: false, status: testedStatus("connected") });
  assert.match(row(off, "docs"), /aria-label="docs: Turned off in the file"/);
  // Its label says it is off, with no sentence repeating it; the test it had keeps its own word.
  assert.equal(statusRow(off).label, "Turned off in the file");
  assert.match(statusRow(off).text, /^Connected 0 tool\(s\) listed/);
  assert.doesNotMatch(statusRow(off).text, /does not connect/);
});

test("Test is disabled where the route would refuse it, and points at the visible reason", () => {
  const reason = (html) => {
    const { value, button } = statusRow(html);
    assert.match(button.attributes, /disabled=""/);
    const id = button.attributes.match(/aria-describedby="([^"]+)"/)?.[1];
    assert.ok(id, "the disabled button points at its reason");
    assert.equal(value.split(`id="${id}"`).length, 2, "exactly one line of the Status row has the id");
    return text(spanById(value, id));
  };
  const untrusted = { cwd: "/Users/me/repo", trust: { requiresTrust: true, trusted: false, decision: null, inherited: false } };
  const projectServer = { scope: "project", sourcePath: "/Users/me/repo/.omp/mcp.json", transport: "stdio", url: undefined, command: "node" };
  // A reason the notice above the list already says: Test points at that notice, and the Status row stays quiet.
  const saidAbove = (html, start) => {
    const { value, button } = statusRow(html);
    assert.match(button.attributes, /disabled=""/);
    assert.match(button.attributes, new RegExp(`aria-describedby="${noticeIdOf(html, start)}"`));
    assert.doesNotMatch(text(value), /does not start|tests no server/);
  };
  saidAbove(testView({}, { data: { mcp: { available: false, reason: "operator-disabled", error: "x" } } }), "MCP is off");
  // A refused entry's own line says why, so Test points at it rather than a second line saying it again.
  const invalid = testView({ invalidError: "legacy SSE" });
  assert.equal(reason(invalid), "This entry is invalid, so it never connects: legacy SSE");
  assert.doesNotMatch(text(decode(invalid)), /nothing to test/);
  const password = testView({ webPasswordField: { kind: "header", name: "Authorization" } });
  assert.match(reason(password), /^References OMP_WEB_PASSWORD\. Omp Web refuses to connect it, .* header Authorization$/);
  assert.doesNotMatch(text(decode(password)), /so Omp Web does not connect it/);
  // -builtin:mcp leaves it as an explicit action.
  const builtin = statusRow(testView({}, { data: { mcp: { available: false, reason: "builtin-disabled", error: "x", settingsPath: "/s.json" } } }));
  assert.doesNotMatch(builtin.button.attributes, /disabled/);
});

test("while a test runs its button says so, and every other control keeps working", () => {
  const key = "global\0docs";
  const html = testView({}, { view: { tests: { [key]: { running: true } } } });
  const { button } = statusRow(html);
  assert.equal(button.label, "Testing…");
  assert.match(button.attributes, /disabled="" aria-busy="true"/);
  // A test writes no file: the switch, Remove and Refresh do not wait for it.
  const controls = detailControls(html);
  assert.doesNotMatch(controls.toggle, /disabled/);
  assert.doesNotMatch(controls.remove[0], /disabled/);
  assert.match(decode(html), /<button type="button" class="config-button config-button-secondary config-button-default">Refresh<\/button>/);
  // ...and a change on its way does not hold Test either.
  assert.doesNotMatch(statusRow(testView({}, { view: { busy: "switch:global\0docs" } })).button.attributes, /disabled/);
});

test("a test request that failed says why in a test's words, and keeps the last result", () => {
  const key = "global\0docs";
  const failure = (error, extra = {}) => statusRow(testView({ status: testedStatus("connected") }, { view: { tests: { [key]: { running: false, error, ...extra } } } }));
  const refused = failure({ error: "x", reason: "mcp-off" });
  assert.match(refused.value, /<span role="alert" class="mcp-config-line is-error">Could not test the server: MCP is off on this Omp Web server, so it tests no server\.<\/span>/);
  assert.equal(refused.label, "Connected when tested", "the last result stays");
  assert.match(refused.text, /^0 tool\(s\) listed in/);
  assert.match(failure({ error: "x", reason: "server-missing" }).text, /Could not test the server: The file no longer defines this server\./);
  assert.match(failure({ error: "EIO: i/o error", reason: "internal" }).text, /Could not test the server: EIO: i\/o error/);
  assert.match(failure({ error: "late", timedOut: true }).text, /Could not test the server: Omp Web did not answer in time\. The test may still finish; press Refresh to see its result\./);
  // A file problem reads as a test's, not as the writer's "left it unchanged".
  assert.match(failure({ error: "x", reason: "unparsable" }).text, /Could not test the server: The file is not valid JSON, so Omp Web cannot read this entry to test it\./);
  assert.match(failure({ error: "x", reason: "entry-not-object" }).text, /Could not test the server: This entry is not an object, so there is nothing to test\. Fix it in the file\./);
  // A failure about the entry before it was edited is not shown for the edited one.
  assert.doesNotMatch(failure({ error: "x", reason: "server-invalid" }, { configKey: "old-key" }).text, /Could not test/);
  assert.match(failure({ error: "x", reason: "server-invalid" }, { configKey: "key" }).text, /Could not test the server: This entry is invalid/);
  const queued = statusRow(testView({}, { view: { tests: { [key]: { running: false, queueTimedOut: true, configKey: "key" } } } }));
  assert.match(queued.value, /<span role="alert" class="mcp-config-line is-error">Another test of a server that runs a shell command did not finish in time, so this one did not start\. Try again\.<\/span>/);
  assert.doesNotMatch(statusRow(testView({}, { view: { tests: { [key]: { running: false, queueTimedOut: true, configKey: "old-key" } } } })).text, /did not start/);
});

test("the panel's own answer shows over the listing while it is about the entry shown", () => {
  const key = "global\0docs";
  const response = (configKey) => ({ scope: "global", name: "docs", configKey, result: { state: "failed", error: "boom", tools: [], toolCount: 0, durationMs: 10, testedAt: 5 } });
  const shown = testView({}, { view: { tests: { [key]: { running: false, response: response("key") } } } });
  assert.match(row(shown, "docs"), /aria-label="docs: Did not connect when tested"/);
  assert.equal(statusRow(shown).label, "Did not connect when tested");
  assert.match(statusRow(shown).text, /^Gave up after 0\.0 s.* Error: boom/);
  // An answer about the entry before it was edited is not this entry's.
  const stale = testView({}, { view: { tests: { [key]: { running: false, response: response("old-key") } } } });
  assert.match(statusRow(stale).text, /^Not tested yet\./);
});

// ---------------------------------------------------------------------------
// What open sessions report
// ---------------------------------------------------------------------------

function sessionStatus(state, extra = {}) {
  return { origin: "session", state, sessionId: "s1", cwd: "/Users/me/repo", updatedAt: TODAY_10_42, ...extra };
}

test("a session's report names the state in the row and says which session saw it, and when", () => {
  const connected = testView({ status: sessionStatus("connected") });
  assert.match(row(connected, "docs"), /aria-label="docs: Connected in a session"/);
  const { value, button } = statusRow(connected);
  // The session's folder, shortened as every path in the panel is.
  assert.match(value, /^<span class="mcp-config-line">A session in ~\/repo connected it at [^.]+\.<\/span>/);
  assert.match(text(decode(connected)), /Status Connected in a session A session in ~\/repo connected it/);
  // A session lists no tools for the panel; only a test does.
  assert.doesNotMatch(decode(connected), /mcp-test-tools/);
  assert.equal(button.label, "Test connection", "Test stays offered beside a session's report");

  const failed = testView({ transport: "stdio", url: undefined, command: "node", status: sessionStatus("failed", { error: "spawn lint ENOENT", stderr: "no\nconfig" }) });
  assert.match(row(failed, "docs"), /aria-label="docs: Did not connect in a session"/);
  assert.match(decode(failed), /<span class="mcp-sidebar-badge is-error">failed<\/span>/);
  const failedRow = statusRow(failed).value;
  assert.match(failedRow, /^<span class="mcp-config-line">A session in ~\/repo could not connect it at/);
  assert.match(failedRow, /<span class="mcp-config-line is-error">Error: <code class="mcp-config-chip">spawn lint ENOENT<\/code><\/span>/);
  assert.match(failedRow, /<pre class="mcp-test-output">no\nconfig<\/pre>/);
  assert.match(text(decode(failed)), /Status Did not connect in a session A session in ~\/repo could not connect it/);

  const signIn = testView({ status: sessionStatus("needs-auth") });
  assert.match(row(signIn, "docs"), /aria-label="docs: Needs sign-in"/);
  assert.match(decode(signIn), /<span class="mcp-sidebar-badge is-warning">sign-in<\/span>/);
  assert.match(statusRow(signIn).text, /^The server asked a session in ~\/repo for an OAuth sign-in at/);
  assert.match(text(decode(signIn)), /Status Needs sign-in The server asked a session in ~\/repo for an OAuth sign-in/);
});

test("a connection the session closed since reads like an untested entry, and says when it closed, with the date when not today", () => {
  const time = (ms) => new Date(ms).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
  const closedAt = TODAY_10_42 + 10 * 60_000;
  const closed = testView({ status: sessionStatus("connected", { closedAt }) });
  // No green "connected" for a connection nobody holds: the row reads on, as an untested entry does.
  assert.match(row(closed, "docs"), /aria-label="docs: On"/);
  const { label, value } = statusRow(closed);
  assert.equal(label, "On");
  // The sentence says it closed; no state word of its own repeats it.
  assert.equal(
    value.match(/^<span class="mcp-config-line">([^<]*)<\/span>/)?.[1],
    `A session in ~/repo connected it at ${time(TODAY_10_42)} and closed it at ${time(closedAt)}.`,
  );

  // A report from another day says which day.
  const yesterday = TODAY_10_42 - 24 * 60 * 60_000;
  const old = statusRow(testView({ status: sessionStatus("failed", { updatedAt: yesterday }) })).text;
  assert.ok(old.includes(`could not connect it at ${new Date(yesterday).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}.`), old);
});

test("connecting, a dropped connection and a name another extension holds each have visible words", () => {
  const connecting = testView({ status: sessionStatus("connecting") });
  assert.match(row(connecting, "docs"), /aria-label="docs: Connecting in a session"/);
  assert.match(decode(connecting), /<span class="mcp-sidebar-badge is-off">connecting<\/span>/);
  assert.match(statusRow(connecting).text, /^A session in ~\/repo started connecting it at/);

  const dropped = testView({ transport: "stdio", url: undefined, command: "node", status: sessionStatus("disconnected", { stderr: "panic: out of memory" }) });
  assert.match(row(dropped, "docs"), /aria-label="docs: Connection dropped in a session"/);
  assert.match(decode(dropped), /<span class="mcp-sidebar-badge is-warning">dropped<\/span>/);
  assert.match(statusRow(dropped).value, /^<span class="mcp-config-line">The connection of a session in ~\/repo dropped at [^.]+\.<\/span>/);
  assert.match(statusRow(dropped).value, /<pre class="mcp-test-output">panic: out of memory<\/pre>/);
  // What happens next follows what the session saw, which it does not repeat.
  assert.match(statusRow(dropped).text, /panic: out of memory That session connects it again at the next call to one of its tools\.$/);

  const taken = testView({ status: sessionStatus("conflict", { conflict: "/Users/me/.pi/agent/extensions/jira.ts" }) });
  assert.match(row(taken, "docs"), /aria-label="docs: Name taken by another extension"/);
  assert.match(decode(taken), /<span class="mcp-sidebar-badge is-error">conflict<\/span>/);
  const takenRow = statusRow(taken).value;
  assert.match(takenRow, /^<span class="mcp-config-line">A session in ~\/repo found the name taken at [^,]+, so it did not connect this entry\.<\/span>/);
  // The owner is named, the home folder shortened as everywhere in the panel.
  assert.match(takenRow, /<span class="mcp-config-line is-error">Registered first by: <code class="mcp-config-chip">~\/\.pi\/agent\/extensions\/jira\.ts<\/code><\/span>/);
  assert.match(statusRow(taken).text, /jira\.ts Rename the entry in its file, or turn the other extension off\.$/);
});

test("a session that found the project untrusted is said in the Status row, whatever the listing says now", () => {
  const data = overview({
    files: [globalFile, projectFile],
    project: { cwd: "/Users/me/repo" },
    servers: [server({ name: "repo", scope: "project", sourcePath: projectFile.path, transport: "stdio", command: "node", status: sessionStatus("not-trusted") })],
  });
  const select = { selected: "project\0repo", cwd: "/Users/me/repo" };
  const since = view({ load: { state: "loaded", data }, ...select });
  assert.match(row(since, "repo"), /aria-label="repo: On"/);
  assert.match(statusRow(since).text, /^A session in ~\/repo did not read it at/);
});

test("a session whose /mcp is another extension's is said above the list, unless MCP is off anyway", () => {
  const hostInactive = { owner: "/Users/me/repo/.pi/extensions/mcp.ts", cwd: "/Users/me/repo", updatedAt: 1 };
  const shown = text(decode(view({ load: { state: "loaded", data: overview({ servers: [httpServer], hostInactive }) } })));
  assert.match(shown, /A session in ~\/repo connects none of these servers through Omp Web: its \/mcp command comes from ~\/repo\/\.pi\/extensions\/mcp\.ts, not from the built-in MCP command\. That extension may read mcp\.json and connect them its own way\./);
  const off = text(decode(view({
    load: { state: "loaded", data: overview({ servers: [httpServer], hostInactive, mcp: { available: false, reason: "operator-disabled", error: "x" } }) },
  })));
  assert.doesNotMatch(off, /connects none of these servers/);
});

// ---------------------------------------------------------------------------
// Signing in to an OAuth server
// ---------------------------------------------------------------------------

/** The Sign-in row's value. */
function signInRow(html) {
  const markup = decode(html);
  const start = markup.indexOf('<div class="config-detail-grid-label">Sign-in</div>');
  assert.ok(start >= 0, "the detail pane has a Sign-in row");
  const value = markup.slice(start, markup.indexOf('<div class="config-detail-grid-label">', start + 1));
  return { value, text: text(value) };
}

test("an OAuth server's pane signs in from its Sign-in row, under the Status row that asks for it", () => {
  const html = testView({ usesOAuth: true, signedIn: false, status: testedStatus("needs-auth") });
  assert.match(text(decode(html)), /Status Needs sign-in The server asked for an OAuth sign-in\./);
  const { value, text: shown } = signInRow(html);
  assert.match(value, /<button type="button" class="config-button config-button-primary config-button-small">Sign in<\/button>/);
  assert.match(shown, /Not signed in\./);

  // The panel's sign-in for the selected server is the one the row shows.
  const key = mcpServerKey({ scope: "global", name: "docs" });
  const flow = { flowId: "f1", scope: "global", name: "docs", configKey: "key", phase: "authorize", expiresInMs: 100_000, authorizationUrl: "https://auth.example/authorize?state=s" };
  const waiting = signInRow(testView({ usesOAuth: true, signedIn: false }, { view: { signIns: { [key]: { flow } } } }));
  assert.match(waiting.value, /<a href="https:\/\/auth\.example\/authorize\?state=s" target="_blank" rel="noopener noreferrer">/);
  assert.match(waiting.value, /class="oauth-paste-input"/);

  // MCP off: no sign-in, and Sign in points at the banner above the list.
  const blockedHtml = view({
    cwd: "/Users/me/repo",
    load: { state: "loaded", data: overview({
      mcp: { available: false, reason: "operator-disabled", error: "x" },
      files: [globalFile, projectFile],
      servers: [server({ name: "docs", scope: "project", sourcePath: projectFile.path, transport: "http", url: "https://docs/mcp", usesOAuth: true, signedIn: false })],
      project: { cwd: "/Users/me/repo" },
    }) },
    selected: mcpServerKey({ scope: "project", name: "docs" }),
  });
  const blocked = signInRow(blockedHtml);
  const id = blocked.value.match(/<button type="button" disabled="" aria-describedby="([^"]+)" class="config-button config-button-primary config-button-small">Sign in<\/button>/)?.[1];
  assert.equal(id, noticeIdOf(blockedHtml, "MCP is off"), "Sign in is disabled and points at the reason");
  assert.doesNotMatch(blocked.text, /does not sign in/);
});

test("the connection a sign-in made is summed up as a sign-in's in the Status row", () => {
  const status = testedStatus("connected", { toolCount: 2, afterSignIn: true, tools: [{ name: "whoami", readOnly: true, exposure: "codemode" }] });
  const { value } = statusRow(testView({ usesOAuth: true, signedIn: true, status }));
  assert.match(value, /^<span class="mcp-config-line">Signed in, then 2 tool\(s\) listed in 0\.4 s, at [^.]+\.<\/span>/);
  const after = statusRow(testView({ usesOAuth: true, signedIn: true, status: testedStatus("needs-auth", { afterSignIn: true }) }));
  assert.equal(after.label, "Needs sign-in");
  assert.match(after.text, /^Signed in, but the server still asked for a sign-in at /);
});

test("a read-only .mcp.json entry disables Remove and exposure while keeping the toggle switch enabled", () => {
  const ro = server({ name: "ro:server", scope: "project", sourcePath: "/Users/me/repo/.omp/.mcp.json", readOnly: true, transport: "sse", url: "https://ro.example/sse", exposure: "codemode" });
  const html = view({
    cwd: "/Users/me/repo",
    selected: "project\0ro:server",
    load: { state: "loaded", data: overview({ files: [globalFile, projectFile], servers: [ro], project: { cwd: "/Users/me/repo" } }) },
  });
  const controls = detailControls(html);
  assert.match(controls.remove[0], /disabled=""/);
  assert.doesNotMatch(controls.toggle, /disabled=""/);
  assert.match(exposureSelect(html).tag, /disabled=""/);
  assert.match(text(html), /read-only \.mcp\.json file/);
});
