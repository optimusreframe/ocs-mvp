import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import https from 'node:https';
import {request} from 'node:http';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium,nativeChromeExecutable} from './native-browser-runtime.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {createPortalPostgresTlsRelay} from './portal-postgres-tls-relay.js';
import {createPortalProductionPostgresFixture,portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';

export const staffFixtureDigest=value=>createHash('sha256').update(value).digest('hex');
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml'};

export async function createStaffBrowserFixture(t,evidence,{useProductionRateLimit=false,allowClaimQuarantine=false,allowClaimExports=false,locale='es-ES',timezoneId,acceptDownloads=false}={}){
  const bundle=process.env.OCS_NATIVE_STAFF_BUNDLE_ID;
  if(bundle)assert.match(bundle,/^[a-f0-9]{20}$/);
  // npm run build produces dist/staff.html. npm run build:staff emits Staff at dist-staff/index.html.
  const profile=process.env.OCS_NATIVE_STAFF_ARTIFACT??(bundle?'staff':'mixed');
  assert.ok(['mixed','staff'].includes(profile));
  if(bundle)assert.equal(profile,'staff');
  const artifact=path.resolve(bundle?'.local-release/ocs-'+bundle+'/dist':profile==='staff'?'dist-staff':'dist');
  const entryFile=profile==='staff'?'index.html':'staff.html';
  const entryBytes=await readFile(path.join(artifact,entryFile));
  assert.match(entryBytes.toString(),/<title>OCS · Personal de agencia<\/title>/);
  const manifest=bundle?JSON.parse(await readFile(path.join(artifact,'../bundle-manifest.json'),'utf8')):null;
  if(manifest)assert.equal(manifest.bundleId,bundle);
  const packed=new Map(manifest?.files.map(entry=>[entry.path,entry.sha256]));
  const dir=await mkdtemp(path.join(tmpdir(),'ocs-staff-browser-'));
  const downloadsDirectory=path.join(dir,'downloads');await mkdir(downloadsDirectory,{mode:0o700});
  const hashes={},events=[],external=[],errors=[],sockets=new Set();
  let gateway,relay,fixture,session,browser,page,api,held,heldRead,lostAcknowledgement,readWindow;
  async function reserveReadWindow(requests){
    if(!readWindow||readWindow.remaining>=requests)return;
    const delay=readWindow.resetAt-Date.now()+1500;
    if(delay>0)await new Promise(resolve=>setTimeout(resolve,delay));
  }
  function holdResponse(pathname,method){
    assert.equal(heldRead,undefined);
    const received=Promise.withResolvers(),release=Promise.withResolvers();
    heldRead={pathname,method,received,release};
    return {received:received.promise,release:release.resolve};
  }
  const holdRead=pathname=>holdResponse(pathname,'GET');
  function holdWrite(pathname,method='POST'){
    assert.equal(held,undefined);
    const committed=Promise.withResolvers();
    held={pathname,method,committed};
    return committed.promise;
  }
  function loseWriteAcknowledgement(pathname,method='POST'){
    assert.equal(lostAcknowledgement,undefined);
    const committed=Promise.withResolvers();
    lostAcknowledgement={pathname,method,committed};
    return committed.promise;
  }
  t.after(async()=>{
    const observation=await page?.locator('body').innerText({timeout:1000}).catch(()=>null);
    await writeFile(path.join(evidence,'browser.json'),JSON.stringify({bundle,hashes,events,errors,external,observation},null,2));
    await browser?.close();
    if(gateway?.listening)await new Promise(done=>{gateway.close(done);for(const socket of sockets)socket.destroy();});
    await session?.close();await fixture?.close();await relay?.close();await rm(dir,{recursive:true,force:true});
  });
  const keyPath=path.join(dir,'key.pem'),certPath=path.join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyPath,'-out',certPath,'-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,DNS:ocs.example.invalid,IP:127.0.0.1'],{stdio:'ignore'});
  const key=await readFile(keyPath),cert=await readFile(certPath),upstream=new URL(process.env.DATABASE_URL);
  relay=await createPortalPostgresTlsRelay({upstream,key,cert});
  gateway=https.createServer({key,cert},async(req,res)=>{
    const pathname=new URL(req.url,'https://ocs.example.invalid').pathname;
    if(pathname.startsWith('/v1/')){
      const event={at:Date.now(),method:req.method,path:pathname,session:Boolean(req.headers.cookie?.includes('__Host-ocs_session=')),
        membership:req.headers['x-ocs-expected-membership-id'],keyHash:req.headers['idempotency-key']?staffFixtureDigest(req.headers['idempotency-key']):null};
      events.push(event);
      const out=request(new URL(req.url,api),{method:req.method,headers:req.headers},incoming=>{
        event.status=incoming.statusCode;
        const remaining=Number(incoming.headers['x-ratelimit-remaining']),seconds=Number(incoming.headers['x-ratelimit-reset']);
        if(req.method==='GET'&&Number.isFinite(remaining)&&Number.isFinite(seconds)&&seconds<=60){
          readWindow={remaining,resetAt:Date.now()+seconds*1000};
        }
        if(req.method===held?.method && pathname===held.pathname){
          incoming.resume();held.committed.resolve(incoming.statusCode);held=undefined;return;
        }
        if(req.method===lostAcknowledgement?.method && pathname===lostAcknowledgement.pathname){
          const lost=lostAcknowledgement;lostAcknowledgement=undefined;event.lostAcknowledgement=true;const chunks=[];
          incoming.on('data',chunk=>chunks.push(chunk));
          incoming.once('end',()=>{
            const body=Buffer.concat(chunks);
            lost.committed.resolve({statusCode:incoming.statusCode,body,headers:incoming.headers});
            res.writeHead(502,{'content-type':'application/problem+json'});
            res.end(JSON.stringify({status:502,title:'Synthetic response lost after commit'}));
          });
          incoming.resume();return;
        }
        if(req.method===heldRead?.method && pathname===heldRead.pathname){
          const hold=heldRead;heldRead=undefined;
          hold.received.resolve(incoming.statusCode);
          void hold.release.promise.then(()=>{res.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(res);});
          return;
        }
        res.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(res);
      });
      out.on('error',()=>res.destroy());req.pipe(out);return;
    }
    const relative=pathname==='/'?entryFile:pathname.slice(1);
    if(!/^(?:index\.html|staff\.html|assets\/[a-zA-Z0-9._-]+)$/.test(relative)){res.writeHead(404);res.end();return;}
    try {
      const bytes=await readFile(path.join(artifact,relative));
      hashes[relative]=staffFixtureDigest(bytes);
      if(manifest && hashes[relative]!==packed.get('dist/'+relative))throw Error('Bundle asset mismatch');
      res.writeHead(200,{'content-type':mime[path.extname(relative)]??'application/octet-stream'});res.end(bytes);
    } catch {res.writeHead(404);res.end();}
  });
  gateway.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin='https://ocs.example.invalid:'+gateway.address().port;
  fixture=await createPortalProductionPostgresFixture({admin,upstream,tlsPort:relay.port,certificatePath:certPath,publicOrigin:origin,documentRoot:path.join(dir,'private'),allowClaimQuarantine,allowClaimExports,useProductionRateLimit});
  api=await fixture.app.listen({host:'127.0.0.1',port:0});
  session=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:api,publicOrigin:origin,role:'adjuster'});
  browser=await chromium.launch({executablePath:nativeChromeExecutable(),headless:true,downloadsPath:downloadsDirectory,args:['--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP ocs.example.invalid 127.0.0.1']});
  const context=await browser.newContext({ignoreHTTPSErrors:true,locale,timezoneId,acceptDownloads,viewport:{width:320,height:900}});
  await session.installBrowserSession(context);
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();
    external.push(url.origin);return route.abort();
  });
  page=await context.newPage();page.setDefaultTimeout(7500);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  return {bundle,profile,entryFile,manifest,packed,hashes,events,external,errors,page,session,fixture,origin,downloadsDirectory,holdWrite,loseWriteAcknowledgement,holdRead,holdResponse,reserveReadWindow};
}
