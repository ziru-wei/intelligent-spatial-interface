// What people adjust in the editor's Input tab, remembered in this browser:
//   speech  How speech to text cuts and cleans what is said (Doubao, scripts/asr-relay.mjs): sentences by meaning instead of after
//           1.2 s of silence; fillers (um, uh) removed; a sentence sent only once it is final. Each recognition uses them as they are
//           when it opens; a spoken question keeps the ones it was heard with (audio.asr)
// No dependencies.

export const SETTINGS={
  speech:{meaning:{label:'Split sentences by meaning',kind:'bool',default:false,
      help:'On: speech to text ends a sentence where its meaning does (Doubao\'s semantic segmentation). Off: a sentence ends after 1.2 s of silence.'},
    fillers:{label:'Remove fillers',kind:'bool',default:false,help:'On: speech to text leaves out fillers and repeats (um, uh, I I mean), Doubao\'s smoothing.'},
    onFinal:{label:'Send a sentence once it is final',kind:'bool',default:false,help:'On: while you speak, a sentence is sent as a revision only once speech to text has made it final (about a second after it is said); the words still show as they come. Off: sent as the words come.'}},
};
const KEY='spatial-take:ui-settings';

const clean=(s,v)=>s.kind==='bool'?!!v:Math.min(s.max,Math.max(s.min,Number.isFinite(Number(v))?Number(v):s.default));
export function normalize(raw={}){
  return Object.fromEntries(Object.entries(SETTINGS).map(([g,set])=>[g,Object.fromEntries(Object.entries(set).map(([k,s])=>[k,raw?.[g]?.[k]==null?s.default:clean(s,raw[g][k])]))]));
}
export function load(store=globalThis.localStorage){try{const s=store.getItem(KEY);return normalize(s?JSON.parse(s):{});}catch{return normalize();}}
export function save(settings,store=globalThis.localStorage){try{store.setItem(KEY,JSON.stringify(settings));}catch{}}

/** What a recognition is opened with (scripts/asr-relay.mjs /asr/open): {split: 'silence'|'meaning', fillers: kept|removed}. */
export const speechOptions=settings=>({split:settings.speech.meaning?'meaning':'silence',fillers:settings.speech.fillers?'removed':'kept',compute:settings.speech.onFinal?'final':'live'});

/** Controls for one group in root (before `before`, if given): a switch per bool, a slider per range, each with its explanation behind
 *  a "?" (data-tip, shown by the editor's tooltip). onChange(settings, key). */
export function settingsControls({root,group,settings,onChange,before=null}){
  const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e;};
  const fmt=(s,v)=>s.unit==='cm'?`${Math.round(v*100)} cm`:`${Math.round(v*100)}%`;
  const help=s=>s.help?el('button',{type:'button',className:'help',textContent:'?',ariaLabel:'About this'},):'',put=n=>before?root.insertBefore(n,before):root.append(n);
  for(const [k,s] of Object.entries(SETTINGS[group])){
    const id=`${group}-${k}`,h=help(s);if(h)h.dataset.tip=s.help;
    if(s.kind==='bool'){const input=el('input',{id,className:'sw',type:'checkbox',checked:settings[group][k]});
      input.onchange=()=>{settings[group][k]=input.checked;save(settings);onChange?.(settings,k);};put(el('label',{className:'switch'},el('span',{},s.label,h),input));continue;}
    const out=el('output',{id:id+'-value',textContent:fmt(s,settings[group][k])}),input=el('input',{id,type:'range',min:s.min,max:s.max,step:s.step,value:settings[group][k]});
    input.oninput=()=>{settings[group][k]=clean(s,input.value);out.textContent=fmt(s,settings[group][k]);save(settings);onChange?.(settings,k);};
    put(el('div',{className:'placement-stability'},el('label',{htmlFor:id},el('span',{},s.label,h),' ',out),input,
      ...(s.ends?[el('div',{className:'range-ends'},el('span',{textContent:s.ends[0]}),el('span',{textContent:s.ends[1]}))]:[])));
  }
}
