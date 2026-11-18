"""Render editable book designs into flattened, single-page print PDFs and a review ZIP."""
import io, json, math, pathlib, sys, zipfile, hashlib, re, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter, ImageOps
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

BOOK=pathlib.Path(sys.argv[1]); OUT=pathlib.Path(sys.argv[2]); ASSETS=pathlib.Path(sys.argv[3]); PRINT=len(sys.argv)>4 and sys.argv[4]=='print'
b=json.loads(BOOK.read_text(encoding='utf-8')); OUT.mkdir(parents=True,exist_ok=True)
S=300/72; issues=[]; warnings=[]
# The JS page graph is canonical for the editor and both exporters. Do not copy
# its ordering, template bindings, cover formulas or parity rules in Python.
compiled=subprocess.run(['node',str(pathlib.Path(__file__).resolve().parent/'scripts/compile-print-plan.mjs'),str(BOOK.resolve())],capture_output=True,text=True,encoding='utf-8',check=True)
plans=json.loads(compiled.stdout); FORMAT=plans['format']; PHYSICAL_PAGES=plans['pages']; PAGE_PLAN=plans['pagePlan']; COVER_PLAN=plans['coverPlan']; issues.extend(plans['issues'])
if '--page-plan-only' in sys.argv:
    print(json.dumps(PAGE_PLAN));sys.exit(0)
if '--cover-plan-only' in sys.argv:
    print(json.dumps(COVER_PLAN));sys.exit(0)
FONT_DIR=pathlib.Path('C:/Windows/Fonts')
BUNDLED_FONTS=pathlib.Path(__file__).resolve().parent/'public/fonts'
font_map={'Georgia':['georgia.ttf','georgiab.ttf','georgiai.ttf','georgiaz.ttf'],'Arial':['arial.ttf','arialbd.ttf','ariali.ttf','arialbi.ttf'],'Verdana':['verdana.ttf','verdanab.ttf','verdanai.ttf','verdanaz.ttf'],'Source Serif 4':['SourceSerif4-'+style+'.ttf' for style in ['Regular','Bold','Italic','BoldItalic']],'Source Sans 3':['SourceSans3-'+style+'.ttf' for style in ['Regular','Bold','Italic','BoldItalic']]}

def asset_files():
    records=[b.get('styleReference'),b.get('characterSheet'),*b.get('characterHistory',[])]
    for scene in b['scenes']:records.extend([scene.get('image'),*scene.get('imageHistory',[])])
    names=set()
    for record in filter(None,records):
        for name in [record.get('file'),record.get('reference'),record.get('derivedFrom'),record.get('styleReference')]:
            if not name:continue
            if not re.fullmatch(r'[a-z0-9-]+\.png',name):raise ValueError('Invalid artwork filename in source package.')
            names.add(name)
    return sorted(names)
def font(name,size,bold=False,italic=False):
    directory=BUNDLED_FONTS if name in ['Source Serif 4','Source Sans 3'] else FONT_DIR
    return ImageFont.truetype(str(directory/font_map.get(name,font_map['Georgia'])[int(bool(bold))+2*int(bool(italic))]),max(1,round(size*S)))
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
    rgb=tuple(int(fill[i:i+2],16) for i in (1,3,5));fill=rgb+(round(opacity*255),)
    if layer['kind']=='ellipse':d.ellipse((0,0,w-1,h-1),fill=fill)
    elif layer.get('radius',0)>0:d.rounded_rectangle((0,0,w-1,h-1),radius=min(layer['radius']*S,w/2,h/2),fill=fill)
    else:d.rectangle((0,0,w,h),fill=fill)
    if layer['kind']=='text':
        pad=layer.get('padding',15)*S;f=font(layer.get('font','Georgia'),layer['size'],layer.get('bold'),layer.get('italic'))
        lines=lines_for(layer.get('text',''),f,max(1,w-2*pad));leading=layer['size']*1.3*S
        if layer.get('opacity',1)>0 and layer.get('text','').strip().lower()=='your text here':issues.append(f'{label}: replace the draft text placeholder.')
        if len(lines)*leading>h-2*pad+1:issues.append(f'{label}: text overflows its box.')
        y=pad
        for line in lines:
            width=f.getlength(line);x=pad
            if layer.get('align')=='center':x=(w-width)/2
            if layer.get('align')=='right':x=w-pad-width
            d.text((x,y),line,font=f,fill=layer.get('color','#253d34'),anchor='lt');y+=leading
    if layer.get('opacity',1)<1:im.putalpha(im.getchannel('A').point(lambda v:round(v*layer['opacity'])))
    return im
