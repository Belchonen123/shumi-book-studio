import {additionalSourcePackets} from './source-packets.mjs';
// Bounded source support, not a claim of theological or literary verification.
// Facts are original summaries; primary passages remain the authority. checkedOn records
// a source inspection date, not human approval or a review of any generated manuscript.
function freezePacket(value){
 for(const item of Object.values(value))if(item&&typeof item==='object')freezePacket(item);
 return Object.freeze(value);
}
const ruth = freezePacket({
 book:'Ruth', chapterEnds:[22,23,18,22], chapterBounds:{1:22,2:23,3:18,4:22}, checkedOn:'2026-11-18',
 referenceNames:['Ruth'], scope:{reference:'Ruth 1-4',start:{chapter:1,verse:1},end:{chapter:4,verse:22}}, supportingContext:[],
 adultNote:'Explain grief, omitted details and simplified ancient customs gently. Ruth remains a Moabite; poverty is not a moral failure. Care and faith do not guarantee freedom from loss.',
 characterGuidance:'Ruth, Naomi and Boaz are adults; choose stable adult visual ages without claiming numerical ages from the text.',
 sources:[1,2,3,4].map(n=>`https://mechon-mamre.org/e/et/et290${n}.htm`),
 facts:[
  '1:1-18: Naomi has lost her husband and sons. Orpah returns; Ruth chooses to accompany Naomi and join her people and God. Do not describe Moab itself or Moabites as inferior.',
  '1:19-22: They reach Bethlehem at the start of barley harvest. Naomi expresses grief and emptiness, not immediate happiness or restored hope. Chapter 1 has only 22 verses.',
  '2:2-16: Ruth asks to glean; she gathers behind the harvesters. Boaz provides protection, water, a meal and extra grain. These concrete acts show care.',
  '2:17-23: Ruth beats out the barley BEFORE carrying it into town. She also brings Naomi food saved from her meal. Naomi identifies Boaz as a relative; Ruth continues through barley and wheat harvests.',
  '3:1-18: Naomi seeks a secure future for Ruth. At the threshing floor Boaz AWAKENS before Ruth asks him to spread his garment over her as a redeeming relative. He explains that a nearer relative has the first responsibility. Do not invent a promise that faith always ensures safety.',
  '4:1-12: At the town gate Boaz meets the nearer relative and elders. The nearer relative declines redemption; Boaz publicly accepts responsibility for the family property and marriage. Do not equate this ancient arrangement with modern child guardianship.',
  '4:13-22: Ruth and Boaz marry; their son is Obed. Naomi cares for him. Obed becomes Jesse’s father and David’s grandfather. Keep the ending concrete; do not erase Ruth’s Moabite identity.'
 ]
});

const creation = freezePacket({
 book:'Genesis', chapterBounds:{1:31,2:25}, checkedOn:'2026-11-18',
 referenceNames:['Genesis'], scope:{reference:'Genesis 1:1-2:3',start:{chapter:1,verse:1},end:{chapter:2,verse:3}}, supportingContext:[],
 sources:['https://mechon-mamre.org/e/et/et0101.htm','https://mechon-mamre.org/e/et/et0102.htm'],
 facts:[
  '1:1-5: The account begins with darkness and waters. God brings light and distinguishes day from night: day one.',
  '1:6-8: The expanse separates waters: day two.',
  '1:9-13: Dry land and seas appear; vegetation follows: day three.',
  '1:14-19: Heavenly lights mark days, seasons and years: day four. Do not move the sun before the first light.',
  '1:20-23: Water creatures and birds appear and receive a blessing: day five.',
  '1:24-31: Land animals precede humankind, male and female, made in God’s image: day six. Plants provide food; the completed creation is good.',
  '2:1-3: Creation is complete. God ceases from creating, blesses and makes the seventh day holy. Do not omit this ending or portray God as exhausted.'
 ],
 adultNote:'Explain the sequence, wonder, human dignity and the seventh day in family language. The selected account ends at Genesis 2:3; the garden, named Adam and Eve, and later events belong to another passage. Do not present a modern scientific timetable or a denominational interpretation as explicit narrative fact.',
 characterGuidance:'Do not depict God as a person, face, body, hand or human-like character. Keep human figures non-explicit and suitable for young children; visual ages and clothing are artistic choices, not stated source facts.'
});

