import { parseArgs } from "node:util";
import { collect } from "./lib.mjs";
import { editHeader } from "./maintenance.mjs";
import { seconds } from "./artifacts.mjs";

try {
  const { values } = parseArgs({ options: { search: { type: "string", default: "" }, json: { type: "boolean" } } });
  const data = await collect(process.cwd(), editHeader(seconds()));
  const query = values.search.trim().toLowerCase();
  const matches = data.plugins.filter((item) => [item.id, item.name, item.description, item.url, ...item.categories].some((text) => text.toLowerCase().includes(query)));
  if (values.json) console.log(JSON.stringify(matches, null, 2));
  else if (matches.length === 0) console.log("没有匹配的收录记录。");
  else for (const item of matches) console.log(`${item.id}\t${item.name}\t${item.listed === false ? "仅保留记录" : "目录可见"}\t${item.url}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