def composite(page,layer,im,offset=(0,0)):
    if layer.get('rotation',0):im=im.rotate(-layer['rotation'],Image.Resampling.BICUBIC,expand=True)
    x=round((offset[0]+layer['x']+layer['w']/2)*S-im.width/2);y=round((offset[1]+layer['y']+layer['h']/2)*S-im.height/2)
    page.alpha_composite(im,(x,y))
def bounds(l):
    angle=math.radians(l.get('rotation',0));cw,ch=l['w']/2,l['h']/2;cx=l['x']+cw;cy=l['y']+ch
    pts=[(cx+x*math.cos(angle)-y*math.sin(angle),cy+x*math.sin(angle)+y*math.cos(angle)) for x,y in [(-cw,-ch),(cw,-ch),(cw,ch),(-cw,ch)]]
    return min(x for x,y in pts),min(y for x,y in pts),max(x for x,y in pts),max(y for x,y in pts)
def scene_page(s,side,page_def):
    design=s['design'];g=page_def['geometry'];offset=(g['offsetX'],g['offsetY']);safe=g['safe'];page=Image.new('RGBA',(math.ceil(g['pdfWidth']*S),math.ceil(g['pdfHeight']*S)),design['background'])
    if side=='art':
        layer=design['image'];a=s.get('image')
        if page_def['kind']=='scene' and (layer.get('hidden') or layer.get('opacity',1)<=.01):issues.append(f'Scene {s["index"]}: artwork is hidden.')
        if a and not layer.get('hidden'):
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
            composite(page,layer,image,offset)
        elif not a and not layer.get('hidden'):
            issues.append(f'Scene {s["index"]}: illustration missing.')
            layer2={'kind':'text','x':g['trimWidth']*.09,'y':g['trimHeight']*.3,'w':g['trimWidth']*.82,'h':g['trimHeight']*.4,'text':'Illustration awaiting generation\n\n'+s['art'],'size':16,'font':'Arial','fill':'#eef0e7','fillOpacity':1,'color':'#74826a','padding':25,'align':'center','opacity':1}
            composite(page,layer2,text_layer(layer2,f'Scene {s["index"]} illustration brief'),offset)
    for l in design['layers']:
        if l['side']!=side or l.get('hidden'):continue
        if l['kind']=='text' and l.get('text','').strip() and l['opacity']>0:
            x1,y1,x2,y2=bounds(l)
            if x1<safe['x'] or y1<safe['y'] or x2>safe['x']+safe['w'] or y2>safe['y']+safe['h']:issues.append(f'Page {page_def["number"]}: text outside the KDP safe area.')
        composite(page,l,text_layer(l,f'Page {page_def["number"]} / {l["id"]}'),offset)
    if page_def['kind']=='scene' and (side=='text' or b['layout']!='facing') and not any(l['side']==side and l['kind']=='text' and l.get('text','').strip() and l.get('opacity',1)>0 and not l.get('hidden') for l in design['layers']):issues.append(f'Scene {s["index"]}: story page has no visible text.')
    return page.convert('RGB')
def supplement_page(page):
    g=page['geometry'];offset=(g['offsetX'],g['offsetY']);image=Image.new('RGBA',(math.ceil(g['pdfWidth']*S),math.ceil(g['pdfHeight']*S)),page['background'])
    if page.get('blank'):return image.convert('RGB')
    for layer in page['layers']:composite(image,layer,text_layer(layer,f"Page {page['number']} / {layer['id']}"),offset)
    box=page.get('activityBox')
    if box:
        ImageDraw.Draw(image).rounded_rectangle((round((offset[0]+box['x'])*S),round((offset[1]+box['y'])*S),round((offset[0]+box['x']+box['w'])*S),round((offset[1]+box['y']+box['h'])*S)),radius=round(box['radius']*S),outline=box['stroke'],width=max(1,round(box['strokeWidth']*S)))
    return image.convert('RGB')

