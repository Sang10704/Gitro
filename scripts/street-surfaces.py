"""Bake original street textures with Pillow and NumPy. No runtime downloads."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont
out = Path(__file__).resolve().parents[1]/'public/assets/maps/street'
out.mkdir(exist_ok=True)
rng=np.random.default_rng(746)
R=rng.integers

def noise(w,h,cols,rows=None):
    return np.asarray(Image.fromarray(rng.normal(size=(rows or cols,cols)).astype('f')).resize((w,h),Image.Resampling.BICUBIC))

def bake(name,data,q=86):
    Image.fromarray(np.clip(data,0,255).astype('uint8')).save(out/(name+'.webp'),quality=q)

# 24 m square, centred at the origin. Markings and repaired cracks wear with the road.
n=2048
y,x=np.mgrid[-12:12:n*1j,-12:12:n*1j].astype('f')
grain=rng.normal(size=x.shape).astype('f')
grit=noise(n,n,880)
base=grain*8+grit*6+noise(n,n,90)*3+noise(n,n,14)*5
for a,b in [(x,y),(y,x)]:
    base-=np.exp(-((abs(a)-2.9)/.31)**2)*6+np.exp(-((abs(a)-1.3)/.26)**2)*5
    base-=np.clip((np.abs(a)-4.5)*.43,0,1)*np.clip((np.abs(b)-4.5)*.44,0,1)*30
for i in range(30):
    u,v=R(-11,12,2)
    dx=(x-u)/rng.uniform(.12,1.5)
    dy=(y-v)/rng.uniform(.12,1.5)
    base+=np.clip(2-dx*dx-dy*dy+grit*.13,0,1)*R(-16,9)
paint=np.zeros_like(x)
for a,b in [(x,y),(y,x)]:
    stripes=(abs(b)>4.6)&(abs(b)<6.55)&(abs(a)<4.64)&(abs(a-np.round(a/.86)*.86)<.225)
    stop=(abs(abs(b)-7.15)<.097)&(abs(a)<5.35)
    lane=(abs(a)<.066)&(abs(b)>7.4)&(abs(b)%4<2)
    paint[stripes|stop|lane]=1
    for i in [-1,1]:
        dist=np.hypot(a-6*i,b-6)
        base-=np.exp(-((dist-6.5)/.075)**2)*7+np.exp(-((dist-7.95)/.054)**2)*6
wear=noise(n,n,230)*.11+grain*.14+grit*.12+noise(n,n,60)*.09
paint*=np.clip(1.04+wear,0,1)
base+=paint*94
base-=np.maximum(0,-grain-1.4)*31
im=Image.fromarray(np.clip([102,99,94]+base[:,:,None],0,255).astype('uint8'))
d=ImageDraw.Draw(im,'RGBA')
for _ in range(47):
    u,v=R(0,n,2)
    a=rng.uniform(0,6.28)
    pts=[(u,v)]
    for k in range(R(8,46)):
        a+=rng.normal()*.44
        u+=np.cos(a)*7
        v+=np.sin(a)*7
        pts.append((u,v))
    d.line(pts,(45,36,31,60),4)
    d.line(pts,(28,29,26,115),1)
for u,v in [(670,796),(1342,1269),(708,1642),(1490,786)]:
    d.rounded_rectangle((u-42,v-36,u+42,v+36),6,(67,61,54,100),(48,41,35,180),2)
    for r in [32,29,23,12]:
        d.ellipse((u-r,v-r,u+r,v+r),outline=(32,32,26,150),width=2)
    for i in range(12):
        a=i*np.pi/6
        d.line([(u+r*np.cos(a),v+r*np.sin(a)) for r in [12,23]],(38,35,32,130),2)
im.save(out/'road.webp',quality=83)
b=grain[:512,:512]*8+grit[:512,:512]*6+noise(512,512,25)*3+noise(512,512,5)*3
b-=np.linspace(21,0,512)[None,:].clip(0,21)**2*.03
bake('asphalt',[99,96,92]+b[:,:,None])

# Four bays across, two rows of shopfronts and two rows of domestic floors.
w,h=2048,1536
atlas=Image.new('RGB',(w,h))
names=['CÀ PHÊ','TẠP HÓA','CƠM TẤM','SỬA XE','PHỞ BÒ','NƯỚC MÍA','BÁNH MÌ','HỚT TÓC']
sub=['CÀ PHÊ PHA PHIN','BÁNH KẸO  •  GIẢI KHÁT','SƯỜN  •  BÌ  •  CHẢ','THAY NHỚT  •  VÁ XE','TÁI  •  NẠM  •  GẦU','NƯỚC ÉP TRÁI CÂY','THỊT NƯỚNG','CẮT TÓC NAM']
for i in range(16):
    wall=['#d3cbb6','#bdc7bf','#e6d4aa','#cdc6b2','#c4b39c','#e1decd','#d5b997','#b8c1ba'][i%8]
    im=Image.new('RGB',(512,384),wall)
    d=ImageDraw.Draw(im)
    def rect(x,y,w,h,c):d.rectangle((x,y,x+w-1,y+h-1),fill=c)
    def center(label,y,size,c):
        font=ImageFont.truetype('arialbd.ttf',size)
        d.text((256,y),label,c,font=font,anchor='mm')
    if i<8:
        rect(0,0,512,384,'#6e6252')
        rect(27,85,458,306,'#302e28')
        if i in [2,5,7]:
            for j in range(87,380,5):
                rect(34,j,444,4,'#928979' if i==2 else '#6f776e')
                rect(34,j,444,1,'#b3aa99')
            rect(34,374,444,8,'#48423c')
        elif i==3:
            for u in [103,358]:
                for j in range(4):
                    yy=125+j*59
                    rect(u-65,yy,130,52,'#292a26')
                    for k in range(8):rect(u-57+k*14,yy,5,50,'#57554d')
            for j in range(4):
                d.ellipse((167+j*8,200+j*12,298+j*8,332+j*12),outline='#0f1112',width=19)
                d.ellipse((172+j*8,205+j*12,293+j*8,327+j*12),outline='#4b4b46',width=3)
        elif i==0 or i==4:
            rect(36,99,439,265,'#1d211f')
            for u in [44,146,248,350]:
                rect(u,104,96,244,'#424842')
                rect(u,104,96,78,'#626864')
                rect(u,184,96,4,'#9c9077')
                rect(u,243,96,105,'#24241e')
                rect(u+16,118,2,218,'#8c826c')
                d.ellipse((u+35,145,u+48,158),fill='#ffbe71')
        else:
            for u in [42,325]:
                for j in range(5):
                    for k in range(14):
                        z=R(10,36)
                        rect(u+k*10,135+j*47-z,8,z,['#948353','#81503c','#a39d86','#455346','#846443'][R(5)])
                    rect(u,135+j*47,146,5,'#817059')
            rect(198,110,114,214,'#171c19')
            rect(67,337,354,44,'#39312a')
            rect(53,137,71,4,'#ffebc2')
        for a in [0,480]:
            rect(a,89,32,293,wall)
            rect(a,241,32,141,'#766452')
        board=['#394b3f','#d7be80','#812e20','#323e50','#aa3623','#ede0bc','#e2ae57','#54493f'][i]
        ink='#fff0cc' if i not in [1,5,6] else '#892f1c'
        rect(0,0,512,92,board)
        rect(4,4,504,2,ink)
        center(names[i],35,51,ink)
        center(sub[i],74,16,ink)
    else:
        for u in ([35,186,337] if i%2 else [54,261]):
            width=138 if i%2 else 197
            frame=['#695343','#e6dec9','#486057','#dad3c3'][i%4]
            rect(u-5,44,width+10,291,'#787368')
            rect(u,51,width,281,frame)
            for k in range(2):
                a=u+6+k*(width//2-2)
                rect(a,58,width//2-10,262,'#333b39')
                rect(a+2,64,width//2-14,56,'#596260')
                rect(a+2,129,width//2-14,187,'#27302f')
                if R(3):
                    for j in range(0,R(9,width//2-12),3):
                        b=R(95,151)
                        rect(a+2+j,130,3,185,(b,b-3,b-13))
                if i%3==1:
                    for j in range(130,315,6):rect(a,j,width//2-10,4,frame)
            rect(u-9,333,width+18,6,'#b0a995')
    b=np.asarray(im).astype('f')
    yy,xx=np.mgrid[:384,:512]
    ao=.99-.23*np.exp(-np.minimum(xx,511-xx)/26)-.25*np.exp(-yy/39)
    if i<8:ao[92:]*=.56
    else:ao*=1-.22*np.exp(-(383-yy)/58)
    streak=noise(512,384,140,3)*4+noise(512,384,16)*5+rng.normal(size=xx.shape)*4
    streak-=np.maximum(0,noise(512,384,68,6))*34*np.exp(-(383-yy)/72)
    atlas.paste(Image.fromarray(np.clip(b*ao[:,:,None]+streak[:,:,None],0,255).astype('uint8')),(i%4*512,i//4*384))
atlas.save(out/'bays.webp',quality=90)
