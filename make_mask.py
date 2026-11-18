import sys,json
from PIL import Image,ImageDraw
data=json.load(open(sys.argv[1],encoding='utf-8'));w,h=data['width'],data['height']
mask=Image.new('RGBA',(w,h),(255,255,255,255));draw=ImageDraw.Draw(mask)
for stroke in data['strokes']:
    points=[(round(x*w),round(y*h)) for x,y in stroke['points']];width=max(1,round(stroke['width']*w));fill=(255,255,255,0 if stroke['mode']=='paint' else 255)
    if len(points)>1:draw.line(points,fill=fill,width=width,joint='curve')
    for x,y in points:draw.ellipse((x-width/2,y-width/2,x+width/2,y+width/2),fill=fill)
mask.save(sys.argv[2])
