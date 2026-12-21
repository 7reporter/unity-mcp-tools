#!/usr/bin/env node
import readline from 'node:readline';
import {UnityBridge} from './bridge.mjs';
import {getTool,publicTools} from './tools.mjs';
const arg=process.argv.slice(2);
const projectIndex=arg.indexOf('--project');
const project=projectIndex>=0?arg[projectIndex+1]:process.env.UNITY_PROJECT_PATH;
const allowWrite=arg.includes('--allow-write');
if(!project||project.startsWith('--')){console.error('Usage: node server/index.mjs --project /absolute/unity/project [--allow-write]');process.exit(2);}
const bridge=new UnityBridge(project);
try{await bridge.checkProject();}catch(e){console.error(e.message);process.exit(2);}
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const serverInfo={name:'unity-mcp-tools',version:'0.1.0'};
const send=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');
const error=(id,code,message)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code,message}})+'\n');
const reader=readline.createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
for await(const line of reader){
  if(!line.trim())continue;
  let msg;
  try{msg=JSON.parse(line);}catch{error(null,-32700,'Parse error');continue;}
  if(!msg||typeof msg!=='object'||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'){error(msg?.id??null,-32600,'Invalid Request');continue;}
  if(!Object.hasOwn(msg,'id'))continue;
  const {id,method,params={}}=msg;
  try{
    switch(method){
      case 'initialize':send(id,{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],capabilities:{tools:{listChanged:false}},serverInfo,instructions:'Unity editor bridge is local and opt-in; use status then hierarchy before editing.'});break;
      case 'ping':send(id,{});break;
      case 'tools/list':send(id,{tools:publicTools(allowWrite)});break;
      case 'tools/call':{
        try{
          const args=params.arguments??{};
          const tool=getTool(params.name,args,allowWrite);
          const data=await bridge.call(tool.name,args,tool.write);
          send(id,{content:[{type:'text',text:JSON.stringify(data,null,2)}],isError:false});
        }catch(e){send(id,{content:[{type:'text',text:e.message}],isError:true});}
        break;
      }
      default:error(id,-32601,'Method not found');break;
    }
  }catch(e){error(id,-32603,e.message);}
}
