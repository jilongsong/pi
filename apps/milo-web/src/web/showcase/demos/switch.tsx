import { useState } from "react";
import { Switch } from "@/web/ui/components/switch.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function SwitchDemoBody() {
	const [wifi, setWifi] = useState(true);
	const [bluetooth, setBluetooth] = useState(false);

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center gap-8">
				<Switch checked={wifi} onCheckedChange={setWifi} aria-label="Wi-Fi" />
				<Switch checked={bluetooth} onCheckedChange={setBluetooth} aria-label="蓝牙" />
				<Switch checked disabled aria-label="禁用开启" />
				<Switch checked={false} disabled aria-label="禁用关闭" />
			</div>

			<div className="max-w-sm divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50 backdrop-blur-xl">
				<div className="flex items-center justify-between px-4 py-3">
					<span className="text-[13px]">Wi-Fi</span>
					<Switch checked={wifi} onCheckedChange={setWifi} aria-label="列表中的 Wi-Fi" />
				</div>
				<div className="flex items-center justify-between px-4 py-3">
					<span className="text-[13px]">蓝牙</span>
					<Switch checked={bluetooth} onCheckedChange={setBluetooth} aria-label="列表中的蓝牙" />
				</div>
			</div>
		</div>
	);
}

export const switchDemo = {
	id: "switch",
	title: "Switch",
	group: "Controls",
	description: "iOS 比例 44×26，系统绿，含设置列表用法。",
	render: () => (
		<DemoSurface>
			<SwitchDemoBody />
		</DemoSurface>
	),
};
