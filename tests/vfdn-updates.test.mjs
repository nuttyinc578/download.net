import test from 'node:test';
import assert from 'node:assert/strict';
import {VfdnUpdates,isUpgrade} from '../desktop/vfdn-updates.mjs';
const app={id:'sample',name:'Sample',kind:'app',description:'Example',license:'MIT',size:100,
  publisher:'example',version:'1.9.0',sha256:'a'.repeat(64),url:'https://github.com/org/app/releases/download/v1/sample.vfdn'};
const next={...app,version:'v1.10',sha256:'b'.repeat(64)};
test('VFDN accepts only a newer stable build from the same source',()=>{
  assert.ok(isUpgrade(app,next));
  for(const delta of [{id:'other'},{sha256:app.sha256},{publisher:'another'},{version:'1.8'},
    {version:'1.9'},{version:'2-beta'},{url:next.url.replace('/org/','/other/')}])
    assert.ok(!isUpgrade(app,{...next,...delta}));
});
test('VFDN respects preferences, serializes work and stops polling',async()=>{
  let enabled=false,busy=false,checks=0,installs=0,finish,tick,stopped=false;
  const updater=new VfdnUpdates({enabled:()=>enabled,busy:()=>busy,installed:()=>[app],
    catalog:async()=>{checks++;return {apps:[{...next,id:'uninstalled'},next]};},
    install:async manifest=>{assert.equal(manifest.id,app.id);installs++;await new Promise(r=>finish=r);},
    status:()=>{},schedule:(fn,ms)=>{assert.equal(ms,21600000);tick=fn;return 123;},cancel:()=>stopped=true});
  await updater.start();enabled=true;busy=true;await tick();assert.equal(checks,0);
  busy=false;const work=tick();await tick();
  assert.equal(checks,1);assert.equal(installs,1);finish();await work;
  updater.stop();await tick();assert.ok(stopped);assert.equal(checks,1);
});
