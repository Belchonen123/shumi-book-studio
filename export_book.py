"""Render editable book designs into flattened, single-page print PDFs and a review ZIP."""
import io, json, math, pathlib, sys, zipfile, hashlib
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter, ImageOps
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

BOOK=pathlib.Path(sys.argv[1]); OUT=pathlib.Path(sys.argv[2]); ASSETS=pathlib.Path(sys.argv[3]); PRINT=len(sys.argv)>4 and sys.argv[4]=='print'
b=json.loads(BOOK.read_text(encoding='utf-8')); OUT.mkdir(parents=True,exist_ok=True)
S=300/72; PAGE=612; PX=2550; issues=[]; warnings=[]
FONT_DIR=pathlib.Path('C:/Windows/Fonts')
font_map={'Georgia':['georgia.ttf','georgiab.ttf','georgiai.ttf','georgiaz.ttf'],'Arial':['arial.ttf','arialbd.ttf','ariali.ttf','arialbi.ttf'],'Verdana':['verdana.ttf','verdanab.ttf','verdanai.ttf','verdanaz.ttf']}
def font(name,size,bold=False,italic=False):
    return ImageFont.truetype(str(FONT_DIR/font_map.get(name,font_map['Georgia'])[int(bool(bold))+2*int(bool(italic))]),max(1,round(size*S)))
def lines_for(text,f,width):
    result=[]
    for paragraph in str(text).split('\n'):
        if not paragraph: result.append('');continue
        line=''
        for word in paragraph.split():
            proposal=(line+' '+word).strip()
            if f.getlength(proposal)<=width: line=proposal
            else:
                if line: result.append(line)
                line=word
                while f.getlength(line)>width and len(line)>1:
                    cut=len(line)-1
                    while cut>1 and f.getlength(line[:cut])>width:cut-=1
                    result.append(line[:cut]);line=line[cut:]
        result.append(line)
    return result
def text_layer(layer,label=''):
    w,h=round(layer['w']*S),round(layer['h']*S);im=Image.new('RGBA',(max(1,w),max(1,h)),(0,0,0,0));d=ImageDraw.Draw(im)
    fill=layer.get('fill','#ffffff');opacity=layer.get('fillOpacity',0)
    rgb=tuple(int(fill[i:i+2],16) for i in (1,3));fill=rgb+(round(opacity*255),)
    if layer['kind']=='ellipse':d.ellipse((0,0,w-1,h-1),fill=fill)
    else:d.rectangle((0,0,w,h),fill=fill)
    if layer['kind']=='text':
        pad=layer.get('padding',15)*S;f=font(layer.get('font','Georgia'),layer['size'],layer.get('bold'),layer.get('italic'))
        lines=lines_for(layer.get('text',''),f,max(1,w-2*pad));leading=layer['size']*1.3*S
        if len(lines)*leading>h-2*pad+1:issues.append(f'{label}: text overflows its box.')
        y=pad
        for line in lines:
            width=f.getlength(line);x=pad
            if layer.get('align')=='center':x=(w-width)/2
            if layer.get('align')=='right':x=w-pad-width
            d.text((x,y),line,font=f,fill=layer.get('color','#253d34'),anchor='lt');y+=leading
    if layer.get('opacity',1)<1:im.putalpha(im.getchannel('A').point(lambda v:round(v*layer['opacity'])))
    return im
def composite(page,layer,im):
    if layer.get('rotation',0):im=im.rotate(-layer['rotation'],Image.Resampling.BICUBIC,expand=True)
    x=round((layer['x']+layer['w']/2)*S-im.width/2);y=round((layer['y']+layer['h']/2)*S-im.height/2)
    page.alpha_composite(im,(x,y))
def bounds(l):
    angle=math.radians(l.get('rotation',0));cw,ch=l['w']/2,l['h']/2;cx=l['x']+cw;cy=l['y']+ch
    pts=[(cx+x*math.cos(angle)-y*math.sin(angle),cy+x*math.sin(angle)+y*math.cos(angle)) for x,y in [(-cw,-ch),(cw,-ch),(cw,ch),(-cw,ch)]]
    return min(x for x,y in pts),min(y for x,y in pts),max(x for x,y in pts),max(y for x,y in pts)
