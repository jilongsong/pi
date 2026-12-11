import { useState } from "react";
import { Button } from "@/web/ui/components/button.tsx";
import {
	Toast,
	ToastAction,
	ToastClose,
	ToastDescription,
	ToastTitle,
} from "@/web/ui/components/toast.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

function ToastDemoBody() {
	const [saved, setSaved] = useState(false);
	const [failed, setFailed] = useState(false);

	return (
		<div className="flex flex-wrap items-center gap-3">
			<Button size="sm" onClick={() => setSaved(true)}>
				保存成功
			</Button>
			<Button size="sm" variant="destructive" onClick={() => setFailed(true)}>
				加载失败
			</Button>

			<Toast open={saved} onOpenChange={setSaved}>
				<div className="min-w-0 flex-1">
					<ToastTitle>已保存</ToastTitle>
					<ToastDescription>更改已同步到所有设备。</ToastDescription>
					<ToastAction altText="撤销" onClick={() => setSaved(false)}>
						撤销
					</ToastAction>
				</div>
				<ToastClose />
			</Toast>

			<Toast open={failed} onOpenChange={setFailed}>
				<div className="min-w-0 flex-1">
					<ToastTitle>加载失败</ToastTitle>
					<ToastDescription>网络不可达，请检查连接后重试。</ToastDescription>
				</div>
				<ToastClose />
			</Toast>
		</div>
	);
}

export const toastDemo = {
	id: "toast",
	title: "Toast",
	group: "Feedback",
	description: "右下角玻璃胶囊队列，可带操作按钮与关闭；支持滑动手势与自动消失。",
	render: () => (
		<DemoSurface>
			<ToastDemoBody />
		</DemoSurface>
	),
};
