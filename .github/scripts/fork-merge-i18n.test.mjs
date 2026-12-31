import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import { extractTopLevelJsonEntries, mergeTranslationCatalogs } from "./fork-merge-i18n.mjs";

const scriptPath = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "fork-merge-i18n.mjs",
);

NodeTest.test("resolves upstream deleting an untouched key right above a fork-added key", () => {
  const base = `{
  "080688b7047f0dc2": "binary path",
  "5a4824588f511bd9": "models",
  "1e152e52e1854268": "Unsupported setting."
}
`;
  const ours = `{
  "080688b7047f0dc2": "binary path",
  "5a4824588f511bd9": "models",
  "11466844a6b763f3": "auto-switch",
  "1e152e52e1854268": "Unsupported setting."
}
`;
  const theirs = `{
  "080688b7047f0dc2": "binary path",
  "1e152e52e1854268": "Unsupported setting."
}
`;

  const result = mergeTranslationCatalogs(base, ours, theirs);
  NodeAssert.equal(result.ok, true);
  NodeAssert.deepEqual(JSON.parse(result.content), {
    "080688b7047f0dc2": "binary path",
    "1e152e52e1854268": "Unsupported setting.",
    "11466844a6b763f3": "auto-switch",
  });
});

NodeTest.test("keeps both upstream-added and fork-added adjacent keys in order", () => {
  const base = `{
  "a": "first",
  "z": "last"
}
`;
  const ours = `{
  "a": "first",
  "fork1": "one",
  "fork2": "two",
  "z": "last"
}
`;
  const theirs = `{
  "a": "first",
  "up1": "upstream",
  "z": "last"
}
`;

  const result = mergeTranslationCatalogs(base, ours, theirs);
  NodeAssert.equal(result.ok, true);
  NodeAssert.deepEqual(Object.keys(JSON.parse(result.content)), [
    "a",
    "fork1",
    "fork2",
    "up1",
    "z",
  ]);
  NodeAssert.equal(JSON.parse(result.content).fork1, "one");
  NodeAssert.equal(JSON.parse(result.content).fork2, "two");
  NodeAssert.equal(JSON.parse(result.content).up1, "upstream");
});

NodeTest.test("keeps upstream update on untouched key and fork update on untouched key", () => {
  const base = `{
  "a": "base-a",
  "b": "base-b"
}
`;
  const ours = `{
  "a": "base-a",
  "b": "fork-b"
}
`;
  const theirs = `{
  "a": "upstream-a",
  "b": "base-b"
}
`;

  const result = mergeTranslationCatalogs(base, ours, theirs);
  NodeAssert.equal(result.ok, true);
  NodeAssert.deepEqual(JSON.parse(result.content), {
    a: "upstream-a",
    b: "fork-b",
  });
});

NodeTest.test(
  "preserves raw formatting for multi-line and compact GT interpolation entries",
  () => {
    const compact = '  "compact": ["#", ["number"], " changes"]';
    const multiline = [
      '  "multi": [',
      '    "Outline of ",',
      '    ["turns", "plural", { "one": [["turns"], " turn"], "other": [["turns"], " turns"] }]',
      "  ]",
    ].join("\n");
    const base = `{\n${compact},\n${multiline}\n}\n`;
    const ours = `{\n${compact},\n${multiline},\n  "forkKey": "Custom"\n}\n`;
    const theirs = `{\n${compact},\n${multiline},\n  "upstreamKey": "Upstream"\n}\n`;

    const entries = extractTopLevelJsonEntries(base);
    NodeAssert.equal(entries.get("compact"), compact);
    NodeAssert.equal(entries.get("multi"), multiline);

    const result = mergeTranslationCatalogs(base, ours, theirs);
    NodeAssert.equal(result.ok, true);
    NodeAssert.equal(
      result.content,
      `{\n${compact},\n${multiline},\n  "forkKey": "Custom",\n  "upstreamKey": "Upstream"\n}\n`,
    );
  },
);

NodeTest.test("rejects divergent same-key edits and modify/delete conflicts", () => {
  const base = `{
  "same": "base",
  "delUp": "base-del-up",
  "delFork": "base-del-fork"
}
`;
  const ours = `{
  "same": "fork-edit",
  "delUp": "fork-modified"
}
`;
  const theirs = `{
  "same": "upstream-edit",
  "delFork": "upstream-modified"
}
`;

  const result = mergeTranslationCatalogs(base, ours, theirs);
  NodeAssert.equal(result.ok, false);
  NodeAssert.deepEqual(new Set(result.conflicts), new Set(["same", "delUp", "delFork"]));
});

NodeTest.test("rejects duplicate keys in extractTopLevelJsonEntries", () => {
  NodeAssert.throws(
    () => extractTopLevelJsonEntries('{\n  "dup": "a",\n  "dup": "b"\n}\n'),
    /Duplicate translation key "dup"/,
  );
});

NodeTest.test("CLI resolves and stages a real git conflict in a translation catalog", () => {
  const repoDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-merge-i18n-"));
  const relPath = "apps/mobile/src/i18n/translations/en.json";
  const absPath = NodePath.join(repoDir, relPath);
  const git = (...args) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: repoDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

  try {
    NodeFS.mkdirSync(NodePath.dirname(absPath), { recursive: true });
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");

    NodeFS.writeFileSync(
      absPath,
      '{\n  "080688b7047f0dc2": "binary path",\n  "5a4824588f511bd9": "models",\n  "1e152e52e1854268": "Unsupported setting."\n}\n',
    );
    git("add", relPath);
    git("commit", "-m", "base");

    git("checkout", "-b", "upstream");
    NodeFS.writeFileSync(
      absPath,
      '{\n  "080688b7047f0dc2": "binary path",\n  "1e152e52e1854268": "Unsupported setting."\n}\n',
    );
    git("add", relPath);
    git("commit", "-m", "upstream deletes untouched key");

    git("checkout", "main");
    NodeFS.writeFileSync(
      absPath,
      '{\n  "080688b7047f0dc2": "binary path",\n  "5a4824588f511bd9": "models",\n  "11466844a6b763f3": "auto-switch",\n  "1e152e52e1854268": "Unsupported setting."\n}\n',
    );
    git("add", relPath);
    git("commit", "-m", "fork adds adjacent key");

    NodeAssert.throws(() => git("merge", "--no-commit", "--no-ff", "upstream"));
    NodeAssert.equal(git("diff", "--name-only", "--diff-filter=U").trim(), relPath);

    NodeChildProcess.execFileSync(process.execPath, [scriptPath, "--cwd", repoDir], {
      encoding: "utf8",
    });

    NodeAssert.equal(git("diff", "--name-only", "--diff-filter=U").trim(), "");
    const merged = NodeFS.readFileSync(absPath, "utf8");
    NodeAssert.doesNotMatch(merged, /<<<<<<<|=======|>>>>>>>/);
    NodeAssert.deepEqual(JSON.parse(merged), {
      "080688b7047f0dc2": "binary path",
      "1e152e52e1854268": "Unsupported setting.",
      "11466844a6b763f3": "auto-switch",
    });
  } finally {
    NodeFS.rmSync(repoDir, { recursive: true, force: true });
  }
});