def scene_page(s,side):
    design=s['design'];page=Image.new('RGBA',(PX,PX),design['background'])
    if side=='art':
        layer=design['image'];a=s.get('image')
        if layer.get('opacity',1)<=.01:issues.append(f'Scene {s["index"]}: artwork is hidden.')
        if a:
            image=Image.open(ASSETS/a['file']).convert('RGBA')
            native_w,native_h=image.size;ppi=min(native_w/(layer['w']/72),native_h/(layer['h']/72))
            if ppi<299.5:issues.append(f'Scene {s["index"]}: image resolution is {ppi:.0f} PPI; need 300.')
            if a.get('reference')!=(b.get('characterSheet') or {}).get('file'):issues.append(f'Scene {s["index"]}: character reference is out of date.')
            if layer.get('flip'):image=ImageOps.mirror(image)
            alpha=image.getchannel('A');rgb=image.convert('RGB')
            for cls,key in [(ImageEnhance.Brightness,'brightness'),(ImageEnhance.Contrast,'contrast'),(ImageEnhance.Color,'saturation')]:rgb=cls(rgb).enhance(layer.get(key,1))
            image=rgb.convert('RGBA');image.putalpha(alpha)
            image=image.resize((round(layer['w']*S),round(layer['h']*S)),Image.Resampling.LANCZOS)
            if layer.get('blur',0):image=image.filter(ImageFilter.GaussianBlur(layer['blur']*S))
            image.putalpha(image.getchannel('A').point(lambda v:round(v*layer.get('opacity',1))))
            composite(page,layer,image)
        else:
            issues.append(f'Scene {s["index"]}: illustration missing.')
            layer2={'kind':'text','x':54,'y':180,'w':504,'h':240,'text':'Illustration awaiting generation\n\n'+s['art'],'size':16,'font':'Arial','fill':'#eef0e7','fillOpacity':1,'color':'#74826a','padding':25,'align':'center','opacity':1}
            composite(page,layer2,text_layer(layer2,f'Scene {s["index"]} illustration brief'))
    for l in design['layers']:
        if l['side']!=side:continue
        if l['kind']=='text' and l.get('text','').strip() and l['opacity']>0:
            x1,y1,x2,y2=bounds(l)
            if min(x1,y1)<36 or max(x2,y2)>576:issues.append(f'Scene {s["index"]}: text outside 0.5-inch safe area.')
        composite(page,l,text_layer(l,f'Scene {s["index"]} / {l["id"]}'))
    if (side=='text' or b['layout']!='facing') and not any(l['side']==side and l['kind']=='text' and l.get('text','').strip() and l.get('opacity',1)>0 for l in design['layers']):issues.append(f'Scene {s["index"]}: story page has no visible text.')
    return page.convert('RGB')
def simple_page(title,text='',activity=False):
    page=Image.new('RGBA',(PX,PX),'#fffdf7')
    t={'kind':'text','x':54,'y':64,'w':504,'h':120,'text':title,'size':30,'font':'Georgia','fill':'#fffdf7','fillOpacity':0,'color':'#294d3c','padding':0,'align':'left','opacity':1}
    composite(page,t,text_layer(t,'Supplement title'))
    if text:
        t.update(y=198,h=330,text=text,size=17,font='Arial');composite(page,t,text_layer(t,'Supplement text'))
    if activity:ImageDraw.Draw(page).rounded_rectangle((round(54*S),round(315*S),round(558*S),round(550*S)),radius=20,outline='#c8d3bb',width=4)
    return page.convert('RGB')
def watermark(im,page_no):
    d=ImageDraw.Draw(im);f=font('Arial',8)
    label=f'{page_no}' if PRINT else f'DRAFT FOR REVIEW - NOT FOR PUBLICATION  |  {page_no}'
    d.text((PX/2,round(590*S)),label,font=f,fill='#809072',anchor='mt');return im
