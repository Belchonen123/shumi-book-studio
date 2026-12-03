export {DEPENDENCY_VERSION,dependencyInputSnapshot,dependencyReport,compareBookDependencies,inspectAssetDependencies,validDependencyStamp,remapAssetDependencyStamp,stampAssetDependencies} from '../public/change-tracking.js';
import {stampAssetDependencies,compareBookDependencies} from '../public/change-tracking.js';

export const stampCharacterAsset=(book,asset,options={})=>stampAssetDependencies(book,asset,{...options,kind:'characters'});
export const stampSceneAsset=(book,sceneIndex,asset,options={})=>stampAssetDependencies(book,asset,{...options,kind:'scene',sceneIndex});

/** Local saved-event trail, separate from revision snapshots and approval records. */
export function appendChangeRecord(previous,next,{at=new Date().toISOString(),actor='Local editor',reason='Saved changes'}={}){
 if(!previous)return next;
 if(typeof at!=='string'||!Number.isFinite(Date.parse(at))||typeof actor!=='string'||actor.length>120||typeof reason!=='string'||reason.length>240)throw new Error('Use a valid date and bounded change-record labels.');
 const impact=compareBookDependencies(previous,next);
 if(!impact.changedFields.length&&!impact.affectedPageIds.length)return next;
 const old=previous.dependencyChanges,events=old?.version===1&&Array.isArray(old.events)?old.events.slice(-49).filter(event=>event&&typeof event.at==='string'&&typeof event.reason==='string'&&Array.isArray(event.changedFields)&&Array.isArray(event.affectedSceneIndices)&&Array.isArray(event.affectedPageIds)).map(event=>({at:event.at.slice(0,50),actor:String(event.actor||'Local editor').slice(0,120),reason:event.reason.slice(0,240),fromRevision:Number.isInteger(event.fromRevision)?event.fromRevision:null,toRevision:Number.isInteger(event.toRevision)?event.toRevision:null,charactersAffected:event.charactersAffected===true,changedFields:event.changedFields.filter(value=>typeof value==='string').slice(0,500).map(value=>value.slice(0,120)),affectedSceneIndices:event.affectedSceneIndices.filter(value=>Number.isInteger(value)&&value>=1&&value<=32),affectedPageIds:event.affectedPageIds.filter(value=>typeof value==='string').slice(0,828).map(value=>value.slice(0,80)),coverAffected:event.coverAffected===true})):[];
 const event={at,actor,reason,fromRevision:Number.isInteger(previous.revision)?previous.revision:null,toRevision:Number.isInteger(next.revision)?next.revision:null,charactersAffected:impact.charactersAffected,changedFields:impact.changedFields,affectedSceneIndices:impact.affectedSceneIndices,affectedPageIds:impact.affectedPageIds,coverAffected:impact.coverAffected};
 return {...next,dependencyChanges:{version:1,events:[...events,event]}};
}
