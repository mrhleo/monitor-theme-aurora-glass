// 把主题打成 release/theme.tar.gz：包根目录即 theme.json + preview.png + dist/，
// 与 Monitor Hub 的安装格式一致（解开就是主题目录内容，无外层文件夹）。
// 用 Node 内置 zlib 写 ustar，避免不同平台 tar 附加扩展头条目。
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MiB = 1024 * 1024;

const entries = []; // {path, isDir, body?}
function walk(rel) {
  const abs = join(root, rel);
  const st = statSync(abs);
  if (st.isDirectory()) {
    entries.push({ path: rel + "/", isDir: true });
    for (const name of readdirSync(abs).sort()) walk(rel + "/" + name);
  } else if (st.isFile()) {
    entries.push({ path: rel, isDir: false, body: readFileSync(abs) });
  } else {
    throw new Error(rel + " 不是普通文件/目录，Hub 会拒绝安装");
  }
}
walk("dist");
entries.push({ path: "theme.json", isDir: false, body: readFileSync(join(root, "theme.json")) });
entries.push({ path: "preview.png", isDir: false, body: readFileSync(join(root, "preview.png")) });

let unpacked = 0;
for (const e of entries) {
  if (Buffer.byteLength(e.path) > 100) throw new Error("路径过长（>100 字节）：" + e.path);
  const size = e.body ? e.body.length : 0;
  if (size > 8 * MiB) throw new Error(e.path + " 超过单文件 8 MiB 上限");
  unpacked += size;
}
if (entries.length > 2000) throw new Error("文件和目录总数超过 2000");
if (unpacked > 64 * MiB) throw new Error("解压后总量超过 64 MiB");

function header(path, size, isDir) {
  const block = Buffer.alloc(512);
  const octal = (v, w) => v.toString(8).padStart(w - 1, "0") + "\0";
  block.write(path, 0, 100, "utf8");
  block.write(octal(isDir ? 0o755 : 0o644, 8), 100);
  block.write(octal(0, 8), 108);
  block.write(octal(0, 8), 116);
  block.write(octal(size, 12), 124);
  block.write(octal(Math.floor(Date.now() / 1000), 12), 136);
  block.write("        ", 148);
  block.write(isDir ? "5" : "0", 156);
  block.write("ustar\0" + "00", 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}

const blocks = [];
for (const e of entries) {
  const body = e.body || Buffer.alloc(0);
  blocks.push(header(e.path, body.length, e.isDir));
  if (body.length) blocks.push(body, Buffer.alloc((512 - (body.length % 512)) % 512));
}
blocks.push(Buffer.alloc(1024));
const tar = Buffer.concat(blocks);
const archive = gzipSync(tar, { level: 9 });
if (archive.length > 32 * MiB) throw new Error("压缩包超过 32 MiB");
if (!gunzipSync(archive).equals(tar)) throw new Error("压缩包回读校验失败");

mkdirSync(join(root, "release"), { recursive: true });
const out = join(root, "release", "theme.tar.gz");
writeFileSync(out, archive);
const sha = createHash("sha256").update(archive).digest("hex");
writeFileSync(out + ".sha256", sha + "  theme.tar.gz\n");
console.log(`✓ ${relative(root, out)}：${entries.length} 项，压缩 ${(archive.length / 1024).toFixed(1)} KiB，解压 ${(unpacked / 1024).toFixed(1)} KiB`);
console.log("  sha256 " + sha);
for (const e of entries) console.log("  " + e.path);
