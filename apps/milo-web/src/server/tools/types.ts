// The host's extension platform: one named provider per capability.
//
// A provider returns an inline kernel extension, or null when its capability is
// absent from this process. The null case is what keeps a plain web build from
// declaring browser tools it cannot run.
import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import type { ApprovalBroker } from "../approvals.ts";
import type { AutomationRunContext } from "./automation.ts";
import type { BrowserContextStore } from "./browser-context.ts";
import type { TaskView } from "../tasks/index.ts";

/** Services a provider may need when the session is created. */
export interface HostToolContext {
	readonly approvals: ApprovalBroker;
	readonly browserContext: BrowserContextStore;
	/** The session's task contract; the tasks extension publishes into it. */
	readonly tasks: TaskView;
	/** Present only while a background automation run owns the session. */
	readonly runContext?: AutomationRunContext;
}

/**
 * A named extension contribution. `create` runs once per session, before the
 * kernel binds extensions, so a provider may inspect the environment and skip
 * registration without leaving a dead tool in the model's declarations.
 */
export interface HostExtensionProvider {
	/** Stable id used in diagnostics and composition errors. */
	readonly name: string;
	create(context: HostToolContext): InlineExtension | null;
}
