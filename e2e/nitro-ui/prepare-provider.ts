// The bot runs this after it writes the selected provider config but before
// invoking the local CLI (for key export or fingerprints) in the example.
import { execFileSync } from "node:child_process";
import path from "node:path";

import { REPOSITORY_ROOT } from "../shared/targets.ts";
import { linkProviderPackages } from "./provider.ts";

const app = process.argv[2];
if (!app) throw new Error("Specify the Nitro UI example directory");
execFileSync(
  process.execPath,
  [path.join(REPOSITORY_ROOT, "e2e/nitro-ui/install-checkout.mjs")],
  { cwd: path.resolve(app), stdio: "inherit" },
);
await linkProviderPackages(path.resolve(app));
