import { manifestLimit } from "./artifacts.mjs";
import { checkSuccessor } from "./history.mjs";
import { readBounded } from "./lib.mjs";

const load = async (path) => JSON.parse(await readBounded(path, manifestLimit));
checkSuccessor(await load(process.argv[2]), await load(process.argv[3]));