def page_sequence():
    yield simple_page(b['title'],b['metadata']['series']+'\n\n'+(b['metadata']['author'] or 'Author to be confirmed'))
    yield simple_page('About this edition',f'An original retelling based on {b["reference"]}.\n\nImprint: {b["metadata"]["imprint"] or "To be confirmed"}\n\nText: {b["provenance"]["text"]}.\nImages: {b["provenance"]["images"]}.\n\n'+('Prepared for print proof review.' if PRINT else 'Unpublished draft. Sources, rights, theology, artwork and metadata require review.'))
    yield simple_page('Read together',f'For children ages {b["age"]} and the grown-ups who read with them.\n\nLook closely. Wonder aloud. Take time to notice who shows care in the story.')
    if b['layout']=='single':yield Image.new('RGB',(PX,PX),'white')
    for s in b['scenes']:
        if b['layout']=='facing':yield scene_page(s,'text');yield scene_page(s,'art')
        else:
            yield scene_page(s,'art')
            if b['layout']=='single':yield Image.new('RGB',(PX,PX),'white')
    yield simple_page('Let\u2019s talk', '\n\n'.join(b['discussion']))
    yield simple_page('A note for grown-ups',b['parentNote'])
    yield simple_page('A little kindness', 'Choose one kind action to do together today. Draw it below, or describe it to someone you trust.',True)
    if b['layout']!='single':yield simple_page('Tell it in your words','What happened at the beginning?\n\nWhat changed in the middle?\n\nHow did the story end?')
    if b['layout']=='overlay':
        yield simple_page('Draw a moment','Choose a moment from the story and draw what you remember.',True)
        yield simple_page('Words to wonder about','Choose three words you heard in the story. Ask a grown-up what they mean. Use each one in a new sentence.')
        yield simple_page('Where this story comes from',b['reference']+'\n\nThis book is a retelling, not a Bible translation. Read the source passage with a grown-up and talk about what is the same and what has been simplified.')
        yield simple_page('Make room for questions','What would you like to ask about this story?\n\nShare your questions with someone you trust. Different questions can help us notice new things.')
    yield simple_page('Keep the story close',b['metadata']['series']+'\n\n'+(b['metadata']['imprint'] or 'Publishing imprint to be confirmed')+'\n\nThank you for reading together.')
def cover_pdf():
    spine=b['format']['pages']*.002347;win=17.25+spine;hin=8.75;cw,ch=round(win*300),round(hin*300)
    im=Image.new('RGB',(cw,ch),'#e9e6d8');d=ImageDraw.Draw(im);front_x=round((.125+8.5+spine)*300)
    d.rectangle((front_x,0,cw,ch),fill='#294c3c')
    art=b['scenes'][0].get('image')
    if art:
        picture=Image.open(ASSETS/art['file']).convert('RGB');picture=ImageOps.fit(picture,(1710,1710),method=Image.Resampling.LANCZOS);im.paste(picture,(front_x+420,round(2.1*300)))
    def ctext(text,x,y,width,size,color):
        f=font('Georgia',size);yy=y
        for line in lines_for(text,f,width):d.text((x,yy),line,font=f,fill=color,anchor='lt');yy+=size*S*1.3
    ctext(b['title'],front_x+round(.65*300),round(.7*300),round(7.2*300),29,'#fff7db')
    ctext(b['metadata']['author'] or 'Author to be confirmed',front_x+round(.65*300),round(8.1*300),round(7.2*300),12,'#fff7db')
    ctext(b['metadata']['series'],round(.75*300),round(1.0*300),round(6.8*300),23,'#294c3c')
    ctext(b['metadata']['description'],round(.75*300),round(2.2*300),round(6.8*300),15,'#52634a')
    # KDP can place its barcode in this unprinted white area. No fake ISBN/barcode.
    d.rectangle((round(5.875*300),round(7.125*300),round(7.875*300),round(8.325*300)),fill='white')
    if not PRINT:ctext('DRAFT COVER - VERIFY WITH KDP TEMPLATE',round(.75*300),round(6.8*300),round(6.8*300),12,'#996d45')
    name='paperback-cover.pdf' if PRINT else 'draft-cover.pdf';c=canvas.Canvas(str(OUT/name),pagesize=(win*72,hin*72));c.setTitle(b['title']+' - cover');c.drawImage(ImageReader(im),0,0,width=win*72,height=hin*72);c.showPage();c.save()
    return name,{'spineInches':spine,'widthInches':win,'heightInches':hin,'spineText':False,'barcode':'Blank area reserved; assign through KDP','templateVerified':False}

if b['mode']!='ai':issues.append('The manuscript is an outline, not a finished retelling.')
if not b.get('characterSheet'):issues.append('Character reference sheet missing.')
if not b['metadata'].get('author'):issues.append('Author name missing.')
if not b['metadata'].get('imprint'):issues.append('Imprint missing.')
for key,value in b['checks'].items():
    if not value:issues.append('Human review not recorded: '+key)
