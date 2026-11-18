import {createEditorialDraft} from '../lib/editorial.mjs';
import {updateEditorialField} from './story-review.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const artDirectionPresets={
 wide:{label:'Wide setting',text:'Camera: a wide view that makes the setting and the characters’ relative positions clear. Preserve established geography and scale.'},
 action:{label:'Medium action',text:'Camera: a medium view centered on the source-supported action and readable character gestures.'},
 detail:{label:'Close detail',text:'Camera: a close view of the important expression, hand gesture or object already established in the scene. Preserve its shape, count and color.'},
 softLight:{label:'Soft daylight',text:'Lighting: soft, consistent daylight with clear faces and gentle shadows, when compatible with the scene’s time and setting.'}
};
export function appendArtDirection(current,preset){const addition=artDirectionPresets[preset]?.text;if(!addition)throw new Error('Choose an art-direction preset.');const before=String(current||'').trim();if(before.includes(addition))return before;const next=before?before+'\n'+addition:addition;if(next.length>1000)throw new Error('Composition has reached its 1,000-character limit. Shorten the notes before adding this preset.');return next;}
export function mountArtDirection(container,{getBook,getSceneIndex,onDraftChange,toast}){
 const index=getSceneIndex(),direction=createEditorialDraft(getBook()).scenes[index];
 container.innerHTML=`<details class="art-direction-panel"><summary>Art direction · Scene ${index+1}</summary><p class="fine">Decide what the picture should reveal before generating it. These notes are saved with this scene and guide future explicit illustration requests.</p><label class="field">Visual focus<textarea data-art-direction="visualFocus" rows="3" maxlength="1000" placeholder="What action, expression or object should the child notice first?">${esc(direction.visualFocus||'')}</textarea></label><label class="field">Composition, camera & light<textarea data-art-direction="composition" rows="4" maxlength="1000" placeholder="Framing, light, palette continuity and clear space for editable text…">${esc(direction.composition||'')}</textarea></label><div class="art-direction-presets">${Object.entries(artDirectionPresets).map(([key,preset])=>`<button type="button" class="tool" data-art-preset="${key}" title="Append this direction to your notes">+ ${preset.label}</button>`).join('')}</div><p class="fine">Preset buttons append an editable note. They do not replace your directions, generate artwork or add new story events.</p></details>`;
 const commit=(key,value)=>{updateEditorialField(getBook(),{group:'scene',key,sceneIndex:index,value});onDraftChange();};
 const input=event=>{const key=event.target.dataset.artDirection;if(!key)return;event.stopPropagation();try{commit(key,event.target.value);}catch(error){toast(error.message,true);}};
 const click=event=>{const button=event.target.closest('[data-art-preset]');if(!button)return;event.stopPropagation();try{const field=container.querySelector('[data-art-direction="composition"]'),next=appendArtDirection(field.value,button.dataset.artPreset);if(next!==field.value){commit('composition',next);field.value=next;}field.focus();}catch(error){toast(error.message,true);}};
 container.addEventListener('input',input);container.addEventListener('click',click);return()=>{container.removeEventListener('input',input);container.removeEventListener('click',click);};
}
