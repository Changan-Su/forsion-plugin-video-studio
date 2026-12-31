// A command line alone is not evidence that the Director saw a sheet. Match a successful
// producer to a later successful view of its exact output, including the ranges in that row.
export function scoutEvidence(ev) {
  const viewed = new Set(), sources = new Set(), selected = new Set(), demos = new Set();
  for (const call of ev.tools) {
    if (call.name !== 'run_bash' || !/fvs\.mjs[^\n]{0,8}\bscout\b/.test(call.args)) continue;
    const result = ev.results.find(r => r.id === call.id && !r.isError);
    if (!result) continue;
    let pending = [];
    for (const line of result.result.split(/\r?\n/)) {
      const src = line.match(/^(.+?) · full · [\d.]+ s · sampling step [\d.]+ s · source frames: /);
      const demo = line.match(/^(.+?) · full · demo candidate [\d.]+–[\d.]+ s · picture settles near /);
      const row = line.match(/^(.+) · (.+) · source ([\d.e+-]+)–([\d.e+-]+) s$/);
      if (demo) pending.push([demos, demo[1].replace(/^\.\//, '')]);
      if (src) pending.push([sources, src[1].replace(/^\.\//, '')]);
      if (row) pending.push([selected, row.slice(1).join('|')]);
      if (!line.startsWith('View ')) continue;
      const path = line.slice(5).trim();
      const norm = s => s.replaceAll('\\', '/').replace(/^\/private\/var\//, '/var/').replace(/^\/private\/tmp\//, '/tmp/');
      const seen = ev.tools.some(t => {
        if (t.name !== 'view_image' || t.order <= result.order) return false;
        let args;
        try { args = JSON.parse(t.args); } catch { return false; }
        return typeof args.path === 'string' && norm(args.path) === norm(path) &&
          ev.results.some(r => r.id === t.id && !r.isError && r.result.startsWith('Loaded image '));
      });
      if (seen) {
        viewed.add(path);
        for (const [set, value] of pending) set.add(value);
      }
      pending = [];
    }
  }
  return { count: viewed.size, sources, demos, has: w => selected.has([w.id, w.src, w.start, w.end].join('|')) };
}
