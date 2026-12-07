// Policy, part of the GenUI core: the rules the system keeps whatever the model wrote, applied to an IR before memory folds it in. The
// IR is kept as the model wrote it (the event log holds it so); what policy changes is recomputed each time it is read, from the IR and
// the state before it. Rules only, no model.
//   consequential  a consequential action (an order, a message, money) is done only once proposed and confirmed: done with none
//                  proposed before, it stays proposed, with a card to confirm it if the model made none.
import {MAX_COMPONENTS} from './vocabulary.mjs';

/** The IR as the system carries it out, given memory's state before it: {ir, notes: [what policy changed]}. Never changes ir itself. */
export function policy(ir,state){
  const notes=[];let out=ir;
  if(ir.action?.status==='done'&&ir.action.consequential&&!state?.pending_action){
    const components=[...(ir.components||[])];
    if(!components.some(c=>(c.actions||[]).length&&c.op!=='dismiss')&&components.length<MAX_COMPONENTS)
      components.push({ui_id:'confirm_action',op:'create',primitive:'Control & Action Card',placement:'Reply-Area',title:'Confirm',text:ir.action.effect,items:[],
        actions:[{label:'Confirm',effect:ir.action.effect,kind:'confirm'},{label:'Cancel',effect:'Nothing is done',kind:'cancel'}],visual_ref:null,guidance:null,status:null,
        lifetime:{after_s:null,subgoal_id:null,on_task_change:true,on_subgoals_done:false},bound_task:false});
    out={...ir,action:{...ir.action,status:'proposed'},components};
    notes.push('consequential: done with none proposed before, proposed instead');
  }
  return {ir:out,notes};
}
