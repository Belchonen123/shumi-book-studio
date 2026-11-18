import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {createEditorialDraft,validateEditorial} from './editorial.mjs';
import {updateEditorialField,beatOverview,storyBoardHtml} from '../public/story-review.js';
import {generateManuscript,suggestText,generateIllustration,illustrationDirection} from './openai.mjs';

const settings=()=>options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'overlay'});
const make=()=>makeBook(settings());
const response=value=>new Response(JSON.stringify(value));
async function mock(fn,run){const previous=globalThis.fetch;globalThis.fetch=fn;try{return await run();}finally{globalThis.fetch=previous;}}

test('new craft fields are optional for legacy boards and remain bounded, collection-safe and editable',()=>{
 const b=make(),legacy=createEditorialDraft(b);delete legacy.sourcePacket.openingPromise;delete legacy.sourcePacket.endingPayoff;
 for(const scene of legacy.scenes)for(const key of ['beat','actionConsequence','dialogueIntent','continuity','visualFocus','composition'])delete scene[key];
 assert.deepEqual(validateEditorial(legacy,b),legacy,'old saved board stays unchanged when normalized');b.editorial=legacy;const before=structuredClone(b.scenes);
 updateEditorialField(b,{group:'sourcePacket',key:'endingPayoff',value:'Resolve the source-supported need through a visible act of care.'});updateEditorialField(b,{group:'scene',sceneIndex:4,key:'beat',value:'choice'});updateEditorialField(b,{group:'scene',sceneIndex:4,key:'actionConsequence',value:'A choice changes who receives help.'});
 assert.deepEqual(b.scenes,before);assert.equal(b.editorial.scenes[4].beat,'choice');assert.throws(()=>updateEditorialField(b,{group:'scene',key:'beat',value:'invent-a-miracle'}),/supported story beat/);assert.throws(()=>validateEditorial({...b.editorial,collection:'christian'},b),/collection/);
 const overview=beatOverview(b);assert.equal(overview.length,12);assert.equal(overview[4].beat,'Choice');assert.equal(overview[4].actionConsequence,'A choice changes who receives help.');
 b.editorial.scenes[4].purpose='<untrusted direction>';const html=storyBoardHtml(b,4);assert.match(html,/Read the whole sequence/);assert.match(html,/&lt;untrusted direction&gt;/);assert.match(html,/modern.*inspired by.*adaptation/s);assert.match(html,/Dialogue, continuity and visual direction/);
});

test('one-call manuscript prompt requires causal beats, earned payoff, dialogue editing and source setting',async()=>{
 let calls=0;const draft={scenes:Array.from({length:12},()=>({text:'Ruth gathered grain for Naomi.',art:'Ruth works in the field.',source:'Ruth 2'})),parentNote:'Original retelling for review.',discussion:['Who acted?','What changed?','What do you notice?'],characterGuide:'Ruth wears a blue shawl.',description:'A source-grounded story about care.',keywords:['ruth','kindness','family','harvest','bible','children','tanakh']};
 await mock(async(url,init)=>{calls++;const input=JSON.parse(init.body);assert.equal(input.model,'gpt-4.1-mini');assert.equal(input.max_output_tokens,6000);assert.match(input.input,/who acts and what changes/);assert.match(input.input,/Set up essential objects, skills and promises before their payoff/);assert.match(input.input,/source chronology/);assert.match(input.input,/quotation punctuation and speaker attribution/);assert.match(input.input,/without turning adult biblical characters into children/);assert.match(input.input,/do not borrow distinctive prose/i);return response({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}]});},async()=>assert.equal((await generateManuscript(settings(),'offline-key')).scenes.length,12));assert.equal(calls,1);
});

test('explicit prose rewrite sees unchanged neighbors and selected craft notes without altering any page',async()=>{
 const b=make();b.editorial=createEditorialDraft(b);b.scenes[3].text='PREVIOUS_SCENE establishes an object.';b.scenes[5].text='NEXT_SCENE contains the result.';b.editorial.scenes[4].actionConsequence='A supported choice changes the situation.';b.editorial.scenes[4].dialogueIntent='A short request with a clear speaker.';b.editorial.scenes[4].continuity='Keep the basket in the same hand.';
 const before=JSON.stringify(b);let calls=0;
 await mock(async(url,init)=>{calls++;const prompt=JSON.parse(init.body).input[0].content[0].text;assert.match(prompt,/PREVIOUS_SCENE/);assert.match(prompt,/NEXT_SCENE/);assert.match(prompt,/do not rewrite them/);assert.match(prompt,/Keep the basket in the same hand/);assert.match(prompt,/Do not resolve an event that is still pending/);assert.match(prompt,/Do not manufacture a new choice/);return response({status:'completed',output:[{content:[{type:'output_text',text:'Ruth carried the grain to Naomi.'}]}]});},async()=>{const proposal=await suggestText(b,'offline-key','sceneText',b.scenes[4],b.scenes[4].text,null,'Make the cause and consequence clearer');assert.equal(proposal.suggestion,'Ruth carried the grain to Naomi.');});assert.equal(calls,1);assert.equal(JSON.stringify(b),before);
});

test('art direction combines bounded continuity, deliberate focus and actual editable text zones',async()=>{
 const b=make();b.editorial=createEditorialDraft(b);b.editorial.scenes[1].visualFocus='The careful action of hands gathering grain.';b.editorial.scenes[1].composition='A medium view with clear foreground action.';b.editorial.scenes[1].continuity='The same basket stays beside the path.';b.scenes[0].art='PREVIOUS_ART shows a path beside a field.';b.scenes[2].art='NEXT_ART returns to that path.';
 const scene=b.scenes[1];scene.design.image={...scene.design.image,x:0,y:0,w:612,h:612};scene.design.layers[0]={...scene.design.layers[0],x:61.2,y:367.2,w:489.6,h:122.4,rotation:0,text:'TEXT_MUST_STAY_EDITABLE'};
 const direction=illustrationDirection(b,scene);assert.match(direction,/PREVIOUS_ART/);assert.match(direction,/NEXT_ART/);assert.match(direction,/careful action of hands/);assert.match(direction,/"left":10,"top":60,"right":90,"bottom":80/);assert.ok(!direction.includes('TEXT_MUST_STAY_EDITABLE'));assert.match(direction,/Do not draw a text panel, letters or caption/);
 const before=JSON.stringify(b);let calls=0;const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC','base64');
 await mock(async(url,init)=>{calls++;const payload=JSON.parse(init.body);assert.equal(payload.images.length,1);assert.equal(payload.images[0].image_url,'data:image/png;base64,'+png.toString('base64'));assert.match(payload.prompt,/avoid defaulting to the same posed group lineup/);assert.match(payload.prompt,/approximate image-relative rectangles/);return response({data:[{b64_json:png.toString('base64')}]});},async()=>{const result=await generateIllustration(b,scene,'offline-key',png);assert.match(result.prompt,/The same basket stays beside the path/);});assert.equal(calls,1);assert.equal(JSON.stringify(b),before);
 scene.design.layers[0].hidden=true;assert.match(illustrationDirection(b,scene),/No visible art-side text overlay/);scene.design.layers[0].hidden=false;scene.design.layers[0].side='text';assert.match(illustrationDirection(b,scene),/No visible art-side text overlay/);
});
