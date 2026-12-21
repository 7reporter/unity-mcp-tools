import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export class UnityBridge {
  constructor(project,{timeoutMs=12000}={}){
    this.project=path.resolve(project);
    this.root=path.join(this.project,'Library','UnityMcpTools');
    this.timeoutMs=timeoutMs;
  }
  async checkProject(){
    for(const dir of ['Assets','ProjectSettings']){
      let s; try{s=await fs.stat(path.join(this.project,dir));}catch{}
      if(!s?.isDirectory()) throw Error('Not a Unity project: missing '+dir);
    }
  }
  async status(){
    try{
      const v=JSON.parse(await fs.readFile(path.join(this.root,'heartbeat.json'),'utf8'));
      const ageMs=Date.now()-v.timeMs;
      if(typeof v.session!=='string'||!v.session||!Number.isFinite(ageMs)||ageMs< -5000||ageMs>5000) throw Error('stale heartbeat');
      return {online:true,writeEnabled:v.writeEnabled===true,editorVersion:v.editorVersion,session:v.session};
    }catch{return {online:false,writeEnabled:false,message:'Open Unity and enable Tools > Unity MCP Tools > Bridge.'};}
  }
  async call(name,args,write=false){
    const status=await this.status();
    if(name==='unity_status'){
      const {session,...safe}=status;
      return safe;
    }
    if(!status.online) throw Error(status.message);
    if(write&&!status.writeEnabled) throw Error('Editor write permission is disabled');
    const id=randomUUID();
    const requestDir=path.join(this.root,'requests'), responseDir=path.join(this.root,'responses');
    await Promise.all([fs.mkdir(requestDir,{recursive:true}),fs.mkdir(responseDir,{recursive:true})]);
    const target=path.join(requestDir,id+'.json'), temp=target+'.tmp', response=path.join(responseDir,id+'.json');
    const expiresAt=Date.now()+this.timeoutMs;
    const payload=JSON.stringify({id,session:status.session,expiresAt,tool:name,argsJson:JSON.stringify(args)});
    try{
      await fs.writeFile(temp,payload,{flag:'wx',mode:0o600});
      await fs.rename(temp,target);
      while(Date.now()<expiresAt){
        try{
          const result=JSON.parse(await fs.readFile(response,'utf8'));
          if(result.id!==id) throw Error('Response ID mismatch');
          if(!result.ok) throw Error(result.error||'Unity operation failed');
          return JSON.parse(result.dataJson||'{}');
        }catch(e){if(e.code!=='ENOENT') throw e;}
        await delay(75);
      }
      throw Error('Unity response timed out; if this was a mutation, inspect the scene before retrying.');
    }finally{
      await Promise.allSettled([fs.unlink(temp),fs.unlink(target),fs.unlink(response)]);
    }
  }
}
