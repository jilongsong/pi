import { Copy, Download, Link2, Share2, Trash2 } from "lucide-react";
import { Button } from "@/web/ui/components/button.tsx";
import { Sheet, SheetContent, SheetTrigger } from "@/web/ui/components/sheet.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

const rows = [
	{ icon: Link2, label: "复制链接" },
	{ icon: Copy, label: "复制内容" },
	{ icon: Download, label: "保存到文件" },
	{ icon: Share2, label: "发送到设备" },
];

export const sheetDemo = {
	id: "sheet",
	title: "Sheet",
	group: "Overlays",
	description: "iOS 底部抽屉：顶部圆角、拖拽把手、85vh 上限可滚动；与 Dialog 共用焦点与 Esc。",
	render: () => (
		<DemoSurface>
			<Sheet>
				<SheetTrigger asChild>
					<Button size="sm" variant="outline">
						打开底部抽屉
					</Button>
				</SheetTrigger>
				<SheetContent title="分享" description="选择一种方式">
					<div className="divide-y divide-border px-1">
						{rows.map((row) => (
							<button
								key={row.label}
								type="button"
								className="flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-[14px] transition-colors hover:bg-secondary/60"
							>
								<row.icon className="size-4 text-muted-foreground" />
								{row.label}
							</button>
						))}
						<button
							type="button"
							className="flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-[14px] text-destructive transition-colors hover:bg-destructive/10"
						>
							<Trash2 className="size-4" />
							删除
						</button>
					</div>
				</SheetContent>
			</Sheet>
		</DemoSurface>
	),
};