def watermark(image,page):
    footer=page.get('footer')
    if footer is None:return image
    label=footer['text'] if PRINT else 'DRAFT FOR REVIEW - NOT FOR PUBLICATION  |  '+footer['text']
    ImageDraw.Draw(image).text((round((footer['x']+page['geometry']['offsetX'])*S),round((footer['y']+page['geometry']['offsetY'])*S)),label,font=font(footer['font'],footer['size']),fill=footer['color'],anchor='mt')
    return image

def page_sequence():
    for page in PHYSICAL_PAGES:
        if page['kind']=='scene':image=scene_page(page['scene'],page['side'],page)
        elif page.get('design'):
            image=scene_page({'index':page['number'],'art':'','image':page.get('image'),'design':page['design']},'art',page)
            box=page.get('activityBox')
            if box:
                g=page['geometry'];ImageDraw.Draw(image).rounded_rectangle(((box['x']+g['offsetX'])*S,(box['y']+g['offsetY'])*S,(box['x']+box['w']+g['offsetX'])*S,(box['y']+box['h']+g['offsetY'])*S),radius=box['radius']*S,outline=box['stroke'],width=max(1,round(box['strokeWidth']*S)))
        else:image=supplement_page(page)
        image=watermark(image,page)
        yield image.convert('L') if FORMAT['ink']=='black' else image

def cover_pdf():
    if not COVER_PLAN['available']:return None,{'available':False,'issues':COVER_PLAN['issues'],'templateVerified':False}
    plan=COVER_PLAN;im=Image.new('RGBA',(round(plan['width']*S),round(plan['height']*S)),'white');draw=ImageDraw.Draw(im)
    for panel in plan['panels']:draw.rectangle((round(panel['x']*S),round(panel['y']*S),round((panel['x']+panel['w'])*S),round((panel['y']+panel['h'])*S)),fill=panel['fill'])
    art=plan['image'];asset=art['asset']
    if asset:
        picture=Image.open(ASSETS/asset['file']).convert('RGBA');ppi=min(picture.width/(art['w']/72),picture.height/(art['h']/72))
        if ppi<299.5:issues.append('Cover artwork: fewer than 300 source pixels per placed inch.')
        picture=ImageOps.fit(picture,(round(art['w']*S),round(art['h']*S)),method=Image.Resampling.LANCZOS);im.alpha_composite(picture,(round(art['x']*S),round(art['y']*S)))
    else:issues.append('Cover artwork: the selected scene has no illustration.')
    for layer in plan['layers']:composite(im,layer,text_layer(layer,'Cover '+layer['id'].removeprefix('cover-')))
    draw=ImageDraw.Draw(im);bar=plan['barcode'];draw.rectangle((round(bar['x']*S),round(bar['y']*S),round((bar['x']+bar['w'])*S),round((bar['y']+bar['h'])*S)),fill='white')
    if not PRINT:draw.text(((plan['backX']+18)*S,(plan['height']-18)*S),'DRAFT COVER — VERIFY WITH KDP TEMPLATE',font=font('Source Sans 3',9),fill='#996d45',anchor='lt')
    name=FORMAT['binding']+'-cover.pdf' if PRINT else 'draft-cover.pdf';c=canvas.Canvas(str(OUT/name),pagesize=(plan['width'],plan['height']));c.setTitle(b['title']+' - cover');c.drawImage(ImageReader(im.convert('RGB')),0,0,width=plan['width'],height=plan['height']);c.showPage();c.save()
    return name,{'available':True,'binding':FORMAT['binding'],'templateSupplied':plan['templateSupplied'],'spineInches':plan['spinePoints']/72,'widthInches':plan['width']/72,'heightInches':plan['height']/72,'spineText':False,'barcode':'Blank area reserved; assign through KDP','templateVerified':False}

if (OUT/'review-records.json').exists():
    review_context=json.loads((OUT/'review-records.json').read_text(encoding='utf-8'))
    for issue in review_context.get('issues',[]):
        if issue.get('bookId')==b['id'] and issue.get('status')=='open' and issue.get('severity')=='blocker':issues.append(f"Unresolved blocker on page {issue['pageNumber']}"+('' if issue.get('current') else f" (anchor changed since revision {issue['revision']})")+': '+issue.get('note',''))
