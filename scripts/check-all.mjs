import { spawnSync } from "node:child_process";
const win=process.platform==="win32";
// Windows npm/openspec launchers may be .cmd files. Use only fixed command
// strings in the shell; never pass a separate argument array with shell:true.
const checks=[
  ['check','npm',['run','check'],'npm run check'],
  ['lint','npm',['run','lint'],'npm run lint'],
  ['build','npm',['run','build'],'npm run build'],
  ['test','npm',['run','test'],'npm run test'],
  ['openspec','openspec',['validate','--all','--strict'],'openspec validate --all --strict'],
];
let failed=false;
const results=[];
for(const [name,command,args,windowsCommand] of checks){
  const result=win
    ? spawnSync(windowsCommand,{stdio:'inherit',shell:true})
    : spawnSync(command,args,{stdio:'inherit'});
  const code=result.status??1;
  results.push([name,code]);failed||=code!==0;
}
console.log('\nVerification results');for(const [name,code] of results) console.log(`${name}: ${code===0?'PASS':'FAIL'}`);
process.exitCode=failed?1:0;
