import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {randomBytes} from 'node:crypto';

test('community permissions, private invitations, reviews and durable opt-in sessions',async t=>{
  const data=await mkdtemp(join(tmpdir(),'community-'));
  let child,origin;
  const catalog=resolve('catalog/apps.json');
  const [app]=JSON.parse(await readFile(catalog,'utf8'));
  async function start(){
    child=spawn('dotnet',[resolve('services/Api/bin/Release/net8.0/Api.dll')],{
      cwd:resolve('services/Api'),windowsHide:true,env:{...process.env,
        ASPNETCORE_URLS:'http://127.0.0.1:0',ASPNETCORE_ENVIRONMENT:'Development',
        BOOTSTRAP_SECRET:randomBytes(32).toString('hex'),DATA_DIR:data,CATALOG_FILE:catalog}});
    let log='';
    child.stdout.on('data',b=>log+=b);
    child.stderr.on('data',b=>log+=b);
    for(let i=0;i<150;i++){
      const url=log.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/);
      if(url){origin=url[1];return;}
      if(child.exitCode!==null)break;
      await new Promise(r=>setTimeout(r,100));
    }
    assert.fail(log);
  }
  async function stop(){
    if(child.exitCode===null&&child.signalCode===null){
      const exited=once(child,'exit');
      child.kill();
      await exited;
    }
  }
  t.after(async()=>{await stop();await rm(data,{recursive:true,force:true});});
  await start();
  async function request(path,cookie='',body,status=200){
    const r=await fetch(origin+'/api/'+path,{method:body===undefined?'GET':'POST',
      headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});
    const raw=await r.text();
    assert.equal(r.status,status,path+' '+raw);
    return {json:raw&&JSON.parse(raw),cookie:r.headers.get('set-cookie')};
  }
  const policy=JSON.parse(await readFile('web/conduct.json','utf8'));
  async function signup(name,remember){
    const {cookie}=await request('auth/signup','',{name,email:name+'@example.test',password:'A long testing password!',
      acceptedCodeOfConduct:true,codeOfConductVersion:policy.version,codeOfConductSha256:policy.sha256,remember});
    assert.equal(/max-age=2592000/i.test(cookie),remember);
    assert.match(cookie,/httponly/i);
    return cookie.split(';')[0];
  }
  const owner=await signup('creator',true), reader=await signup('reader',false);
  const call=async(user,path='',body,code)=>(await request('community'+path,user,body,code)).json;
  const link={title:'Test preview',url:'https://github.com/example/project/releases/tag/v2',private:true};
  await call('','/join',{},401);
  await call(reader,'/betas',link,403);
  assert.equal((await call(reader)).launcherBeta,null);
  await call(owner,'/join',{});
  assert.match((await call(owner)).launcherBeta,/nightly\.link/);
  await call(owner,'/betas',{...link,url:'https://github.com.evil.test/a/b/releases/tag/v2'},400);
  const secret=await call(owner,'/betas',link);
  await call(owner,'/betas',{...link,title:'Public',private:false});
  assert.equal((await call('')).betas.length,1);
  assert.equal((await call(reader)).betas[0].title,'Public');
  assert.equal((await call(owner)).betas.length,2);
  assert.ok(!(await readFile(join(data,'community.json'),'utf8')).includes(secret.token));
  await call(reader,'/redeem',{token:'0'.repeat(64)},404);
  await call(reader,'/redeem',{token:secret.token});
  assert.equal((await call(reader)).betas.length,2);
  const remove='/betas/'+secret.beta.id+'/remove';
  await call(reader,remove,{},404);
  await call(owner,remove,{});
  await call(reader,'/redeem',{token:secret.token},404);
  assert.equal((await call(reader)).betas.length,1);
  const reviews='/reviews/'+app.id;
  await call(reader,'/profile',{bio:'I play games'});
  await call('',reviews,{stars:3,text:'ok'},401);
  await call(reader,reviews,{stars:6,text:'ok'},400);
  await call(reader,'/reviews/no-such-app',{stars:3,text:'ok'},404);
  await call(reader,reviews,{stars:3,text:'ok'});
  await call(reader,reviews,{stars:4,text:'Improved'});
  const result=await call('',reviews);
  assert.equal(result.reviews.length,1);
  assert.equal(result.reviews[0].author.bio,'I play games');
  assert.equal(result.reviews[0].stars,4);
  assert.ok(!JSON.stringify([result,await call('')]).includes('@example.test'));
  assert.ok(!(await readFile(join(data,'remembered.json'),'utf8')).includes(owner.split('=')[1]));
  await stop();await start();
  await request('auth/me',reader,undefined,401);
  assert.ok((await call(owner)).me.developer);
  assert.equal((await call('',reviews)).reviews[0].text,'Improved');
  await request('auth/logout',owner,{});
  await stop();await start();
  await request('auth/me',owner,undefined,401);
});

import {apiOrigin, communityOrigin} from '../desktop/community.mjs';

test('desktop only routes community requests to a chosen HTTPS server',()=>{
  const host=communityOrigin('https://community.example.org/');
  assert.equal(host,'https://community.example.org');
  for(const invalid of ['http://site.test','https://user@site.test','https://site.test/abc','https://127.0.0.1','https://site.test:8000'])
    assert.throws(()=>communityOrigin(invalid));
  const local='http://127.0.0.1:5023';
  assert.equal(apiOrigin('/api/apps',local,host),local);
  assert.equal(apiOrigin('/api/auth/login',local,host),host);
  assert.equal(apiOrigin('/api/community/reviews/sample-app',local,host),host);
  assert.equal(apiOrigin('/api/community',local,''),local);
  for(const invalid of ['/api/apps/bad/download','/api/verify','/api/community/../apps','//another.example.org'])
    assert.throws(()=>apiOrigin(invalid,local,host));
});
