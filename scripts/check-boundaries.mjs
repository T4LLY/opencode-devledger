import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
async function check(directory) {
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    const path=join(directory,entry.name);
    if(entry.isDirectory()) await check(path);
    else if(entry.name.endsWith(".ts")) {
      const source=await readFile(path,"utf8");
      for(const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)["']([^"']+)["']/g)) {
        const spec=match[1];
        if(!spec.startsWith(".")&&!spec.startsWith("node:")&&spec!=="@t4lly/opencode-version-adapter") throw Error(`Forbidden dependency in ${path}: ${spec}`);
      }
      if(source.split(/\r?\n/).length>600) throw Error(`Review responsibilities in ${path}`);
    }
  }
}
await check("src");
console.log("Import boundaries OK");
