/** Read-only preparation facade. Returned JSON never retains its transaction locks or grants physical IO. */
import {createDocumentFamilyEffectFence} from './document-family-effect-fence.js';
export function createDocumentFamilyEffectPreparation(config){
 const fence=createDocumentFamilyEffectFence(config);
 return Object.freeze({prepare:raw=>fence.run(raw),dispose:()=>fence.dispose()});
}
