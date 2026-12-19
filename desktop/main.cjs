const { app, BrowserWindow, ipcMain, dialog, shell, net, session, Tray, Menu } = require('electron');
const {join,dirname,isAbsolute}=require('node:path');
const {randomUUID}=require('node:crypto');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
let tray,vfdn,window, settings, active, selected, lastDownload, publishing=false, backend, backendError, quitting=false,updates,changingFolder=false,selectingSource=false;
const hasLock=app.requestSingleInstanceLock();
if(!hasLock)app.quit();
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}});
async function main() {
  const { trustedService, validateManifest } = await import('../shared/manifest.mjs');
  const { downloadVerified } = await import('./download.mjs');
  const { publishApp } = await import('./publish.mjs');
  const {scanFolder}=await import('../shared/folder-package.mjs');
  const {extractVfdn,defaultProgramsRoot}=await import('../shared/vfdn-extract.mjs');
  const {writableProgramsRoot,resolveProgramsRoot}=await import('./install-paths.mjs');
  const {retryFileOperation,cleanupOwnedPath,fileOperationError}=await import('../shared/fs-operations.mjs');
  const {ipcResult}=await import('./ipc-result.mjs');
  const defaultInstallRoot=defaultProgramsRoot();
  const configFile=join(app.getPath('userData'),'settings.json');
  const {VfdnUpdates}=await import('./vfdn-updates.mjs');
  const {communityOrigin,apiOrigin}=await import('./community.mjs');
  settings={communityOrigin:'',installRoot:defaultInstallRoot,background:true,autoApps:false,installed:[]};
  try {
    const saved=JSON.parse(await fs.readFile(configFile,'utf8'));
    if(typeof saved.installRoot==='string'&&isAbsolute(saved.installRoot))settings.installRoot=saved.installRoot;
    settings.communityOrigin=communityOrigin(saved.communityOrigin??'');
    settings.background=saved.background!==false;
    settings.autoApps=saved.autoApps===true;
    if(Array.isArray(saved.installed)) settings.installed=saved.installed.map(validateManifest);
  } catch(error) {
    if(error.code!=='ENOENT')settings.autoApps=false;
  }
  let writes=Promise.resolve();
  function saveSettings(changes) {
    const write=writes.then(async()=>{
      const temp=configFile+'.'+randomUUID()+'.tmp';
      const {installRoot,background,autoApps,installed,communityOrigin}={...settings,...changes};
      try {
        await fs.mkdir(dirname(configFile),{recursive:true});
        await fs.writeFile(temp,JSON.stringify({installRoot,background,autoApps,installed,communityOrigin}),{flag:'wx'});
        await retryFileOperation(()=>fs.rename(temp,configFile));
        Object.assign(settings,changes);
      } catch(error) {throw fileOperationError(error,configFile,'save launcher settings');}
      finally {await cleanupOwnedPath(temp);}
    });
    writes=write.catch(()=>{});
    return write;
  }
  const saveInstallRoot=installRoot=>saveSettings({installRoot});
  const {startLocalBackend}=await import('./local-backend.mjs');
  function launchBackend(){backendError=null;return startLocalBackend({
    runtimeDir:app.isPackaged?join(process.resourcesPath,'runtime'):join(__dirname,'../artifacts/runtime'),
    dataDir:join(app.getPath('userData'),'backend'),
    onExit:message=>{backendError=message;if(window&&!window.isDestroyed())window.webContents.send('connection-error',message);}
  }).then(async value=>{
    backend=value;
    if(quitting){await backend.stop();return;}
    settings.apiUrl=value.apiUrl;settings.bootstrapUrl=value.bootstrapUrl;
  }).catch(error=>{backendError=error.message;});}
  let connectionReady=launchBackend();
  async function connected(){await connectionReady;if(backendError||!backend)throw Error(backendError||'Nuttyinc is still starting. Please try again.');}
  const documentUrl=pathToFileURL(join(__dirname,'../web/store.html')).href;
  window=new BrowserWindow({width:1320,height:860,minWidth:760,minHeight:600,backgroundColor:'#10120f',title:'download.net',autoHideMenuBar:true,webPreferences:{preload:join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
  if(process.platform==='win32'&&app.isPackaged){
    const icon=await app.getFileIcon(app.getPath('exe'),{size:'small'});
    tray=new Tray(icon);
    tray.setToolTip('download.net · VFDN');
    const show=()=>{window.show();window.focus();};
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:'Open download.net',click:show},
      {label:'Check for updates',click:()=>{void updates?.check();void vfdn?.check();}},
      {type:'separator'},
      {label:'Quit download.net',click:()=>app.quit()}
    ]));
    tray.on('double-click',show);
    let notified=false;
    window.on('close',event=>{
      if(quitting||!settings.background)return;
      event.preventDefault();
      window.hide();
      if(!notified){
        tray.displayBalloon({title:'download.net is still running',content:'VFDN continues transfers and update checks. Choose Quit from the tray to exit.'});
        notified=true;
      }
    });
  }
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',(event)=>event.preventDefault());
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  function handle(name,fn) { ipcMain.handle(name,async(event,...args)=>{
    if(event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame || event.senderFrame.url.split('#')[0]!==documentUrl) throw Error('Untrusted caller.');
    return ipcResult(async()=>{if(quitting)throw Error('download.net is closing to update.');return fn(...args);});
  }); }
  const progress=(value)=>{if(!window.isDestroyed()) window.webContents.send('progress',value);};
  async function request(origin,path,body,useSession=true) {
    trustedService(origin);
    const response=await (useSession ? net.fetch.bind(net) : fetch)(origin+path,{credentials:useSession?'include':'omit',method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});
    const json=await response.json().catch(()=>({}));
    if(!response.ok) throw Error(json.error||`Server returned ${response.status}.`);
    return json;
  }
  const {LauncherUpdates}=await import('./updates.mjs');
  let updateEngine=null,updateMode='development';
  if(app.isPackaged&&process.platform==='win32'){
    const {autoUpdater}=require('electron-updater');updateEngine=autoUpdater;
    updateMode=await fs.access(join(require('node:path').dirname(app.getPath('exe')),'Uninstall download.net.exe')).then(()=>'installed',()=>'portable');
    autoUpdater.setFeedURL({provider:'github',owner:'nuttyinc578',repo:'download.net',private:false});
  }
  updates=new LauncherUpdates({engine:updateEngine,version:app.getVersion(),mode:updateMode,
    emit:state=>{if(!window.isDestroyed())window.webContents.send('updates:state',state);},
    canInstall:()=>!active&&!publishing&&!quitting&&!changingFolder&&!selectingSource,
    beforeInstall:async()=>{quitting=true;await connectionReady;await backend?.stop();backend=null;},
    installFailed:async()=>{quitting=false;connectionReady=launchBackend();await connectionReady;}
  });
  handle('updates:get',()=>updates.snapshot());
  handle('updates:check',()=>{void vfdn.check();return updates.check();});
  handle('updates:install',()=>updates.install());
  let updateStatus='VFDN checks for app updates at startup and every six hours when enabled.';
  function status(text){
    updateStatus=text;
    if(!window.isDestroyed())window.webContents.send('vfdn:status',text);
  }
  handle('settings:community',async value=>{
    const origin=communityOrigin(value);
    if(origin===settings.communityOrigin)return false;
    if(active||publishing)throw Error('Wait for the current transfer to finish.');
    const {response}=await dialog.showMessageBox(window,{
      type:'question',buttons:['Cancel','Switch server'],defaultId:0,cancelId:0,
      message:origin?'Use '+origin+' for accounts and community features?':'Return to local accounts on this PC?',
      detail:'Accounts are separate. Your current login will be cleared. Only enter credentials on a server you trust. The store will reload.'
    });
    if(response!==1)return false;
    await connected();
    if(origin){
      const health=await request(origin,'/health',undefined,false);
      if(health.service!=='nuttyinc-aspire-api'||health.status!=='ok')throw Error('No compatible download.net API found.');
    }
    const old=settings.communityOrigin||settings.apiUrl;
    await request(old,'/api/auth/logout',{}).catch(()=>{});
    await session.defaultSession.cookies.remove(old,'nutty_session');
    await saveSettings({communityOrigin:origin});
    return true;
  });
  handle('settings:background',async(background,autoApps)=>{
    if(!tray||typeof background!=='boolean'||typeof autoApps!=='boolean')throw Error('Invalid background settings.');
    const start=autoApps&&!settings.autoApps;
    await saveSettings({background,autoApps});
    if(start)void vfdn.check();
  });
  handle('settings:get',async()=>{await connectionReady;return {communityOrigin:settings.communityOrigin,updateStatus,background:settings.background,autoApps:settings.autoApps,trayAvailable:!!tray,installRoot:settings.installRoot,version:app.getVersion(),connected:!!backend&&!backendError,connectionError:backendError||null};});
  async function changeInstallFolder(recommended=false) {
    if(active||publishing||changingFolder)throw Error('Wait until the current transfer or folder selection finishes.');
    changingFolder=true;
    try {
      let candidate=defaultInstallRoot;
      if(!recommended) {
        const result=await dialog.showOpenDialog(window,{title:'Choose a Programs folder',defaultPath:settings.installRoot,properties:['openDirectory','createDirectory']});
        if(result.canceled)return null;
        candidate=result.filePaths[0];
      }
      const root=await writableProgramsRoot(candidate);
      await saveInstallRoot(root);return root;
    } finally {changingFolder=false;}
  }
  handle('settings:choose-folder',()=>changeInstallFolder());
  handle('settings:reset-folder',()=>changeInstallFolder(true));
  handle('api',async(route,body)=>{
    await connected();
    const result=await request(apiOrigin(route,settings.apiUrl,settings.communityOrigin),route,body);
    if(route.startsWith('/api/auth/')&&body)await session.defaultSession.cookies.flushStore();
    return result;
  });
  async function installApp(id,expected=null){
    const report=expected?()=>{}:progress;
    if(active)throw Error('A download is already running. Check VFDN status in Settings.');
    if(expected&&(quitting||publishing||changingFolder||selectingSource||!settings.autoApps))return;
    if(changingFolder)throw Error('Finish choosing the installation folder first.');
    if(!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id))throw Error('Invalid app ID.');
    active=new AbortController();
    try {
      const location=await resolveProgramsRoot(settings.installRoot,{signal:active.signal});
      if(location.root!==settings.installRoot)await saveInstallRoot(location.root);
      report({stage:'preparing',installRoot:location.root,message:location.notice});
      await connected();
      report({stage:'bootstrap'});
      const handshake=await request(settings.bootstrapUrl,'/v1/bootstrap',undefined,false);
      if(handshake.protocol!==1||trustedService(handshake.apiUrl)!==trustedService(settings.apiUrl))throw Error('Bootstrap returned an unexpected Nuttyinc server.');
      if(active.signal.aborted)throw Error('Download cancelled.');
      report({stage:'verification'});
      const verification=await request(settings.apiUrl,'/api/verify',handshake.ticket);
      if(!verification.verified)throw Error('Bootstrap verification failed.');
      report({stage:'aspire'});
      const manifest=await request(settings.apiUrl,`/api/apps/${id}/download`);
      if(manifest.id!==id)throw Error('Server returned the wrong app.');
      if(expected&&(manifest.sha256!==expected.sha256||manifest.version!==expected.version||
          manifest.publisher!==expected.publisher||manifest.url!==expected.url||!settings.autoApps))
        throw Error('App changed during the update check.');
      const destination=join(app.getPath('userData'),'package-cache');
      const file=await downloadVerified(manifest,destination,{signal:active.signal,progress:report});
      const installed=await extractVfdn(file,{root:settings.installRoot,method:'download.net',plugin:'download.net',id:manifest.id,expectedSha256:manifest.sha256,signal:active.signal,progress:report}).catch(error=>{throw fileOperationError(error,settings.installRoot,'install the app files');});
      if(!expected)lastDownload=installed.path;
      const tracked=settings.installed.filter(item=>item.id!==id);
      try { await saveSettings({installed:[...tracked,validateManifest(manifest)]}); }
      catch { status('Installed '+manifest.name+', but could not save its version for update checks.'); }
      return {name:manifest.name,...installed};
    } finally { active=null; }
  }
  handle('download',id=>installApp(id));
  vfdn=new VfdnUpdates({
    enabled:()=>!!tray&&settings.autoApps,
    busy:()=>!!active||publishing||quitting||changingFolder||selectingSource,
    installed:()=>settings.installed,
    catalog:async()=>{await connected();return request(settings.apiUrl,'/api/apps');},
    install:next=>installApp(next.id,next),
    status
  });
  handle('download:cancel',()=>{active?.abort();});
  handle('download:reveal',()=>{if(lastDownload)shell.showItemInFolder(lastDownload);});
  handle('publish:choose',async()=>{
    if(publishing||selectingSource)throw Error('Wait for publishing or folder selection to finish.');
    selectingSource=true;
    try {
    const result=await dialog.showOpenDialog(window,{title:'Choose the complete app folder',properties:['openDirectory']});
    if(result.canceled)return null;
    const candidate=result.filePaths[0],info=await scanFolder(candidate);
    selected=candidate;
    return {size:info.totalSize,fileCount:info.fileCount,name:require('node:path').basename(selected)};
    } finally {selectingSource=false;}
  });
  handle('publish:submit',async(fields,token)=>{
    if(publishing||selectingSource)throw Error('Wait for the current submission or folder selection to finish.');
    if(!selected)throw Error('Choose your complete app folder first.');
    publishing=true;
    try{await connected();await request(settings.communityOrigin||settings.apiUrl,'/api/auth/me');return await publishApp(selected,fields,token,message=>progress({stage:'publishing',message}));}finally{publishing=false;token='';}
  });
  handle('open-link',async value=>{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||!['github.com','nuttyinc578.github.io','nightly.link','www.contributor-covenant.org','contributor-covenant.org','creativecommons.org'].includes(u.hostname))throw Error('Link is not allowed.');
    await shell.openExternal(u.href);
  });
  await window.loadURL(documentUrl);
  updates.start();
  void vfdn.start();
}
if(hasLock)app.whenReady().then(main).catch(error=>{dialog.showErrorBox('download.net could not start',error.message);app.quit();});
app.on('before-quit',event=>{if(backend&&!quitting){event.preventDefault();quitting=true;active?.abort();backend.stop().finally(()=>app.quit());}else{quitting=true;}});
app.on('window-all-closed',()=>{active?.abort();app.quit();});

app.on('will-quit',()=>{updates?.stop();vfdn?.stop();tray?.destroy();});
