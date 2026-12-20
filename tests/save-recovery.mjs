// Test with disposable files and a local client. No live credentials or data.
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
const dir=await mkdtemp(join(tmpdir(),'drakareth-test-')),file=join(dir,'world','data.json');
const port=14327;
let child,ws,path;
async function start(refuse=false,requireSave=false){
 const p=child=spawn(process.execPath,['server.js'],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:file,PORT:String(port),REQUIRE_EXISTING_SAVE:requireSave?'1':'0'}});
 let logs='';
 const ready=new Promise((resolve,reject)=>{
  p.stdout.on('data',d=>{logs+=d;if(logs.includes('is running'))resolve(true)});
  p.stderr.on('data',d=>{logs+=d});
  p.on('exit',code=>refuse&&code!==0&&logs.includes('No verified save')?resolve(false):reject(Error(logs)))
 });
 assert.equal(await ready,!refuse);
 if(refuse)return;
 ws=new WebSocket('ws://127.0.0.1:'+port+'/ws');
 await once(ws,'open');
 const hello=await send({t:'hello',k:'a'.repeat(48)});
 path='data/users/'+hello.uid+'/lists/heroes/one';
 assert.equal((await fetch('http://127.0.0.1:'+port+'/data.json.bak')).status,404)
}
async function send(x){
 ws.send(JSON.stringify(x));
 const [buf]=await once(ws,'message');return JSON.parse(buf.toString())
}
async function stop(){
 const result=once(child,'exit');child.kill('SIGTERM');
 assert.equal((await result)[0],0)
}
try{
 await start(true,true);
 for(const n of [1,2]){
  await start();
  if(n===2)assert.equal((await send({t:'get',path})).data.n,1);
  assert.ok((await send({t:'set',path,data:{n}})).ok);
  await stop();
  assert.equal(JSON.parse(await readFile(file))[path].n,n);
 }
 assert.equal(JSON.parse(await readFile(file+'.bak'))[path].n,1);
 await writeFile(file,'{broken');
 await start(false,true);
 assert.equal((await send({t:'get',path})).data.n,1);
 await stop();
 assert.equal(JSON.parse(await readFile(file))[path].n,1);
 await rm(file);
 await start();assert.equal((await send({t:'get',path})).data.n,1);await stop();
 await writeFile(file,'[]');await writeFile(file+'.bak','bad');
 await start(true);
 assert.equal((await readFile(file,'utf8')),'[]');
 console.log('PASS shutdown, reload, backup rotation, recovery, private files, empty-world guard')
}finally{
 if(child&&child.exitCode===null)child.kill();
 await rm(dir,{recursive:true,force:true})
}
