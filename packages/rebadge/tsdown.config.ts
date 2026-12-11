import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/bin.ts", "src/postinstall.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  fixedExtension: false,
  noExternal: [/^@rebadge\//],
  onSuccess() {
    const pkgDir = process.cwd();
    const srcSkills = path.resolve(pkgDir, "../../skills/rebadge");
    const destSkills = path.resolve(pkgDir, "skills/rebadge");
    if (!fs.existsSync(path.join(srcSkills, "SKILL.md"))) {
      throw new Error(`Expected canonical skill source at ${srcSkills}`);
    }
    fs.rmSync(path.resolve(pkgDir, "skills"), { recursive: true, force: true });
    fs.mkdirSync(path.dirname(destSkills), { recursive: true });
    fs.cpSync(srcSkills, destSkills, { recursive: true });
  },
});
