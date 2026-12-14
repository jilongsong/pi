const queries = [
	"pi feishu",
	"pi lark extension",
	"pi feishu bridge",
	"keywords:pi-package feishu",
	"keywords:pi-package lark",
];
const seen = new Map();
for (const q of queries) {
	const res = await fetch(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=25`);
	const j = await res.json();
	for (const o of j.objects) {
		const p = o.package;
		const text = `${p.name} ${p.description ?? ""}`.toLowerCase();
		if (!/(feishu|lark)/.test(text)) continue;
		if (!/(pi\b|pi-|pi_|pi$|agent|mcp|lark)/.test(text)) continue;
		const prev = seen.get(p.name);
		if (prev) continue;
		seen.set(p.name, { name: p.name, version: p.version, date: p.date?.slice(0, 10), dl: o.downloads?.monthly ?? 0, desc: (p.description ?? "").replace(/\s+/g, " "), q });
	}
}
for (const v of [...seen.values()].sort((a, b) => b.dl - a.dl)) {
	console.log(`${String(v.dl).padStart(9)}  ${v.name}@${v.version}  ${v.date}\n           ${v.desc.slice(0, 190)}`);
}
