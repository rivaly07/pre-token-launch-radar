#!/usr/bin/env node
// token-radar-01 entry point.
//
// Reads the sealed snapshot, scores it with lib/model.ts, then lays the judge's
// reading order down on disk: the board, the page's data, the page itself, the
// screenshots, and finally the dossier that binds all of it together.
//
// Flags:  --input <file|dir>   snapshot path; a dir is read as <dir>/snapshot.json
//         --output <dir>       where the artefacts land
// Falls back to env MAKEFUN_OUTPUT_DIR, then /input and /output.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { boardIssue, buildRadar, dataScript, parseSnapshot, SnapshotError } from './lib/model.ts';
import { buildDossier, DossierError, PLAIN_NAME } from './vendor/makefun-board.ts';

// The repo root is wherever this file sits, so `node main.ts` works from any cwd.
const SELF = process.argv[1];
const REPO_ROOT = dirname(resolve(SELF && SELF.length > 0 ? SELF : process.cwd()));

const INPUT_FALLBACK = '/input';
const OUTPUT_FALLBACK = '/output';
const MIN_SHOTS = 3;

// What the dossier is held to: the text cap in bytes, and the screenshot and
// dashboard budgets it must refuse to exceed.
const DOSSIER_CAPS = {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
};

// ---------------------------------------------------------------- reporting

/** Say why on stderr and leave with `code`. */
function bail(code: number, why: string): never {
  process.stderr.write(`token-radar: ${why}\n`);
  process.exit(code);
}

/** One line of progress: what was read, what was written, nothing else. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

// ---------------------------------------------------------------- arguments

/** `--name value` and `--name=value` both work; unfamiliar tokens are ignored. */
function readFlags(args: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i] ?? '';
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq > 2) {
      flags.set(token.slice(2, eq), token.slice(eq + 1));
      continue;
    }
    const name = token.slice(2);
    const value = args[i + 1];
    if (value !== undefined && !value.startsWith('--')) {
      flags.set(name, value);
      i += 1;
    } else {
      flags.set(name, '');
    }
  }
  return flags;
}

/** The first candidate that carries a usable path, trimmed. */
function firstPath(...candidates: Array<string | undefined>): string {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) return c.trim();
  }
  return '';
}

/** A directory argument means its snapshot.json; anything else is the file itself. */
function locateSnapshot(given: string): string {
  const absolute = resolve(given);
  let holdsDir = false;
  try {
    holdsDir = statSync(absolute).isDirectory();
  } catch {
    holdsDir = false;
  }
  return holdsDir ? join(absolute, 'snapshot.json') : absolute;
}

// ---------------------------------------------------------------- copying

interface CopyStats {
  /** Paths relative to the source directory, slash-separated, in name order. */
  rels: string[];
  files: number;
  bytes: number;
}

/**
 * Mirror regular files from one directory into another. Dot entries are
 * skipped, links and oddities are left behind, and subdirectories are only
 * walked when `nested` is set. `accept` can veto a file before it is written.
 */
function mirrorTree(from: string, into: string, nested: boolean, accept?: (rel: string) => void): CopyStats {
  mkdirSync(into, { recursive: true });
  const counts: CopyStats = { rels: [], files: 0, bytes: 0 };
  const queue: Array<{ src: string; dst: string; prefix: string }> = [{ src: from, dst: into, prefix: '' }];

  while (queue.length > 0) {
    const dir = queue.pop()!;
    for (const entry of readdirSync(dir.src, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = dir.prefix === '' ? entry.name : `${dir.prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!nested) continue;
        const sub = join(dir.dst, entry.name);
        mkdirSync(sub, { recursive: true });
        queue.push({ src: join(dir.src, entry.name), dst: sub, prefix: rel });
        continue;
      }
      if (!entry.isFile()) continue;
      accept?.(rel);
      const source = join(dir.src, entry.name);
      copyFileSync(source, join(dir.dst, entry.name));
      counts.rels.push(rel);
      counts.files += 1;
      counts.bytes += statSync(source).size;
    }
  }

  counts.rels.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return counts;
}

// ---------------------------------------------------------------- the run

function build(): void {
  const flags = readFlags(process.argv.slice(2));
  const inputArg = firstPath(flags.get('input'), INPUT_FALLBACK);
  const outDir = resolve(firstPath(flags.get('output'), process.env.MAKEFUN_OUTPUT_DIR, OUTPUT_FALLBACK));

  const snapshotFile = locateSnapshot(inputArg);
  if (!existsSync(snapshotFile)) {
    bail(2, `no snapshot file at ${snapshotFile} (pass --input or mount /input)`);
  }

  let snapshotText: string;
  try {
    snapshotText = readFileSync(snapshotFile, 'utf8');
  } catch (err) {
    bail(2, `cannot read ${snapshotFile}: ${(err as Error).message}`);
  }

  let parsed;
  try {
    parsed = parseSnapshot(snapshotText);
  } catch (err) {
    bail(1, err instanceof SnapshotError ? err.message : `snapshot is unusable: ${(err as Error).message}`);
  }

  const { board, radar } = buildRadar(parsed);
  const complaint = boardIssue(board, parsed);
  if (complaint !== null) bail(1, `board rejected: ${complaint}`);

  mkdirSync(outDir, { recursive: true });

  // 1. the scored board
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`, 'utf8');

  // 2. the numbers the page reads, ready for a script tag
  writeFileSync(join(outDir, 'data.js'), dataScript(radar), 'utf8');

  // 3. the page and its source, exactly as committed
  let page: CopyStats;
  try {
    page = mirrorTree(join(REPO_ROOT, 'dashboard'), join(outDir, 'dashboard'), true);
  } catch (err) {
    bail(1, `dashboard/ could not be copied: ${(err as Error).message}`);
  }

  // 4. the frames behind the claims: strict names, and a floor of three
  const badName = (rel: string): void => {
    if (!PLAIN_NAME.test(rel)) {
      bail(1, `screenshots/${rel}: an image name is 1-128 letters, digits, dot, _ or -, starting with a letter, digit or _`);
    }
  };
  let shots: CopyStats;
  try {
    shots = mirrorTree(join(REPO_ROOT, 'screenshots'), join(outDir, 'screenshots'), false, badName);
  } catch (err) {
    bail(1, `screenshots/ could not be copied: ${(err as Error).message}`);
  }
  if (shots.files < MIN_SHOTS) {
    bail(1, `screenshots/ gave ${shots.files} image${shots.files === 1 ? '' : 's'}, fewer than the ${MIN_SHOTS} a dossier needs`);
  }

  // 5. the dossier, last, over everything now on disk
  let dossier: Uint8Array;
  try {
    dossier = buildDossier(outDir, DOSSIER_CAPS);
  } catch (err) {
    bail(1, err instanceof DossierError ? err.message : `dossier failed: ${(err as Error).message}`);
  }
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  say(`token-radar: read ${parsed.protocols.length} protocols and ${parsed.watchlist.length} watchlist slugs, scored ${board.length} rows`);
  say(
    `wrote board.json, data.js, dashboard/ (${page.files} files), screenshots/ (${shots.files} images), dossier.json (${dossier.byteLength} bytes)`,
  );
}

function main(): void {
  try {
    build();
  } catch (err) {
    bail(1, err instanceof Error ? err.message : String(err));
  }
}

main();