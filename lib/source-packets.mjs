// AI-authored source summaries inspected against the linked primary passages.
// These packets have no human editorial approval. They constrain generation and
// numeric references; neither their presence nor an inspection date certifies prose.
const inspectedOn='2026-11-18';
const hebrew='Hebrew chapter and verse numbering in the linked Mechon-Mamre text.';
function packet(book,chapterBounds,reference,start,end,sources,details){
 return {book,chapterBounds,referenceNames:book==='1 Samuel'?['1 Samuel','1Samuel','I Samuel']:[book],
  scope:{reference,start:{chapter:start[0],verse:start[1]},end:{chapter:end[0],verse:end[1]}},
  supportingContext:[],sources,checkedOn:inspectedOn,reviewStatus:'unreviewed',
  provenance:{kind:'ai-authored-source-summary',primaryTextInspectedOn:inspectedOn,humanEditorialApproval:false},
  ...details};
}
const mm=(code,chapters)=>chapters.map(n=>`https://mechon-mamre.org/e/et/et${code}${String(n).padStart(2,'0')}.htm`);
const usccb=(book,chapter)=>[`https://bible.usccb.org/bible/${book}/${chapter}`];

const noah=packet('Genesis',{6:22,7:24,8:22,9:29},'Genesis 6-9',[6,1],[9,29],mm('01',[6,7,8,9]),{
 facts:[
  '6:9-22: In a violent world, Noah receives instructions for an ark, food and living creatures. His wife, sons and their wives are included.',
  '7:1-16: The account distinguishes clean animals and other animals; do not say every kind comes in exactly one pair. Noah’s household and the animals enter before the flood.',
  '7:17-24: Rain lasts forty days; waters prevail for one hundred fifty days. People and land creatures outside the ark die; keep violence off-page without saying everyone was safe.',
  '8:1-14: Waters recede. The ark rests on the mountains of Ararat. Noah sends a raven before the dove. The dove first returns without a resting place, later returns with an olive leaf, and after another wait does not return.',
  '8:15-22: Noah waits for the instruction to leave; his household and the animals emerge. He builds an altar.',
  '9:8-17: The rainbow marks God’s covenant with Noah, his descendants and living creatures concerning another flood destroying all flesh.',
  '9:18-29: Later events involve drunkenness, exposure, a curse and Noah’s death. If the child-facing story stops at the covenant, identify these omissions gently in the caregiver note.'
 ],
 adultNote:'Explain the flood’s loss without graphic imagery or celebrations of death. The covenant is not a promise that floods or accidents can never happen. Keep ancient animal categories distinct from modern species claims. Omit sexual exposure and curses from child-facing prose and artwork; acknowledge the chosen narrative stopping point.',
 characterGuidance:'Noah, his wife, sons and daughters-in-law are adults. Do not invent scriptural names for unnamed family members or depict God. The source says mountains of Ararat, not a verified modern landing site.'
});
const abraham=packet('Genesis',{18:33},'Genesis 18:1-15',[18,1],[18,15],mm('01',[18]),{
 facts:[
  '18:1-5: Abraham is near his tent at Mamre during the day’s heat. Three visitors appear; he offers water, rest and food.',
  '18:6-8: Sarah prepares bread; a servant prepares a calf. Abraham serves the meal while the visitors eat.',
  '18:9-12: Sarah listens from the tent. A son is promised for a later season; her age makes the news surprising and she laughs inwardly.',
  '18:13-15: Her laughter is addressed. This episode ends before a pregnancy or birth; do not move Isaac’s birth into the visit.'
 ],
 adultNote:'Hospitality is shown through concrete care. Preserve the text’s distinctive movement between visitors and divine speech without depicting God bodily or adding a Trinitarian explanation. The promise to Sarah is not a promise that every family will have a child.',
 characterGuidance:'Abraham and Sarah are older adults; the visitors remain visitors. Clothing and identifying colors are artistic choices. No visible deity, halos asserting a specific visitor’s identity, or invented infant Isaac in this episode.'
});
const moses=packet('Exodus',{2:25},'Exodus 2:1-10',[2,1],[2,10],mm('02',[2]),{
 facts:[
  '2:1-3: A Levite woman gives birth and hides her son for three months. She waterproofs a basket and places it among reeds at the riverbank.',
  '2:4-6: His sister watches from a distance. Pharaoh’s daughter discovers the basket, sees the crying child and recognizes him as a Hebrew baby.',
  '2:7-9: The sister offers to find a Hebrew nurse and fetches the baby’s own mother. Pharaoh’s daughter arranges for her to nurse him.',
  '2:10: After the child has grown, he is brought to Pharaoh’s daughter, becomes her son and receives the name Moses.'
 ],
 adultNote:'Explain the danger gently. The decree mentioned in the catalogue’s background beat is in Exodus 1, outside this selected passage; do not cite it as Exodus 2 or expand the scene’s source label. The basket rests among reeds rather than taking an invented adventure downstream. Care involves both birth mother and adoptive caregiver.',
 characterGuidance:'Show an infant, his mother, his watchful older sister and Pharaoh’s daughter. Their numerical ages and the sister’s name are not supplied here. The baby’s mother nurses him before he is brought up as Pharaoh’s daughter’s son.'
});
const miriam=packet('Exodus',{14:31,15:27},'Exodus 14:1-15:21',[14,1],[15,21],mm('02',[14,15]),{
 facts:[
  '14:1-14: Israel camps near the sea. Pharaoh’s approaching force frightens the people; Moses addresses them.',
  '14:19-22: Cloud separates the groups. Moses stretches out his hand; an east wind blows through the night and a dry path opens between waters.',
  '14:23-31: Israel crosses; the pursuing army is overwhelmed when waters return. Do not erase the loss of life or illustrate it graphically.',
  '15:1-19: Moses and Israel sing about deliverance. Gratitude follows the crossing.',
  '15:20-21: Miriam, called a prophetess, takes a timbrel; women follow with timbrels and dancing. The chosen episode stops before the later journey to Marah.'
 ],
 adultNote:'Keep liberation from pursuit central. Avoid triumph over dead people, modern ethnic blame or a claim that faith always makes water safe. No extra crossing adventures are needed to fill scenes. The selected passage begins at the sea, after the departure from Egypt.',
 characterGuidance:'Miriam and Moses are adults here. Show Israelite families, cloud, dry ground and music without embodied depictions of God, graphic drowning or modern instruments.'
});
const samuel=packet('1 Samuel',{3:21},'1 Samuel 3:1-10',[3,1],[3,10],mm('08a',[3]),{
 facts:[
  '3:1-3: Samuel serves with Eli. Eli’s sight is failing; night has come and the lamp has not yet gone out.',
  '3:4-7: Samuel hears a call and goes to Eli, who sends him back. This happens again; Samuel does not yet recognize the caller.',
  '3:8-9: After the third call, Eli understands and tells Samuel how to respond if called again.',
  '3:10: The call comes again and Samuel responds with readiness to listen. The selected passage ends before the later message about Eli’s house.'
 ],
 adultNote:'Listening includes seeking guidance from a trusted adult. Do not teach that an inner voice or any command from an adult must be divine. Do not import the later judgment message into this selected episode or label it as a new reassurance.',
 characterGuidance:'Samuel is a child and Eli an older adult with impaired sight. No numerical age is given for Samuel. Preserve their stable appearances and do not depict God as a person or a glowing human figure.'
});
const jonah=packet('Jonah',{1:16,2:11,3:10,4:11},'Jonah 1-4',[1,1],[4,11],mm('17',[1,2,3,4]),{
 versification:hebrew+' The fish swallows Jonah at 2:1 and releases him at 2:11; many English editions label these 1:17 and 2:10. Do not mix systems.',
 facts:[
  '1:1-16: Sent toward Nineveh, Jonah instead sails toward Tarshish. During a storm, sailors try to row to land before putting Jonah overboard. The storm ceases.',
  '2:1-11: A great fish swallows Jonah; he remains three days and nights, prays and is released onto dry ground. The text does not identify a species.',
  '3:1-10: Sent again, Jonah warns Nineveh. People and king turn from harmful ways; the announced destruction does not occur.',
  '4:1-11: Jonah is angry about mercy. Shade, a plant, a worm and wind lead to a question about compassion for Nineveh’s people and animals. The book does not narrate Jonah’s final answer or a happy apology.'
 ],
 adultNote:'Use the linked Hebrew verse numbering consistently. Explain peril, anger and mercy gently; avoid Jonah’s wishes for death in child-facing dialogue. Do not portray being swallowed, entering deep water or abandoning others as safe. Keep the final compassionate question rather than inventing a settled conversion.',
 characterGuidance:'Jonah is an adult. Use a great fish without asserting a species. The sailors’ attempted rescue matters; avoid ethnic caricatures of Nineveh or treating its people as less valuable. Do not depict God.'
});
const daniel=packet('Daniel',{6:29},'Daniel 6',[6,1],[6,29],mm('34',[6]),{
 versification:hebrew+' This chapter has 29 verses and begins with Darius receiving the kingdom; many English editions place that sentence at 5:31 and number the chapter through 6:28.',
 facts:[
  '6:1-10: Under Darius, officials plot against Daniel and obtain a thirty-day restriction on petitions to anyone except the king.',
  '6:11-18: Daniel continues his accustomed prayer toward Jerusalem three times daily. Accusers report him. Despite the king’s efforts, Daniel is put in the lions’ den and it is sealed.',
  '6:19-24: The king spends a troubled night. At dawn Daniel reports that an angel shut the lions’ mouths; he is lifted out unharmed.',
  '6:25-29: The chapter includes deadly punishment of the accusers and their families, followed by the king’s proclamation and Daniel’s continued success. Keep punishment off-page rather than claiming no one was harmed.'
 ],
 adultNote:'Use the linked Hebrew verse numbering. Do not promise that faithful people are always rescued, shame fear or imply children should approach wild animals. Explain omitted punishment in a caregiver note without graphic details. An angel is reported by Daniel; the narrative does not specify its appearance.',
 characterGuidance:'Daniel is an adult official, not a small child; the chapter supplies no exact age. Keep Darius distinct from earlier kings. Avoid human depictions of God and graphic violence; any angel design is an illustration choice.'
});
const esther=packet('Esther',{4:17,5:14,6:14,7:10,8:17},'Esther 4-8',[4,1],[8,17],mm('33',[4,5,6,7,8]),{
 facts:[
  '4:1-17: A threat against Jewish people prompts mourning. Messages pass between Mordecai and Esther. She explains the danger of entering the king’s presence uninvited and asks her people to fast.',
  '5:1-8: Esther approaches on the third day and is received. She hosts the king and Haman, then invites them to a second banquet the next day.',
  '5:9-6:14: Haman plans against Mordecai. During a sleepless night the king hears records of Mordecai’s service; Haman must publicly honor him before the second banquet.',
  '7:1-10: At the second banquet Esther identifies herself with her threatened people and exposes Haman. His execution is part of the text but belongs off-page for young children.',
  '8:1-17: Esther pleads again. The first decree is not simply erased; a new decree permits Jewish self-defense. Messengers carry it and relief follows. The fighting in chapter 9 is outside this selected episode.'
 ],
 adultNote:'Jewish identity and communal survival are central. Explain dangerous royal power and omitted violence without ethnic caricatures. Fasting in the narrative is not an instruction for young readers. This packet follows Hebrew Esther, not additions from other editions; do not invent direct divine speech or a prayer as an event in these chapters.',
 characterGuidance:'Esther, Mordecai, Haman and the king are adults; exact ages are not supplied. Maintain separate identities and visual continuity through the two banquets. Do not depict God or graphic execution.'
});
const hannah=packet('1 Samuel',{1:28,2:36},'1 Samuel 1:1-2:11',[1,1],[2,11],mm('08a',[1,2]),{
 facts:[
  '1:1-8: Hannah has no child and experiences distress and taunting; her husband’s reassurance does not erase her sorrow.',
  '1:9-18: She prays silently at Shiloh, moving her lips. Eli initially misunderstands, then hears her explanation and responds. She leaves and eats.',
  '1:19-23: Samuel is born and named. Hannah cares for him until he is weaned; do not show her leaving a newborn at the sanctuary.',
  '1:24-28: Hannah brings Samuel to Shiloh after weaning and fulfills her commitment.',
  '2:1-11: Her song celebrates God’s power and care. The family returns home while Samuel serves with Eli. Later visits and a little robe appear beyond the selected ending.'
 ],
 adultNote:'This story does not promise a baby to everyone who prays. Respect grief and varied families. Explain ancient dedication and continued care without presenting child separation as a modern instruction. The source gives no precise age at weaning; the robe in 2:19 is outside the selected passage.',
 characterGuidance:'Hannah and Eli are adults; Samuel moves from infant to weaned child. Show safe caregiving, stable clothing and respectful expressions, not a child abandoned immediately after birth. Do not depict God.'
});
const nativity=packet('Luke',{2:52},'Luke 2:1-20',[2,1],[2,20],usccb('luke',2),{
 facts:[
  '2:1-5: A census brings Joseph from Nazareth to Bethlehem with Mary, who is expecting a child.',
  '2:6-7: Jesus is born, wrapped and laid in a manger because lodging space is unavailable. This passage does not name an innkeeper or describe a donkey journey.',
  '2:8-14: Shepherds watching their flock at night receive an angel’s announcement; a heavenly host gives praise.',
  '2:15-20: Shepherds find Mary, Joseph and the infant, share the message, then return praising God. Mary reflects on these things. Magi and a guiding star do not appear in this account.'
 ],
 adultNote:'Retell Luke’s account without silently merging Matthew or later Christmas traditions. Keep Mary, Joseph and Jesus’s Jewish identity. The chosen scene setting is an artistic interpretation; do not present every familiar stable prop as a source fact.',
 characterGuidance:'Jesus is an infant, with Mary and Joseph as caregivers. Their precise ages are not supplied. Preserve safe swaddling and calm expressions; an angel’s visual form is not specified here. No Magi in this same-night sequence.'
});
const sheep=packet('Luke',{15:32},'Luke 15:1-7',[15,1],[15,7],usccb('luke',15),{
 facts:[
  '15:1-3: Criticism of Jesus’s welcome to people provides the setting for a parable.',
  '15:4-6: In the parable, one of a hundred sheep is lost. Its keeper searches, finds it, carries it on his shoulders and shares his joy with others.',
  '15:7: Jesus connects the joy of finding with joy over repentance. Preserve this application rather than turning the episode into a historical account about a named child.'
 ],
 adultNote:'Clearly identify a parable. Keep Jesus’s Jewish setting and avoid generalizations about religious groups. Do not shame the sheep or suggest wandering away is safe; a family discussion can pair belonging with asking trusted adults for help.',
 characterGuidance:'The parable’s keeper is an adult; the sheep need not speak. A name, coat marking or landscape is an illustration choice. Keep rescue gentle rather than inventing a violent predator attack.'
});
const seed=packet('Mark',{4:41},'Mark 4:30-32',[4,30],[4,32],usccb('mark',4),{
 facts:[
  '4:30-32: Jesus compares God’s kingdom with a tiny mustard seed. Once sown it grows into a substantial plant with branches where birds find shade. The comparison concerns small beginnings and growth; no named gardener or elapsed timetable is supplied.'
 ],
 adultNote:'Preserve the kingdom comparison as a parable, not a modern botanical world record or a guarantee of personal success. Many scenes may show visual phases of the same comparison; do not invent extra biblical events to fill a long book.',
 characterGuidance:'If Jesus and listeners frame the parable, preserve their Jewish setting. The seed, plant and birds can carry most pictures; invented named children or gardeners must not become asserted biblical characters.'
});
const loaves=packet('John',{6:71},'John 6:1-14',[6,1],[6,14],usccb('john',6),{
 facts:[
  '6:1-7: A crowd gathers near the time of Passover. Jesus asks Philip about food; Philip describes the difficulty of buying enough.',
  '6:8-10: Andrew points out a boy with five barley loaves and two fish. The people sit on the grass; the account numbers about five thousand men.',
  '6:11-13: Jesus gives thanks, distributes food and everyone eats enough. The remaining pieces fill twelve baskets.',
  '6:14: People recognize a sign. The selected episode stops before the attempted making of Jesus king in the following verse.'
 ],
 adultNote:'Preserve five loaves, two fish and twelve baskets, and retain the account’s miracle. Do not replace it with hidden lunches or claim the text states an exact total of women and children. Avoid implying hungry families lack faith.',
 characterGuidance:'The boy has no name or precise age in this passage. Keep Jesus, Philip and Andrew visually distinct adults and preserve the Jewish Passover setting. Show food and crowd safely, without caricatures.'
});
const storm=packet('Mark',{4:41},'Mark 4:35-41',[4,35],[4,41],usccb('mark',4),{
 facts:[
  '4:35-38: At evening Jesus and his companions cross in a boat. A fierce storm sends water aboard while Jesus sleeps at the stern on a cushion. They wake him.',
  '4:39-41: Jesus addresses the wind and sea; calm follows. He questions their fear and faith, and they respond with awe and a question about his identity.'
 ],
 adultNote:'A rescue in this account is not a promise that faith prevents every accident. Fear is an emotion children may discuss, not a reason for shame. Include a caregiver water-safety discussion; never invite children to test the story on open water.',
 characterGuidance:'Jesus and companions are adults in a working boat. Keep identities stable, show urgent but non-graphic danger, and do not add a child passenger, walking on water or another miracle from a different passage.'
});
const children=packet('Mark',{10:52},'Mark 10:13-16',[10,13],[10,16],['https://www.biblegateway.com/passage/?search=Mark+10&version=NIV'],{
 facts:[
  '10:13: People bring children to Jesus, but disciples try to turn them away.',
  '10:14-15: Jesus objects and tells them to let the children come. He connects receiving God’s kingdom with a child’s reception.',
  '10:16: He takes children in his arms, places his hands on them and blesses them. The passage supplies no children’s names or individual speeches.'
 ],
 adultNote:'Keep welcome and dignity central. Jesus and the disciples are Jewish. Do not invent direct quotations, rank children by behavior or turn this scene into a rule requiring children to accept unwanted contact from adults.',
 characterGuidance:'Portray children with varied appearances alongside their caregivers; precise ages and names are artistic decisions. Jesus and disciples are adults. Use warm, respectful gestures and no modern playground as a claimed biblical setting.'
});
const zacchaeus=packet('Luke',{19:48},'Luke 19:1-10',[19,1],[19,10],usccb('luke',19),{
 facts:[
  '19:1-4: In Jericho, wealthy chief tax collector Zacchaeus wants to see Jesus. Being short and blocked by the crowd, he climbs a sycamore tree.',
  '19:5-7: Jesus notices him and intends to stay at his house. Zacchaeus welcomes him; others complain about the visit.',
  '19:8: Zacchaeus commits half his possessions to the poor and fourfold repayment if he has extorted anyone. Do not replace concrete repair with only an apology.',
  '19:9-10: Jesus speaks of salvation and identifies Zacchaeus as a descendant of Abraham, concluding with seeking and saving the lost.'
 ],
 adultNote:'Keep generosity and restitution together. Wealth is not proof of divine favor; short stature is not a joke or moral flaw. Preserve Jewish identity and distinguish the tax collector’s specific position from stereotypes about Jewish people.',
 characterGuidance:'Zacchaeus is an adult tax official, not a child because he is short. Keep Jesus and Zacchaeus distinct; the tree is a sycamore. No invented named victims or courtroom scene.'
});

export const additionalSourcePackets={
 'tanakh-noah':noah,'christian-noah':noah,'tanakh-abraham':abraham,
 'tanakh-moses':moses,'tanakh-miriam':miriam,'tanakh-samuel':samuel,'christian-samuel':samuel,
 'tanakh-jonah':jonah,'tanakh-daniel':daniel,'tanakh-esther':esther,'tanakh-hannah':hannah,
 'christian-nativity':nativity,'christian-sheep':sheep,'christian-seed':seed,
 'christian-loaves':loaves,'christian-storm':storm,'christian-children':children,'christian-zacchaeus':zacchaeus
};
