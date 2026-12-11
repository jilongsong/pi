import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/web/ui/components/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "@/web/ui/components/popover.tsx";
import { Slider } from "@/web/ui/components/slider.tsx";
import { Switch } from "@/web/ui/components/switch.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function PopoverDemoBody() {
	const [compact, setCompact] = useState(true);
	const [zoom, setZoom] = useState(80);

	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button variant="outline" size="sm">
					<SlidersHorizontal />
					显示选项
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start">
				<div className="space-y-4">
					<div className="flex items-center justify-between">
						<div>
							<div className="text-[13px] font-medium">紧凑模式</div>
							<div className="text-[11px] text-muted-foreground">减少行高，显示更多内容</div>
						</div>
						<Switch checked={compact} onCheckedChange={setCompact} aria-label="紧凑模式" />
					</div>
					<div className="space-y-2">
						<div className="flex items-center justify-between text-[12px] text-muted-foreground">
							<span>缩放</span>
							<span className="tabular-nums">{zoom}%</span>
						</div>
						<Slider value={zoom} onChange={setZoom} aria-label="缩放" />
					</div>
				</div>
			</PopoverContent>
		</Popover>
	);
}

export const popoverDemo = {
	id: "popover",
	title: "Popover",
	group: "Overlays",
	description: "玻璃浮层容器，可放开关、滑块等即时生效的控件；点击外部关闭。",
	render: () => (
		<DemoSurface>
			<PopoverDemoBody />
		</DemoSurface>
	),
};
