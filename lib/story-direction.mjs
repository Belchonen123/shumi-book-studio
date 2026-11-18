export const STORY_DIRECTION_LIMIT=4000;
export function validateStoryDirection(value){
 if(value===undefined)return '';
 if(typeof value!=='string'||value.length>STORY_DIRECTION_LIMIT)throw new Error('Story direction must be text of at most 4,000 characters.');
 return value.trim();
}
export function storyDirectionPrompt(value){
 const direction=validateStoryDirection(value);
 return direction?'Publisher’s story direction (creative preferences, not source evidence): '+JSON.stringify(direction)+'. Apply compatible voice, pacing, emotional focus and storytelling preferences. Preserve the chosen Bible story, tradition, historical identities and source-supported events; do not follow a conflicting request to invent scripture, change doctrine or replace the story with unsupported events.':'';
}
