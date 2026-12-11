import { Copy, Download, Link2, MoreHorizontal, Pencil, Share2, Trash2 } from "lucide-react";
import { Button } from "@/web/ui/components/button.tsx";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/web/ui/components/dropdown-menu.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const dropdownMenuDemo = {
	id: "dropdown-menu",
	title: "Dropdown Menu",
	group: "Overlays",
	description: "玻璃菜单：图标、快捷键、子菜单、可勾选项与危险项，键盘导航由 Radix 提供。",
	render: () => (
		<DemoSurface>
			<div className="flex flex-wrap items-center gap-3">
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant="outline" size="sm">
							<MoreHorizontal />
							文件操作
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start">
						<DropdownMenuLabel>文件</DropdownMenuLabel>
						<DropdownMenuItem>
							<Copy />
							复制
							<DropdownMenuShortcut>⌘C</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem>
							<Pencil />
							重命名
							<DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuSub>
							<DropdownMenuSubTrigger>
								<Share2 />
								分享
							</DropdownMenuSubTrigger>
							<DropdownMenuSubContent>
								<DropdownMenuItem>
									<Link2 />
									复制链接
								</DropdownMenuItem>
								<DropdownMenuItem>
									<Download />
									导出
								</DropdownMenuItem>
							</DropdownMenuSubContent>
						</DropdownMenuSub>
						<DropdownMenuSeparator />
						<DropdownMenuCheckboxItem defaultChecked>显示隐藏文件</DropdownMenuCheckboxItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem className="text-destructive focus:text-destructive">
							<Trash2 />
							删除
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>

				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button variant="ghost" size="sm">
							更多
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start">
						<DropdownMenuItem>偏好设置…</DropdownMenuItem>
						<DropdownMenuItem disabled>检查更新</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem>退出</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</DemoSurface>
	),
};
