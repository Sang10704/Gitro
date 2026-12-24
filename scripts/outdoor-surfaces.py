"""Bake original tileable surfaces for the outdoor maps. Requires numpy and Pillow."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
out = Path(__file__).resolve().parents[1]/'public/assets/maps/outdoor'
out.mkdir(exist_ok=True)
rng=np.random.default_rng(204)
N=768
y,x=np.mgrid[:N,:N]/N

def noise(w,h=None):
    h=h or w
    u,v=x*w,y*h
    a=rng.standard_normal((h,w))
    i,j=u.astype(int)%w,v.astype(int)%h
    m,n=(i+1)%w,(j+1)%h
    s,t=u%1,v%1
    s,t=s*s*(3-2*s),t*t*(3-2*t)
    return (a[j,i]*(1-s)+a[j,m]*s)*(1-t)+(a[n,i]*(1-s)+a[n,m]*s)*t

def save(name,a,q=84):
    Image.fromarray(np.clip(a,0,255).astype('uint8')).save(out/(name+'.webp'),quality=q)

grain=rng.standard_normal(x.shape)
cloud=sum(noise(2**i)*.77**i for i in range(2,9))
grit=noise(240)
v=cloud*11+grain*10+grit*7+noise(10,90)*3
v-=np.maximum(0,-cloud-1.3)*19+(grain>1.85)*29
joint=np.minimum(abs(x*4-np.round(x*4)),abs(y*4-np.round(y*4)))
v-=np.maximum(0,1-joint*120)*53
save('cement',[158,151,141]+v[:,:,None])
warp=noise(4,8)*.01+noise(6,38)*.002
vein=np.sin(2*np.pi*(y*70+warp*70+noise(5,45)*.19))
v=12*noise(3,80)+7*noise(16,360)+6*grain+vein*9+cloud*5-22*(vein<-.92)
save('timber',[175,129,86]+v[:,:,None])
v=cloud*11+grit*9+grain*14
im=Image.fromarray(np.clip([91,122,47]+v[:,:,None],0,255).astype('uint8'))
d=ImageDraw.Draw(im)
for i in range(128000):
    a,b=rng.integers(N,size=2)
    l=rng.uniform(2,9)
    c=cloud[b,a]*12+rng.normal()*27
    d.line((a,b,a+rng.normal()*3,b-l),tuple(int(k+c) for k in (104,135,54)),int(l>6)+1)
im.save(out/'meadow.webp',quality=88)
# Mineral deposits and run-off on the inner faces of the roof parapet.
run=noise(84,3)*.55+noise(255,5)*.32+noise(30,2)*.67
dirt=np.clip(1-y*3.2+run*.46+cloud*.09,0,1)+np.clip(y*4-3.24+cloud*.09,0,1)
moss=np.maximum(0,dirt-.41)
plaster=cloud*9+grain*9+grit*6+run*6-57*dirt-39*moss
save('parapet',[172,165,149]+plaster[:,:,None]+moss[:,:,None]*[-24,3,1])
# Long fibres with light abrasion and small patches of retained green rind.
fibres=noise(3,324)*7+noise(12,620)*4+noise(4,92)*10+grain*4
worn=np.clip(cloud+noise(6,62)-1.45,0,1)
save('culm',[193,159,98]+(fibres+cloud*4)[:,:,None]+worn[:,:,None]*[-35,-24,-17])
# Offices, mixed apartment blocks, service walls and narrow balcony bays.
for style in range(4):
    base=([170,159,140],[87,106,116],[170,167,159],[195,172,148])[style]
    im=Image.fromarray(np.clip(base+(cloud*4+grain*3+run*7)[:,:,None],0,255).astype('uint8'))
    d=ImageDraw.Draw(im)
    def rect(u,v,w,h,c):
        d.rectangle((int(u),int(v),int(u+w-1),int(v+h-1)),c)
    for j in range(12):
        b=j*64
        rect(0,b,768,3,'#545353')
        for i in range(8):
            a=i*96
            yellow=rng.random()<.087
            def glass(c):
                return (240,182,114) if yellow else tuple(int(k+c) for k in (57,69,79))
            if style==1:
                for k in range(4):
                    c=rng.integers(-13,11)+int((12-j)*2.6)
                    u=a+24*k
                    rect(u,b,24,62,'#303e45')
                    rect(u+2,b+2,21,44,glass(c))
                    rect(u+2,b+48,21,12,(57,66,71))
                    if rng.random()<.32:rect(u+2,b+2,21,rng.integers(4,41),'#838889')
                continue
            if style==2 and i%3!=1:
                rect(a+9,b+13,23,29,'#928f87')
                rect(a+10,b+14,21,26,glass(-7))
                rect(a+11,b+14,20,4,'#23262b')
                rect(a+20,b+15,2,26,'#bcb7af')
                rect(a+7,b+42,27,2,'#eee0c9')
                continue
            balcony=style==3 or (i%3==0 and style==0)
            if balcony:rect(a+3,b+2,90,53,'#4e4944')
            for k in range(3):
                u=a+10+k*26
                rect(u,b+9,26,41 if balcony else 32,'#36373b')
                rect(u+2,b+13,22,36 if balcony else 26,glass(rng.integers(-24,15)))
                if rng.random()<.45:rect(u+2,b+13,rng.integers(4,21),24,'#999287')
                rect(u+12,b+11,1,28,'#97928d')
            if balcony:
                rect(a+3,b+36,89,2,'#c1bbb1')
                for k in range(14):rect(a+4+k*6,b+38,2,15,'#282b2d')
                rect(a+1,b+52,94,5,'#afa496')
                rect(a+1,b+57,94,6,'#68615a')
            elif rng.random()<.56:
                rect(a+59,b+45,23,14,'#585858')
                rect(a+58,b+44,22,12,'#c2c2bb')
                d.ellipse((a+61,b+45,a+70,b+54),'#616264')
    im.save(out/f'facade{style}.webp',quality=88)
# Seamless high-altitude cirrus and cumulus layers, sampled on a sky sphere.
v=sum(noise(2**i,2**(i+1))*.57**(i-3) for i in range(3,10))
if not (out/'clouds.webp').exists():
    save('clouds',np.stack([v*50+117]*3,axis=-1))
