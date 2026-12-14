// A minimal MCP server over stdio, for the probe test: it answers `initialize`
// and `tools/list` and nothing else. Line-delimited JSON-RPC, like every stdio
// MCP server pi talks to.
process.stdin.setEncoding("utf8");

function send(message) {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
	send({ jsonrpc: "2.0", id, result: value });
}

let buffer = "";
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	let index = buffer.indexOf("\n");
	while (index >= 0) {
		const line = buffer.slice(0, index).trim();
		buffer = buffer.slice(index + 1);
		index = buffer.indexOf("\n");
		if (line.length === 0) continue;
		const message = JSON.parse(line);
		switch (message.method) {
			case "initialize":
				result(message.id, {
					protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
					capabilities: { tools: {} },
					serverInfo: { name: "fixture", version: "0.0.1" },
				});
				break;
			case "notifications/initialized":
				break;
			case "tools/list": {
				// `MCP_FIXTURE_TOOLS` makes it list that many, for checking how a long
				// list renders; without it there is the one echo tool.
				const count = Number(process.env.MCP_FIXTURE_TOOLS ?? "1");
				result(message.id, {
					tools: Array.from({ length: Number.isFinite(count) && count > 0 ? count : 1 }, (_, index) => ({
						name: index === 0 ? "echo" : `tool_${index + 1}`,
						description:
							index === 0
								? "Echo the text back."
								: "A fixture tool that returns a fixed value. Its description is deliberately long so the popover's clamping can be checked.",
						inputSchema: { type: "object", properties: { text: { type: "string" } } },
						annotations: { readOnlyHint: true },
					})),
				});
				break;
			}
			default:
				if (message.id !== undefined) {
					send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
				}
		}
	}
});
