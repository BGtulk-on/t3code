import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

export const TRANSLATION_PATH_RE = /^apps\/[^/]+\/src\/i18n\/translations\/[^/]+\.json$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function skipWhitespace(raw, start) {
  let index = start;
  while (index < raw.length) {
    const code = raw.charCodeAt(index);
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      index += 1;
    } else {
      break;
    }
  }
  return index;
}

function scanStringEnd(raw, start) {
  if (raw[start] !== '"') {
    throw new Error(`Expected JSON string at offset ${start}.`);
  }
  let index = start + 1;
  while (index < raw.length) {
    const char = raw[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === '"') {
      return index + 1;
    }
    index += 1;
  }
  throw new Error(`Unterminated JSON string starting at offset ${start}.`);
}

function scanValueEnd(raw, start) {
  const first = raw[start];
  if (first === '"') {
    return scanStringEnd(raw, start);
  }
  if (first === "{" || first === "[") {
    let depth = 0;
    let index = start;
    while (index < raw.length) {
      const char = raw[index];
      if (char === '"') {
        index = scanStringEnd(raw, index);
        continue;
      }
      if (char === "{" || char === "[") {
        depth += 1;
      } else if (char === "}" || char === "]") {
        depth -= 1;
        if (depth === 0) {
          return index + 1;
        }
      }
      index += 1;
    }
    throw new Error(`Unterminated JSON container starting at offset ${start}.`);
  }
  let index = start;
  while (index < raw.length) {
    const char = raw[index];
    if (
      char === "," ||
      char === "}" ||
      char === "]" ||
      char === " " ||
      char === "\t" ||
      char === "\n" ||
      char === "\r"
    ) {
      break;
    }
    index += 1;
  }
  if (index === start) {
    throw new Error(`Expected JSON value at offset ${start}.`);
  }
  return index;
}

/**
 * Extracts each top-level entry from a JSON object as `key -> rawEntryText`,
 * preserving exact indentation and compact inner formatting without trailing commas.
 */
export function extractTopLevelJsonEntries(raw) {
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error("Translation catalog must be a JSON object.");
  }

  let index = skipWhitespace(raw, 0);
  if (raw[index] !== "{") {
    throw new Error("Expected '{' at start of JSON object.");
  }
  index = skipWhitespace(raw, index + 1);

  const entries = new Map();
  if (raw[index] === "}") {
    index = skipWhitespace(raw, index + 1);
    if (index !== raw.length) {
      throw new Error("Unexpected trailing content after JSON object.");
    }
    return entries;
  }

  while (index < raw.length) {
    let entryStart = index;
    while (entryStart > 0 && (raw[entryStart - 1] === " " || raw[entryStart - 1] === "\t")) {
      entryStart -= 1;
    }
    const keyEnd = scanStringEnd(raw, index);
    const key = JSON.parse(raw.slice(index, keyEnd));
    if (entries.has(key)) {
      throw new Error(`Duplicate translation key "${key}".`);
    }

    index = skipWhitespace(raw, keyEnd);
    if (raw[index] !== ":") {
      throw new Error(`Expected ':' after key "${key}".`);
    }
    index = skipWhitespace(raw, index + 1);

    const valueEnd = scanValueEnd(raw, index);
    let entryText = raw.slice(entryStart, valueEnd);
    if (entryText[0] !== " " && entryText[0] !== "\t") {
      entryText = `  ${entryText}`;
    }
    entries.set(key, entryText);

    index = skipWhitespace(raw, valueEnd);
    const next = raw[index];
    if (next === ",") {
      index = skipWhitespace(raw, index + 1);
      continue;
    }
    if (next === "}") {
      index = skipWhitespace(raw, index + 1);
      if (index !== raw.length) {
        throw new Error("Unexpected trailing content after JSON object.");
      }
      return entries;
    }
    throw new Error(`Expected ',' or '}' after entry "${key}".`);
  }

  throw new Error("Unterminated JSON object.");
}

function toNullProtoObject(raw) {
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error("Translation catalog must be a JSON object.");
  }
  const copy = Object.create(null);
  for (const [key, value] of Object.entries(parsed)) {
    copy[key] = value;
  }
  return copy;
}

