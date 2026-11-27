import { spawnSync } from "node:child_process";
const win=process.platform==="win32";
const checks=[...['check','lint','build','test'].map(n=>[n,'npm',['run',n]]),['openspec','openspec',['validate','--all','--strict']]];
let failed=false;
const results=[];
for(const [name,command,args] of checks){
  const result=spawnSync(command,args,{stdio:'inherit',shell:win});
  const code=result.status??1;
  results.push([name,code]);failed||=code!==0;
}
console.log('\nVerification results');for(const [name,code] of results) console.log(`${name}: ${code===0?'PASS':'FAIL'}`);
process.exitCode=failed?1:0;
