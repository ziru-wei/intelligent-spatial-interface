// Answer while typing (modos-system-design.md 12): when a question being typed is worth answering again. No model and no punctuation
// rule: a revision goes out each time a word is finished (a space after it) and when the user pauses, a pause being longer than their
// own rhythm: PAUSE_K times the median gap between their recent keystrokes, kept within [PAUSE_MIN, PAUSE_MAX] ms. Whether the intent is
// clear is the decision model's (src/../modos/pipeline.mjs liveChoice), not this module's: it only says when to ask.
//   createBreaks({onRevision(text, pause)}).feed(text)   on every input event; reset() when the question is asked or dropped
export const PAUSE_K=2.5,PAUSE_MIN=180,PAUSE_MAX=1200,RHYTHM=20;

export function createBreaks({onRevision,now=()=>performance.now(),setTimer=setTimeout,clearTimer=clearTimeout}={}){
  let gaps=[],last=null,timer=null,sent=null,sentPause=false;
  const words=t=>t.trim().split(/\s+/).filter(Boolean).join(' ');
  const emit=(text,pause)=>{if(!text||(text===sent&&(pause===sentPause||!pause)))return;sent=text;sentPause=pause;onRevision(text,pause);};
  function pauseAfter(){
    if(!gaps.length)return PAUSE_MAX;
    const s=[...gaps].sort((a,b)=>a-b),median=s[Math.floor(s.length/2)];
    return Math.min(PAUSE_MAX,Math.max(PAUSE_MIN,PAUSE_K*median));
  }
  return {
    feed(text){
      const t=now();if(last!=null){const gap=t-last;if(gap<PAUSE_MAX*2){gaps.push(gap);if(gaps.length>RHYTHM)gaps.shift();}}last=t;
      clearTimer(timer);timer=null;
      const w=words(text);if(!w)return;
      if(/\s$/.test(text))emit(w,false);   // a word finished
      timer=setTimer(()=>{timer=null;emit(w,true);},pauseAfter());
    },
    pauseAfter,
    reset(){clearTimer(timer);timer=null;last=null;sent=null;sentPause=false;},
  };
}

// Typing while it is answered stands for speaking (design doc 12): what is typed is said, with no second pass. Only adding at the end
// is taken; any other change (deleting, editing or replacing what was typed, at its end too) leaves what was said.
//   appendOnly(said, text) → the box's text
export const appendOnly=(said,text)=>text.startsWith(said)?text:said;
/** Input events that only add at the caret (typing, an input method's composing, pasting); deleting, undoing and replacing are not. */
export const adds=inputType=>/^insert(Text|CompositionText|FromPaste|FromComposition)$/.test(inputType);

/** Spoken while answered (design doc 12.46): which of speech to text's results is a revision for the pipeline. m: {text, utterances}
 *  as it came; last: {text, at, definite} of the revision sent before; now: ms. Live (the default): a revision whenever the text has
 *  grown, at most every `gap` ms, and a pause each time a sentence became final. Once final (`onFinal`): only a sentence that became
 *  final makes a revision, of the final sentences alone (the words still being said are shown, not computed).
 *  → {text, utterances, pause, definite} or null. */
export function spokenRevision(m,last,{onFinal=false,gap=300,now=0}={}){
  const us=(m.utterances||[]).filter(u=>u.text?.trim()),done=us.filter(u=>u.definite),definite=done.length,pause=definite>(last?.definite||0);
  if(onFinal)return pause?{text:done.map(u=>u.text.trim()).join(' '),utterances:done,pause:true,definite}:null;
  const text=String(m.text||'').trim();
  return pause||text!==last?.text&&now-(last?.at||0)>=gap?{text,utterances:us,pause,definite}:null;
}
