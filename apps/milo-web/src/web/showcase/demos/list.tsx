import { Bell, ChevronRight, Cloud, CreditCard, Lock, User } from "lucide-react";
import { Avatar } from "@/web/ui/components/avatar.tsx";
import { Badge } from "@/web/ui/components/badge.tsx";
import { ListGroup, ListItem } from "@/web/ui/components/list.tsx";
import { Switch } from "@/web/ui/components/switch.tsx";
import { DemoSurface } from "../DemoSurface.tsx";

export const listDemo = {
	id: "list",
	title: "List",
	group: "Layout",
	description: "iOS 设置式分组列表：分组标题、发丝分割线、右侧值/箭头/开关。",
	render: () => (
		<DemoSurface>
			<div className="max-w-md space-y-7">
				<ListGroup title="账户">
					<ListItem
						title="个人资料"
						subtitle="Ada Lovelace"
						leading={<User className="size-4" />}
						trailing={<ChevronRight className="size-4" />}
					/>
					<ListItem
						title="订阅"
						leading={<CreditCard className="size-4" />}
						trailing={<Badge variant="success">专业版</Badge>}
					/>
					<ListItem
						title="隐私"
						leading={<Lock className="size-4" />}
						trailing={<ChevronRight className="size-4" />}
					/>
				</ListGroup>

				<ListGroup title="通知" footer="关闭通知后，应用仍会在启动时同步数据。">
					<ListItem
						title="提醒"
						leading={<Bell className="size-4" />}
						trailing={<Switch checked aria-label="提醒" />}
					/>
					<ListItem
						title="云同步"
						subtitle="最近同步 2 分钟前"
						leading={<Cloud className="size-4" />}
						trailing={<Switch checked={false} aria-label="云同步" />}
					/>
				</ListGroup>

				<ListGroup>
					<ListItem title="成员" leading={<Avatar name="Grace Hopper" size="sm" />} trailing="12 人" />
				</ListGroup>
			</div>
		</DemoSurface>
	),
};
