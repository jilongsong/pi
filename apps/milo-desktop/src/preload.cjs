// Minimal bridge. The page talks to the local server over HTTP; IPC is only for
// things the renderer cannot do itself, and nothing needs one yet.
const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("miloDesktop", {
	platform: process.platform,
	versions: {
		electron: process.versions.electron,
		chrome: process.versions.chrome,
		node: process.versions.node,
	},
});