if b['mode']!='ai':issues.append('The manuscript is an outline, not a finished retelling.')
if not b.get('characterSheet'):issues.append('Character reference sheet missing.')
if not str(b['metadata'].get('author','')).strip():issues.append('Author name missing.')
if not str(b['metadata'].get('imprint','')).strip():issues.append('Imprint missing.')
for key in ['editorial','tradition','rights','metadata']:
    if b.get('checks',{}).get(key) is not True:issues.append('Human review not recorded: '+key)
if b['format'].get('pages')!=len(PHYSICAL_PAGES):issues.append('Page count does not match the physical page sequence.')
package_assets=asset_files()
for file in package_assets:
    if not (ASSETS/file).is_file():issues.append('Source artwork missing from package: '+file)
name='print-interior.pdf' if PRINT else 'draft-interior.pdf';c=canvas.Canvas(str(OUT/name),pagesize=(PHYSICAL_PAGES[0]['geometry']['pdfWidth'],PHYSICAL_PAGES[0]['geometry']['pdfHeight']));c.setTitle(b['title']);count=0
for count,im in enumerate(page_sequence(),1):
    g=PHYSICAL_PAGES[count-1]['geometry'];c.setPageSize((g['pdfWidth'],g['pdfHeight']));c.setTrimBox((g['offsetX'],g['offsetY'],g['offsetX']+g['trimWidth'],g['offsetY']+g['trimHeight']));c.setBleedBox((0,0,g['pdfWidth'],g['pdfHeight']));c.drawImage(ImageReader(im),0,0,width=g['pdfWidth'],height=g['pdfHeight']);c.showPage()
