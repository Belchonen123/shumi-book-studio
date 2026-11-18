import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultDesign,validateDesign} from './design.mjs';
import {pageLayers,expandedSelection,clickedSelection,selectedEntries,selectionBounds,translatedSelection,copySelection,duplicateLayers,cleanGroups} from '../public/layer-selection.js';
const fixture=()=>{const d=defaultDesign('Story text','overlay');d.layers.push({...structuredClone(d.layers[0]),id:'caption',text:'Caption',x:100,y:100,w:100,h:100});return d;};

test('Shift-click adds or removes a whole group while Alt-click isolates a member',()=>{
 const d=fixture();d.layers.forEach(layer=>layer.groupId='g_one');
 assert.deepEqual(clickedSelection(d,[],'story','art'),['story','caption']);
 assert.deepEqual(clickedSelection(d,['image'],'story','art',{additive:true}),['image','story','caption']);
 assert.deepEqual(clickedSelection(d,['image','story','caption'],'story','art',{additive:true}),['image']);
 assert.deepEqual(clickedSelection(d,['image','story','caption'],'caption','art',{individual:true}),['caption']);
});

test('selection stays on one page and includes hidden grouped members for atomic actions',()=>{
 const d=fixture();d.layers[0].side='text';d.layers[0].groupId='g_text';d.layers[1].groupId='g_art';d.image.groupId='g_art';d.layers[1].hidden=true;
 assert.deepEqual(expandedSelection(d,['image'],'art'),['image','caption']);assert.deepEqual(expandedSelection(d,['story'],'art'),[]);assert.deepEqual(pageLayers(d,'text').map(entry=>entry.id),['story']);
});

test('group movement clamps one shared delta and rejects any locked member without partial mutation',()=>{
 const d=fixture();d.layers[0].x=1428;d.layers[1].x=928;const entries=selectedEntries(d,['story','caption'],'art'),before=JSON.stringify(d);
 const moved=translatedSelection(entries,50,-20);assert.deepEqual(moved.map(p=>p.x),[1440,940]);assert.equal(moved[0].x-moved[1].x,500);assert.equal(JSON.stringify(d),before);
 d.layers[1].locked=true;assert.throws(()=>translatedSelection(entries,1,1),/every selected/);assert.equal(d.layers[0].x,1428);
});

test('selection bounds enclose rotated members in page coordinates',()=>{
 const a={id:'a',layer:{x:100,y:100,w:200,h:100,rotation:90}},b={id:'b',layer:{x:400,y:300,w:50,h:50,rotation:0}};
 const bounds=selectionBounds([a,b]);assert.ok(Math.abs(bounds.x-150)<1e-8);assert.equal(bounds.y,50);assert.equal(bounds.w,300);assert.equal(bounds.h,300);
});

test('duplicating grouped layers remaps identities, preserves relative positions and keeps originals intact',()=>{
 const d=fixture();d.layers.forEach(layer=>{layer.groupId='g_original';layer.locked=true;layer.hidden=true;});const before=JSON.stringify(d),clipboard=copySelection(selectedEntries(d,['story','caption'],'art'));let index=0;
 const copies=duplicateLayers(clipboard,'text',()=>String(++index),2);assert.equal(copies.length,2);assert.notEqual(copies[0].groupId,'g_original');assert.equal(copies[0].groupId,copies[1].groupId);assert.ok(copies.every(layer=>!layer.locked&&!layer.hidden&&layer.side==='text'));
 assert.equal(copies[0].x-copies[1].x,d.layers[0].x-d.layers[1].x);assert.equal(JSON.stringify(d),before);assert.throws(()=>duplicateLayers(clipboard,'art',()=>String(++index),19),/20/);
 const single=duplicateLayers([clipboard[0]],'art',()=>String(++index),0);assert.equal(single[0].groupId,undefined);
});

test('base artwork cannot be copied, and orphan group cleanup does not change layer geometry',()=>{
 const d=fixture();d.image.groupId='g_single';assert.throws(()=>copySelection(selectedEntries(d,['image','story'],'art')),/one base artwork/);const before={...d.image};cleanGroups(d);assert.equal(d.image.groupId,undefined);delete before.groupId;assert.deepEqual(d.image,before);
});

test('group metadata persists through design validation without rendering transforms',()=>{
 const d=fixture();d.image.groupId='g_art';d.layers[0].groupId='g_art';const result=validateDesign(d);assert.equal(result.image.groupId,'g_art');assert.equal(result.layers[0].groupId,'g_art');assert.equal(result.image.x,d.image.x);assert.equal(result.layers[0].rotation,d.layers[0].rotation);
 for(const groupId of [null,12,'bad value','x'.repeat(81)]){const bad=fixture();bad.layers[0].groupId=groupId;assert.throws(()=>validateDesign(bad));}
 const crossing=fixture();crossing.image.groupId='g_cross';crossing.layers[0].groupId='g_cross';crossing.layers[0].side='text';assert.throws(()=>validateDesign(crossing),/one page side/);
});
