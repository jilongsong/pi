import { Bell, Copy, Settings2, Share2, Trash2 } from "lucide-react";
import { Button } from "@/web/ui/components/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/web/ui/components/tooltip.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

const actions = [
	{ icon: Copy, label: "复制", shortcut: "⌘C" },
	{ icon: Share2, label: "分享", shortcut: "⌘⇧S" },
	{ icon: Bell, label: "提醒", shortcut: "⌘⇧N" },
	{ icon: Settings2, label: "设置" },
	{ icon: Trash2, label: "删除", shortcut: "⌘⌫" },
];

export const tooltipDemo = {
	id: "tooltip",
	title: "Tooltip",
	group: "Overlays",
	description: "深色半透明气泡 + 小箭头，300ms 延迟；用于图标按钮的说明与快捷键提示。",
	render: () => (
		<DemoSurface>
			<div className="flex flex-wrap items-center gap-2">
				{actions.map((action) => (
					<Tooltip key={action.label}>
						<TooltipTrigger asChild>
							<Button variant="outline" size="icon" aria-label={action.label}>
								<action.icon />
							</Button>
						</TooltipTrigger>
						<TooltipContent>
							{action.label}
							{action.shortcut ? <span className="ml-1.5 opacity-60">{action.shortcut}</span> : null}
						</TooltipContent>
					</Tooltip>
				))}
			</div>
		</DemoSurface>
	),
};