const david = freezePacket({
 book:'1 Samuel', chapterBounds:{16:23}, checkedOn:'2026-11-18',
 referenceNames:['1 Samuel','1Samuel','I Samuel'], scope:{reference:'1 Samuel 16:1-13',start:{chapter:16,verse:1},end:{chapter:16,verse:13}}, supportingContext:[],
 sources:['https://mechon-mamre.org/e/et/et08a16.htm'],
 facts:[
  '16:1-5: Samuel, grieving over Saul, is sent to Jesse in Bethlehem with oil. His fear is real. He invites Jesse and his sons to a sacrifice.',
  '16:6-7: Samuel first notices Eliab’s appearance. God redirects his judgment toward the heart.',
  '16:8-10: Jesse presents other sons, seven in all; none is chosen.',
  '16:11-12: The youngest is still tending sheep. Samuel asks that he be brought; David arrives before the anointing.',
  '16:13: Samuel anoints David among his brothers; God’s spirit comes upon David. Samuel then returns to Ramah. David is not immediately crowned or installed as ruling king.'
 ],
 adultNote:'Describe anointing as an ancient sign of being chosen for a future responsibility. Keep Samuel’s fear non-graphic. This passage is David’s calling, not the Goliath battle or a contest of kindness. Do not imply that appearance, wealth, talent or bravery determine a child’s worth.',
 characterGuidance:'David is Jesse’s youngest son and a shepherd; this passage gives no numerical age. Keep him visually younger than his brothers without claiming an exact age. Samuel and Jesse are adults. Do not depict God or invent a crown, battle or coronation in this episode.'
});

const samaritan = freezePacket({
 book:'Luke', chapterBounds:{10:42}, checkedOn:'2026-11-18',
 referenceNames:['Luke'], scope:{reference:'Luke 10:25-37',start:{chapter:10,verse:25},end:{chapter:10,verse:37}}, supportingContext:[],
 sources:['https://bible.usccb.org/bible/luke/10'],
 facts:[
  '10:25-29: A legal expert questions Jesus. Their exchange concerns loving God and neighbor; the expert asks who counts as a neighbor.',
  '10:30: Jesus tells a parable: robbers injure a traveler on the road from Jerusalem to Jericho.',
  '10:31-32: A priest passes by, then a Levite. Their reasons are not given.',
  '10:33-34: A Samaritan sees the traveler and responds with compassion. He bandages the wounds, using oil and wine, takes the man on his animal to an inn, and cares for him.',
  '10:35: The NEXT DAY he pays the innkeeper two silver coins and promises to repay additional costs on returning.',
  '10:36-37: Jesus asks which traveler acted as a neighbor. The answer identifies the one who showed mercy; Jesus calls for similar action.'
 ],
 adultNote:'Clearly identify this as Jesus’s parable. Preserve Jesus’s Jewish setting; do not turn individual priest and Levite characters into claims about Jewish people or religious groups. Mention injury gently without graphic attack details. Children help by telling a trusted adult; the parable is not an instruction to approach strangers alone or to apply ancient remedies.',
 characterGuidance:'Jesus, the legal expert, Samaritan, injured traveler and innkeeper are adults. Use stable appearances without inventing biblical names or ages. The source calls the mount an animal; a chosen species is an illustration decision, not a verified fact. Avoid graphic wounds and religious or ethnic caricatures.'
});

const packets = Object.freeze({
 ...freezePacket(additionalSourcePackets),
 'tanakh-ruth':ruth,'christian-ruth':ruth,
 'tanakh-creation':creation,'christian-creation':creation,
 'tanakh-david':david,'christian-samaritan':samaritan
});
function storyId(story){return typeof story==='string'?story:String(story?.storyId||story?.id||'');}
export function sourceGrounding(story){const id=storyId(story);return Object.hasOwn(packets,id)?packets[id]:null;}

// A positive coverage result promises a packet and numeric reference checks only.
// Unknown stories are deliberately distinguishable from supported references that pass.
export function sourceCoverage(story){
 const id=storyId(story),packet=sourceGrounding(story);
 return {storyId:id,covered:Boolean(packet),book:packet?.book||null,reference:packet?.scope.reference||null,
  checkedOn:packet?.checkedOn||null,sources:packet?[...packet.sources]:[],
  reviewStatus:packet?.reviewStatus||'not-recorded',humanEditorialApproval:false,
  versification:packet?.versification||null,
  validation:packet?'Book, chapter, verse order and selected-passage bounds only.':'No bounded source packet or citation checker for this story.',
  supportingContext:packet?[...packet.supportingContext]:[],certifiesNarrative:false};
}

