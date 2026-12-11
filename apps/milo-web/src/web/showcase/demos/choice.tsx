import { useState } from "react";
import { Checkbox } from "@/web/ui/components/checkbox.tsx";
import { RadioGroup, RadioGroupItem } from "@/web/ui/components/radio.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

const options = ["自动同步", "启动时恢复会话", "发送匿名统计"];

function ChoiceDemoBody() {
	const [checked, setChecked] = useState<string[]>(["自动同步"]);
	const [plan, setPlan] = useState("pro");

	const toggle = (option: string): void => {
		setChecked((current) =>
			current.includes(option) ? current.filter((item) => item !== option) : [...current, option],
		);
	};

	return (
		<div className="grid gap-10 sm:grid-cols-2">
			<div className="space-y-3">
				<div className="text-[12px] font-medium text-muted-foreground">复选框</div>
				{options.map((option) => (
					<label key={option} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
						<Checkbox checked={checked.includes(option)} onCheckedChange={() => toggle(option)} />
						{option}
					</label>
				))}
				<label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
					<Checkbox checked="indeterminate" />
					<span className="text-muted-foreground">部分选中</span>
				</label>
				<label className="flex cursor-not-allowed items-center gap-2.5 text-[13px] opacity-50">
					<Checkbox checked disabled />
					禁用
				</label>
			</div>

			<div className="space-y-3">
				<div className="text-[12px] font-medium text-muted-foreground">单选组</div>
				<RadioGroup value={plan} onValueChange={setPlan}>
					{[
						{ value: "free", label: "免费版", hint: "每月 100 次请求" },
						{ value: "pro", label: "专业版", hint: "无限请求，优先队列" },
						{ value: "team", label: "团队版", hint: "共享工作区与审计日志" },
					].map((item) => (
						<label key={item.value} className="flex cursor-pointer items-start gap-2.5">
							<RadioGroupItem value={item.value} className="mt-0.5" />
							<span>
								<span className="block text-[13px]">{item.label}</span>
								<span className="block text-[11px] text-muted-foreground">{item.hint}</span>
							</span>
						</label>
					))}
				</RadioGroup>
				<p className="text-[11px] text-muted-foreground">当前：{plan}</p>
			</div>
		</div>
	);
}

export const choiceDemo = {
	id: "choice",
	title: "Checkbox & Radio",
	group: "Inputs",
	description: "18px 方框与圆点，选中为主色；支持 indeterminate、禁用与带说明的单选组。",
	render: () => (
		<DemoSurface>
			<ChoiceDemoBody />
		</DemoSurface>
	),
};
