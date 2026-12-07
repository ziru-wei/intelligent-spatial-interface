import {schemaFor,answerInstruction,answerInput,parseAnswer} from './answer-contract.mjs';
import {GEMINI_MODEL} from './answer-settings.mjs';
import {sseEvents,partialAnswerText} from './gemini-stream.mjs';
const endpoint='https://generativelanguage.googleapis.com/v1beta/interactions';
// Direct REST: no CLI startup, tools, hosted session history or automatic retries.
// files: [{mime_type, data (base64)}] attached after the question (PDF as a document, images as images); previousInteractionId continues
// a stored interaction (store: true keeps this one so a later turn can continue it; the API keeps stored interactions 55 days on the paid
// tier). The result carries interaction_id.
// One request to the Interactions API, streamed: {text (the model's output), data (the completed interaction), firstTextMs}.
// input: a string or parts; schema: the JSON schema the output must follow. onDelta(text so far) as it streams.
export async function geminiRequest(input,{apiKey=process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY,model=GEMINI_MODEL,effort='minimal',fetchImpl=fetch,schema,instruction,previousInteractionId=null,store=false,maxTokens=1024,timeoutMs=20000,onDelta=async()=>{}}={}){
  if(typeof apiKey!=='string'||!apiKey.trim())throw Error('Set geminiApiKey in agent-config.local.json or run scripts/gemini-setup.mjs.');
  const started=Date.now(),secs=Math.round(timeoutMs/1000);let response;
  try{
    response=await fetchImpl(endpoint,{method:'POST',headers:{'x-goog-api-key':apiKey.trim(),'Content-Type':'application/json'},
      body:JSON.stringify({model,input,...(previousInteractionId?{previous_interaction_id:previousInteractionId}:{}),system_instruction:instruction,store:!!(store||previousInteractionId),stream:true,
        generation_config:{...(effort?{thinking_level:effort}:{}),max_output_tokens:maxTokens},response_format:{type:'text',mime_type:'application/json',schema}}),signal:AbortSignal.timeout(timeoutMs)});
  }catch(e){throw Error(e.name==='TimeoutError'||e.name==='AbortError'?`Gemini timed out after ${secs} seconds.`:'Gemini request failed; check the connection.');}
  if(!response.ok){
    const help=response.status===429?'Project quota reached; check AI Studio Rate limits.':response.status===401||response.status===403?'Check the Gemini key and project access.':response.status===404?'Model unavailable for this project; check AI Studio.':'Request failed.';
    throw Error(`Gemini HTTP ${response.status}. ${help}`);
  }
  let data,text='',firstTextMs=null;
  if(response.headers?.get('content-type')?.includes('text/event-stream')){
    let outputIndex=null,completed=false;
    try{
      for await(const event of sseEvents(response.body)){
        if(event.event_type==='step.start'&&event.step?.type==='model_output'){outputIndex=event.index;text='';}
        if(event.event_type==='step.delta'&&event.index===outputIndex&&event.delta?.type==='text'){
          text+=event.delta.text||'';if(text.length>65536)throw Error('Gemini answer is too large.');
          firstTextMs??=Date.now()-started;await onDelta(text);
        }
        if(event.event_type==='error')throw Error('Gemini streaming request failed.');
        if(event.event_type==='interaction.completed'){data=event.interaction;completed=true;}
      }
      if(!completed)throw Error('Gemini stream ended before completion.');
    }catch(e){throw Error(e.name==='TimeoutError'||e.name==='AbortError'?`Gemini timed out after ${secs} seconds.`:'Gemini stream did not complete; retry the question.');}
  }else{
    // Also accept a complete response from a compatible proxy; the browser never receives raw JSON.
    try{data=await response.json();}catch{throw Error('Gemini returned an invalid API response.');}
    const output=data.steps?.filter(step=>step.type==='model_output').at(-1);
    text=(output?.content||[]).filter(part=>part.type==='text').map(part=>part.text).join('');
  }
  if(data?.status!=='completed')throw Error('Gemini did not complete the answer; output may be truncated.');
  const usage=Object.fromEntries(Object.entries(data.usage||{}).filter(([key,value])=>['total_input_tokens','total_output_tokens','total_thought_tokens','total_tokens'].includes(key)&&Number.isFinite(value)));
  return {text,data,firstTextMs,usage,elapsedMs:Date.now()-started};
}
/** Image or document parts for the Interactions API from files [{mime_type, data (base64)}]. */
export const fileParts=files=>files.map(f=>({type:f.mime_type.startsWith('image/')?'image':f.mime_type.startsWith('video/')?'video':'document',data:f.data,mime_type:f.mime_type}));
export async function geminiAnswer(question,context,{apiKey=process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY,model=GEMINI_MODEL,effort='minimal',fetchImpl=fetch,trace=()=>{},onPartial=async()=>{},files=[],previousInteractionId=null,store=false,instruction=answerInstruction}={}){
  if(typeof apiKey!=='string'||!apiKey.trim())throw Error('Set geminiApiKey in agent-config.local.json or run scripts/gemini-setup.mjs.');
  trace('gemini_answer',`Started · ${model} · ${effort}`);
  let lastPublished='',lastAt=-Infinity;
  const input=files.length?[{type:'text',text:answerInput(question,context)},...fileParts(files)]:answerInput(question,context);
  const {text,data,firstTextMs,usage,elapsedMs}=await geminiRequest(input,{apiKey,model,effort,fetchImpl,schema:schemaFor(context),instruction,previousInteractionId,store,
    onDelta:async text=>{const partial=partialAnswerText(text,{wholeWords:true}),key=JSON.stringify(partial),now=Date.now();
      if((partial.title||partial.body)&&key!==lastPublished&&now-lastAt>=100){await onPartial(partial);lastPublished=key;lastAt=now;}}});
  const result=parseAnswer(text,context);
  trace('gemini_answer',JSON.stringify({elapsed_ms:elapsedMs,first_text_ms:firstTextMs,streaming:firstTextMs!=null,model,usage,...(previousInteractionId?{continued:true}:{}),...(files.length?{files:files.length}:{})}));
  return typeof data?.id==='string'?{...result,interaction_id:data.id}:result;
}
