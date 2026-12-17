"""Builds client/public/vfx/fog.webp (RGBA) from a gflow render of fog on a black background.

Black becomes transparent, brightness becomes opacity. Run: python3 scripts/make-fog-sprite.py
(FOG_SRC overrides the source render, FOG_PREVIEW_DIR where the on-cream / on-dark previews go).
"""
import numpy as np
from PIL import Image
import os, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = os.environ.get("FOG_SRC", str(pathlib.Path.home() / "Downloads/gflow-cli/wordfactory-vfx/fog-a.jpg"))
OUT = str(ROOT / "client/public/vfx/fog.webp")
PREVIEW = os.environ.get("FOG_PREVIEW_DIR", "/tmp")
im=Image.open(SRC).convert("RGB")
a=np.asarray(im).astype(np.float32)/255.0
# black level: the painting's "pure black" is ~ (5..12)/255; subtract so the surround is fully clear
floor=np.percentile(a.max(axis=2),8)
m=np.clip((a.max(axis=2)-floor)/(1-floor),0,1)
alpha=np.clip(m*2.2,0,1)**0.62          # push the body to near-solid so the cloud reads as thick fog; the thin wisps still fade out
# colour = what the pixel looks like at full opacity (un-premultiply from black), kept cool and pale
col=np.where(alpha[...,None]>1e-3, np.clip((a-floor)/np.maximum(m[...,None],1e-3),0,1), 0)
col=0.55*col+0.45*np.array([0.80,0.84,0.90],dtype=np.float32)   # unify into a silver-blue fog tint
# feather the very edge so no sprite edge can ever show as a hard line
h,w=alpha.shape
yy,xx=np.mgrid[0:h,0:w]
r=np.sqrt(((xx-w/2)/(w/2))**2+((yy-h/2)/(h/2))**2)
alpha*=np.clip((1.0-r)/0.18,0,1)
rgba=np.dstack([col,alpha[...,None]])
out=Image.fromarray((rgba*255+0.5).astype(np.uint8),"RGBA").resize((768,768),Image.LANCZOS)
out.save(OUT,"WEBP",quality=84,method=6,exact=True)
o=np.asarray(out)
print("size",out.size,"alpha min/max",o[...,3].min(),o[...,3].max(),"mean %.0f"%o[...,3].mean(),"corner alpha",o[0,0,3],o[-1,-1,3])
# previews on light and dark
for name,bg in (("cream",(238,228,205)),("dark",(34,26,22))):
    base=Image.new("RGBA",out.size,bg+(255,)); base.alpha_composite(out); base.convert("RGB").save(f"{PREVIEW}/fog-on-{name}.jpg",quality=88)
