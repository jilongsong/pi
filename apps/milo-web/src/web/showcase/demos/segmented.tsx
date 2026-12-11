import { Grid2x2, List, Rows3 } from "lucide-react";
import { useState } from "react";
import { Segmented } from "@/web/ui/components/segmented.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

type View = "list" | "grid" | "columns";

function SegmentedDemoBody() {
	const [view, setView] = useState<View>("list");
	const [range, setRange] = useState<"day" | "week" | "month">("week");

	const labels: Record<View, string> = { list: "列表", grid: "网格", columns: "分栏" };

	return (
		<div className="space-y-6">
			<Segmented
				aria-label="视图"
				value={view}
				onChange={setView}
				options={[
					{ value: "list", label: "列表", icon: <List className="size-3.5" /> },
					{ value: "grid", label: "网格", icon: <Grid2x2 className="size-3.5" /> },
					{ value: "columns", label: "分栏", icon: <Rows3 className="size-3.5" /> },
				]}
			/>

			<Segmented
				aria-label="时间范围"
				value={range}
				onChange={setRange}
				options={[
					{ value: "day", label: "日" },
					{ value: "week", label: "周" },
					{ value: "month", label: "月" },
				]}
			/>

			<p className="text-[13px] text-muted-foreground">
				当前：{labels[view]} · {range}
			</p>
		</div>
	);
}

export const segmentedDemo = {
	id: "segmented",
	title: "Segmented",
	group: "Controls",
	description: "凹槽轨道 + 白色浮起选中项，带图标与纯文字两种。",
	render: () => (
		<DemoSurface>
			<SegmentedDemoBody />
		</DemoSurface>
	),
};
