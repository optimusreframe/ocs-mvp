export async function verifyPolicyUploadAuthority(client,role,current){
 if(!current())return false;
 const caps=await client.readCapabilitiesSnapshot();
 if(!current())return false;
 if(caps.role!==role)throw Object.assign(Error('La identidad de la carga cambió.'),{status:401});
 if(!caps.capabilities.includes('documents.write')||caps.role!=='agency_admin'&&caps.accessPolicy?.mortgageVisibility!=='visible')throw Object.assign(Error('Upload Policy requiere permiso actual de escritura y visibilidad Mortgage.'),{status:403});
 return true;
}