const compare=(a,b)=>a.chapter-b.chapter||a.verse-b.verse;
function withinScope(packet,start,end){
 if(compare(start,end)>0)return 'The reference ends before it begins.';
 if(!packet.chapterBounds[start.chapter]||!packet.chapterBounds[end.chapter])return 'A chapter is outside the checked passage.';
 if(start.verse<1||end.verse<1||start.verse>packet.chapterBounds[start.chapter]||end.verse>packet.chapterBounds[end.chapter])return 'A verse does not exist in the checked chapter.';
 for(let chapter=start.chapter;chapter<=end.chapter;chapter++)if(!packet.chapterBounds[chapter])return 'A chapter is outside the checked passage.';
 if(compare(start,packet.scope.start)<0||compare(end,packet.scope.end)>0)return `Use references within ${packet.scope.reference}; no supporting-context expansion is enabled.`;
 return null;
}
function referenceProblem(packet,label){
 // Only explicit names for this packet are accepted. A later repeated book name
 // starts a new chapter reference; otherwise bare numbers continue the last verse chapter.
 const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const prefix=new RegExp('^(?:'+packet.referenceNames.map(escape).join('|')+')\\s+','i');
 const parts=label.split(/\s*[;,]\s*/);let chapter=null;
 if(!prefix.test(parts[0]))return `Begin with ${packet.book}.`;
 for(let part of parts){
  if(prefix.test(part)){part=part.replace(prefix,'');chapter=null;}
  part=part.replace(/\s*([:-])\s*/g,'$1');
  let start,end;
  const verses=part.match(/^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
  const chapterToVerse=part.match(/^(\d+)-(\d+):(\d+)$/);
  const bare=part.match(/^(\d+)(?:-(\d+))?$/);
  if(verses){
   start={chapter:Number(verses[1]),verse:Number(verses[2])};
   end={chapter:Number(verses[3]||verses[1]),verse:Number(verses[4]||verses[2])};
   chapter=end.chapter;
  }else if(chapterToVerse){
   start={chapter:Number(chapterToVerse[1]),verse:1};
   end={chapter:Number(chapterToVerse[2]),verse:Number(chapterToVerse[3])};
   chapter=end.chapter;
  }else if(bare&&chapter!==null){
   start={chapter,verse:Number(bare[1])};end={chapter,verse:Number(bare[2]||bare[1])};
  }else if(bare){
   start={chapter:Number(bare[1]),verse:1};const last=Number(bare[2]||bare[1]);
   end={chapter:last,verse:packet.chapterBounds[last]||0};
  }else return 'Use a chapter, chapter:verse, range, or comma/semicolon-separated references to the selected book.';
  const problem=withinScope(packet,start,end);if(problem)return problem;
 }
 return null;
}
export function sourceReferenceIssues(story,scenes=[]){
 const packet=sourceGrounding(story);if(!packet)return [];
 const issues=[];
 for(const [index,scene] of scenes.entries()){
  const label=String(scene?.source||'').trim().replace(/[–—]/g,'-').replace(/\s+/g,' ');
  const reason=referenceProblem(packet,label),sceneNumber=scene?.index||index+1;
  if(reason)issues.push({scene:sceneNumber,source:label,message:`Scene ${sceneNumber} has an invalid or unsupported ${packet.book} reference: ${label}. ${reason} Check its chapter and verse numbers before illustrating.`});
 }
 return issues;
}
export function sourceGroundingPrompt(story){
 const packet=sourceGrounding(story);if(!packet)return '';
 const collection=storyId(story).split('-')[0];
 const tradition=collection==='tanakh'
  ?'Preserve the Jewish editorial context and peoplehood; no Christian overlays or embodied depiction of God. Keep the seventh day in Creation.'
  :'Preserve the Jewish setting of Hebrew Bible narratives and of Jesus. Any later Christian devotional application must be labeled reflection, separate from narrative events and speech; do not add denominational claims.';
 return 'Source grounding packet (factual constraints, not a license or approval): '+JSON.stringify(packet)+
  `. Every scene source must name ${packet.book} and stay within ${packet.scope.reference}. Whole-chapter labels are allowed only when the entire chapter is inside that passage; use precise verses otherwise. Comma or semicolon continuations without a book name keep the last explicit verse chapter. No additional supporting context is enabled. Numeric checks do not establish that the prose matches its citation. `+
  'Use indirect paraphrase for simplified speech; do not put invented reassurance into a biblical speaker’s mouth. Do not promise that faith always prevents harm. '+tradition+
  ' Source-linked summaries remain unreviewed guidance unless a separate human review record exists; do not call them approved. Where catalogue shorthand conflicts with the exact selected passage, the passage and packet bounds take precedence. '+
  ' The adult note must address families reading the story, explain age-sensitive omissions and distinguish application from events; do not describe the production process or congratulate the draft. Follow the packet’s story-specific adultNote and characterGuidance. Preserve source chronology. The character guide needs stable clothing colors and visual identifiers, not only virtues. Do not invent exact ages as scriptural facts.';
}
