# agent-browser

An embedded, multi-tab browser for Electron apps, built around `WebContentsView` instead of
`<iframe>`.

It has two control planes on purpose:

| Plane | Caller | Transport | Authorization |
|---|---|---|---|
| UI | the human (tabs, address bar, back/forward) | Electron IPC | none, the user is acting |
| Agent | tools / models | loopback HTTP on `127.0.0.1` + one-time bearer token | Bearer token only |

The page is a native view, so it is not a DOM element: the renderer reports a placeholder
rectangle, and the main process positions the view over it.

## Entry points

| Entry | Runtime | What it is |
|---|---|---|
| `agent-browser` | any | URL parsing (`resolveOmniboxInput`, `toLocalFileUrl`), page-block selection (`selectReadBlocks`), metadata payload, wire types |
| `agent-browser/main` | Electron main (CJS) | tab kernel (`createBrowserPanel`), control bridge (`createBrowserBridge`), channel names, env injection |
| `agent-browser/preload` | Electron preload (CJS) | `createBrowserPreloadApi({ ipcRenderer })` |
| `agent-browser/client` | Node / agent process | typed client for the control bridge, with the `browser-not-open` retry rules |
| `agent-browser/ui` | React 19 + Tailwind | `BrowserWindow`, tab strip, toolbar, new-tab page, context bar, toggle button, store |

The package is workspace-internal (`private: true`) and ships TypeScript sources for the
JS entries and plain `.cjs` for the Electron entries. There is no build step.

## 1. Main process

```js
const { WebContentsView } = require("electron");
const {
	createBrowserPanel,
	createBrowserBridge,
	buildBrowserBridgeEnv,
	createBrowserChannels,
} = require("agent-browser/main");

const channels = createBrowserChannels(); // default prefix: "agent-browser"
const panel = createBrowserPanel({
	WebContentsView,
	// partition: "persist:agent-browser", // override for a separate cookie jar
	onState: (state) => win.webContents.send(channels.state, state),
	onShowRequest: (payload) => win.webContents.send(channels.show, payload),
	onCommand: (payload) => win.webContents.send(channels.command, payload),
});
panel.setHostWindow(win);

const bridge = createBrowserBridge({ panel });
const endpoint = await bridge.start(); // { host, port, url, token }
// Spawn the agent process with these vars; without them it must not register browser tools.
const agentEnv = { ...process.env, ...buildBrowserBridgeEnv(endpoint) };
```

Register one IPC handler per channel. The panel method for each channel is the same name
as the preload call:

| Channel | Panel method |
|---|---|
| `open` / `close` / `navigate` / `back` / `forward` / `reload` | same names |
| `state` | `getState()` |
| `set-bounds` | `setBounds(rect, container)`; pass the sender window's content size as `container` |
| `freeze` | `freeze()` |
| `tab-open` / `tab-close` / `tab-activate` / `tab-close-all` / `tabs` | `openTab` / `closeTab` / `activateTab` / `closeAll` / `listTabs` |
| `auto-reveal` | process-local `setAutoReveal` (never expose this over HTTP) |

`setBounds` needs the window content size of the **sender**, otherwise a second window
clamps the rectangle against the wrong container:

```js
ipcMain.handle(channels.setBounds, (event, payload) => {
	const win = BrowserWindow.fromWebContents(event.sender);
	const [width, height] = win.getContentSize();
	return panel.setBounds(payload.rect ?? payload, { width, height });
});
```

## 2. Preload

```js
const { contextBridge, ipcRenderer } = require("electron");
const { createBrowserPreloadApi } = require("agent-browser/preload");

contextBridge.exposeInMainWorld("agentBrowser", {
	browser: createBrowserPreloadApi({ ipcRenderer }),
});
```

The renderer reads `window.agentBrowser.browser`. Use `createBrowserPreloadApi({ ipcRenderer, prefix })`
if you register channels under another prefix; `createBrowserChannels(prefix)` gives the
matching names for the main process.

If the host window uses `sandbox: true`, the preload cannot require arbitrary modules. Inline
the small API (the channel names are stable) or bundle it into the preload; it only needs
`ipcRenderer.invoke` and `ipcRenderer.on` / `off`.

## 3. Renderer

