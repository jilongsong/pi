import { ChevronRight, Plus, Search } from "lucide-react";
import { Button } from "@/web/ui/components/button.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const buttonDemo = {
	id: "button",
	title: "Button",
	group: "Controls",
	description: "28 / 32 / 40 px 三档高度，10px 圆角，按压回弹，焦点环 3px。",
	render: () => (
		<DemoSurface>
			<div className="space-y-7">
				<div className="flex flex-wrap items-center gap-3">
					<Button>主要</Button>
					<Button variant="secondary">次要</Button>
					<Button variant="outline">描边</Button>
					<Button variant="ghost">幽灵</Button>
					<Button variant="destructive">删除</Button>
					<Button variant="link">链接</Button>
				</div>

				<div className="flex flex-wrap items-end gap-3">
					<Button size="sm">小号</Button>
					<Button size="md">中号</Button>
					<Button size="lg">大号</Button>
					<Button size="icon" aria-label="新增">
						<Plus />
					</Button>
					<Button size="icon-lg" aria-label="搜索">
						<Search />
					</Button>
					<Button variant="outline" size="sm">
						下一步
						<ChevronRight />
					</Button>
				</div>

				<div className="flex flex-wrap items-center gap-3">
					<Button disabled>禁用</Button>
					<Button variant="outline" disabled>
						禁用描边
					</Button>
					<Button variant="secondary" disabled>
						禁用次要
					</Button>
				</div>
			</div>
		</DemoSurface>
	),
};
