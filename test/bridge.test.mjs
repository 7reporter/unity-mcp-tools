import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {UnityBridge} from '../server/bridge.mjs';
import {getTool,publicTools} from '../server/tools.mjs';
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'unity-mcp-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,'Library','UnityMcpTools');
  await Promise.all(['Assets','ProjectSettings','Library/UnityMcpTools/requests','Library/UnityMcpTools/responses'].map(x=>fs.mkdir(path.join(dir,x),{recursive:true})));
  return {dir,root,bridge:new UnityBridge(dir,{timeoutMs:700})};
}
async function heartbeat(root,writeEnabled=false,timeMs=Date.now()){
  await fs.writeFile(path.join(root,'heartbeat.json'),JSON.stringify({session:'mock-session',timeMs,writeEnabled,editorVersion:'mock'}));
}
test('validation and write filtering',()=>{
  assert.equal(publicTools(false).length,5);
  assert.equal(publicTools(true).length,9);
  assert.throws(()=>getTool('unity_create_primitive',{name:'Cube',primitive:'Cube'},false),/disabled/);
  assert.throws(()=>getTool('unity_set_transform',{instanceId:1},true),/At least/);
  assert.throws(()=>getTool('unity_get_object',{instanceId:1.5},false),/range/);
  assert.throws(()=>getTool('unity_scene_info',{evil:true},false),/not allowed/);
  assert.equal(getTool('unity_set_transform',{instanceId:-3,position:{x:1,y:2,z:3}},true).write,true);
});
test('offline, heartbeat and write policy',async t=>{
  const {bridge,root}=await fixture(t);
  await bridge.checkProject();
  assert.equal((await bridge.status()).online,false);
  await heartbeat(root,false,Date.now()-10000);
  assert.equal((await bridge.status()).online,false);
  await heartbeat(root,false);
  assert.equal((await bridge.status()).online,true);
  await assert.rejects(bridge.call('unity_save_scene',{},true),/write permission/);
  assert.equal('session' in await bridge.call('unity_status',{}),false);
});
test('filesystem wire round trip with simulated editor',async t=>{
  const {bridge,root}=await fixture(t);
  await heartbeat(root,true);
  const resultPromise=bridge.call('unity_create_primitive',{name:'Test',primitive:'Cube'},true);
  let files=[];
  for(let i=0;i<30&&!files.length;i++){
    await delay(15);
    files=(await fs.readdir(path.join(root,'requests'))).filter(x=>x.endsWith('.json'));
  }
  assert.equal(files.length,1);
  const req=JSON.parse(await fs.readFile(path.join(root,'requests',files[0]),'utf8'));
  assert.equal(req.session,'mock-session');
  assert.equal(JSON.parse(req.argsJson).name,'Test');
  await fs.writeFile(path.join(root,'responses',files[0]),JSON.stringify({id:req.id,ok:true,dataJson:'{"instanceId":123}'}));
  assert.deepEqual(await resultPromise,{instanceId:123});
  assert.equal((await fs.readdir(path.join(root,'requests'))).length,0);
});
test('timeouts remove unclaimed requests',async t=>{
  const {bridge,root}=await fixture(t);
  await heartbeat(root);
  await assert.rejects(bridge.call('unity_scene_info',{}),/timed out/);
  assert.deepEqual(await fs.readdir(path.join(root,'requests')),[]);
});
test('real stdio subprocess supports initialize, tools/list and errors',async t=>{
  const {dir}=await fixture(t);
  const child=spawn(process.execPath,['server/index.mjs','--project',dir],{stdio:['pipe','pipe','pipe']});
  t.after(()=>child.kill());
  const lines=createInterface({input:child.stdout});
  const call=async(id,method,params={})=>{
    const reply=once(lines,'line');
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    return JSON.parse((await reply)[0]);
  };
  assert.equal((await call(1,'initialize',{protocolVersion:'2025-11-25'})).result.protocolVersion,'2025-11-25');
  assert.equal((await call(2,'tools/list')).result.tools.length,5);
  assert.equal((await call(3,'tools/call',{name:'unity_status'})).result.isError,false);
  assert.equal((await call(4,'tools/call',{name:'unity_save_scene'})).result.isError,true);
  assert.equal((await call(5,'unknown')).error.code,-32601);
  child.stdin.end();
  await once(child,'exit');
});
