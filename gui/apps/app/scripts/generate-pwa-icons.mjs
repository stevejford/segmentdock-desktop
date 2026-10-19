import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const appDir = dirname(dirname(fileURLToPath(import.meta.url)));
const publicDir = join(appDir, "public");
const checkOnly = process.argv.includes("--check");
const source = await sharp(join(appDir, "../../assets/room-logo.png"))
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const raw = {
  width: source.info.width,
  height: source.info.height,
  channels: 4,
};
const colors = {
  default: "#F6821F",
  red: "#e5484d",
  orange: "#f76b15",
  yellow: "#ffba18",
  green: "#30a46c",
  teal: "#12a594",
  blue: "#0090ff",
  purple: "#8e4ec6",
  pink: "#d6409f",
};
const mismatches = [];

async function writeOrCheck(name, content) {
  const target = join(publicDir, name);
  if (!checkOnly) return writeFile(target, content);
  const existing = await readFile(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!existing?.equals(content)) mismatches.push(name);
}

const mask = await sharp(join(appDir, "../../assets/segmentdock-mask.png"))
  .ensureAlpha().raw().toBuffer({ resolveWithObject: true });

function monochromePixels(color) {
  const pixels = Buffer.from(mask.data);
  const rgb = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  for (let i = 0; i < pixels.length; i += 4) pixels.set(rgb, i);
  return pixels;
}

const baseManifest = JSON.parse(
  await readFile(join(publicDir, "manifest.webmanifest"), "utf8"),
);
for (const color of Object.keys(colors)) {
  const suffix = color === "default" ? "" : `-${color}`;
  const pixels = source.data;
  for (const size of [192, 512]) {
    await writeOrCheck(
      `icon-${size}${suffix}.png`,
      await sharp(pixels, { raw }).flatten({ background: "#080b0d" }).resize(size, size).png().toBuffer(),
    );
    const inset = Math.round(size * 0.14);
    await writeOrCheck(
      `icon-${size}-maskable${suffix}.png`,
      await sharp(pixels, { raw })
        .flatten({ background: "#080b0d" })
        .resize(size - inset * 2, size - inset * 2)
        .extend({
          top: inset,
          bottom: inset,
          left: inset,
          right: inset,
          background: "#080b0d",
        })
        .png()
        .toBuffer(),
    );
  }
  await writeOrCheck(
    `apple-touch-icon${suffix}.png`,
    await sharp(pixels, { raw }).flatten({ background: "#080b0d" }).resize(180, 180).png().toBuffer(),
  );
  if (suffix) {
    await writeOrCheck(
      `manifest${suffix}.webmanifest`,
      Buffer.from(
        `${JSON.stringify(
          {
            ...baseManifest,
            icons: baseManifest.icons.map((icon) =>
              icon.purpose === "monochrome"
                ? icon
                : {
                    ...icon,
                    src: icon.src.replace(/\.png(?=\?|$)/u, `${suffix}.png`),
                  },
            ),
          },
          null,
          2,
        )}\n`,
      ),
    );
  }
}

for (const size of [192, 512]) {
  await writeOrCheck(
    `icon-monochrome-${size}.png`,
    await sharp(monochromePixels("#ffffff"), { raw: { width: mask.info.width, height: mask.info.height, channels: 4 } })
      .resize(size, size)
      .png()
      .toBuffer(),
  );
}
for (const suffix of ["", "-dark", "-dev"]) {
  for (const size of [16, 32]) {
    await writeOrCheck(
      `favicon-${size}x${size}${suffix}.png`,
      await sharp(source.data, { raw })
        .resize(size, size)
        .png()
        .toBuffer(),
    );
  }
}
if (mismatches.length) {
  console.error(
    `Generated SegmentDock icons are out of date:\n${mismatches.join("\n")}\nRun pnpm --filter @cloudroom/app generate:pwa-icons.`,
  );
  process.exitCode = 1;
}
