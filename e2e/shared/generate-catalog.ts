import { writeFileSync } from "node:fs";

import { runnerCatalog } from "./catalog.ts";

const json = JSON.stringify(runnerCatalog(), null, 2) + "\n";
if (process.argv.includes("--write"))
  writeFileSync(new URL("./catalog.json", import.meta.url), json);
else process.stdout.write(json);
