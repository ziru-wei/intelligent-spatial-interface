"""Segment Anything (SAM 2.1, through Hugging Face transformers) as a long-lived worker: the model loads once, then each request is a
line of JSON on stdin and its answer a line on stdout. Run by scripts/segment.py in its own environment (.venv-sam: Python 3.10+,
torch, transformers, opencv-python-headless; see system/README.md), on Apple's GPU (MPS) when there is one.

  {"id": 1, "op": "segment", "image": "/path/frame.jpg", "boxes": [[x0, y0, x1, y1], ...]}   boxes in 0-1 of the image
  -> {"id": 1, "masks": [{"contour": [[[x, y], ...], ...], "score": 0.97, "area": 0.031}, ...]}   one per box, outlines in 0-1

  {"id": 2, "op": "track", "frames": ["/path/0.jpg", ...], "box": [x0, y0, x1, y1]}   the box on the first frame, followed on
  -> {"id": 2, "track": [{"contour": [...], "box": [x0, y0, x1, y1], "score": 0.9} | null, ...]}   one per frame; null: the thing is gone

  {"id": 3, "op": "depth", "frames": ["/path/0.jpg", ...], "out": ["/path/000000.png", ...], "model": "<hub id>", "width": 640}
  -> {"id": 3, "written": 8, "median_m": 2.4}   each frame's metric depth (meters, along the view axis) written as a PNG
                                                 (png-rg-uint16-mm: millimetres, high byte in R, low in G, as scripts/import_record3d.py)

  {"id": 4, "op": "semantic", "frames": [...], "out": [...], "model": "<hub id>", "width": 640}
  -> {"id": 4, "written": 4, "labels": ["wall", "building", ...]}   each frame's class per pixel written as an 8-bit PNG (an index
                                                                    into labels: the model's, ADE20K's 150 for scripts/semantic.py)

An outline is the mask's outer contours (largest first, small specks left out), simplified to about 0.3% of the image's size.
Depth is estimated frame by frame (Depth Anything V2, metric: an indoor or an outdoor model), and so is a frame's segmentation
(Mask2Former), each loaded the first time it is asked for."""
import json, os, sys, threading, time

MODEL = os.environ.get('SAM_MODEL', 'facebook/sam2.1-hiera-large')
MIN_PART = .02   # a contour under this share of the mask's largest one is a speck

def load():
    import torch
    from transformers import Sam2Model, Sam2Processor
    dev = 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
    return torch, Sam2Model.from_pretrained(MODEL).to(dev).eval(), Sam2Processor.from_pretrained(MODEL), dev

_video = {}
def video_model(dev):
    """The video model (SAM 2.1's memory, to follow a thing over frames), loaded the first time a track is asked for."""
    if not _video:
        from transformers import Sam2VideoModel, Sam2VideoProcessor
        _video.update(model=Sam2VideoModel.from_pretrained(MODEL).to(dev).eval(), proc=Sam2VideoProcessor.from_pretrained(MODEL))
    return _video['model'], _video['proc']

_depth = {}
def depth_model(name, dev):
    if _depth.get('name') != name:
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation
        _depth.clear(); _depth.update(name=name, model=AutoModelForDepthEstimation.from_pretrained(name).to(dev).eval(), proc=AutoImageProcessor.from_pretrained(name))
    return _depth['model'], _depth['proc']

def depth(sam, req):
    import numpy as np
    from PIL import Image
    torch, _, _, dev = sam; model, proc = depth_model(req['model'], dev)
    imgs = [Image.open(f).convert('RGB') for f in req['frames']]
    if not imgs: return dict(written=0)
    W = int(req.get('width') or imgs[0].size[0]); H = round(W*imgs[0].size[1]/imgs[0].size[0])
    inp = proc(images=imgs, return_tensors='pt').to(dev)
    with torch.inference_mode(): pred = model(**inp).predicted_depth
    pred = torch.nn.functional.interpolate(pred[:, None].float(), size=(H, W), mode='bicubic', align_corners=False)[:, 0].cpu().numpy()
    meds = []
    for d, out in zip(pred, req['out']):
        mm = np.clip(np.rint(np.nan_to_num(d, nan=0.)*1000), 0, 65535).astype(np.uint16)
        rgb = np.zeros(mm.shape+(3,), np.uint8); rgb[..., 0] = mm >> 8; rgb[..., 1] = mm & 255
        Image.fromarray(rgb).save(out); meds.append(float(np.median(d)))
    return dict(written=len(imgs), median_m=round(float(np.median(meds)), 3))

_semantic = {}
def semantic_model(name, dev):
    if _semantic.get('name') != name:
        from transformers import AutoImageProcessor, Mask2FormerForUniversalSegmentation
        from transformers.models.mask2former import modeling_mask2former
        class NoLoss:   # inference only: its training loss (which needs scipy) is never built
            def __new__(cls, **_): return None
        modeling_mask2former.Mask2FormerLoss = NoLoss
        _semantic.clear(); _semantic.update(name=name, model=Mask2FormerForUniversalSegmentation.from_pretrained(name, use_safetensors=True).to(dev).eval(),
                                            proc=AutoImageProcessor.from_pretrained(name))
    return _semantic['model'], _semantic['proc']

