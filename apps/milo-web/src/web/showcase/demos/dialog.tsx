import { Button } from "@/web/ui/components/button.tsx";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/web/ui/components/dialog.tsx";
import { Input } from "@/web/ui/components/input.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const dialogDemo = {
	id: "dialog",
	title: "Dialog",
	group: "Overlays",
	description: "遮罩模糊 + 居中玻璃卡片；带标题、描述、底部操作与右上关闭，Esc 与焦点陷阱由 Radix 处理。",
	render: () => (
		<DemoSurface>
			<div className="flex flex-wrap items-center gap-3">
				<Dialog>
					<DialogTrigger asChild>
						<Button variant="outline" size="sm">
							打开对话框
						</Button>
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>重命名文件</DialogTitle>
							<DialogDescription>文件会在当前目录中重命名，链接不会失效。</DialogDescription>
						</DialogHeader>
						<div className="mt-4 space-y-2">
							<label className="block text-[12px] font-medium text-muted-foreground" htmlFor="rename">
								文件名
							</label>
							<Input id="rename" defaultValue="report-final.md" />
						</div>
						<DialogFooter>
							<DialogClose asChild>
								<Button variant="ghost" size="sm">
									取消
								</Button>
							</DialogClose>
							<DialogClose asChild>
								<Button size="sm">保存</Button>
							</DialogClose>
						</DialogFooter>
					</DialogContent>
				</Dialog>

				<Dialog>
					<DialogTrigger asChild>
						<Button variant="destructive" size="sm">
							删除确认
						</Button>
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>删除这个文件？</DialogTitle>
							<DialogDescription>删除后无法恢复，引用它的页面会显示为空。</DialogDescription>
						</DialogHeader>
						<DialogFooter>
							<DialogClose asChild>
								<Button variant="ghost" size="sm">
									取消
								</Button>
							</DialogClose>
							<DialogClose asChild>
								<Button variant="destructive" size="sm">
									删除
								</Button>
							</DialogClose>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			</div>
		</DemoSurface>
	),
};
