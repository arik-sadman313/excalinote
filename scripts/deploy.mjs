import fs from "fs";
import path from "path";

const targetDir = process.env.OBSIDIAN_PLUGIN_DIR;
if (!targetDir) {
  console.error("Set OBSIDIAN_PLUGIN_DIR to <vault>/.obsidian/plugins/excalinote");
  process.exit(1);
}

fs.mkdirSync(targetDir, { recursive: true });

const copied = [];
for (const file of ["manifest.json", "main.js", "styles.css"]) {
  if (!fs.existsSync(file)) {
    console.error(`Missing build artifact: ${file}. Run "npm run build" first.`);
    process.exit(1);
  }
  const dest = path.join(targetDir, file);
  fs.copyFileSync(file, dest);
  copied.push(`${file} (${fs.statSync(dest).size} bytes)`);
}

const assetsDest = path.join(targetDir, "assets");
if (fs.existsSync(assetsDest)) {
  fs.rmSync(assetsDest, { recursive: true, force: true });
}

console.log(`Deployed ExcaliNote (3-file standalone) to ${targetDir}:`);
for (const line of copied) console.log(`  - ${line}`);
