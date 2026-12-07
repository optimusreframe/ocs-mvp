import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createOpaquePortalSession} from '../auth/portal-session-cookie.js';

export async function portalSessionForHolder({admin,agencyId,holderId,app,origin}){
  const prior=(await admin.query("SELECT identity_id FROM policyholder_portal_identities WHERE agency_id=$1 AND policyholder_id=$2 AND status='active'",[agencyId,holderId])).rows[0];
  const identity=prior?.identity_id??randomUUID();
  if(!prior){
    await admin.query("INSERT INTO auth_principals(id,status) VALUES($1,'active')",[identity]);
    await admin.query('INSERT INTO policyholder_portal_identities(agency_id,policyholder_id,identity_id) VALUES($1,$2,$3)',[agencyId,holderId,identity]);
  }
  const {token,tokenHash}=createOpaquePortalSession();
  await admin.query("INSERT INTO policyholder_portal_sessions(token_hash,agency_id,policyholder_id,identity_id,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",[tokenHash,agencyId,holderId,identity]);
  const cookie='__Host-ocs_portal_session='+token;
  return {
    install:context=>context.addCookies([{name:'__Host-ocs_portal_session',value:token,url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]),
    read:(url,options={})=>app.inject({method:options.method??'GET',url,headers:{host:new URL(origin).host,origin,cookie,...options.headers},payload:options.payload}),
    async stillInstalled(context){return (await context.cookies()).some(c=>c.name==='__Host-ocs_portal_session'&&c.value===token);}
  };
}

export async function portalBrowser(t,{staffPage,session,origin,external,errors,timezoneId}){
  const portalBundle=process.env.OCS_NATIVE_PORTAL_BUNDLE_ID;
  if(portalBundle)assert.match(portalBundle,/^[a-f0-9]{20}$/);
  const artifact=portalBundle?path.resolve('.local-release/ocs-'+portalBundle+'/dist'):path.resolve('dist');
  const manifest=portalBundle?JSON.parse(await readFile(path.resolve(artifact,'../bundle-manifest.json'),'utf8')):null;
  if(manifest)assert.equal(manifest.bundleId,portalBundle);
  const expected=new Map(manifest?.files.map(f=>[f.path,f.sha256]));
  const context=await staffPage.context().browser().newContext({ignoreHTTPSErrors:true,locale:'es-ES',...(timezoneId?{timezoneId}:{}),viewport:{width:320,height:900}});
  t.after(()=>context.close());await session.install(context);
  const hashes={},wire=[];
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(['data:','blob:'].includes(url.protocol))return route.continue();
    if(url.origin!==origin){external.push(url.origin);return route.abort();}
    if(url.pathname.startsWith('/v1/'))return route.continue();
    const relative=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(!/^(?:index\.html|assets\/[\w.-]+\.(?:js|css|svg|woff2))$/.test(relative))return route.fulfill({status:404,body:''});
    const bytes=await readFile(path.join(artifact,relative)),hash=createHash('sha256').update(bytes).digest('hex');
    if(manifest)assert.equal(hash,expected.get('dist/'+relative));
    hashes[relative]=hash;
    const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.woff2':'font/woff2'};
    return route.fulfill({status:200,contentType:mime[path.extname(relative)],body:bytes});
  });
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/v1/'))wire.push({method:r.method(),path:u.pathname});});
  return {page,context,hashes,portalBundle,wire};
}
