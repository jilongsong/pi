import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/web/ui/components/tabs.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const tabsDemo = {
	id: "tabs",
	title: "Tabs",
	group: "Navigation",
	description: "同一套 primitive 的两种外观：iOS 分段式（选中浮起）与设置页下划线式。",
	render: () => (
		<DemoSurface>
			<div className="space-y-8">
				<Tabs defaultValue="general">
					<TabsList variant="segmented">
						<TabsTrigger value="general">通用</TabsTrigger>
						<TabsTrigger value="appearance">外观</TabsTrigger>
						<TabsTrigger value="advanced">高级</TabsTrigger>
					</TabsList>
					<TabsContent value="general">
						<p className="text-[13px] leading-6 text-muted-foreground">
							通用设置：启动行为、默认工作目录、语言。
						</p>
					</TabsContent>
					<TabsContent value="appearance">
						<p className="text-[13px] leading-6 text-muted-foreground">外观设置：主题、强调色、密度。</p>
					</TabsContent>
					<TabsContent value="advanced">
						<p className="text-[13px] leading-6 text-muted-foreground">高级设置：模型路由、缓存、日志级别。</p>
					</TabsContent>
				</Tabs>

				<Tabs defaultValue="overview">
					<TabsList variant="underline">
						<TabsTrigger value="overview">概览</TabsTrigger>
						<TabsTrigger value="activity">活动</TabsTrigger>
						<TabsTrigger value="settings">设置</TabsTrigger>
					</TabsList>
					<TabsContent value="overview">
						<p className="text-[13px] leading-6 text-muted-foreground">概览：本周使用 12.4 小时，完成 38 个任务。</p>
					</TabsContent>
					<TabsContent value="activity">
						<p className="text-[13px] leading-6 text-muted-foreground">活动：最近 7 天有 5 天活跃。</p>
					</TabsContent>
					<TabsContent value="settings">
						<p className="text-[13px] leading-6 text-muted-foreground">设置：通知、隐私、导出。</p>
					</TabsContent>
				</Tabs>
			</div>
		</DemoSurface>
	),
};
