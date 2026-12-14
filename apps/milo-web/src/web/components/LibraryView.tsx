// 能力库：能装进 Milo 的各类能力的入口。每个标签页是一种能力来源——现在是 MCP
// 服务器，之后可以并列放技能、扩展、提示模板，所以它是标签栏而不是单页。
//
// The library is a place in the island, not a dialog: capabilities are configured
// at the same size as a conversation and can refer to the open project, which a
// 600px modal cannot show honestly.
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/components/tabs.tsx";
import { McpSettings } from "./McpSettings.tsx";

type LibraryTab = "mcp";

export function LibraryView() {
	const [tab, setTab] = useState<LibraryTab>("mcp");

	return (
		<Tabs
			value={tab}
			onValueChange={(value) => setTab(value as LibraryTab)}
			className="flex min-h-0 flex-1 flex-col"
		>
			<div className="shrink-0 px-6 pt-3">
				<TabsList variant="underline">
					<TabsTrigger value="mcp">MCP 服务器</TabsTrigger>
				</TabsList>
			</div>
			<TabsContent value="mcp" className="mt-0 min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto w-full max-w-[840px] px-6 py-5">
					<McpSettings active={tab === "mcp"} />
				</div>
			</TabsContent>
		</Tabs>
	);
}
