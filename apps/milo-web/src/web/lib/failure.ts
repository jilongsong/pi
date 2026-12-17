// Turns whatever a request or the session stream threw into something a person
// can read: one sentence, an optional detail, and whether retrying can help.
//
// The page never shows an API path. A path is a developer's handle on our own
// routes; a person needs to know what happened and what to do next, and a raw
// "502 /api/v1/sessions" reads as a broken app even while the backend restarts
// underneath the page.
import { ApiFailure } from "../api.ts";

export type Failure = {
	/** One sentence: what happened, in the user's terms. */
	title: string;
	/** The server's own message, or the next step. Absent when the title says enough. */
	detail?: string;
	/** True when the same action could succeed once the connection is back. */
	retryable: boolean;
};

/** The snapshot route is `/api/v1/sessions/<id>`; nothing deeper is a session. */
const SESSION_SNAPSHOT = /^\/api\/v1\/sessions\/[^/]+$/;

/** A session that does not exist will never answer, however long the stream retries. */
export function isMissingSession(cause: unknown): boolean {
	return cause instanceof ApiFailure && cause.status === 404 && SESSION_SNAPSHOT.test(cause.path);
}

/** Detail lines are a tooltip, not a second paragraph: keep one short line. */
function shorten(text: string): string | undefined {
	const line = text.replace(/\s+/g, " ").trim();
	if (line.length === 0) return undefined;
	return line.length > 300 ? `${line.slice(0, 300)}…` : line;
}

function describeHttp(failure: ApiFailure): Failure {
	const detail = shorten(failure.detail);
	if (failure.status === 502 || failure.status === 503 || failure.status === 504) {
		return {
			title: "本地服务没有响应",
			detail: "后端可能正在重启，连接恢复后会自动把这条会话补回来。",
			retryable: true,
		};
	}
	if (failure.status === 404) {
		if (SESSION_SNAPSHOT.test(failure.path)) {
			return {
				title: "这个会话已经不在了",
				detail: "它可能被删除，或后端重启后无法重新打开。",
				retryable: true,
			};
		}
		return { title: "没有找到要的内容", ...(detail ? { detail } : {}), retryable: false };
	}
	if (failure.status === 401 || failure.status === 403) {
		return { title: "凭证缺失或已失效", ...(detail ? { detail } : {}), retryable: false };
	}
	if (failure.status >= 500) {
		return {
			title: "服务处理这次请求时出错了",
			detail: detail ?? `HTTP ${failure.status}`,
			retryable: true,
		};
	}
	// A 4xx carries the kernel's own explanation, written for a person.
	if (detail) return { title: "操作没有完成", detail, retryable: false };
	return { title: "操作没有完成", detail: `HTTP ${failure.status}`, retryable: false };
}

export function describeFailure(cause: unknown): Failure {
	if (cause instanceof ApiFailure) return describeHttp(cause);
	if (cause instanceof TypeError) {
		return {
			title: "连不上本地服务",
			detail: "后端可能没有启动或正在重启，恢复后会自动重连。",
			retryable: true,
		};
	}
	const detail = cause instanceof Error ? shorten(cause.message) : shorten(String(cause));
	if (detail && /failed to fetch|fetch failed|networkerror|load failed/i.test(detail)) {
		return {
			title: "连不上本地服务",
			detail: "后端可能没有启动或正在重启，恢复后会自动重连。",
			retryable: true,
		};
	}
	return { title: "这次操作没有完成", ...(detail ? { detail } : {}), retryable: true };
}

/**
 * A runtime failure the agent reported over the stream (auth, rate limit, a
 * provider that refused the request). It is a message about this turn, not about
 * the connection, so retrying the page cannot help.
 */
export function describeRuntimeFailure(message: string): Failure {
	const detail = shorten(message);
	return {
		title: "这次请求失败了",
		...(detail ? { detail } : {}),
		retryable: false,
	};
}

/** One line for a form that renders its own error text: the title, then the detail. */
export function failureText(cause: unknown): string {
	const failure = describeFailure(cause);
	return failure.detail ? `${failure.title}：${failure.detail}` : failure.title;
}
