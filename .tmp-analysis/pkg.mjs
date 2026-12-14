for (const name of process.argv.slice(2)) {
	const r = await fetch(`https://registry.npmjs.org/${name}`);
	if (!r.ok) { console.log(`${name}: HTTP ${r.status}`); continue; }
	const j = await r.json();
	const v = j["dist-tags"]?.latest;
	const p = j.versions?.[v] ?? {};
	console.log(`\n## ${name}@${v}  ${(p.dist?.unpackedSize/1024||0).toFixed(0)}KB  ${j.time?.[v]?.slice(0,10)}`);
	console.log(`desc: ${(p.description||"").slice(0,220)}`);
	console.log(`pi: ${JSON.stringify(p.pi ?? null)}`);
	console.log(`peer: ${JSON.stringify(p.peerDependencies ?? {})}`);
	console.log(`deps: ${Object.keys(p.dependencies ?? {}).join(", ").slice(0,180)}`);
	console.log(`repo: ${p.repository?.url ?? "-"}`);
	console.log(`kw: ${(p.keywords||[]).join(",").slice(0,120)}`);
}
