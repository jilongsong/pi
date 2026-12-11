import { Avatar } from "@/web/ui/components/avatar.tsx";
import { Badge } from "@/web/ui/components/badge.tsx";
import { Progress } from "@/web/ui/components/progress.tsx";
import { Spinner } from "@/web/ui/components/spinner.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const displayDemo = {
	id: "display",
	title: "Badge & Avatar",
	group: "Data",
	description: "状态标签、头像（首字母/在线点）、进度条与加载指示。",
	render: () => (
		<DemoSurface>
			<div className="space-y-8">
				<div className="flex flex-wrap items-center gap-2">
					<Badge>主要</Badge>
					<Badge variant="neutral">中性</Badge>
					<Badge variant="success">已完成</Badge>
					<Badge variant="warning">待处理</Badge>
					<Badge variant="danger">失败</Badge>
					<Badge variant="outline">草稿</Badge>
				</div>

				<div className="flex flex-wrap items-center gap-4">
					<Avatar name="Ada Lovelace" size="sm" />
					<Avatar name="Grace Hopper" size="md" status="online" />
					<Avatar name="Alan Turing" size="lg" status="busy" />
					<Avatar name="Linus Torvalds" size="xl" status="offline" />
					<Avatar name="张伟" size="lg" />
				</div>

				<div className="max-w-sm space-y-2">
					<div className="flex items-center justify-between text-[12px] text-muted-foreground">
						<span>同步进度</span>
						<span>65%</span>
					</div>
					<Progress value={65} aria-label="同步进度" />
				</div>

				<div className="flex items-center gap-3 text-[13px] text-muted-foreground">
					<Spinner size={14} />
					<Spinner size={18} className="text-primary" />
					<span>正在加载…</span>
				</div>
			</div>
		</DemoSurface>
	),
};
