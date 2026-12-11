import { useState } from "react";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/web/ui/components/select.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function SelectDemoBody() {
	const [language, setLanguage] = useState("zh");
	const [timezone, setTimezone] = useState("asia-shanghai");

	return (
		<div className="max-w-sm space-y-5">
			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground">语言</label>
				<Select value={language} onValueChange={setLanguage}>
					<SelectTrigger>
						<SelectValue placeholder="选择语言" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="zh">简体中文</SelectItem>
						<SelectItem value="en">English</SelectItem>
						<SelectItem value="ja">日本語</SelectItem>
					</SelectContent>
				</Select>
			</div>

			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground">时区</label>
				<Select value={timezone} onValueChange={setTimezone}>
					<SelectTrigger>
						<SelectValue placeholder="选择时区" />
					</SelectTrigger>
					<SelectContent>
						<SelectGroup>
							<SelectLabel>亚洲</SelectLabel>
							<SelectItem value="asia-shanghai">上海 · UTC+8</SelectItem>
							<SelectItem value="asia-tokyo">东京 · UTC+9</SelectItem>
							<SelectItem value="asia-singapore">新加坡 · UTC+8</SelectItem>
						</SelectGroup>
						<SelectSeparator />
						<SelectGroup>
							<SelectLabel>欧洲</SelectLabel>
							<SelectItem value="europe-london">伦敦 · UTC+0</SelectItem>
							<SelectItem value="europe-berlin">柏林 · UTC+1</SelectItem>
						</SelectGroup>
					</SelectContent>
				</Select>
			</div>

			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground">禁用</label>
				<Select disabled>
					<SelectTrigger>
						<SelectValue placeholder="不可选择" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="none">无</SelectItem>
					</SelectContent>
				</Select>
			</div>

			<p className="text-[12px] text-muted-foreground">
				当前：{language} · {timezone}
			</p>
		</div>
	);
}

export const selectDemo = {
	id: "select",
	title: "Select",
	group: "Overlays",
	description: "与 Input 同一套皮肤，面板为玻璃材质；分组、分隔线、选中勾、禁用态齐全。",
	render: () => (
		<DemoSurface>
			<SelectDemoBody />
		</DemoSurface>
	),
};
