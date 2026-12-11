import { Search } from "lucide-react";
import { useState } from "react";
import { Input } from "@/web/ui/components/input.tsx";
import { Textarea } from "@/web/ui/components/textarea.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function InputDemoBody() {
	const [name, setName] = useState("");

	return (
		<div className="max-w-md space-y-5">
			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground" htmlFor="name">
					名称
				</label>
				<Input id="name" placeholder="输入名称…" value={name} onChange={(event) => setName(event.target.value)} />
			</div>

			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground" htmlFor="search">
					搜索
				</label>
				<div className="relative">
					<Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<Input id="search" placeholder="搜索…" className="pl-8" />
				</div>
			</div>

			<div className="space-y-1.5">
				<label className="block text-[12px] font-medium text-muted-foreground" htmlFor="note">
					备注
				</label>
				<Textarea id="note" rows={3} placeholder="多行文本…" />
			</div>

			<div className="grid grid-cols-2 gap-3">
				<Input placeholder="禁用" disabled />
				<Input
					placeholder="错误"
					className="border-destructive/60 focus-visible:border-destructive focus-visible:ring-destructive/20"
				/>
			</div>
		</div>
	);
}

export const inputDemo = {
	id: "input",
	title: "Input & Textarea",
	group: "Inputs",
	description: "10px 圆角，半透明底，3px 焦点环；含搜索图标、禁用与错误态。",
	render: () => (
		<DemoSurface>
			<InputDemoBody />
		</DemoSurface>
	),
};
