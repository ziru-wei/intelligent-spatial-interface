// Jev (TypeSafe systemone): bounded judgments (a choice among options, or a 0-1 score), for whatever decides with them.
// One call answers many questions; every answer is checked against what was asked.
export function createJev({apiKey=process.env.TYPESAFE_API_KEY,model=process.env.TYPESAFE_MODEL||'jev-latest',fetchImpl=fetch,trace=()=>{}}={}) {
  return async (stage,state,questions)=>{
    if(!apiKey)throw Error('Set apiKey in editor/agent-config.local.json or TYPESAFE_API_KEY, then restart the bridge.');
    const start=Date.now();trace(stage,'Started');
    const response=await fetchImpl('https://api.typesafe.ai/v1/systemone',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model,state,questions}),signal:AbortSignal.timeout(45000)});
    if(!response.ok){const detail=await response.text().catch(()=>'');throw Error(`TypeSafe ${stage} failed (HTTP ${response.status})${detail?': '+detail.slice(0,200):''}.`);}
    const data=await response.json();
    for(const [id,q] of Object.entries(questions)){
      const a=data.answers?.[id];
      if(a?.type!==q.type || (q.type==='choice'?!Object.hasOwn(q.criteria,a.choice):!Number.isFinite(a.noul)||a.noul<0||a.noul>1))throw Error(`Invalid TypeSafe answer for ${stage}.${id}`);
    }
    trace(stage,JSON.stringify({elapsed_ms:Date.now()-start,answers:data.answers,usage:data.usage}));
    return data.answers;
  };
}

/** A decision model for the GenUI core (src/genui/route.mjs) on Jev: decide(stage, state, {id: {kind: 'choose', instructions, options:
 *  {id: description}}}) → {id: {choice, probability}}. ask: createJev(...). */
export function jevDecide(ask){
  return async (stage,state,questions)=>{
    const q={};for(const [id,x] of Object.entries(questions)){if(x.kind!=='choose')throw Error(`Jev: unknown decision kind ${x.kind}`);q[id]={type:'choice',instructions:x.instructions,criteria:x.options};}
    const raw=await ask(stage,state,q),out={};
    for(const id of Object.keys(questions))out[id]={choice:raw[id].choice,probability:raw[id].probabilities?.[raw[id].choice]??null};
    return out;
  };
}