c.save()
if count!=b['format']['pages']:issues.append(f'Page count mismatch: generated {count}, expected {b["format"]["pages"]}.')
cover_name,cover=cover_pdf()
warnings=[*plans.get('warnings',[]),'This automated preflight does not establish KDP acceptance.','Inspect cover dimensions against the current KDP template.','Review Print Previewer and a physical proof before publication.','Text and transparency are flattened at 300 DPI in the PDF. Editable layers remain in book.json.','Independent layers are rasterized for print; this version does not implement professional CMYK soft proofing or PDF/X certification.']
report={'bookId':b['id'],'revision':b['revision'],'pages':count,'pageInches':FORMAT['trim'],'trimInches':FORMAT['trim'],'pdfPageInches':[PHYSICAL_PAGES[0]['geometry']['pdfWidth']/72,PHYSICAL_PAGES[0]['geometry']['pdfHeight']/72],'bleed':FORMAT['bleed'],'format':FORMAT,'renderDpi':300,'issues':list(dict.fromkeys(issues)),'warnings':warnings,'cover':cover,'status':'blocked' if issues else 'automated_checks_passed_proof_review_required','published':False}
(OUT/'preflight.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
(OUT/'page-plan.json').write_text(json.dumps(PAGE_PLAN,indent=2),encoding='utf-8')
(OUT/'cover-plan.json').write_text(json.dumps(COVER_PLAN,indent=2),encoding='utf-8')
if not (OUT/'review-records.json').exists():
    (OUT/'review-records.json').write_text(json.dumps({'version':1,'bookId':b['id'],'revision':b['revision'],'contentHash':None,'records':[],'issues':[],'importedContexts':[],'notice':'No local review sidecars were supplied to this renderer.'},indent=2),encoding='utf-8')
if not (OUT/'review-sheet.txt').exists():(OUT/'review-sheet.txt').write_text('SHUMI — REVIEW AND PAGE-ISSUE SHEET\n\nNo local review sidecars were supplied to this renderer.\n',encoding='utf-8')
if PRINT and issues:
    print(json.dumps({'blocked':True,'error':'Print export blocked: '+'; '.join(report['issues'][:6])}));sys.exit(0)
(OUT/'manuscript.txt').write_text(b['title']+'\n'+b['reference']+'\n\n'+'\n\n'.join(f'Scene {s["index"]}\n{s["text"]}' for s in b['scenes']),encoding='utf-8')
metadata={**b['metadata'],'title':b['title'],'ageRange':b['age'],'format':b['format'],'layout':b['layout'],'collection':b['collection'],'sourcePassage':b['reference'],'aiDisclosure':b['provenance'],'keywordStatus':'Unvalidated candidates; no ranking promise','isbn':'Publisher to assign in KDP','categories':'Publisher to verify current categories in KDP','territories':'Publisher to confirm rights','publicationStatus':'Not submitted','suggestedUsListPrice':12.99,'priceStatus':'Planning assumption; verify market and current costs'}
(OUT/'kdp-metadata.json').write_text(json.dumps(metadata,indent=2),encoding='utf-8')
posting=[('Title',b['title']),('Subtitle','Not set'),('Author / pen name',b['metadata'].get('author') or 'Publisher to supply'),('Imprint',b['metadata'].get('imprint') or 'Publisher to supply'),('Series',b['metadata'].get('series','')),('Series number / edition','Publisher to confirm'),('Contributors','Publisher to confirm'),('Language',b['metadata'].get('language','English')),('Reader ages',b['age']),('Description',b['metadata'].get('description','')),('Keyword candidates','\n'.join(f'{i+1}. {word}' for i,word in enumerate(b['metadata'].get('keywords',[]))) or 'Not drafted'),('Print format',f"{FORMAT['binding']}; {FORMAT['trim'][0]} x {FORMAT['trim'][1]} in; {count} pages; {FORMAT['ink']}; {FORMAT['paper']} paper; {'bleed' if FORMAT['bleed'] else 'no bleed'}; {b['layout']} layout"),('ISBN / categories / territories / price','Publisher to confirm in KDP'),('AI disclosure','\n'.join(f'{k}: {v}' for k,v in b['provenance'].items())),('Publication status','Not submitted; complete KDP Previewer and physical proof review')]
(OUT/'kdp-posting-sheet.txt').write_text('SHUMI — KDP POSTING WORKSHEET\n\n'+'\n\n'.join(f'{label}\n{value}' for label,value in posting)+'\n',encoding='utf-8')
(OUT/'illustration-briefs.json').write_text(json.dumps([{'scene':s['index'],'brief':s['art'],'source':s['source'],'image':s.get('image')} for s in b['scenes']],indent=2),encoding='utf-8')
(OUT/'READ-ME.txt').write_text('SHUMI BOOK STUDIO\n\n'+('PRINT FILES FOR PREVIEWER AND PROOF REVIEW\n' if PRINT else 'REVIEW PACKAGE - DO NOT PUBLISH THIS DRAFT\n')+f'\nInterior PDF: individual {FORMAT["trim"][0]} x {FORMAT["trim"][1]} inch trim pages, {FORMAT["ink"]}, {"bleed" if FORMAT["bleed"] else "no bleed"}. Cover: {FORMAT["binding"]}; see cover-plan.json for exact dimensions and availability. No spine text. Confirm with the matching KDP template.\n\nBook JSON preserves text, page layers, geometry, opacity, image adjustments, provenance and reference filenames. Artwork originals are in assets/. AI content must be disclosed accurately. Keyword candidates have no verified demand or ranking guarantee. Review all sources, rights and religious content. Complete KDP setup yourself and inspect a physical proof before publishing.\n',encoding='utf-8')
zipname='print-package.zip' if PRINT else 'review-package.zip'
with zipfile.ZipFile(OUT/zipname,'w',zipfile.ZIP_DEFLATED) as z:
    package={'book.json':BOOK.read_bytes()}
    for file in [OUT/name,*([OUT/cover_name] if cover_name else []),OUT/'preflight.json',OUT/'page-plan.json',OUT/'cover-plan.json',OUT/'review-records.json',OUT/'review-sheet.txt',OUT/'manuscript.txt',OUT/'kdp-metadata.json',OUT/'kdp-posting-sheet.txt',OUT/'illustration-briefs.json',OUT/'READ-ME.txt']:package[file.name]=file.read_bytes()
    for file in package_assets:
        if (ASSETS/file).is_file():package['assets/'+file]=(ASSETS/file).read_bytes()
    manifest={'bookId':b['id'],'revision':b['revision'],'renderer':'shumi-python-300dpi-v4-print-geometry','files':{key:{'sha256':hashlib.sha256(value).hexdigest(),'bytes':len(value)} for key,value in package.items()}}
    package['release-manifest.json']=json.dumps(manifest,indent=2).encode('utf-8')
    for key,value in package.items():z.writestr(key,value)
print(json.dumps({'blocked':False,'pages':count,'issues':len(report['issues']),'zip':zipname}))
