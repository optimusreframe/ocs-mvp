import{readdirSync,readFileSync}from'node:fs';
// Canonical sources are checked here; server has its own exact writer inventory.
// Generated bundles are checked by the release manifest/boundary checks, just as dist is.
const excluded=new Set(['server','test','tests','node_modules','dist','coverage','.git','.vite','tasks','.github','.local-release']);
export function findUnexpectedAuditWriters(repositoryUrl){
 const writePattern=/\b(?:INSERT\s+INTO|MERGE\s+INTO|UPDATE(?:\s+ONLY)?|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|COPY)\s+(?:public\.)?audit_events\b/gi,sourceExtensions=/\.(?:c|m)?js$|\.(?:c|m)?ts$|\.sql$|\.sh$/i,unexpected=[];
 function visit(directoryUrl,prefix=''){for(const entry of readdirSync(directoryUrl,{withFileTypes:true})){if(entry.isDirectory()){if(excluded.has(entry.name))continue;visit(new URL(entry.name+'/',directoryUrl),prefix?prefix+'/'+entry.name:entry.name);continue}if(!entry.isFile()||!sourceExtensions.test(entry.name)||/\.test\.(?:c|m)?[jt]s$/i.test(entry.name))continue;const source=readFileSync(new URL(entry.name,directoryUrl),'utf8'),count=[...source.matchAll(writePattern)].length;if(count)unexpected.push({path:prefix?prefix+'/'+entry.name:entry.name,count})}}
 visit(repositoryUrl);return unexpected.sort((a,b)=>a.path.localeCompare(b.path));
}
