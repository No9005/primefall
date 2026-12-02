"""Puts the title (the Primefall logo letters), the two menu rows and the light streak over a rendered scene and writes the pictures.

    python3 -I compose.py          # victory.png and defeat.png (1280 x 592) in docs/design/end-screen/
    python3 -I compose.py --bob    # victory-bob.gif from the eight pictures of render-victory-bob.cjs

Needs Pillow and NumPy. The scene is cut to 256 colours without dither (one palette per scene), as the film scenes are.
"""
import sys, os, numpy as np
from PIL import Image, ImageDraw
def binary_dilation(m,iterations=1):
    for _ in range(iterations):
        p=np.pad(m,1); m=p[1:-1,1:-1]|p[:-2,1:-1]|p[2:,1:-1]|p[1:-1,:-2]|p[1:-1,2:]
    return m
HERE=os.path.dirname(os.path.abspath(__file__)); BUILD=os.path.join(HERE,'.build'); OUT=os.path.join(HERE,'..')
sys.path.insert(0,os.path.join(HERE,'..','..','title','tools'))
import pf
from pf import G, width as fw
W,H=640,296
def glyph_mask(text,scale,gap=1):
    cols=sum(len(G[c][0])+gap for c in text)-gap; m=np.zeros((7*scale,cols*scale),bool); x=0
    for c in text:
        g=G[c]
        for r,row in enumerate(g):
            for k,ch in enumerate(row):
                if ch=='1': m[r*scale:(r+1)*scale,(x+k)*scale:(x+k+1)*scale]=True
        x+=len(g[0])+gap
    return m
def chunky(arr,m,x,y,scale,depth,ext_hi,ext_lo,face_hi,face_lo,outline):
    h,w=m.shape; big=np.zeros((H,W),bool); big[y:y+h,x:x+w]=m
    for d in range(depth,0,-1):
        sh=np.zeros_like(big); sh[d:,d:]=big[:H-d,:W-d]; t=d/depth; arr[sh&~big]=np.array(ext_hi)*(1-t)+np.array(ext_lo)*t
    allm=big.copy()
    for d in range(1,depth+1):
        sh=np.zeros_like(big); sh[d:,d:]=big[:H-d,:W-d]; allm|=sh
    arr[binary_dilation(allm,iterations=1)&~allm]=outline
    ys,xs=np.nonzero(big)
    for yy,xx in zip(ys,xs):
        t=(yy-y)/h; col=np.array(face_hi)*(1-t)+np.array(face_lo)*t
        if not big[yy-1,xx] or not big[yy,xx-1]: col=np.array((255,255,255)) if face_hi[0]>200 else np.array(face_hi)*1.12
        elif (yy-y)%(scale*3)==scale*3-1: col=col*0.86
        arr[yy,xx]=np.clip(col,0,255)
def streak(img,cy):
    # the light streak of the title menu: a red band through the highlighted row, strongest in the middle, fading to both sides (4 px, stepped)
    a=np.array(img).astype(float)
    for x in range(W):
        t=1-abs(x-W/2)/(W/2); al=min(1,max(0,np.floor(t*8)/8))*0.9
        for y in range(cy-2,cy+2):
            a[y,x,:3]=a[y,x,:3]*(1-al)+np.array((255,70,40))*al
    img.paste(Image.fromarray(a.astype('uint8'),'RGBA'))
def menu_row(img,label,sc,cy,on):
    d=ImageDraw.Draw(img); tw=fw(label,sc); bw=max(124,tw+40) if sc==3 else tw+40; bh=30 if sc==3 else 22
    bx=(W-bw)//2; by=cy-bh//2
    if on:
        d.rounded_rectangle([bx-3,by-3,bx+bw+3,by+bh+3],radius=8,fill=(255,60,30)); d.rounded_rectangle([bx,by,bx+bw,by+bh],radius=6,fill=(150,16,18))
        for k in range(bh//2): d.line([(bx+3,by+3+k),(bx+bw-3,by+3+k)],fill=(int(220-k*3),int(40-k),26))
        pf.text(d,(W-tw)//2,by+(bh-7*sc)//2,label,(255,255,255),sc,shadow=(60,6,8))
    else:
        pf.text(d,(W-tw)//2,by+(bh-7*sc)//2,label,(196,204,228),sc,shadow=(14,10,28))
def build(name,word,style,save=None):
    im=Image.open(os.path.join(BUILD,f'scene-{name}.png')).convert('RGB').resize((W,H),Image.NEAREST)
    q=im.quantize(colors=256,method=Image.MEDIANCUT,dither=Image.NONE).convert('RGB')   # one palette for the scene, no dither
    # darken a calm band behind title and menu so the text reads (flat step, no gradient)
    a=np.array(q).astype(float); a[8:162,170:470]*=0.86 if style in ('v','n') else 0.8; q=Image.fromarray(a.astype('uint8'),'RGB').convert('RGBA')
    arr=np.zeros((H,W,3)); s=6; m=glyph_mask(word,s,1); x0=(W-m.shape[1])//2; y0=20
    if style=='n': cols=dict(ext_hi=(150,130,96),ext_lo=(70,60,52),face_hi=(236,238,232),face_lo=(150,164,184),outline=(12,10,22))
    elif style=='v': cols=dict(ext_hi=(226,84,24),ext_lo=(120,28,22),face_hi=(248,252,255),face_lo=(120,200,240),outline=(14,10,28))
    else: cols=dict(ext_hi=(150,38,34),ext_lo=(58,14,20),face_hi=(176,184,206),face_lo=(84,94,124),outline=(10,8,18))
    chunky(arr,m,x0,y0,s,6,**cols)
    lay=np.array(q); alpha=(np.abs(arr).sum(-1)>0)
    lay[...,:3][alpha]=arr[alpha].astype('uint8')
    out=Image.fromarray(lay,'RGBA')
    streak(out,110); menu_row(out,"PLAY AGAIN",3,110,True); menu_row(out,"MENU",2,146,False)
    out=out.convert('RGB').resize((W*2,H*2),Image.NEAREST)
    if save: out.save(os.path.join(OUT,save))
    print(name,'ok')
    return out
if __name__=='__main__':
    if '--bob' in sys.argv:
        frames=[build(f'vFanim{f}','VICTORY','v') for f in range(8)]
        frames[0].save(os.path.join(OUT,'victory-bob.gif'),save_all=True,append_images=frames[1:],duration=110,loop=0)
    else:
        build('vF','VICTORY','v','victory.png'); build('dF','DEFEAT','d','defeat.png'); build('nF','DRAW','n','draw.png')
