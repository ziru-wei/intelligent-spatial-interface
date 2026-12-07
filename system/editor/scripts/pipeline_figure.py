"""The system figure (the main page's About): the GenUI core between the apparatus's input and the apparatus's realization, each
stage marked by where it comes from (model-generated, composed by rules, or varying with the apparatus), with its schema shown on one
made-up example (no study data). Writes media/about/pipeline.svg.

  python3 scripts/pipeline_figure.py

The example: the user, holding an oat milk carton, asks to order it again; the composer proposes it (a mark on the carton, a card to
confirm), and the user's press on Confirm comes back as a command the core carries out and folds into memory. The schemas follow
the code: src/genui/memory.mjs (memory, folded from the event log), ir.mjs (the Spatial IR), policy.mjs, representation.mjs,
placement.mjs, interaction.mjs (the layout, the command), src/apparatus/rgb-2d/ (the route, the ring buffer and observations, grounding,
display)."""
import re
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).resolve().parents[3]/'media'/'about'/'pipeline.svg'
W, H = 1760, 1234
FONT, MONO = "'Helvetica Neue',Helvetica,Arial,sans-serif", "Menlo,'SF Mono',Consolas,monospace"
INK, MUTED, FAINT, LINE, PANEL, ACCENT, CYAN = '#16171a', '#5f636a', '#9a9ea5', '#cfd1d4', '#f4f5f5', '#0b7380', '#3ff0ff'
MODEL, MODEL_BG, RULES, VARIES, VARIES_BG = '#6a46c2', '#f6f3fc', '#0b7380', '#8c9097', '#fbfbfb'
MS, LH = 10.4, 14.6   # schema font size, line height
out = []

