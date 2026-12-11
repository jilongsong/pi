import { Alert } from "@/web/ui/components/alert.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const alertDemo = {
	id: "alert",
	title: "Alert",
	group: "Feedback",
	description: "内联提示条，四种语义色各配图标，可与标题、说明、操作组合。",
	render: () => (
		<DemoSurface>
			<div className="max-w-lg space-y-3">
				<Alert
					variant="info"
					title="有新版本可用"
					description="2.4.0 包含模型路由改进，重启后生效。"
				/>
				<Alert variant="success" title="已连接" description="本地服务运行在 127.0.0.1:8787。" />
				<Alert
					variant="warning"
					title="凭据即将过期"
					description="API key 在 3 天后失效，请提前更换。"
				/>
				<Alert variant="danger" title="认证失败" description="401 Authentication Fails，请检查 key。" />
			</div>
		</DemoSurface>
	),
};
