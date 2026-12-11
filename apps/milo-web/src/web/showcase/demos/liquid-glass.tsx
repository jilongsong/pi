import { LiquidGlass } from "@/web/ui/liquid-glass/LiquidGlass.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const liquidGlassDemo = {
	id: "liquid-glass",
	title: "Liquid Glass",
	group: "Material",
	description: "本地复刻：SVG 边缘折射与色差、描边高光、指针弹性；布局走文档流，尺寸随内容变化。",
	render: () => (
		<DemoSurface>
			<div className="flex flex-wrap items-end gap-6">
				<LiquidGlass cornerRadius={26} padding="18px 20px" className="w-[300px]">
					<div className="text-[15px] font-semibold">Standard</div>
					<p className="mt-1 text-[13px] leading-5 text-muted-foreground">默认位移图，适合卡片与面板</p>
				</LiquidGlass>

				<LiquidGlass cornerRadius={999} padding="10px 20px" mode="prominent" shadow="soft" className="w-[140px]">
					<span className="block text-center text-[14px] font-semibold">Prominent</span>
				</LiquidGlass>

				<LiquidGlass cornerRadius={999} padding="0" elasticity={0.35} mode="prominent" shadow="none" className="w-11">
					<span className="grid size-11 place-items-center text-[18px] leading-none">＋</span>
				</LiquidGlass>

				<LiquidGlass cornerRadius={20} padding="16px" mode="polar" shadow="strong" className="w-[230px]">
					<div className="text-[13px] font-medium">Polar</div>
					<p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">更柔和的边缘弯曲</p>
				</LiquidGlass>
			</div>
		</DemoSurface>
	),
};
