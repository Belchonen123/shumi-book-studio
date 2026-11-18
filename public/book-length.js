export const SCENE_COUNT_LIMITS=Object.freeze({min:8,max:32,default:12});

export function normalizeSceneCount(value){
 if(value===undefined)return SCENE_COUNT_LIMITS.default;
 if(!Number.isInteger(value)||value<SCENE_COUNT_LIMITS.min||value>SCENE_COUNT_LIMITS.max)throw new Error('Choose a whole number of story scenes from 8 to 32.');
 return value;
}

/** Saved scenes are authoritative; historical metadata never truncates a manuscript. */
export function sceneCountFor(value){
 return normalizeSceneCount(Array.isArray(value?.scenes)?value.scenes.length:value?.sceneCount);
}

export function defaultPhysicalPageCount(layout,count){
 const scenes=normalizeSceneCount(count);
 if(!['overlay','facing','single'].includes(layout))throw new Error('Choose a supported layout.');
 return layout==='overlay'?scenes+12:scenes*2+8;
}

/** Successful-pass request estimate, not a price or automatic retry allowance. */
export function productionRequestCount(options={}){
 const count=sceneCountFor(options),mode=options.writingMode??'standard',scope=options.scope??'book';
 if(!['standard','polished'].includes(mode)||!['book','foundation'].includes(scope))throw new Error('Choose a supported writing mode and production scope.');
 const foundation=mode==='polished'?5:2;
 return scope==='foundation'?foundation:count+foundation;
}
