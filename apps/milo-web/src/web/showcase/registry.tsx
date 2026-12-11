// The showcase is a registry: add one entry and the component appears in the
// sidebar and in the page. Order here is the order on screen.
import type { ReactNode } from "react";
import { liquidGlassDemo } from "./demos/liquid-glass.tsx";
import { buttonDemo } from "./demos/button.tsx";
import { switchDemo } from "./demos/switch.tsx";
import { segmentedDemo } from "./demos/segmented.tsx";
import { inputDemo } from "./demos/input.tsx";
import { sliderDemo } from "./demos/slider.tsx";
import { choiceDemo } from "./demos/choice.tsx";
import { displayDemo } from "./demos/display.tsx";
import { tabsDemo } from "./demos/tabs.tsx";
import { selectDemo } from "./demos/select.tsx";
import { dropdownMenuDemo } from "./demos/dropdown-menu.tsx";
import { dialogDemo } from "./demos/dialog.tsx";
import { sheetDemo } from "./demos/sheet.tsx";
import { popoverDemo } from "./demos/popover.tsx";
import { tooltipDemo } from "./demos/tooltip.tsx";
import { cardDemo } from "./demos/card.tsx";
import { listDemo } from "./demos/list.tsx";
import { toastDemo } from "./demos/toast.tsx";
import { alertDemo } from "./demos/alert.tsx";

export type Demo = {
	id: string;
	title: string;
	/** Sidebar grouping, e.g. "Material", "Controls", "Inputs". */
	group: string;
	description?: string;
	render: () => ReactNode;
};

export const demos: Demo[] = [
	liquidGlassDemo,
	buttonDemo,
	switchDemo,
	segmentedDemo,
	inputDemo,
	sliderDemo,
	choiceDemo,
	displayDemo,
	tabsDemo,
	selectDemo,
	dropdownMenuDemo,
	dialogDemo,
	sheetDemo,
	popoverDemo,
	tooltipDemo,
	cardDemo,
	listDemo,
	toastDemo,
	alertDemo,
];

export const groups: { name: string; items: Demo[] }[] = demos.reduce<{ name: string; items: Demo[] }[]>(
	(accumulator, demo) => {
		const group = accumulator.find((entry) => entry.name === demo.group);
		if (group) group.items.push(demo);
		else accumulator.push({ name: demo.group, items: [demo] });
		return accumulator;
	},
	[],
);
