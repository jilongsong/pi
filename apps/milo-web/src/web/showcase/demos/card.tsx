import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/web/ui/components/card.tsx";
import { Button } from "@/web/ui/components/button.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const cardDemo = {
	id: "card",
	title: "Card",
	group: "Layout",
	description: "毛玻璃卡片，16px 圆角，标题/描述/内容/底部四段结构。",
	render: () => (
		<DemoSurface>
			<div className="grid gap-5 sm:grid-cols-2">
				<Card>
					<CardHeader>
						<CardTitle>同步设置</CardTitle>
						<CardDescription>这些更改会应用到所有已连接的设备。</CardDescription>
					</CardHeader>
					<CardContent className="text-[13px] leading-6 text-muted-foreground">
						卡片内部是半透明的，能透出背景渐变。适合放设置摘要、状态说明或简短表单。
					</CardContent>
					<CardFooter>
						<Button size="sm">保存</Button>
						<Button size="sm" variant="ghost">
							取消
						</Button>
					</CardFooter>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>存储空间</CardTitle>
						<CardDescription>已使用 42.6 GB，共 128 GB</CardDescription>
					</CardHeader>
					<CardContent>
						<div className="flex h-24 items-end gap-1.5">
							{[38, 52, 44, 68, 60, 76, 58, 84, 72, 66, 90, 78].map((height, index) => (
								<div
									key={index}
									className="flex-1 rounded-sm bg-primary/25"
									style={{ height: `${height}%` }}
								/>
							))}
						</div>
					</CardContent>
					<CardFooter>
						<span className="text-[12px] text-muted-foreground">最近 12 周</span>
					</CardFooter>
				</Card>
			</div>
		</DemoSurface>
	),
};
