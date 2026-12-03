const policy=Object.freeze({id:'shumi-picture-book-writing',version:'2.0.0',checkVersion:'1.0.0'});
const stages=Object.freeze({plan:'2.0.0',draft:'2.0.0',critique:'2.0.0',revision:'2.0.0'});
const principles=Object.freeze([
 'Source and selected Bible tradition take precedence over publisher style preferences, the requested scene count and any AI plan. Unsupported events, dialogue, quotations and historical claims must not be invented.',
 'Every scene needs its own supported moment or change. Split a supported episode into purposeful moments rather than extending unchanged suspense or replacing it with a repeated lesson.',
 'Let the opening establish a concrete situation, want or question; preserve causal transitions, track what characters know, and earn the ending through the source outcome.',
 'Read-aloud prose needs varied openings, clear speakers, natural breath groups and concrete verbs. Purposeful refrains are allowed; whole-scene boilerplate is not.',
 'Pictures and words have different jobs. Art briefs should show a distinct focal action and preserve recurring identities; editable captions stay outside the illustration.',
 'Mechanical checks and AI editorial opinions are review evidence, never a reading-age certificate, theological approval, numerical excellence score or promise of sales.',
 'The critique names evidence and bounded revision targets. Revision preserves untouched scenes, source boundaries and the original draft; there is no automatic retry or endless polish loop.'
]);
export function writingPolicyDefinition(){return {...policy,stages:{...stages},principles:[...principles]};}
export function writingPolicyPrompt(stage){
 if(!Object.hasOwn(stages,stage))throw new Error('Choose a known writing-policy stage.');
 return `Writing policy ${policy.id} v${policy.version}; ${stage} template v${stages[stage]}.\n`+principles.map((rule,i)=>`${i+1}. ${rule}`).join('\n');
}
export async function recordPromptPolicy(stage,prompt){
 if(!Object.hasOwn(stages,stage)||typeof prompt!=='string')throw new Error('A known writing stage and prompt are required.');
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(prompt));
 return {policyId:policy.id,policyVersion:policy.version,stage,templateVersion:stages[stage],checkVersion:policy.checkVersion,promptSha256:[...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('')};
}
/** Retain bounded historical metadata without claiming a legacy run used today's policy. */
export function normalizePromptPolicy(value){
 if(!value||typeof value!=='object'||value.policyId!==policy.id||!Object.hasOwn(stages,value.stage)||!['policyVersion','templateVersion','checkVersion'].every(key=>typeof value[key]==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value[key]))||typeof value.promptSha256!=='string'||! /^[a-f0-9]{64}$/.test(value.promptSha256))return null;
 return {policyId:value.policyId,policyVersion:value.policyVersion,stage:value.stage,templateVersion:value.templateVersion,checkVersion:value.checkVersion,promptSha256:value.promptSha256};
}
