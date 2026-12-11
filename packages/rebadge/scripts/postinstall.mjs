import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.resolve(here, "../dist/postinstall.js");
if (fs.existsSync(entry)) {
  await import(pathToFileURL(entry).href);
}
