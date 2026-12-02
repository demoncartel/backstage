#!/usr/bin/env node
/* eslint-disable no-console */
// Converts CA1502 SARIF or Microsoft.CodeAnalysis.Metrics XML into the small
// complexity report JSON. Needs Node 24 (runs the TypeScript converter
// directly, no build step) and nothing else: no npm install.
//
//   node complexity-convert.mjs --out complexity.json [--root .] \
//     [--commit <sha>] [--branch <name>] [--tool-version <v>] [--generated-at <iso>] \
//     [--entity-ref component:default/my-service] \
//     <input.sarif | input.xml>...
//
// Without --entity-ref the output is the report itself (what a file behind the
// demoncartel.io/complexity-source annotation should contain). With it, the
// output is the body for POST /api/complexity/reports: { entityRef, report }.
//
// This file is the only place that touches the file system and the clock;
// the conversion itself is the pure code in ../src/convert.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { convertMetricsXml, convertSarif } from '../src/convert.ts';

const usage =
  'Usage: complexity-convert --out <file> [--root <dir>] [--commit <sha>] [--branch <name>] [--tool-version <v>] [--generated-at <iso>] [--entity-ref <ref>] <input>...';

function parseArgs(argv) {
  const opts = { inputs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--out':
        opts.out = value();
        break;
      case '--root':
        opts.root = value();
        break;
      case '--commit':
        opts.commit = value();
        break;
      case '--branch':
        opts.branch = value();
        break;
      case '--tool-version':
        opts.toolVersion = value();
        break;
      case '--entity-ref':
        opts.entityRef = value();
        break;
      case '--generated-at':
        opts.generatedAt = value();
        break;
      case '-h':
      case '--help':
        console.log(usage);
        process.exit(0);
        break;
      default:
        if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
        opts.inputs.push(a);
    }
  }
  return opts;
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.out || opts.inputs.length === 0) throw new Error(usage);
  const kinds = new Set(
    opts.inputs.map(f => (/\.xml$/i.test(f) ? 'xml' : 'sarif')),
  );
  if (kinds.size > 1)
    throw new Error('Do not mix SARIF and XML inputs in one run.');
  const options = {
    rootDir: resolve(opts.root ?? '.'),
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    commit: opts.commit || undefined,
    branch: opts.branch || undefined,
    toolVersion: opts.toolVersion || undefined,
  };
  const texts = opts.inputs.map(f => readFileSync(f, 'utf8'));
  const { report, warnings } = kinds.has('xml')
    ? convertMetricsXml(texts, options)
    : convertSarif(
        texts.map(t => JSON.parse(t)),
        options,
      );
  for (const w of warnings) console.error(`warning: ${w}`);
  const output = opts.entityRef
    ? { entityRef: opts.entityRef, report }
    : report;
  writeFileSync(opts.out, `${JSON.stringify(output, null, 2)}\n`);
  console.log(
    `Wrote ${opts.out}: ${report.methodCount} methods, max ${report.max}, median ${report.median}, ${report.over10} over 10, ${report.over20} over 20`,
  );
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
