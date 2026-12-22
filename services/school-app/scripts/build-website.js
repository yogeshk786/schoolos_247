import { build } from "vite";
import { fileURLToPath } from "node:url";

process.env.FOR_WEBSITE = "1";
const web = fileURLToPath(new URL("../web", import.meta.url));
process.chdir(web);
await build({ root: web, configFile: fileURLToPath(new URL("../web/vite.config.js", import.meta.url)) });
