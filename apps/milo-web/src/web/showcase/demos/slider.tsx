import { useState } from "react";
import { Slider } from "@/web/ui/components/slider.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function SliderDemoBody() {
	const [volume, setVolume] = useState(62);
	const [brightness, setBrightness] = useState(30);

	return (
		<div className="max-w-sm space-y-7">
			<div className="space-y-3">
				<div className="flex items-center justify-between text-[12px] text-muted-foreground">
					<span>音量</span>
					<span className="tabular-nums">{volume}</span>
				</div>
				<Slider value={volume} onChange={setVolume} aria-label="音量" />
			</div>

			<div className="space-y-3">
				<div className="flex items-center justify-between text-[12px] text-muted-foreground">
					<span>亮度</span>
					<span className="tabular-nums">{brightness}%</span>
				</div>
				<Slider value={brightness} onChange={setBrightness} aria-label="亮度" />
			</div>

			<div className="space-y-3 opacity-50">
				<div className="text-[12px] text-muted-foreground">禁用</div>
				<Slider value={45} disabled aria-label="禁用滑块" />
			</div>
		</div>
	);
}

export const sliderDemo = {
	id: "slider",
	title: "Slider",
	group: "Inputs",
	description: "已填充轨道 + 22px 白色滑块，按下轻微缩放。",
	render: () => (
		<DemoSurface>
			<SliderDemoBody />
		</DemoSurface>
	),
};
