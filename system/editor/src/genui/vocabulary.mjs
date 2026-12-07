// The Spatial IR's vocabulary (src/genui/ir.mjs): its 7 primitives, its placements, what a component's op, direction and level may be,
// an action's status and kinds, and how many components an answer has at most. Plain values, no dependencies: every stage of the core
// reads them, in the server and in the browser alike.

export const PRIMITIVES=['Object Annotation','Panel & List','Control & Action Card','Guidance','Replica','Media & Preview','Ambient / Status Indicator'];
export const PLACEMENTS=['On-Object','On-Surface','World-Fixed','Reply-Area'];
export const OPS=['create','update','dismiss'];
export const DIRECTIONS=['none','left','right','ahead','behind','up','down'];
export const LEVELS=['none','info','success','warning','alert'];
export const MAX_COMPONENTS=5;
/** Whether the request asked to do something, and whether it is done or only proposed. */
export const ACTION_STATUS=['none','proposed','done','cancelled'];
/** What a card's action does when the user takes it (src/genui/interaction.mjs): confirm carries out the action the card proposes,
 *  cancel declines it (or stops what the card shows going on), do carries out the action's own effect and the card stays. */
export const ACTION_KINDS=['confirm','cancel','do'];