def semantic(sam, req):
    import numpy as np
    from PIL import Image
    torch, _, _, dev = sam; model, proc = semantic_model(req['model'], dev)
    imgs = [Image.open(f).convert('RGB') for f in req['frames']]
    labels = [model.config.id2label[i] for i in range(len(model.config.id2label))]
    if not imgs: return dict(written=0, labels=labels)
    W = int(req.get('width') or imgs[0].size[0]); H = round(W*imgs[0].size[1]/imgs[0].size[0])
    inp = proc(images=imgs, return_tensors='pt').to(dev)
    with torch.inference_mode(): pred = model(**inp)
    maps = proc.post_process_semantic_segmentation(pred, target_sizes=[(H, W)]*len(imgs))
    for m, out in zip(maps, req['out']): Image.fromarray(m.cpu().numpy().astype(np.uint8)).save(out)
    return dict(written=len(imgs), labels=labels)

def outline(mask, W, H):
    import cv2
    cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cs = sorted(cs, key=cv2.contourArea, reverse=True)
    if not cs: return []
    big = cv2.contourArea(cs[0]); eps = .003*max(W, H)
    return [[[round(float(x)/W, 4), round(float(y)/H, 4)] for x, y in cv2.approxPolyDP(c, eps, True)[:, 0, :]]
            for c in cs if cv2.contourArea(c) >= MIN_PART*big and len(c) >= 3][:6]

def segment(sam, req):
    import numpy as np
    from PIL import Image
    torch, model, proc, dev = sam
    img = Image.open(req['image']).convert('RGB'); W, H = img.size
    boxes = [[b[0]*W, b[1]*H, b[2]*W, b[3]*H] for b in req['boxes']]
    if not boxes: return dict(masks=[])
    inp = proc(images=img, input_boxes=[boxes], return_tensors='pt').to(dev)
    with torch.inference_mode(): out = model(**inp, multimask_output=False)
    masks = proc.post_process_masks(out.pred_masks.cpu(), inp['original_sizes'])[0][:, 0].numpy().astype(np.uint8)
    scores = out.iou_scores.cpu().reshape(len(boxes), -1)[:, 0].tolist()
    return dict(masks=[dict(contour=outline(m, W, H), score=round(float(s), 3), area=round(float(m.mean()), 4)) for m, s in zip(masks, scores)])

def track(sam, req):
    import numpy as np
    from PIL import Image
    torch, _, _, dev = sam; model, proc = video_model(dev)
    frames = [Image.open(f).convert('RGB') for f in req['frames']]
    if not frames: return dict(track=[])
    W, H = frames[0].size; b = req['box']
    session = proc.init_video_session(video=frames, inference_device=dev)
    proc.add_inputs_to_inference_session(inference_session=session, frame_idx=0, obj_ids=1, input_boxes=[[[b[0]*W, b[1]*H, b[2]*W, b[3]*H]]])
    out = [None]*len(frames)
    with torch.inference_mode():
        for o in model.propagate_in_video_iterator(session, start_frame_idx=0):
            m = proc.post_process_masks([o.pred_masks], original_sizes=[[H, W]], binarize=True)[0][0, 0].cpu().numpy().astype(np.uint8)
            score = float(torch.sigmoid(o.object_score_logits.flatten()[0])) if o.object_score_logits is not None else 1.
            if score < .5 or not m.any(): continue   # the thing is out of view or covered
            ys, xs = np.nonzero(m)
            out[o.frame_idx] = dict(contour=outline(m, W, H), box=[round(xs.min()/W, 4), round(ys.min()/H, 4), round((xs.max()+1)/W, 4), round((ys.max()+1)/H, 4)], score=round(score, 3))
    return dict(track=out)

def _watch_parent():
    """Leave when the server that started it is gone (its pipe is not always closed then: a worker was left holding the GPU)."""
    parent = os.getppid()
    while True:
        time.sleep(2)
        if os.getppid() != parent: os._exit(0)

def main():
    threading.Thread(target=_watch_parent, daemon=True).start()
    t0 = time.time(); sam = load()
    print(json.dumps(dict(ready=True, model=MODEL, device=sam[3], load_s=round(time.time()-t0, 1))), flush=True)
    for line in sys.stdin:
        req = None
        try:
            req = json.loads(line); t0 = time.time()
            run = dict(segment=segment, track=track, depth=depth, semantic=semantic).get(req.get('op'))
            if not run: raise ValueError(f"Unknown op {req.get('op')!r}.")
            out = dict(id=req.get('id'), **run(sam, req), elapsed_s=round(time.time()-t0, 3))
        except Exception as e:   # one bad request answers with its error; the worker goes on
            out = dict(id=req.get('id') if isinstance(req, dict) else None, error=f'{type(e).__name__}: {e}')
        print(json.dumps(out), flush=True)

if __name__ == '__main__': main()
