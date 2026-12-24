"""Surface artwork for Bánh Khả. Pixel coordinates refer to the 1024 px atlas."""
from math import cos, sin, pi
import numpy as np
from PIL import Image, ImageDraw


def street_atlas():
    tex = Image.new("RGB", (1024, 1024), "white")
    pen = ImageDraw.Draw(tex)
    rng = np.random.default_rng(42)
    ink = "#414549"

    def stroke(points, color, w):
        pen.line(points, color, w, joint="curve")

    def flower(x, y, scale, red):
        # Staggered overlapping petals, inner veins and stamens.
        for layer, count in enumerate([9, 7, 5]):
            for i in range(count):
                a = 2*pi*i/count + layer*.55
                size = scale*(1-.26*layer)*rng.uniform(.84, 1.12)

                def petal(u, v):
                    return (x + size*(u*cos(a)-v*sin(a)),
                            y + size*(u*sin(a)+v*cos(a)))

                outline = [petal(u,v) for u,v in [
                    (.1,0), (.45,-.32), (.73,-.41), (.94,-.32), (1,-.1),
                    (.92,.02), (1,.16), (.86,.36), (.59,.38), (.25,.19), (.1,0)]]
                tone = ["#944942", "#be5950", "#d68069"] if red else ["#777675", "#afaba1", "#dbd2c2"]
                pen.polygon(outline, tone[layer])
                stroke(outline, ink, 3)
                stroke([petal(.69,-.31),petal(.89,-.22),petal(.93,-.08)], "#e4c6a8", 2)
                for k in range(-2,3):
                    stroke([petal(.23,0),petal(.62+.07*cos(k),k*.085)], ink, 2)
        for i in range(18):
            a = i*2.4
            cx, cy = x+2.7*i**.5*cos(a), y+2.7*i**.5*sin(a)
            pen.ellipse((cx-2,cy-2,cx+2,cy+2), "#ebc790", ink)

    # Separate half sleeve and full sleeve. Leave a skin margin at the seam.
    for start, end in [(25,684),(777,962)]:
        for j in range(8):
            path = []
            for x in range(start,end):
                t = (x-start)/(end-start)
                y = 163+(j-3.5)*32+27*sin(x*.024+j*.44)+9*cos(x*.04)
                path.append((x, y+(163-y)*t**8*.65))
            stroke(path, "#686765", 22)
            stroke(path, ink, 12)
            stroke(path, "#a09c90", 3)
        for x in range(start+35,end-26,66):
            y = int(rng.integers(68,246))
            for k in range(4):
                a = k*1.6+.4
                tip = (x+49*cos(a), y+44*sin(a))
                pen.polygon([(x,y),(x+29*cos(a-.45),y+26*sin(a-.45)),tip,
                             (x+32*cos(a+.31),y+31*sin(a+.31))],ink)
                stroke([(x,y),tip],"#b7b1a1",2)
    for x,y,r,red in [(114,138,84,False),(244,216,53,True),(356,112,65,False),
                      (490,181,82,True),(613,142,40,False),(858,153,81,False)]:
        flower(x,y,r,red)

    # Graduated ink at wrist and upper arm, no hard cuff edge.
    data = np.array(tex)
    y,x = np.mgrid[:320,:1024]
    edge = np.where(x<755,680,953) + 15*np.sin(.09*y) + 9*np.cos(.18*y)
    alpha = np.clip((edge-x)/28,0,1)*np.clip(np.minimum(y,320-y)/35,0,1)
    data[:320] = 255-(255-data[:320])*alpha[:,:,None]*.91
    # Cotton with a shaded neckline and fan folds under the arms.
    y,x = np.mgrid[:324,:1024]
    u = (x-512)/163
    tone = 240-33*np.exp(-((y-15)/11)**2)
    for side in (-1,1):
        for k in range(4):
            d = u-side*(1.45-.0029*y-.135*k)
            tone += np.exp(-((y-108)/65)**2)*(13*np.exp(-((d-.06)/.055)**2)-20*np.exp(-(d/.052)**2))
        for k in range(3):
            d = y-(216+32*k+side*29*u+10*np.sin(3*u+k))
            falloff = np.exp(-((u-.54*side)/.69)**2)
            tone += falloff*(11*np.exp(-((d-6)/5)**2)-33*np.exp(-(d/6)**2))
    data[330:654] = np.clip(tone[:,:,None]+[-4,-3,0],0,255)
    # Faded indigo twill, whiskering and wear over the knees.
    y,x = np.mgrid[:310,:1024]
    a = ((x%512)-256)*pi/256
    front = np.exp(-((a-.12*np.sin(y*.045))/.85)**2)
    fade = front*(.3+.66*np.exp(-((y-75)/42)**2)+.6*np.exp(-((y-156)/39)**2))
    shade = 1+.039*np.sin(2.1*(x+y))+rng.normal(0,.026,x.shape)
    for j in range(6):
        d = y-(40+j*6+11*np.sin(1.7*a+j*.76+x//512))
        shade += front*(.085*np.exp(-(d/2)**2)-.08*np.exp(-((d-3)/2)**2))
    data[655:965] = np.clip((np.array([40,62,87])+fade[:,:,None]*[75,80,74])*shade[:,:,None],0,255)
    tex = Image.fromarray(data)
    pen = ImageDraw.Draw(tex)
    # Tonal wing embroidery and eight-ball crest.
    for sign in (-1,1):
        for j in range(8):
            x,y = 512+sign*(12+j*16), 403-4*j-j*j*.42
            pen.polygon([(x,y),(x+sign*4,y-9),(x+sign*26,y-17),(x+sign*12,y-4)],"#bfc0c5")
            stroke([(x,y+4),(x+sign*20,y-2)],"#aeb1b9",2)
    for r,col in [(13,"#363744"),(11,"#bb9158"),(9,"#31343f"),(6,"#ffffff")]:
        pen.ellipse((586-r,424-r,586+r,424+r),col)
    pen.text((583,418),"8","#28242a")
    return tex
