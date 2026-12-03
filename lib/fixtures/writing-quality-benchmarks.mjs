// Original short fixtures for deterministic rule regression, not a scored corpus
// of published literature or proof of theological/reading-age accuracy.
const prose=[
 'Naomi tied her bundle. The road home was long, and she wondered who would walk beside her.',
 'Beside the dusty path, Ruth stayed close. She chose to share the journey and make her home with Naomi.',
 'Bethlehem came into view. In the fields beyond the town, workers were beginning the barley harvest.',
 'At dawn Ruth asked to gather fallen grain. She followed the harvesters, bending to pick up what remained.',
 'Boaz noticed her careful work. He offered water and asked his workers to keep her safe in the field.',
 'When the meal was ready, Ruth ate with the workers. She saved some food to carry home to Naomi.',
 'Back in town, Naomi saw the grain. Ruth told her who had helped, and Naomi recognized their relative Boaz.',
 'Later Ruth and Boaz welcomed a son. Naomi held little Obed close, and the family had someone new to love.'
];
export function qualityBenchmarkBook(){
 const scenes=prose.map((text,i)=>({index:i+1,text,art:`Show the supported focal moment of scene ${i+1}.`,source:'Ruth 1–4'}));
 return {title:'Offline editorial benchmark',age:'3-5',collection:'tanakh',storyId:'tanakh-ruth',reference:'Ruth 1–4',sceneCount:8,scenes,writingPipeline:{plan:{scenes:scenes.map(scene=>({index:scene.index,event:scene.text,change:`Purpose ${scene.index}: ${scene.text}`,pageTurn:`Move toward the next supported moment after scene ${scene.index}.`,pictureRole:`Show the physical action in scene ${scene.index}.`}))}}};
}
const fixture=(id,mutate,must,mustNot=[])=>({id,make(){const book=qualityBenchmarkBook();mutate(book);return book;},must,mustNot});
export const writingQualityBenchmarks=[
 fixture('distinct-supported-moments',()=>{},[],['identical-scenes','similar-scenes','repeated-opening','placeholder-prose','missing-progression-notes','repeated-progression-note']),
 fixture('whole-scene-duplicate',book=>book.scenes[5].text=book.scenes[1].text,['identical-scenes']),
 fixture('near-duplicate-boilerplate',book=>{book.scenes[0].text='Ruth carefully gathered the fallen grain behind the workers in the field and carried the small bundle home to Naomi.';book.scenes[1].text='Ruth carefully gathered the fallen grain behind the workers in the field and carried the little bundle home to Naomi.';},['similar-scenes'],['identical-scenes']),
 fixture('purposeful-short-refrain',book=>{book.scenes[0].text+=' They would take the next step together.';book.scenes[4].text+=' They would take the next step together.';},['shared-sentence'],['identical-scenes','similar-scenes']),
 fixture('repeated-three-word-opening',book=>{for(const i of [0,2,5])book.scenes[i].text='Ruth looked around. '+book.scenes[i].text;},['repeated-opening']),
 fixture('long-breath-and-word-target',book=>book.scenes[2].text='Ruth followed the long road toward the town while Naomi walked beside her and the workers were gathering the barley that stood in the wide fields beyond the familiar stone houses.', ['length','breath-length']),
 fixture('missing-planning-is-not-missing-story',book=>{book.writingPipeline.plan.scenes[3].change='';book.writingPipeline.plan.scenes[3].pageTurn='';},['missing-progression-notes'],['identical-scenes']),
 fixture('recycled-progression-note',book=>{book.writingPipeline.plan.scenes[1].change=book.writingPipeline.plan.scenes[0].change;},['repeated-progression-note'],['identical-scenes']),
 fixture('offline-placeholder-and-unrecorded-source',book=>{book.scenes[7].text='Test scene 8. Replace this fixture with the actual story.';book.scenes[7].source='';},['placeholder-prose','missing-source-label'])
];
