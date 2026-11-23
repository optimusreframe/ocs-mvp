const selector='button:not([disabled]),select';
const tabSelector='a[href],area[href],button,input,select,textarea,iframe,object,embed,audio[controls],video[controls],summary,[contenteditable],[tabindex]';
const boundCards=new WeakSet();
export function bindStaffAuthTabCycle(card,document){
 if(boundCards.has(card))return;
 boundCards.add(card);card.tabIndex=-1;
 card.addEventListener('keydown',event=>trapStaffAuthTab(event,card,document));
}
const eligible=node=>{
 if(!node||node.isConnected===false||node.disabled||node.matches?.(':disabled')||node.closest?.('[hidden],[inert],[aria-hidden="true"]')
  ||typeof node.getClientRects==='function'&&!node.getClientRects().length)return false;
 const rect=node.getBoundingClientRect?.();
 return !rect||rect.right>rect.left&&rect.bottom>rect.top;
};

// Read the current DOM on each key: renderers replace controls while this card survives.
export function trapStaffAuthTab(event,card,document=card.ownerDocument){
 if(event.key!=='Tab'||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||!eligible(card))return false;
 let nodes=[...card.querySelectorAll(tabSelector)].filter(node=>eligible(node)&&node.tabIndex>=0);
 nodes=nodes.filter(node=>{
  if(node.type!=='radio'||!node.name)return true;
  const group=nodes.filter(other=>other.type==='radio'&&other.name===node.name&&other.form===node.form);
  return node===(group.find(other=>other.checked)||group[0]);
 }).map((node,index)=>({node,index})).sort((a,b)=>{
  const x=a.node.tabIndex||Infinity,y=b.node.tabIndex||Infinity;
  return x-y||a.index-b.index;
 }).map(item=>item.node);
 const first=nodes[0],last=nodes.at(-1),active=document.activeElement;
 const target=!first?card:!card.contains(active)?(event.shiftKey?last:first):event.shiftKey&&active===first?last:!event.shiftKey&&active===last?first:null;
 if(!target)return false;
 event.preventDefault();target.focus();return document.activeElement===target;
}

export function focusStaffAuthDefaultTarget(document,gate){
 const first=gate.querySelector(selector);
 const target=eligible(first)?first:[...(gate.querySelectorAll?.(selector)||[])].find(eligible)||gate.querySelector('.ocs-staff-auth-card');if(!eligible(target)||typeof target.focus!=='function')return false;
 target.focus({preventScroll:true});
 if(document.activeElement!==target||!eligible(target))return false;
 const rect=target.getBoundingClientRect?.();if(!rect)return true;
 const card=target.closest?.('.ocs-staff-auth-card')||gate.querySelector('.ocs-staff-auth-card');
 const box=card?.getBoundingClientRect?.(),view=document.defaultView,visual=view?.visualViewport;
 const left=Math.max(box?.left??0,visual?.offsetLeft??0),top=Math.max(box?.top??0,visual?.offsetTop??0);
 const right=Math.min(box?.right??Infinity,(visual?.offsetLeft??0)+(visual?.width??view?.innerWidth??Infinity));
 const bottom=Math.min(box?.bottom??Infinity,(visual?.offsetTop??0)+(visual?.height??view?.innerHeight??Infinity));
 if(right>left&&bottom>top&&(rect.left<left||rect.right>right||rect.top<top||rect.bottom>bottom)){
  target.scrollIntoView?.({block:'center',inline:'nearest'});
 }
 return document.activeElement===target&&eligible(target);
}
