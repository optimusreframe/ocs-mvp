import { closedAssetObject, clientAssetId } from './staff-client-asset-sdk.js';

export function documentContentUploadIntentPath(claimId, documentId, key) {
  if (!clientAssetId(claimId) || !clientAssetId(documentId) || typeof key !== 'string' || key.length < 16 || key.length > 128) {
    throw TypeError('An explicit claim, document and original upload key are required.');
  }
  return `/v1/claims/${claimId}/documents/${documentId}/content-upload-intent`;
}

export function projectDocumentContentUploadIntent(body, claimId, documentId) {
  if (!closedAssetObject(body, ['state', 'artifactId', 'claimId', 'documentId'])
    || body.claimId !== claimId || body.documentId !== documentId
    || !['created', 'unknown', 'cancelled'].includes(body.state)
    || (body.state === 'created' ? !clientAssetId(body.artifactId) : body.artifactId !== null)) {
    throw Error('Invalid document upload receipt.');
  }
  return Object.freeze({ claimId, documentId, state: body.state, artifactId: body.artifactId });
}
