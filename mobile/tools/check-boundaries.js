#!/usr/bin/env node
// Fails when code crosses a layer boundary described in mobile/ARCHITECTURE.md.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// Screens that may move to Swift/Kotlin later: outsiders use the folder's index only, and the folder imports no other feature.
const HOT_PATHS = [{ app: 'customer', feature: 'wheelbase' }];

const IMPORT_RE = /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(e.name)) out.push(p);
  }
  return out;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const errors = [];
const fail = (file, spec, why) => errors.push(`${rel(file)}: "${spec}" ${why}`);

function importsOf(file) {
  const src = fs.readFileSync(file, 'utf8');
  const out = [];
  for (const m of src.matchAll(IMPORT_RE)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function resolvesInto(file, spec, targetDir) {
  if (!spec.startsWith('.')) return false;
  return rel(path.resolve(path.dirname(file), spec)).startsWith(targetDir);
}

for (const file of walk(path.join(ROOT, 'packages/ui/src'))) {
  for (const spec of importsOf(file)) {
    if (spec.startsWith('@catodrive/core') || spec.startsWith('@/') || resolvesInto(file, spec, 'packages/core') || resolvesInto(file, spec, 'apps/')) fail(file, spec, 'ui is the bottom layer: it may not import core or an app');
  }
}

for (const file of walk(path.join(ROOT, 'packages/core/src'))) {
  if (rel(file).startsWith('packages/core/src/web/')) continue;
  for (const spec of importsOf(file)) {
    if (spec.startsWith('@/') || resolvesInto(file, spec, 'apps/')) fail(file, spec, 'core is shared by both apps: it may not import app code');
  }
}

for (const app of ['customer', 'partner']) {
  const other = app === 'customer' ? 'partner' : 'customer';
  for (const file of walk(path.join(ROOT, `apps/${app}`))) {
    if (rel(file).includes('/dist-android/')) continue;
    const here = rel(file);
    for (const spec of importsOf(file)) {
      if (resolvesInto(file, spec, `apps/${other}`)) fail(file, spec, `apps never import each other; move shared code to packages/core`);
      for (const hp of HOT_PATHS.filter((h) => h.app === app)) {
        const dir = `apps/${app}/src/features/${hp.feature}/`;
        const inside = here.startsWith(dir);
        if (!inside && spec.startsWith(`@/features/${hp.feature}/`)) fail(file, spec, `import "@/features/${hp.feature}" (its index), not its files`);
        if (inside && spec.startsWith('@/features/') && !spec.startsWith(`@/features/${hp.feature}`)) fail(file, spec, `hot-path module "${hp.feature}" may not import other features`);
      }
    }
  }
}

if (errors.length) {
  console.error(`check:boundaries found ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('check:boundaries OK');