def text(x, y, s, size=13, weight=300, fill=INK, anchor='start', family=FONT, extra=''):
    out.append(f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{extra}>{escape(s)}</text>')

def rect(x, y, w, h, r=10, fill='none', stroke=LINE, sw=1, dash=None):
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{f" stroke-dasharray={chr(34)}{dash}{chr(34)}" if dash else ""}/>')

def arrow(pts, dash=None, color=MUTED, label=None, at=None, anchor='start'):
    d = 'M'+' L'.join(f'{x} {y}' for x, y in pts)
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.3" marker-end="url(#head)"{f" stroke-dasharray={chr(34)}{dash}{chr(34)}" if dash else ""}/>')
    if label: text(*at, label, 11, 400, MUTED, anchor, extra=' font-style="italic"')

TOKEN = re.compile(r'("(?:[^"\\]|\\.)*")|([A-Za-z_][\w.]*)(?=:| ∈| \+=| =)|(-?\.?\d+(?:\.\d+)?)|(//.*$|[∈|→])')
def code(x, y, lines, size=MS, lh=LH):
    """Schema lines, tinted: keys muted, strings in the accent, numbers ink, comments faint."""
    for i, line in enumerate(lines):
        parts, pos = [], 0
        for m in TOKEN.finditer(line):
            if m.start() > pos: parts.append((line[pos:m.start()], INK))
            s, k, n, c = m.groups()
            parts.append((m.group(0), ACCENT if s else MUTED if k else INK if n else FAINT)); pos = m.end()
        if pos < len(line): parts.append((line[pos:], INK))
        spans = ''.join(f'<tspan fill="{f}">{escape(t)}</tspan>' for t, f in parts)
        out.append(f'<text x="{x}" y="{y+i*lh}" font-family="{MONO}" font-size="{size}" xml:space="preserve">{spans}</text>')
    return y+len(lines)*lh

def chip(x, y, kind):
    """The mark of where a stage comes from, right-aligned at x: MODEL, RULES or VARIES."""
    w = 52
    if kind == 'VARIES':
        rect(x-w, y, w, 17, 8.5, '#ffffff', VARIES, 1, '3 2'); text(x-w/2, y+12.2, kind, 9.5, 700, VARIES, 'middle', extra=' letter-spacing="1"')
    else:
        rect(x-w, y, w, 17, 8.5, MODEL if kind == 'MODEL' else RULES, 'none', 0); text(x-w/2, y+12.2, kind, 9.5, 700, '#ffffff', 'middle', extra=' letter-spacing="1"')

def box(x, y, w, h, title, kind, n=None, sub=(), module=None, sub_size=12):
    """A stage: its frame styled by where it comes from, number, title, chip, a few lines of what it does, and its module."""
    if kind == 'VARIES': rect(x, y, w, h, 10, VARIES_BG, VARIES, 1.1, '5 4')
    elif kind == 'MODEL': rect(x, y, w, h, 10, MODEL_BG, MODEL, 1.4)
    else: rect(x, y, w, h, 10, '#ffffff', LINE, 1)
    tx = x+14
    if n is not None:
        out.append(f'<circle cx="{x+20}" cy="{y+22}" r="11" fill="{MODEL if kind == "MODEL" else INK}"/>'); text(x+20, y+26.5, str(n), 12, 700, '#ffffff', 'middle'); tx = x+38
    text(tx, y+27, title, 15, 700)
    chip(x+w-12, y+12, kind)
    for i, s in enumerate(sub): text(x+14, y+52+i*(sub_size+5), s, sub_size, 300, MUTED)
    if module: text(x+14, y+h-13, module, 10.5, 400, FAINT, family=MONO)

def band(y, h, name):
    rect(24, y, W-48, h, 14, 'none', VARIES, 1, '2 5')
    text(40, y+20, name.upper(), 11, 700, FAINT, extra=' letter-spacing="1.4"')

# a frame from the user's view: a shelf, the carton held (box in 0-1 of the frame), marked, and the card to confirm
def view(x, y, w, h, carton=(.42, .31, .58, .77)):
    rect(x, y, w, h, 6, '#e4e6e8', 'none', 0)
    for k in (.28, .55):
        out.append(f'<line x1="{x}" y1="{y+h*k}" x2="{x+w}" y2="{y+h*k}" stroke="#d2d5d8" stroke-width="1"/>')
    for i in range(7):
        px = x+w*(.05+i*.135)
        out.append(f'<rect x="{px}" y="{y+h*.08}" width="{w*.09}" height="{h*.19}" rx="1.5" fill="#d6d9dc"/>')
        out.append(f'<rect x="{px+w*.02}" y="{y+h*.35}" width="{w*.08}" height="{h*.19}" rx="1.5" fill="#d6d9dc"/>')
    x0, y0, x1, y1 = carton
    cx, cy, cw, ch = x+w*x0, y+h*y0, w*(x1-x0), h*(y1-y0)
    out.append(f'<rect x="{cx-2}" y="{cy-2}" width="{cw+4}" height="{ch+4}" rx="4" fill="{CYAN}" opacity=".5" filter="url(#soft)"/>')
    out.append(f'<path d="M{cx} {cy+ch*.18} L{cx+cw*.5} {cy} L{cx+cw} {cy+ch*.18} L{cx+cw} {cy+ch} L{cx} {cy+ch} Z" fill="#fbfbfa" stroke="#b9bdc1" stroke-width=".8"/>')
    out.append(f'<rect x="{cx+cw*.15}" y="{cy+ch*.42}" width="{cw*.7}" height="{ch*.22}" rx="1.5" fill="#c9dfe2"/>')
    out.append(f'<path d="M{cx-cw*.35} {y+h} Q{cx-cw*.2} {cy+ch*.75} {cx+cw*.15} {cy+ch*.7} L{cx+cw*.55} {cy+ch*.78} L{cx+cw*.3} {y+h} Z" fill="#d9c7b8"/>')
    # the label on its leader (right), and the card with the reply (lower left)
    lx, ly = cx+cw+w*.06, cy+ch*.45
    out.append(f'<line x1="{cx+cw*.8}" y1="{ly}" x2="{lx}" y2="{ly}" stroke="#ffffff" stroke-width="1"/>')
    rect(lx, ly-6, w*.2, 12, 6, '#ffffff', 'none', 0); text(lx+w*.1, ly+3, 'Oat milk', 6.5, 400, INK, 'middle')
    rect(x+w*.03, y+h*.62, w*.33, h*.34, 4, '#ffffff', 'none', 0)
    text(x+w*.05, y+h*.62+10, 'Reorder', 6.5, 700)
    for i, lab in enumerate(('Confirm', 'Cancel')):
        rect(x+w*(.05+i*.15), y+h*.62+h*.2, w*.13, 9, 4.5, INK, 'none', 0); text(x+w*(.05+i*.15)+w*.065, y+h*.62+h*.2+6.6, lab, 5.4, 400, '#ffffff', 'middle')

# ---- frame ----
out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">')
out.append(f'<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="{MUTED}"/></marker>'
           f'<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.5"/></filter></defs>')
# no background: it sits on the page as it is (white in a paper)

# columns: A (composer, memory, services), B (the IR, grounding), C (representation, placement, interaction, press), D (layout, display)
AX, AW = 44, 400
BX, BW = 466, 480
CX, CW = 968, 260
DX, DW = 1250, 466
# rows
IN_Y, IN_H = 44, 140             # apparatus: input
CORE_Y, CORE_H = 204, 776        # the core
TOP, BOT = CORE_Y+36, CORE_Y+CORE_H-40
OUT_Y, OUT_H = CORE_Y+CORE_H+20, 214   # apparatus: realization

# legend
lx = W-24
for kind, name in (('VARIES', 'apparatus-dependent'), ('RULES', 'composed by rules'), ('MODEL', 'model-generated')):
    tw = len(name)*6.3
    text(lx, 26, name, 12, 300, MUTED, 'end'); chip(lx-tw-8, 14, kind); lx -= tw+8+52+26

# ---- apparatus: input ----
band(IN_Y, IN_H, 'Apparatus · input')
box(AX, IN_Y+30, AW, IN_H-42, 'Request', 'VARIES')
code(AX+14, IN_Y+30+50, ['request = {t: 42.6, query: "can you order this again?",',
                         '  pointer: none,   // none | point_2d | ray_3d | selection',
                         '  context: {scene: "grocery store"}}   // what this',
                         '                          // apparatus knows, if anything'])
box(BX, IN_Y+30, BW, IN_H-42, 'Observations', 'VARIES')
code(BX+14, IN_Y+30+50, ['observations = [{index: 0, t: 42.6, image},   // now',
                         '  {index: 1, kind: "clip", t: 26.6, t_end: 41.6}]',
                         '// as routed: none | the frame now | and the ring',
                         '// buffer before it (16 s, 1 fps) as a clip'])
box(CX, IN_Y+30, CW, IN_H-42, 'Route', 'VARIES',
    sub=['Jev: the world in view, or elsewhere;', 'then Flash Lite, on the frame now: is', 'it enough, or is what came before needed'], sub_size=11.5)
box(DX, IN_Y+30, DW, IN_H-42, 'Clock & replay', 'VARIES',
    sub=['the recording\'s clock gives t, and how far apart two moments', 'may be and still be one (a frame); a replay plays what was', 'logged, as it was lived (no model is asked again).'], sub_size=11.5)

# ---- the core ----
rect(24, CORE_Y, W-48, CORE_H, 14, PANEL, '#b9bcc0', 1.2)
text(W-40, CORE_Y+22, 'GENUI CORE · NAMES NO APPARATUS', 11, 700, INK, 'end', extra=' letter-spacing="1.4"')

# ② composer (model)
CT = TOP
CH = 196
box(AX, CT, AW, CH, 'Composer', 'MODEL', 2,
    ["one VLM call per request (gemini-3.8-flash, the platform's,", 'given to the core; structured output). Its input is', 'three things: the request, the observations (as the', 'apparatus routed them) and memory(t); it writes the', 'Spatial IR. A thing is a box on an observation it saw:', 'no 3D, no pixels cut, no tracking, no pose or location.'], 'src/genui/composer.mjs', 11.5)
# ① state & memory (rules)
SY = CT+CH+20
box(AX, SY, AW, BOT-SY, 'State & Memory', 'RULES', 1,
    ['a pure fold of the event log: each answer (its IR', 'through ④) and each command (through ⑦), by its', "moment; the session's own only"], 'src/genui/memory.mjs')
code(AX+14, SY+112, [
    'memory(t) = {',
    '  history: [{t: 31.2, query: "set a timer for 4 min",',
    '             reply: "Timer set for 4 minutes"},',
    '            {t: 33.0, command: {action: "Stop",',
    '              kind: "cancel", effect: "Timer stopped"}}],',
    '  state: {',
    '    task_state: {active_task: "restock_groceries",',
    '      stage: "confirming", subgoals: [{id: "oat_milk",',
    '      label: "Oat milk", status: "pending"}]},',
    '    pending_action: {effect: "Reorder 2 oat milk",',
    '      status: "proposed", ui_ids: ["reorder_card"]},',
    '    active_ui_state: [{ui_id: "carton", …},',
    '                      {ui_id: "reorder_card", …}],',
    '    outbox: [{t: 31.2, effect: "Timer 4 min"},',
    '             {t: 33.0, effect: "Timer stopped"}],',
    '    user_profile: {text_verbosity: "minimal"}}',
    '}'])

# ③ the Spatial IR (model-generated, validated)
PH = 150
IR_BOT = BOT-PH-20
box(BX, TOP, BW, IR_BOT-TOP, 'Spatial IR', 'MODEL', 3, ['the contract: written by the model, checked against its schema,', 'kept as written'], 'src/genui/ir.mjs')
box(BX, IR_BOT+20, BW, PH, 'Policy', 'RULES', 4,
    ['rules the system keeps whatever the model wrote, applied as', 'memory reads the IR (it stays as written): a consequential',
     'action (an order, a message, money) the model calls done with', 'none proposed stays proposed, with a card to confirm it'], 'src/genui/policy.mjs')
ir_lines = [
    'IR = {',
    '  action: {effect: "Reorder 2 oat milk for Friday",',
    '           consequential: true, status: "proposed"},',
    '  reply:  {title: "Reorder oat milk?",',
    '           text: "Same 2 cartons as last time, Friday."},',
    '  components: [',
    '   {ui_id: "carton", op: "create",',
    '    primitive: "Object Annotation", title: "Oat milk",',
    '    placement: "On-Object",',
    '    visual_ref: {frame_ts: 42600, label: "oat milk carton",',
    '                 bbox_2d_norm: [.42, .31, .58, .77]},',
    '    lifetime: {after_s: 8}},',
    '   {ui_id: "reorder_card", op: "create",',
    '    primitive: "Control & Action Card",',
    '    title: "Reorder", text: "2 × oat milk · Friday",',
    '    placement: "Reply-Area",',
    '    actions: [{label: "Confirm", kind: "confirm",',
    '               effect: "Reorder 2 oat milk for Friday"},',
    '              {label: "Cancel", kind: "cancel",',
    '               effect: "Nothing is ordered"}],',
    '    lifetime: {on_task_change: true}}],',
    '  task_state_patch: {active_task: "restock_groceries",',
    '                     stage: "confirming"}',
    '}']
iy = TOP+94
code(BX+14, iy, ir_lines)
# what each field is for: the three parts of a generated interface, and memory
for first, last, name in ((1, 2, 'memory'), (7, 7, 'representation'), (8, 10, 'placement'), (11, 11, 'interaction'),
                          (13, 14, 'representation'), (15, 15, 'placement'), (16, 20, 'interaction'), (21, 22, 'memory')):
    y0, y1 = iy+first*LH-10, iy+last*LH+3
    out.append(f'<path d="M{BX+BW-104} {y0} h4 V{y1} h-4" fill="none" stroke="{FAINT}" stroke-width="1"/>')
    text(BX+BW-94, (y0+y1)/2+4, name, 10.5, 400, MUTED, extra=' font-style="italic"')
code(BX+14, iy+len(ir_lines)*LH+12, [
    'primitive ∈ Object Annotation | Panel & List | Control & Action',
    '  Card | Guidance | Replica | Media & Preview | Ambient / Status',
    'placement ∈ On-Object | On-Surface | World-Fixed | Reply-Area',
    'op ∈ create | update | dismiss    kind ∈ confirm | cancel | do'])

# ④ representation, ⑤ placement, ⑥ interaction (rules)
RH = (BOT-TOP-30)/3
r_y, p_y, i_y = TOP, TOP+RH+15, TOP+2*(RH+15)
box(CX, r_y, CW, RH, 'Representation', 'RULES', 5,
    ['primitive × region → form:', 'mark · tag · card · chip · guide;', 'content: title, text, label,', 'items (status from subgoals),', 'actions'],
    'representation.mjs', 11.5)
box(CX, p_y, CW, RH, 'Placement', 'RULES', 6,
    ['region: thing (while it is in view),', 'side · reply · top · edge;', 'arrange: the reply panel and labels', 'stand clear of what is marked,', 'with hysteresis'],
    'placement.mjs', 11.5)
box(CX, i_y, CW, RH, 'Interaction', 'RULES', 7,
    ["a command, by its action's kind:", 'confirm sends the effect, card goes;', 'cancel sends nothing, goes; do sends,', 'card stays. feedback: ✓ effect 1.2 s,', 'fade .45 s; cancelled: fade .3 s'],
    'interaction.mjs', 11.5)

# the layout (the core's output)
box(DX, TOP, DW, BOT-TOP, 'Layout(t)', 'RULES', None, ['the core\'s output: what is on the view at t, and where'], 'src/genui/placement.mjs  scene · arrange')
code(DX+14, TOP+78, [
    'layout(t = 43.0) = {',
    '  reply: {question_id: 12, title: "Reorder oat milk?",',
    '         text: "Same 2 cartons as last time, Friday."},',
    '  parts: [',
    '   {ui_id: "carton", region: "thing", form: "mark",',
    '    content: {label: "Oat milk"},',
    '    anchor: {box: [.44, .30, .60, .76], shape: …}},',
    '   {ui_id: "reorder_card", region: "reply", form: "card",',
    '    content: {title: "Reorder", text: "2 × oat milk · Friday",',
    '              actions: [{label: "Confirm", kind: "confirm"},',
    '                        {label: "Cancel", kind: "cancel"}]},',
    '    asks: true, feedback: null}],',
    '  arrangement: {panel: {side: "left", rect: [.03, .62, .36, .96]},',
    '                labels: {carton: "r"}}',
    '}',
    '',
    '// command {op: "press", ui_id: "reorder_card",',
    '//          kind: "confirm", n: 0, t: 44.1}, carried out:',
    'reorder_card.feedback = {kind: "confirm", shows: "effect",',
    '                         hold_s: 1.2, fade_s: .45}',
    'state.outbox += "Reorder 2 oat milk for Friday"',
    'state.pending_action = null'])

# ---- apparatus: realization ----
band(OUT_Y, OUT_H, 'Apparatus · realization')
BY, BH = OUT_Y+30, OUT_H-42
box(AX, BY, 192, BH, 'Event log', 'VARIES', sub=['answers (the IR as', 'written) and commands,', 'by their moments;', 'kept by the platform'], module='agent_store.py', sub_size=11.5)
box(AX+208, BY, 192, BH, 'Services', 'VARIES', sub=['what the outbox', 'sends: an order, a', 'message, a timer;', 'simulated here'], sub_size=11.5)
box(BX, BY, BW, BH, 'Grounding', 'VARIES', sub=[
    'visual_ref → where the thing is at t (anchorOf):',
    '·  RGB video (here): SAM\'s outline on its frame, a 2D track',
    '   after it, made with the answer',
    '·  RGB-D: the mask\'s depth unprojected once, kept by the pose',
    '·  headset: a world anchor'], module='src/apparatus/rgb-2d/ground.mjs · scripts/segment.py', sub_size=11.5)
box(CX, BY, CW, BH, 'Command', 'VARIES', sub=['direct manipulation sent back: a', 'click (here), a pinch, a gaze and', 'tap; which ones, the apparatus\'s', '→ {op, ui_id, kind, n, t}'], sub_size=11.5)
box(DX, BY, DW, BH, 'Display', 'VARIES', sub=['draws each form, measures it,', 'puts it where it is told; here a', 'DOM layer over the video, on a', 'headset panels in the world'],
    module='src/apparatus/rgb-2d/display.mjs', sub_size=11.5)
view(DX+DW-178, BY+34, 164, 110)

# ---- flows ----
comp_mid = CT+CH/2
arrow([(AX+200, IN_Y+IN_H-12), (AX+200, TOP)], label='request', at=(AX+206, CORE_Y-6))
arrow([(BX+60, IN_Y+IN_H-12), (BX+60, CORE_Y+30), (AX+AW-30, CORE_Y+30), (AX+AW-30, CT)], label='observations', at=(BX+66, CORE_Y-6))
arrow([(CX, IN_Y+30+(IN_H-42)/2), (BX+BW, IN_Y+30+(IN_H-42)/2)], label='none | now | before', at=(BX+BW+4, IN_Y+24))
arrow([(AX+130, SY), (AX+130, CT+CH)], label='memory(t)', at=(AX+136, SY-6))
arrow([(AX+AW, comp_mid), (BX, comp_mid)], color=MODEL)
# the IR through the policy; then folded into memory and read by the three
arrow([(BX+BW/2, IR_BOT), (BX+BW/2, IR_BOT+20)])
arrow([(BX, IR_BOT+20+PH/2), (AX+AW, IR_BOT+20+PH/2)], dash='4 3')
arrow([(BX+BW, IR_BOT+20+PH/2), (BX+BW+7, IR_BOT+20+PH/2), (BX+BW+7, comp_mid-40), (CX, comp_mid-40)])
# the three make the layout
gx = CX+CW+11
out.append(f'<path d="M{CX+CW} {r_y+RH/2} H{gx} M{CX+CW} {p_y+RH/2} H{gx} M{CX+CW} {i_y+RH/2} H{gx} M{gx} {r_y+RH/2} V{i_y+RH/2}" fill="none" stroke="{MUTED}" stroke-width="1.3"/>')
arrow([(gx, p_y+RH/2), (DX, p_y+RH/2)])
# a command, folded into memory as well
py = BOT+20
arrow([(CX+60, i_y+RH), (CX+60, py), (AX+AW+11, py), (AX+AW+11, BOT-40), (AX+AW, BOT-40)], dash='4 3', label='command, folded', at=(CX-8, py-5), anchor='end')
# the outbox sent to services
arrow([(AX+300, BOT), (AX+300, BY)], label='outbox', at=(AX+306, BY-8))
arrow([(AX+96, BY), (AX+96, BOT)], label='events', at=(AX+102, BOT+24))
# grounding: asked for the parts on things, it answers where they are
arrow([(BX+120, BOT), (BX+120, BY)], label='visual_ref', at=(BX+126, BY-8))
arrow([(BX+BW, BY+40), (BX+BW+15, BY+40), (BX+BW+15, p_y+RH-30), (CX, p_y+RH-30)], label='anchor {box, shape} | null', at=(BX+BW-60, BY-8), anchor='middle')
# a command sent back
arrow([(CX+180, BY), (CX+180, i_y+RH)], label='command', at=(CX+186, BY-8))
# the layout to the display, its sizes back
arrow([(DX+150, BOT), (DX+150, BY)], label='layout(t)', at=(DX+156, BY-8))
arrow([(DX+330, BY), (DX+330, BOT)], label='sizes (for arrange)', at=(DX+336, BY-8))

out.append('</svg>')
OUT.parent.mkdir(parents=True, exist_ok=True); OUT.write_text('\n'.join(out))
print(OUT)