```tsx
import { BrowserContextBar, BrowserToggleButton, BrowserWindow } from "agent-browser/ui";

// Layout: the panel is a flex sibling of the content area, so the chat narrows instead of
// being covered. `suppressed` must be true while a dialog/dropdown/drawer is open: the
// native view ignores z-index, and only the host knows an overlay is up.
<div className="flex">
	<main className="min-w-0 flex-1">{children}</main>
	<BrowserWindow suppressed={settingsOpen} labels={{ addressPlaceholder: "搜索或输入网址" }} />
</div>

<BrowserToggleButton />          // put it in the session header
<BrowserContextBar />            // put it directly above the composer
```

Requirements:

- Tailwind v4 must scan the package: add `@source "../../../packages/agent-browser/ui";`
  to the app's global stylesheet (the class names live in `.tsx`, not in a compiled CSS file).
- Next.js: add `agent-browser` to `transpilePackages`.
- React 19 is a peer dependency; do not bundle a second copy.
- Styling uses design tokens (`bg-background`, `text-muted-foreground`, `border-border`,
  `bg-muted`, ...), so the host theme applies without extra CSS.

Optional props:

```tsx
<BrowserWindow
	suppressed={overlayOpen}
	branding={{ logoSrc: "/browser-logo.png", name: "ACME BROWSER" }}
	shortcuts={[{ label: "GitHub", url: "https://github.com", hint: "code" }]}
	searchBase="https://www.google.com/search?q="
	labels={{ closeAllConfirmAction: "全部关闭" }}
	topInset={52} // reserve room for a frameless window's controls
	className="bg-surface" // match the host's panel surface
	// api={myApi} store={myStore} preferences={{ autoReveal }}
/>
```

Without `branding` the new-tab page renders a generic globe; without `shortcuts` the grid
is hidden. None of the host's copy, logo or favourite sites is baked into the package.

## 4. Agent side

```ts
import { createBrowserClient, resolveBridgeFromEnv } from "agent-browser/client";

const endpoint = resolveBridgeFromEnv(); // reads AGENT_BROWSER_BRIDGE / _TOKEN / _ENABLED
if (!endpoint) {
	// The host never started a bridge: do not register browser tools at all.
} else {
	const browser = createBrowserClient({ endpoint });

	const state = await browser.open("https://example.com");
	const snapshot = await browser.snapshot({ limit: 120 });
	await browser.click({ text: "Sign in" });
	const page = await browser.read({ maxChars: 6_000 });
	const shot = await browser.screenshot({ fullPage: true });
}
```

The client is framework-free; wrap these methods into whatever tool format the agent uses.
Failures throw `BrowserBridgeError` with `code`, `status` and `retryable`:

- `browser-not-open` (`409`): no tab exists. A collapsed panel still has live tabs and keeps
  working; call `browser_open` to reveal it or open a page.
- `AUTO_REVEAL_DISABLED` (`403`): the panel is hidden and the user forbade automatic reveal.

`resolveBridgeFromEnv(env, prefix)` accepts a custom prefix for a second, isolated browser.

## 5. Invariants to keep when changing this package

1. **The native view does not participate in layout.** Keep the placeholder, the
   `ResizeObserver` report, per-edge rounding (round left/right separately or the view is
   1px too wide at fractional widths) and the settle re-measure.
2. **Collapse to `{0,0,0,0}` when invisible.** The view ignores z-index; a hidden panel that
   keeps its bounds covers the app. Tabs stay alive.
3. **Freeze before hiding, never hide in an effect cleanup.** Once hidden, `capturePage`
   returns blank; React runs cleanup before the next effect, so collapsing there would make
   the following freeze capture a 0x0 image.
4. **Only the active tab gets real bounds**, and `about:blank` gets none; otherwise the DOM
   new-tab page never shows.
5. **Panel reveal policy is process-local.** `setAutoReveal` must not become an HTTP
   endpoint: the bridge token lives in the agent process, so a tool could otherwise
   override the user's "do not auto-reveal" preference.
6. **Navigation is split.** Direct navigation (address bar, `open`/`navigate`) may open local
   `file://` paths; page-initiated navigation only gets `http(s)` and `about:blank`.
7. **Views are sandboxed** (`sandbox`, `contextIsolation`, no node) and `evaluate` keeps its
   length and timeout caps.

## Development

```bash
npm test --workspace=agent-browser   # kernel + bridge, 134 tests
npm run check:ui --workspace=agent-browser
npm run check:main --workspace=agent-browser
```

`check:ui` exists because this repo type-checks packages with Node's strip-only TypeScript
(no JSX). The React shell lives in `ui/` with its own `tsconfig.json`; it is not part of the
root `tsc` program.
