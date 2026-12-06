import {getPublicKey, getEventHash, verifyEvent, finalizeEvent, generateSecretKey} from 'nostr-tools';
import {createRumor, unwrapEvent} from 'nostr-tools/nip59';
import {encrypt, getConversationKey} from 'nostr-tools/nip44';
function now(){return Math.floor(Date.now()/1000);}
function giftWrap(rumor,sk,recipient){
  const at=now();
  const seal=finalizeEvent({kind:13,created_at:at,tags:[],content:encrypt(JSON.stringify(rumor),getConversationKey(sk,recipient))},sk);
  const rnd=generateSecretKey();
  return finalizeEvent({kind:1059,created_at:at,tags:[['p',recipient]],content:encrypt(JSON.stringify(seal),getConversationKey(rnd,recipient))},rnd);
}
export function envelopes(sk, peer, text, extraTags=[]) {
  const tags=[['p',peer],...extraTags.filter(t=>Array.isArray(t)&&t[0]&&t[0]!=='p')];
  const rumor=createRumor({kind:14,created_at:now(),content:text,tags},sk);
  return {rumor, recipient:giftWrap(rumor,sk,peer), self:giftWrap(rumor,sk,getPublicKey(sk))};
}
export function rumorType(r){
  const mark=r.tags.find(t=>t[0]==='berid')?.[1];
  if(mark==='seen'||mark==='del'||mark==='react'||mark==='type'||mark==='file'||mark==='part'||mark==='offer'||mark==='answer'||mark==='ice'||mark==='hang'||mark==='fx'||mark==='face'||mark==='call'||mark==='talk')return mark;
  return 'msg';
}
const REACT_OK=new Set(['🔥','💀','😭','🫶','👀']);
export function rumorReact(r){
  const e=r.tags.find(t=>t[0]==='emoji')?.[1]||'';
  return REACT_OK.has(e)?e:'';
}
const FX_OK=new Set(['wizz','confetti','hearts','disco','boom','knock','kiss','laugh','smash','idea','peek','ufo','splash','bow','dance']);
export function rumorFx(r){
  const f=r.tags.find(t=>t[0]==='fx')?.[1]||'';
  return FX_OK.has(f)?f:'';
}
export function rumorTtl(r){
  const t=Number(r.tags.find(t=>t[0]==='ttl')?.[1]);
  return t===60||t===300?t:0;
}
export function rumorTargets(r){
  return r.tags.filter(t=>t[0]==='e'&&/^[0-9a-f]{64}$/.test(t[1]||'')).map(t=>t[1]);
}
const HEX32=/^[0-9a-f]{64}$/;
export function rumorPeer(r, me){
  if(!r||!HEX32.test(me||''))return '';
  if(r.pubkey===me){
    const tags=Array.isArray(r.tags)?r.tags:[];
    const other=tags.find(t=>t[0]==='p'&&HEX32.test(t[1]||'')&&t[1]!==me)?.[1]
      ||tags.find(t=>t[0]==='p'&&HEX32.test(t[1]||''))?.[1]
      ||'';
    return HEX32.test(other)?other:'';
  }
  return HEX32.test(r.pubkey||'')?r.pubkey:'';
}
export function commandAllowed(type, rumor, target, me){
  if(!target||!rumor||!HEX32.test(me||'')||!HEX32.test(target.id||'')||!HEX32.test(target.peer||'')||!HEX32.test(target.pubkey||''))return false;
  const from=HEX32.test(rumor.pubkey||'')?rumor.pubkey:'';
  const other=rumorPeer(rumor, me);
  if(!from||!other||target.peer!==other)return false;
  if(type==='seen')return from===target.peer&&target.pubkey===me;
  if(type==='del')return from===target.pubkey||from===target.peer;
  if(type==='react')return from===me||from===target.peer;
  return false;
}
export function receive(event,sk) {
  const me=getPublicKey(sk);
  if(event.kind!==1059 || !event.tags.some(t=>t[0]==='p'&&t[1]===me)||!verifyEvent(event)) throw Error('Enveloppe invalide');
  const r=unwrapEvent(event,sk);
  if(r.kind!==14 || getEventHash(r)!==r.id || typeof r.content!=='string' || r.content.length>180000 || !r.tags.some(t=>t[0]==='p') || (r.pubkey!==me&&!r.tags.some(t=>t[0]==='p'&&t[1]===me))) throw Error('Message invalide');
  return r;
}
const enc=new TextEncoder();
async function key(password,salt) {
  const base=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function sealVault(data,password) {
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(password,salt),enc.encode(JSON.stringify(data)));
  return JSON.stringify({version:1,salt:[...salt],iv:[...iv],data:[...new Uint8Array(encrypted)]});
}
export async function openVault(raw,password) {
  const v=JSON.parse(raw); if(v.version!==1) throw Error('Version inconnue');
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(v.iv)},await key(password,new Uint8Array(v.salt)),new Uint8Array(v.data))));
}
