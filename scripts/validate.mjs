// 校验 theme.json 与包结构是否符合 Monitor 主题规范（见 README 的参考链接）。
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fail = (msg) => { console.error("✗ " + msg); process.exit(1); };

let theme;
try { theme = JSON.parse(readFileSync(join(root, "theme.json"), "utf8")); }
catch (e) { fail("theme.json 不是合法 JSON：" + e.message); }

for (const key of ["name", "short", "description", "version", "author", "url"]) {
  if (typeof theme[key] !== "string") fail(`theme.json 缺少字符串字段 ${key}`);
}
if (!theme.name) fail("theme.json: name 不能为空");
if (!/^[A-Za-z0-9_-]+$/.test(theme.short)) fail("theme.json: short 限字母、数字、-、_");
if (!/^\d+\.\d+\.\d+$/.test(theme.version)) fail("theme.json: version 应为 x.y.z");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (pkg.version !== theme.version) fail(`版本号不一致：package.json ${pkg.version} vs theme.json ${theme.version}`);

const keys = new Set();
for (const field of theme.config || []) {
  if (field.type === "title") {
    if (typeof field.label !== "string") fail("config 分组标题缺少 label");
    continue;
  }
  if (!field.key || keys.has(field.key)) fail("config key 缺失或重复：" + field.key);
  keys.add(field.key);
  const ok =
    field.type === "boolean" ? typeof field.default === "boolean" :
    field.type === "number" ? typeof field.default === "number" && field.default >= (field.min ?? -Infinity) && field.default <= (field.max ?? Infinity) :
    field.type === "select" ? Array.isArray(field.options) && field.options.some((o) => o.value === field.default) :
    (field.type === "string" || field.type === "text") && typeof field.default === "string";
  if (!ok) fail(`config ${field.key} 的 type 与 default 不匹配`);
}

for (const rel of ["preview.png", "dist/index.html", "dist/favicon.svg", "dist/apple-touch-icon.png", "dist/assets/app.css", "dist/assets/app.js"]) {
  const p = join(root, rel);
  if (!existsSync(p) || !statSync(p).isFile()) fail("缺少文件：" + rel);
  if (statSync(p).size > 8 * 1024 * 1024) fail(rel + " 超过单文件 8 MiB 上限");
}
const html = readFileSync(join(root, "dist/index.html"), "utf8");
for (const needle of ['href="/favicon.svg"', 'href="/apple-touch-icon.png"', "/assets/app.css", "/assets/app.js"]) {
  if (!html.includes(needle)) fail("dist/index.html 缺少引用：" + needle);
}
const pngSize = (rel) => {
  const b = readFileSync(join(root, rel));
  if (!b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) fail(rel + " 不是 PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const [pw, ph] = pngSize("preview.png");
const [aw, ah] = pngSize("dist/apple-touch-icon.png");
if (aw !== 180 || ah !== 180) fail(`apple-touch-icon.png 应为 180×180，实际 ${aw}×${ah}`);
console.log(`✓ 校验通过：${theme.name} v${theme.version}（short=${theme.short}，config ${keys.size} 项，preview ${pw}×${ph}）`);