export function mergeTranslationCatalogs(baseRaw, oursRaw, theirsRaw) {
  const base = toNullProtoObject(baseRaw);
  const ours = toNullProtoObject(oursRaw);
  const theirs = toNullProtoObject(theirsRaw);
  const oursEntries = extractTopLevelJsonEntries(oursRaw);
  const theirsEntries = extractTopLevelJsonEntries(theirsRaw);

  const conflicts = [];
  const merged = [];
  const expected = Object.create(null);

  for (const [key, theirsRawEntry] of theirsEntries) {
    const hasBase = Object.hasOwn(base, key);
    const hasOurs = Object.hasOwn(ours, key);
    if (hasBase && !hasOurs) {
      if (!NodeUtil.isDeepStrictEqual(theirs[key], base[key])) {
        conflicts.push(key);
      }
      continue;
    }
    if (hasOurs) {
      if (NodeUtil.isDeepStrictEqual(ours[key], theirs[key])) {
        merged.push({ key, raw: theirsRawEntry });
        expected[key] = theirs[key];
      } else if (hasBase && NodeUtil.isDeepStrictEqual(ours[key], base[key])) {
        merged.push({ key, raw: theirsRawEntry });
        expected[key] = theirs[key];
      } else if (hasBase && NodeUtil.isDeepStrictEqual(theirs[key], base[key])) {
        merged.push({ key, raw: oursEntries.get(key) });
        expected[key] = ours[key];
      } else {
        conflicts.push(key);
      }
      continue;
    }
    merged.push({ key, raw: theirsRawEntry });
    expected[key] = theirs[key];
  }

  let lastPlacedKey = null;
  for (const [key, oursRawEntry] of oursEntries) {
    if (theirsEntries.has(key)) {
      lastPlacedKey = key;
      continue;
    }
    if (Object.hasOwn(base, key)) {
      if (!NodeUtil.isDeepStrictEqual(ours[key], base[key])) {
        conflicts.push(key);
      }
      continue;
    }
    const anchorIndex =
      lastPlacedKey === null ? -1 : merged.findIndex((entry) => entry.key === lastPlacedKey);
    if (anchorIndex === -1) {
      merged.push({ key, raw: oursRawEntry });
    } else {
      merged.splice(anchorIndex + 1, 0, { key, raw: oursRawEntry });
    }
    expected[key] = ours[key];
    lastPlacedKey = key;
  }

  if (conflicts.length > 0) {
    return { ok: false, conflicts };
  }

  const content =
    merged.length === 0 ? "{}\n" : `{\n${merged.map((entry) => entry.raw).join(",\n")}\n}\n`;
  if (!NodeUtil.isDeepStrictEqual(toNullProtoObject(content), expected)) {
    throw new Error("Merged translation catalog failed round-trip equality check.");
  }
  return { ok: true, content };
}

function readGitStage(cwd, stage, file) {
  try {
    return NodeChildProcess.execFileSync("git", ["show", `:${stage}:${file}`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

function parseCliCwd(argv) {
  const cwdFlagIndex = argv.indexOf("--cwd");
  if (cwdFlagIndex !== -1 && argv[cwdFlagIndex + 1]) {
    return NodePath.resolve(argv[cwdFlagIndex + 1]);
  }
  return process.cwd();
}

function runCli(argv) {
  const cwd = parseCliCwd(argv);
  const rawList = NodeChildProcess.execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=U", "-z"],
    {
      cwd,
      encoding: "utf8",
    },
  );
  const unmerged = rawList
    .split("\0")
    .filter((file) => file.length > 0 && TRANSLATION_PATH_RE.test(file));
  if (unmerged.length === 0) {
    return 0;
  }

  let failed = false;
  for (const file of unmerged) {
    const baseRaw = readGitStage(cwd, 1, file) ?? "{}\n";
    const oursRaw = readGitStage(cwd, 2, file);
    const theirsRaw = readGitStage(cwd, 3, file);
    if (oursRaw === null || theirsRaw === null) {
      console.error(`${file}: missing ours/theirs stage, leaving unmerged.`);
      failed = true;
      continue;
    }

    let result;
    try {
      result = mergeTranslationCatalogs(baseRaw, oursRaw, theirsRaw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${file}: failed to parse/merge (${message}), leaving unmerged.`);
      failed = true;
      continue;
    }

    if (!result.ok) {
      console.error(`${file}: conflicting translation keys: ${result.conflicts.join(", ")}`);
      failed = true;
      continue;
    }

    NodeFS.writeFileSync(NodePath.join(cwd, file), result.content, "utf8");
    NodeChildProcess.execFileSync("git", ["add", "--", file], { cwd });
    console.log(`Merged translation catalog: ${file}`);
  }

  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
