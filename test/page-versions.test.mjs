import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { withVersion, writeVersions } from "../src/page-versions.mjs";

test("every way to load a script or style of our own has the version, and nothing else has", () => {
  const script = 'import { a } from "./form.js";\nimport "./b.js";\nawait import("./account.js");\nawait import(`./texts/${LANGUAGE}.js`);\nawait import(`${SDK}firebase-app.js`);\nconst own = new URL("./firebase-config.js", import.meta.url);\n';
  assert.equal(
    withVersion(script, "1", false),
    'import { a } from "./form.js?v=1";\nimport "./b.js?v=1";\nawait import("./account.js?v=1");\nawait import(`./texts/${LANGUAGE}.js?v=1`);\nawait import(`${SDK}firebase-app.js`);\nconst own = new URL("./firebase-config.js", import.meta.url);\n',
  );
  const page = '<link rel="stylesheet" href="leaflet-1.9.4/leaflet.css"><link rel="stylesheet" href="../a.css"><script src="https://example.org/a.js"></script><script src="a.js" type="module"></script><a href="a.json">';
  assert.equal(withVersion(page, "1", true), page.replace("../a.css", "../a.css?v=1").replace('"a.js"', '"a.js?v=1"'));
});

test("the version is the same in all files and changes with any of them", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "versions-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const build = async (style) => {
    await mkdir(path.join(folder, "part"), { recursive: true });
    const files = { "index.html": '<script src="part/a.js"></script>', "part/a.js": 'import "./b.js";\n', "part/b.js": "", "part/c.css": style };
    for (const [name, text] of Object.entries(files)) await writeFile(path.join(folder, name), text);
    const version = await writeVersions(folder);
    assert.match(await readFile(path.join(folder, "index.html"), "utf8"), new RegExp(`part/a\\.js\\?v=${version}"`, "u"));
    assert.equal(await readFile(path.join(folder, "part/a.js"), "utf8"), `import "./b.js?v=${version}";\n`);
    return version;
  };
  const first = await build("a {}");
  assert.equal(await build("a {}"), first);
  assert.notEqual(await build("b {}"), first);
});