name='print-interior.pdf' if PRINT else 'draft-interior.pdf';c=canvas.Canvas(str(OUT/name),pagesize=(PAGE,PAGE));c.setTitle(b['title']);count=0
for count,im in enumerate(page_sequence(),1):
    if not (b['layout']=='single' and (count==4 or (6<=count<=28 and count%2==0))):im=watermark(im,count)
    c.drawImage(ImageReader(im),0,0,width=PAGE,height=PAGE);c.showPage()
c.save()
if count!=b['format']['pages']:issues.append(f'Page count mismatch: generated {count}, expected {b["format"]["pages"]}.')
cover_name,cover=cover_pdf()
warnings=['This automated preflight does not establish KDP acceptance.','Inspect cover dimensions against the current KDP template.','Review Print Previewer and a physical proof before publication.','Text and transparency are flattened at 300 DPI in the PDF. Editable layers remain in book.json.','Independent layers are rasterized for print; this version does not implement professional CMYK soft proofing or PDF/X certification.']
report={'bookId':b['id'],'revision':b['revision'],'pages':count,'pageInches':[8.5,8.5],'bleed':False,'renderDpi':300,'issues':list(dict.fromkeys(issues)),'warnings':warnings,'cover':cover,'status':'blocked' if issues else 'automated_checks_passed_proof_review_required','published':False}
(OUT/'preflight.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
if PRINT and issues:
    print(json.dumps({'blocked':True,'error':'Print export blocked: '+'; '.join(report['issues'][:6])}));sys.exit(0)
(OUT/'manuscript.txt').write_text(b['title']+'\n'+b['reference']+'\n\n'+'\n\n'.join(f'Scene {s["index"]}\n{s["text"]}' for s in b['scenes']),encoding='utf-8')
metadata={**b['metadata'],'ageRange':b['age'],'format':b['format'],'collection':b['collection'],'sourcePassage':b['reference'],'aiDisclosure':b['provenance'],'keywordStatus':'Unvalidated candidates; no ranking promise','isbn':'Publisher to assign in KDP','categories':'Publisher to verify current categories in KDP','territories':'Publisher to confirm rights','publicationStatus':'Not submitted','suggestedUsListPrice':12.99,'priceStatus':'Planning assumption; verify market and current costs'}
(OUT/'kdp-metadata.json').write_text(json.dumps(metadata,indent=2),encoding='utf-8')
(OUT/'illustration-briefs.json').write_text(json.dumps([{'scene':s['index'],'brief':s['art'],'source':s['source'],'image':s.get('image')} for s in b['scenes']],indent=2),encoding='utf-8')
(OUT/'READ-ME.txt').write_text('SHUMI BOOK STUDIO\n\n'+('PRINT FILES FOR PREVIEWER AND PROOF REVIEW\n' if PRINT else 'REVIEW PACKAGE - DO NOT PUBLISH THIS DRAFT\n')+'\nInterior PDF: individual 8.5 x 8.5 inch pages, premium color, no bleed. Cover PDF: full wrap with 0.125 inch exterior bleed and calculated premium-color spine; no spine text. Confirm the exact cover against KDP\'s current template.\n\nBook JSON preserves text, page layers, geometry, opacity, image adjustments, provenance and reference filenames. Artwork originals are in assets/. AI content must be disclosed accurately. Keyword candidates have no verified demand or ranking guarantee. Review all sources, rights and religious content. Complete KDP setup yourself and inspect a physical proof before publishing.\n',encoding='utf-8')
zipname='print-package.zip' if PRINT else 'review-package.zip'
with zipfile.ZipFile(OUT/zipname,'w',zipfile.ZIP_DEFLATED) as z:
    for file in [BOOK,OUT/name,OUT/cover_name,OUT/'preflight.json',OUT/'manuscript.txt',OUT/'kdp-metadata.json',OUT/'illustration-briefs.json',OUT/'READ-ME.txt']:z.write(file,file.name)
    names={s['image']['file'] for s in b['scenes'] if s.get('image')}
    if b.get('characterSheet'):names.add(b['characterSheet']['file'])
    names.update(s['image']['reference'] for s in b['scenes'] if s.get('image') and s['image'].get('reference'))
    for file in names:z.write(ASSETS/file,'assets/'+file)
print(json.dumps({'blocked':False,'pages':count,'issues':len(report['issues']),'zip':zipname}))
