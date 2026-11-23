const categories=Object.freeze({
  policy_documents:true,
  estimates:true,
  photos:true,
  invoices:true,
  correspondence:true,
  other:true,
});

const mediaTypeExtensions=Object.freeze({
  'application/pdf':['.pdf'],
  'image/jpeg':['.jpg','.jpeg'],
  'image/png':['.png'],
});

export function evaluateEmailAttachmentMetadata(policy,metadata){
  if(!policy||typeof policy!=='object'||Array.isArray(policy))throw new TypeError('An attachment policy is required.');
  if(!metadata||typeof metadata!=='object'||Array.isArray(metadata))throw new TypeError('Synthetic attachment metadata is required.');
  if(typeof metadata.fileName!=='string'||!metadata.fileName.trim()||metadata.fileName.length>255||metadata.fileName.includes('/')||metadata.fileName.includes('\\'))return {accepted:false,reason:'file_name'};
  if(!Number.isInteger(metadata.sizeBytes)||metadata.sizeBytes<0)return {accepted:false,reason:'size'};
  if(policy.enabled!==true)return {accepted:false,reason:'disabled'};
  if(!Array.isArray(policy.allowedMediaTypes)||!policy.allowedMediaTypes.includes(metadata.mediaType)||!Object.hasOwn(mediaTypeExtensions,metadata.mediaType))return {accepted:false,reason:'media_type'};
  if(!Object.hasOwn(categories,metadata.category)||!Array.isArray(policy.categoryExtensions?.[metadata.category]))return {accepted:false,reason:'category'};
  const fileName=metadata.fileName.trim(),dot=fileName.lastIndexOf('.'),extension=dot>0?fileName.slice(dot).toLowerCase():'';
  if(!Array.isArray(policy.allowedExtensions)||!policy.allowedExtensions.includes(extension)||!policy.categoryExtensions[metadata.category].includes(extension)||!mediaTypeExtensions[metadata.mediaType].includes(extension))return {accepted:false,reason:'extension'};
  if(!Number.isInteger(policy.maxAttachmentBytes)||metadata.sizeBytes>policy.maxAttachmentBytes)return {accepted:false,reason:'size'};
  return {accepted:true,reason:'accepted'};
}
