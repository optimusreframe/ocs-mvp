import test from 'node:test';
import assert from 'node:assert/strict';
import { publicPortalBrandForeground, applyPublicPortalBrandingTheme, clearPublicPortalBrandingTheme, applyAgencyBrandingPreview, applyDemoAgencyTheme, applyTenantAgencyTheme, clearAgencyBrandingPreview, removeAgencyTheme } from './agency-theme-styles.js';

function mockDocument() {
  const links = new Map();
  return {
    head: { append(link) { links.set(link.id, link); } },
    createElement(tagName) { return { tagName, dataset: {}, href: '', attributes: {}, setAttribute(key, value) { this.attributes[key] = value; }, getAttribute(key) { return key === 'href' ? this.href : this.attributes[key]; }, remove() { links.delete(this.id); } }; },
    getElementById(id) { return links.get(id) || null; },
  };
}

function mockUrlApi() {
  let next = 0;
  const revoked = [];
  return { revoked, createObjectURL(blob) { this.lastBlob = blob; return `blob:ocs-${++next}`; }, revokeObjectURL(url) { revoked.push(url); } };
}

test('local demo theme is installed through a Blob stylesheet and accepts only validated hex', async () => {
  const documentRef = mockDocument(); const urlApi = mockUrlApi();
  assert.equal(applyDemoAgencyTheme('url(javascript:bad)', { documentRef, urlApi, BlobClass: Blob }), 'blob:ocs-1');
  const link = documentRef.getElementById('ocs-agency-theme');
  assert.equal(link.rel, 'stylesheet');
  assert.match(await urlApi.lastBlob.text(), /--violet:#007aff;--violet2:#007aff1a/);
  applyDemoAgencyTheme('#3867D6', { documentRef, urlApi, BlobClass: Blob });
  assert.deepEqual(urlApi.revoked, ['blob:ocs-1']);
  assert.match(await urlApi.lastBlob.text(), /--violet:#3867D6;--violet2:#3867D61a/);
});

test('tenant theme URL is constrained to the selected tenant and settings version', () => {
  const documentRef = mockDocument();
  assert.equal(applyTenantAgencyTheme('invalid', 1, documentRef), null);
  assert.equal(applyTenantAgencyTheme('7f5c8d10-55c2-4c3a-8d52-8fd304e0c5d3', 0, documentRef), null);
  assert.equal(applyTenantAgencyTheme('7f5c8d10-55c2-4c3a-8d52-8fd304e0c5d3', 4, documentRef), '/v1/agency/theme.css?agencyId=7f5c8d10-55c2-4c3a-8d52-8fd304e0c5d3&version=4');
  assert.equal(removeAgencyTheme(documentRef, mockUrlApi()), true);
});

test('branding preview uses a stylesheet with a normalized color instead of CSSOM attributes', async () => {
  const documentRef = mockDocument(); const urlApi = mockUrlApi();
  assert.equal(applyAgencyBrandingPreview('red', { documentRef, urlApi, BlobClass: Blob }), 'blob:ocs-1');
  assert.match(await urlApi.lastBlob.text(), /\[data-agency-profile-preview\]\{background-color:#1d1d1f\}/);
  assert.equal(clearAgencyBrandingPreview(documentRef, urlApi), true);
  assert.deepEqual(urlApi.revoked, ['blob:ocs-1']);
});

test('public Portal theme is scoped and cannot modify the Staff theme; clearing revokes its Blob',async()=>{
 const documentRef=mockDocument(),urlApi=mockUrlApi();applyTenantAgencyTheme('7f5c8d10-55c2-4c3a-8d52-8fd304e0c5d3',1,documentRef);applyPublicPortalBrandingTheme('#ffffff',{documentRef,urlApi,BlobClass:Blob});assert.match(await urlApi.lastBlob.text(),/^body\.ocs-public-portal\{--ocs-portal-brand:#ffffff;--ocs-portal-on-brand:#000000\}$/);assert.equal(clearPublicPortalBrandingTheme(documentRef,urlApi),true);assert.ok(documentRef.getElementById('ocs-agency-theme'));assert.equal(documentRef.getElementById('ocs-public-portal-branding-theme'),null);assert.equal(urlApi.revoked.length,1);
});
test('public Portal invalid color cannot inject CSS and black/white contrast remains readable',async()=>{
 const documentRef=mockDocument(),urlApi=mockUrlApi();applyPublicPortalBrandingTheme('red;}body{display:none}',{documentRef,urlApi,BlobClass:Blob});assert.match(await urlApi.lastBlob.text(),/--ocs-portal-brand:#1a2b4d;/);assert.doesNotMatch(await urlApi.lastBlob.text(),/display:none/);assert.equal(publicPortalBrandForeground('#000000'),'#ffffff');assert.equal(publicPortalBrandForeground('#ffffff'),'#000000');assert.equal(publicPortalBrandForeground('#777777'),'#000000');
 for(const r of[0,51,102,153,204,255])for(const g of[0,51,102,153,204,255])for(const b of[0,51,102,153,204,255]){const color='#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('');const lum=[r,g,b].map(x=>{const s=x/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);const fg=publicPortalBrandForeground(color);const ratio=fg==='#ffffff'?1.05/(lum+.05):(lum+.05)/.05;assert.ok(ratio>=4.5,color)}
});
